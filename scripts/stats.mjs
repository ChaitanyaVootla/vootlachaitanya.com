#!/usr/bin/env node
// Site analytics from CloudFront's access logs. No third party, no account.
//
//   npm run stats                      the last 7 days
//   npm run stats -- --days 30         the last 30 days
//   npm run stats -- --no-sync         use the logs already downloaded
//
// The logs live in a private S3 bucket (kept 400 days). They are copied to
// ./.stats/logs, which git ignores. Two kinds of record are counted:
//
//   - People: production pages fetch /n.txt once per page view and once per
//     click on an element with data-event. Only a browser that runs the page's
//     JavaScript sends it, and bots are removed by user agent.
//   - Everything else: every request the CDN served, so crawlers, AI agents,
//     link previews, feed readers and Markdown-twin fetches show up too.
//
// Visitors are counted as distinct IP address and browser pairs. Neither is
// stored anywhere but in the logs themselves.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const BUCKET = process.env.STATS_BUCKET ?? "vootlachaitanya-com-cf-logs-620733889764";
const PREFIX = "cf/";
const BEACON = "/n.txt";
const root = join(import.meta.dirname, "..");
const cache = join(root, ".stats", "logs");

// ---------- arguments ----------
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const days = Math.max(1, Number(value("--days", "7")) || 7);
const today = new Date().toISOString().slice(0, 10);
const dates = [];
for (let i = days - 1; i >= 0; i--) dates.push(new Date(Date.parse(today) - i * 86400000).toISOString().slice(0, 10));
const inWindow = new Set(dates);

// ---------- download ----------
mkdirSync(cache, { recursive: true });
if (!flag("--no-sync")) {
  const include = dates.flatMap((d) => ["--include", `*.${d}-*`]);
  try {
    execFileSync("aws", ["s3", "sync", `s3://${BUCKET}/${PREFIX}`, cache, "--only-show-errors", "--exclude", "*", ...include], {
      stdio: "inherit",
      shell: process.platform === "win32",
    });
  } catch {
    console.error("Could not download the logs. Check the AWS credentials, or run with --no-sync.");
    process.exit(1);
  }
}

// ---------- user agents ----------
const families = [
  ["AI agent", /GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai|PerplexityBot|Perplexity-User|CCBot|Bytespider|Amazonbot|meta-external|cohere-ai|Diffbot|YouBot|DuckAssistBot|MistralAI|Google-CloudVertexBot|AI2Bot|Timpibot|PetalBot/i],
  ["Search engine", /Googlebot|Google-InspectionTool|GoogleOther|Storebot-Google|bingbot|BingPreview|DuckDuckBot|YandexBot|Baiduspider|Applebot|SeznamBot|Qwantbot|Yahoo! Slurp/i],
  ["Link preview", /LinkedInBot|Twitterbot|facebookexternalhit|Facebot|Slackbot|Slack-ImgProxy|Discordbot|TelegramBot|WhatsApp|redditbot|Mastodon|Bluesky|Cardyb|Iframely|Embedly|SkypeUriPreview|Teams|vkShare|Pinterest/i],
  ["Feed reader", /Feedly|Inoreader|NewsBlur|Feedbin|FreshRSS|Miniflux|NetNewsWire|Reeder|Tiny Tiny RSS|rss|feed|Feeder/i],
  ["SEO tool", /AhrefsBot|SemrushBot|MJ12bot|DotBot|DataForSeoBot|Barkrowler|BLEXBot|serpstatbot|SiteAuditBot|Screaming Frog|rogerbot|Seekport/i],
  ["Script or tool", /curl|Wget|python|Go-http-client|okhttp|axios|node-fetch|undici|node\/|Java\/|libwww|HttpClient|PostmanRuntime|httpx|aiohttp|Scrapy|HeadlessChrome|Lighthouse|PageSpeed|GTmetrix|Pingdom|UptimeRobot|StatusCake|monitor/i],
  ["Other bot", /bot|crawl|spider|slurp|scan|fetch|preview|archive/i],
];
const nameOf = (ua) => {
  const m =
    ua.match(/(GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|Claude-SearchBot|PerplexityBot|Perplexity-User|CCBot|Bytespider|Amazonbot|meta-external\w+|Googlebot|Google-InspectionTool|GoogleOther|bingbot|DuckDuckBot|YandexBot|Baiduspider|Applebot|LinkedInBot|Twitterbot|facebookexternalhit|Slackbot|Discordbot|TelegramBot|WhatsApp|AhrefsBot|SemrushBot|MJ12bot|DotBot|PetalBot|curl|Wget|python-requests|python-httpx|Go-http-client|HeadlessChrome|Feedly|Inoreader|NewsBlur|Feedbin)/i) ??
    ua.match(/([A-Za-z][\w.-]*(?:bot|crawler|spider))/i);
  return m ? m[1] : ua.slice(0, 40) || "(empty)";
};
const classify = (ua) => {
  if (!ua || ua === "-") return "Script or tool";
  for (const [family, re] of families) if (re.test(ua)) return family;
  return "Person";
};

// ---------- parsing ----------
const dec = (s) => {
  if (!s || s === "-") return "";
  try {
    let d = decodeURIComponent(s.replace(/\+/g, " "));
    if (/%[0-9A-Fa-f]{2}/.test(d)) {
      try {
        d = decodeURIComponent(d);
      } catch {}
    }
    return d;
  } catch {
    return s;
  }
};
const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);

const rows = [];
let fileCount = 0;
for (const name of readdirSync(cache)) {
  const m = name.match(/\.(\d{4}-\d{2}-\d{2})-\d{2}\./);
  if (!m || !inWindow.has(m[1]) || !name.endsWith(".gz")) continue;
  fileCount++;
  let fields = [];
  for (const line of gunzipSync(readFileSync(join(cache, name))).toString("utf8").split("\n")) {
    if (!line) continue;
    if (line.startsWith("#Fields:")) {
      fields = line.slice(8).trim().split(" ");
      continue;
    }
    if (line.startsWith("#")) continue;
    const parts = line.split("\t");
    const r = Object.fromEntries(fields.map((f, i) => [f, parts[i]]));
    if (!inWindow.has(r.date)) continue;
    const ua = dec(r["cs(User-Agent)"]);
    rows.push({
      date: r.date,
      time: r.time,
      ip: r["c-ip"],
      method: r["cs-method"],
      path: dec(r["cs-uri-stem"]),
      query: r["cs-uri-query"] === "-" ? "" : r["cs-uri-query"],
      status: Number(r["sc-status"]),
      referer: dec(r["cs(Referer)"]),
      ua,
      family: classify(ua),
    });
  }
}

// ---------- helpers ----------
const count = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);
const addTo = (map, key, item) => {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(item);
};
const top = (map, n = 15) => [...map].sort((a, b) => (b[1].size ?? b[1]) - (a[1].size ?? a[1]))?.slice(0, n);
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
const table = (head, body) => {
  const all = [head, ...body].map((r) => r.map(String));
  const widths = head.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  const fmt = (r) => "  " + r.map((c, i) => (i === 0 ? pad(c, widths[i]) : lpad(c, widths[i]))).join("   ");
  console.log(fmt(head));
  for (const r of body) console.log(fmt(r));
  if (!body.length) console.log("  (none)");
};
const isPage = (r) => r.method === "GET" && (r.status === 200 || r.status === 304) && /\/$|\.html$/.test(r.path);
const visitor = (r) => hash(`${r.date}|${r.ip}|${r.ua}`);
const postOf = (path) => path.match(/^\/blog\/([a-z0-9-]+)\//)?.[1];

// ---------- people (beacon) ----------
const views = rows.filter((r) => r.path === BEACON && r.family === "Person");
const pageViews = [];
const clicks = new Map();
const beaconVisitors = new Set();
for (const r of views) {
  const q = Object.fromEntries(new URLSearchParams(r.query));
  for (const k of Object.keys(q)) q[k] = dec(q[k]);
  const v = visitor(r);
  if (q.t === "v") {
    pageViews.push({ ...r, page: q.p || "?", ref: q.r || "", source: q.source || "", medium: q.medium || "", campaign: q.campaign || "", v });
    beaconVisitors.add(`${r.date}|${r.ip}|${r.ua}`);
  } else if (q.t === "e") {
    const extra = Object.entries(q)
      .filter(([k]) => k.startsWith("x_"))
      .map(([k, val]) => `${k.slice(2)}=${val}`)
      .join(" ");
    count(clicks, `${q.e}${extra ? "  " + extra : ""}`);
  }
}

console.log(`\nvootlachaitanya.com, last ${days} day${days > 1 ? "s" : ""} (${dates[0]} to ${dates.at(-1)}, UTC)`);
console.log(`${fileCount} log files, ${rows.length} requests.`);
if (!rows.length) {
  console.log("\nNo requests in this window yet. CloudFront delivers logs a few minutes to an hour after the requests.");
  process.exit(0);
}

console.log("\nPEOPLE  (page views sent by the page itself, bots removed)");
const allVisitors = new Set(pageViews.map((p) => p.v));
console.log(`  ${pageViews.length} page views from ${allVisitors.size} visitors (an IP and browser pair, per day)\n`);
const byDay = new Map();
for (const d of dates) byDay.set(d, { views: 0, visitors: new Set() });
for (const p of pageViews) {
  byDay.get(p.date).views++;
  byDay.get(p.date).visitors.add(p.v);
}
table(["Day", "Views", "Visitors"], [...byDay].map(([d, x]) => [d, x.views, x.visitors.size]));

const byPage = new Map();
for (const p of pageViews) addTo(byPage, p.page, p);
console.log("\n  Pages");
table(["Page", "Views", "Visitors"], [...byPage].sort((a, b) => b[1].size - a[1].size).slice(0, 20).map(([pg, set]) => [pg, set.size, new Set([...set].map((p) => p.v)).size]));

const refs = new Map();
for (const p of pageViews) if (p.ref) count(refs, p.ref.replace(/\/$/, ""));
console.log("\n  Came from");
table(["Referrer", "Views"], top(refs).map(([k, n]) => [k, n]));

const camps = new Map();
for (const p of pageViews) if (p.source) count(camps, [p.source, p.medium, p.campaign].filter(Boolean).join(" / "));
console.log("\n  Tagged links (utm)");
table(["Source / medium / campaign", "Views"], top(camps).map(([k, n]) => [k, n]));

console.log("\n  Clicks");
table(["Event", "Clicks"], top(clicks, 25).map(([k, n]) => [k, n]));

// ---------- page fetches with no page view: blockers, no JavaScript, quick bounces ----------
const humanPages = rows.filter((r) => r.family === "Person" && isPage(r));
const silent = humanPages.filter((r) => !beaconVisitors.has(`${r.date}|${r.ip}|${r.ua}`));
console.log("\nPAGES FETCHED BY BROWSERS THAT SENT NO PAGE VIEW");
console.log(`  ${silent.length} of ${humanPages.length} page fetches, from ${new Set(silent.map(visitor)).size} browsers.`);
console.log("  Blocked scripts, JavaScript turned off, an unlisted bot, or a visitor who left before the page ran.");

// ---------- crawlers and agents ----------
const kinds = {
  pages: isPage,
  md: (r) => /\.md$/.test(r.path) && r.status < 400,
  llms: (r) => /^\/llms(-full)?\.txt$/.test(r.path) && r.status < 400,
  rss: (r) => r.path === "/blog/rss.xml" && r.status < 400,
  sitemap: (r) => /sitemap\.xml$|robots\.txt$/.test(r.path) && r.status < 400,
};
const bots = new Map();
for (const r of rows) {
  if (r.family === "Person" || r.path === BEACON) continue;
  const key = `${r.family}|${nameOf(r.ua)}`;
  if (!bots.has(key)) bots.set(key, { all: 0, pages: 0, md: 0, llms: 0, rss: 0, sitemap: 0 });
  const b = bots.get(key);
  b.all++;
  for (const [k, test] of Object.entries(kinds)) if (test(r)) b[k]++;
}
console.log("\nCRAWLERS, AGENTS AND TOOLS  (every request they made to the CDN)");
table(
  ["Type", "Name", "Requests", "Pages", ".md twins", "llms.txt", "RSS", "Sitemap/robots"],
  [...bots]
    .sort((a, b) => b[1].all - a[1].all)
    .slice(0, 30)
    .map(([k, b]) => [...k.split("|"), b.all, b.pages, b.md, b.llms, b.rss, b.sitemap]),
);

// ---------- per post ----------
const posts = new Map();
const post = (slug) => {
  if (!posts.has(slug)) posts.set(slug, { views: 0, visitors: new Set(), botPages: 0, md: 0, mdAgents: 0 });
  return posts.get(slug);
};
for (const p of pageViews) {
  const slug = postOf(p.page);
  if (slug) {
    post(slug).views++;
    post(slug).visitors.add(p.v);
  }
}
for (const r of rows) {
  const slug = postOf(r.path);
  if (!slug || r.status >= 400) continue;
  if (r.family !== "Person" && isPage(r)) post(slug).botPages++;
  if (r.path.endsWith("/index.md")) {
    post(slug).md++;
    if (r.family === "AI agent") post(slug).mdAgents++;
  }
}
console.log("\nPOSTS");
table(
  ["Post", "Views", "Visitors", "Bot page fetches", ".md fetches", ".md by AI agents"],
  [...posts].sort((a, b) => b[1].views - a[1].views || b[1].botPages - a[1].botPages).map(([s, p]) => [s, p.views, p.visitors.size, p.botPages, p.md, p.mdAgents]),
);

// ---------- errors ----------
const errors = new Map();
for (const r of rows) if (r.status >= 400 && r.path !== BEACON) count(errors, `${r.status} ${r.path}`);
console.log("\nERRORS  (mostly scanners probing for files that do not exist)");
table(["Status and path", "Requests"], top(errors, 10).map(([k, n]) => [k, n]));
console.log("");
