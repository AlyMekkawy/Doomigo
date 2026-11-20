import {
  Controller,
  Get,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Connection } from 'mongoose';

// Liveness and readiness for the deployment: the API answers and MongoDB responds to a ping.
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  @Get()
  @ApiOperation({
    summary: 'Check that the API and its database are up',
    description: 'Public. Used by the deployment for liveness and readiness.',
  })
  @ApiOkResponse({
    description: 'Returns { status: "ok", service: "doomigo-api", database: "up" }.',
  })
  @ApiServiceUnavailableResponse({
    description: 'SERVICE_UNAVAILABLE: the database does not respond.',
  })
  async check(): Promise<{ status: 'ok'; service: string; database: 'up' }> {
    try {
      const db = this.connection.db;
      if (!db) throw new Error('Not connected');
      await db.admin().ping();
    } catch {
      throw new ServiceUnavailableException({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'SERVICE_UNAVAILABLE',
        message: 'The database is not available',
      });
    }
    return { status: 'ok', service: 'doomigo-api', database: 'up' };
  }
}
