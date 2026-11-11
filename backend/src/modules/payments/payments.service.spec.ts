import { HttpException, HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { BookingType } from './payments.enums';
import { PaymentsService } from './payments.service';

describe('PaymentsService', () => {
  let service: PaymentsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [PaymentsService],
    }).compile();

    service = module.get<PaymentsService>(PaymentsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // PAY-01 is a placeholder skeleton: these pin that it does nothing yet, so it is obvious when
  // someone implements it (and updates them).
  describe('PAY-01 placeholder', () => {
    it('startPayment is not implemented: 501 NOT_IMPLEMENTED', async () => {
      const error = (await service
        .startPayment(BookingType.FLIGHT, 'b1', 'u1')
        .catch((caught: unknown) => caught)) as HttpException;

      expect(error).toBeInstanceOf(HttpException);
      expect(error.getStatus()).toBe(HttpStatus.NOT_IMPLEMENTED);
      expect(error.getResponse()).toMatchObject({
        statusCode: 501,
        code: 'NOT_IMPLEMENTED',
      });
    });

    it('onBookingExpired is a no-op hook that never throws', async () => {
      await expect(
        service.onBookingExpired(BookingType.FLIGHT, 'b1'),
      ).resolves.toBeUndefined();
    });
  });
});
