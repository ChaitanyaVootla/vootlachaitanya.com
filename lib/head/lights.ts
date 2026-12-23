// Light setups. The hero has one soft light per theme. Beside the projects the light changes a little with each one.
// These numbers are a look, not a measurement. Directions point from the head to the light:
// +x is his left (the viewer's right), +y up, +z towards the viewer.

export type Light = { at: [number, number, number]; color: string; power: number; size: number };
type Four<T> = [key: T, rim: T, fill: T, kick: T];
/** What a moving light does at a moment: brightness of each light, and where or what colour one of them is. */
export type Cue = { gain?: Four<number>; at?: { index: number; dir: [number, number, number] }; color?: { index: number; value: string } };

export type Rig = {
  /** Key and rim cast shadows; the other two only fill. */
  lights: Four<Light>;
  sky: [color: string, power: number];
  ground: [color: string, power: number];
  exposure: number;
  /** For light that is never still: fire, a lamp, traffic, a film. Seconds in, changes out. */
  play?: (t: number) => Cue;
};

const rig = (r: Rig) => r;

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** Most of the way to a warm white of the same brightness. */
const paler = (hex: string, keep: number) => {
  const [r, g, b] = channels(hex), grey = r * 0.3 + g * 0.59 + b * 0.11, warm = [grey * 1.04, grey, grey * 0.94];
  return `#${[r, g, b].map((c, i) => Math.round(Math.min(255, warm[i] + (c - warm[i]) * keep)).toString(16).padStart(2, "0")).join("")}`;
};
/** A project's light, turned down: a hint of its colour, and a slower, smaller flicker. */
const hint = (r: Rig, keep = 0.12): Rig => ({
  lights: r.lights.map((light) => ({ ...light, color: paler(light.color, keep), power: Math.min(light.power, 2.7), size: Math.max(light.size, 0.9) })) as Four<Light>,
  sky: [paler(r.sky[0], keep), r.sky[1] + 0.06],
  ground: [paler(r.ground[0], keep), r.ground[1]],
  exposure: r.exposure,
  play: r.play && ((t) => {
    const cue = r.play!(t);
    return { ...cue, gain: cue.gain?.map((g) => 1 + (g - 1) * 0.35) as Four<number> | undefined, color: cue.color && { ...cue.color, value: paler(cue.color.value, keep) } };
  }),
});
// Uneven, never quite repeating: sines that do not line up.
const waver = (t: number, k: number) => (Math.sin(t * 7.3 + k) + Math.sin(t * 12.9 + k * 2.3) * 0.7 + Math.sin(t * 23.1 + k * 4.1) * 0.35) / 2.05;

const reel = ["#7fb4ff", "#ffcf9a", "#5f7dff", "#f4f1ea", "#ff7a59", "#58d3c6", "#c9a2ff"];

export const rigs = {
  // Dark theme: one big soft source high on his left, and a thin pale edge from behind.
  night: rig({
    lights: [
      { at: [0.62, 0.6, 0.86], color: "#fff0e2", power: 2.2, size: 1.8 },
      { at: [-0.8, 0.42, -0.7], color: "#ffe3d0", power: 1.5, size: 1.3 },
      { at: [-0.8, 0.1, 0.78], color: "#d6e0f2", power: 0.5, size: 2 },
      { at: [0.75, 0.5, -0.7], color: "#e6edf8", power: 1.2, size: 1.1 },
    ],
    sky: ["#9aa6ba", 0.28],
    ground: ["#6a5a4e", 0.13],
    exposure: 1.02,
  }),
  // Light theme: an overcast window, close to how the indoor photographs were lit.
  day: rig({
    lights: [
      { at: [0.55, 0.55, 0.9], color: "#fff6ec", power: 1.75, size: 1.9 },
      { at: [-0.8, 0.5, -0.45], color: "#fff8f0", power: 1.7, size: 1.2 },
      { at: [-0.75, 0.15, 0.8], color: "#e4ecff", power: 0.6, size: 2 },
      { at: [0.8, 0.3, -0.6], color: "#ffffff", power: 1.2, size: 1 },
    ],
    sky: ["#e6ecf4", 0.5],
    ground: ["#d8ccbc", 0.24],
    exposure: 0.98,
  }),
  // The photograph beside the model: high sun on his left, blue sky, pale ground.
  sikkim: rig({
    lights: [
      { at: [0.62, 0.78, 0.5], color: "#fff1dc", power: 4.6, size: 0.3 },
      { at: [0.85, 0.5, -0.5], color: "#fff4e2", power: 1.6, size: 0.5 },
      { at: [-0.8, 0.2, 0.7], color: "#bcd2f2", power: 0.4, size: 2 },
      { at: [-0.7, 0.4, -0.7], color: "#cfe0ff", power: 0.7, size: 1 },
    ],
    sky: ["#a9c6ee", 0.3],
    ground: ["#cdb48e", 0.3],
    exposure: 0.86,
  }),
  // Cue: a monitor, late.
  cue: hint({
    lights: [
      { at: [0.8, -0.05, 0.85], color: "#dbe7ff", power: 2.5, size: 1.5 },
      { at: [-0.85, 0.5, -0.6], color: "#9db4e8", power: 2.4, size: 0.9 },
      { at: [-0.7, 0.3, 0.7], color: "#5d74a8", power: 0.35, size: 2 },
      { at: [0.5, 0.8, -0.7], color: "#ffffff", power: 1.0, size: 0.8 },
    ],
    sky: ["#6f86b8", 0.16],
    ground: ["#26304a", 0.12],
    exposure: 1.05,
  }),
  // Warhaul: a low desert sun, and something burning on the other side.
  warhaul: hint({
    lights: [
      { at: [0.9, 0.36, 0.42], color: "#ffdcae", power: 4.4, size: 0.3 },
      { at: [-0.75, -0.05, -0.8], color: "#ff8238", power: 3.0, size: 1.1 },
      { at: [-0.35, 0.1, 0.95], color: "#c9c4cf", power: 0.5, size: 2 },
      { at: [0.5, 0.6, -0.8], color: "#ffe6c2", power: 1.8, size: 0.7 },
    ],
    sky: ["#a9a3b0", 0.13],
    ground: ["#b98a62", 0.17],
    exposure: 1.02,
    play: (t) => ({ gain: [1, 1 + 0.38 * waver(t, 0), 1 + 0.5 * waver(t, 2), 1] }),
  }),
  // Sadak: dusk under a street lamp, with headlights going past.
  sadak: hint({
    lights: [
      { at: [0.4, 0.72, 0.75], color: "#ffc27c", power: 2.3, size: 0.8 },
      { at: [-0.75, 0.3, -0.85], color: "#ff9f8a", power: 1.9, size: 1.2 },
      { at: [0.9, -0.12, 0.6], color: "#fff4dc", power: 3.4, size: 0.6 },
      { at: [0.8, 0.3, -0.7], color: "#ffb0a0", power: 1.2, size: 1 },
    ],
    sky: ["#b98fa8", 0.26],
    ground: ["#5b4638", 0.16],
    exposure: 1.05,
    play: (t) => {
      const across = ((t % 4.6) / 4.6) * 2.4 - 1.2;
      return { gain: [1, 1, Math.max(0, 1 - across * across) ** 2, 1], at: { index: 2, dir: [-across * 1.5, -0.14, 0.75] } };
    },
  }),
  // TheMovieBrowser: a dark room, and the screen he is watching keeps cutting.
  moviebrowser: hint({
    lights: [
      { at: [0.45, -0.05, 0.95], color: "#7fb4ff", power: 2.9, size: 2 },
      { at: [-0.8, 0.45, -0.7], color: "#4d5dff", power: 1.6, size: 1 },
      { at: [-0.7, 0.1, 0.7], color: "#1f2c66", power: 0.5, size: 2 },
      { at: [0.8, 0.4, -0.7], color: "#7f8cff", power: 0.8, size: 1 },
    ],
    sky: ["#3a4470", 0.12],
    ground: ["#1c2140", 0.12],
    exposure: 1.08,
    play: (t) => {
      const shot = Math.floor(t / 1.9);
      const pick = (n: number) => reel[Math.abs(Math.floor(Math.sin(n * 91.7) * 1000)) % reel.length];
      const flash = 0.82 + 0.3 * Math.abs(Math.sin(shot * 47.3)) + 0.05 * waver(t, 1);
      return { gain: [flash, 1, 1, 1], color: { index: 0, value: pick(shot) } };
    },
  }),
  // Kosh: up on one side, down on the other.
  kosh: hint({
    lights: [
      { at: [0.9, 0.2, 0.62], color: "#4dffa0", power: 2.2, size: 1.1 },
      { at: [-0.95, 0.15, 0.12], color: "#ff3d4d", power: 2.6, size: 1.1 },
      { at: [0.05, 0.55, 1], color: "#e9f2ff", power: 0.55, size: 2 },
      { at: [0.6, 0.6, -0.7], color: "#b8ffe0", power: 1.2, size: 0.8 },
    ],
    sky: ["#5b7a78", 0.14],
    ground: ["#3a2a30", 0.1],
    exposure: 1.05,
  }),
  // Pramāṇa: an oil lamp, held low.
  pramana: hint({
    lights: [
      { at: [0.42, -0.62, 0.8], color: "#ffa14a", power: 3.3, size: 0.5 },
      { at: [-0.7, 0.55, -0.7], color: "#3f56d6", power: 1.9, size: 1.3 },
      { at: [-0.6, 0.2, 0.7], color: "#3b3f7a", power: 0.35, size: 2 },
      { at: [0.8, 0.2, -0.7], color: "#ff9a4a", power: 0.9, size: 1 },
    ],
    sky: ["#2c3570", 0.18],
    ground: ["#a8602a", 0.2],
    exposure: 1.06,
    play: (t) => ({ gain: [1 + 0.13 * waver(t * 0.8, 3), 1, 1, 1 + 0.13 * waver(t * 0.8, 3)] }),
  }),
  // sidedock: two lamps of equal weight, one for each side of the conversation.
  sidedock: hint({
    lights: [
      { at: [0.85, 0.35, 0.7], color: "#fff0cf", power: 2.4, size: 1.3 },
      { at: [-0.9, 0.35, 0.3], color: "#7fd6a4", power: 2.1, size: 1.3 },
      { at: [0, 0.3, 1], color: "#d8e6d6", power: 0.3, size: 2 },
      { at: [0.6, 0.6, -0.7], color: "#e9ffd8", power: 1.1, size: 0.9 },
    ],
    sky: ["#8fa694", 0.18],
    ground: ["#3b4438", 0.14],
    exposure: 1.03,
  }),
} satisfies Record<string, Rig>;

export type RigName = keyof typeof rigs;
