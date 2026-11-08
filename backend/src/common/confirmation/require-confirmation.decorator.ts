import { UseGuards, applyDecorators } from '@nestjs/common';
import { ApiBadRequestResponse, ApiQuery } from '@nestjs/swagger';

import { CONFIRM_QUERY_PARAM } from './confirmation.errors';
import { ConfirmationGuard } from './confirmation.guard';

// GEN-03: the system asks for confirmation before destructive actions (delete, cancel).
// The frontend shows a confirmation dialog and only then sends the request with
// ?confirm=true; without it the backend answers 400 CONFIRMATION_REQUIRED and
// changes nothing.
//
// Routes that always delete or cancel something:
//
//   @Delete(':id')
//   @RequireConfirmation()
//   @UseGuards(JwtAuthGuard)        // runs first: 401 before CONFIRMATION_REQUIRED
//   remove(@Param('id') id: string) { ... }
//
// Method-level guards run bottom-up, so keep @RequireConfirmation() above the auth
// @UseGuards(...) line (or put the auth guards on the controller class).
//
// Routes where only some requests are destructive (the body decides, e.g. an edit
// that also removes photos): take `@Query() confirmation: ConfirmationQueryDto` and call
// `assertConfirmed(confirmation)` in the controller before calling the service.
export const RequireConfirmation = () =>
  applyDecorators(
    UseGuards(ConfirmationGuard),
    ApiQuery({
      name: CONFIRM_QUERY_PARAM,
      required: true,
      type: Boolean,
      description:
        'GEN-03: must be true; send it only after the user confirmed this destructive action.',
    }),
    ApiBadRequestResponse({
      description: 'CONFIRMATION_REQUIRED: the request was sent without confirm=true.',
    }),
  );
