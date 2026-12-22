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
//   - People: production pages fetch /n.txt when a page is viewed (t=v), when
//     it is hidden or left (t=l: seconds visible, how far it was scrolled) and
//     when a tracked element is clicked (t=e). Only a browser that runs the
//     page's JavaScript sends these, and bots are removed by user agent.
//   - Everything else: every request the CDN served, so crawlers, AI agents,
//     link previews, feed readers, Markdown-twin fetches, cache hits, response
//     times and errors show up too.
//
// Countries come from the time zone the browser reports, mapped with the IANA
// tables in scripts/data/tz-countries.json. The CDN edge that served a request
// (a city near the visitor) is shown for all traffic. Visitors are counted as
// distinct IP address and browser pairs per day; neither is written anywhere
// but in the logs themselves.
//
// The sidedock landing page is served at sidedock.vootlachaitanya.com (a second
// distribution that logs under cf-sidedock/, copied to ./.stats/logs-sidedock)
// and at vootlachaitanya.com/sidedock/. scripts/sync-sidedock.mjs gives the page
// the same beacon, so its views (from the subdomain's logs, and from the main
// logs where p starts with /sidedock/) go through the same people pipeline and
// are printed in their own section, kept out of the main site's numbers. That
// section also counts page fetches by browsers that sent no view (all of them,
// before the beacon was added) and the bots that hit the subdomain.
//
// Sadak (sadak.vootlachaitanya.com, logs under cf-sadak/, copied to
// ./.stats/logs-sadak) is deployed from its own repository with the same beacon.
// It gets a section of the same shape.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";

const BUCKET = process.env.STATS_BUCKET ?? "vootlachaitanya-com-cf-logs-620733889764";
const PREFIX = "cf/";
const SIDEDOCK_PREFIX = "cf-sidedock/";
const SADAK_PREFIX = "cf-sadak/";
const BEACON = "/n.txt";
const MAX_READ_SECONDS = 1800; // a tab left open longer counts as 30 minutes
const root = join(import.meta.dirname, "..");
const cache = join(root, ".stats", "logs");
const sidedockCache = join(root, ".stats", "logs-sidedock");
const sadakCache = join(root, ".stats", "logs-sadak");
const tzCountry = JSON.parse(readFileSync(join(import.meta.dirname, "data", "tz-countries.json"), "utf8")).zones;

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
mkdirSync(sidedockCache, { recursive: true });
mkdirSync(sadakCache, { recursive: true });
if (!flag("--no-sync")) {
  const include = dates.flatMap((d) => ["--include", `*.${d}-*`]);
  try {
    const run = promisify(execFile);
    await Promise.all(
      [[PREFIX, cache], [SIDEDOCK_PREFIX, sidedockCache], [SADAK_PREFIX, sadakCache]].map(([prefix, dir]) =>
        run("aws", ["s3", "sync", `s3://${BUCKET}/${prefix}`, dir, "--only-show-errors", "--exclude", "*", ...include], {
          shell: process.platform === "win32",
        }),
      ),
    );
  } catch (error) {
    if (error.stderr) console.error(error.stderr.trim());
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
const deviceOf = (ua) => (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? "Tablet" : /Mobi|iPhone|iPod|Android/i.test(ua) ? "Phone" : "Desktop");
const browserOf = (ua) =>
  /LinkedInApp/.test(ua) ? "LinkedIn app"
  : /FBAN|FBAV|Instagram/.test(ua) ? "Facebook or Instagram app"
  : /Edg\//.test(ua) ? "Edge"
  : /OPR\/|Opera/.test(ua) ? "Opera"
  : /SamsungBrowser/.test(ua) ? "Samsung Internet"
  : /Firefox\/|FxiOS/.test(ua) ? "Firefox"
  : /CriOS|Chrome\//.test(ua) ? "Chrome"
  : /Safari\//.test(ua) ? "Safari"
  : "Other";
const systemOf = (ua) =>
  /Windows/.test(ua) ? "Windows"
  : /iPhone|iPod/.test(ua) ? "iOS"
  : /iPad/.test(ua) ? "iPadOS"
  : /Android/.test(ua) ? "Android"
  : /CrOS/.test(ua) ? "ChromeOS"
  : /Mac OS X|Macintosh/.test(ua) ? "macOS"
  : /Linux/.test(ua) ? "Linux"
  : "Other";

// ---------- places ----------
const regionName = new Intl.DisplayNames(["en"], { type: "region" });
const languageName = new Intl.DisplayNames(["en"], { type: "language" });
const countryName = (code) => {
  try {
    return regionName.of(code) ?? code;
  } catch {
    return code;
  }
};
// CloudFront edge locations are named after the nearest airport (BOM78-P8 is
// Mumbai). The edge is close to whoever made the request, so it is a rough
// location for every request, bots included.
const airports = Object.fromEntries(
  `BOM Mumbai IN|DEL New Delhi IN|MAA Chennai IN|BLR Bengaluru IN|HYD Hyderabad IN|CCU Kolkata IN|PNQ Pune IN|AMD Ahmedabad IN|COK Kochi IN|
IAD Ashburn US|JFK New York US|EWR Newark US|ATL Atlanta US|ORD Chicago US|DFW Dallas US|IAH Houston US|DEN Denver US|LAX Los Angeles US|SFO San Francisco US|SJC San Jose US|SEA Seattle US|PHX Phoenix US|MIA Miami US|BOS Boston US|MSP Minneapolis US|SLC Salt Lake City US|PHL Philadelphia US|CMH Columbus US|HIO Hillsboro US|BNA Nashville US|MCI Kansas City US|JAX Jacksonville US|DTW Detroit US|PIT Pittsburgh US|CLT Charlotte US|LAS Las Vegas US|SAN San Diego US|TPA Tampa US|IND Indianapolis US|OMA Omaha US|HNL Honolulu US|ANC Anchorage US|
YUL Montreal CA|YTO Toronto CA|YYZ Toronto CA|YVR Vancouver CA|YYC Calgary CA|
LHR London GB|MAN Manchester GB|EDI Edinburgh GB|DUB Dublin IE|AMS Amsterdam NL|FRA Frankfurt DE|MUC Munich DE|DUS Düsseldorf DE|HAM Hamburg DE|TXL Berlin DE|BER Berlin DE|CDG Paris FR|MRS Marseille FR|MAD Madrid ES|BCN Barcelona ES|MXP Milan IT|FCO Rome IT|PMO Palermo IT|ZRH Zurich CH|VIE Vienna AT|PRG Prague CZ|WAW Warsaw PL|ARN Stockholm SE|CPH Copenhagen DK|OSL Oslo NO|HEL Helsinki FI|BRU Brussels BE|LIS Lisbon PT|ATH Athens GR|BUD Budapest HU|OTP Bucharest RO|SOF Sofia BG|ZAG Zagreb HR|TLV Tel Aviv IL|IST Istanbul TR|
SIN Singapore SG|HKG Hong Kong HK|NRT Tokyo JP|HND Tokyo JP|KIX Osaka JP|ICN Seoul KR|GMP Seoul KR|TPE Taipei TW|BKK Bangkok TH|KUL Kuala Lumpur MY|CGK Jakarta ID|MNL Manila PH|SGN Ho Chi Minh City VN|HAN Hanoi VN|DXB Dubai AE|FJR Fujairah AE|BAH Bahrain BH|DOH Doha QA|JED Jeddah SA|RUH Riyadh SA|DMM Dammam SA|KHI Karachi PK|LHE Lahore PK|CMB Colombo LK|DAC Dhaka BD|
SYD Sydney AU|MEL Melbourne AU|BNE Brisbane AU|PER Perth AU|AKL Auckland NZ|
GRU São Paulo BR|GIG Rio de Janeiro BR|FOR Fortaleza BR|EZE Buenos Aires AR|SCL Santiago CL|BOG Bogotá CO|LIM Lima PE|QRO Querétaro MX|MEX Mexico City MX|
JNB Johannesburg ZA|CPT Cape Town ZA|NBO Nairobi KE|LOS Lagos NG|CAI Cairo EG`
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const parts = s.split(" ");
      const code = parts.shift();
      const cc = parts.pop();
      return [code, { city: parts.join(" "), cc }];
    }),
);
const edgeOf = (loc) => {
  const code = (loc || "").slice(0, 3).toUpperCase();
  const a = airports[code];
  return { code, edge: a ? `${a.city}, ${countryName(a.cc)}` : code || "Unknown" };
};
const localHour = (() => {
  const fmts = new Map();
  return (date, time, tz) => {
    const when = new Date(`${date}T${time}Z`);
    try {
      if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz || "UTC" }));
      return Number(fmts.get(tz).format(when)) % 24;
    } catch {
      return when.getUTCHours();
    }
  };
})();
const channelOf = (source, ref) => {
  const pick = (x) => {
    if (/linkedin|lnkd\.in/.test(x)) return "LinkedIn";
    if (/chatgpt|openai/.test(x)) return "ChatGPT";
    if (/perplexity/.test(x)) return "Perplexity";
    if (/claude\.ai|anthropic/.test(x)) return "Claude";
    if (/gemini\.google|bard\.google/.test(x)) return "Gemini";
    if (/(^|\.)google\.|^google$/.test(x)) return "Google";
    if (/bing\.com|^bing$/.test(x)) return "Bing";
    if (/duckduckgo/.test(x)) return "DuckDuckGo";
    if (/(^|\.)(t\.co|x\.com|twitter\.com)$|^(x|twitter)$/.test(x)) return "X";
    if (/ycombinator|^hn$/.test(x)) return "Hacker News";
    if (/reddit/.test(x)) return "Reddit";
    if (/github/.test(x)) return "GitHub";
    if (/vootlachaitanya\.com|themoviebrowser/.test(x)) return "Your other sites";
    return null;
  };
  const s = (source || "").toLowerCase();
  const host = (ref || "").split("/")[0].toLowerCase();
  if (s) return pick(s) ?? source;
  if (host) return pick(host) ?? host;
  return "Direct or unknown";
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

// Reads one distribution's log files into rows. Returns how many files it read.
const readLogs = (dir, rows) => {
  let files = 0;
  for (const name of readdirSync(dir)) {
    const m = name.match(/\.(\d{4}-\d{2}-\d{2})-\d{2}\./);
    if (!m || !inWindow.has(m[1]) || !name.endsWith(".gz")) continue;
    files++;
    let fields = [];
    for (const line of gunzipSync(readFileSync(join(dir, name))).toString("utf8").split("\n")) {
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
        bytes: Number(r["sc-bytes"]) || 0,
        result: r["x-edge-result-type"] ?? "",
        seconds: Number(r["time-taken"]) || 0,
        ...edgeOf(r["x-edge-location"]),
        ua,
        family: classify(ua),
        referer: r["cs(Referer)"] && r["cs(Referer)"] !== "-" ? dec(r["cs(Referer)"]) : "",
      });
    }
  }
  return files;
};
const rows = [];
const fileCount = readLogs(cache, rows);
const sidedockRows = [];
const sidedockFileCount = readLogs(sidedockCache, sidedockRows);
const sadakRows = [];
const sadakFileCount = readLogs(sadakCache, sadakRows);

// ---------- helpers ----------
const bump = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);
const desc = (key) => (a, b) => b[key] - a[key] || String(Object.values(a)[0]).localeCompare(String(Object.values(b)[0]));
const isPage = (r) => r.method === "GET" && (r.status === 200 || r.status === 304) && /\/$|\.html$/.test(r.path);
const visitorKey = (r) => `${r.date}|${r.ip}|${r.ua}`;
const visitor = (r) => hash(visitorKey(r));
const postOf = (path) => path.match(/^\/blog\/([a-z0-9-]+)\//)?.[1];
const quantile = (values, q) => {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
};
const round = (x, places = 0) => (x === null ? null : Math.round(x * 10 ** places) / 10 ** places);
// Groups views by a key and counts views and distinct visitors.
const tally = (views, keyOf, label) => {
  const m = new Map();
  for (const p of views) {
    const k = keyOf(p);
    if (!m.has(k)) m.set(k, { [label]: k, views: 0, v: new Set() });
    const e = m.get(k);
    e.views++;
    e.v.add(p.v);
  }
  return [...m.values()].map(({ v, ...e }) => ({ ...e, visitors: v.size })).sort(desc("views"));
};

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
// The same pipeline serves the main site, the sidedock landing page and Sadak: each
// gets its own set of beacon requests, and the functions below turn a set into
// views, read time, clicks and the tables.
const beaconQuery = (r) => {
  const q = Object.fromEntries(new URLSearchParams(r.query));
  for (const k of Object.keys(q)) q[k] = dec(q[k]);
  return q;
};
const isBeacon = (r) => r.path === BEACON && r.family === "Person";
// The landing page is also served at vootlachaitanya.com/sidedock/; its beacon
// requests there land in the main site's logs with p=/sidedock/.
const isSidedockPath = (path) => /^\/sidedock(\/|$)/.test(path || "");

// Reads beacon requests ({ r: log row, q: query }) into views, leaves and clicks.
// pageOf names the page a view counts under.
const collectPeople = (beacons, pageOf = (b) => b.q.p || "?") => {
  const views = [];
  const leaves = new Map(); // view id -> { s, d }
  const clickCounts = new Map();
  const viewers = new Set(); // visitorKey of every browser that sent a view
  for (const b of beacons) {
    const { r, q } = b;
    if (q.t === "v") {
      const cc = tzCountry[q.tz] ?? "";
      views.push({
        date: r.date,
        time: r.time,
        page: pageOf(b),
        id: q.i || "",
        ref: (q.r || "").replace(/\/$/, ""),
        source: q.source || "",
        campaign: [q.source, q.medium, q.campaign].filter(Boolean).join(" / "),
        tz: q.tz || "",
        cc,
        lang: q.l || "",
        device: deviceOf(r.ua),
        browser: browserOf(r.ua),
        system: systemOf(r.ua),
        edge: r.edge,
        v: visitor(r),
      });
      viewers.add(visitorKey(r));
    } else if (q.t === "l" && q.i) {
      const prev = leaves.get(q.i) ?? { s: 0, d: 0 };
      leaves.set(q.i, { s: Math.max(prev.s, Math.min(MAX_READ_SECONDS, Number(q.s) || 0)), d: Math.max(prev.d, Math.min(100, Number(q.d) || 0)) });
    } else if (q.t === "e") {
      const detail = Object.entries(q)
        .filter(([k]) => k.startsWith("x_"))
        .map(([k, val]) => `${k.slice(2)}: ${val}`)
        .join(", ");
      bump(clickCounts, `${q.e}\u0000${detail}`);
    }
  }
  return { views, leaves, clickCounts, viewers };
};
const engagementOf = (views, leaves) => {
  const e = views.map((p) => leaves.get(p.id)).filter(Boolean);
  return {
    engagedViews: e.length,
    medianReadSeconds: round(quantile(e.map((x) => x.s), 0.5)),
    medianScrollPct: round(quantile(e.map((x) => x.d), 0.5)),
    readToEndPct: e.length ? round((100 * e.filter((x) => x.d >= 90).length) / e.length) : null,
  };
};
// The headline numbers for a set of people.
const peopleSummary = ({ views, leaves }) => {
  const e = engagementOf(views, leaves);
  return {
    views: views.length,
    visitors: new Set(views.map((p) => p.v)).size,
    countries: new Set(views.map((p) => p.cc).filter(Boolean)).size,
    engagedViews: e.engagedViews,
    medianReadSeconds: e.medianReadSeconds,
    readToEndPct: e.readToEndPct,
  };
};
// The tables for a set of people, with one daily row per date in days.
const peopleTables = ({ views, clickCounts }, days) => {
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, views: 0 }));
  for (const p of views) hours[localHour(p.date, p.time, p.tz)].views++;
  return {
    daily: days.map((date) => {
      const pv = views.filter((p) => p.date === date);
      return { date, views: pv.length, visitors: new Set(pv.map((p) => p.v)).size };
    }),
    pages: tally(views, (p) => p.page, "page").slice(0, 25),
    referrers: tally(views.filter((p) => p.ref), (p) => p.ref, "referrer").slice(0, 25),
    campaigns: tally(views.filter((p) => p.campaign), (p) => p.campaign, "campaign").slice(0, 25),
    channels: tally(views, (p) => channelOf(p.source, p.ref), "channel"),
    countries: tally(views, (p) => p.cc || "?", "code").map((c) => ({
      country: c.code === "?" ? "Unknown (no time zone sent)" : countryName(c.code),
      code: c.code === "?" ? "" : c.code,
      views: c.views,
      visitors: c.visitors,
    })),
    languages: tally(views, (p) => p.lang || "?", "code").map((l) => {
      let name = "Not sent";
      if (l.code !== "?") {
        try {
          name = languageName.of(l.code) ?? l.code;
        } catch {
          name = l.code;
        }
      }
      return { language: name, code: l.code === "?" ? "" : l.code, views: l.views, visitors: l.visitors };
    }),
    devices: tally(views, (p) => p.device, "device"),
    browsers: tally(views, (p) => p.browser, "browser"),
    systems: tally(views, (p) => p.system, "system"),
    hours,
    clicks: [...clickCounts]
      .map(([k, n]) => {
        const [event, detail] = k.split("\u0000");
        return { event, detail: detail || "-", clicks: n };
      })
      .sort(desc("clicks"))
      .slice(0, 30),
  };
};
// Page fetches by browsers (not bots) that sent no view from the same browser that day.
const silentOf = (pageRows, viewers) => pageRows.filter((r) => !viewers.has(visitorKey(r)));

const mainBeacons = [];
const sidedockBeacons = [];
for (const r of rows) {
  if (!isBeacon(r)) continue;
  const q = beaconQuery(r);
  (isSidedockPath(q.p) ? sidedockBeacons : mainBeacons).push({ r, q, host: "vootlachaitanya.com" });
}
for (const r of sidedockRows) if (isBeacon(r)) sidedockBeacons.push({ r, q: beaconQuery(r), host: "sidedock.vootlachaitanya.com" });
const sadakBeacons = sadakRows.filter(isBeacon).map((r) => ({ r, q: beaconQuery(r) }));

const main = collectPeople(mainBeacons);
const pageViews = main.views;

const firstLogDate = rows.reduce((min, r) => (r.date < min ? r.date : min), today);
const shownDates = dates.filter((d) => d >= firstLogDate);

const mainTables = peopleTables(main, shownDates);
const daily = mainTables.daily.map((d) => {
  const dayRows = rows.filter((r) => r.date === d.date);
  return {
    ...d,
    botPageFetches: dayRows.filter((r) => r.family !== "Person" && isPage(r)).length,
    agentRequests: dayRows.filter((r) => r.family === "AI agent").length,
  };
});
const { pages, referrers, campaigns, channels, countries, languages, devices, browsers, systems, hours, clicks } = mainTables;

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
const posts = [...postTitles]
  .map(([slug, title]) => {
    const pv = pageViews.filter((p) => postOf(p.page) === slug);
    const served = rows.filter((r) => postOf(r.path) === slug && r.status < 400);
    const md = served.filter((r) => r.path.endsWith("/index.md"));
    return {
      post: slug,
      title,
      views: pv.length,
      visitors: new Set(pv.map((p) => p.v)).size,
      ...engagementOf(pv, main.leaves),
      botPageFetches: served.filter((r) => r.family !== "Person" && isPage(r)).length,
      linkPreviews: served.filter((r) => r.family === "Link preview").length,
      mdFetches: md.length,
      mdByAgents: md.filter((r) => r.family === "AI agent").length,
    };
  })
  .sort((a, b) => b.views - a.views || b.botPageFetches - a.botPageFetches || a.post.localeCompare(b.post));

// ---------- CDN health ----------
const served = rows.filter((r) => r.method === "GET" && r.status < 400 && r.path !== BEACON);
const hits = served.filter((r) => /Hit$/.test(r.result)).length;
const pageTimes = rows.filter(isPage).map((r) => r.seconds * 1000);
const statusMap = new Map();
for (const r of rows) if (r.path !== BEACON) bump(statusMap, r.status);
const statuses = [...statusMap].map(([status, requests]) => ({ status: String(status), requests })).sort((a, b) => Number(a.status) - Number(b.status));
const missMap = new Map();
for (const r of rows) if (r.status >= 400 && r.path !== BEACON) bump(missMap, r.path);
const notFound = [...missMap].map(([path, requests]) => ({ path, requests })).sort(desc("requests")).slice(0, 15);
const edgeMap = new Map();
for (const r of rows) {
  if (!edgeMap.has(r.edge)) edgeMap.set(r.edge, { edge: r.edge, code: r.code, requests: 0, views: 0 });
  edgeMap.get(r.edge).requests++;
}
for (const p of pageViews) if (edgeMap.has(p.edge)) edgeMap.get(p.edge).views++;
const edges = [...edgeMap.values()].sort(desc("requests")).slice(0, 25);

// ---------- summary ----------
const humanPages = rows.filter((r) => r.family === "Person" && isPage(r));
// A fetch of /sidedock/ on this host is answered by that page's own beacon, which
// is counted in the sidedock section, so it is checked against those views.
const sidedockOnMain = collectPeople(sidedockBeacons.filter((b) => b.host === "vootlachaitanya.com"));
const silent = [
  ...silentOf(humanPages.filter((r) => !isSidedockPath(r.path)), main.viewers),
  ...silentOf(humanPages.filter((r) => isSidedockPath(r.path)), sidedockOnMain.viewers),
];
const summary = {
  from: shownDates[0] ?? today,
  to: today,
  ...peopleSummary(main),
  browserPageFetches: humanPages.length,
  pageFetchesWithoutView: silent.length,
  requests: rows.length,
  botRequests: rows.filter((r) => r.family !== "Person").length,
  agentRequests: rows.filter((r) => r.family === "AI agent").length,
  mdFetches: rows.filter((r) => kinds.md(r)).length,
  mdByAgents: rows.filter((r) => kinds.md(r) && r.family === "AI agent").length,
  cacheHitPct: served.length ? round((100 * hits) / served.length) : null,
  pageMsMedian: round(quantile(pageTimes, 0.5)),
  pageMsP95: round(quantile(pageTimes, 0.95)),
  mbServed: round(rows.reduce((s, r) => s + r.bytes, 0) / 1e6, 1),
  errors4xx: rows.filter((r) => r.status >= 400 && r.status < 500 && r.path !== BEACON).length,
  errors5xx: rows.filter((r) => r.status >= 500).length,
  generatedAt: new Date().toISOString(),
};

// ---------- the subdomains ----------
// The numbers for one subdomain: its people, the fetches of its pages by
// browsers, and the bots. siteRows are the requests its own distribution logged.
const subdomainStats = ({ host, people, siteRows, pageRows, files }) => {
  const firstDate = [...siteRows, ...people.views].reduce((min, r) => (r.date < min ? r.date : min), today);
  const siteDates = dates.filter((d) => d >= firstDate);
  const tables = peopleTables(people, siteDates);
  const silentRows = silentOf(pageRows, people.viewers);
  // Referrers as the browser sent them with the page fetch (the Referer header).
  const fetchRefMap = new Map();
  for (const r of pageRows) {
    const from = r.referer.replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
    if (from && from !== host) bump(fetchRefMap, from);
  }
  const siteBotMap = new Map();
  for (const r of siteRows) if (r.family !== "Person") bump(siteBotMap, `${r.family}|${nameOf(r.ua)}`);
  const stats = {
    summary: {
      from: siteDates[0] ?? today,
      to: today,
      ...peopleSummary(people),
      pageFetches: pageRows.length,
      pageFetchBrowsers: new Set(pageRows.map(visitor)).size,
      pageFetchesWithoutView: silentRows.length,
      requests: siteRows.length,
      botRequests: siteRows.filter((r) => r.family !== "Person").length,
      logFiles: files,
    },
    ...tables,
    daily: tables.daily.map((d) => {
      const day = pageRows.filter((r) => r.date === d.date);
      return { ...d, pageFetches: day.length, pageFetchBrowsers: new Set(day.map(visitor)).size };
    }),
    fetchReferrers: [...fetchRefMap].map(([referrer, pageFetches]) => ({ referrer, pageFetches })).sort(desc("pageFetches")).slice(0, 15),
    crawlers: [...siteBotMap]
      .map(([key, requests]) => ({ type: key.split("|")[0], name: key.split("|")[1], requests }))
      .sort(desc("requests"))
      .slice(0, 15),
  };
  return { stats, silentBrowsers: new Set(silentRows.map(visitor)).size };
};

// The sidedock landing page. Views come from its beacon on both addresses; pages
// are named with the host so the two addresses stay apart. Page fetches by
// browsers count fetches of the page itself on both addresses (the only measure
// before the beacon).
const { stats: sidedock, silentBrowsers: sidedockSilent } = subdomainStats({
  host: "sidedock.vootlachaitanya.com",
  people: collectPeople(sidedockBeacons, (b) => `${b.host}${b.q.p || "/"}`),
  siteRows: sidedockRows,
  pageRows: [
    ...sidedockRows.filter((r) => r.family === "Person" && isPage(r)),
    ...rows.filter((r) => r.family === "Person" && isPage(r) && isSidedockPath(r.path)),
  ],
  files: sidedockFileCount,
});

// Sadak. Its pages are linked without a trailing slash (/viewer), which isPage
// does not count, so they are matched by name.
const isSadakPage = (r) => r.method === "GET" && (r.status === 200 || r.status === 304) && /^\/((viewer|methodology)(\/|\/index\.html)?|index\.html)?$/.test(r.path);
const { stats: sadak, silentBrowsers: sadakSilent } = subdomainStats({
  host: "sadak.vootlachaitanya.com",
  people: collectPeople(sadakBeacons),
  siteRows: sadakRows,
  pageRows: sadakRows.filter((r) => r.family === "Person" && isSadakPage(r)),
  files: sadakFileCount,
});

// ---------- JSON for the dashboard ----------
if (jsonOut) {
  const meta = [
    { label: "stats.mjs", value: readFileSync(new URL(import.meta.url), "utf8"), type: "code", lang: "javascript" },
    { label: "Input", value: `CloudFront access logs for vootlachaitanya.com, ${shownDates[0] ?? today} to ${today} (UTC), ${fileCount} log files, ${rows.length} requests` },
    { label: "Countries", value: "From the time zone each browser reports, mapped to a country with the IANA tz tables (zone.tab)" },
    { label: "Command", value: `npm run stats -- --days ${days} --json <file>` },
    { label: "Made at", value: summary.generatedAt },
  ];
  const out = {
    meta,
    summary: [summary],
    daily,
    posts,
    pages,
    channels,
    referrers,
    campaigns,
    countries,
    languages,
    devices,
    browsers,
    systems,
    hours,
    clicks,
    crawlers,
    edges,
    statuses,
    notFound,
    sidedock,
    sadak,
  };
  writeFileSync(jsonOut, JSON.stringify(out));
  console.log(`Wrote ${jsonOut}`);
}

// ---------- text report ----------
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
const table = (head, body) => {
  const all = [head, ...body].map((r) => r.map((c) => String(c ?? "-")));
  const widths = head.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  const fmt = (r) => "  " + r.map((c, i) => (i === 0 ? pad(c, widths[i]) : lpad(c, widths[i]))).join("   ");
  console.log(fmt(all[0]));
  for (const r of all.slice(1)) console.log(fmt(r));
  if (!body.length) console.log("  (none)");
};

console.log(`\nvootlachaitanya.com, last ${days} day${days > 1 ? "s" : ""} (${dates[0]} to ${today}, UTC)`);
console.log(`${fileCount} log files, ${rows.length} requests.`);
// The people tables, printed the same way for the main site and the landing page.
const printPeople = (s, t) => {
  console.log(`  ${s.views} page views from ${s.visitors} visitors in ${s.countries} countries`);
  console.log(`  Median time on page ${s.medianReadSeconds ?? "-"} s, read to the end ${s.readToEndPct ?? "-"}% (of ${s.engagedViews} views that reported back)\n`);
  table(["Day", "Views", "Visitors"], t.daily.map((d) => [d.date, d.views, d.visitors]));
  console.log("\n  Channels");
  table(["Channel", "Views", "Visitors"], t.channels.map((c) => [c.channel, c.views, c.visitors]));
  console.log("\n  Countries (from time zone)");
  table(["Country", "Views", "Visitors"], t.countries.slice(0, 15).map((c) => [c.country, c.views, c.visitors]));
  console.log("\n  Devices, browsers, systems");
  table(["Device", "Views"], t.devices.map((d) => [d.device, d.views]));
  table(["Browser", "Views"], t.browsers.map((d) => [d.browser, d.views]));
  table(["System", "Views"], t.systems.map((d) => [d.system, d.views]));
  console.log("\n  Pages");
  table(["Page", "Views", "Visitors"], t.pages.slice(0, 20).map((p) => [p.page, p.views, p.visitors]));
  console.log("\n  Clicks");
  table(["Event", "Detail", "Clicks"], t.clicks.slice(0, 25).map((c) => [c.event, c.detail, c.clicks]));
};
const printSubdomain = (heading, site, silentBrowsers, note = "") => {
  const s = site.summary;
  console.log(`\n${heading}`);
  printPeople(s, site);
  console.log("\n  Referrers");
  table(["Referrer", "Views", "Visitors"], site.referrers.slice(0, 15).map((r) => [r.referrer, r.views, r.visitors]));
  console.log("\n  Page fetches by browsers that sent no page view");
  console.log(`  ${s.pageFetchesWithoutView} of ${s.pageFetches} page fetches, from ${silentBrowsers} browsers${note}.`);
  table(["Day", "Page fetches", "Browsers"], site.daily.filter((d) => d.pageFetches).map((d) => [d.date, d.pageFetches, d.pageFetchBrowsers]));
  console.log("\n  Referrers sent with page fetches (the Referer header)");
  table(["Referrer", "Page fetches"], site.fetchReferrers.map((r) => [r.referrer, r.pageFetches]));
  console.log(`\n  Crawlers, agents and tools  (${s.botRequests} of ${s.requests} requests to the subdomain, ${s.logFiles} log files)`);
  table(["Type", "Name", "Requests"], site.crawlers.map((b) => [b.type, b.name, b.requests]));
};
const printSubdomains = () => {
  if (sidedockRows.length || rows.length)
    printSubdomain("SIDEDOCK LANDING PAGE  (sidedock.vootlachaitanya.com and vootlachaitanya.com/sidedock/: page views sent by the page itself, bots removed)",
      sidedock, sidedockSilent, " (fetches before the beacon was added count here)");
  if (sadakRows.length || rows.length)
    printSubdomain("SADAK  (sadak.vootlachaitanya.com: page views sent by the page itself, bots removed)", sadak, sadakSilent);
};
if (!rows.length) {
  console.log("\nNo requests in this window yet. CloudFront delivers logs a few minutes to an hour after the requests.");
  printSubdomains();
  process.exit(0);
}

console.log("\nPEOPLE  (page views sent by the page itself, bots removed)");
printPeople(summary, { ...mainTables, daily });

console.log("\nPAGES FETCHED BY BROWSERS THAT SENT NO PAGE VIEW");
console.log(`  ${silent.length} of ${humanPages.length} page fetches, from ${new Set(silent.map(visitor)).size} browsers.`);

console.log("\nPOSTS");
table(
  ["Post", "Views", "Visitors", "Median s", "Read to end %", "Bot pages", "Link previews", ".md", ".md by agents"],
  posts.map((p) => [p.post, p.views, p.visitors, p.medianReadSeconds, p.readToEndPct, p.botPageFetches, p.linkPreviews, p.mdFetches, p.mdByAgents]),
);

console.log("\nCRAWLERS, AGENTS AND TOOLS  (every request they made to the CDN)");
table(
  ["Type", "Name", "Requests", "Pages", ".md twins", "llms.txt", "RSS", "Sitemap/robots"],
  crawlers.slice(0, 30).map((b) => [b.type, b.name, b.requests, b.pages, b.md, b.llms, b.rss, b.sitemap]),
);

printSubdomains();

console.log("\nCDN");
console.log(`  ${summary.mbServed} MB served, cache hits ${summary.cacheHitPct ?? "-"}%, page response median ${summary.pageMsMedian ?? "-"} ms, p95 ${summary.pageMsP95 ?? "-"} ms`);
table(["Edge", "Requests", "Page views"], edges.slice(0, 10).map((e) => [e.edge, e.requests, e.views]));
console.log("\n  Errors (mostly scanners probing for files that do not exist)");
table(["Path", "Requests"], notFound.slice(0, 10).map((n) => [n.path, n.requests]));
console.log("");
