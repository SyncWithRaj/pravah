import {
  Controller,
  Get,
  Post,
  HttpCode,
  Param,
  Query,
  Res,
  Req,
  Headers,
  Logger,
  NotFoundException,
  ParseIntPipe,
  HttpStatus,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { EdgeCacheService, CacheMetadata } from '../cache/cache.service';
import { MinioService } from '../minio/minio.service';
import { firstValueFrom } from 'rxjs';
import * as crypto from 'crypto';

import { MetricsService } from '../metrics/metrics.service';
import { KafkaService } from '../kafka/kafka.service';
import { trace } from '@opentelemetry/api';
import {
  verifyEdgeUrl,
  signEdgeUrl,
  signEdgeSegmentUrl,
} from '../common/security/edge-url.util';
import {
  verifyServiceSignature,
  signServiceRequest,
} from '../common/security/service-hmac.util';
import { Throttle } from '../common/decorators/throttle.decorator';

interface PlacementResponse {
  fileId: string;
  version: number;
  storagePath: string;
  mimeType: string;
  isCompressed?: boolean;
  size: string;
  ownerId: string;
  checksum: string;
  responsibleReplicas: {
    edgeId: string;
    endpoint: string;
    region: string;
    distanceKm: number;
  }[];
}

@Controller('edge/content')
export class EdgeContentController {
  private readonly logger = new Logger(EdgeContentController.name);

  private readonly coreApiUrl: string;
  private readonly edgeNodeId: string;
  private readonly edgeRegion: string;
  private readonly peerTimeout: number;
  private readonly peerMaxAttempts: number;
  private readonly serviceSecret: string;
  private readonly edgeUrlSigningSecret: string;

  constructor(
    private readonly edgeCacheService: EdgeCacheService,
    private readonly minioService: MinioService,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly metricsService: MetricsService,
    private readonly kafkaService: KafkaService,
  ) {
    this.coreApiUrl = this.configService.get<string>('CORE_API_URL', 'http://localhost:3000');
    this.edgeNodeId = this.configService.get<string>('EDGE_NODE_ID', 'edge-node-01');
    this.edgeRegion = this.configService.get<string>('EDGE_REGION', 'ap-south-1');
    this.peerTimeout = this.configService.get<number>('PEER_FETCH_TIMEOUT_MS', 2000);
    this.peerMaxAttempts = this.configService.get<number>('PEER_MAX_ATTEMPTS', 3);

    const svcSecret =
      this.configService.get<string>('INTERNAL_SERVICE_SECRET') ||
      process.env.INTERNAL_SERVICE_SECRET;
    if (!svcSecret) {
      throw new Error(
        'INTERNAL_SERVICE_SECRET is required on Edge Node. Boot halted.',
      );
    }
    this.serviceSecret = svcSecret;

    const signingSecret =
      this.configService.get<string>('EDGE_URL_SIGNING_SECRET') ||
      process.env.EDGE_URL_SIGNING_SECRET;
    if (!signingSecret) {
      throw new Error(
        'EDGE_URL_SIGNING_SECRET is required on Edge Node. Boot halted.',
      );
    }
    this.edgeUrlSigningSecret = signingSecret;
  }

  private validateServiceHmac(req: FastifyRequest): boolean {
    const serviceId = req.headers['x-service-id'] as string;
    const timestampStr = req.headers['x-service-timestamp'] as string;
    const signature = req.headers['x-service-signature'] as string;

    if (!serviceId || !timestampStr || !signature || !this.serviceSecret) {
      return false;
    }

    const timestamp = parseInt(timestampStr, 10);
    if (isNaN(timestamp)) {
      return false;
    }

    return verifyServiceSignature(
      serviceId,
      (req.method || 'GET').toUpperCase(),
      req.url,
      timestamp,
      signature,
      this.serviceSecret,
      req.body,
    );
  }

  private getInternalAuthHeaders(
    method: string,
    path: string,
    body?: unknown,
  ): Record<string, string> {
    return signServiceRequest(
      this.edgeNodeId,
      method,
      path,
      this.serviceSecret,
      body,
    );
  }

  private resolvePeerEndpoint(edgeId: string, endpoint: string): string {
    if (endpoint.includes('localhost') || endpoint.includes('127.0.0.1')) {
      if (edgeId === 'edge-node-01') return 'http://edge-app:3001';
      if (edgeId === 'edge-node-02') return 'http://edge-node-02:4001';
      if (edgeId === 'edge-node-03') return 'http://edge-node-03:5001';
      return endpoint.replace(/localhost|127\.0\.0\.1/, edgeId);
    }
    return endpoint;
  }

  private setHeader(res: FastifyReply, name: string, value: string | number): void {
    if (typeof res.header === 'function') {
      res.header(name, value);
    } else if (typeof (res as any).setHeader === 'function') {
      (res as any).setHeader(name, value);
    } else if ((res as any).raw && typeof (res as any).raw.setHeader === 'function') {
      (res as any).raw.setHeader(name, value);
    }
  }

  private sendResponse(res: FastifyReply, status: HttpStatus, payload: any): void {
    if (typeof res.status === 'function' && typeof res.send === 'function') {
      res.status(status).send(payload);
    } else if (typeof res.status === 'function' && typeof (res as any).end === 'function') {
      (res as any).status(status).end(payload);
    } else if ((res as any).raw) {
      (res as any).raw.statusCode = status;
      (res as any).raw.end(payload);
    }
  }

  @Get(':fileId/hls/*')
  async getHlsContent(
    @Param('fileId') fileId: string,
    @Query('v') versionQuery: string,
    @Query('exp') expQuery: string,
    @Query('sig') sigQuery: string,
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
  ) {
    const urlParts = req.url.split('/hls/');
    const rawSubpath = urlParts[1]?.split('?')[0] || 'master.m3u8';

    if (rawSubpath.includes('..') || rawSubpath.startsWith('/') || rawSubpath.startsWith('\\')) {
      return this.sendResponse(res, HttpStatus.BAD_REQUEST, 'Invalid HLS path');
    }

    const versionStr = versionQuery ? String(versionQuery) : '1';

    // Verify authentication before ANY cache read, MinIO fetch, or peer fetch
    const isServiceAuth = this.validateServiceHmac(req);
    const isSignedUrl = verifyEdgeUrl(
      fileId,
      versionStr,
      expQuery,
      sigQuery,
      this.edgeUrlSigningSecret,
      rawSubpath,
    );

    if (!isServiceAuth && !isSignedUrl) {
      return this.sendResponse(res, HttpStatus.UNAUTHORIZED, {
        error: 'Unauthorized: valid signature or service credentials required',
      });
    }

    const isSegment = rawSubpath.endsWith('.ts');
    const isPlaylist = rawSubpath.endsWith('.m3u8');
    const contentType = isSegment
      ? 'video/MP2T'
      : isPlaylist
        ? 'application/vnd.apple.mpegurl'
        : 'application/octet-stream';
    const cacheControl = isSegment
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=60';
    const ttlSeconds = isSegment ? 86400 : 60;

    this.setHeader(res, 'Access-Control-Allow-Origin', '*');
    this.setHeader(res, 'Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    this.setHeader(res, 'Access-Control-Allow-Headers', 'Range, Origin, Accept, X-Requested-With, Content-Type');
    this.setHeader(res, 'Content-Type', contentType);
    this.setHeader(res, 'Cache-Control', cacheControl);
    this.setHeader(res, 'X-CDN-Edge', this.edgeNodeId);
    this.setHeader(res, 'X-CDN-Region', this.edgeRegion);

    const cachedBuffer = await this.edgeCacheService.getHlsContent(
      fileId,
      versionStr,
      rawSubpath,
    );

    let rawBuffer: Buffer | null = cachedBuffer;

    if (rawBuffer) {
      this.setHeader(res, 'X-Cache', 'HIT');
      this.metricsService.cacheHitsTotal.inc();
      this.metricsService.bytesServedTotal.inc(
        { source: 'edge_cache' },
        rawBuffer.length,
      );
    } else {
      this.setHeader(res, 'X-Cache', 'MISS');
      this.metricsService.cacheMissesTotal.inc();

      try {
        const metaPath = `/api/v1/internal/metadata/files/${fileId}/versions/${versionStr}`;
        const metaRes = await firstValueFrom(
          this.httpService.get(
            `${this.coreApiUrl}${metaPath}`,
            {
              headers: this.getInternalAuthHeaders('GET', metaPath),
            },
          ),
        );
        const ownerId = metaRes.data?.file?.ownerId || metaRes.data?.ownerId;
        const versionId =
          metaRes.data?.id || metaRes.data?.versionId || `v${versionStr}`;

        const minioKey = `hls/${ownerId}/${fileId}/${versionId}/${rawSubpath}`;
        const stream = await this.minioService.getObjectStream(minioKey);

        const chunks: Buffer[] = [];
        await new Promise<void>((resolve, reject) => {
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          stream.on('end', () => resolve());
          stream.on('error', (err: Error) => reject(err));
        });

        rawBuffer = Buffer.concat(chunks);

        void this.edgeCacheService
          .cacheHlsContent(fileId, versionStr, rawSubpath, rawBuffer, ttlSeconds)
          .catch((e: Error) =>
            this.logger.error(`Failed to cache HLS ${rawSubpath}: ${e.message}`),
          );

        this.metricsService.bytesServedTotal.inc(
          { source: 'origin' },
          rawBuffer.length,
        );
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : 'Not found';
        this.logger.warn(
          `HLS fetch failed for ${fileId}/${rawSubpath}: ${errMsg}`,
        );
        this.setHeader(res, 'Content-Type', 'application/json');
        return this.sendResponse(res, HttpStatus.NOT_FOUND, JSON.stringify({
          error: 'HLS stream not found',
        }));
      }
    }

    let responseBuffer: Buffer = rawBuffer;
    if (isPlaylist && this.edgeUrlSigningSecret) {
      const exp =
        expQuery || (Math.floor(Date.now() / 1000) + 3600).toString();
      const playlistText = rawBuffer.toString('utf-8');
      const rewrittenText = this.rewriteM3u8Playlist(
        playlistText,
        fileId,
        versionStr,
        exp,
        this.edgeUrlSigningSecret,
        rawSubpath,
      );
      responseBuffer = Buffer.from(rewrittenText, 'utf-8');
    }

    return this.sendResponse(res, HttpStatus.OK, responseBuffer);
  }

  private rewriteM3u8Playlist(
    playlist: string,
    fileId: string,
    versionStr: string,
    exp: string | number,
    secret: string,
    currentSubpath: string,
  ): string {
    const lastSlash = currentSubpath.lastIndexOf('/');
    const currentDir =
      lastSlash >= 0 ? currentSubpath.substring(0, lastSlash + 1) : '';

    return playlist
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return line;
        }

        const rewriteUri = (targetUri: string): string => {
          const cleanUri = targetUri.split('?')[0];
          const resolvedSubpath = cleanUri.startsWith('/')
            ? cleanUri.substring(1)
            : `${currentDir}${cleanUri}`;

          const signed = signEdgeSegmentUrl(
            fileId,
            versionStr,
            resolvedSubpath,
            exp,
            secret,
          );
          const sep = targetUri.includes('?') ? '&' : '?';
          return `${targetUri}${sep}v=${encodeURIComponent(versionStr)}&${signed.query}`;
        };

        if (trimmed.startsWith('#')) {
          if (trimmed.includes('URI="')) {
            return trimmed.replace(/URI="([^"]+)"/g, (_m, uri: string) => {
              return `URI="${rewriteUri(uri)}"`;
            });
          }
          return line;
        }

        return rewriteUri(trimmed);
      })
      .join('\n');
  }

  @Get(':fileId')
  @Throttle(120, 60)
  async getEdgeContent(
    @Param('fileId') fileId: string,
    @Query('v', ParseIntPipe) version: number,
    @Query('exp') expQuery: string,
    @Query('sig') sigQuery: string,
    @Headers('x-cache-fill-mode') cacheFillMode: string,
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
  ) {
    const reqStart = performance.now();
    const versionStr = version.toString();

    // Verify authentication before ANY cache read, MinIO fetch, or peer fetch
    const isServiceAuth = this.validateServiceHmac(req);
    const isSignedUrl = verifyEdgeUrl(
      fileId,
      versionStr,
      expQuery,
      sigQuery,
      this.edgeUrlSigningSecret,
    );

    if (cacheFillMode === 'peer' && !isServiceAuth) {
      return this.sendResponse(res, HttpStatus.UNAUTHORIZED, {
        error: 'Unauthorized peer request: valid service credentials required',
      });
    }

    if (!isServiceAuth && !isSignedUrl) {
      return this.sendResponse(res, HttpStatus.UNAUTHORIZED, {
        error: 'Unauthorized: valid signature or service credentials required',
      });
    }

    const activeSpan = trace.getActiveSpan();
    if (activeSpan) {
      activeSpan.setAttribute('cdn.file_id', fileId);
      activeSpan.setAttribute('cdn.version', version);
      activeSpan.setAttribute('cdn.edge_id', this.edgeNodeId);
      activeSpan.setAttribute('cdn.region', this.edgeRegion);
      const traceId = activeSpan.spanContext().traceId;
      if (traceId) this.setHeader(res, 'X-Trace-Id', traceId);
    }

    // 1. Peer-to-peer fill request from another Edge Node
    if (cacheFillMode === 'peer') {
      const buffer = await this.edgeCacheService.getBinary(fileId, versionStr, 0);
      if (buffer) {
        this.logger.log(`[Peer Mode] [Cache Hit] ${fileId} v${version}`);
        activeSpan?.setAttribute('cdn.cache_state', 'PEER_HIT');
        this.metricsService.cacheHitsTotal.inc();
        this.metricsService.bytesServedTotal.inc({ source: 'peer_cache' }, buffer.length);
        return this.sendResponse(res, HttpStatus.OK, buffer);
      }
      this.logger.log(`[Peer Mode] [Cache Miss] ${fileId} v${version} — returning 404`);
      activeSpan?.setAttribute('cdn.cache_state', 'PEER_MISS');
      throw new NotFoundException('Not found in local cache');
    }

    this.setHeader(res, 'X-CDN-Edge', this.edgeNodeId);
    this.setHeader(res, 'X-CDN-Region', this.edgeRegion);

    this.setHeader(res, 'X-Content-Type-Options', 'nosniff');
    this.setHeader(res, 'Content-Security-Policy', "sandbox; default-src 'none'");

    // 2. Direct RAM Cache Hit (Fast path)
    const cached = await this.edgeCacheService.getBinary(fileId, versionStr, 0);
    if (cached) {
      const durationSec = (performance.now() - reqStart) / 1000;
      const part = this.responsePart(req, res, cached);
      if (!part) return;
      this.logger.log(`[Cache Hit] Served ${fileId} v${version} from Edge Cache`);
      activeSpan?.setAttribute('cdn.cache_state', 'HIT');
      activeSpan?.setAttribute('cdn.bytes_served', part.body.length);
      this.metricsService.cacheHitsTotal.inc();
      this.metricsService.bytesServedTotal.inc({ source: 'ram_cache' }, part.body.length);
      this.metricsService.requestDuration.observe(
        { cache_result: 'hit', status_code: String(part.status) },
        durationSec,
      );
      this.kafkaService.emitCacheAccess({
        fileId,
        version: versionStr,
        edgeId: this.edgeNodeId,
        region: this.edgeRegion,
        eventType: 'hit',
        bytesServed: part.body.length,
        downloadLatencyMs: Math.round(performance.now() - reqStart),
        timestamp: new Date().toISOString(),
      });

      const meta = await this.edgeCacheService.getMetadata(fileId, versionStr);
      if (meta?.contentType) this.setHeader(res, 'Content-Type', meta.contentType);
      if (meta?.etag) this.setHeader(res, 'ETag', meta.etag);
      if (meta?.contentEncoding) this.setHeader(res, 'Content-Encoding', meta.contentEncoding);
      this.setHeader(res, 'X-Cache', 'HIT');
      return this.sendResponse(res, part.status, part.body);
    }

    this.logger.log(`[Cache Miss] ${fileId} v${version} — starting tiered cache fill`);
    activeSpan?.setAttribute('cdn.cache_state', 'MISS');
    this.metricsService.cacheMissesTotal.inc();

    // 3. Stampede Protection (Distributed Lock)
    const lockValue = crypto.randomUUID();
    const lockAcquired = await this.edgeCacheService.acquireStampedeLock(
      fileId,
      versionStr,
      lockValue,
    );

    if (!lockAcquired) {
      this.logger.log(`[Stampede] Lock held by another request for ${fileId} v${version}`);
      await this.sleep(500);
      const retryBuffer = await this.edgeCacheService.getBinary(fileId, versionStr, 0);
      if (retryBuffer) {
        this.logger.log(`[Stampede] Resolved from cache after wait for ${fileId} v${version}`);
        this.metricsService.cacheHitsTotal.inc();
        const meta = await this.edgeCacheService.getMetadata(fileId, versionStr);
        if (meta?.contentEncoding) this.setHeader(res, 'Content-Encoding', meta.contentEncoding);
        if (meta?.contentType) this.setHeader(res, 'Content-Type', meta.contentType);
        this.setHeader(res, 'X-Cache', 'HIT');
        const part = this.responsePart(req, res, retryBuffer);
        if (part) return this.sendResponse(res, part.status, part.body);
        return;
      }
      return this.streamFromOriginDirect(fileId, version, res);
    }

    try {
      // 4. Placement Lookup from Core
      let placement: PlacementResponse | null = null;
      try {
        const placementPath = `/api/v1/internal/placement/${fileId}/v/${version}`;
        const response = await firstValueFrom(
          this.httpService.get(
            `${this.coreApiUrl}${placementPath}`,
            {
              headers: {
                ...this.getInternalAuthHeaders('GET', placementPath),
                'X-Edge-Node-Id': this.edgeNodeId,
              },
            },
          ),
        );
        placement = response.data;
      } catch (error: any) {
        this.logger.error(`[Placement] Lookup failed: ${error.message}`);
      }

      // 5. Tiered Peer Fetch
      if (placement && placement.responsibleReplicas.length > 0) {
        const peers = placement.responsibleReplicas.slice(0, this.peerMaxAttempts);

        for (const peer of peers) {
          try {
            this.logger.log(
              `[Peer Fetch] Trying ${peer.edgeId} (${peer.region}, ${peer.distanceKm}km)`,
            );

            const peerTarget = this.resolvePeerEndpoint(peer.edgeId, peer.endpoint);
            const peerPath = `/edge/content/${fileId}?v=${version}`;
            const peerHeaders = this.getInternalAuthHeaders('GET', peerPath);
            const peerResponse = await this.httpService.axiosRef.get(
              `${peerTarget}${peerPath}`,
              {
                headers: {
                  ...peerHeaders,
                  'X-Cache-Fill-Mode': 'peer',
                },
                responseType: 'arraybuffer',
                timeout: this.peerTimeout,
                validateStatus: (status) => status === 200 || status === 404,
              },
            );

            if (peerResponse.status === 200) {
              const buffer = Buffer.from(peerResponse.data);
              this.logger.log(
                `[Peer Fetch] Success from ${peer.edgeId} (${buffer.length} bytes)`,
              );

              const metadata = this.buildCacheMetadata(placement);
              await this.edgeCacheService.cacheFile(fileId, versionStr, metadata, buffer);
              this.logger.log(`[Peer Fetch] Cached ${fileId} v${version} locally`);

              const durationSec = (performance.now() - reqStart) / 1000;
              const part = this.responsePart(req, res, buffer);
              if (!part) return;
              this.metricsService.peerFetchesTotal.inc({ peer_id: peer.edgeId, status: 'success' });
              this.metricsService.bytesServedTotal.inc({ source: 'peer_cache' }, part.body.length);
              this.metricsService.requestDuration.observe(
                { cache_result: 'peer_fill', status_code: String(part.status) },
                durationSec,
              );
              this.kafkaService.emitCacheAccess({
                fileId,
                version: versionStr,
                edgeId: this.edgeNodeId,
                region: this.edgeRegion,
                eventType: 'peer_fill',
                bytesServed: part.body.length,
                downloadLatencyMs: Math.round(performance.now() - reqStart),
                timestamp: new Date().toISOString(),
              });

              if (metadata.contentEncoding) this.setHeader(res, 'Content-Encoding', metadata.contentEncoding);
              this.setHeader(res, 'Content-Type', metadata.contentType);
              this.setHeader(res, 'X-Cache', 'PEER_HIT');
              return this.sendResponse(res, part.status, part.body);
            }

            this.logger.log(`[Peer Fetch] ${peer.edgeId} returned 404, trying next`);
            this.metricsService.peerFetchesTotal.inc({ peer_id: peer.edgeId, status: 'miss' });
          } catch (error: any) {
            this.logger.warn(
              `[Peer Fetch] ${peer.edgeId} failed: ${error.message}, trying next`,
            );
            this.metricsService.peerFetchesTotal.inc({ peer_id: peer.edgeId, status: 'error' });
          }
        }

        this.logger.log(`[Peer Fetch] All peers exhausted for ${fileId} v${version}`);
      }

      // 6. Origin MinIO Fallback
      const origin = placement ?? await this.originMetadata(fileId, version);
      const storagePath = origin?.storagePath;

      if (!origin || !storagePath) {
        this.logger.error(`[Origin Fallback] No storage path for ${fileId} v${version}`);
        return this.sendResponse(res, HttpStatus.NOT_FOUND, 'File not found');
      }

      this.logger.log(`[Origin Fallback] Fetching ${fileId} v${version} from MinIO`);

      const stream = await this.minioService.getObjectStream(storagePath);
      const chunks: Buffer[] = [];

      await new Promise<void>((resolve, reject) => {
        stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        stream.on('end', () => resolve());
        stream.on('error', (err: Error) => reject(err));
      });

      const fullBuffer = Buffer.concat(chunks);

      if (fullBuffer.length <= 100 * 1024 * 1024) {
        const metadata = this.buildCacheMetadata(origin);
        await this.edgeCacheService.cacheFile(fileId, versionStr, metadata, fullBuffer);
        this.logger.log(`[Origin Fallback] Cached ${fileId} v${version} locally (${fullBuffer.length} bytes)`);
      }

      const durationSec = (performance.now() - reqStart) / 1000;
      const part = this.responsePart(req, res, fullBuffer);
      if (!part) return;
      this.metricsService.bytesServedTotal.inc({ source: 'origin_stream' }, part.body.length);
      this.metricsService.requestDuration.observe(
        { cache_result: 'origin_fill', status_code: String(part.status) },
        durationSec,
      );
      this.kafkaService.emitCacheAccess({
        fileId,
        version: versionStr,
        edgeId: this.edgeNodeId,
        region: this.edgeRegion,
        eventType: 'miss',
        bytesServed: part.body.length,
        downloadLatencyMs: Math.round(performance.now() - reqStart),
        timestamp: new Date().toISOString(),
      });

      if (origin.isCompressed) this.setHeader(res, 'Content-Encoding', 'gzip');
      if (origin.mimeType) this.setHeader(res, 'Content-Type', origin.mimeType);
      this.setHeader(res, 'X-Cache', 'MISS');
      return this.sendResponse(res, part.status, part.body);
    } catch (error: any) {
      
      this.logger.error(`[Total Failure] ${fileId} v${version}: ${error.message}`);
      const headersSent = res.sent || (res as any).headersSent || (res as any).raw?.headersSent;
      if (!headersSent) {
        return this.sendResponse(res, HttpStatus.BAD_GATEWAY, 'Failed to retrieve file');
      }
    } finally {
      
      await this.edgeCacheService.releaseStampedeLock(fileId, versionStr, lockValue);
    }
  }

  // Slice only the response. Cache fills and service-to-service peer reads stay whole.
  private responsePart(req: FastifyRequest, res: FastifyReply, body: Buffer) {
    this.setHeader(res, 'Accept-Ranges', 'bytes');
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (!match || (!match[1] && !match[2])) return { status: HttpStatus.OK, body };
    const size = body.length;
    const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start > end || start >= size) {
      this.setHeader(res, 'Content-Range', `bytes */${size}`);
      this.sendResponse(res, HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE, Buffer.alloc(0));
      return;
    }
    this.setHeader(res, 'Content-Range', `bytes ${start}-${end}/${size}`);
    return { status: HttpStatus.PARTIAL_CONTENT, body: body.subarray(start, end + 1) };
  }

  @Post(':fileId/purge')
  @HttpCode(HttpStatus.OK)
  @Throttle(20, 60)
  async purgeLocalCache(
    @Param('fileId') fileId: string,
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
  ) {
    if (!this.validateServiceHmac(req)) {
      return this.sendResponse(res, HttpStatus.UNAUTHORIZED, {
        error: 'Unauthorized: internal service credentials required to purge edge cache',
      });
    }
    await this.edgeCacheService.evictFile(fileId);
    this.logger.log(`[Cache Purged] Evicted file ${fileId} from edge file cache`);
    return this.sendResponse(res, HttpStatus.OK, {
      success: true,
      edgeNodeId: this.edgeNodeId,
      fileId,
      message: 'Local file cache evicted',
    });
  }

  
  
  

  
  private async originMetadata(fileId: string, version: number): Promise<PlacementResponse | null> {
    try {
      const metaPath = `/api/v1/internal/metadata/files/${fileId}/versions/${version}`;
      const response = await firstValueFrom(
        this.httpService.get(
          `${this.coreApiUrl}${metaPath}`,
          { headers: this.getInternalAuthHeaders('GET', metaPath) },
        ),
      );
      return response.data;
    } catch {
      return null;
    }
  }

  
  private buildCacheMetadata(placement: PlacementResponse): CacheMetadata {
    return {
      ownerId: placement.ownerId,
      contentType: placement.mimeType,
      contentEncoding: placement.isCompressed ? 'gzip' : undefined,
      size: parseInt(placement.size, 10),
      checksum: placement.checksum,
      etag: `"${placement.checksum}"`,
      cacheControl: 'public, max-age=31536000, immutable',
    };
  }

  
  private async streamFromOriginDirect(
    fileId: string,
    version: number,
    res: FastifyReply,
  ): Promise<void> {
    try {
      const origin = await this.originMetadata(fileId, version);
      const storagePath = origin?.storagePath;
      if (!storagePath) {
        this.sendResponse(res, HttpStatus.NOT_FOUND, 'File not found');
        return;
      }
      const stream = await this.minioService.getObjectStream(storagePath);
      if (origin?.isCompressed) this.setHeader(res, 'Content-Encoding', 'gzip');
      if (origin?.mimeType) this.setHeader(res, 'Content-Type', origin.mimeType);
      return this.sendResponse(res, HttpStatus.OK, stream);
    } catch {
      const headersSent = res.sent || (res as any).headersSent || (res as any).raw?.headersSent;
      if (!headersSent) {
        this.sendResponse(res, HttpStatus.BAD_GATEWAY, 'Failed to retrieve file');
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
