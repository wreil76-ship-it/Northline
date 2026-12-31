import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { AppFrame } from "@/components/AppFrame";
import { SITE_ORIGIN } from "@/lib/public-pages";
import { ChristmasGreeting } from "@/components/ChristmasGreeting";
import { NewYearFireworks } from "@/components/NewYearFireworks";
import { NEW_YEAR_END } from "@/lib/new-year";
import { christmasActive, christmasExpiryScript } from "@/lib/christmas";
import "./globals.css";
import "./christmas.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: "Giv'er — a privacy-first town square",
  description: "A chronological microblogging square built in Canada, open to anyone, with privacy, safety, and no advertising trackers.",
  applicationName: "Giv'er",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "Giv'er",
    statusBarStyle: "black-translucent",
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#101318" },
    { media: "(prefers-color-scheme: light)", color: "#f4f1ec" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const serverNow = Date.now();
  return (
    <html lang="en" data-theme="dark" data-giver-christmas={christmasActive(serverNow) ? "on" : undefined} suppressHydrationWarning>
      <head>
        <meta name="apple-mobile-web-app-capable" content="yes" />
      </head>
      <body>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('nl-theme');if(t==='light')document.documentElement.dataset.theme='light';}catch(e){}`,
          }}
        />
        {christmasActive(serverNow) && <>
          <script nonce={nonce} dangerouslySetInnerHTML={{ __html: christmasExpiryScript(serverNow) }} />
          <ChristmasGreeting />
        </>}
        {serverNow < NEW_YEAR_END && (
          <Suspense fallback={null}><NewYearFireworks /></Suspense>
        )}
        <AppFrame>{children}</AppFrame>
      </body>
    </html>
  );
}
