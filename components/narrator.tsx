"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Mode } from "@/lib/head/engine";
import type { RigName } from "@/lib/head/lights";
import { stage, type SlotOptions } from "@/lib/head/stage";

const useStage = () => useSyncExternalStore(stage.subscribe, stage.get, stage.getServer);

/** A place on the page where he can be. Until he arrives, or if he cannot, the still picture is shown. */
export function HeadSlot({ className = "", options, still, alt }: { className?: string; options: SlotOptions; still?: { dark: string; light: string }; alt?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const settings = useRef(options);
  useEffect(() => stage.slot(ref.current!, settings.current), []);

  // Dragging across him moves the light. He is not a control: everything it shows is also in the light and view buttons.
  const drag = useRef<{ x: number; angle: number } | null>(null);
  const angle = useRef(0);
  return (
    <div
      ref={ref}
      className={`head ${className}`}
      onPointerDown={(event) => {
        if (event.pointerType === "touch") return;
        drag.current = { x: event.clientX, angle: angle.current };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!drag.current) return;
        angle.current = drag.current.angle + ((event.clientX - drag.current.x) / event.currentTarget.clientWidth) * 4;
        stage.swing(angle.current);
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      {still && (
        <>
          <img className="head__still head__still--dark" src={still.dark} alt={alt} width={2052} height={1080} fetchPriority="high" />
          <img className="head__still head__still--light" src={still.light} alt="" width={2052} height={1080} />
        </>
      )}
    </div>
  );
}

/** Words of the line being spoken, lit as they are said. */
export function Captions({ only, except, className = "" }: { only?: string; except?: string; className?: string }) {
  const { line, words, word } = useStage();
  if (!line || (only && line !== only) || line === except) return null;
  return (
    <p className={`captions ${className}`} aria-hidden="true">
      {words.map((text, i) => (
        <span key={i} data-said={i <= word ? "" : undefined}>
          {text}{" "}
        </span>
      ))}
    </p>
  );
}

export function SpeakButton({ line, label, stop = "Stop", tour = false, className = "" }: { line: string; label: string; stop?: string; tour?: boolean; className?: string }) {
  const speaking = useStage().line === line;
  return (
    <button
      type="button"
      className={`btn speak ${className}`}
      aria-pressed={speaking}
      onClick={() => (speaking ? stage.stop() : stage.speak(line, tour || undefined))}
      data-event="head-speak"
      data-event-line={line}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        {speaking ? <path d="M3.5 3.5h9v9h-9z" fill="currentColor" /> : <path d="M4 2.4v11.2L13.4 8z" fill="currentColor" />}
      </svg>
      {speaking ? stop : label}
    </button>
  );
}

const views: { mode: Mode; label: string }[] = [
  { mode: "final", label: "Finished" },
  { mode: "clay", label: "Clay" },
  { mode: "normals", label: "Surface" },
  { mode: "light", label: "Light in skin" },
];

/** Look at the steps behind the picture. Only there when there is a live picture to change. */
export function ViewSwitch() {
  const { status, mode } = useStage();
  return (
    <div className="views" role="group" aria-label="How the head is drawn" data-ready={status === "ready" ? "" : undefined}>
      {views.map((view) => (
        <button key={view.mode} type="button" aria-pressed={mode === view.mode} disabled={status !== "ready"} onClick={() => stage.setMode(view.mode)} data-event="head-view" data-event-mode={view.mode}>
          {view.label}
        </button>
      ))}
    </div>
  );
}

/** A project, with its own light. */
export function Lit({ light, id, className, children }: { light: RigName; id: string; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => stage.light(ref.current!), []);
  return (
    <article ref={ref} id={id} data-light={light} className={className}>
      {children}
    </article>
  );
}

/** The list of projects. Pointing at a name tries its light on him. */
export function ProjectIndex({ items }: { items: { id: RigName; name: string }[] }) {
  return (
    <ol className="index" onPointerLeave={() => stage.preview(null)}>
      {items.map((item) => (
        <li key={item.id}>
          <a href={`#${item.id}`} onPointerEnter={() => stage.preview(item.id)} onFocus={() => stage.preview(item.id)} onBlur={() => stage.preview(null)} onClick={() => stage.preview(null)}>
            <span className="index__name">{item.name}</span>
          </a>
        </li>
      ))}
    </ol>
  );
}

/** Under him while the projects go by: the button that makes him talk about the one in view, and what he is saying. */
export function SitterNote({ about }: { about: Partial<Record<string, { name: string; seconds: number }>> }) {
  const { status, line, tour, piece } = useStage();
  const next = piece && about[piece];
  return (
    <div className="sitter__note" data-speaking={line ? "" : undefined} data-alone={status === "off" ? "" : undefined}>
      <SpeakButton line={line ?? piece ?? "intro"} label={next ? "Hear it from me" : "Let me introduce myself"} stop={tour ? "End the tour" : "Stop"} tour={!line && !next} />
      {!line && next && (
        <p className="sitter__about">
          About {next.name}, {`${next.seconds}\u00a0seconds`}
        </p>
      )}
      <Captions />
      {tour && !line && (
        <button type="button" className="sitter__stop" onClick={() => stage.stop()}>
          End the tour
        </button>
      )}
    </div>
  );
}
