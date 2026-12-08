import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptyAirlineDraft, emptyHotelDraft } from "../domain/provider.rules.ts";
import { createCreateProviderUseCase, ProviderDraftInvalidError } from "./create-provider.use-case.ts";
import type { ProvidersWritePort } from "./provider.port.ts";

function fakePort() {
  const calls: Array<{ kind: string; body: FormData }> = [];
  const port: ProvidersWritePort = {
    async createHotel(body) {
      calls.push({ kind: "hotel", body });
      return { id: "h1", name: "Nile Palace", address: "a", cityId: "cairo", countryCode: "EG", starRating: null, amenities: [], imageCount: 0, timeZone: "Africa/Cairo", checkInTime: "14:00", checkOutTime: "12:00" };
    },
    async createAirline(body) {
      calls.push({ kind: "airline", body });
      return { id: "a1", name: "Doomigo Air", code: "ZZ", description: null, hasLogo: false };
    },
  };
  return { port, calls };
}

describe("createProvider use case", () => {
  it("does not call the API when the draft is invalid", async () => {
    const { port, calls } = fakePort();
    const create = createCreateProviderUseCase(port);
    await assert.rejects(
      () => create({ type: "airline", draft: { ...emptyAirlineDraft(), name: "Air", code: "ABC" } }),
      (err) => err instanceof ProviderDraftInvalidError && "code" in err.fields,
    );
    assert.equal(calls.length, 0);
  });

  it("creates a hotel through the hotel endpoint", async () => {
    const { port, calls } = fakePort();
    const create = createCreateProviderUseCase(port);
    const result = await create({
      type: "hotel",
      draft: { ...emptyHotelDraft(), name: "Nile Palace", address: "1 Corniche", city: { id: "cairo", name: "Cairo", countryCode: "EG" } },
    });
    assert.equal(calls[0].kind, "hotel");
    assert.equal(result.type, "hotel");
  });
});
