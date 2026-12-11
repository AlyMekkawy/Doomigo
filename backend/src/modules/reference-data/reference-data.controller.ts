import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { AirportResponseDto } from './dto/airport-response.dto';
import { ListAirportsQueryDto } from './dto/list-airports-query.dto';
import { ListCitiesQueryDto } from './dto/list-cities-query.dto';
import {
  AirportReference,
  CityOption,
  CountryOption,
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
      'One page of airports sorted by name (page and limit, 10 by default, GEN-05): { items: [{ iataCode, name, city: { id, name }, country: { code, name }, timeZone }], page, limit, total }. No match: items [] and total 0.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: countryCode not 2 letters, q or cityId over 100 characters, invalid page or limit, or an unknown parameter.',
  })
  findAll(
    @Query() query: ListAirportsQueryDto,
  ): Promise<Paginated<AirportReference>> {
    return this.referenceDataService.listAirports(query);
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
    description:
      'NOT_FOUND: no predefined airport has this code (any value that is not 3 letters is also a 404, never a 400).',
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

// ITN-01 / C-06: the predefined countries, for itinerary and filter country pickers.
@ApiTags('Reference Data')
@Controller('countries')
export class CountriesController {
  constructor(private readonly referenceDataService: ReferenceDataService) {}

  @Get()
  @ApiOperation({ summary: 'List the predefined countries (ITN-01)' })
  @ApiOkResponse({
    description:
      'Every predefined country sorted by name: [{ code, name }], e.g. [{ "code": "EG", "name": "Egypt" }]. Not paginated (a short, fixed list).',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          code: { type: 'string', example: 'EG' },
          name: { type: 'string', example: 'Egypt' },
        },
      },
    },
  })
  findAll(): Promise<CountryOption[]> {
    return this.referenceDataService.listCountries();
  }
}

// ITN-01 / HTL-11: the predefined cities, for itinerary city groups and hotel search.
@ApiTags('Reference Data')
@Controller('cities')
export class CitiesController {
  constructor(private readonly referenceDataService: ReferenceDataService) {}

  @Get()
  @ApiOperation({
    summary: 'List the predefined cities (ITN-01, HTL-11)',
    description:
      'Optionally filtered by countryCode and by q (case-insensitive substring of the name).',
  })
  @ApiOkResponse({
    description:
      'One page of cities sorted by name (page and limit, 10 by default, GEN-05): { items: [{ id, name, countryCode }], page, limit, total }. No match: items [] and total 0.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: countryCode not 2 letters, q over 100 characters, invalid page or limit, or an unknown parameter.',
  })
  findAll(@Query() query: ListCitiesQueryDto): Promise<Paginated<CityOption>> {
    return this.referenceDataService.listCities(query);
  }
}
