import { validateConfig } from './common/security/production-config';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { MinioModule } from './common/minio/minio.module';
import { UploadModule } from './upload/upload.module';
import { DownloadModule } from './download/download.module';
import { MetadataModule } from './metadata/metadata.module';
import { KafkaModule } from './common/kafka/kafka.module';
import { CacheManagerModule } from './common/cache-manager/cache-manager.module';
import { HealthCheckModule } from './common/health-check/health-check.module';
import { ReplicationModule } from './replication/replication.module';
import { RoutingModule } from './common/routing/routing.module';
import { EdgeContentModule } from './edge-content/edge-content.module';
import { PlacementModule } from './placement/placement.module';
import { MetricsModule } from './metrics/metrics.module';
import { TelemetryModule } from './telemetry/telemetry.module';
import { TranscodingModule } from './transcoding/transcoding.module';

import { APP_GUARD } from '@nestjs/core';
import { RateLimitGuard } from './common/guards/rate-limit.guard';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateConfig,
      envFilePath: '../../.env',
    }),

    PrismaModule,

    MinioModule,
    KafkaModule,
    CacheManagerModule,
    HealthCheckModule,
    ReplicationModule,
    RoutingModule,
    EdgeContentModule,

    AuthModule,
    UploadModule,
    DownloadModule,
    MetadataModule,
    PlacementModule,
    MetricsModule,
    TelemetryModule,
    TranscodingModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: RateLimitGuard,
    },
  ],
})
export class AppModule {}
