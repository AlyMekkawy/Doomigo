import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The backend has no CORS and keeps the session in httpOnly cookies, so the browser calls it same-origin.
  // Uploaded images come back as "/uploads/..." URLs that the backend serves.
  async rewrites() {
    const backend = process.env.BACKEND_URL ?? "http://localhost:3000";
    return ["/api/:path*", "/uploads/:path*"].map((source) => ({ source, destination: `${backend}${source}` }));
  },
};

export default nextConfig;
