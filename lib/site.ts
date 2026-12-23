// Single source of truth for everything the site says. The page, the
// metadata, the JSON-LD and the llms.txt files are all rendered from here.

export const site = {
  url: "https://vootlachaitanya.com",
  name: "Chaitanya Vootla",
  givenName: "Chaitanya",
  familyName: "Vootla",
  role: "Staff Engineer",
  company: { name: "Faeth Therapeutics", url: "https://www.faeththerapeutics.com" },
  title: "Chaitanya Vootla — Staff Engineer building AI agents for clinical trials",
  description:
    "Staff engineer at Faeth Therapeutics, building AI agents and the harnesses around them for clinical trials. Ten years of full-stack product engineering behind it.",
  tagline: "Staff engineer. I build AI agents for clinical trials.",
  summary:
    "Staff engineer at Faeth Therapeutics, building AI agents and the harnesses around them for clinical trials. Ten years of full-stack product engineering before that.",
  intro:
    "I build AI agents for clinical trials at Faeth Therapeutics. Most of that work is the harness, the scaffolding around the model, and the domain keeps me honest about reliability. Evenings go to side projects built the same way. About ten years of full-stack before all this.",
  email: "chaitanyavootla42@gmail.com",
  phone: { display: "+91 78990 57199", href: "tel:+917899057199" },
  github: "https://github.com/ChaitanyaVootla",
  linkedin: "https://www.linkedin.com/in/vootlachaitanya",
  resume: "/Resume.pdf",
  portrait: { src: "/images/vootla.jpeg", caption: "Sikkim · 2022" },
  keywords: [
    "Chaitanya Vootla",
    "staff engineer",
    "AI engineer",
    "AI agents",
    "agent harnesses",
    "LangGraph",
    "LLM evals",
    "clinical trial software",
    "Faeth Therapeutics",
    "full-stack engineer",
    "TypeScript",
    "Next.js",
    "Node.js",
    "portfolio",
  ],
  // Subscribe block under every post. With an empty username only the RSS
  // link is shown, so there is never a form that posts nowhere.
  newsletter: { provider: "buttondown", username: "" as string },
  // First-party analytics, no third party and no cookies. In production builds
  // every page view, and every click on an element with a data-event attribute,
  // fetches this file with the details in the query string. CloudFront's access
  // logs record the fetch, and `npm run stats` reads the logs.
  analytics: { path: "/n.txt" },
} as const;

export const focus = {
  eyebrow: "What I work on",
  heading: "One job, three layers.",
  lede: "At Faeth I build agents for clinical trials. The harness is the engineering, the trial is the domain, and ten years of ordinary full-stack product work is what both stand on.",
  items: [
    {
      title: "Agent harnesses",
      body: "What I build. Task contracts, tool boundaries, traces, evals — the scaffolding that turns a demo into something you can actually rely on. LangGraph is where I work.",
    },
    {
      title: "Clinical trials",
      body: "Where the agents run. At Faeth they pull structure out of trial protocols and help monitor trials in near real time. Getting it wrong has real consequences, so the work skews toward correctness, audit trails, and not breaking things in prod.",
    },
    {
      title: "Full-stack",
      body: "What it all stands on. Ten years of product work before this — frontends, services, the cloud bits, the database underneath. An agent is only as good as the system around it.",
    },
  ],
} as const;

export const writing = {
  eyebrow: "Blog",
  heading: "Notes from the harness.",
  lede: "Long-form write-ups on building agents: the contracts, tools, traces and evals around the model, and what breaks once it runs for real.",
  latest: "Latest from the blog",
  latestHeading: "Recent write-ups.",
  empty: "The first write-up is coming soon.",
  subscribe: {
    heading: "Get the next write-up, and hear when Cue opens up.",
    withForm: "One email when something new goes up. Unsubscribe any time.",
    withoutForm: "There is no mailing list yet. The RSS feed has every post in full.",
  },
} as const;

// `from`/`to` are fractional years and only position the bars on the trace;
// `period` is the text that is shown. Listed oldest first, like spans in a run.
export const career = {
  eyebrow: "Timeline",
  heading: "The run so far.",
  axis: { start: 2012, end: 2027 },
  spans: [
    {
      org: "NIT Agartala",
      role: "B.Tech, CSE",
      period: "2012 — 2016",
      from: 2012.5,
      to: 2016.4,
      kind: "education",
      body: "Where I picked up the fundamentals before going full-time on product work.",
    },
    {
      org: "Shippable",
      role: "Software Engineer",
      period: "Jun 2016 — Mar 2019",
      from: 2016.45,
      to: 2019.25,
      kind: "work",
      body: "Built parts of a CI/CD product at startup speed. Got acquired by JFrog mid-way through, which is how I ended up there.",
    },
    {
      org: "JFrog",
      role: "Senior Software Engineer",
      period: "Apr 2019 — Feb 2025",
      from: 2019.25,
      to: 2025.17,
      kind: "work",
      body: "Artifactory and the CI/CD product line. Big Vue apps on the front, services and cloud orchestration on the back.",
    },
    {
      org: "Faeth Therapeutics",
      role: "Staff Engineer",
      period: "Mar 2025 — Now",
      from: 2025.17,
      to: null,
      kind: "current",
      body: "AI agents for clinical trials: pulling structured metadata out of trial protocols and monitoring trials in near real time. Healthcare-grade reliability, so a lot of the work is making sure the boring parts are actually boring.",
    },
  ],
} as const;

export const agents = {
  eyebrow: "How I build agents",
  heading: "The model call is the easy part.",
  lede: "At work and on my own projects it is the same loop: task contracts, tool boundaries, traces, evals, and the feedback that ties them together. LangGraph is the framework I work in. It feels a lot like picking up React in 2017 — the obvious choice that just hasn’t been obvious for very long yet.",
  loop: ["Prompt", "Tools", "Trace", "Eval", "Patch", "Ship"],
  beliefs: [
    {
      title: "The work is the scaffolding",
      body: "The interesting bit isn’t the model call. It’s the contracts, the tools, the traces, and the evals around it.",
    },
    {
      title: "Read the runs, not the demo",
      body: "Looks-good-once doesn’t ship. If I can’t see the runs over time, I can’t tell you anything.",
    },
    {
      title: "Domain first",
      body: "Agents work best when they sit on top of a real model of the domain. The LLM is the thin layer.",
    },
    {
      title: "Same boring discipline",
      body: "Observability, rollbacks, audit trails. The stuff that turns “cool demo” into “in production”.",
    },
  ],
} as const;

export const projects = {
  eyebrow: "Projects",
  heading: "One at work, six after hours.",
  lede: "Cue is what I build at Faeth, and the largest thing here. The rest are evenings: a desert chase, Indian traffic, films, investing, history, and a way for any app’s users to bring their own agent.",
  // Built at Faeth as part of the day job. Draft copy: keep it free of numbers,
  // dates and security specifics, and don't call it open source until it is.
  // Each project has an id (its anchor, its recorded line and its light in lib/head/lights.ts) and one line for the index.
  lead: {
    id: "cue",
    short: "A work system for the whole team",
    name: "Cue",
    tagline: "An autonomous work system for the whole team",
    // Cue's public landing page, captured in its dark theme.
    shot: {
      src: "/images/shots/cue",
      alt: "Cue landing page: the headline “Cue does the work. You set the direction.” beside a chat where Cue takes a request to monitor competitor pricing, runs two researcher agents and returns a pricing table, with the tools it connects to listed below",
      caption: "Cue’s landing page",
    },
    status: "Internal at Faeth · open source planned",
    body: "I designed and built Cue at Faeth, and I still maintain it. It plugs into the tools a team already lives in, keeps a living memory of the people, projects and repos it works with, and runs agent work on a schedule or the moment someone asks. Faeth uses it internally today, and the plan is to open-source it.",
    capabilities: [
      "Connects to GitHub, Slack, Jira, Google Workspace and more",
      "A living memory of people, projects and repos",
      "Agent work on a schedule or on demand",
      "Runs inside the organisation’s own AWS account",
    ],
    stack: ["TypeScript", "React", "AWS Bedrock", "DuckDB", "OpenFGA", "MCP"],
    link: { href: "https://cue.faethtx.io", label: "cue.faethtx.io", note: "public docs, sign-in for the app" },
    source: null as string | null,
  },
  featured: {
    id: "moviebrowser",
    short: "Finding something to watch",
    name: "TheMovieBrowser.com",
    status: "Still adding things",
    body: "Started as something to scratch my own itch around finding things to watch. Now it is movie and TV discovery with ratings from multiple sources, watch links, watchlists, custom filters, and recs backed by embeddings + vector search.",
    capabilities: [
      "Ratings and watch links",
      "Custom discovery filters",
      "Watchlist and episode tracking",
      "Embeddings + pgvector recommendations",
    ],
    stack: ["Next.js", "TypeScript", "PostgreSQL", "pgvector", "LangGraph", "AWS Bedrock"],
    url: "https://themoviebrowser.com",
    host: "themoviebrowser.com",
    source: "https://github.com/ChaitanyaVootla/movie-browser",
  },
  others: [
    {
      id: "warhaul",
      short: "A desert chase for ten players",
      name: "Warhaul",
      fresh: true,
      tagline: "Five crew drive a war rig across the desert. Five raiders try to stop it.",
      // Rendered in the game's own engine from staged scenes with a free camera, so call it in-engine footage, not gameplay.
      reel: {
        src: "/media/warhaul/reel.mp4",
        poster: "/media/warhaul/poster.webp",
        label: "Warhaul in-engine footage: a rusted war rig crosses a cracked desert with a storm wall behind it, a biker leaps aboard, and an interceptor blows up",
        caption: "In-engine footage",
        clips: [
          { src: "/media/warhaul/leap.mp4", label: "A raider leaps from a motorbike onto the deck of the rig, in slow motion", caption: "Leaping aboard" },
          { src: "/media/warhaul/fire.mp4", label: "A buggy burns on the desert floor against a low sun", caption: "What is left of a buggy" },
        ],
      },
      shot: null,
      status: "In development, not released yet",
      body: "A round is about six minutes, then the sides swap, and bots fill every empty seat. The rig breaks in parts: engine, tyres, tank and hull each fail separately, and the crew repairs them on the move. Raiders shoot from bikes and cars, hook the rig with harpoon cables, or leap aboard.",
      capabilities: [
        "Three forks in the road, so eight possible runs",
        "Time of day changes, and a dust storm can cut sight to 30 to 50 metres",
        "A plain-code simulation at 60 steps a second, with no engine physics",
        "Bots with play styles and human-like reaction delays, also used to measure balance",
      ],
      stack: ["Godot", "GDScript", "Blender", "Python"],
      link: null as { href: string; label: string; note: string } | null,
      source: null as string | null,
    },
    {
      id: "kosh",
      short: "A long-term portfolio companion",
      name: "Kosh",
      tagline: "A long-term portfolio companion for Indian markets",
      // Captured from the app running on its seeded demo fixtures, never real holdings.
      shot: {
        src: "/images/shots/kosh",
        alt: "Kosh holdings table: each stock with its weight, value, one-year sparkline, profit, XIRR, drawdown, distance from the 52-week high, 200-day average signal and a watch status",
        caption: "The holdings view, running on demo data",
      },
      status: "Live, for my own portfolio",
      body: "Reads my Zerodha holdings and shows what a long-term investor actually needs to see — XIRR, drawdown, the 200-day average, concentration — in a fast, mobile-first dashboard. It tracks. It never places a trade.",
      capabilities: [
        "Long-term signals instead of a ticker tape",
        "MCP server, so an agent can query the portfolio and build dashboards",
        "Read-only by design: no order ever leaves it",
        "Runs fully offline on seeded mock data",
      ],
      stack: ["Next.js", "NestJS", "TypeScript", "SQLite", "Drizzle", "ECharts", "MCP"],
      link: { href: "https://stocks.vootlachaitanya.com", label: "stocks.vootlachaitanya.com", note: "sign-in only" },
      // Private repo. Set to the GitHub URL if it is ever made public.
      source: null as string | null,
    },
    {
      id: "pramana",
      short: "Indian history with the evidence attached",
      name: "Pramāṇa",
      tagline: "Indian history, with the evidence attached",
      shot: {
        src: "/images/shots/pramana",
        alt: "Pramāṇa page on the Maurya Empire: a plain-language summary beside a photo of the Lion Capital of Aśoka, with a map of the empire in 252 BCE and a timeline of its rulers",
        caption: "The page on the Maurya Empire",
      },
      status: "Live: open to read, sign in to keep notes and cards",
      body: "A learning platform where every statement points to the exact words it rests on, in a source you can open. Where scholars disagree, you see each reading and what supports it.",
      capabilities: [
        "Claims tied to verbatim quotes with page, verse or edict locators",
        "Each quote checked against an immutable snapshot of its source",
        "Agents work over MCP; every edit is a reviewed, logged proposal",
        "Spaced repetition over claims, with confidence calibration",
      ],
      stack: ["Next.js", "TypeScript", "PostgreSQL", "Drizzle", "MCP", "FSRS", "MapLibre"],
      link: { href: "https://pramana.vootlachaitanya.com", label: "pramana.vootlachaitanya.com", note: "open to read" },
      source: "https://github.com/ChaitanyaVootla/pramana" as string | null,
    },
    {
      id: "sidedock",
      short: "Bring your own agent to any app",
      name: "sidedock",
      tagline: "Let your users bring their own AI agent into your app",
      // The landing page, captured in its dark theme. The page itself is copied
      // into public/sidedock/ by scripts/sync-sidedock.mjs.
      shot: {
        src: "/images/shots/sidedock",
        alt: "sidedock landing page: the headline “Let your users bring their own AI agent into your app.” beside a prompt to paste into a coding agent, which asks it to use the sidedock skill to add the feature to an app",
        caption: "sidedock’s landing page",
      },
      status: "Early beta · repository private for now",
      body: "A kit for web apps whose users already pay for an AI agent. The app exposes an MCP endpoint and a small session layer, and a dock in the page holds one conversation between the user, the app and the user’s own agent. Their subscription does the thinking, so the app pays for no model tokens. It ships as a package and an agent skill, so a coding agent does the install.",
      capabilities: [
        "One session shared by the user, the app and the user’s agent",
        "Three ways for the agent to hear new messages, since MCP has no push",
        "The user approves an agent before it joins, and can remove it",
        "An agent skill installs it, and can add llms.txt and Markdown twins",
      ],
      stack: ["TypeScript", "MCP", "OAuth", "Next.js", "React", "PostgreSQL"],
      link: { href: "https://sidedock.vootlachaitanya.com", label: "sidedock.vootlachaitanya.com", note: "landing page" },
      // The repository is private until launch, so this link works only for people with
      // access. When it opens, update the status above and drop repoPrivate in
      // scripts/sync-sidedock.mjs.
      source: "https://github.com/ChaitanyaVootla/sidedock" as string | null,
    },
    {
      id: "sadak",
      short: "Indian traffic, simulated",
      name: "Sadak",
      fresh: true,
      tagline: "Traffic simulation for Indian roads",
      reel: {
        src: "/media/sadak/reel.mp4",
        poster: "/media/sadak/poster.webp",
        label: "Sadak: a motorbike filters up the inside of a queue, an unmarked junction knots up and clears, and a signalised crossing turns green at night",
        caption: "From the viewer, with traffic turned up and one shot sped up",
        clips: [{ src: "/media/sadak/seat.mp4", label: "A motorbike rider's view through a busy junction at golden hour", caption: "From the rider’s seat" }],
      },
      // A real frame from the viewer. The app is built and deployed from its own
      // repository, not with this site.
      shot: {
        src: "/images/shots/sadak",
        alt: "Sadak viewer: a signalised crossing in an Indian town with autos, two-wheelers, cars and a pedestrian. An auto is selected, and a panel shows its speed, frustration and time waited; traffic numbers sit at the top left and a timeline of incidents along the bottom",
        caption: "A signalised crossing in the viewer",
      },
      status: "Live, runs in your browser",
      body: "Drivers here do not keep to lanes. Each one looks for a gap, with its own reaction time, patience and nerve, so bikes filter, autos cut in, and junctions knot up and often untangle by themselves. Pick a road, watch it in 3D, then sit in any driver's seat, or change how people drive and run it again.",
      capabilities: [
        "14 scenarios, from a signalised crossing to a chowk with no lines or signals",
        "Ten vehicle types and pedestrians, all modelled in code",
        "Near misses, hard braking and bumps marked on the road and the timeline",
        "The same run number always gives the same traffic, and any run can be saved as a vertical video",
      ],
      stack: ["JavaScript", "three.js", "WebGL"],
      link: { href: "https://sadak.vootlachaitanya.com", label: "sadak.vootlachaitanya.com", note: "open to everyone" },
      // Private repo. Set to the GitHub URL if it is ever made public.
      source: null as string | null,
    },
  ],
} as const;

export const stack = {
  eyebrow: "The stack",
  heading: "What I reach for.",
  groups: [
    {
      title: "Agent stack",
      items: [
        "LangGraph",
        "OpenAI · Anthropic APIs",
        "MCP servers",
        "Tool contracts",
        "Eval harnesses",
        "Embeddings · vector search",
        "Observability and traces",
      ],
    },
    {
      title: "Product platforms",
      items: ["React · Next", "TypeScript", "Design systems", "Data-heavy UI", "Clinical workflow UI"],
    },
    {
      title: "Systems",
      items: ["Node.js", "PostgreSQL · MongoDB", "Kubernetes · Docker", "AWS Lambda", "CI/CD orchestration"],
    },
    {
      title: "Reliability",
      items: ["Observability", "Audit trails", "Workflow safety", "Operational tooling", "Release discipline"],
    },
  ],
} as const;

export const contact = {
  eyebrow: "Get in touch",
  heading: "If you’re building agent stuff, I’d like to talk.",
} as const;

export const machine = {
  eyebrow: "For AI agents",
  heading: "Reading this with an AI? Skip the HTML.",
  lede: "The whole site is also published as plain markdown, built from the same source as this page. Hand the prompt to any assistant, or point it at one of the files.",
  files: [
    { href: "/llms.txt", note: "Index of the machine-readable pages" },
    { href: "/llms-full.txt", note: "The whole site as one markdown document" },
    { href: "/index.md", note: "The same document, served as text/markdown" },
    { href: "/blog/rss.xml", note: "The blog, every post in full, as RSS" },
    { href: "/robots.txt", note: "Crawlers and agents are all welcome" },
    { href: "/sitemap.xml", note: "Sitemap" },
  ],
} as const;

// How the head at the top of the page was made, and who to thank for it.
export const made = {
  eyebrow: "The head",
  heading: "Made from eleven photos.",
  lede: "The person at the top of this page is a 3D model of me, drawn live in your browser. It is not a video, and nobody recorded those lines.",
  photo: "One of the eleven. Sikkim, 2022.",
  model: "The model in the same sun, fitted to all eleven.",
  parts: [
    { title: "Shape", body: "An open face model, matched to ten of the photographs at 478 points in each and to the outline of the eleventh, a side view, then bent the last millimetre to fit." },
    { title: "Skin", body: "Light goes in, spreads under the surface and comes out tinted, further for red than for blue. Turn on “Light in skin” to see only that." },
    { title: "Hair", body: "About seventy thousand strands on the head, and about twenty thousand more for the beard, brows and lashes." },
    { title: "Speech", body: "The voice is synthetic, and it is not a copy of mine. Every sound is timed, and the lips start each shape a little early, as people do." },
  ],
  credits: [
    { name: "ICT-FaceKit", href: "https://github.com/ICT-VGL/ICT-FaceKit", note: "face model, MIT" },
    { name: "MediaPipe", href: "https://github.com/google-ai-edge/mediapipe", note: "face landmarks, Apache 2.0" },
    { name: "Kokoro", href: "https://huggingface.co/hexgrad/Kokoro-82M", note: "voice, Apache 2.0" },
    { name: "three.js", href: "https://threejs.org", note: "WebGL, MIT" },
  ],
} as const;

export const nav = [
  { href: "#projects", label: "Projects" },
  { href: "#work", label: "Work" },
  { href: "#agents", label: "Agents" },
  { href: "#timeline", label: "Timeline" },
  { href: "#stack", label: "Stack" },
] as const;
