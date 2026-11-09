import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import { AirportResponseDto } from './dto/airport-response.dto';
import { ListAirportsQueryDto } from './dto/list-airports-query.dto';
import {
  AirportReference,
  ReferenceDataService,
} from './reference-data.service';

@ApiTags('Reference Data')
@Controller('airports')
export class ReferenceDataController {
  constructor(private readonly referenceDataService: ReferenceDataService) {}

  @Get()
  @ApiOperation({
    summary: 'List predefined airports (FLT-02)',
    description:
      'Returns the predefined, read-only list of airports loaded at setup (including IATA code, name, city, country, and IANA time zone). Supports optional filtering by query text, countryCode, and cityId.',
  })
  @ApiOkResponse({
    description:
      'Array of airports sorted by name: [{ iataCode, name, city: { id, name }, country: { code, name }, timeZone }]. Not paginated: the predefined list is shorter than one page (GEN-05).',
    type: [AirportResponseDto],
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: countryCode not 2 letters, q or cityId over 100 characters, or an unknown parameter.',
  })
  findAll(@Query() query: ListAirportsQueryDto): Promise<AirportReference[]> {
    return this.referenceDataService.findAllAirports(query);
  }

  @Get(':iataCode')
  @ApiOperation({
    summary: 'Lookup airport by IATA code (FLT-02)',
    description:
      'Returns the predefined airport details matching the 3-letter IATA code (case-insensitive).',
  })
  @ApiParam({
    name: 'iataCode',
    description: '3-letter IATA airport code (e.g. CAI, JFK, LHR)',
    example: 'CAI',
  })
  @ApiOkResponse({
    description:
      'Predefined airport reference matching the specified IATA code.',
    type: AirportResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'Airport not found for the provided IATA code.',
  })
  findOne(@Param('iataCode') iataCode: string): Promise<AirportReference> {
    return this.referenceDataService.findAirportById(iataCode);
  }
}

// GEN-12 / ACC-09: the supported currencies, for the profile's display-currency choice.
@ApiTags('Reference Data')
@Controller('currencies')
export class CurrenciesController {
  constructor(private readonly referenceDataService: ReferenceDataService) {}

  @Get()
  @ApiOperation({ summary: 'List the supported currencies (GEN-12)' })
  @ApiOkResponse({
    description:
      'Sorted ISO 4217 codes: the seeded countries’ currencies plus the booking currency, e.g. ["AED", "EGP", "USD"]. Not paginated (a short, fixed list).',
    schema: { type: 'array', items: { type: 'string', example: 'EGP' } },
  })
  findAll(): Promise<string[]> {
    return this.referenceDataService.findSupportedCurrencies();
  }
}
