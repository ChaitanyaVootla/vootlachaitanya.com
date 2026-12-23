// Turns timed phonemes into mouth shapes. Neighbouring sounds pull on each other (Cohen and Massaro's
// dominance model), so the lips are already rounding for the "oo" while the tongue is still on the "t".

export type Track = {
  text: string;
  duration: number;
  words: [start: number, end: number, word: string][];
  phones: [start: number, end: number, ipa: string][];
  env: number[];
};

type Shape = Record<string, number>;
type Sound = { shape: Shape; pull: number };

const both = (name: string, v: number): Shape => ({ [`${name}_L`]: v, [`${name}_R`]: v });
const s = (pull: number, ...parts: Shape[]): Sound => ({ pull, shape: Object.assign({}, ...parts) });

const rest = s(0.35, { jawOpen: 0.015 });
const wide = (v: number) => ({ ...both("mouthStretch", v * 0.45), ...both("mouthSmile", v * 0.38) });
const teeth = (v: number) => ({ ...both("mouthLowerDown", v * 0.6), ...both("mouthUpperUp", v * 0.32) });

const sounds: Record<string, Sound> = {
  closed: s(3.4, { mouthClose: 0.05, mouthRollLower: 0.3, mouthRollUpper: 0.24, jawOpen: 0.03 }, both("mouthPress", 0.34)),
  lipTeeth: s(2.7, { mouthRollLower: 0.5, jawOpen: 0.05 }, both("mouthUpperUp", 0.26)),
  th: s(1.6, { jawOpen: 0.13, tongueOut: 0.85 }, teeth(0.4)),
  tongueTip: s(1.15, { jawOpen: 0.1, tongueUp: 0.75 }, teeth(0.42)),
  l: s(1.1, { jawOpen: 0.16, tongueUp: 1 }, teeth(0.38)),
  s: s(1.6, { jawOpen: 0.035 }, wide(0.4), teeth(0.6)),
  sh: s(1.8, { jawOpen: 0.07, mouthFunnel: 0.52, mouthPucker: 0.18 }, teeth(0.3)),
  back: s(0.7, { jawOpen: 0.13 }, teeth(0.25)),
  h: s(0.35, { jawOpen: 0.15 }),
  r: s(1.2, { jawOpen: 0.09, mouthFunnel: 0.3, mouthPucker: 0.3 }),
  w: s(2.1, { jawOpen: 0.05, mouthPucker: 0.78, mouthFunnel: 0.2 }),
  y: s(1.0, { jawOpen: 0.07 }, wide(0.55), teeth(0.3)),
  aa: s(1.3, { jawOpen: 0.42 }, teeth(0.3)),
  ae: s(1.25, { jawOpen: 0.34 }, wide(0.42), teeth(0.42)),
  uh: s(0.9, { jawOpen: 0.24 }, teeth(0.26)),
  schwa: s(0.55, { jawOpen: 0.15 }, teeth(0.2)),
  eh: s(1.1, { jawOpen: 0.25 }, wide(0.4), teeth(0.36)),
  ih: s(0.95, { jawOpen: 0.14 }, wide(0.42), teeth(0.36)),
  ee: s(1.25, { jawOpen: 0.07 }, wide(0.78), teeth(0.42)),
  aw: s(1.3, { jawOpen: 0.33, mouthFunnel: 0.4 }),
  oh: s(1.45, { jawOpen: 0.22, mouthFunnel: 0.42, mouthPucker: 0.32 }),
  oo: s(1.7, { jawOpen: 0.08, mouthPucker: 0.72, mouthFunnel: 0.22 }),
};

const table: [string, keyof typeof sounds][] = [
  ["pbm", "closed"], ["fvʋ", "lipTeeth"], ["θð", "th"], ["tdnɾʔʈɖɳ", "tongueTip"], ["lɫɭ", "l"], ["sz", "s"], ["ʃʒʧʤ", "sh"],
  ["kɡgŋx", "back"], ["hɦ", "h"], ["ɹrɻɝɚ", "r"], ["w", "w"], ["j", "y"], ["ɑaɐAI", "aa"], ["æ", "ae"], ["ʌ", "uh"], ["əᵊɜ", "schwa"],
  ["ɛe", "eh"], ["ɪᵻ", "ih"], ["i", "ee"], ["ɔɒWY", "aw"], ["oOQ", "oh"], ["uʊ", "oo"],
];
const lookup = new Map<string, Sound[]>();
for (const [letters, name] of table) for (const letter of letters) lookup.set(letter, [sounds[name]]);
// Kokoro writes the English diphthongs as single capitals: the mouth travels from one vowel to the other.
lookup.set("A", [sounds.eh, sounds.ee]);
lookup.set("I", [sounds.aa, sounds.ih]);
lookup.set("W", [sounds.aa, sounds.oo]);
lookup.set("Y", [sounds.aw, sounds.ih]);
lookup.set("O", [sounds.oh, sounds.oo]);
lookup.set("Q", [sounds.schwa, sounds.oo]);

type Segment = { mid: number; half: number; sound: Sound };

export class Mouth {
  private readonly segments: Segment[] = [];
  private readonly env: number[];
  readonly duration: number;

  constructor(track: Track) {
    this.duration = track.duration;
    this.env = track.env;
    let last = 0;
    for (const [start, end, ipa] of track.phones) {
      // "aɪ" and "tʃ" are two shapes, one after the other.
      const found = [...ipa].flatMap((letter) => lookup.get(letter) ?? []);
      if (!found.length) continue;
      if (start - last > 0.12) this.push(last, start, rest);
      const step = (end - start) / found.length;
      found.forEach((sound, i) => this.push(start + i * step, start + (i + 1) * step, sound));
      last = end;
    }
    this.push(last, track.duration + 1, rest);
  }

  private push(start: number, end: number, sound: Sound) {
    this.segments.push({ mid: (start + end) / 2, half: (end - start) / 2, sound });
  }

  loudness(time: number) {
    return this.env[Math.max(0, Math.min(this.env.length - 1, Math.round(time * 50)))] ?? 0;
  }

  /** Mouth shape at a moment. The face moves slightly before the sound does, as it does in people. */
  at(time: number): Shape {
    const t = time + 0.035;
    const sum: Shape = {};
    let total = 1e-4;
    for (const { mid, half, sound } of this.segments) {
      const away = Math.max(0, Math.abs(t - mid) - half * 0.6);
      if (away > 0.32) continue;
      const pull = sound.pull * Math.exp(-away * (sound === rest ? 26 : 21));
      total += pull;
      for (const name in sound.shape) sum[name] = (sum[name] ?? 0) + sound.shape[name] * pull;
    }
    const strength = 0.74 + 0.5 * Math.min(1, this.loudness(time));
    for (const name in sum) sum[name] = (sum[name] / total) * (name === "jawOpen" ? strength : 1);
    return sum;
  }
}
