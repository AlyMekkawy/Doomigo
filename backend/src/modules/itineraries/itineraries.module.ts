import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MediaModule } from '../../common/media/media.module';
import { AuthModule } from '../auth/auth.module';
import { FlightBookingsModule } from '../flight-bookings/flight-bookings.module';
import { FlightsModule } from '../flights/flights.module';
import { FxModule } from '../fx/fx.module';
import { HotelBookingsModule } from '../hotel-bookings/hotel-bookings.module';
import { HotelsModule } from '../hotels/hotels.module';
import { ReferenceDataModule } from '../reference-data/reference-data.module';
import { ActivitiesController } from './activities.controller';
import { BudgetEntriesController } from './budget-entries.controller';
import { ItinerariesController } from './itineraries.controller';
import { ItinerariesService } from './itineraries.service';
import { ItineraryBudgetController } from './itinerary-budget.controller';
import { ItineraryBudgetService } from './itinerary-budget.service';
import { PublicItinerariesController } from './public-itineraries.controller';
import { PublicItinerariesService } from './public-itineraries.service';
import { TransportCostsController } from './transport-costs.controller';
import { Itinerary, ItinerarySchema } from './schemas/itinerary.schema';

// UsersService (public author names, ITN-20) comes through AuthModule's re-export of UsersModule.
@Module({
  imports: [
    AuthModule,
    ReferenceDataModule,
    HotelsModule,
    MediaModule,
    // ITN-27: the owner's bookings linked to an itinerary (neither imports this module).
    FlightBookingsModule,
    HotelBookingsModule,
    // ITN-18: exchange rates for the budget summary.
    FxModule,
    // ITN-26: the flight search (FLT-11/FLT-12) from an itinerary.
    FlightsModule,
    MongooseModule.forFeature([
      { name: Itinerary.name, schema: ItinerarySchema },
    ]),
  ],
  // The public controller is listed first so its /itineraries/public/* routes are
  // registered before the owner-only /itineraries/:id routes.
  controllers: [
    PublicItinerariesController,
    ItinerariesController,
    ActivitiesController,
    TransportCostsController,
    // ITN-14: PATCH/DELETE /api/budgets/:id.
    BudgetEntriesController,
    // ITN-18: GET /api/itineraries/:id/budget-summary.
    ItineraryBudgetController,
  ],
  providers: [
    ItinerariesService,
    PublicItinerariesService,
    ItineraryBudgetService,
  ],
  // BLG-13: the blog reads a linked itinerary's title, owner and visibility.
  // BLG-12: the author page lists an author's public itineraries.
  exports: [ItinerariesService, PublicItinerariesService],
})
export class ItinerariesModule {}
