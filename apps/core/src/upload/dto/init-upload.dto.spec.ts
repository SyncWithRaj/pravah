import { validateSync } from 'class-validator';
import { InitUploadDto } from './init-upload.dto';

describe('Upload session limits', () => {
  it.each([
    [0, 1, false],
    [1, 0, false],
    [1, 1, true],
    [9999, 9999, true],
    [10000, 10000, true],
    [10001, 10001, false],
  ] as const)('size %i and part count %i', (totalSize, totalChunks, valid) => {
    const input = Object.assign(new InitUploadDto(), {
      name: 'boundary.bin',
      mimeType: 'application/octet-stream',
      totalSize,
      totalChunks,
    });
    expect(validateSync(input).length === 0).toBe(valid);
  });
});
