import type { NextConfig } from "next";

// The barbers' Android app shows the portal inside its own screen (an iframe in the Capacitor shell,
// served from https://localhost). Only that app and this same site may frame the portal.
const PORTAL_FRAMING = "frame-ancestors 'self' https://localhost http://localhost capacitor://localhost";

const nextConfig: NextConfig = {
  async headers() {
    return [
      { source: "/barbero", headers: [{ key: "Content-Security-Policy", value: PORTAL_FRAMING }] },
      { source: "/barbero/:path*", headers: [{ key: "Content-Security-Policy", value: PORTAL_FRAMING }] },
      // Everything else keeps out of other sites' frames.
      { source: "/((?!barbero).*)", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }] },
    ];
  },
};

export default nextConfig;
