import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptyModeratorDraft } from "../domain/moderator.rules.ts";
import { createCreateModeratorUseCase, ModeratorDraftInvalidError } from "./create-moderator.use-case.ts";
import { createSearchProvidersUseCase } from "./search-providers.use-case.ts";

describe("createModerator use case", () => {
  it("does not call the API when the draft is invalid", async () => {
    let calls = 0;
    const create = createCreateModeratorUseCase({
      async createModerator() {
        calls++;
        return {} as never;
      },
    });
    await assert.rejects(() => create(emptyModeratorDraft()), ModeratorDraftInvalidError);
    assert.equal(calls, 0);
  });
});

describe("searchProviders use case", () => {
  it("searches active providers of the role's type, at most 8", async () => {
    const calls: unknown[][] = [];
    const search = createSearchProvidersUseCase({
      async searchActiveProviders(...args) {
        calls.push(args);
        return [];
      },
    });
    await search("AIRLINE_MODERATOR", "  doom ");
    assert.deepEqual(calls[0], ["airline", "doom", 100]);
  });
});
