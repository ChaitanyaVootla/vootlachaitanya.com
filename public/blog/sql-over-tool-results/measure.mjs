// The measurement behind https://vootlachaitanya.com/blog/sql-over-tool-results/
//
// It takes the 500 most recent pull requests of a public repository and compares
// three things a model could be handed: the raw API response, a trimmed tool
// result, and an "envelope" that describes the result without carrying its rows.
// Then it answers real questions with DuckDB SQL over the stored results.
//
//   npm i @duckdb/node-api
//   node measure.mjs [owner/repo]        (default: duckdb/duckdb, Node 22+)
//
// The first run downloads six public API pages into ./data and reuses them
// afterwards. Numbers change as the repository moves; the post used a snapshot
// taken on 2026-11-30. The envelope here is a sketch written for the post, not
// the code of any product.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";

const repo = process.argv[2] ?? "duckdb/duckdb";
const dir = resolve("data", repo.replace("/", "__"));
mkdirSync(dir, { recursive: true });
const at = (name) => join(dir, name).replaceAll("\\", "/");

// 0. Download once. Unauthenticated: six requests, well inside GitHub's hourly limit.
async function download(name, url) {
  if (existsSync(at(name))) return;
  const res = await fetch(url, { headers: { Accept: "application/vnd.github+json", "User-Agent": "sql-over-tool-results" } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  writeFileSync(at(name), await res.text());
}
for (let p = 1; p <= 5; p++) {
  await download(`pulls-${p}.json`, `https://api.github.com/repos/${repo}/pulls?state=all&sort=created&direction=desc&per_page=100&page=${p}`);
}
await download("contributors.json", `https://api.github.com/repos/${repo}/contributors?per_page=100`);

// 1. The raw API response.
let rawBytes = 0;
const raw = [];
for (let p = 1; p <= 5; p++) {
  rawBytes += statSync(at(`pulls-${p}.json`)).size;
  raw.push(...JSON.parse(readFileSync(at(`pulls-${p}.json`), "utf8")));
}

// 2. What a sensible tool returns: eleven fields per pull request, no bodies.
const prs = raw.map((p) => ({
  number: p.number,
  title: p.title,
  state: p.merged_at ? "merged" : p.state,
  draft: p.draft,
  author: p.user?.login ?? null,
  association: p.author_association,
  base: p.base?.ref ?? null,
  createdAt: p.created_at,
  closedAt: p.closed_at,
  mergedAt: p.merged_at,
  labels: (p.labels ?? []).map((l) => ({ name: l.name })),
}));
const prsJson = JSON.stringify(prs);
writeFileSync(at("prs.json"), prsJson);
const contributors = JSON.parse(readFileSync(at("contributors.json"), "utf8")).map((c) => ({
  login: c.login,
  contributions: c.contributions,
}));
writeFileSync(at("contributors-trimmed.json"), JSON.stringify(contributors));

// 3. Load both results as tables, then shut the engine's doors. After the last
//    line the engine cannot read files, reach the network, load an extension or
//    change these settings back.
const db = await DuckDBInstance.create(":memory:", { memory_limit: "256MB", threads: "2" });
const conn = await db.connect();
const run = async (sql) => (await conn.runAndReadAll(sql)).getRowObjectsJson();
await run(`CREATE TABLE prs AS SELECT * FROM read_json_auto('${at("prs.json")}')`);
await run(`CREATE TABLE contributors AS SELECT * FROM read_json_auto('${at("contributors-trimmed.json")}')`);
await run(`SET TimeZone = 'UTC'`);
await run(`SET enable_external_access = false`);
await run(`SET autoinstall_known_extensions = false`);
await run(`SET autoload_known_extensions = false`);
await run(`SET lock_configuration = true`);

// 4. The envelope: what the model sees in place of the rows.
const ref = "ref://" + createHash("sha256").update(prsJson).digest("hex").slice(0, 12);
const fields = (await run(`DESCRIBE prs`)).map((r) => `${r.column_name}: ${r.column_type}`);
const first = async (sql) => (await run(sql))[0];
const counts = async (sql) => Object.fromEntries((await run(sql)).map((r) => [r.k, Number(r.n)]));
const envelope = {
  ref,
  source: "github_prs_list",
  count: prs.length,
  fields,
  aggregates: {
    state: await counts(`SELECT state AS k, count(*) AS n FROM prs GROUP BY 1 ORDER BY 2 DESC`),
    createdAt: await first(`SELECT min(createdAt)::DATE::VARCHAR AS min, max(createdAt)::DATE::VARCHAR AS max FROM prs`),
    author: {
      distinct: Number((await first(`SELECT count(DISTINCT author) AS n FROM prs`)).n),
      topK: (await run(`SELECT author FROM prs GROUP BY 1 ORDER BY count(*) DESC LIMIT 5`)).map((r) => r.author),
    },
    base: await counts(`SELECT base AS k, count(*) AS n FROM prs GROUP BY 1 ORDER BY 2 DESC LIMIT 5`),
  },
  data: prs.slice(0, 10),
};
const envelopeJson = JSON.stringify(envelope);

const kb = (n) => (n / 1024).toFixed(1) + " KB";
const tokens = (n) => "~" + Math.round(n / 4).toLocaleString("en-US") + " tokens";
console.log(`== ${repo}: sizes (tokens are bytes / 4, a rough guide; JSON usually costs more)`);
console.log(`raw API response     ${kb(rawBytes)}  ${tokens(rawBytes)}  (${raw.length} pull requests)`);
console.log(`trimmed tool result  ${kb(prsJson.length)}  ${tokens(prsJson.length)}`);
console.log(`envelope             ${kb(envelopeJson.length)}  ${tokens(envelopeJson.length)}`);

// People's names stay out of the printed report.
const shown = structuredClone(envelope);
shown.aggregates.author.topK = shown.aggregates.author.topK.map((_, i) => `author_${i + 1}`);
shown.data = `[${envelope.data.length} sample rows, not printed]`;
console.log("\n== envelope");
console.log(JSON.stringify(shown, null, 2));

// 5. The queries a model would write.
const queries = {
  "Q1 count by state": `
SELECT state, count(*) AS n FROM prs GROUP BY state ORDER BY n DESC`,
  "Q2 per day: opened, merged, median hours to merge": `
SELECT strftime(date_trunc('day', createdAt), '%Y-%m-%d') AS day,
       count(*) AS opened,
       count(*) FILTER (WHERE state = 'merged') AS merged,
       round(median(epoch(mergedAt - createdAt)) / 3600.0, 1) AS median_hours_to_merge
FROM prs GROUP BY 1 ORDER BY 1`,
  "Q3 structure from text: first word of the title": `
SELECT lower(regexp_extract(title, '^\\W*(\\w+)', 1)) AS first_word,
       count(*) AS n,
       round(100.0 * count(*) FILTER (WHERE state = 'merged') / count(*), 0) AS merged_pct
FROM prs GROUP BY 1 ORDER BY n DESC LIMIT 8`,
  "Q4 join two results: is the author in the top-100 contributor list?": `
SELECT CASE WHEN c.login IS NULL THEN 'outside top 100' ELSE 'top-100 contributor' END AS author_group,
       count(*) AS prs,
       count(DISTINCT p.author) AS authors,
       round(100.0 * count(*) FILTER (WHERE p.state = 'merged') / count(*), 0) AS merged_pct,
       round(median(epoch(p.mergedAt - p.createdAt)) / 3600.0, 1) AS median_hours_to_merge
FROM prs p LEFT JOIN contributors c ON c.login = p.author
GROUP BY 1 ORDER BY prs DESC`,
  "Q5 nested arrays: pull requests per label": `
SELECT l.name AS label, count(*) AS n
FROM prs, UNNEST(labels) AS t(l) GROUP BY 1 ORDER BY n DESC LIMIT 8`,
  "Q6 arithmetic: share merged inside a day, and the 90th percentile": `
SELECT count(*) FILTER (WHERE state = 'merged') AS merged,
       round(100.0 * count(*) FILTER (WHERE mergedAt - createdAt < INTERVAL 24 HOUR)
             / count(*) FILTER (WHERE state = 'merged'), 1) AS merged_within_24h_pct,
       round(quantile_cont(epoch(mergedAt - createdAt), 0.9) / 3600.0, 1) AS p90_hours_to_merge
FROM prs`,
};
let sqlBytes = 0;
let answerBytes = 0;
for (const [name, sql] of Object.entries(queries)) {
  const rows = await run(sql);
  sqlBytes += sql.trim().length;
  answerBytes += JSON.stringify(rows).length;
  console.log(`\n== ${name}`);
  console.table(rows);
}

// 6. An answer is a table too, so the next query can start from it.
await run(`CREATE TEMP TABLE by_day AS ${queries["Q2 per day: opened, merged, median hours to merge"]}`);
console.log("\n== Q7 chained on Q2's answer: the slowest day with at least 20 merges");
console.table(await run(`SELECT * FROM by_day WHERE merged >= 20 ORDER BY median_hours_to_merge DESC LIMIT 1`));

// 7. The trap in Q5: a pull request with two labels is two rows.
console.log("\n== Q8 the fan-out trap: label rows against labelled pull requests");
console.table(
  await run(`
SELECT (SELECT count(*) FROM prs, UNNEST(labels) AS t(l)) AS label_rows,
       (SELECT count(*) FROM prs WHERE len(labels) > 0) AS labelled_prs`),
);

// 7b. A second trap: date_diff counts the hour marks crossed, not the hours elapsed.
console.log("\n== Q9 the boundary trap: merged 'within 24 hours', counted two ways");
console.table(
  await run(`
SELECT count(*) FILTER (WHERE date_diff('hour', createdAt, mergedAt) < 24) AS by_hour_marks_crossed,
       count(*) FILTER (WHERE mergedAt - createdAt < INTERVAL 24 HOUR) AS by_time_elapsed
FROM prs`),
);

console.log(`\n== totals: six queries are ${sqlBytes} B of SQL and ${answerBytes} B of answers`);
console.log(`envelope + queries + answers: ${kb(envelopeJson.length + sqlBytes + answerBytes)}  against  ${kb(prsJson.length)} of rows`);

// 8. The doors are shut.
console.log("\n== what the engine refuses");
for (const sql of [`SELECT * FROM read_text('${at("contributors.json")}')`, `SET enable_external_access = true`, `INSTALL httpfs`]) {
  try {
    await run(sql);
    console.log(`NOT BLOCKED: ${sql}`);
  } catch (error) {
    const why = String(error.message).split("\n")[0].replace(/"[^"]*[\\/][^"]*"/, '"<path>"');
    console.log(`${sql.replace(/'[^']*'/, "'<file>'")}\n  -> ${why}`);
  }
}
