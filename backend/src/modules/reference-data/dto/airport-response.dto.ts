import { ApiProperty } from '@nestjs/swagger';

export class AirportResponseDto {
  @ApiProperty({
    example: 'CAI',
    description: 'Airport 3-letter uppercase IATA code (matches id)',
  })
  id: string;

  @ApiProperty({
    example: 'CAI',
    description: 'Airport 3-letter uppercase IATA code',
  })
  iataCode: string;

  @ApiProperty({
    example: 'Cairo International Airport',
    description: 'Full name of the airport',
  })
  name: string;

  @ApiProperty({
    example: 'cairo',
    description: 'Referenced City identifier',
  })
  cityId: string;

  @ApiProperty({
    example: 'EG',
    description: 'Referenced Country ISO 3166-1 alpha-2 code',
  })
  countryCode: string;

  @ApiProperty({
    example: 'cairo',
    description: 'City identifier alias',
  })
  city: string;

  @ApiProperty({
    example: 'EG',
    description: 'Country code alias',
  })
  country: string;

  @ApiProperty({
    example: 'Africa/Cairo',
    description: 'Official IANA time zone of the airport',
  })
  timeZone: string;
}
