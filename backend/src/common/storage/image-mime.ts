import { ImageMimeType } from '../schemas/image.schema';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);
const RIFF_SIGNATURE = Buffer.from('RIFF');
const WEBP_SIGNATURE = Buffer.from('WEBP');
const WEBP_SIGNATURE_OFFSET = 8;

const hasSignature = (buffer: Buffer, signature: Buffer, offset = 0): boolean =>
  buffer.length >= offset + signature.length &&
  buffer.subarray(offset, offset + signature.length).equals(signature);

export const sniffImageMimeType = (buffer: Buffer): ImageMimeType | null => {
  if (hasSignature(buffer, PNG_SIGNATURE)) return ImageMimeType.PNG;
  if (hasSignature(buffer, JPEG_SIGNATURE)) return ImageMimeType.JPEG;
  if (
    hasSignature(buffer, RIFF_SIGNATURE) &&
    hasSignature(buffer, WEBP_SIGNATURE, WEBP_SIGNATURE_OFFSET)
  ) {
    return ImageMimeType.WEBP;
  }
  return null;
};
