import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Logger,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';
import { CacheManagerService } from './cache-manager.service';
import { KafkaService } from '../kafka/kafka.service';
import { EdgePurgeService } from './edge-purge.service';
import { UnifiedAuthGuard, RolesGuard, Roles } from '../../auth';
import { Role } from '@prisma/client';
import { Throttle } from '../decorators/throttle.decorator';

@Controller(['admin/cache', 'metadata'])
@UseGuards(UnifiedAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.INTERNAL)
@Throttle(10, 60)
export class CacheManagerController {
  private readonly logger = new Logger(CacheManagerController.name);

  constructor(
    private readonly cacheManagerService: CacheManagerService,
    private readonly kafkaService: KafkaService,
    private readonly edges: EdgePurgeService,
  ) {}

  @Post('purge')
  @HttpCode(HttpStatus.OK)
  async purgeCache(@Body('fileId') fileId: string) {
    if (!fileId) {
      return { success: false, message: 'fileId is required' };
    }

    if (typeof fileId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(fileId)) {
      throw new BadRequestException('Invalid file id');
    }

    this.kafkaService.emitCacheInvalidate(fileId);
    const edges = await this.edges.purge(fileId);
    const confirmed = edges.filter((edge) => edge.confirmed).length;
    this.logger.log(
      `[Purge] ${fileId} confirmed by ${confirmed}/${edges.length} edges`,
    );
    return {
      success: true,
      message: 'Purge event broadcasted to cluster',
      edges,
      allEdgesConfirmed: edges.length > 0 && confirmed === edges.length,
    };
  }

  @EventPattern('cache.invalidate')
  async handleCacheInvalidate(@Payload() message: unknown) {
    let fileId: string | undefined;

    if (typeof message === 'object' && message !== null) {
      const msg = message as Record<string, unknown>;
      if (typeof msg.fileId === 'string') {
        fileId = msg.fileId;
      } else if (typeof msg.value === 'object' && msg.value !== null) {
        const val = msg.value as Record<string, unknown>;
        if (typeof val.fileId === 'string') {
          fileId = val.fileId;
        }
      }
    }

    if (fileId) {
      this.logger.log(
        `Received cache.invalidate event for file: ${fileId}. Evicting from RAM...`,
      );
      await this.cacheManagerService.evictFile(fileId);
    }
  }
}
