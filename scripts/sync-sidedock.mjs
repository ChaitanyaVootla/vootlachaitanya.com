// Copy the sidedock landing page into this site, as public/sidedock/index.html.
//
//   node scripts/sync-sidedock.mjs <path to sidedock>/site/index.html
//
// The page is one self-contained file that lives in the sidedock repository.
// This site serves the copy twice: at vootlachaitanya.com/sidedock/ and, through
// its own CloudFront distribution with the origin path /sidedock, at
// sidedock.vootlachaitanya.com. The subdomain is the canonical address.
//
// The copy differs from the source in three places, all added here:
//   1. a canonical link and the share (Open Graph) address and image,
//   2. the author credit in the footer,
//   3. the LINKS object, when the links below are filled in.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CANONICAL = "https://sidedock.vootlachaitanya.com/";
const SHARE_IMAGE = "https://sidedock.vootlachaitanya.com/og.jpg";
const CREDIT = 'Built by <a href="https://vootlachaitanya.com/">Chaitanya Vootla</a>.';
// Fill these in when the source is public. While one is empty the page shows
// "Source opens soon" in place of that link.
// The repository is private until launch: repoPrivate keeps the page saying so. Remove it then.
const LINKS = { repo: "https://github.com/ChaitanyaVootla/sidedock", repoPrivate: true, docs: "", example: "" };

const source = process.argv[2];
if (!source) {
  console.error("Usage: node scripts/sync-sidedock.mjs <path to sidedock>/site/index.html");
  process.exit(2);
}

const here = dirname(fileURLToPath(import.meta.url));
const target = resolve(here, "../public/sidedock/index.html");
let html = readFileSync(source, "utf8").replace(/\r\n/g, "\n");

// Replace exactly one occurrence, and fail loudly if the page changed shape.
function swap(from, to, what) {
  const count = html.split(from).length - 1;
  if (count !== 1) {
    console.error(`sync-sidedock: expected one "${what}" in the page, found ${count}.`);
    process.exit(1);
  }
  html = html.replace(from, () => to);
}

swap(
  '<meta property="og:type" content="website">',
  `<link rel="canonical" href="${CANONICAL}">\n<meta property="og:type" content="website">\n<meta property="og:url" content="${CANONICAL}">\n<meta property="og:image" content="${SHARE_IMAGE}">\n<meta name="twitter:card" content="summary_large_image">`,
  "og:type meta tag",
);
swap("<!-- author credit -->", CREDIT, "author credit slot");
swap(
  "var LINKS = { repo: '', docs: '', example: '' };",
  `var LINKS = ${JSON.stringify(LINKS)};`,
  "LINKS line",
);

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, html);
console.log(`Wrote ${target} (${html.length} characters).`);
