import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CacheManagerService } from './cache-manager.service';
import { KafkaModule } from '../kafka/kafka.module';
import { HealthCheckModule } from '../health-check/health-check.module';
import { EdgePurgeService } from './edge-purge.service';
import { CacheManagerController } from './cache-manager.controller';
import { AuthModule } from '../../auth/auth.module';

@Module({
  imports: [ConfigModule, KafkaModule, HealthCheckModule, AuthModule],
  controllers: [CacheManagerController],
  providers: [CacheManagerService, EdgePurgeService],
  exports: [CacheManagerService, EdgePurgeService],
})
export class CacheManagerModule {}
