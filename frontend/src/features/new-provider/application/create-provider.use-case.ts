import {
  buildAirlineFormData,
  buildHotelFormData,
  validateAirline,
  validateHotel,
} from "../domain/provider.rules.ts";
import type {
  AirlineDraft,
  AirlineField,
  CreatedProvider,
  FieldErrors,
  HotelDraft,
  HotelField,
} from "../domain/provider.types.ts";
import type { ProvidersWritePort } from "./provider.port.ts";

/** Thrown before any request when the draft breaks a rule the backend would also refuse. */
export class ProviderDraftInvalidError<F extends string> extends Error {
  readonly fields: FieldErrors<F>;
  constructor(fields: FieldErrors<F>) {
    super("Some fields need attention.");
    this.fields = fields;
  }
}

export type ProviderInput =
  | { type: "hotel"; draft: HotelDraft }
  | { type: "airline"; draft: AirlineDraft };

/** Validates the draft, then creates the hotel or airline. API failures stay the ApiError from lib/api. */
export function createCreateProviderUseCase(port: ProvidersWritePort) {
  return async function createProvider(input: ProviderInput): Promise<CreatedProvider> {
    if (input.type === "hotel") {
      const errors = validateHotel(input.draft);
      if (Object.keys(errors).length) throw new ProviderDraftInvalidError<HotelField>(errors);
      return { type: "hotel", hotel: await port.createHotel(buildHotelFormData(input.draft)) };
    }
    const errors = validateAirline(input.draft);
    if (Object.keys(errors).length) throw new ProviderDraftInvalidError<AirlineField>(errors);
    return { type: "airline", airline: await port.createAirline(buildAirlineFormData(input.draft)) };
  };
}
