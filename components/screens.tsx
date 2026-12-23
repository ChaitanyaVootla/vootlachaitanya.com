"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { RigName } from "@/lib/head/lights";
import { stage } from "@/lib/head/stage";

export type Screen = {
  id: RigName;
  name: string;
  line: string;
  /** Small picture for the row, large one for behind him, and a short silent loop if there is footage. */
  thumb: string;
  image: string;
  loop?: string;
  fresh?: boolean;
  /** The word in the introduction that puts this project on the screens. */
  said: string;
};

const useStage = () => useSyncExternalStore(stage.subscribe, stage.get, stage.getServer);
const plain = (word: string) => word.toLowerCase().replace(/[^a-z]/g, "");

/** The project on the screens, filling the space behind him and his name. */
export function Backdrop({ screens }: { screens: Screen[] }) {
  const { status, show, shown } = useStage();
  const settled = status === "ready" || status === "off";
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    const still = saver || matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const video of ref.current!.querySelectorAll("video")) {
      // The picture is there at once; the footage waits until he has loaded.
      if (video.dataset.id === show && !still && settled) void video.play().catch(() => undefined);
      else video.pause();
    }
  }, [show, settled]);

  return (
    <div ref={ref} className="backdrop" aria-hidden="true" data-on={show ? "" : undefined}>
      {screens
        .filter((screen) => shown.includes(screen.id))
        .map((screen) => (
          <div key={screen.id} className="backdrop__layer" data-on={screen.id === show ? "" : undefined} data-page={screen.loop ? undefined : ""}>
            {screen.loop ? <video data-id={screen.id} src={screen.loop} poster={screen.image} muted loop playsInline preload="none" /> : <img src={screen.image} alt="" />}
          </div>
        ))}
    </div>
  );
}

/** One screen per project. They take turns behind him, or follow what he says, or the pointer. */
export function Screens({ screens }: { screens: Screen[] }) {
  const { status, show, line, words, word } = useStage();
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [pointed, setPointed] = useState(false);
  const [paused, setPaused] = useState(false);
  const speaking = line === "intro";

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) setPaused(true);
    const watch = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.2 });
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);

  // Their own turn, while nobody is pointing or talking.
  useEffect(() => {
    if (!visible) return stage.show(null);
    if (speaking || pointed) return;
    const at = screens.findIndex((screen) => screen.id === show);
    if (at < 0) return stage.show(screens[0].id);
    if (paused || (status !== "ready" && status !== "off")) return;
    const timer = setTimeout(() => stage.show(screens[(at + 1) % screens.length].id), 9000);
    return () => clearTimeout(timer);
  }, [visible, pointed, paused, speaking, status, show, screens]);

  // While he introduces himself, each project comes up as he gets to it.
  useEffect(() => {
    if (!speaking || pointed) return;
    const spoken = words.slice(0, word + 1).map(plain);
    let last: Screen | null = null, reach = -1;
    for (const screen of screens) {
      const index = spoken.lastIndexOf(screen.said);
      if (index > reach) [last, reach] = [screen, index];
    }
    stage.show(last?.id ?? null);
  }, [speaking, pointed, words, word, screens]);

  // On a phone the row is wider than the window: keep the one that is on in view.
  useEffect(() => {
    const row = ref.current!.querySelector("ul")!, tile = row.querySelector<HTMLElement>("li[data-on]");
    if (tile && row.scrollWidth > row.clientWidth + 1) row.scrollTo({ left: tile.offsetLeft - row.firstElementChild!.getBoundingClientRect().left - row.scrollLeft, behavior: "smooth" });
  }, [show]);

  const point = (id: RigName | null) => {
    setPointed(id !== null);
    if (id) stage.show(id);
  };

  return (
    <div ref={ref} className="screens">
      <ul onPointerLeave={() => point(null)}>
        {screens.map((screen) => (
          <li key={screen.id} data-on={screen.id === show ? "" : undefined}>
            <a
              href={`#${screen.id}`}
              onPointerEnter={(event) => event.pointerType !== "touch" && point(screen.id)}
              onFocus={() => point(screen.id)}
              onBlur={() => point(null)}
              data-event="hero-project"
              data-event-project={screen.name}
            >
              <img src={screen.thumb} alt="" width={800} height={450} decoding="async" />
              {screen.fresh && <span className="screens__new">New</span>}
              <span className="screens__name">{screen.name}</span>
              <span className="screens__line">{screen.line}</span>
            </a>
          </li>
        ))}
      </ul>
      <button type="button" className="screens__pause" onClick={() => setPaused(!paused)} aria-label={paused ? "Let the projects take turns" : "Stop the projects taking turns"}>
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          {paused ? <path d="M4 2.4v11.2L13.4 8z" fill="currentColor" /> : <path d="M4 3h3v10H4zM9 3h3v10H9z" fill="currentColor" />}
        </svg>
      </button>
    </div>
  );
}
