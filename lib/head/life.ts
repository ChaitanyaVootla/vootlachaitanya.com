import type { Mouth } from "./speech";

// Everything that makes a still head look alive: blinks, quick eye jumps, a slow sway, breathing,
// and small nods and brow raises on the loud words.

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
// Smooth noise from a few sines that never line up.
const drift = (t: number, k: number) => (Math.sin(t * 0.53 + k * 5.1) + Math.sin(t * 0.91 + k * 2.7) * 0.6 + Math.sin(t * 1.73 + k * 9.2) * 0.25) / 1.85;

export type Pose = {
  weights: Record<string, number>;
  quaternion: [number, number, number, number];
  shift: [number, number, number];
  gaze: { L: [yaw: number, pitch: number]; R: [yaw: number, pitch: number] };
  jaw: number;
  breath: number;
  pupil: number;
};

export class Life {
  /** Where to look, in the head's units: 0,0 is the viewer, 1 is about the edge of the frame. */
  target: [number, number] = [0, 0];
  mouth: Mouth | null = null;
  time = 0;
  speechTime = 0;
  smile = 0;
  /** Off for people who ask for less motion: the face still talks, but does not wander. */
  calm = false;
  private clock = 0;
  private yaw = 0;
  private pitch = 0;
  private roll = 0;
  private eyeYaw = 0;
  private eyePitch = 0;
  private jump: [number, number] = [0, 0];
  private nextJump = 0.6;
  private nextBlink = 1.8;
  private blinkAt = -1;
  private brow = 0;
  private energy = 0;
  private smiling = 0;
  private talking = 0;
  private readonly rest: Record<string, number>;

  constructor(rest: Record<string, number>) {
    this.rest = rest;
  }

  blink() {
    if (this.blinkAt < 0) this.blinkAt = this.clock;
  }

  step(dt: number): Pose {
    this.clock += dt;
    const t = this.clock;
    const wander = this.calm ? 0.15 : 1;
    if (t > this.nextJump) {
      this.jump = [(Math.random() - 0.5) * 3.4 * wander, (Math.random() - 0.5) * 2 * wander];
      this.nextJump = t + 0.35 + Math.random() * 1.9;
      if (Math.random() < 0.12) this.blink();
    }
    if (t > this.nextBlink) {
      this.blink();
      this.nextBlink = t + (Math.random() < 0.16 ? 0.34 : 2.2 + Math.random() * 3.6);
    }
    let lid = 0;
    if (this.blinkAt >= 0) {
      const b = t - this.blinkAt;
      // Down in about 80 ms, up in about 170 ms.
      lid = b < 0.08 ? Math.sin((b / 0.08) * (Math.PI / 2)) : b < 0.1 ? 1 : Math.pow(clamp(1 - (b - 0.1) / 0.17, 0, 1), 1.6);
      if (b > 0.28) this.blinkAt = -1;
    }

    const loud = this.mouth ? this.mouth.loudness(this.speechTime) : 0;
    this.talking = mix(this.talking, this.mouth ? 1 : 0, ease(5, dt));
    this.energy = mix(this.energy, loud, ease(loud > this.energy ? 14 : 4, dt));
    this.brow = mix(this.brow, clamp((this.energy - 0.55) * 1.5, 0, 0.5) + 0.07 * drift(t * 1.4, 3), ease(7, dt));
    this.smiling = mix(this.smiling, this.smile, ease(3, dt));

    // The eyes get there first and the head follows part of the way.
    const [tx, ty] = this.target;
    const wantYaw = clamp(tx * 24, -32, 32), wantPitch = clamp(-ty * 15, -18, 18);
    this.yaw = mix(this.yaw, wantYaw * 0.58 + drift(t, 0) * 2.3 * wander + this.talking * drift(t * 2.3, 6) * 2.2, ease(3.2, dt));
    this.pitch = mix(this.pitch, wantPitch * 0.5 + drift(t, 1) * 1.3 * wander + this.energy * 2.6 * this.talking - 0.6, ease(this.talking > 0.5 ? 6 : 3.2, dt));
    this.roll = mix(this.roll, drift(t * 0.8, 2) * 1.5 * wander - wantYaw * 0.07 + this.talking * drift(t * 1.6, 8) * 1.4, ease(2.6, dt));
    this.eyeYaw = mix(this.eyeYaw, clamp(wantYaw - this.yaw + this.jump[0], -24, 24), ease(34, dt));
    this.eyePitch = mix(this.eyePitch, clamp(wantPitch - this.pitch + this.jump[1], -14, 14), ease(34, dt));

    const w: Record<string, number> = {};
    const add = (name: string, v: number) => (w[name] = (w[name] ?? 0) + v);
    const each = (name: string, v: number) => (add(`${name}_L`, v), add(`${name}_R`, v));
    for (const name in this.rest) add(name, this.rest[name] * (name.startsWith("mouth") ? 1 - this.talking * 0.55 : name.startsWith("brow") ? 0.62 : 0.8));
    let jaw = 0;
    if (this.mouth) {
      const shape = this.mouth.at(this.speechTime);
      for (const name in shape) add(name, shape[name]);
      jaw = shape.jawOpen ?? 0;
    }
    each("mouthSmile", this.smiling * 0.42);
    each("cheekSquint", this.smiling * 0.34 + this.energy * 0.06);
    each("eyeSquint", this.smiling * 0.22);
    each("browInnerUp", Math.max(0, this.brow) * 0.8);
    each("browOuterUp", Math.max(0, this.brow) * 0.62);
    // Lids ride with the eyes.
    const down = clamp(this.eyePitch / 20, -1, 1);
    each(down > 0 ? "eyeLookDown" : "eyeLookUp", Math.abs(down) * 0.85);
    const side = clamp(this.eyeYaw / 28, -1, 1);
    add(side > 0 ? "eyeLookOut_L" : "eyeLookIn_L", Math.abs(side) * 0.8);
    add(side > 0 ? "eyeLookIn_R" : "eyeLookOut_R", Math.abs(side) * 0.8);
    each("eyeBlink", lid * (1 - Math.max(0, down) * 0.35));
    if (lid < 0.05) each("eyeWide", 0.05 + Math.max(0, this.brow) * 0.3);

    const breath = Math.sin(t * 1.35) * 0.5 + 0.5;
    const r = Math.PI / 360;
    const [cx, sx] = [Math.cos(this.pitch * r), Math.sin(this.pitch * r)];
    const [cy, sy] = [Math.cos(this.yaw * r), Math.sin(this.yaw * r)];
    const [cz, sz] = [Math.cos(this.roll * r), Math.sin(this.roll * r)];
    // Yaw, then pitch, then roll.
    const quaternion: Pose["quaternion"] = [
      cy * sx * cz + sy * cx * sz,
      sy * cx * cz - cy * sx * sz,
      cy * cx * sz - sy * sx * cz,
      cy * cx * cz + sy * sx * sz,
    ];
    return {
      weights: w,
      quaternion,
      shift: [drift(t * 0.6, 4) * 0.16 * wander, breath * 0.07, 0],
      // Both eyes meet at the viewer, about 90 cm away. An eye looks along a line some 4 degrees inside the way its iris points.
      gaze: { L: [this.eyeYaw + 1.9, this.eyePitch], R: [this.eyeYaw - 1.9, this.eyePitch] },
      jaw,
      breath,
      pupil: 0.36 + 0.03 * drift(t * 0.7, 7) - this.energy * 0.02,
    };
  }
}
