import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Uploads pass through the /api rewrite, and Next cuts bodies at 10 MB by default. Allows 5 images of 5 MB (GEN-08) plus the form.
  experimental: { proxyClientMaxBodySize: "30mb" },
  // The backend has no CORS and keeps the session in httpOnly cookies, so the browser calls it same-origin.
  // Uploaded images come back as "/uploads/..." URLs that the backend serves.
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${process.env.BACKEND_URL ?? "http://localhost:3000"}/api/:path*` },
      { source: "/uploads/:path*", destination: `${process.env.BACKEND_URL ?? "http://localhost:3000"}/uploads/:path*` },
    ];
  },
};

export default nextConfig;
