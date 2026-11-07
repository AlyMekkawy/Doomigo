import { ImageMimeType } from '../schemas/image.schema';

// File signatures ("magic bytes") at the start of each supported format.
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

const startsWith = (buffer: Buffer, signature: Buffer): boolean =>
  buffer.length >= signature.length &&
  buffer.subarray(0, signature.length).equals(signature);

// GEN-08: detects the real type from the file bytes; the client's Content-Type can be forged.
export function detectImageType(buffer: Buffer): ImageMimeType | null {
  if (startsWith(buffer, PNG_SIGNATURE)) {
    return ImageMimeType.PNG;
  }
  if (startsWith(buffer, JPEG_SIGNATURE)) {
    return ImageMimeType.JPEG;
  }
  return null;
}
