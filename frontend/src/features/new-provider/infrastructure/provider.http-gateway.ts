import type { ApiInit } from "../../../lib/api.ts";
import type { ProvidersWritePort } from "../application/provider.port.ts";
import type { CreatedAirline, CreatedHotel } from "../domain/provider.types.ts";

export type HttpRequest = <T = void>(path: string, init?: ApiInit) => Promise<T>;

/** HotelResponse from POST /api/hotels (the fields this page reads). */
export type HotelResponseDto = {
  id: string;
  name: string;
  address: string;
  cityId: string;
  countryCode: string;
  starRating?: number | null;
  amenities?: string[];
  images?: unknown[];
  timeZone: string;
  checkInTime: string;
  checkOutTime: string;
};

/** AirlineResponse from POST /api/airlines. */
export type AirlineResponseDto = {
  id: string;
  name: string;
  code: string;
  description?: string | null;
  logo?: unknown | null;
};

export function mapHotelResponse(dto: HotelResponseDto): CreatedHotel {
  return {
    id: dto.id,
    name: dto.name,
    address: dto.address,
    cityId: dto.cityId,
    countryCode: dto.countryCode,
    starRating: dto.starRating ?? null,
    amenities: Array.isArray(dto.amenities) ? dto.amenities : [],
    imageCount: Array.isArray(dto.images) ? dto.images.length : 0,
    timeZone: dto.timeZone,
    checkInTime: dto.checkInTime,
    checkOutTime: dto.checkOutTime,
  };
}

export function mapAirlineResponse(dto: AirlineResponseDto): CreatedAirline {
  return {
    id: dto.id,
    name: dto.name,
    code: dto.code,
    description: dto.description ?? null,
    hasLogo: Boolean(dto.logo),
  };
}

/** HTTP adapter over POST /api/hotels and POST /api/airlines (multipart; GEN-08). */
export function createProvidersHttpGateway(request: HttpRequest): ProvidersWritePort {
  return {
    async createHotel(body) {
      return mapHotelResponse(await request<HotelResponseDto>("/hotels", { method: "POST", body }));
    },
    async createAirline(body) {
      return mapAirlineResponse(await request<AirlineResponseDto>("/airlines", { method: "POST", body }));
    },
  };
}
