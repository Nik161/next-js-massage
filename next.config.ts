import type { NextConfig } from "next";

// Applied to every response. A full CSP is left out for now: the animations
// and Next's inline scripts would need nonces first.
const SECURITY_HEADERS = [
  // Framing only by Telegram (the app runs in its iframe) to stop clickjacking.
  // No X-Frame-Options: it can't allowlist sites, and frame-ancestors wins anyway.
  {
    key: "Content-Security-Policy",
    value:
      "frame-ancestors 'self' https://t.me https://web.telegram.org https://oauth.telegram.org",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
        port: "",
        pathname: "/**", // разрешить все пути на этом хосте
      },
    ],
  },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
