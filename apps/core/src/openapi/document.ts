import type { INestApplication, Type } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import {
  DocumentBuilder,
  SwaggerModule,
  type OperationObject,
  type OpenAPIObject,
} from '@nestjs/swagger';
import { JwtAuthGuard, ROLES_KEY, UnifiedAuthGuard } from '../auth';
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

type Schema = Record<string, unknown>;
interface Operation {
  summary: string;
  body?: Schema;
  multipart?: boolean;
  parameters?: Schema[];
  response?: Schema;
  responses?: Record<string, Schema>;
}

const string = { type: 'string' };
const password = { ...string, format: 'password', writeOnly: true };
const uuid = { ...string, format: 'uuid' };
const integer = { type: 'integer' };
const boolean = { type: 'boolean' };
const array = (items: Schema) => ({ type: 'array', items });
const object = (properties: Schema, required?: string[]) => ({
  type: 'object',
  properties,
  required,
});
const body = (properties: Schema, required = Object.keys(properties)) => ({
  ...object(properties, required),
  additionalProperties: false,
});
const content = (schema: Schema, media = 'application/json') => ({
  [media]: { schema },
});
const query = (name: string, schema: Schema) => ({ name, in: 'query', schema });
const header = (name: string, description: string, required = false) => ({
  name,
  in: 'header',
  description,
  required,
  schema: string,
});
const region = 'X-Test-Client-Region';
const binary = content(
  { ...string, format: 'binary' },
  'application/octet-stream',
);
const download = {
  parameters: [
    header('Range', 'For example, bytes=0-1023 on an uncompressed file.'),
    header('If-None-Match', 'An ETag from a prior Core response.'),
    header(
      region,
      'Leave blank to download directly. Regional redirects are blocked in Swagger UI to protect credentials. Use Request Explorer to follow them.',
    ),
  ],
  responses: {
    200: { description: 'File bytes', content: binary },
    206: { description: 'Partial response', content: binary },
    302: { description: 'Signed edge redirect. Do not forward credentials.' },
    304: { description: 'ETag matched' },
    416: { description: 'Unsatisfiable byte range' },
  },
};
const user = object({
  id: uuid,
  email: string,
  username: string,
  role: string,
});
const tokens = { access_token: string, refresh_token: string };
const fileId = body({ fileId: uuid });
const session = {
  body: body(
    {
      name: { ...string, example: 'sample.bin' },
      mimeType: { ...string, example: 'application/octet-stream' },
      totalSize: { ...integer, minimum: 1, example: 1024 },
      totalChunks: { ...integer, minimum: 1, maximum: 10000, example: 1 },
      fullFileChecksum: string,
    },
    ['name', 'mimeType', 'totalSize', 'totalChunks'],
  ),
  response: object({
    fileId: uuid,
    name: string,
    totalChunks: integer,
    status: string,
  }),
};
const job = object({
  id: uuid,
  fileId: uuid,
  edgeNodeId: string,
  attempts: integer,
  isDeadLetter: boolean,
});
// Nest owns route discovery, HTTP status codes and DTO schemas. Only publish
// operations explicitly selected below, excluding aliases and service routes.
export function createDocument(app: INestApplication, prefix: string) {
  const config = new DocumentBuilder()
    .setTitle('Pravah Core API')
    .setVersion('1')
    .setDescription(
      'Development console. Use Authorize with a raw access token or one API key. Changes affect real data. Clear credentials after use.',
    )
    .addServer('/' + prefix)
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', in: 'header', name: 'X-API-Key' }, 'apiKey')
    .build();
  const doc = SwaggerModule.createDocument(app, config, {
    ignoreGlobalPrefix: true,
  });
  const routes = new Map<
    string,
    { path: string; verb: string; operation: OperationObject }
  >();
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const [verb, operation] of Object.entries(item) as [
      string,
      OperationObject,
    ][]) {
      if (operation.operationId)
        routes.set(operation.operationId.replace(/\[0\]$/, ''), {
          path,
          verb,
          operation,
        });
    }
  }
  const paths: OpenAPIObject['paths'] = {};
  function group<T extends object>(
    controller: Type<T>,
    tag: string,
    specs: Partial<Record<keyof T, Operation>>,
  ) {
    const prototype = controller.prototype as T;
    for (const key of Object.keys(specs) as (keyof T & string)[]) {
      const spec = specs[key]!;
      const handler = prototype[key];
      if (typeof handler !== 'function')
        throw new Error('Missing handler ' + key);
      const id = controller.name + '_' + key;
      const route = routes.get(id);
      if (!route) continue;
      const { path, verb, operation } = route;
      const code =
        Object.keys(operation.responses).find((status) =>
          status.startsWith('2'),
        ) ?? '200';
      const parameters = Array.from(
        path.matchAll(/\{(\w+)\}/g),
        ([, name]) => ({
          in: 'path',
          name,
          required: true,
          schema:
            name === 'chunkIndex'
              ? { ...integer, minimum: 0 }
              : name === 'versionNumber'
                ? { ...integer, minimum: 1 }
                : string,
        }),
      );
      const guards = [controller, handler].flatMap(
        (target) =>
          (Reflect.getMetadata(GUARDS_METADATA, target) as
            unknown[] | undefined) ?? [],
      );
      const security: Record<string, string[]>[] = [];
      if (guards.includes(UnifiedAuthGuard))
        security.push({ bearer: [] }, { apiKey: [] });
      else if (guards.includes(JwtAuthGuard)) security.push({ bearer: [] });
      const roles = (Reflect.getMetadata(ROLES_KEY, handler) ??
        Reflect.getMetadata(ROLES_KEY, controller)) as string[] | undefined;
      const media = spec.multipart ? 'multipart/form-data' : 'application/json';
      const documented = {
        ...operation,
        operationId: id,
        tags: [tag],
        summary: spec.summary,
        description: roles
          ? 'User roles: ' +
            roles.filter((role) => role !== 'INTERNAL').join(', ')
          : undefined,
        security,
        parameters: [...parameters, ...(spec.parameters ?? [])],
        requestBody: spec.body
          ? { required: true, content: content(spec.body, media) }
          : operation.requestBody,
        responses: {
          [code]: {
            description: 'Successful response',
            content: spec.response ? content(spec.response) : undefined,
          },
          ...((spec.body || operation.requestBody) && {
            400: { description: 'Invalid request' },
          }),
          ...(security.length > 0 && {
            401: { description: 'Credentials missing or invalid' },
            403: { description: 'Role or ownership check failed' },
          }),
          429: { description: 'Rate limit exceeded' },
          ...spec.responses,
        },
      };
      paths[path] = { ...paths[path], [verb]: documented };
    }
  }

  group(AuthController, 'Authentication', {
    register: {
      summary: 'Create a USER account',
      response: user,
    },
    login: {
      summary: 'Sign in with username or email',
      response: object({ ...tokens, user }),
      responses: { 401: { description: 'Invalid credentials' } },
    },
    refresh: {
      summary: 'Rotate both tokens once. Reuse revokes the session family.',
      body: body({ refresh_token: password }),
      response: object(tokens),
      responses: { 401: { description: 'Invalid or reused refresh token' } },
    },
    getProfile: { summary: 'Read your account', response: object({ user }) },
  });
  group(ApiKeyController, 'API keys', {
    createApiKey: {
      summary:
        'Issue a key. Save the plaintext now. Only admins can choose a different role.',
      body: body(
        {
          name: { ...string, minLength: 1, maxLength: 100 },
          role: { ...string, enum: ['USER', 'VIEWER', 'STREAMER', 'ADMIN'] },
          expiresInDays: { ...integer, minimum: 1, maximum: 365 },
        },
        ['name'],
      ),
      response: object({
        id: uuid,
        apiKey: string,
        keyPrefix: string,
        role: string,
      }),
    },
    listUserApiKeys: { summary: 'List your keys without secrets' },
    revokeApiKey: { summary: 'Revoke a key immediately' },
  });
  group(AdminApiKeyController, 'API keys', {
    listAllApiKeys: { summary: 'Audit keys across accounts' },
    adminRevokeApiKey: { summary: 'Revoke a key by ID across accounts' },
  });
  group(UploadController, 'Uploads', {
    initUpload: { summary: 'Start an upload session', ...session },
    initVersionUpload: {
      summary: 'Start another version of an owned file',
      ...session,
    },
    uploadChunk: {
      summary: 'Upload one part up to 50 MiB. Index starts at zero.',
      multipart: true,
      body: body({
        file: { ...string, format: 'binary' },
        checksum: {
          ...string,
          description: 'SHA-256 of the raw part in hexadecimal',
          pattern: '^[a-fA-F0-9]{64}$',
        },
      }),
      response: object({
        success: boolean,
        fileId: uuid,
        chunkIndex: integer,
        uploadedChunks: integer,
        totalChunks: integer,
      }),
      responses: { 413: { description: 'Part exceeds 50 MiB' } },
    },
    getUploadStatus: {
      summary: 'List acknowledged chunks before resuming',
      response: object({
        fileId: uuid,
        status: string,
        totalChunks: integer,
        verifiedChunks: array(integer),
      }),
    },
    completeUpload: {
      summary: 'Assemble and publish the uploaded version',
      body: fileId,
      response: object({ fileId: uuid, status: string, name: string }),
    },
  });
  group(MetadataController, 'Files', {
    getFiles: {
      summary: 'List your files',
      parameters: [
        query('page', { ...integer, minimum: 1, default: 1 }),
        query('limit', { ...integer, minimum: 1, maximum: 100, default: 10 }),
      ],
      response: object({
        data: array(object({ id: uuid, name: string, totalSize: string })),
        meta: object({
          total: integer,
          page: integer,
          limit: integer,
          totalPages: integer,
        }),
      }),
    },
    getFileDetails: { summary: 'Inspect an owned file' },
    getFileVersions: { summary: 'List versions of an owned file' },
    deleteFile: { summary: 'Permanently delete your file and all versions' },
  });
  group(DownloadController, 'Delivery', {
    downloadFile: { summary: 'Download the current version', ...download },
    downloadVersion: {
      summary: 'Download a specific version by number',
      ...download,
    },
    getSignedUrl: {
      summary: 'Create a temporary MinIO link',
      parameters: [query('download', boolean)],
      response: object({ url: string, expiresIn: integer, fileName: string }),
    },
    getHlsMaster: {
      summary: 'Sign an HLS master playlist for an owned video',
      parameters: [
        header(region, 'Use a known region such as ap-south-1.', true),
      ],
      response: object({
        url: string,
        edgeId: string,
        version: integer,
        exp: integer,
      }),
      responses: { 503: { description: 'No eligible edge' } },
    },
  });
  group(TranscodingController, 'Video', {
    getTranscodeStatus: {
      summary:
        'List transcodes by file. Streamers can inspect their own videos.',
    },
    getTranscodeByVersion: {
      summary:
        'List transcodes by version ID. Streamers can inspect their own videos.',
    },
  });
  group(HealthCheckController, 'Network', {
    getAllNodes: { summary: 'Read registered edge health and heartbeats' },
    getHealthyNodes: { summary: 'List healthy edges' },
  });
  group(CacheManagerController, 'Network', {
    purgeCache: {
      summary: 'Purge all cached versions across registered edges',
      body: fileId,
      response: object({
        success: boolean,
        allEdgesConfirmed: boolean,
        edges: array(object({ edgeId: string, confirmed: boolean })),
      }),
    },
  });
  group(ReplicationController, 'Replication', {
    getStatus: {
      summary:
        'Read replica jobs and bypass counts. Completion does not guarantee residency.',
      response: object({
        completed: integer,
        failed: integer,
        pending: integer,
        inProgress: integer,
        bypassed: integer,
        jobs: array(job),
      }),
    },
    getFailedJobs: { summary: 'List failed replication jobs' },
    retryJob: {
      summary: 'Requeue one failed job',
      body: body({ replicationId: uuid }),
    },
    triggerFailover: {
      summary: 'Request replica re-placement for an edge without stopping it',
    },
  });
  group(DlqController, 'Dead letters', {
    getAllDLQEvents: {
      summary: 'List dead letters and failed jobs',
      response: object({ total: integer, topic: string, events: array(job) }),
    },
    getDLQEventById: { summary: 'Read one replication record' },
    replayDLQEvent: {
      summary:
        'Replay the latest version by replication ID or all matching jobs by file ID',
      body: {
        oneOf: [
          body({ replicationId: uuid }),
          body({ fileId: uuid }),
          body({ event_id: uuid }),
        ],
      },
    },
    replayAll: {
      summary: 'Replay all listed jobs across the cluster',
      response: object({ replayedCount: integer, replayedIds: array(uuid) }),
    },
    purgeDLQEvent: {
      summary: 'Clear the dead-letter flag. Failed records can remain listed.',
    },
  });
  group(AppController, 'Service', {
    getHealth: {
      summary: 'Check Core liveness',
      response: object({ status: string, service: string, timestamp: string }),
    },
  });
  group(MetricsController, 'Service', {
    getMetrics: {
      summary: 'Read Prometheus metrics',
      responses: {
        200: {
          description: 'Prometheus exposition',
          content: content(string, 'text/plain'),
        },
      },
    },
  });
  // Keep only the DTOs used directly by public operations.
  const schemas = doc.components?.schemas ?? {};
  if (doc.components)
    doc.components.schemas = Object.fromEntries(
      Object.entries(schemas).filter(([name]) =>
        ['RegisterDto', 'LoginDto'].includes(name),
      ),
    );
  return { ...doc, paths };
}
