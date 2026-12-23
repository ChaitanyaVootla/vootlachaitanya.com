// Runs the head on the page. There is one canvas; it moves between the places on the page that have room for him
// ("slots"), is lit by whatever is being read, and speaks the recorded lines. The engine itself is loaded only when a
// slot comes near, and never on browsers that cannot draw it: those keep the still picture.

import type { Framing, HeadEngine, Mode } from "./engine";
import type { RigName } from "./lights";
import type { Track } from "./speech";

export type SlotOptions = { framing: Partial<Framing>; rig?: RigName; smile?: number };
type Slot = SlotOptions & { element: HTMLElement; seen: number };

export type StageState = {
  /** off: this browser keeps the still picture. */
  status: "idle" | "loading" | "ready" | "off";
  /** The line being spoken, and how far through its words it is. */
  line: string | null;
  words: string[];
  word: number;
  /** The project in view. */
  light: RigName | null;
  /** The project last reached going down the page: between two projects, still the upper one. */
  piece: RigName | null;
  /** The project on the hero's screens, and all that have been on them: their pictures stay loaded. */
  show: RigName | null;
  shown: RigName[];
  mode: Mode;
  /** After the introduction he goes on to explain each project as it comes up. */
  tour: boolean;
};

const HEAD = "/head";
const first: StageState = { status: "idle", line: null, words: [], word: -1, light: null, piece: null, show: null, shown: [], mode: "final", tour: false };

class Stage {
  private state = first;
  private readonly listeners = new Set<() => void>();
  private readonly slots = new Set<Slot>();
  private readonly lit = new Set<HTMLElement>();
  private readonly told = new Set<string>();
  private readonly tracks = new Map<string, Promise<Track>>();
  private active: Slot | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private engine: HeadEngine | null = null;
  private rigs: typeof import("./lights").rigs | null = null;
  private tiers: (typeof import("./engine").tiers)[keyof typeof import("./engine").tiers][] = [];
  private tier = 0;
  private slow = 0;
  private hover: RigName | null = null;
  private audio: HTMLAudioElement | null = null;
  private pointer: [number, number] | null = null;
  private pointed = 0;
  private queued = false;
  private wired = false;
  private wait = 0;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly get = () => this.state;
  readonly getServer = () => first;

  private set(change: Partial<StageState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
    // On a phone his place beside the projects is only there while he talks.
    if ("line" in change) this.look();
  }

  /** Offer him a place on the page. */
  slot(element: HTMLElement, options: SlotOptions) {
    const slot: Slot = { ...options, element, seen: 0 };
    this.slots.add(slot);
    this.wire();
    this.look();
    return () => {
      this.slots.delete(slot);
      if (this.active === slot) this.active = null;
      if (this.canvas && element.contains(this.canvas)) this.canvas.remove();
      this.look();
    };
  }

  /** Mark a part of the page that has its own light. */
  light(element: HTMLElement) {
    this.lit.add(element);
    this.look();
    return () => void this.lit.delete(element);
  }

  private wire() {
    if (this.wired) return;
    this.wired = true;
    const look = () => this.look();
    addEventListener("scroll", look, { passive: true });
    addEventListener("resize", look);
    document.addEventListener("visibilitychange", look);
    new MutationObserver(look).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch") return;
      this.pointer = [event.clientX, event.clientY];
      this.pointed = performance.now();
    }, { passive: true });
  }

  private look() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.arrange();
    });
  }

  /** Decide where he is, whether he needs drawing at all, and what lights him. */
  private arrange() {
    const height = innerHeight;
    let best: Slot | null = null, most = 0, near = false;
    for (const slot of this.slots) {
      const box = slot.element.getBoundingClientRect();
      slot.seen = box.width ? Math.max(0, Math.min(box.bottom, height) - Math.max(box.top, 0)) * Math.min(1, box.width / 200) : 0;
      if (box.width && box.top < height * 2 && box.bottom > -height) near = true;
      // Stay put unless another place shows clearly more of him.
      const score = slot.seen * (slot === this.active ? 1.25 : 1);
      if (score > most) [best, most] = [slot, score];
    }
    if (near && this.state.status === "idle") void this.load();

    let light: RigName | null = null, piece: RigName | null = null;
    for (const element of this.lit) {
      const box = element.getBoundingClientRect();
      if (box.top < height * 0.55) piece = element.dataset.light as RigName;
      if (box.top < height * 0.55 && box.bottom > height * 0.45) light = element.dataset.light as RigName;
    }
    if (piece !== this.state.piece) this.set({ piece });
    if (light !== this.state.light) {
      this.set({ light });
      this.guide(light);
    }

    const { engine, canvas } = this;
    if (!engine || !canvas) return;
    if (best && best !== this.active) {
      this.active = best;
      best.element.append(canvas);
      if (this.state.mode !== "final" && !best.element.closest("#made")) this.setMode("final");
      Object.assign(engine.framing, { x: 0, y: 0, turn: 0, fade: 0.12 }, best.framing);
      engine.life.smile = best.smile ?? 0.1;
      engine.swing(0);
    }
    if (best) engine.resize(best.element.clientWidth, best.element.clientHeight);
    this.relight();
    if (most > 0 && !document.hidden) engine.start();
    else engine.stop();
  }

  private relight() {
    if (!this.engine || !this.rigs) return;
    const theme: RigName = document.documentElement.dataset.theme === "dark" ? "night" : "day", at = this.active?.element;
    const here = at?.closest(".studio") ? (this.state.light ?? "night") : theme;
    this.engine.setRig(this.rigs[this.hover ?? this.active?.rig ?? here]);
  }

  /** Put a project on the hero's screens. */
  show(project: RigName | null) {
    if (project === this.state.show) return;
    const { shown } = this.state;
    this.set({ show: project, shown: project && !shown.includes(project) ? [...shown, project] : shown });
  }

  /** Try a project's light on him, for as long as its name is pointed at. */
  preview(rig: RigName | null) {
    this.hover = rig;
    this.relight();
  }

  private async load() {
    this.set({ status: "loading" });
    try {
      const probe = document.createElement("canvas").getContext("webgl2");
      if (!probe?.getExtension("EXT_color_buffer_float") || !probe.getExtension("OES_texture_float_linear")) throw new Error("no WebGL2");
      probe.getExtension("WEBGL_lose_context")?.loseContext();
      const [{ HeadEngine, tiers }, { rigs }] = await Promise.all([import("./engine"), import("./lights")]);
      this.rigs = rigs;
      this.tiers = [tiers.high, tiers.medium, tiers.low];
      const small = matchMedia("(max-width: 48rem)").matches, touch = matchMedia("(pointer: coarse)").matches;
      this.tier = touch && small ? 2 : touch || (navigator.hardwareConcurrency ?? 8) < 8 ? 1 : 0;
      const canvas = document.createElement("canvas");
      canvas.className = "head__canvas";
      canvas.setAttribute("aria-hidden", "true");
      canvas.addEventListener("webglcontextlost", () => {
        this.engine?.stop();
        canvas.remove();
        this.engine = null;
        this.set({ status: "off" });
      });
      const engine = await HeadEngine.create(canvas, { base: HEAD, quality: this.tiers[this.tier], rig: document.documentElement.dataset.theme === "dark" ? "night" : "day" });
      // The jacket is a second, smaller download. The picture stays until he is dressed, or for a few seconds at most.
      await Promise.race([engine.dress(HEAD).catch(() => undefined), new Promise((done) => setTimeout(done, 6000))]);
      this.canvas = canvas;
      this.engine = engine;
      const still = matchMedia("(prefers-reduced-motion: reduce)");
      engine.life.calm = still.matches;
      still.addEventListener("change", () => (engine.life.calm = still.matches));
      engine.onFrame = (gap) => this.frame(gap);
      this.arrange();
      this.set({ status: "ready" });
      if (this.audio) this.follow(this.audio);
    } catch {
      this.set({ status: "off" });
    }
  }

  private frame(gap: number) {
    const { engine, active } = this;
    if (!engine || !active) return;
    const now = performance.now(), rest = now - this.pointed;
    if (this.pointer && rest < 5000) {
      const box = active.element.getBoundingClientRect();
      const x = (this.pointer[0] - (box.left + box.width / 2)) / (innerWidth * 0.5);
      const y = (box.top + box.height * 0.4 - this.pointer[1]) / (innerHeight * 0.6);
      engine.life.target = [Math.max(-1.2, Math.min(1.2, x)), Math.max(-1, Math.min(1, y))];
    } else {
      engine.life.target = [0, 0];
    }
    engine.rate = this.audio || rest < 2500 ? 60 : 30;

    // Step the quality down if this machine cannot keep up.
    this.slow = gap > (1000 / engine.rate) * 1.7 ? this.slow + 1 : 0;
    if (this.slow > 45 && this.tier < this.tiers.length - 1) {
      this.slow = 0;
      engine.setQuality(this.tiers[++this.tier]);
    }
  }

  setMode(mode: Mode) {
    this.engine?.setMode(mode);
    this.set({ mode });
  }

  /** Swing the main light around him. */
  swing(angle: number) {
    this.engine?.swing(angle);
  }

  private track(line: string) {
    let track = this.tracks.get(line);
    if (!track) {
      track = fetch(`${HEAD}/voice/${line}.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
      this.tracks.set(line, track);
      // A failed download is tried again next time, or he would stay silent-faced for that line until the page is reloaded.
      track.catch(() => this.tracks.delete(line));
    }
    return track;
  }

  private follow(audio: HTMLAudioElement) {
    const line = audio.dataset.line!;
    void this.track(line).then((track) => {
      if (this.audio === audio && audio.dataset.line === line) void this.engine?.speak(track, audio);
    }, () => undefined);
  }

  /** Say a line. Has to be called from a click the first time, or browsers keep it silent. */
  speak(line: string, tour = this.state.tour) {
    this.silence();
    // The same element is used for every line: once a click has started it, later lines may play without one.
    const audio = this.player();
    audio.src = `${HEAD}/voice/${line}.m4a`;
    audio.dataset.line = line;
    this.audio = audio;
    this.told.add(line);
    this.set({ line, words: [], word: -1, tour });
    audio.play().catch(() => this.audio === audio && audio.dataset.line === line && this.stop());
    this.follow(audio);
    void this.track(line).then((track) => {
      if (this.audio !== audio || audio.dataset.line !== line) return;
      this.set({ words: track.words.map((w) => w[2]) });
      const step = () => {
        if (this.audio !== audio || audio.dataset.line !== line) return;
        let word = -1;
        while (word + 1 < track.words.length && track.words[word + 1][0] <= audio.currentTime + 0.05) word++;
        if (word !== this.state.word) this.set({ word });
        requestAnimationFrame(step);
      };
      step();
    }, () => undefined);
  }

  private element: HTMLAudioElement | null = null;
  private player() {
    if (!this.element) {
      this.element = new Audio();
      this.element.addEventListener("ended", () => {
        this.audio = null;
        this.set({ line: null, words: [], word: -1 });
        this.guide(this.state.light);
      });
    }
    return this.element;
  }

  private silence() {
    clearTimeout(this.wait);
    this.audio?.pause();
    this.audio = null;
    this.engine?.hush();
  }

  /** Stop talking, and end the tour. */
  stop() {
    this.silence();
    this.set({ line: null, words: [], word: -1, tour: false });
  }

  /** On the tour, a project that stays in view for a moment gets explained, once. He finishes the introduction first, but drops a project the reader has left. */
  private guide(light: RigName | null) {
    clearTimeout(this.wait);
    if (!this.state.tour || !light || this.told.has(light)) return;
    this.wait = window.setTimeout(() => {
      if (!this.state.tour || this.state.light !== light) return;
      if (this.audio && this.state.line === "intro") this.guide(light);
      else this.speak(light);
    }, 900);
  }
}

export const stage = new Stage();
