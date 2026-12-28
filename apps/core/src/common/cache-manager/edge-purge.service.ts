import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  HealthCheckService,
  EdgeNodeRecord,
} from '../health-check/health-check.service';
import { signServiceRequest } from '../security/service-hmac.util';

@Injectable()
export class EdgePurgeService {
  constructor(
    private readonly health: HealthCheckService,
    private readonly config: ConfigService,
  ) {}

  async purge(fileId: string) {
    // Include unhealthy nodes too. A missed heartbeat doesn't prove eviction.
    return Promise.all(
      this.health.getAllNodes().map(async (node) => ({
        edgeId: node.id,
        confirmed: await this.purgeNode(node, fileId),
      })),
    );
  }

  private async purgeNode(
    node: EdgeNodeRecord,
    fileId: string,
  ): Promise<boolean> {
    const secret = this.config.get<string>('INTERNAL_SERVICE_SECRET');
    if (!secret || !/^[a-zA-Z0-9_-]+$/.test(fileId)) return false;

    try {
      // Docker advertises localhost URLs to browsers. Use service DNS from Core.
      const overrides = this.config.get<string>('EDGE_PURGE_ORIGINS');
      const target = overrides
        ? overrides
            .split(',')
            .map((entry) => entry.trim())
            .find((entry) => entry.startsWith(node.id + '='))
            ?.slice(node.id.length + 1)
        : node.endpointUrl;
      if (!target) return false;
      const url = new URL(target);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password
      )
        return false;
      const path = '/edge/content/' + fileId + '/purge';
      const response = await fetch(url.origin + path, {
        method: 'POST',
        headers: signServiceRequest('core-app', 'POST', path, secret),
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return false;
      }
      const ack = (await response.json()) as {
        success?: boolean;
        edgeNodeId?: string;
        fileId?: string;
      };
      return (
        ack.success === true &&
        ack.edgeNodeId === node.id &&
        ack.fileId === fileId
      );
    } catch {
      // Never forward internal endpoints, signatures or transport errors to the UI.
      return false;
    }
  }
}
