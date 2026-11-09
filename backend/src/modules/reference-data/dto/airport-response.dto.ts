import { ApiProperty } from '@nestjs/swagger';

class AirportCityDto {
  @ApiProperty({ example: 'cairo', description: 'City id (reference data)' })
  id: string;

  @ApiProperty({ example: 'Cairo' })
  name: string;
}

class AirportCountryDto {
  @ApiProperty({ example: 'EG', description: 'ISO 3166-1 alpha-2 code' })
  code: string;

  @ApiProperty({ example: 'Egypt' })
  name: string;
}

// FLT-02: IATA code, name, city, country and IANA time zone.
export class AirportResponseDto {
  @ApiProperty({ example: 'CAI', description: '3-letter IATA code' })
  iataCode: string;

  @ApiProperty({ example: 'Cairo International Airport' })
  name: string;

  @ApiProperty({ type: AirportCityDto })
  city: AirportCityDto;

  @ApiProperty({ type: AirportCountryDto })
  country: AirportCountryDto;

  @ApiProperty({
    example: 'Africa/Cairo',
    description: 'Official IANA time zone of the airport',
  })
  timeZone: string;
}
