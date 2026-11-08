import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

@ApiTags('health')
@Controller('health')
export class HealthController {
  @Get()
  @ApiOperation({ summary: 'Service status' })
  @ApiOkResponse({ description: "Returns { status: 'ok', service: 'doomigo-api' }." })
  check() {
    return {
      status: 'ok',
      service: 'doomigo-api',
    };
  }
}
