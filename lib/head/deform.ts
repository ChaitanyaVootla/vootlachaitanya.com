import type { Pack } from "./pack";

// Bends the head on the CPU: expression shapes, then the neck, then fresh normals. The result goes
// to the GPU as one small float texture that skin, teeth, beard, brows and lashes all read.

export const DEFORM_WIDTH = 256;
/** The head turns about this point (centimetres, in the model's space). */
export const NECK = [0, -7, -1] as const;

const smooth = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Deformer {
  readonly height: number;
  readonly data: Float32Array;
  readonly rows: number;
  readonly names: string[];
  private readonly base: Float32Array;
  private readonly bent: Float32Array;
  private readonly normal: Float32Array;
  private readonly neck: Float32Array;
  private readonly triangles: Uint16Array;
  private readonly index: Uint16Array;
  private readonly delta: Float32Array;
  private readonly total: number;
  private readonly ranges: Record<string, [number, number]>;

  constructor(pack: Pack) {
    const { count, morphs, morphTotal } = pack.header;
    this.base = pack.real("pos");
    this.bent = new Float32Array(this.base.length);
    this.normal = new Float32Array(this.base.length);
    this.triangles = pack.raw("skinTris") as Uint16Array;
    this.ranges = morphs;
    this.names = Object.keys(morphs);
    this.total = morphTotal;
    this.delta = pack.real("morphDelta");
    // Indices are stored as gaps, which compress better.
    const gaps = pack.raw("morphIndexDelta");
    this.index = new Uint16Array(gaps.length);
    for (const [start, length] of Object.values(morphs)) {
      for (let i = start, at = 0; i < start + length; i++) this.index[i] = at += gaps[i];
    }
    this.neck = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      this.neck[i] = smooth(this.base[i * 3 + 1] + this.base[i * 3 + 2] * 0.42, -13.5, -5);
    }
    this.rows = Math.ceil(count / DEFORM_WIDTH);
    this.height = this.rows * 2;
    this.data = new Float32Array(DEFORM_WIDTH * this.height * 4);
  }

  /** weights: shape name to 0..1. rotation: the head's 3x3 matrix, row by row. shift: small body sway. */
  update(weights: Record<string, number>, quaternion: [number, number, number, number], shift: [number, number, number]) {
    const { base, bent, normal, index, delta, total, neck, triangles, data } = this;
    bent.set(base);
    for (const name in weights) {
      const w = weights[name];
      const range = this.ranges[name];
      if (!range || Math.abs(w) < 0.002) continue;
      for (let i = range[0], end = range[0] + range[1]; i < end; i++) {
        const v = index[i] * 3;
        bent[v] += delta[i] * w;
        bent[v + 1] += delta[i + total] * w;
        bent[v + 2] += delta[i + 2 * total] * w;
      }
    }
    const [qx, qy, qz, qw] = quaternion;
    for (let i = 0, v = 0; i < neck.length; i++, v += 3) {
      // Turn by a share of the head's rotation (nlerp from identity is plenty for small angles).
      const t = neck[i];
      let x = qx * t, y = qy * t, z = qz * t, w = 1 + (qw - 1) * t;
      const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
      x *= l; y *= l; z *= l; w *= l;
      const px = bent[v] - NECK[0], py = bent[v + 1] - NECK[1], pz = bent[v + 2] - NECK[2];
      const tx = 2 * (y * pz - z * py), ty = 2 * (z * px - x * pz), tz = 2 * (x * py - y * px);
      bent[v] = px + w * tx + (y * tz - z * ty) + NECK[0] + shift[0];
      bent[v + 1] = py + w * ty + (z * tx - x * tz) + NECK[1] + shift[1];
      bent[v + 2] = pz + w * tz + (x * ty - y * tx) + NECK[2] + shift[2];
    }
    normal.fill(0);
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i] * 3, b = triangles[i + 1] * 3, c = triangles[i + 2] * 3;
      const ux = bent[b] - bent[a], uy = bent[b + 1] - bent[a + 1], uz = bent[b + 2] - bent[a + 2];
      const vx = bent[c] - bent[a], vy = bent[c + 1] - bent[a + 1], vz = bent[c + 2] - bent[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      normal[a] += nx; normal[a + 1] += ny; normal[a + 2] += nz;
      normal[b] += nx; normal[b + 1] += ny; normal[b + 2] += nz;
      normal[c] += nx; normal[c + 1] += ny; normal[c + 2] += nz;
    }
    const second = DEFORM_WIDTH * this.rows * 4;
    for (let i = 0, v = 0, o = 0; i < neck.length; i++, v += 3, o += 4) {
      data[o] = bent[v]; data[o + 1] = bent[v + 1]; data[o + 2] = bent[v + 2]; data[o + 3] = neck[i];
      const x = normal[v], y = normal[v + 1], z = normal[v + 2];
      const l = 1 / (Math.sqrt(x * x + y * y + z * z) + 1e-9);
      data[second + o] = x * l; data[second + o + 1] = y * l; data[second + o + 2] = z * l;
    }
  }

  /** Where a vertex is now. */
  at(vertex: number): [number, number, number] {
    return [this.bent[vertex * 3], this.bent[vertex * 3 + 1], this.bent[vertex * 3 + 2]];
  }
}
