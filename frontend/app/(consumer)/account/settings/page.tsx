import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ApiError } from "@/src/lib/api";
import { serverApi } from "@/src/lib/api.server";
import { AccountSettings } from "./AccountSettings";
import type { Profile } from "./settings-rules";

export const metadata: Metadata = { title: "Account settings | Doomigo" };

const HERE = "/account/settings";

/**
 * C-17 · Account settings (ACC-08, ACC-09, ACC-12). Signed in only: proxy.ts sends guests to sign in
 * and back. proxy.ts only sees that a session cookie exists, so a session that has expired meanwhile
 * gets the same round trip here. Any other failure shows error.tsx with a retry.
 */
export default async function AccountSettingsPage() {
  let profile: Profile;
  try {
    profile = await serverApi<Profile>("/users/me");
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect(`/sign-in?reason=expired&next=${encodeURIComponent(HERE)}`);
    throw err;
  }
  return <AccountSettings profile={profile} />;
}
