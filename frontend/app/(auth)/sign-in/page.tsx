import type { Metadata } from "next";
import { Suspense } from "react";
import { SignInForm, SignInFromQuery } from "./SignInForm";

export const metadata: Metadata = { title: "Sign in | Doomigo" };

// A-01 · Static + Client Components (docs/RENDERING.md): the query is read in the browser. The static
// HTML already holds the form; ?next= and the "session expired" notice apply once it loads.
export default function SignInPage() {
  return (
    <Suspense fallback={<SignInForm />}>
      <SignInFromQuery />
    </Suspense>
  );
}
