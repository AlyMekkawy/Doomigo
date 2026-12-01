import { DomainError, ValidationError } from "../../../shared/errors/domain-error.ts";
import type {
  AirlineFlight,
  CabinClass,
  CreateCabinInput,
  CreateFlightInput,
} from "../domain/flight.types.ts";
import type { FlightCreatePort } from "./flight.port.ts";

export type CreateFlightWithCabinsCommand = {
  flight: CreateFlightInput;
  cabins: readonly CreateCabinInput[];
  /** When retrying after a partial cabin failure, pass the already-created flight. */
  createdFlight?: AirlineFlight | null;
};

export type CreateFlightWithCabinsOutcome =
  | { status: "created"; flight: AirlineFlight }
  | {
      status: "partial";
      flight: AirlineFlight;
      failedCabinClass: CabinClass;
      remainingCabins: CreateCabinInput[];
      error: DomainError;
    };

/**
 * Creates a Scheduled flight and attaches each cabin category via POST /flights/:id/cabins.
 * If flight creation succeeds and a cabin fails, returns a partial outcome with the created
 * flight so callers never create duplicate flights on retry.
 */
export function createCreateFlightWithCabinsUseCase(port: FlightCreatePort) {
  return async function createFlightWithCabins(
    command: CreateFlightWithCabinsCommand,
  ): Promise<CreateFlightWithCabinsOutcome> {
    if (!command.createdFlight && command.cabins.length === 0) {
      throw new ValidationError("Add at least one cabin category.", {
        cabins: "Add at least one cabin category.",
      });
    }

    let latestFlight =
      command.createdFlight ?? (await port.createFlight(command.flight));

    for (let i = 0; i < command.cabins.length; i += 1) {
      const cabin = command.cabins[i];
      try {
        latestFlight = await port.addCabin(latestFlight.id, cabin);
      } catch (err) {
        const domainError =
          err instanceof DomainError
            ? err
            : new DomainError(
                "CABIN_CREATE_FAILED",
                err instanceof Error ? err.message : "Could not add cabin.",
              );
        return {
          status: "partial",
          flight: latestFlight,
          failedCabinClass: cabin.cabinClass,
          remainingCabins: command.cabins.slice(i),
          error: domainError,
        };
      }
    }

    return { status: "created", flight: latestFlight };
  };
}
