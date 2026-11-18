import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { fxRatesClientProvider } from './fx-rates.client';
import { FxService } from './fx.service';
import {
  ExchangeRate,
  ExchangeRateSchema,
} from './schemas/exchange-rate.schema';

// ITN-18: exchange rates (daily fetch, database cache) and conversion. Imports no other feature
// module, so anything may import it.
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ExchangeRate.name, schema: ExchangeRateSchema },
    ]),
  ],
  providers: [FxService, fxRatesClientProvider],
  exports: [FxService],
})
export class FxModule {}
