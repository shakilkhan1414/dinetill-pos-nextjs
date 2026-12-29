import type { MetadataRoute } from "next";

/** Lets the till be installed on a tablet or phone and run full screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "DineTill",
    short_name: "DineTill",
    description: "Restaurant point of sale: till, tables, kitchen display and back office",
    start_url: "/",
    display: "standalone",
    background_color: "#0f1b24",
    theme_color: "#0f1b24",
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
