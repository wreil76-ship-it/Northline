import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const svg = await readFile("public/favicon.svg");
await mkdir("public/icons", { recursive: true });

async function render(size, outfile, padding = 0) {
  const inner = size - padding * 2;
  const goose = await sharp(svg).resize(inner, inner).png().toBuffer();
  const image = await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: "#101318",
    },
  })
    .composite([{ input: goose, left: padding, top: padding }])
    .png()
    .toBuffer();
  await writeFile(outfile, image);
}

await render(192, "public/icons/icon-192.png");
await render(512, "public/icons/icon-512.png");
await render(512, "public/icons/icon-512-maskable.png", 64);
await render(180, "public/apple-touch-icon.png");
console.log("generated PWA icons");
