import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';

import { MAX_IMAGE_BYTES } from '../../config/business.constants';

export enum ImageMimeType {
  JPEG = 'image/jpeg',
  PNG = 'image/png',
  WEBP = 'image/webp',
}

// Keeps _id: routes delete images by :imageId.
// SERVICE-RULE: sniff the MIME type from the file bytes and check its size before storing (GEN-08). Files go through StorageService, never MongoDB.
// SERVICE-RULE: deleting an Image subdocument must also delete the stored file via storageKey.
@Schema()
export class Image {
  _id: Types.ObjectId;

  @Prop({ type: String, required: true })
  url: string;

  @Prop({ type: String, required: true })
  storageKey: string;

  @Prop({ type: String, enum: Object.values(ImageMimeType), required: true })
  mimeType: ImageMimeType;

  @Prop({ type: Number, required: true, max: MAX_IMAGE_BYTES }) // TODO(VERIFY-2)
  sizeBytes: number;

  @Prop({ type: Date, required: true })
  uploadedAt: Date;
}

export const ImageSchema = SchemaFactory.createForClass(Image);
