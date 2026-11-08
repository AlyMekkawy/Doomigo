import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { ReferenceDataModule } from '../reference-data/reference-data.module';
import { ItinerariesController } from './itineraries.controller';
import { ItinerariesService } from './itineraries.service';
import { TransportCostsController } from './transport-costs.controller';
import { Itinerary,ItinerarySchema } from './schemas/itinerary.schema';

@Module({
  imports: [
    AuthModule,
    ReferenceDataModule,
    MongooseModule.forFeature([
      { name: Itinerary.name, schema: ItinerarySchema },
    ]),
  ],
  controllers: [ItinerariesController, TransportCostsController],
  providers: [ItinerariesService],
})
export class ItinerariesModule {}
