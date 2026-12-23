import { AgentKit } from "@/components/agent-kit";
import { Arrow } from "@/components/arrow";
import { CopyEmail } from "@/components/copy-email";
import { LivePreview } from "@/components/live-preview";
import { Captions, HeadSlot, Lit, ProjectIndex, SitterNote, SpeakButton, ViewSwitch } from "@/components/narrator";
import { Reel } from "@/components/reel";
import { Backdrop, Screens, type Screen } from "@/components/screens";
import { ThemeToggle } from "@/components/theme-toggle";
import { blogPath, formatDate, getPosts, postPath, type Post } from "@/lib/blog";
import { agentPrompt } from "@/lib/llms";
import { agents, career, contact, focus, machine, made, nav, projects, site, stack, writing } from "@/lib/site";

const pad = (n: number) => String(n).padStart(2, "0");

// The home page is the ProfilePage; the Person and WebSite it points at are
// declared once in the layout.
const profileJsonLd = {
  "@context": "https://schema.org",
  "@type": "ProfilePage",
  "@id": `${site.url}/#profilepage`,
  url: site.url,
  name: site.title,
  description: site.description,
  inLanguage: "en",
  isPartOf: { "@id": `${site.url}/#website` },
  mainEntity: { "@id": `${site.url}/#person` },
};

/** Keeps words like "org-level" on one line. */
const unbroken = (text: string) => text.split(/(\S+-\S+)/).map((part, i) => (i % 2 ? <span key={i} className="unbroken">{part}</span> : part));

// The head before the live one takes over, and for browsers that cannot draw it.
const still = { dark: "/head/still-dark.webp", light: "/head/still-light.webp" };

// The two project shapes in lib/site.ts, brought to one.
const { lead, featured, others } = projects;
const pick = <Id extends (typeof others)[number]["id"]>(id: Id) => others.find((other) => other.id === id) as Extract<(typeof others)[number], { id: Id }>;
const pieces = [
  lead,
  pick("warhaul"),
  pick("sadak"),
  { ...featured, tagline: "Movies and TV, and what to watch next", shot: null, link: { href: featured.url, label: featured.host, note: "open to everyone" } },
  pick("kosh"),
  pick("pramana"),
  pick("sidedock"),
];
type Piece = (typeof pieces)[number];

// The hero's screens, new projects first. He names them in the introduction, and "said" is the word that brings each one up.
const said: Record<Piece["id"], string> = { cue: "faeth", warhaul: "desert", sadak: "traffic", moviebrowser: "film", kosh: "portfolio", pramana: "history", sidedock: "bring" };
const loops: Partial<Record<Piece["id"], string>> = { warhaul: "/media/warhaul", sadak: "/media/sadak" };
const screens: Screen[] = [...pieces].sort((a, b) => Number("fresh" in b) - Number("fresh" in a)).map((piece) => {
  const { id, short } = piece, film = loops[id], shot = `/images/shots/${id}`;
  const picture = film ? { thumb: `${film}/poster-800.webp`, image: `${film}/back.webp`, loop: `${film}/back.mp4` } : id === "moviebrowser" ? { thumb: "/media/moviebrowser.webp", image: "/media/moviebrowser.webp" } : { thumb: `${shot}-800.webp`, image: `${shot}-1600.webp` };
  return { id, name: id === "moviebrowser" ? "Movie Browser" : piece.name, line: short, said: said[id], fresh: "fresh" in piece, ...picture };
});

// Every tool the projects name, with the number of projects that use it, most used first.
const uses = new Map<string, number>();
for (const tool of pieces.flatMap((piece) => [...piece.stack])) uses.set(tool, (uses.get(tool) ?? 0) + 1);
const tools = [...uses].sort((a, b) => b[1] - a[1]);
const inWords = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

const seconds: Record<Piece["id"], number> = { cue: 13, warhaul: 9, sadak: 11, moviebrowser: 10, kosh: 8, pramana: 10, sidedock: 10 };

function Media({ piece }: { piece: Piece }) {
  if (piece.id === "moviebrowser") return <LivePreview url={featured.url} host={featured.host} title={`Live preview of ${featured.name}`} poster="/media/moviebrowser.webp" />;
  if ("reel" in piece) {
    const { reel } = piece;
    return (
      <>
        <figure className="piece__figure">
          <Reel src={reel.src} poster={reel.poster} label={reel.label} />
          <figcaption>{reel.caption}</figcaption>
        </figure>
        <div className="piece__clips">
          {reel.clips.map((clip) => (
            <figure key={clip.src} className="piece__figure">
              <Reel src={clip.src} label={clip.label} />
              <figcaption>{clip.caption}</figcaption>
            </figure>
          ))}
          {piece.shot && <Shot shot={piece.shot} small />}
        </div>
      </>
    );
  }
  return piece.shot ? <Shot shot={piece.shot} /> : null;
}

function Shot({ shot, small = false }: { shot: { src: string; alt: string; caption: string }; small?: boolean }) {
  return (
    <figure className="piece__figure">
      <a href={`${shot.src}-2400.webp`} target="_blank" rel="noopener" aria-label={`${shot.caption}, full size`}>
        <img
          src={`${shot.src}-1600.webp`}
          srcSet={`${shot.src}-800.webp 800w, ${shot.src}-1600.webp 1600w, ${shot.src}-2400.webp 2400w`}
          sizes={small ? "(max-width: 48rem) 94vw, 30vw" : "(max-width: 62rem) 94vw, 62vw"}
          width={2400}
          height={1500}
          alt={shot.alt}
          loading="lazy"
          decoding="async"
        />
      </a>
      <figcaption>{shot.caption}</figcaption>
    </figure>
  );
}

// A project with a long series shows its latest parts and leaves the rest to the blog.
const shownPosts = 2;

function ProjectPiece({ piece, posts }: { piece: Piece; posts: Post[] }) {
  return (
    <Lit light={piece.id} id={piece.id} className="piece">
      <header className="piece__head">
        <h3 className="piece__name">{piece.name}</h3>
        <p className="piece__tagline">{piece.tagline}</p>
      </header>
      <Media piece={piece} />
      <div className="piece__text">
        <div>
          <p className="piece__body">{piece.body}</p>
          {posts.length > 0 && (
            <div className="project__posts">
              <p>{posts.length > 1 ? "Write-ups" : "Write-up"}</p>
              <ul>
                {posts.slice(0, shownPosts).map((post) => (
                  <li key={post.slug}>
                    <a href={postPath(post.slug)}>{post.title}</a>
                  </li>
                ))}
                {posts.length > shownPosts && (
                  <li>
                    <a href={blogPath}>All {posts.length} on the blog</a>
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
        <dl className="piece__facts">
          <div>
            <dt>Status</dt>
            <dd>{piece.status}</dd>
          </div>
          <div>
            <dt>Good to know</dt>
            <dd>
              <ul>
                {piece.capabilities.map((capability) => (
                  <li key={capability}>{capability}</li>
                ))}
              </ul>
            </dd>
          </div>
          <div>
            <dt>Built with</dt>
            <dd>{piece.stack.join(", ")}</dd>
          </div>
        </dl>
      </div>
      <div className="actions">
        <SpeakButton line={piece.id} label={`Hear it from me (${seconds[piece.id]} s)`} className="speak--inline" />
        {piece.link && (
          <a className="btn btn--ghost" href={piece.link.href} target="_blank" rel="noopener" data-event="outbound-project" data-event-project={piece.name} data-event-target="site">
            Visit {piece.link.label}
            <Arrow dir="up-right" />
          </a>
        )}
        {piece.source && (
          <a className="btn btn--ghost" href={piece.source} target="_blank" rel="noopener" data-event="outbound-project" data-event-project={piece.name} data-event-target="github">
            GitHub
            <Arrow dir="up-right" />
          </a>
        )}
        {piece.link && <span className="piece__note">{piece.link.note}</span>}
      </div>
      <Captions only={piece.id} className="captions--inline" />
    </Lit>
  );
}

export default function Home() {
  const { spans } = career;
  // Rendered at build time; the open-ended bar runs to "now" as of the last deploy.
  const today = new Date();
  const now = today.getFullYear() + today.getMonth() / 12;

  // The Blog link is always there and comes first. The newest posts are shown
  // at the top of the page once something is published.
  const posts = getPosts();
  const latest = posts.slice(0, 3);
  const newest = latest[0];
  const about = (name: string) => posts.filter((post) => post.projects.includes(name));
  const links = [{ href: blogPath, label: "Blog" }, ...nav];

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(profileJsonLd) }}
      />
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div className="progress" aria-hidden="true" />

      <header className="top">
        <div className="wrap top__row">
          <a className="brand" href="#top" aria-label={`${site.name} — back to top`}>
            <span className="brand__mark" aria-hidden="true" />
            <span className="brand__name">{site.name}</span>
          </a>
          <nav className="top__nav" aria-label="Sections">
            {links.map((item) => (
              <a key={item.href} href={item.href} data-blog={item.href === blogPath ? "" : undefined}>
                {item.label}
              </a>
            ))}
          </nav>
          <div className="top__actions">
            <ThemeToggle />
            <a
              className="btn btn--ghost top__resume"
              href={site.resume}
              data-event="resume-download"
              data-event-location="header"
            >
              Résumé
              <Arrow dir="down" />
            </a>
            <a className="btn" href="#contact">
              Contact
            </a>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="hero" id="top">
          <Backdrop screens={screens} />
          <div className="wrap hero__wrap">
            {newest && (
              <a className="latest" href={postPath(newest.slug)} data-event="latest-post" data-event-post={newest.slug}>
                <span className="latest__tag">New on the blog</span>
                <span className="latest__title">{newest.title}</span>
                <Arrow dir="right" />
              </a>
            )}
            <h1 className="hero__name">
              <span className="hero__line">{site.givenName}</span>{" "}
              <span className="hero__line">
                {site.familyName}
                <span className="hero__dot" aria-hidden="true">
                  .
                </span>
              </span>
            </h1>
            <HeadSlot className="hero__head" options={{ framing: { height: 50, y: -5.4, turn: -0.12, fade: 0.3 }, smile: 0.22 }} still={still} alt={`A 3D model of ${site.name}`} />
            <div className="hero__intro">
              <div className="hero__words">
                <p className="hero__tagline">
                  Staff engineer at{" "}
                  <a href={site.company.url} target="_blank" rel="noopener">
                    {site.company.name}
                  </a>
                  , where I build AI agents for clinical trials. Most of the work is the harness around the model.
                </p>
                <Captions only="intro" />
              </div>
              <div className="actions">
                <SpeakButton line="intro" label="Let me introduce myself" tour className="btn--lg" />
                <a className="btn btn--ghost btn--lg hero__see" href="#projects">
                  See projects
                  <Arrow dir="down" />
                </a>
              </div>
            </div>
            <p className="hero__note">
              <a href="#made">A 3D model of me</a>, with a synthetic voice. <span className="hero__drag">Drag to move the light.</span>
            </p>
            <Screens screens={screens} />
          </div>
        </section>

        <section className="studio" id="projects">
          <div className="studio__grid">
            <div className="sitter">
              <HeadSlot className="sitter__head" options={{ framing: { height: 45, y: -4.6, turn: -0.14, fade: 0.26 }, smile: 0.2 }} />
              <SitterNote about={Object.fromEntries(pieces.map((piece) => [piece.id, { name: piece.name.replace(".com", ""), seconds: seconds[piece.id] }]))} />
            </div>
            <div className="studio__body">
              <h2>{projects.heading}</h2>
              <p className="lede">{projects.lede}</p>
              <ProjectIndex items={pieces.map((piece) => ({ id: piece.id, name: piece.name.replace(".com", "") }))} />
              {pieces.map((piece) => (
                <ProjectPiece key={piece.id} piece={piece} posts={about(piece.name)} />
              ))}
            </div>
          </div>
        </section>

        <section className="section" id="work" aria-label={focus.eyebrow}>
          <div className="wrap">
            <div className="opener">
              <h2>{focus.heading}</h2>
              <p className="lede">{focus.lede}</p>
            </div>
            {/* Each layer rests on the wider one below it. */}
            <ol className="strata">
              {focus.items.map((item) => (
                <li key={item.title}>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="section" id="agents" aria-label={agents.eyebrow}>
          <div className="wrap">
            {/* The loop runs around the heading, clockwise from the top left. */}
            <div className="circuit">
              <div className="circuit__middle">
                <h2>{agents.heading}</h2>
                <p className="lede">{agents.lede}</p>
              </div>
              <ol className="circuit__steps" aria-label="The loop">
                {agents.loop.map((step, i) => (
                  <li key={step} style={{ "--i": i } as React.CSSProperties}>
                    {step}
                  </li>
                ))}
              </ol>
              <span className="circuit__run" aria-hidden="true" />
            </div>
            <ul className="tenets">
              {agents.beliefs.map((belief) => (
                <li key={belief.title}>
                  <h3>{belief.title}</h3>
                  <p>{belief.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="section years" id="timeline" aria-label={career.eyebrow}>
          <div className="wrap">
            <h2>{career.heading}</h2>
            {/* Every block is as long as the job was. The last one runs off the page, since it is still going. */}
            <ol className="years__list" style={{ gridTemplateColumns: spans.map((span) => `${((span.to ?? now) - span.from).toFixed(2)}fr`).join(" ") }}>
              {spans.map((span) => (
                <li key={span.org} data-kind={span.kind} style={{ "--years": ((span.to ?? now) - span.from).toFixed(2) } as React.CSSProperties}>
                  <span className="years__block" aria-hidden="true">
                    {Math.floor(span.from)}
                  </span>
                  <div className="years__text">
                    <h3>{span.org}</h3>
                    <p className="years__role">
                      {span.role}, {span.period.replace(" — ", " to ").replace("Now", "now")}
                    </p>
                    <p>{span.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {newest && (
          <section className="section" id="blog" aria-label={writing.latest}>
            <div className="wrap">
              <div className="opener opener--row">
                <h2>{writing.heading}</h2>
                <a className="btn btn--ghost" href={blogPath}>
                  All posts
                  <Arrow dir="right" />
                </a>
              </div>
              <div className="press">
                <a className="press__lead" href={postPath(newest.slug)}>
                  <span className="press__when">
                    New, <time dateTime={newest.date}>{formatDate(newest.date)}</time>
                  </span>
                  <h3>{unbroken(newest.title)}</h3>
                  <p>{newest.description}</p>
                  <span className="press__go">
                    Read it, {newest.readingMinutes} min
                    <Arrow dir="right" />
                  </span>
                </a>
                <ol className="press__rest">
                  {latest.slice(1).map((post) => (
                    <li key={post.slug}>
                      <a href={postPath(post.slug)}>
                        <span className="press__when">
                          <time dateTime={post.date}>{formatDate(post.date)}</time>, {post.readingMinutes} min
                        </span>
                        <h3>{unbroken(post.title)}</h3>
                        <p>{post.description}</p>
                      </a>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </section>
        )}

        <section className="section" id="stack" aria-label={stack.eyebrow}>
          <div className="wrap">
            <div className="opener">
              <h2>{stack.heading}</h2>
              <p className="lede">The bigger the word, the more of the {inWords[pieces.length]} projects above use it.</p>
            </div>
            <ul className="tools">
              {tools.map(([tool, uses]) => (
                <li key={tool} data-uses={uses} title={`${uses} of ${pieces.length} projects`}>
                  {tool}
                </li>
              ))}
            </ul>
            <dl className="areas">
              {stack.groups.map((group) => (
                <div key={group.title}>
                  <dt>{group.title}</dt>
                  <dd>{group.items.map((item) => item.replace(" · ", " and ")).join(", ")}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="section" id="made" aria-label={made.eyebrow}>
          <div className="wrap made">
            <div className="made__words">
              <h2>{made.heading}</h2>
              <p className="lede">{made.lede}</p>
              <ViewSwitch />
            </div>
            <div className="made__pair">
              <figure>
                <img src={site.portrait.src} width={799} height={800} alt={`Photograph of ${site.name} by a mountain lake in Sikkim`} loading="lazy" decoding="async" />
                <figcaption>{made.photo}</figcaption>
              </figure>
              <figure>
                <HeadSlot className="made__head" options={{ framing: { height: 50, x: 1.4, y: 4.6, turn: 0.22, fade: 0 }, rig: "sikkim", smile: 0 }} still={still} alt={`3D model of ${site.name}`} />
                <figcaption>
                  {made.model} <span className="hero__drag">Drag to move it.</span>
                </figcaption>
              </figure>
            </div>
            <dl className="made__parts">
              {made.parts.map((part) => (
                <div key={part.title}>
                  <dt>{part.title}</dt>
                  <dd>{part.body}</dd>
                </div>
              ))}
            </dl>
            <p className="made__credits">
              Built on{" "}
              {made.credits.map((credit, i) => (
                <span key={credit.name}>
                  <a href={credit.href} target="_blank" rel="noopener">
                    {credit.name}
                  </a>{" "}
                  ({credit.note}){i < made.credits.length - 1 ? ", " : "."}
                </span>
              ))}
            </p>
          </div>
        </section>

        <section className="section machine" id="for-ai" aria-label={machine.eyebrow}>
          <div className="wrap machine__grid">
            <div>
              <h2 className="machine__heading">{machine.heading}</h2>
              <p className="lede">{machine.lede}</p>
              <ul className="machine__files">
                {machine.files.map((file) => (
                  <li key={file.href}>
                    <a href={file.href} title={file.note}>
                      {file.href}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            <AgentKit prompt={agentPrompt()} markdownUrl="/index.md" />
          </div>
        </section>

        <section className="section finale" id="contact" aria-label={contact.eyebrow}>
          <div className="wrap">
            <div className="contact">
              <HeadSlot className="contact__head" options={{ framing: { height: 46, y: -4, turn: 0.16, fade: 0.3 }, smile: 0.75 }} />
              <h2 className="contact__heading">{contact.heading}</h2>
              <a className="contact__email reveal" href={`mailto:${site.email}`} data-event="email-click" data-event-location="contact">
                <span>{site.email}</span>
                <Arrow dir="up-right" />
              </a>
              <div className="contact__row reveal">
                <CopyEmail email={site.email} />
                <SpeakButton line="contact" label="Hear me say it" className="btn--ghost" />
                <ul className="contact__links">
                  <li>
                    <a href={site.phone.href} data-event="phone-click">{site.phone.display}</a>
                  </li>
                  <li>
                    <a href={site.github} target="_blank" rel="noopener me" data-event="profile-click" data-event-profile="github">
                      GitHub
                    </a>
                  </li>
                  <li>
                    <a href={site.linkedin} target="_blank" rel="noopener me" data-event="profile-click" data-event-profile="linkedin">
                      LinkedIn
                    </a>
                  </li>
                  <li>
                    <a href={site.resume} data-event="resume-download" data-event-location="contact">Résumé (PDF)</a>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="foot">
        <div className="wrap foot__row">
          <p>
            © {today.getFullYear()} {site.name}
          </p>
          <p className="foot__links">
            <a href={blogPath}>Blog</a>
            <a href={`${blogPath}rss.xml`}>RSS</a>
            <a href="/llms.txt">llms.txt</a>
            <a href="/index.md">Markdown</a>
            <a href="#top">
              Back to top
              <span aria-hidden="true"> ↑</span>
            </a>
          </p>
        </div>
      </footer>
    </>
  );
}
