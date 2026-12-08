import type { CreatedAirline, CreatedHotel } from "../domain/provider.types.ts";

/** Creating providers (admin only): POST /api/hotels (HTL-01) and POST /api/airlines (FLT-01). */
export interface ProvidersWritePort {
  createHotel(body: FormData): Promise<CreatedHotel>;
  createAirline(body: FormData): Promise<CreatedAirline>;
}
