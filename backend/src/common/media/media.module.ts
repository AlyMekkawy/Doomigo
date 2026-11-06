import { Module } from '@nestjs/common';

import { StorageService } from './storage.service';

// GEN-08: shared image storage for the post, activity, hotel and airline upload routes.
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class MediaModule {}
