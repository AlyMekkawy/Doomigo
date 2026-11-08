import { ImageMimeType } from '../schemas/image.schema';
import { detectImageType } from './detect-image-type';

const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('detectImageType (GEN-08)', () => {
  it('detects a PNG', () => {
    const buffer = Buffer.from([...PNG_BYTES, 0x00, 0x00, 0x00, 0x0d]);
    expect(detectImageType(buffer)).toBe(ImageMimeType.PNG);
  });

  it('detects a JPEG', () => {
    const buffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(detectImageType(buffer)).toBe(ImageMimeType.JPEG);
  });

  it('rejects plain text', () => {
    expect(detectImageType(Buffer.from('hello, world', 'utf8'))).toBeNull();
  });

  it('rejects an empty buffer', () => {
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });

  it('rejects a buffer shorter than the PNG signature', () => {
    expect(detectImageType(Buffer.from(PNG_BYTES.slice(0, 4)))).toBeNull();
  });

  it('rejects a PNG signature with one wrong byte', () => {
    const bytes = [...PNG_BYTES];
    bytes[3] = 0x00;
    expect(detectImageType(Buffer.from(bytes))).toBeNull();
  });
});
