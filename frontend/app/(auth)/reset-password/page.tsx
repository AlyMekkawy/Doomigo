import type { Metadata } from "next";
import { ResetPasswordForm } from "./ResetPasswordForm";

export const metadata: Metadata = { title: "Set a new password | Doomigo" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { token, mode } = await searchParams;
  return <ResetPasswordForm token={typeof token === "string" && token ? token : undefined} temporary={mode === "temporary"} />;
}
