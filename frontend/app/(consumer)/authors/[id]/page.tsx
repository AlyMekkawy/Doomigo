import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { AUTHOR_PAGE_SIZE, footprint, readAuthorQuery } from "@/src/features/authors/domain/author-page";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import type { Country } from "../../itineraries/ItinerarySearch";
import { AuthorView, type AuthorPage } from "./AuthorView";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

// One call per (author, page) per request, shared by generateMetadata and the page.
// Unknown, malformed or deactivated authors are all a 404 (authors.controller.ts).
const getAuthor = cache(async (id: string, page: number): Promise<AuthorPage | null> => {
  try {
    return await serverApi<AuthorPage>(`/authors/${encodeURIComponent(id)}`, { query: { page, limit: AUTHOR_PAGE_SIZE } });
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
});

/** Country names for the trip cards; null falls back to the browser's names (makeCountryName). */
const loadCountries = cache(async (): Promise<Country[] | null> => {
  try {
    return await serverApi<Country[]>("/countries");
  } catch {
    return null;
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const author = await getAuthor((await params).id, 1);
  if (!author) return { title: "Author not found | Doomigo" };
  return { title: `${author.name} | Doomigo`, description: `Travel stories and public itineraries by ${author.name} on Doomigo.` };
}

// C-10 · BLG-12. The API pages both lists with one `page`, so each list asks for its own page.
export default async function AuthorRoute({ params, searchParams }: Props) {
  const { id } = await params;
  const query = readAuthorQuery(await searchParams);
  const [forStories, forTrips, countries] = await Promise.all([getAuthor(id, query.stories), getAuthor(id, query.trips), loadCountries()]);
  // The header's footprint always comes from the newest trips, so it doesn't change while paging (cached when trips are on page 1).
  const newest = query.trips === 1 ? forTrips : await getAuthor(id, 1);
  if (!forStories || !forTrips || !newest) notFound();
  return (
    <AuthorView
      author={{ id: forStories.id, name: forStories.name, joinedAt: forStories.joinedAt }}
      posts={forStories.posts}
      itineraries={forTrips.itineraries}
      countries={countries}
      query={query}
      footprint={footprint(newest.itineraries.items, newest.itineraries.total)}
    />
  );
}
