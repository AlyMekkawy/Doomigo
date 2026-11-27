import type { Metadata } from "next";
import { VerifyEmail } from "./VerifyEmail";

export const metadata: Metadata = { title: "Verify your email | Doomigo" };

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { token, sent } = await searchParams;
  return <VerifyEmail token={typeof token === "string" && token ? token : undefined} sent={sent === "1"} />;
}
