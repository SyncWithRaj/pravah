import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import { KafkaService } from '../kafka/kafka.service';
import { REDIS_PASSWORD } from '../common/redis/redis.constants';
import * as fs from 'fs';
import * as path from 'path';

export interface CacheMetadata {
  ownerId: string;
  contentType: string;
  size: number;
  checksum: string;
  etag: string;
  cacheControl: string;
  contentEncoding?: string;
  isDiskBacked?: boolean;
  diskPath?: string;
}

@Injectable()
export class EdgeCacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EdgeCacheService.name);
  private redis!: Redis;
  private readonly maxCacheSize: number;
  private readonly diskCachePath: string;
  private readonly diskThresholdBytes: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly kafkaService: KafkaService,
  ) {
    this.maxCacheSize =
      this.configService.get<number>('MAX_CACHE_SIZE') || 500 * 1024 * 1024;
    this.diskCachePath =
      this.configService.get<string>('CACHE_DISK_PATH') ||
      '/tmp/pravah-disk-cache';
    this.diskThresholdBytes =
      this.configService.get<number>('DISK_CACHE_THRESHOLD_BYTES') ||
      2 * 1024 * 1024; // 2MB
  }

  async onModuleInit() {
    const redisHost =
      this.configService.get<string>('REDIS_HOST') || 'localhost';
    const redisPort = this.configService.get<number>('REDIS_PORT') || 6379;
    const redisDb = this.configService.get<number>('REDIS_DB') || 0;
    const redisPassword =
      this.configService.get<string>('REDIS_PASSWORD') || REDIS_PASSWORD();

    this.redis = new Redis({
      host: redisHost,
      port: redisPort,
      db: redisDb,
      ...(redisPassword ? { password: redisPassword } : {}),
    });

    this.redis.on('connect', () => {
      this.logger.log(
        `Connected to Redis at ${redisHost}:${redisPort} (DB: ${redisDb})`,
      );
    });

    this.redis.on('error', (err) => {
      this.logger.error(`Redis connection error: ${err.message}`, err.stack);
    });

    // Ensure disk cache root directory exists
    try {
      await fs.promises.mkdir(this.diskCachePath, { recursive: true });
      this.logger.log(
        `Hybrid NVMe/Disk storage initialized at ${this.diskCachePath}`,
      );
    } catch (err: any) {
      this.logger.warn(
        `Failed to create disk cache directory: ${err.message}`,
      );
    }
  }

  async onModuleDestroy() {
    await this.redis.quit();
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // CURRENT VERSION TRACKING
  // ─────────────────────────────────────────────────────────────────────────────

  async setCurrentVersion(fileId: string, version: string): Promise<void> {
    await this.redis.set(`file:${fileId}:current`, version);
  }

  async getCurrentVersion(fileId: string): Promise<string | null> {
    return this.redis.get(`file:${fileId}:current`);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // PER-VERSION STAMPEDE MUTEX LOCK
  // Refined lock key: lock:stampede:{fileId}:v{version}
  // ─────────────────────────────────────────────────────────────────────────────

  async acquireStampedeLock(
    fileId: string,
    version: string,
    lockValue: string,
  ): Promise<boolean> {
    const lockKey = `lock:stampede:${fileId}:v${version}`;
    const result = await this.redis.set(lockKey, lockValue, 'PX', 10000, 'NX');
    return result === 'OK';
  }

  async releaseStampedeLock(
    fileId: string,
    version: string,
    lockValue: string,
  ): Promise<void> {
    const lockKey = `lock:stampede:${fileId}:v${version}`;
    const script = `
      if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("DEL", KEYS[1])
      else
        return 0
      end
    `;
    await this.redis.eval(script, 1, lockKey, lockValue);
  }

  async waitForCache(fileId: string, version: string): Promise<boolean> {
    const maxWait = 11000;
    const start = Date.now();
    let delay = 100;

    const lockKey = `lock:stampede:${fileId}:v${version}`;
    const baseKey = `file:${fileId}:${version}`;

    while (Date.now() - start < maxWait) {
      const exists = await this.redis.exists(`${baseKey}:meta`);
      if (exists) return true;

      const lock = await this.redis.get(lockKey);
      if (!lock) {
        // Lock released by leader process
        return false;
      }

      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 1.5, 1000);
    }
    return false;
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // METADATA & BINARY RETRIEVAL (HYBRID DISK + RAM)
  // ─────────────────────────────────────────────────────────────────────────────

  async getMetadata(
    fileId: string,
    version: string,
  ): Promise<CacheMetadata | null> {
    const meta = await this.redis.hgetall(`file:${fileId}:${version}:meta`);
    if (!meta || Object.keys(meta).length === 0) {
      return null;
    }
    return {
      ownerId: meta.ownerId,
      contentType: meta.contentType,
      size: parseInt(meta.size, 10),
      checksum: meta.checksum,
      etag: meta.etag,
      cacheControl: meta.cacheControl,
      contentEncoding: meta.contentEncoding,
      isDiskBacked: meta.isDiskBacked === '1',
      diskPath: meta.diskPath || undefined,
    };
  }

  async getBinary(
    fileId: string,
    version: string,
    _size: number,
  ): Promise<Buffer | null> {
    const baseKey = `file:${fileId}:${version}`;
    const meta = await this.getMetadata(fileId, version);

    // If hybrid disk backed, read from local NVMe/SSD storage
    if (meta?.isDiskBacked && meta.diskPath) {
      try {
        const diskBuffer = await fs.promises.readFile(meta.diskPath);
        void this.redis
          .zadd('cache:lru', Date.now(), baseKey)
          .catch((e: Error) =>
            this.logger.error(`Failed to update LRU: ${e.message}`),
          );
        return diskBuffer;
      } catch (err: any) {
        this.logger.warn(
          `Disk cache read failed for ${meta.diskPath}: ${err.message}. Falling back to Redis.`,
        );
      }
    }

    // Otherwise read from in-memory Redis RAM
    const data = await this.redis.getBuffer(`${baseKey}:data`);
    if (data) {
      void this.redis
        .zadd('cache:lru', Date.now(), baseKey)
        .catch((e: Error) =>
          this.logger.error(`Failed to update LRU: ${e.message}`),
        );
    }

    return data;
  }

  async cacheFile(
    fileId: string,
    version: string,
    metadata: CacheMetadata,
    binary: Buffer,
  ): Promise<void> {
    const baseKey = `file:${fileId}:${version}`;
    const isLarge = binary.length >= this.diskThresholdBytes;

    let diskPath = '';
    if (isLarge) {
      const dirPath = path.join(this.diskCachePath, fileId, `v${version}`);
      await fs.promises.mkdir(dirPath, { recursive: true });
      diskPath = path.join(dirPath, 'content.bin');
      await fs.promises.writeFile(diskPath, binary);
    }

    const pipeline = this.redis.pipeline();

    // Store metadata in Redis
    pipeline.hset(`${baseKey}:meta`, {
      ownerId: metadata.ownerId,
      contentType: metadata.contentType,
      size: metadata.size.toString(),
      checksum: metadata.checksum,
      etag: metadata.etag,
      cacheControl: metadata.cacheControl,
      contentEncoding: metadata.contentEncoding || '',
      isDiskBacked: isLarge ? '1' : '0',
      diskPath: diskPath,
    });

    // If small, store in Redis RAM; if large, only store in RAM if configured
    if (!isLarge) {
      pipeline.set(`${baseKey}:data`, binary);
      pipeline.incrby('cache:size', binary.length);
    } else {
      // For disk backed, track virtual size for LRU
      pipeline.incrby('cache:size', Math.floor(binary.length / 10));
    }

    pipeline.zadd('cache:lru', Date.now(), baseKey);
    pipeline.sadd(`file:${fileId}:keys`, baseKey);

    await pipeline.exec();
    await this.enforceEvictionPolicy();
  }

  emitCacheMiss(fileId: string, latencyMs: number) {
    this.kafkaService.emitCacheAccess({
      fileId,
      eventType: 'miss',
      bytesServed: 0,
      downloadLatencyMs: latencyMs,
    });
  }

  private async enforceEvictionPolicy(): Promise<void> {
    const currentSizeStr = await this.redis.get('cache:size');
    const currentSize = currentSizeStr ? parseInt(currentSizeStr, 10) : 0;

    if (currentSize <= this.maxCacheSize) {
      return;
    }

    const luaScript = `
      local oldest = redis.call('ZRANGE', 'cache:lru', 0, 0)
      if #oldest == 0 then
        return 0
      end
      local baseKey = oldest[1]
      
      local sizeStr = redis.call('HGET', baseKey .. ':meta', 'size')
      local size = 0
      if sizeStr then
        size = tonumber(sizeStr)
      end
      
      redis.call('DEL', baseKey .. ':data')
      redis.call('DEL', baseKey .. ':meta')
      redis.call('ZREM', 'cache:lru', baseKey)
      
      if size > 0 then
        redis.call('DECRBY', 'cache:size', size)
      end
      
      return size
    `;

    try {
      let sizeToFree = currentSize - this.maxCacheSize;
      while (sizeToFree > 0) {
        const freedBytes = (await this.redis.eval(luaScript, 0)) as number;
        if (freedBytes === 0) {
          await this.redis.set('cache:size', '0');
          break;
        }
        sizeToFree -= freedBytes;
      }
    } catch (error: unknown) {
      if (error instanceof Error) {
        this.logger.error(
          `Error during LRU eviction: ${error.message}`,
          error.stack,
        );
      }
    }
  }

  async evictFile(fileId: string): Promise<void> {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(fileId)) {
      throw new Error('Invalid file id');
    }

    // Remove the version index and its entries atomically. Redis accounts for
    // disk-backed files at one tenth of their size in cacheFile().
    const count = await this.redis.eval(
      `
        for _, key in ipairs(redis.call('SMEMBERS', KEYS[3])) do
          redis.call('UNLINK', key)
        end
        redis.call('DEL', KEYS[3])
        local versions = redis.call('SMEMBERS', KEYS[1])
        local freed = 0
        for _, base in ipairs(versions) do
          local meta = base .. ':meta'
          local size = tonumber(redis.call('HGET', meta, 'size')) or 0
          if redis.call('HGET', meta, 'isDiskBacked') == '1' then
            size = math.floor(size / 10)
          end
          freed = freed + size
          redis.call('ZREM', 'cache:lru', base)
          redis.call('DEL', meta, base .. ':data')
        end
        if freed > 0 then
          local current = tonumber(redis.call('GET', 'cache:size')) or 0
          redis.call('SET', 'cache:size', math.max(0, current - freed))
        end
        redis.call('DEL', KEYS[1], KEYS[2])
        return #versions
      `,
      3,
      `file:${fileId}:keys`,
      `file:${fileId}:current`,
      `hls2:${fileId}:keys`,
    );

    // Also retry disk cleanup if an earlier attempt already removed the index.
    await fs.promises.rm(path.join(this.diskCachePath, fileId), {
      recursive: true,
      force: true,
    });
    this.logger.log(`Evicted file ${fileId} (${count} versions) from edge cache & disk`);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // HLS CONTENT CACHING (PLAYLISTS IN RAM, TS SEGMENTS ON DISK)
  // ─────────────────────────────────────────────────────────────────────────────

  async getHlsContent(
    fileId: string,
    version: string,
    subpath: string,
  ): Promise<Buffer | null> {
    if (!/^[a-zA-Z0-9_\-]+$/.test(fileId) || !/^[a-zA-Z0-9_\-]+$/.test(version)) {
      throw new Error('Invalid fileId or version identifier');
    }

    const isTsSegment = subpath.endsWith('.ts');
    if (isTsSegment) {
      const baseDir = path.resolve(
        this.diskCachePath,
        fileId,
        `v${version}`,
        'hls',
      );
      const diskPath = path.resolve(baseDir, subpath);
      if (!diskPath.startsWith(baseDir + path.sep)) {
        throw new Error('Path traversal detected in HLS subpath');
      }

      try {
        return await fs.promises.readFile(diskPath);
      } catch {
        // Fallback to Redis RAM
      }
    }
    return this.redis.getBuffer(`hls2:${fileId}:${version}:${subpath}`);
  }

  async cacheHlsContent(
    fileId: string,
    version: string,
    subpath: string,
    buffer: Buffer,
    ttlSeconds: number = 86400,
  ): Promise<void> {
    if (!/^[a-zA-Z0-9_\-]+$/.test(fileId) || !/^[a-zA-Z0-9_\-]+$/.test(version)) {
      throw new Error('Invalid fileId or version identifier');
    }

    const isTsSegment = subpath.endsWith('.ts');
    if (isTsSegment) {
      const baseDir = path.resolve(
        this.diskCachePath,
        fileId,
        `v${version}`,
        'hls',
      );
      const diskFile = path.resolve(baseDir, subpath);
      if (!diskFile.startsWith(baseDir + path.sep)) {
        throw new Error('Path traversal detected in HLS subpath');
      }

      const diskDir = path.dirname(diskFile);
      await fs.promises.mkdir(diskDir, { recursive: true });
      await fs.promises.writeFile(diskFile, buffer);
    }

    // Index both playlists and segments, including HLS-only cache fills.
    await this.redis.eval(
      `
        redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
        redis.call('SADD', KEYS[2], KEYS[1])
        if redis.call('TTL', KEYS[2]) < tonumber(ARGV[2]) then
          redis.call('EXPIRE', KEYS[2], ARGV[2])
        end
      `,
      2, `hls2:${fileId}:${version}:${subpath}`, `hls2:${fileId}:keys`, buffer, ttlSeconds,
    );
  }
}
