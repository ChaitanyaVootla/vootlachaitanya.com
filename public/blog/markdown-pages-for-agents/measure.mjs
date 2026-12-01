// The measurement behind https://vootlachaitanya.com/blog/markdown-pages-for-agents/
//
// For each page it compares three things an agent could end up reading:
//   1. the HTML the server sends,
//   2. that HTML run through a standard HTML-to-Markdown converter
//      (roughly what a fetch tool does when a site offers nothing better),
//   3. the page's own Markdown version at <url>.md.
//
//   npm i turndown
//   node measure.mjs [url ...]        (Node 22+)
//
// With no arguments it measures three pages of themoviebrowser.com. Pass your
// own URLs to test any site that serves a ".md" version of its pages. Numbers
// move as pages change; the post used a snapshot taken on 2026-12-01.
import TurndownService from "turndown";

const urls = process.argv.slice(2);
if (urls.length === 0) {
  urls.push(
    "https://themoviebrowser.com/movie/27205/inception",
    "https://themoviebrowser.com/series/1396/breaking-bad",
    "https://themoviebrowser.com/person/525/christopher-nolan",
  );
}

const converter = new TurndownService({ headingStyle: "atx", bulletListMarker: "-" });
converter.remove(["script", "style", "noscript", "svg", "template", "iframe"]);

const headers = { "User-Agent": "Mozilla/5.0 (compatible; markdown-pages-measure)" };
const bytes = (s) => Buffer.byteLength(s);
const kb = (n) => (n / 1024).toFixed(1) + " KB";
const tokens = (n) => "~" + Math.round(n / 4).toLocaleString("en-US");
const links = (s) => (s.match(/\]\(/g) ?? []).length;

async function get(url) {
  const res = await fetch(url, { headers });
  return { status: res.status, type: res.headers.get("content-type") ?? "", robots: res.headers.get("x-robots-tag") ?? "", body: await res.text() };
}

for (const url of urls) {
  const html = await get(url);
  const twin = await get(url + ".md");
  if (!twin.type.startsWith("text/markdown")) {
    console.log(`${url}.md answered ${twin.status} ${twin.type}: no Markdown version, skipped`);
    continue;
  }
  const converted = converter.turndown(html.body);
  const scripts = [...html.body.matchAll(/<script[\s\S]*?<\/script>/g)].reduce((sum, m) => sum + bytes(m[0]), 0);
  const times = (s) => (bytes(s) / bytes(twin.body)).toFixed(1) + "x the .md";
  console.log(`\n== ${new URL(url).pathname}`);
  console.table({
    "HTML as served": { size: kb(bytes(html.body)), tokens: tokens(bytes(html.body)), links: "", note: `${times(html.body)}; ${kb(scripts)} of it is scripts` },
    "HTML, converted": { size: kb(bytes(converted)), tokens: tokens(bytes(converted)), links: links(converted), note: times(converted) },
    "its own .md": { size: kb(bytes(twin.body)), tokens: tokens(bytes(twin.body)), links: links(twin.body), note: `x-robots-tag: ${twin.robots || "(none)"}` },
  });
  console.log(`the HTML advertises the .md with <link rel="alternate">: ${/<link[^>]+type="text\/markdown"/.test(html.body)}`);
}
console.log("\ntokens are bytes / 4, a rough guide");
