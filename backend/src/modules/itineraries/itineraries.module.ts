import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MediaModule } from '../../common/media/media.module';
import { AuthModule } from '../auth/auth.module';
import { ReferenceDataModule } from '../reference-data/reference-data.module';
import { ItinerariesController } from './itineraries.controller';
import { ItinerariesService } from './itineraries.service';
import { PublicItinerariesController } from './public-itineraries.controller';
import { PublicItinerariesService } from './public-itineraries.service';
import { Itinerary, ItinerarySchema } from './schemas/itinerary.schema';

// UsersService (public author names, ITN-20) comes through AuthModule's re-export of UsersModule.
@Module({
  imports: [
    AuthModule,
    // ITN-21: StorageService.copy for images in cloned itineraries.
    MediaModule,
    ReferenceDataModule,
    MongooseModule.forFeature([
      { name: Itinerary.name, schema: ItinerarySchema },
    ]),
  ],
  // The public controller is listed first so its /itineraries/public/* routes are
  // registered before the owner-only /itineraries/:id routes.
  controllers: [PublicItinerariesController, ItinerariesController],
  providers: [ItinerariesService, PublicItinerariesService],
})
export class ItinerariesModule {}
