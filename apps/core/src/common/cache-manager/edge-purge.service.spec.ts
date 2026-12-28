import { CacheManagerService } from './cache-manager.service';
import { ConfigService } from '@nestjs/config';
import { HealthCheckService } from '../health-check/health-check.service';
import { verifyServiceSignature } from '../security/service-hmac.util';
import { EdgePurgeService } from './edge-purge.service';

describe('EdgePurgeService', () => {
  const secret = 'test-only-key';
  const health = {
    getAllNodes: () =>
      ['east', 'west', 'south'].map((id) => ({
        id,
        endpointUrl: 'http://' + id + ':3001',
      })),
  } as unknown as HealthCheckService;
  const cache = {
    deferPurge: jest.fn(),
    duePurges: jest.fn(),
    acknowledgePurge: jest.fn(),
  };
  it('retries only the failed edge and removes the pending entry after acknowledgement', async () => {
    const key = JSON.stringify(['west', 'file-1']);
    cache.duePurges.mockResolvedValue([key]);
    const send = jest
      .spyOn(global, 'fetch')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(
        Response.json({ success: true, edgeNodeId: 'west', fileId: 'file-1' }),
      );
    const service = create('');
    await service.retryPending();
    expect(cache.deferPurge).toHaveBeenCalledWith('west', 'file-1');
    expect(cache.acknowledgePurge).not.toHaveBeenCalled();
    await service.retryPending();
    expect(cache.acknowledgePurge).toHaveBeenCalledWith(key);
    expect(send).toHaveBeenCalledTimes(2);
  });
  const create = (origins?: string) =>
    new EdgePurgeService(
      health,
      new ConfigService({
        INTERNAL_SERVICE_SECRET: secret,
        EDGE_PURGE_ORIGINS: origins,
      }),
      cache as unknown as CacheManagerService,
    );

  afterEach(() => jest.restoreAllMocks());

  it('authenticates the exact request and isolates unreachable edges', async () => {
    const send = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        Response.json({ success: true, edgeNodeId: 'east', fileId: 'file-1' }),
      )
      .mockRejectedValueOnce(new Error('offline'));
    const result = await create(
      'east=http://edge-app:3001,west=http://edge-02:4001',
    ).purge('file-1');
    expect(result).toEqual([
      { edgeId: 'east', confirmed: true },
      { edgeId: 'west', confirmed: false },
      { edgeId: 'south', confirmed: false },
    ]);
    expect(send).toHaveBeenCalledTimes(2);
    const [url, init] = send.mock.calls[0];
    const path = '/edge/content/file-1/purge';
    expect(url).toBe('http://edge-app:3001' + path);
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    const headers = new Headers(init?.headers);
    expect(
      verifyServiceSignature(
        'core-app',
        'POST',
        path,
        Number(headers.get('x-service-timestamp')),
        headers.get('x-service-signature')!,
        secret,
      ),
    ).toBe(true);
  });

  it('does not count mismatched acknowledgements or HTTP errors', async () => {
    const send = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        Response.json({ success: true, edgeNodeId: 'west', fileId: 'file-1' }),
      )
      .mockResolvedValueOnce(
        Response.json({ success: true, edgeNodeId: 'west', fileId: 'other' }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const result = await create('').purge('file-1');
    expect(send.mock.calls[0][0]).toBe(
      'http://east:3001/edge/content/file-1/purge',
    );
    expect(result.every((node) => !node.confirmed)).toBe(true);
  });
});
