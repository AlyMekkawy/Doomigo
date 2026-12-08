import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ApiInit } from "../../../lib/api.ts";
import { createContentReportsHttpGateway } from "./content-report.http-gateway.ts";
import { mapReportDto, type ReportViewDto } from "./content-report.mapper.ts";

const dto: ReportViewDto = {
  id: "r1",
  targetType: "BLOG_POST",
  targetId: "p1",
  targetOwnerId: "u2",
  targetExcerpt: "Some text",
  reason: "SPAM",
  status: "OPEN",
  reporterUserId: "u1",
  createdAt: "2026-12-01T10:00:00.000Z",
};

describe("createContentReportsHttpGateway", () => {
  it("lists with status, type and pagination", async () => {
    let path = "";
    let init: ApiInit | undefined;
    const gateway = createContentReportsHttpGateway(async (p, i) => {
      path = p;
      init = i;
      return { items: [dto], page: 1, limit: 10, total: 1 } as never;
    });
    const page = await gateway.listReports({ page: 1, limit: 10, status: "RESOLVED", targetType: "COMMENT" });
    assert.equal(path, "/admin/reports");
    assert.deepEqual(init?.query, { status: "RESOLVED", targetType: "COMMENT", page: 1, limit: 10 });
    assert.equal(page.items[0].details, null);
  });

  it("resolves with PATCH and leaves out an empty note", async () => {
    const seen: Array<{ path: string; init?: ApiInit }> = [];
    const gateway = createContentReportsHttpGateway(async (path, init) => {
      seen.push({ path, init });
      return { ...dto, status: "RESOLVED", resolutionAction: "DISMISSED" } as never;
    });
    await gateway.resolveReport("r1", "DISMISSED");
    await gateway.resolveReport("r1", "HIDDEN", "abusive");
    assert.equal(seen[0].path, "/admin/reports/r1");
    assert.equal(seen[0].init?.method, "PATCH");
    assert.deepEqual(seen[0].init?.body, { action: "DISMISSED" });
    assert.deepEqual(seen[1].init?.body, { action: "HIDDEN", note: "abusive" });
  });

  it("passes request errors through unchanged", async () => {
    const failure = Object.assign(new Error("Already resolved"), { status: 409 });
    const gateway = createContentReportsHttpGateway(async () => {
      throw failure;
    });
    await assert.rejects(() => gateway.resolveReport("r1", "DELETED"), (err) => err === failure);
  });
});

describe("mapReportDto", () => {
  it("fills missing nullable fields with null", () => {
    const report = mapReportDto(dto);
    assert.equal(report.resolutionAction, null);
    assert.equal(report.resolutionNote, null);
    assert.equal(report.reviewedAt, null);
  });
});
