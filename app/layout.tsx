import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Geist, Geist_Mono } from "next/font/google";
import { site } from "@/lib/site";
import "./globals.css";

const display = Bricolage_Grotesque({
  subsets: ["latin", "latin-ext"],
  axes: ["opsz", "wdth"],
  variable: "--font-display",
  display: "swap",
});
const sans = Geist({ subsets: ["latin", "latin-ext"], variable: "--font-sans", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: site.title,
  description: site.description,
  applicationName: site.name,
  authors: [{ name: site.name, url: site.url }],
  creator: site.name,
  publisher: site.name,
  keywords: [...site.keywords],
  category: "technology",
  alternates: {
    canonical: "/",
    types: {
      "text/plain": [{ url: "/llms.txt", title: "llms.txt" }],
      "text/markdown": [{ url: "/index.md", title: "This page as markdown" }],
    },
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  openGraph: {
    type: "profile",
    url: "/",
    siteName: site.name,
    title: site.title,
    description: site.description,
    firstName: site.givenName,
    lastName: site.familyName,
    username: "ChaitanyaVootla",
  },
  twitter: {
    card: "summary_large_image",
    title: site.title,
    description: site.description,
  },
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f0e8" },
    { media: "(prefers-color-scheme: dark)", color: "#0d0d0b" },
  ],
};

// Runs before first paint so the saved (or system) theme never flashes.
const themeScript = `(function(){try{var t=localStorage.getItem("theme");if(t!=="light"&&t!=="dark"){t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}document.documentElement.dataset.theme=t}catch(e){}})()`;

const jsonLd = [
  {
    "@context": "https://schema.org",
    "@type": "Person",
    "@id": `${site.url}/#person`,
    name: site.name,
    givenName: site.givenName,
    familyName: site.familyName,
    url: site.url,
    image: `${site.url}${site.portrait.src}`,
    jobTitle: site.role,
    description: site.description,
    email: `mailto:${site.email}`,
    worksFor: { "@type": "Organization", name: site.company.name, url: site.company.url },
    alumniOf: [
      { "@type": "Organization", name: "JFrog", url: "https://jfrog.com" },
      { "@type": "Organization", name: "Shippable" },
      { "@type": "CollegeOrUniversity", name: "National Institute of Technology, Agartala" },
    ],
    knowsAbout: [
      "AI agents",
      "Agent harnesses",
      "LangGraph",
      "LLM evaluation",
      "Clinical trial software",
      "Full-stack engineering",
      "TypeScript",
      "Next.js",
      "Node.js",
      "PostgreSQL",
      "MongoDB",
      "Kubernetes",
      "AWS",
    ],
    sameAs: [site.github, site.linkedin],
  },
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${site.url}/#website`,
    url: site.url,
    name: site.name,
    description: site.description,
    inLanguage: "en",
    publisher: { "@id": `${site.url}/#person` },
  },
];

// First-party page-view beacon, production builds only. A page view, or a click
// on an element with data-event (its data-event-* attributes go along), fetches
// site.analytics.path with the details in the query string. CloudFront logs the
// request; there are no cookies and nothing else is stored. It runs only on the
// real host, so local previews stay out of the numbers. Opening any page with
// ?notrack=1 stops counting that browser, and ?notrack=0 starts again.
const host = new URL(site.url).hostname;
const beaconScript = `(function(){try{
var H=${JSON.stringify(host)},P=${JSON.stringify(site.analytics.path)},K="vc-notrack",h=location.hostname;
if(h!==H&&h!=="www."+H)return;
var nt=new URLSearchParams(location.search).get("notrack");
try{if(nt==="1")localStorage.setItem(K,"1");if(nt==="0")localStorage.removeItem(K);if(localStorage.getItem(K)==="1")return}catch(e){}
function send(o){o.z=Math.random().toString(36).slice(2,8);var u=P+"?"+new URLSearchParams(o);
try{fetch(u,{keepalive:true,credentials:"omit",cache:"no-store"})}catch(e){new Image().src=u}}
var last=null,ref=document.referrer;
function view(){var p=location.pathname;if(p===last)return;last=p;
var o={t:"v",p:p,w:String(innerWidth)};
if(ref){try{var r=new URL(ref);if(r.hostname!==h)o.r=r.hostname+r.pathname}catch(e){}ref=""}
var s=new URLSearchParams(location.search);
["source","medium","campaign"].forEach(function(k){var v=s.get("utm_"+k);if(v)o[k]=v});
send(o)}
function wrap(n){var f=history[n];history[n]=function(){var x=f.apply(this,arguments);setTimeout(view,0);return x}}
wrap("pushState");wrap("replaceState");
addEventListener("popstate",function(){setTimeout(view,0)});
document.addEventListener("click",function(ev){
var el=ev.target&&ev.target.closest&&ev.target.closest("[data-event]");if(!el)return;
var o={t:"e",p:location.pathname,e:el.getAttribute("data-event")};
for(var i=0;i<el.attributes.length;i++){var a=el.attributes[i];if(a.name.indexOf("data-event-")===0)o["x_"+a.name.slice(11)]=a.value}
send(o)},true);
view()}catch(e){}})();`;
const beacon = process.env.NODE_ENV === "production" ? beaconScript : null;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${display.variable} ${sans.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <link rel="alternate" type="application/rss+xml" title={`${site.name} — Blog`} href="/blog/rss.xml" />
        {beacon && <script dangerouslySetInnerHTML={{ __html: beacon }} />}
      </head>
      <body>{children}</body>
    </html>
  );
}
