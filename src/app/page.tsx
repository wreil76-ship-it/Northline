import type { Metadata } from "next";
import HomeFeed from "@/components/HomeFeed";

const title = "Giv’er | A Canadian social network";
const description = "Giv’er is a Canadian social network with a chronological feed, no ads, and tools to block harassment and track reports. Open to everyone.";

export const metadata: Metadata = {
  title,
  description,
  robots: { index: true, follow: true },
  alternates: { canonical: "/" },
  openGraph: { title, description, siteName: "Giv’er", url: "/", type: "website" },
};

export default HomeFeed;
