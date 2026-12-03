#!/usr/bin/env node
// Builds the small world map the traffic dashboard's globe uses.
//
//   node scripts/build-world-map.mjs <ne_10m_admin_0_countries_ind.geojson> <out.json>
//
// Input: Natural Earth's countries drawn from India's official point of view
// (public domain), from github.com/nvkelso/natural-earth-vector, geojson folder.
// It prints which country owns test points in Jammu and Kashmir, Ladakh, Aksai
// Chin and Arunachal Pradesh before and after simplifying, so the borders can be
// checked. Antarctica is left out. Rings are wound the way d3-geo expects.
import { readFileSync, writeFileSync } from "node:fs";
const [src, out] = process.argv.slice(2);
const fc = JSON.parse(readFileSync(src, "utf8"));

const polys = (g) => (g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []);
const inRing = ([x, y], ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const contains = (g, pt) => polys(g).some(([outer, ...holes]) => inRing(pt, outer) && !holes.some((h) => inRing(pt, h)));
const iso = (p) => p.iso2 ?? [p.ISO_A2_EH, p.ISO_A2, p.WB_A2].find((c) => c && c !== "-99") ?? "";
const nameOf = (p) => p.name ?? (p.NAME || p.NAME_EN || p.ADMIN);
const owner = (fcx, pt) => fcx.features.filter((f) => contains(f.geometry, pt)).map((f) => `${nameOf(f.properties)} (${iso(f.properties)})`).join(", ") || "nobody";

const places = {
  "New Delhi": [77.21, 28.61],
  "Leh, Ladakh": [77.58, 34.16],
  "Siachen Glacier": [77.1, 35.4],
  "Aksai Chin": [79.2, 35.2],
  "Gilgit (Gilgit-Baltistan)": [74.31, 35.92],
  "Muzaffarabad": [73.47, 34.37],
  "Shaksgam valley": [76.5, 36.0],
  "Tawang, Arunachal": [91.86, 27.59],
  "Itanagar, Arunachal": [93.61, 27.08],
};
const check = (label, fcx) => {
  console.log(`-- ${label}`);
  for (const [n, pt] of Object.entries(places)) console.log(`  ${n.padEnd(28)} -> ${owner(fcx, pt)}`);
};
check("original file", fc);

// Douglas-Peucker on one ring, in degrees.
const dp = (pts, tol) => {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-12;
    let best = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len;
      if (d > best) { best = d; idx = i; }
    }
    if (best > tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
};
// A closed ring starts and ends on the same point, so split it at the point
// farthest from the start and simplify each half as a line.
const dpRing = (ring, tol) => {
  if (ring.length < 5) return ring;
  const [sx, sy] = ring[0];
  let far = 1, best = -1;
  for (let i = 1; i < ring.length - 1; i++) {
    const d = Math.hypot(ring[i][0] - sx, ring[i][1] - sy);
    if (d > best) { best = d; far = i; }
  }
  return [...dp(ring.slice(0, far + 1), tol), ...dp(ring.slice(far), tol).slice(1)];
};
const area = (ring) => {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[i][0] - ring[j][0]) * (ring[i][1] + ring[j][1]);
  return s / 2; // > 0 means clockwise with x = longitude, y = latitude
};
const round = (r) => r.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
const clean = (r) => r.filter((p, i) => i === 0 || p[0] !== r[i - 1][0] || p[1] !== r[i - 1][1]);
const orient = (ring, clockwise) => ((area(ring) > 0) === clockwise ? ring : [...ring].reverse());

const TOL = 0.1;
const features = [];
for (const f of fc.features) {
  const p = f.properties;
  if (iso(p) === "AQ") continue; // Antarctica is left off the globe
  let parts = [];
  for (const [outer, ...holes] of polys(f.geometry)) {
    const o = clean(round(dpRing(outer, TOL)));
    if (o.length < 4 || Math.abs(area(o)) < 0.06) continue;
    const hs = holes.map((h) => clean(round(dpRing(h, TOL)))).filter((h) => h.length >= 4 && Math.abs(area(h)) >= 0.06);
    parts.push([orient(o, true), ...hs.map((h) => orient(h, false))]);
  }
  if (!parts.length) {
    // A small country: keep its largest outer ring, lightly simplified.
    const [outer] = polys(f.geometry).sort((a, b) => Math.abs(area(b[0])) - Math.abs(area(a[0])))[0];
    const o = clean(round(dpRing(outer, 0.01)));
    if (o.length >= 4) parts.push([orient(o, true)]);
  }
  if (!parts.length) continue;
  features.push({ type: "Feature", properties: { iso2: iso(p), name: nameOf(p) }, geometry: { type: "MultiPolygon", coordinates: parts } });
}
const small = { type: "FeatureCollection", features };
check("simplified file", small);
writeFileSync(out, JSON.stringify(small));
console.log(features.length, "countries,", (JSON.stringify(small).length / 1024).toFixed(0), "KB");
