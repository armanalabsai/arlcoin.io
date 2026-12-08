import type { MetadataRoute } from "next";

// Makes the app installable from Chrome or Edge ("Install app"): it opens in its own window with
// its own icon, on Windows, macOS and Linux, and updates with the site. Generated at build time
// for the static export.
export const dynamic = "force-static";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: `${base}/`,
    name: "ARL App",
    short_name: "ARL",
    description: "ARL wallet, staking, payments and AI jobs with verified work on Base.",
    start_url: `${base}/`,
    scope: `${base}/`,
    display: "standalone",
    background_color: "#0a1226",
    theme_color: "#0a1226",
    icons: [
      { src: `${base}/app-icon-200.png`, sizes: "200x200", type: "image/png" },
      { src: `${base}/app-icon-512.png`, sizes: "512x512", type: "image/png" },
    ],
  };
}
