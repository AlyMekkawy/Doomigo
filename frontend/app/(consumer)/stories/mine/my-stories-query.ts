// C-14 · Paging for My stories. Not in the "use client" MyStories module: the server page uses
// these, and values imported from a client module reach the server only as references.

/** GEN-05: lists show 10 per page. */
export const PAGE_SIZE = 10;

export const pageHref = (page: number) => (page > 1 ? `/stories/mine?page=${page}` : "/stories/mine");
