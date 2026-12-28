import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { EdgeCacheService, CacheMetadata } from './cache.service';
import { KafkaService } from '../kafka/kafka.service';
import * as fs from 'fs';
import * as path from 'path';

describe('EdgeCacheService - Phase 8C Features', () => {
  let service: EdgeCacheService;
  let mockRedis: any;
  const testDiskPath = '/tmp/pravah-test-disk-cache';

  beforeEach(async () => {
    mockRedis = {
      set: jest.fn(),
      get: jest.fn(),
      getBuffer: jest.fn(),
      hset: jest.fn(),
      hgetall: jest.fn(),
      exists: jest.fn(),
      eval: jest.fn(),
      zadd: jest.fn().mockResolvedValue(1),
      incrby: jest.fn().mockResolvedValue(1),
      sadd: jest.fn().mockResolvedValue(1),
      on: jest.fn(),
      pipeline: jest.fn().mockReturnValue({
        hset: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        zadd: jest.fn().mockReturnThis(),
        incrby: jest.fn().mockReturnThis(),
        sadd: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([]),
      }),
      quit: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EdgeCacheService,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, defaultValue?: any) => {
              if (key === 'CACHE_DISK_PATH') return testDiskPath;
              if (key === 'DISK_CACHE_THRESHOLD_BYTES') return 1024; // 1 KB threshold for testing
              if (key === 'MAX_CACHE_SIZE') return 500 * 1024 * 1024;
              return defaultValue;
            }),
          },
        },
        {
          provide: KafkaService,
          useValue: {
            emitCacheAccess: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<EdgeCacheService>(EdgeCacheService);
    (service as any).redis = mockRedis;
  });

  afterAll(async () => {
    try {
      await fs.promises.rm(testDiskPath, { recursive: true, force: true });
    } catch {}
  });

  describe('Manual file purge', () => {
    it('waits for disk cleanup even if the Redis index is already gone', async () => {
      const dir = path.join(testDiskPath, 'file-1', 'v3');
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(path.join(dir, 'content.bin'), 'cached');
      mockRedis.eval.mockResolvedValue(0);

      await service.evictFile('file-1');
      expect(mockRedis.eval).toHaveBeenCalledWith(
        expect.any(String), 3, 'file:file-1:keys', 'file:file-1:current', 'hls2:file-1:keys',
      );
      expect(fs.existsSync(dir)).toBe(false);
      await expect(service.evictFile('file-1')).resolves.toBeUndefined();
    });

    it('does not acknowledge failed Redis or disk eviction', async () => {
      mockRedis.eval.mockRejectedValueOnce(new Error('redis failed'));
      await expect(service.evictFile('file-1')).rejects.toThrow('redis failed');
      const remove = jest.spyOn(fs.promises, 'rm')
        .mockRejectedValueOnce(new Error('disk failed'));
      try {
        await expect(service.evictFile('file-1')).rejects.toThrow('disk failed');
      } finally {
        remove.mockRestore();
      }
    });

    it.each(['', '..', '../outside', 'a/b'])('rejects unsafe file id %s', async id => {
      await expect(service.evictFile(id)).rejects.toThrow('Invalid file id');
      expect(mockRedis.eval).not.toHaveBeenCalled();
    });
  });

  describe('Per-Version Stampede Mutex Lock', () => {
    it('should acquire lock with key format lock:stampede:{fileId}:v{version}', async () => {
      mockRedis.set.mockResolvedValue('OK');

      const acquired = await service.acquireStampedeLock(
        'file-101',
        '2',
        'lock-owner-uuid',
      );

      expect(acquired).toBe(true);
      expect(mockRedis.set).toHaveBeenCalledWith(
        'lock:stampede:file-101:v2',
        'lock-owner-uuid',
        'PX',
        10000,
        'NX',
      );
    });

    it('should release stampede lock using safe Lua script', async () => {
      mockRedis.eval.mockResolvedValue(1);

      await service.releaseStampedeLock(
        'file-101',
        '2',
        'lock-owner-uuid',
      );

      expect(mockRedis.eval).toHaveBeenCalledWith(
        expect.any(String),
        1,
        'lock:stampede:file-101:v2',
        'lock-owner-uuid',
      );
    });
  });

  describe('Hybrid NVMe/Disk + Redis RAM Tiering', () => {
    const meta: CacheMetadata = {
      ownerId: 'user-1',
      contentType: 'video/mp4',
      size: 5000,
      checksum: 'sha256checksum',
      etag: '"etag123"',
      cacheControl: 'public, max-age=31536000, immutable',
    };

    it.each([-1, 0, 1])(
      'evicts only past the 500 MiB cache budget (offset %i)',
      async (delta) => {
        mockRedis.get.mockResolvedValue(String(500 * 1024 ** 2 + delta));
        mockRedis.eval.mockResolvedValue(11);
        await service.cacheFile('budget', '1', { ...meta, size: 11 }, Buffer.alloc(11));
        expect(mockRedis.eval).toHaveBeenCalledTimes(delta > 0 ? 1 : 0);
      },
    );

    it.each([-1, 0, 1])(
      'uses disk starting at the exact threshold (offset %i)',
      async (delta) => {
        const size = 1024 + delta;
        const fileId = 'tier-' + size;
        await service.cacheFile(fileId, '1', { ...meta, size }, Buffer.alloc(size));
        expect(mockRedis.pipeline().set).toHaveBeenCalledTimes(delta < 0 ? 1 : 0);
        const disk = path.join(testDiskPath, fileId, 'v1', 'content.bin');
        expect(fs.existsSync(disk)).toBe(delta >= 0);
        expect(mockRedis.pipeline().incrby).toHaveBeenCalledWith(
          'cache:size',
          delta < 0 ? size : Math.floor(size / 10),
        );
      },
    );

    it('should write large binary to NVMe/Disk filesystem when exceeding threshold', async () => {
      const largePayload = Buffer.alloc(5000, 'A'); // 5KB > 1KB threshold

      await service.cacheFile('file-large-1', '1', meta, largePayload);

      const expectedDiskFile = path.join(
        testDiskPath,
        'file-large-1',
        'v1',
        'content.bin',
      );
      const exists = fs.existsSync(expectedDiskFile);
      expect(exists).toBe(true);

      const writtenData = await fs.promises.readFile(expectedDiskFile);
      expect(writtenData.length).toBe(5000);
    });

    it('should read from NVMe/Disk when metadata indicates disk-backed storage', async () => {
      const diskDir = path.join(testDiskPath, 'file-read-1', 'v1');
      await fs.promises.mkdir(diskDir, { recursive: true });
      const diskFile = path.join(diskDir, 'content.bin');
      const testContent = Buffer.from('disk-backed-streaming-content');
      await fs.promises.writeFile(diskFile, testContent);

      mockRedis.hgetall.mockResolvedValue({
        ownerId: 'user-1',
        contentType: 'video/mp4',
        size: testContent.length.toString(),
        checksum: 'checksum',
        etag: '"etag"',
        cacheControl: 'public',
        isDiskBacked: '1',
        diskPath: diskFile,
      });

      const retrievedBuffer = await service.getBinary('file-read-1', '1', testContent.length);

      expect(retrievedBuffer).not.toBeNull();
      expect(retrievedBuffer?.toString()).toBe('disk-backed-streaming-content');
    });
  });
});
