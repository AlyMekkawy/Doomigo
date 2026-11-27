import { NextResponse, type NextRequest } from "next/server";

/**
 * F-02 · Guests who open a signed-in area go to sign in and come back afterwards (ACC-10).
 * This only checks that a session cookie exists (the browser drops them once they expire); the
 * pages and the API still enforce the real session and roles.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.has("access_token") || request.cookies.has("refresh_token")) return NextResponse.next();
  const signIn = new URL("/sign-in", request.url);
  signIn.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(signIn);
}

// Signed-in areas from docs/FRONTEND_PAGES.md. Public pages (/, /flights, /stories, /stories/[id]…) stay open.
export const config = {
  matcher: [
    "/trips/:path*",
    "/bookings/:path*",
    "/favourites/:path*",
    "/notifications/:path*",
    "/account/:path*",
    "/stories/mine",
    "/stories/new",
    "/stories/:id/edit",
    "/book/:path*",
    "/pay/:path*",
    "/manage/:path*",
  ],
};
