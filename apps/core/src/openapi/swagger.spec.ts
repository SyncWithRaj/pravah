import { Test } from '@nestjs/testing';
import type { OperationObject } from '@nestjs/swagger';
import inject from 'light-my-request';
import { createHash } from 'node:crypto';
import type { RequestListener } from 'node:http';
import { AppController } from '../app.controller';
import {
  ApiKeyController,
  AdminApiKeyController,
} from '../auth/api-key/api-key.controller';
import { AuthController } from '../auth/auth.controller';
import { CacheManagerController } from '../common/cache-manager/cache-manager.controller';
import { HealthCheckController } from '../common/health-check/health-check.controller';
import { DownloadController } from '../download/download.controller';
import { MetadataController } from '../metadata/metadata.controller';
import { MetricsController } from '../metrics/metrics.controller';
import { DlqController } from '../replication/dlq.controller';
import { ReplicationController } from '../replication/replication.controller';
import { TranscodingController } from '../transcoding/transcoding.controller';
import { UploadController } from '../upload/upload.controller';

import type { INestApplication } from '@nestjs/common';
import { createDocument } from './document';
import { setupSwagger } from './swagger';

describe('Pravah API discovery', () => {
  let app: INestApplication;
  let doc: ReturnType<typeof createDocument>;
  let paths: Record<string, Record<string, OperationObject>>;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        AuthController,
        ApiKeyController,
        AdminApiKeyController,
        UploadController,
        MetadataController,
        DownloadController,
        TranscodingController,
        HealthCheckController,
        CacheManagerController,
        ReplicationController,
        DlqController,
        AppController,
        MetricsController,
      ],
    })
      .useMocker(() => ({}))
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    doc = createDocument(app, 'api/v1');
    paths = doc.paths as typeof paths;
  });
  afterAll(async () => {
    await app?.close();
  });
  it('uses real DTOs and resolves request references', () => {
    expect(doc.components?.schemas?.LoginDto).toMatchObject({
      properties: { password: { format: 'password', writeOnly: true } },
    });
    expect(paths['/auth/login'].post.requestBody).toMatchObject({
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/LoginDto' },
        },
      },
    });
    for (const [, name] of JSON.stringify(paths).matchAll(
      /#\/components\/schemas\/(\w+)/g,
    ))
      expect(doc.components?.schemas).toHaveProperty(name);
  });
  it('documents all 38 user operations with unique IDs and excludes service routes', () => {
    const operations = Object.values(paths).flatMap((path) =>
      Object.values(path),
    );
    expect(doc.servers).toEqual([{ url: '/api/v1' }]);
    expect(operations).toHaveLength(38);
    expect(new Set(operations.map((op) => op.operationId)).size).toBe(38);
    expect(Object.keys(paths).join(' ')).not.toMatch(
      /internal|heartbeat|edge\/content|metadata\/purge/,
    );
    for (const [path, methods] of Object.entries(paths)) {
      for (const operation of Object.values(methods)) {
        for (const [, name] of path.matchAll(/\{(\w+)\}/g)) {
          expect(operation.parameters).toContainEqual(
            expect.objectContaining({ in: 'path', name, required: true }),
          );
        }
      }
    }
  });
  it('keeps public, JWT-only and unified auth distinct', () => {
    expect(paths['/auth/login'].post.security).toEqual([]);
    expect(paths['/auth/api-keys'].post.security).toEqual([{ bearer: [] }]);
    expect(paths['/admin/api-keys'].get.security).toEqual([{ bearer: [] }]);
    expect(paths['/metadata/files'].get.security).toEqual([
      { bearer: [] },
      { apiKey: [] },
    ]);
    expect(paths['/admin/cache/purge'].post.description).toBe(
      'User roles: ADMIN',
    );
    expect(paths['/admin/cache/purge'].post.responses).toHaveProperty('200');
    expect(paths['/upload/init'].post.responses).toHaveProperty('201');
  });
  it('describes the binary chunk form and partial delivery', () => {
    expect(
      paths['/upload/{fileId}/chunk/{chunkIndex}'].put.requestBody,
    ).toMatchObject({
      required: true,
      content: {
        'multipart/form-data': {
          schema: {
            required: ['file', 'checksum'],
            properties: {
              file: { format: 'binary' },
              checksum: { type: 'string' },
            },
          },
        },
      },
    });
    expect(paths['/download/{fileId}'].get.responses).toMatchObject({
      206: { description: 'Partial response' },
      302: { description: 'Signed edge redirect. Do not forward credentials.' },
      416: { description: 'Unsatisfiable byte range' },
    });
    expect(paths['/download/{fileId}/hls'].get.parameters).toContainEqual(
      expect.objectContaining({
        in: 'header',
        name: 'X-Test-Client-Region',
        required: true,
      }),
    );
  });
  it.each([
    ['production', 'true', false],
    ['test', 'true', false],
    ['development', 'false', false],
    ['development', 'true', true],
  ] as const)(
    'gates the UI and JSON in %s with enabled=%s',
    async (env, enabled, expected) => {
      const module = await Test.createTestingModule({
        controllers: [AuthController],
      })
        .useMocker(() => ({}))
        .compile();
      const server = module.createNestApplication();
      const old = jest.replaceProperty(process, 'env', {
        ...process.env,
        NODE_ENV: env,
        SWAGGER_ENABLED: enabled,
      });
      try {
        setupSwagger(server, 'api/v1');
        await server.init();
        const handler = server
          .getHttpAdapter()
          .getInstance() as RequestListener;
        const get = (url: string) => inject(handler, { method: 'GET', url });
        const status = expected ? 200 : 404;
        const html = await get('/api/docs');
        expect(html.statusCode).toBe(status);
        expect((await get('/api/docs/openapi.json')).statusCode).toBe(status);
        if (expected) {
          for (const [, css] of html.payload.matchAll(
            /<style>([\s\S]*?)<\/style>/g,
          )) {
            const hash = createHash('sha256').update(css).digest('base64');
            expect(html.headers['content-security-policy']).toContain(
              'sha256-' + hash,
            );
          }
          const init = await get('/api/docs/swagger-ui-init.js');
          expect(init.payload).toContain('Only same-origin');
          for (const asset of [
            'swagger-ui.css',
            'swagger-ui-bundle.js',
            'swagger-ui-standalone-preset.js',
          ]) {
            expect((await get('/api/docs/' + asset)).statusCode).toBe(200);
          }
        }
      } finally {
        old.restore();
        await server.close();
      }
    },
  );
});
