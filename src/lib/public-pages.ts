export const SITE_ORIGIN = "https://joingiver.ca";
export const PUBLIC_PAGES = ["/", "/charter"] as const;
export const PUBLIC_CRAWLER_FILES = [
  "/robots.txt", "/sitemap.xml", "/favicon.svg", "/icons/icon-192.png", "/icons/icon-512.png", "/apple-touch-icon.png",
] as const;

export function isIndexablePage(path: string) {
  return PUBLIC_PAGES.some((page) => page === path);
}
