import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // The public domain is proxied to Cloud Run by a Cloudflare Worker, so the
  // browser's Origin (scorersonline.uk) differs from the Host header Cloud Run
  // receives (*.run.app). Without this, Next.js rejects Server Action requests
  // as cross-origin.
  experimental: {
    serverActions: {
      allowedOrigins: ["scorersonline.uk", "football-prediction-app-lze2bvdarq-nw.a.run.app"],
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
