import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { authorHref, footprint, lastPage, rangeLabel, readAuthorQuery } from "./author-page.ts";

describe("author page query", () => {
  it("defaults to the first page of each list", () => {
    assert.deepEqual(readAuthorQuery({}), { stories: 1, trips: 1 });
  });

  it("keeps a page per list and ignores bad pages", () => {
    assert.deepEqual(readAuthorQuery({ stories: "3", trips: "2" }), { stories: 3, trips: 2 });
    for (const bad of ["0", "-2", "1.5", "abc", "", "1e400"]) assert.equal(readAuthorQuery({ stories: bad }).stories, 1, bad);
    assert.equal(readAuthorQuery({ trips: ["4", "5"] }).trips, 4);
  });

  it("writes only pages past the first", () => {
    assert.equal(authorHref("a1", { stories: 1, trips: 1 }), "/authors/a1");
    assert.equal(authorHref("a1", { stories: 2, trips: 3 }), "/authors/a1?trips=3&stories=2");
  });

  it("counts at least one page", () => {
    assert.equal(lastPage(0), 1);
    assert.equal(lastPage(10), 1);
    assert.equal(lastPage(11), 2);
  });

  it("says which items a page shows", () => {
    assert.equal(rangeLabel("Stories", 2, 23), "Stories 11–20 of 23");
    assert.equal(rangeLabel("Stories", 3, 23), "Stories 21–23 of 23");
  });
});

describe("travel footprint", () => {
  const trip = (...countryIds: string[]) => ({ countryIds });

  it("lists each country once, in trip order", () => {
    assert.deepEqual(footprint([trip("EG"), trip("PT"), trip("JO", "EG")], 3), { codes: ["EG", "PT", "JO"], more: false });
  });

  it("says there's more past four countries or past the trips it saw", () => {
    assert.deepEqual(footprint([trip("EG", "PT", "JO", "GR", "IT")], 1), { codes: ["EG", "PT", "JO", "GR"], more: true });
    assert.equal(footprint([trip("EG")], 12).more, true);
    assert.deepEqual(footprint([], 0), { codes: [], more: false });
  });
});
