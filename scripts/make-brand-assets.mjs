/*
 * Regenerates the committed brand assets from assets/helix-logo.png.
 * Run with: pnpm brand
 *
 * Outputs are committed so the site build never depends on this script.
 */
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const root = process.cwd();
const source = path.join(root, "assets", "helix-logo.png");
const outDir = path.join(root, "public", "brand");

await fs.mkdir(outDir, { recursive: true });

const logo = sharp(source);
const meta = await logo.metadata();
if (!meta.width || !meta.height) {
  throw new Error("Could not read the source logo dimensions.");
}

await sharp(source).png().toFile(path.join(outDir, "helix-logo.png"));
await sharp(source)
  .resize(32, 32, { fit: "contain" })
  .png()
  .toFile(path.join(outDir, "helix-32.png"));
await sharp(source)
  .resize(180, 180, { fit: "contain", kernel: "lanczos3" })
  .png()
  .toFile(path.join(outDir, "helix-180.png"));
await sharp(source)
  .resize(512, 512, { fit: "contain", kernel: "lanczos3" })
  .png()
  .toFile(path.join(outDir, "helix-512.png"));

const ogBackground = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#F6D9E3"/>
  <rect x="36" y="36" width="1128" height="558" rx="30" fill="#FFF9F6"/>
  <rect x="36" y="36" width="1128" height="558" rx="30" fill="none" stroke="#E7C9D4" stroke-width="2"/>
</svg>`;

const mark = await sharp(source)
  .resize(200, 200, { fit: "contain", kernel: "lanczos3" })
  .png()
  .toBuffer();

await sharp(Buffer.from(ogBackground))
  .composite([{ input: mark, left: 500, top: 215 }])
  .png()
  .toFile(path.join(outDir, "og.png"));

console.log("Brand assets written to public/brand");
