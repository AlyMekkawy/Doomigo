import { ApiProperty } from '@nestjs/swagger';
import { Equals } from 'class-validator';

// PAY-02: "require an acceptance checkbox. Payment is blocked until accepted".
export class AcceptPoliciesDto {
  @ApiProperty({
    enum: [true],
    example: true,
    description: "The guest ticked the box accepting the hotel's policies",
  })
  @Equals(true, { message: 'accepted must be true' })
  accepted: true;
}
