import { createServer } from "node:http";
import sharp from "sharp";

const PORT = Number(process.env.GIPHY_MOCK_PORT || 3456);
const API_KEY = process.env.GIPHY_API_KEY || "giver-test-giphy-key";
const GIF = await sharp({
  create: { width: 240, height: 160, channels: 3, background: { r: 196, g: 69, b: 79 } },
})
  .gif()
  .toBuffer();

function gifPayload(id, origin, extras = {}) {
  const url = `${origin}/media/${id}.gif`;
  return {
    id,
    title: extras.title ?? `GIF ${id}`,
    images: {
      original: { url: extras.originalUrl ?? url, width: "240", height: "160" },
      downsized: { url: extras.downsizedUrl ?? url, width: "240", height: "160" },
      fixed_width: { url: extras.previewUrl ?? url, width: "240", height: "160" },
      preview_gif: { url: extras.previewUrl ?? url, width: "240", height: "160" },
    },
  };
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  const origin = `http://127.0.0.1:${PORT}`;
  if (url.pathname.startsWith("/v1/")) {
    if (url.searchParams.get("api_key") !== API_KEY || url.searchParams.get("rating") !== "pg-13") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ meta: { status: 401 } }));
      return;
    }
  }
  if (url.pathname === "/v1/gifs/trending") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        data: [
          gifPayload("trendgif1", origin),
          gifPayload("badhost1", origin, {
            previewUrl: "https://evil.example/x.gif",
            downsizedUrl: "https://evil.example/x.gif",
            originalUrl: "https://evil.example/x.gif",
          }),
        ],
      }),
    );
    return;
  }
  if (url.pathname === "/v1/gifs/search") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: [gifPayload("searchgif1", origin, { title: url.searchParams.get("q") || "search" })] }));
    return;
  }
  const byId = url.pathname.match(/^\/v1\/gifs\/([A-Za-z0-9]+)$/);
  if (byId) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: gifPayload(byId[1], origin) }));
    return;
  }
  if (url.pathname.startsWith("/media/") && url.pathname.endsWith(".gif")) {
    res.writeHead(200, { "content-type": "image/gif" });
    res.end(GIF);
    return;
  }
  if (url.pathname === "/ssrf-redirect") {
    res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" });
    res.end();
    return;
  }
  res.writeHead(404);
  res.end("missing");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`giphy-mock listening on http://127.0.0.1:${PORT}`);
});
