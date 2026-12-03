#!/usr/bin/env node
// Site analytics from CloudFront's access logs. No third party, no account.
//
//   npm run stats                          the last 7 days, as text
//   npm run stats -- --days 30             the last 30 days
//   npm run stats -- --no-sync             use the logs already downloaded
//   npm run stats -- --days 30 --json f    also write the numbers to f as JSON
//                                          (what the traffic dashboard reads)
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
// Visitors are counted as distinct IP address and browser pairs per day.
// Neither is written anywhere but in the logs themselves.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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
const jsonOut = value("--json", "");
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
  return m ? m[1] : ua.slice(0, 40).trim() || "(empty)";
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
      ip: r["c-ip"],
      method: r["cs-method"],
      path: dec(r["cs-uri-stem"]),
      query: r["cs-uri-query"] === "-" ? "" : r["cs-uri-query"],
      status: Number(r["sc-status"]),
      ua,
      family: classify(ua),
    });
  }
}

// ---------- helpers ----------
const bump = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);
const desc = (key) => (a, b) => b[key] - a[key];
const isPage = (r) => r.method === "GET" && (r.status === 200 || r.status === 304) && /\/$|\.html$/.test(r.path);
const visitorKey = (r) => `${r.date}|${r.ip}|${r.ua}`;
const visitor = (r) => hash(visitorKey(r));
const postOf = (path) => path.match(/^\/blog\/([a-z0-9-]+)\//)?.[1];

// Published posts and their titles, so posts with no traffic still show.
const postTitles = new Map();
for (const file of readdirSync(join(root, "content", "blog"))) {
  if (!file.endsWith(".mdx")) continue;
  const text = readFileSync(join(root, "content", "blog", file), "utf8");
  const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  if (/^draft:\s*true\s*$/m.test(front)) continue;
  const title = front.match(/^title:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, "") ?? file;
  postTitles.set(file.replace(/\.mdx$/, ""), title);
}

// ---------- people (beacon) ----------
const pageViews = [];
const clickCounts = new Map();
const beaconVisitors = new Set();
for (const r of rows) {
  if (r.path !== BEACON || r.family !== "Person") continue;
  const q = Object.fromEntries(new URLSearchParams(r.query));
  for (const k of Object.keys(q)) q[k] = dec(q[k]);
  if (q.t === "v") {
    pageViews.push({ date: r.date, page: q.p || "?", ref: (q.r || "").replace(/\/$/, ""), campaign: [q.source, q.medium, q.campaign].filter(Boolean).join(" / "), v: visitor(r) });
    beaconVisitors.add(visitorKey(r));
  } else if (q.t === "e") {
    const detail = Object.entries(q)
      .filter(([k]) => k.startsWith("x_"))
      .map(([k, val]) => `${k.slice(2)}: ${val}`)
      .join(", ");
    bump(clickCounts, `${q.e}\u0000${detail}`);
  }
}

const firstLogDate = rows.reduce((min, r) => (r.date < min ? r.date : min), today);
const shownDates = dates.filter((d) => d >= firstLogDate);

const daily = shownDates.map((date) => {
  const pv = pageViews.filter((p) => p.date === date);
  const dayRows = rows.filter((r) => r.date === date);
  return {
    date,
    views: pv.length,
    visitors: new Set(pv.map((p) => p.v)).size,
    botPageFetches: dayRows.filter((r) => r.family !== "Person" && isPage(r)).length,
    agentRequests: dayRows.filter((r) => r.family === "AI agent").length,
  };
});

const pageMap = new Map();
for (const p of pageViews) {
  if (!pageMap.has(p.page)) pageMap.set(p.page, { page: p.page, views: 0, v: new Set() });
  const e = pageMap.get(p.page);
  e.views++;
  e.v.add(p.v);
}
const pages = [...pageMap.values()].map(({ page, views, v }) => ({ page, views, visitors: v.size })).sort(desc("views")).slice(0, 25);

const refMap = new Map();
for (const p of pageViews) if (p.ref) bump(refMap, p.ref);
const referrers = [...refMap].map(([referrer, views]) => ({ referrer, views })).sort(desc("views")).slice(0, 25);

const campMap = new Map();
for (const p of pageViews) if (p.campaign) bump(campMap, p.campaign);
const campaigns = [...campMap].map(([campaign, views]) => ({ campaign, views })).sort(desc("views")).slice(0, 25);

const clicks = [...clickCounts].map(([k, n]) => {
  const [event, detail] = k.split("\u0000");
  return { event, detail: detail || "-", clicks: n };
}).sort(desc("clicks")).slice(0, 30);

// ---------- crawlers, agents and tools ----------
const kinds = {
  pages: isPage,
  md: (r) => /\.md$/.test(r.path) && r.status < 400,
  llms: (r) => /^\/llms(-full)?\.txt$/.test(r.path) && r.status < 400,
  rss: (r) => r.path === "/blog/rss.xml" && r.status < 400,
  sitemap: (r) => /sitemap\.xml$|robots\.txt$/.test(r.path) && r.status < 400,
};
const botMap = new Map();
for (const r of rows) {
  if (r.family === "Person" || r.path === BEACON) continue;
  const key = `${r.family}\u0000${nameOf(r.ua)}`;
  if (!botMap.has(key)) botMap.set(key, { type: r.family, name: nameOf(r.ua), requests: 0, pages: 0, md: 0, llms: 0, rss: 0, sitemap: 0 });
  const b = botMap.get(key);
  b.requests++;
  for (const [k, test] of Object.entries(kinds)) if (test(r)) b[k]++;
}
const crawlers = [...botMap.values()].sort(desc("requests")).slice(0, 40);

// ---------- posts ----------
const postMap = new Map();
const post = (slug) => {
  if (!postMap.has(slug)) postMap.set(slug, { post: slug, title: postTitles.get(slug) ?? slug, views: 0, v: new Set(), botPageFetches: 0, mdFetches: 0, mdByAgents: 0 });
  return postMap.get(slug);
};
for (const slug of postTitles.keys()) post(slug);
for (const p of pageViews) {
  const slug = postOf(p.page);
  if (slug && postTitles.has(slug)) {
    post(slug).views++;
    post(slug).v.add(p.v);
  }
}
for (const r of rows) {
  const slug = postOf(r.path);
  if (!slug || !postTitles.has(slug) || r.status >= 400) continue;
  if (r.family !== "Person" && isPage(r)) post(slug).botPageFetches++;
  if (r.path.endsWith("/index.md")) {
    post(slug).mdFetches++;
    if (r.family === "AI agent") post(slug).mdByAgents++;
  }
}
const posts = [...postMap.values()]
  .map(({ v, ...p }) => ({ ...p, visitors: v.size }))
  .sort((a, b) => b.views - a.views || b.botPageFetches - a.botPageFetches || a.post.localeCompare(b.post))
  .map(({ post: slug, title, views, visitors, botPageFetches, mdFetches, mdByAgents }) => ({ post: slug, title, views, visitors, botPageFetches, mdFetches, mdByAgents }));

// ---------- summary ----------
const humanPages = rows.filter((r) => r.family === "Person" && isPage(r));
const silent = humanPages.filter((r) => !beaconVisitors.has(visitorKey(r)));
const summary = {
  from: shownDates[0] ?? today,
  to: today,
  views: pageViews.length,
  visitors: new Set(pageViews.map((p) => p.v)).size,
  browserPageFetches: humanPages.length,
  pageFetchesWithoutView: silent.length,
  requests: rows.length,
  botRequests: rows.filter((r) => r.family !== "Person").length,
  agentRequests: rows.filter((r) => r.family === "AI agent").length,
  mdFetches: rows.filter((r) => kinds.md(r)).length,
  mdByAgents: rows.filter((r) => kinds.md(r) && r.family === "AI agent").length,
  generatedAt: new Date().toISOString(),
};

// ---------- JSON for the dashboard ----------
if (jsonOut) {
  const meta = [
    { label: "stats.mjs", value: readFileSync(new URL(import.meta.url), "utf8"), type: "code", lang: "javascript" },
    { label: "Input", value: `CloudFront access logs for vootlachaitanya.com, ${shownDates[0] ?? today} to ${today} (UTC), ${fileCount} log files, ${rows.length} requests` },
    { label: "Command", value: `npm run stats -- --days ${days} --json <file>` },
    { label: "Made at", value: summary.generatedAt },
  ];
  const out = { meta, summary: [summary], daily, posts, pages, referrers, campaigns, clicks, crawlers };
  writeFileSync(jsonOut, JSON.stringify(out));
  console.log(`Wrote ${jsonOut}`);
}

// ---------- text report ----------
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

console.log(`\nvootlachaitanya.com, last ${days} day${days > 1 ? "s" : ""} (${dates[0]} to ${today}, UTC)`);
console.log(`${fileCount} log files, ${rows.length} requests.`);
if (!rows.length) {
  console.log("\nNo requests in this window yet. CloudFront delivers logs a few minutes to an hour after the requests.");
  process.exit(0);
}

console.log("\nPEOPLE  (page views sent by the page itself, bots removed)");
console.log(`  ${summary.views} page views from ${summary.visitors} visitors (an IP and browser pair, per day)\n`);
table(["Day", "Views", "Visitors"], daily.map((d) => [d.date, d.views, d.visitors]));
console.log("\n  Pages");
table(["Page", "Views", "Visitors"], pages.slice(0, 20).map((p) => [p.page, p.views, p.visitors]));
console.log("\n  Came from");
table(["Referrer", "Views"], referrers.slice(0, 15).map((r) => [r.referrer, r.views]));
console.log("\n  Tagged links (utm)");
table(["Source / medium / campaign", "Views"], campaigns.slice(0, 15).map((c) => [c.campaign, c.views]));
console.log("\n  Clicks");
table(["Event", "Detail", "Clicks"], clicks.slice(0, 25).map((c) => [c.event, c.detail, c.clicks]));

console.log("\nPAGES FETCHED BY BROWSERS THAT SENT NO PAGE VIEW");
console.log(`  ${silent.length} of ${humanPages.length} page fetches, from ${new Set(silent.map(visitor)).size} browsers.`);
console.log("  Blocked scripts, JavaScript turned off, an unlisted bot, or a visitor who left before the page ran.");

console.log("\nCRAWLERS, AGENTS AND TOOLS  (every request they made to the CDN)");
table(
  ["Type", "Name", "Requests", "Pages", ".md twins", "llms.txt", "RSS", "Sitemap/robots"],
  crawlers.slice(0, 30).map((b) => [b.type, b.name, b.requests, b.pages, b.md, b.llms, b.rss, b.sitemap]),
);

console.log("\nPOSTS");
table(
  ["Post", "Views", "Visitors", "Bot page fetches", ".md fetches", ".md by AI agents"],
  posts.map((p) => [p.post, p.views, p.visitors, p.botPageFetches, p.mdFetches, p.mdByAgents]),
);

const errors = new Map();
for (const r of rows) if (r.status >= 400 && r.path !== BEACON) bump(errors, `${r.status} ${r.path}`);
console.log("\nERRORS  (mostly scanners probing for files that do not exist)");
table(["Status and path", "Requests"], [...errors].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, n]) => [k, n]));
console.log("");
