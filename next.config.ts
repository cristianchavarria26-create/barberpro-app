import type { NextConfig } from "next";

// The BarberPro Android app shows the web inside its own screen (an iframe in the Capacitor shell,
// served from https://localhost). Only that app and this same site may frame the app pages: the
// chooser (/app), the barber app (/barbero) and the owner panel (/admin, /super). Everything else
// (every shop's public page, the API) keeps out of other sites' frames.
const APP_FRAMING = "frame-ancestors 'self' https://localhost http://localhost capacitor://localhost";
const APP_PAGES = ["app", "barbero", "admin", "super"];

const nextConfig: NextConfig = {
  async headers() {
    return [
      ...APP_PAGES.flatMap((page) => [
        { source: `/${page}`, headers: [{ key: "Content-Security-Policy", value: APP_FRAMING }] },
        { source: `/${page}/:path*`, headers: [{ key: "Content-Security-Policy", value: APP_FRAMING }] },
      ]),
      { source: `/((?!${APP_PAGES.join("|")}).*)`, headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }] },
    ];
  },
};

export default nextConfig;
