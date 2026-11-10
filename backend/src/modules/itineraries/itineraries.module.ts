import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MediaModule } from '../../common/media/media.module';
import { AuthModule } from '../auth/auth.module';
import { ReferenceDataModule } from '../reference-data/reference-data.module';
import { ActivitiesController } from './activities.controller';
import { ItinerariesController } from './itineraries.controller';
import { ItinerariesService } from './itineraries.service';
import { TransportCostsController } from './transport-costs.controller';
import { Itinerary, ItinerarySchema } from './schemas/itinerary.schema';

@Module({
  imports: [
    AuthModule,
    ReferenceDataModule,
    MediaModule,
    MongooseModule.forFeature([
      { name: Itinerary.name, schema: ItinerarySchema },
    ]),
  ],
  controllers: [
    ItinerariesController,
    ActivitiesController,
    TransportCostsController,
  ],
  providers: [ItinerariesService],
  // BLG-13: the blog reads a linked itinerary's title, owner and visibility.
  exports: [ItinerariesService],
})
export class ItinerariesModule {}
