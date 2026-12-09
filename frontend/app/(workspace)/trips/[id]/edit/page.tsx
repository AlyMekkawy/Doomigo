import type { Metadata } from "next";
import { Planner } from "./Planner";

export const metadata: Metadata = { title: "Itinerary planner | Doomigo" };

export default async function PlannerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  return (
    <Planner
      key={id}
      id={id}
      initialCurrency={
        typeof query.currency === "string" && /^[A-Z]{3}$/.test(query.currency) ? query.currency : ""
      }
    />
  );
}
