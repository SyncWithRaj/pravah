import { KafkaContext, ServerKafka } from '@nestjs/microservices';
import { Test } from '@nestjs/testing';
import { ApiKeyGuard, InterServiceGuard, JwtAuthGuard } from '../../auth';
import { TelemetryController } from '../../telemetry/telemetry.controller';
import { AnalyticsService } from '../../telemetry/analytics.service';
import { KafkaService } from '../kafka/kafka.service';
import { CacheManagerController } from './cache-manager.controller';
import { CacheManagerService } from './cache-manager.service';
import { EdgePurgeService } from './edge-purge.service';

it.each([true, false])(
  'delivers cache.invalidate to both Core handlers (cache first: %s)',
  async (cacheFirst) => {
    const evictFile = jest.fn().mockResolvedValue(undefined);
    const handleCacheInvalidation = jest.fn();
    const controllers = [CacheManagerController, TelemetryController];
    const moduleRef = await Test.createTestingModule({
      controllers: cacheFirst ? controllers : controllers.reverse(),
      providers: [
        { provide: AnalyticsService, useValue: { handleCacheInvalidation } },
        { provide: CacheManagerService, useValue: { evictFile } },
        ...[
          EdgePurgeService,
          KafkaService,
          ApiKeyGuard,
          InterServiceGuard,
          JwtAuthGuard,
        ].map((provide) => ({ provide, useValue: {} })),
      ],
    }).compile();
    const kafka = new ServerKafka({});
    const app = moduleRef.createNestMicroservice({ strategy: kafka });
    try {
      await app.init();
      const pattern = 'cache.invalidate';
      await kafka.handleEvent(
        pattern,
        { pattern, data: { fileId: 'file-1' } },
        {} as KafkaContext,
      );
      expect(evictFile.mock.calls).toEqual([['file-1']]);
      expect(handleCacheInvalidation.mock.calls).toEqual([
        ['file-1', undefined],
      ]);
    } finally {
      await app.close();
    }
  },
);
