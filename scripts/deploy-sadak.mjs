// Publish a built copy of Sadak to sadak.vootlachaitanya.com.
//
//   node scripts/deploy-sadak.mjs <built folder> [--assets <folder>] [--dry-run]
//
// Sadak lives in its own repository (C:\dev\sadak) and is built there into plain
// static files. This script copies that build to a temporary folder, adds this
// site's page-view beacon to every page (the build itself has none), uploads the
// copy to Sadak's own bucket and refreshes its CloudFront distribution.
//
// --assets names the folder inside the build whose file names carry a content
// hash; those are cached for a year. Everything else is cached for minutes, so a
// new deploy shows up at once. Files from older deploys stay in the bucket, so a
// page that is already open keeps working.
//
// The distribution logs under cf-sadak/ in the same log bucket as the main site.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, relative, resolve } from "node:path";
import { beaconTag } from "./beacon.mjs";

const HOST = "sadak.vootlachaitanya.com";
const BUCKET = process.env.SADAK_BUCKET ?? "sadak-vootlachaitanya-com-site";
const PAGES = ["index.html", "viewer/index.html", "methodology/index.html"];
// Never publish these: private review notes, flagged moments, source maps, benches.
const PRIVATE = /(^|\/)(review\.json|flags(\.json|\/)|recordings\/|_bench|node_modules\/|\.git|\.env)|\.map$/;
// Types are set by hand: the AWS CLI on Windows does not know several of them.
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".glb": "model/gltf-binary",
  ".wasm": "application/wasm",
  ".hdr": "image/vnd.radiance",
  ".ktx2": "image/ktx2",
  ".mp4": "video/mp4",
};
const CLICKS = `[
["a[href^='https://vootlachaitanya.com']",function(){return["credit-link",{}]}],
["#recordbtn",function(){return["record",{}]}],
["a[href*='viewer#s=']",function(el){return["open-scenario",{scenario:decodeURIComponent(el.hash.slice(3))}]}]
]`;

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const a = args.indexOf("--assets");
const assets = a >= 0 ? args[a + 1].replace(/\\/g, "/").replace(/^\/|\/$/g, "") : "";
const source = args.find((v, i) => !v.startsWith("--") && i !== (a >= 0 ? a + 1 : -1));
const fail = (message) => {
  console.error(`deploy-sadak: ${message}`);
  process.exit(1);
};
if (!source) fail("usage: node scripts/deploy-sadak.mjs <built folder> [--assets <folder>] [--dry-run]");

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const names = (dir) => walk(dir).map((f) => relative(dir, f).replace(/\\/g, "/"));

// ---------- check the build ----------
const from = resolve(source);
for (const page of PAGES) if (!existsSync(join(from, page))) fail(`${page} is missing from ${from}`);
const files = names(from);
const leaked = files.filter((f) => PRIVATE.test(f));
if (leaked.length) fail(`these must not be published:\n  ${leaked.join("\n  ")}`);
const unknown = [...new Set(files.map((f) => extname(f).toLowerCase()))].filter((e) => !TYPES[e]);
if (unknown.length) fail(`no content type for ${unknown.join(", ")}; add it to TYPES`);
if (assets && !files.some((f) => f.startsWith(`${assets}/`))) fail(`no files under ${assets}/`);

const aws = (...cmd) => execFileSync("aws", cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, MSYS_NO_PATHCONV: "1" } });

const staged = mkdtempSync(join(tmpdir(), "sadak-deploy-"));
process.on("exit", () => rmSync(staged, { recursive: true, force: true }));

// ---------- copy, then add the beacon ----------
cpSync(from, staged, { recursive: true });
const tag = beaconTag({ hosts: [HOST], clicks: CLICKS, script: "scripts/deploy-sadak.mjs" });
for (const file of files.filter((f) => f.endsWith(".html"))) {
  const path = join(staged, file);
  const html = readFileSync(path, "utf8");
  const at = html.lastIndexOf("</body>");
  if (at < 0) fail(`${file} has no </body> to put the beacon before`);
  writeFileSync(path, `${html.slice(0, at)}${tag}\n${html.slice(at)}`);
}
writeFileSync(join(staged, "n.txt"), "ok\n");

// ---------- upload: hashed assets first, pages last, so no page points at a missing file ----------
const all = names(staged);
const total = all.reduce((sum, f) => sum + statSync(join(staged, f)).size, 0);
console.log(`${dryRun ? "Would deploy" : "Deploying"} ${all.length} files, ${(total / 1e6).toFixed(1)} MB, to s3://${BUCKET}`);
const groups = new Map();
for (const f of all) {
  const ext = extname(f).toLowerCase();
  const cache =
    assets && f.startsWith(`${assets}/`)
      ? "public, max-age=31536000, immutable"
      : [".html", ".txt", ".json"].includes(ext)
        ? "public, max-age=60, s-maxage=300"
        : "public, max-age=300, s-maxage=86400";
  const key = `${ext === ".html" ? 1 : 0}|${ext}|${cache}`;
  groups.set(key, [...(groups.get(key) ?? []), f]);
}
for (const [key, list] of [...groups].sort(([x], [y]) => (x < y ? -1 : 1))) {
  const [, ext, cache] = key.split("|");
  console.log(`  ${ext}  ${list.length} file${list.length > 1 ? "s" : ""}  ${cache}`);
  aws("s3", "cp", staged, `s3://${BUCKET}`, "--recursive", "--only-show-errors", "--exclude", "*",
    ...list.flatMap((f) => ["--include", f]), "--content-type", TYPES[ext], "--cache-control", cache, ...(dryRun ? ["--dryrun"] : []));
}
if (dryRun) {
  console.log("Dry run finished. Nothing was uploaded and the CDN was left alone.");
} else {
  const id = aws("cloudfront", "list-distributions", "--query",
    `DistributionList.Items[?Aliases.Items && contains(Aliases.Items, '${HOST}')].Id | [0]`, "--output", "text").trim();
  if (!id || id === "None") fail(`uploaded, but found no CloudFront distribution for ${HOST} to refresh`);
  const invalidation = aws("cloudfront", "create-invalidation", "--distribution-id", id, "--paths", "/*", "--query", "Invalidation.Id", "--output", "text").trim();
  console.log(`Uploaded. CloudFront invalidation ${invalidation} started on ${id}.`);
}
