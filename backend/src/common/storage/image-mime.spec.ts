import { ImageMimeType } from '../schemas/image.schema';
import { sniffImageMimeType } from './image-mime';

describe('sniffImageMimeType', () => {
  it.each([
    ['PNG', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ImageMimeType.PNG],
    ['JPEG', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), ImageMimeType.JPEG],
    [
      'WEBP',
      Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]),
      ImageMimeType.WEBP,
    ],
  ])('recognizes %s bytes', (_label, buffer, expected) => {
    expect(sniffImageMimeType(buffer)).toBe(expected);
  });

  it.each([
    ['empty input', Buffer.alloc(0)],
    ['text', Buffer.from('<html></html>')],
    ['a truncated PNG signature', Buffer.from([0x89, 0x50])],
    ['RIFF audio', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')])],
    ['GIF', Buffer.from('GIF89a')],
  ])('rejects %s', (_label, buffer) => {
    expect(sniffImageMimeType(buffer)).toBeNull();
  });
});
