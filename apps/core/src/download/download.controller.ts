import {
  Controller,
  ServiceUnavailableException,
  Header,
  Get,
  Param,
  Res,
  Req,
  UseGuards,
  ParseIntPipe,
  Query,
} from '@nestjs/common';
import { Response, Request } from 'express';
import { DownloadService, DownloadResult } from './download.service';
import { UnifiedAuthGuard, CurrentUser } from '../auth';
import { User } from '@prisma/client';
import { RoutingService } from '../common/routing/routing.service';
import { trace } from '@opentelemetry/api';
import { ConfigService } from '@nestjs/config';
import {
  signEdgeSegmentUrl,
  signEdgeUrl,
} from '../common/security/edge-url.util';

@UseGuards(UnifiedAuthGuard)
@Controller('download')
export class DownloadController {
  constructor(
    private readonly downloadService: DownloadService,
    private readonly routingService: RoutingService,
    private readonly configService: ConfigService,
  ) {}

  private applyHeaders(res: Response, result: DownloadResult, isRange = false) {
    if (result.cacheStatus) res.setHeader('X-Cache', result.cacheStatus);
    if (result.etag) res.setHeader('ETag', result.etag);
    if (result.cacheControl)
      res.setHeader('Cache-Control', result.cacheControl);
    if (result.contentType) res.setHeader('Content-Type', result.contentType);
    if (result.contentEncoding)
      res.setHeader('Content-Encoding', result.contentEncoding);
    if (result.contentLength)
      res.setHeader('Content-Length', result.contentLength.toString());

    res.setHeader('Accept-Ranges', 'bytes');

    if (result.fileName) {
      const disposition = isRange ? 'inline' : 'attachment';
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="${result.fileName}"`,
      );
    }

    if (isRange && result.contentRange) {
      res.setHeader('Content-Range', result.contentRange);
    }
  }

  @Get(':fileId')
  async downloadFile(
    @CurrentUser() user: Omit<User, 'passwordHash'>,
    @Param('fileId') fileId: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const rangeHeader = req.headers.range;
    const ifNoneMatch = req.headers['if-none-match'];
    const clientRegion = req.headers['x-test-client-region'] as string;

    const routingDecision = this.routingService.selectBestEdge(clientRegion);

    const activeSpan = trace.getActiveSpan();
    if (activeSpan) {
      activeSpan.setAttribute('cdn.file_id', fileId);
      activeSpan.setAttribute('cdn.user_id', user.id);
      const traceId = activeSpan.spanContext().traceId;
      if (traceId) res.setHeader('X-Trace-Id', traceId);
    }

    if (routingDecision) {
      const { edge, distanceKm, strategy } = routingDecision;

      if (activeSpan) {
        activeSpan.setAttribute('cdn.edge_name', edge.name);
        activeSpan.setAttribute('cdn.edge_region', edge.region);
        activeSpan.setAttribute('cdn.strategy', strategy);
        activeSpan.setAttribute('cdn.distance_km', distanceKm ?? 0);
      }

      const currentVersion = await this.downloadService.getCurrentVersion(
        user.id,
        fileId,
      );
      const secret =
        this.configService.get<string>('EDGE_URL_SIGNING_SECRET') ||
        process.env.EDGE_URL_SIGNING_SECRET ||
        '';
      const signed = signEdgeUrl(fileId, currentVersion, 120, secret);
      const redirectUrl = `${edge.endpointUrl}/edge/content/${fileId}?v=${currentVersion}&${signed.query}`;

      res.setHeader('X-CDN-Edge', edge.name);
      res.setHeader('X-CDN-Region', edge.region);
      res.setHeader(
        'X-CDN-Distance-Km',
        distanceKm === null ? 'N/A' : distanceKm.toString(),
      );
      res.setHeader('X-CDN-Strategy', strategy);

      return res.redirect(302, redirectUrl);
    }

    const result = await this.downloadService.downloadCurrentVersion(
      user.id,
      fileId,
      ifNoneMatch,
      rangeHeader,
    );

    if (result.isNotModified) {
      if (result.etag) res.setHeader('ETag', result.etag);
      if (result.cacheControl)
        res.setHeader('Cache-Control', result.cacheControl);
      return res.status(304).send();
    }

    this.applyHeaders(res, result, !!rangeHeader);
    res.status(rangeHeader ? 206 : 200);
    result.stream!.pipe(res);
  }

  @Get(':fileId/hls')
  @Header('Cache-Control', 'private, no-store')
  async getHlsMaster(
    @CurrentUser() user: Omit<User, 'passwordHash'>,
    @Param('fileId') fileId: string,
    @Req() req: Request,
  ) {
    const version = await this.downloadService.getCurrentVersion(
      user.id,
      fileId,
    );
    const route = this.routingService.selectBestEdge(
      req.headers['x-test-client-region'] as string,
    );
    if (!route) throw new ServiceUnavailableException('No eligible edge');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const { query } = signEdgeSegmentUrl(
      fileId,
      version,
      'master.m3u8',
      exp,
      this.configService.getOrThrow<string>('EDGE_URL_SIGNING_SECRET'),
    );
    return {
      url: `${route.edge.endpointUrl}/edge/content/${fileId}/hls/master.m3u8?v=${version}&${query}`,
      edgeId: route.edge.id,
      version,
      exp,
    };
  }

  @Get(':fileId/signed')
  async getSignedUrl(
    @CurrentUser() user: Omit<User, 'passwordHash'>,
    @Param('fileId') fileId: string,
    @Query('download') download?: string,
  ) {
    const forceDownload = download === 'true';
    return this.downloadService.getSignedDownloadUrl(
      user.id,
      fileId,
      forceDownload,
    );
  }

  @Get(':fileId/versions/:versionNumber')
  async downloadVersion(
    @CurrentUser() user: Omit<User, 'passwordHash'>,
    @Param('fileId') fileId: string,
    @Param('versionNumber', ParseIntPipe) versionNumber: number,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // Authorize before routing: the redirect path signs an edge URL and never
    // reaches processDownload(), which is where the ownership check used to live.
    await this.downloadService.assertVersionAccess(
      user.id,
      fileId,
      versionNumber,
    );

    const rangeHeader = req.headers.range;
    const ifNoneMatch = req.headers['if-none-match'];
    const clientRegion = req.headers['x-test-client-region'] as string;

    const routingDecision = this.routingService.selectBestEdge(clientRegion);

    if (routingDecision) {
      const { edge, distanceKm, strategy } = routingDecision;
      const secret =
        this.configService.get<string>('EDGE_URL_SIGNING_SECRET') ||
        process.env.EDGE_URL_SIGNING_SECRET ||
        '';
      const signed = signEdgeUrl(fileId, versionNumber, 120, secret);
      const redirectUrl = `${edge.endpointUrl}/edge/content/${fileId}?v=${versionNumber}&${signed.query}`;

      res.setHeader('X-CDN-Edge', edge.name);
      res.setHeader('X-CDN-Region', edge.region);
      res.setHeader(
        'X-CDN-Distance-Km',
        distanceKm === null ? 'N/A' : distanceKm.toString(),
      );
      res.setHeader('X-CDN-Strategy', strategy);

      return res.redirect(302, redirectUrl);
    }

    const result = await this.downloadService.downloadSpecificVersion(
      user.id,
      fileId,
      versionNumber,
      ifNoneMatch,
      rangeHeader,
    );

    if (result.isNotModified) {
      if (result.etag) res.setHeader('ETag', result.etag);
      if (result.cacheControl)
        res.setHeader('Cache-Control', result.cacheControl);
      return res.status(304).send();
    }

    this.applyHeaders(res, result, !!rangeHeader);
    res.status(rangeHeader ? 206 : 200);
    result.stream!.pipe(res);
  }
}
