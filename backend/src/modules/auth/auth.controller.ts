import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { AuthService, RegisteredUser } from './auth.service';
import { RegisterDto } from './dto/register.dto';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register a traveler account (ACC-01)' })
  @ApiCreatedResponse({
    description: 'Account created. Returns { id, name, email, role, termsAcceptedAt, createdAt }.',
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: details maps each invalid field (name, email, password, acceptedTerms) to its messages.',
  })
  @ApiConflictResponse({
    description: 'EMAIL_TAKEN: the email is already registered.',
  })
  register(@Body() dto: RegisterDto): Promise<RegisteredUser> {
    return this.authService.register(dto);
  }
}
