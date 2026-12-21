import type { MetadataRoute } from "next";
import { PUBLIC_CRAWLER_FILES, PUBLIC_PAGES, SITE_ORIGIN } from "@/lib/public-pages";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: [
        ...[...PUBLIC_PAGES, ...PUBLIC_CRAWLER_FILES].map((path) => `${path}$`),
        "/_next/static/",
      ],
      disallow: "/",
    },
    sitemap: `${SITE_ORIGIN}/sitemap.xml`,
  };
}
