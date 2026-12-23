// Reads public/head/head.bin: gzip around a JSON header and typed arrays. Written by scripts/face/10_pack.py.

type Kind = "int8" | "uint8" | "int16" | "uint16" | "uint32";
type Entry = { type: Kind; offset: number; length: number; scale?: number };

export type Header = {
  count: number;
  groups: Record<string, [start: number, count: number]>;
  eyes: Record<"L" | "R", { center: [number, number, number]; radius: number }>;
  morphs: Record<string, [start: number, count: number]>;
  morphTotal: number;
  rest: Record<string, number>;
  lids: Record<"L" | "R", [outer: number, inner: number, upper: number, lower: number]>;
  landmarks: number[];
  hair: { guides: number; points: number; strands: number };
  short: { count: number; beard: number };
  arrays: Record<string, Entry>;
};

const kinds = { int8: Int8Array, uint8: Uint8Array, int16: Int16Array, uint16: Uint16Array, uint32: Uint32Array };

export type Pack = {
  header: Header;
  /** The stored integers. */
  raw: (name: string) => Int8Array | Uint8Array | Int16Array | Uint16Array | Uint32Array;
  /** The same values in centimetres (or whatever unit was packed). */
  real: (name: string) => Float32Array;
};

export async function loadPack(url: string, signal?: AbortSignal): Promise<Pack> {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`${url}: ${response.status}`);
  let bytes = new Uint8Array(await response.arrayBuffer());
  // Some servers undo the gzip on the way, so look at the first bytes before unpacking.
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const size = new DataView(bytes.buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + size))) as Header;
  const start = 4 + size;
  const raw: Pack["raw"] = (name) => {
    const entry = header.arrays[name];
    return new kinds[entry.type](bytes.buffer, start + entry.offset, entry.length);
  };
  const real: Pack["real"] = (name) => {
    const scale = header.arrays[name].scale ?? 1;
    return Float32Array.from(raw(name), (n) => n * scale);
  };
  return { header, raw, real };
}
