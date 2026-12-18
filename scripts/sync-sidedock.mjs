// Copy the sidedock landing page into this site, as public/sidedock/index.html.
//
//   node scripts/sync-sidedock.mjs <path to sidedock>/site/index.html
//
// The page is one self-contained file that lives in the sidedock repository.
// This site serves the copy twice: at vootlachaitanya.com/sidedock/ and, through
// its own CloudFront distribution with the origin path /sidedock, at
// sidedock.vootlachaitanya.com. The subdomain is the canonical address.
//
// The copy differs from the source in four places, all added here:
//   1. a canonical link and the share (Open Graph) address and image,
//   2. the author credit in the footer,
//   3. the LINKS object, when the links below are filled in,
//   4. this site's first-party page-view beacon, as one inline script before
//      </body>. The open-source page in the sidedock repository has none.
//
// The beacon speaks the same protocol as the portfolio's (app/layout.tsx; keep
// the two in step): it fetches /n.txt with t=v on a page view, t=l when the page
// is hidden or left (seconds visible, scroll depth) and t=e on a click. On the
// subdomain /n.txt is public/sidedock/n.txt, logged under cf-sidedock/; on
// vootlachaitanya.com/sidedock/ it is the main site's /n.txt, logged with
// p=/sidedock/. scripts/stats.mjs reads both into its sidedock section. It runs
// only on the production hosts, sets no cookies, and honours ?notrack=1 and
// ?notrack=0 like the portfolio (the flag is kept per host). The page has no
// data-event attributes, so the clicks are picked by selector (CLICKS below).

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

// The beacon. Everything from rnd() to view() is the portfolio's script in
// app/layout.tsx, unchanged except that more than one host is allowed. Only
// the click handler differs: it picks elements by selector instead of by
// data-event, and sends the same fields (e, and x_* for the details).
const BEACON_HOSTS = ["sidedock.vootlachaitanya.com", "vootlachaitanya.com", "www.vootlachaitanya.com"];
const BEACON_PATH = "/n.txt";
// [selector, function(el) returning [event name, { detail: value }]]. First match wins.
const CLICKS = `[
["#copy-prompt",function(){return["copy-prompt",{}]}],
["a[data-link]",function(el){return[el.getAttribute("data-link")+"-link",{location:where(el)}]}],
["a[href='#install'][data-when-repo-class]",function(){return["what-the-skill-does",{}]}],
["#demo-prev,#demo-next,#demo-replay",function(el){return["demo-control",{control:el.id.slice(5)}]}],
["#theme",function(){return["theme-toggle",{to:nextTheme()}]}],
["header nav a",function(el){return["nav-click",{section:(el.getAttribute("href")||"").replace(/^#/,"")}]}]
]`;
const BEACON = `<script>
/* First-party page-view beacon, added by vootlachaitanya.com (scripts/sync-sidedock.mjs). No cookies, no third party. */
(function(){try{
var HS=${JSON.stringify(BEACON_HOSTS)},P=${JSON.stringify(BEACON_PATH)},K="vc-notrack",h=location.hostname;
if(HS.indexOf(h)<0)return;
var nt=new URLSearchParams(location.search).get("notrack");
try{if(nt==="1")localStorage.setItem(K,"1");if(nt==="0")localStorage.removeItem(K);if(localStorage.getItem(K)==="1")return}catch(e){}
function rnd(){return Math.random().toString(36).slice(2,10)}
function send(o){o.z=rnd().slice(0,6);var u=P+"?"+new URLSearchParams(o);
try{fetch(u,{keepalive:true,credentials:"omit",cache:"no-store"})}catch(e){new Image().src=u}}
var tz="",lang="";
try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone||""}catch(e){}
try{lang=navigator.language||""}catch(e){}
var last=null,ref=document.referrer,vid="",vis=0,acc=0,deep=0;
function depth(){var d=document.documentElement,b=document.body;
var t=Math.max(d.scrollHeight,b?b.scrollHeight:0,1);return Math.min(100,Math.round((scrollY+innerHeight)/t*100))}
function leave(){if(!vid)return;var now=Date.now();
if(vis){acc+=now-vis;vis=document.visibilityState==="visible"?now:0}
deep=Math.max(deep,depth());
send({t:"l",p:last,i:vid,s:String(Math.round(acc/1000)),d:String(deep)})}
function view(){var p=location.pathname;if(p===last)return;if(vid)leave();
last=p;vid=rnd();acc=0;deep=0;vis=document.visibilityState==="visible"?Date.now():0;
var o={t:"v",p:p,i:vid,w:String(innerWidth)};if(tz)o.tz=tz;if(lang)o.l=lang;
if(ref){try{var r=new URL(ref);if(r.hostname!==h)o.r=r.hostname+r.pathname}catch(e){}ref=""}
var s=new URLSearchParams(location.search);
["source","medium","campaign"].forEach(function(k){var v=s.get("utm_"+k);if(v)o[k]=v});
send(o)}
addEventListener("scroll",function(){var x=depth();if(x>deep)deep=x},{passive:true});
document.addEventListener("visibilitychange",function(){
if(document.visibilityState==="hidden")leave();else if(!vis)vis=Date.now()});
function wrap(n){var f=history[n];history[n]=function(){var x=f.apply(this,arguments);setTimeout(view,0);return x}}
wrap("pushState");wrap("replaceState");
addEventListener("popstate",function(){setTimeout(view,0)});
function where(el){var s=el.closest("header,footer,section");if(!s)return"";
if(s.classList.contains("hero"))return"hero";
return s.tagName==="SECTION"?(s.id||(s.getAttribute("aria-labelledby")||"").replace(/-title$/,"")):s.tagName.toLowerCase()}
function nextTheme(){var t=document.documentElement.dataset.theme||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");return t==="dark"?"light":"dark"}
var CL=${CLICKS};
document.addEventListener("click",function(ev){var t=ev.target;if(!t||!t.closest)return;
for(var i=0;i<CL.length;i++){var el=t.closest(CL[i][0]);if(!el)continue;
var m=CL[i][1](el),o={t:"e",p:location.pathname,e:m[0]};
for(var k in m[1])if(m[1][k])o["x_"+k]=m[1][k];
send(o);return}},true);
view()}catch(e){}})();
</script>
</body>`;
swap("</body>", BEACON, "closing body tag");

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, html);
console.log(`Wrote ${target} (${html.length} characters).`);
