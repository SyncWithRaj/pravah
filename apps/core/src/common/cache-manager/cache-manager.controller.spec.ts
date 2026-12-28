import { CacheManagerController } from './cache-manager.controller';
import { CacheManagerService } from './cache-manager.service';
import { KafkaService } from '../kafka/kafka.service';
import { EdgePurgeService } from './edge-purge.service';

type CacheMock = { evictFile: jest.Mock };
type KafkaMock = { emitCacheInvalidate: jest.Mock };
describe('CacheManagerController', () => {
  let controller: CacheManagerController;
  let cache: CacheMock;
  let kafka: KafkaMock;
  let purge: jest.Mock;

  beforeEach(() => {
    cache = { evictFile: jest.fn().mockResolvedValue(['file:file-1:v1']) };
    kafka = { emitCacheInvalidate: jest.fn() };
    purge = jest.fn().mockResolvedValue([]);
    controller = new CacheManagerController(
      cache as unknown as CacheManagerService,
      kafka as unknown as KafkaService,
      { purge } as unknown as EdgePurgeService,
    );
  });

  it('rejects missing or unsafe identifiers before making any requests', async () => {
    await expect(controller.purgeCache('')).resolves.toEqual({
      success: false,
      message: 'fileId is required',
    });
    await expect(controller.purgeCache('../bad')).rejects.toThrow(
      'Invalid file id',
    );
    expect(kafka.emitCacheInvalidate).not.toHaveBeenCalled();
    expect(purge).not.toHaveBeenCalled();
  });

  it.each([
    { confirmations: [true, true], allEdgesConfirmed: true },
    { confirmations: [true, false], allEdgesConfirmed: false },
    { confirmations: [], allEdgesConfirmed: false },
  ])(
    'reports manual purge results for $confirmations',
    async ({ confirmations, allEdgesConfirmed }) => {
      const edges = confirmations.map((confirmed, i) => ({
        edgeId: 'edge-' + i,
        confirmed,
      }));
      purge.mockResolvedValue(edges);
      const result = await controller.purgeCache('file-1');
      expect(kafka.emitCacheInvalidate).toHaveBeenCalledWith('file-1');
      expect(purge).toHaveBeenCalledWith('file-1');
      expect(result).toEqual({
        success: true,
        message: 'Purge event broadcasted to cluster',
        allEdgesConfirmed,
        edges,
      });
    },
  );

  it('evicts a file from a direct cache.invalidate message', async () => {
    await controller.handleCacheInvalidate({ fileId: 'file-1' });

    expect(cache.evictFile).toHaveBeenCalledWith('file-1');
  });

  it('unwraps a Kafka payload envelope', async () => {
    await controller.handleCacheInvalidate({ value: { fileId: 'file-2' } });

    expect(cache.evictFile).toHaveBeenCalledWith('file-2');
  });

  it('ignores messages without a usable file id', async () => {
    await controller.handleCacheInvalidate({ value: { fileId: 42 } });
    await controller.handleCacheInvalidate('not-an-object');
    await controller.handleCacheInvalidate(null);

    expect(cache.evictFile).not.toHaveBeenCalled();
  });
});
