// Builds app/favicon.ico and app/apple-icon.png from app/icon.svg.
//
//   node scripts/make-icons.mjs
//
// Run it again whenever app/icon.svg changes. Browsers ask for /favicon.ico on
// their own for anything that is not an HTML page (the resume PDF, the feed,
// the .md pages), so the site needs one even though every page links the SVG.
import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const svg = readFileSync("app/icon.svg", "utf8");
const png = (source, size) => sharp(Buffer.from(source), { density: 72 * (size / 64) * 4 }).resize(size, size).png().toBuffer();

// An .ico file is a small directory followed by the images. PNG entries are
// allowed, and every current browser reads them.
const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map((size) => png(svg, size)));
const header = Buffer.alloc(6);
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(images.length, 4);
let offset = 6 + 16 * images.length;
const entries = images.map((image, i) => {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(sizes[i], 0); // width
  entry.writeUInt8(sizes[i], 1); // height
  entry.writeUInt16LE(1, 4); // colour planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(image.length, 8);
  entry.writeUInt32LE(offset, 12);
  offset += image.length;
  return entry;
});
writeFileSync("app/favicon.ico", Buffer.concat([header, ...entries, ...images]));

// iOS rounds the corners itself, so its icon is a full square.
writeFileSync("app/apple-icon.png", await png(svg.replace('rx="14"', 'rx="0"'), 180));
console.log("wrote app/favicon.ico (16, 32, 48) and app/apple-icon.png (180)");
