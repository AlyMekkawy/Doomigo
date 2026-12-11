import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { NoAccess } from "@/src/components/layouts";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { requireRole } from "@/src/lib/session.server";
import { FlightManifest } from "./FlightManifest";
import { PAGE_SIZE, manifestHref, readManifestQuery, type Manifest } from "./manifest-query";

export const metadata: Metadata = { title: "Flight manifest | Doomigo" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** M-12 · Flight manifest (FLT-29): seats left per cabin and the flight's bookings. SSR + CC (docs/RENDERING.md). */
export default async function FlightManifestPage({ params, searchParams }: Props) {
  const { id } = await params;
  const query = readManifestQuery(await searchParams);
  const here = manifestHref(encodeURIComponent(id), query);
  const user = await requireRole(["AIRLINE_MODERATOR"], here);
  if (!user) return <NoAccess description="Only airline moderators can see flight manifests." homeHref="/manage" />;

  // A malformed id is a missing flight: no request is sent for it.
  if (!/^[a-f0-9]{24}$/i.test(id)) notFound();

  let manifest: Manifest;
  try {
    manifest = await serverApi<Manifest>(`/flights/${id}/bookings`, { query: { status: query.status, page: query.page, limit: PAGE_SIZE } });
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.status === 404) notFound();
    if (err.status === 401) redirect(`/sign-in?reason=expired&next=${encodeURIComponent(here)}`);
    if (err.status === 403) {
      return <NoAccess title="This flight belongs to another airline" description="You can only see your own airline's manifests." homeHref="/manage/flights" />;
    }
    throw err;
  }

  // A page past the end (an old link, or bookings cancelled since): show the last one instead.
  const last = Math.max(1, Math.ceil(manifest.total / PAGE_SIZE));
  if (query.page > last) redirect(manifestHref(id, { ...query, page: last }));

  return <FlightManifest manifest={manifest} query={query} />;
}
