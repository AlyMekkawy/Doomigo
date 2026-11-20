import { ApiProperty } from '@nestjs/swagger';
import { Equals } from 'class-validator';

// PAY-02: "require an acceptance checkbox". The traveler ticked it; anything else is a 400.
export class AcceptPoliciesDto {
  @ApiProperty({
    enum: [true],
    example: true,
    description:
      "The traveler ticked the box accepting the provider's policies",
  })
  @Equals(true, { message: 'accepted must be true' })
  accepted: true;
}
