import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ContentReport, ListContentReportsQuery, ResolutionAction } from "../domain/content-report.types.ts";
import { createListContentReportsUseCase } from "./list-content-reports.use-case.ts";
import { createResolveContentReportUseCase, NoteTooLongError } from "./resolve-content-report.use-case.ts";

describe("listContentReports use case", () => {
  it("always asks for 10 per page", async () => {
    const calls: ListContentReportsQuery[] = [];
    const list = createListContentReportsUseCase({
      async listReports(query) {
        calls.push(query);
        return { items: [], page: query.page, limit: query.limit, total: 0 };
      },
    });
    await list({ page: 2, limit: 50, status: "OPEN", targetType: "REVIEW" });
    assert.deepEqual(calls[0], { page: 2, limit: 10, status: "OPEN", targetType: "REVIEW" });
  });
});

describe("resolveContentReport use case", () => {
  function setup() {
    const calls: Array<{ id: string; action: ResolutionAction; note?: string }> = [];
    const resolve = createResolveContentReportUseCase({
      async resolveReport(id, action, note) {
        calls.push({ id, action, note });
        return { id } as ContentReport;
      },
    });
    return { resolve, calls };
  }

  it("trims the note and drops an empty one", async () => {
    const { resolve, calls } = setup();
    await resolve("r1", "HIDDEN", "  abusive  ");
    await resolve("r2", "DISMISSED", "   ");
    assert.deepEqual(calls, [
      { id: "r1", action: "HIDDEN", note: "abusive" },
      { id: "r2", action: "DISMISSED", note: undefined },
    ]);
  });

  it("rejects a note over 500 characters without calling the API", async () => {
    const { resolve, calls } = setup();
    await assert.rejects(() => resolve("r1", "DELETED", "x".repeat(501)), NoteTooLongError);
    assert.equal(calls.length, 0);
  });
});
