import { KafkaContext, ServerKafka } from '@nestjs/microservices';
import { Test } from '@nestjs/testing';
import { ApiKeyGuard, InterServiceGuard, JwtAuthGuard } from '../auth';
import { ReplicationController } from '../replication/replication.controller';
import { ReplicationService } from '../replication/replication.service';
import { AnalyticsService } from './analytics.service';
import { TelemetryController } from './telemetry.controller';
import { TelemetryGateway } from './telemetry.gateway';

describe('Core Kafka edge health delivery', () => {
  it.each(['telemetry first', 'replication first'])(
    'broadcasts every transition and schedules repair only on DOWN (%s)',
    async (order) => {
      const broadcastHealthChange = jest.fn();
      const handleEdgeCrashFailover = jest.fn().mockResolvedValue(undefined);
      const controllers = [TelemetryController, ReplicationController];
      const moduleRef = await Test.createTestingModule({
        controllers:
          order === 'telemetry first' ? controllers : controllers.reverse(),
        providers: [
          AnalyticsService,
          { provide: ApiKeyGuard, useValue: {} },
          { provide: InterServiceGuard, useValue: {} },
          { provide: JwtAuthGuard, useValue: {} },
          { provide: TelemetryGateway, useValue: { broadcastHealthChange } },
          {
            provide: ReplicationService,
            useValue: { handleEdgeCrashFailover },
          },
        ],
      }).compile();

      // Register both controllers through the real Nest transport without opening a broker.
      const kafka = new ServerKafka({});
      const app = moduleRef.createNestMicroservice({ strategy: kafka });
      try {
        await app.init();
        const pattern = 'edge.health_changed';
        const edgeId = 'edge-node-03';
        const changes = [
          ['HEALTHY', 'DEGRADED'],
          ['DEGRADED', 'DOWN'],
          ['DOWN', 'HEALTHY'],
        ].map(([oldStatus, newStatus]) => ({
          edgeId,
          oldStatus,
          newStatus,
          timestamp: new Date().toISOString(),
        }));
        for (const data of changes) {
          await kafka.handleEvent(
            pattern,
            { pattern, data },
            {} as KafkaContext,
          );
        }
        expect(broadcastHealthChange.mock.calls).toEqual(
          changes.map((data) => [data]),
        );
        expect(handleEdgeCrashFailover.mock.calls).toEqual([[edgeId]]);
      } finally {
        await app.close();
      }
    },
  );
});
