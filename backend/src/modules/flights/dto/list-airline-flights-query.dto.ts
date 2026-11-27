import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { FlightStatus } from '../flights.enums';

// FLT-03 / FLT-30: the airline console's flight list, paged (GEN-05).
export class ListAirlineFlightsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: FlightStatus,
    description:
      'Only flights with this status as shown (a Scheduled flight past its departure time counts as DEPARTED)',
  })
  @IsOptional()
  @IsEnum(FlightStatus)
  status?: FlightStatus;
}
