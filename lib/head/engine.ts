import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DEFORM_WIDTH, Deformer, NECK } from "./deform";
import { Life } from "./life";
import { rigs, type Cue, type Rig, type RigName } from "./lights";
import { loadPack, type Pack } from "./pack";
import * as glsl from "./shaders";
import { Mouth, type Track } from "./speech";

export type Quality = { strands: number; dpr: number; least?: number; samples: number; shadow: number };
export const tiers: Record<"high" | "medium" | "low", Quality> = {
  high: { strands: 1, dpr: 1.75, least: 1.5, samples: 4, shadow: 1536 },
  medium: { strands: 0.6, dpr: 1.25, samples: 4, shadow: 1024 },
  low: { strands: 0.34, dpr: 1, samples: 2, shadow: 768 },
};

/** What the render shows: the finished picture, or one of the steps behind it. */
export const modes = ["final", "clay", "normals", "light"] as const;
export type Mode = (typeof modes)[number];

/** height: how many centimetres of him fit in the frame. x, y: where the middle of the frame points. */
export type Framing = { height: number; x: number; y: number; turn: number; fade: number };

const FOV = 21;
const SHADOW_REACH = 30;
type Uniforms = Record<string, THREE.IUniform>;
const u = <T>(value: T): THREE.IUniform<T> => ({ value });

const vertexHead = "uniform mat4 projectionMatrix; uniform mat4 viewMatrix;\n";
// Declarations have to follow the precision lines, so the camera matrices go in just before the first "in".
const withCamera = (source: string) => source.replace(/\n(in |uniform )/, `\n${vertexHead}$1`);

export class HeadEngine {
  readonly life: Life;
  readonly framing: Framing = { height: 46, x: 0, y: 0, turn: 0, fade: 0.12 };
  onFrame: ((ms: number) => void) | null = null;
  /** Last word on the camera, for matching a photograph's. */
  onCamera?: (camera: THREE.PerspectiveCamera) => void;
  scatter = 1;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 40, 400);
  private readonly scene = new THREE.Scene();
  private readonly caster = new THREE.Scene();
  private readonly deformer: Deformer;
  private readonly deformTexture: THREE.DataTexture;
  private readonly shared: Uniforms;
  private readonly shadows: { camera: THREE.OrthographicCamera; target: THREE.WebGLRenderTarget; matrix: THREE.Matrix4 }[] = [];
  private readonly depth: Uniforms = { uShadowMatrix: u(new THREE.Matrix4()), uView: u(new THREE.Vector3()), uPixel: u(1e-6), uWiden: u(3) };
  private readonly ribbons: Uniforms = { uView: u(new THREE.Vector3()), uPixel: u(0.001), uWiden: u(1) };
  private readonly head = u(new THREE.Matrix4());
  private readonly jaw = u(0);
  private readonly breath = u(0);
  private readonly sway = u(new THREE.Vector3());
  private readonly wind = u(0.05);
  private readonly pupil = u(0.36);
  private readonly eyes: Record<"L" | "R", Uniforms>;
  private readonly strands: THREE.InstancedBufferGeometry[] = [];
  private readonly screen: { scene: THREE.Scene; camera: THREE.Camera; mesh: THREE.Mesh };
  private readonly passes: Record<"scatter" | "bloom" | "final", THREE.RawShaderMaterial>;
  private main!: THREE.WebGLRenderTarget;
  private blurA!: THREE.WebGLRenderTarget;
  private blurB!: THREE.WebGLRenderTarget;
  private glowA!: THREE.WebGLRenderTarget;
  private glowB!: THREE.WebGLRenderTarget;
  private quality: Quality;
  private rig: Rig;
  private readonly from: { colors: THREE.Color[]; dirs: THREE.Vector3[]; sizes: number[]; sky: THREE.Color; ground: THREE.Color; exposure: number };
  private blend = 1;
  private size: [number, number] = [1, 1];
  private frame = 0;
  private request = 0;
  private last = 0;
  private spend = 16;
  /** Frames a second to aim for. The stage lowers it when nothing much is happening. */
  rate = 60;
  private orbit = 0;
  private audio: { element: HTMLAudioElement; done: () => void } | null = null;

  private constructor(readonly canvas: HTMLCanvasElement, private readonly pack: Pack, textures: THREE.Texture[], quality: Quality, rig: RigName) {
    this.quality = quality;
    this.rig = rigs[rig];
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: "high-performance", stencil: false });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.autoClear = false;
    this.renderer.setPixelRatio(1);
    this.life = new Life(pack.header.rest);
    this.deformer = new Deformer(pack);
    this.deformTexture = new THREE.DataTexture(this.deformer.data, DEFORM_WIDTH, this.deformer.height, THREE.RGBAFormat, THREE.FloatType);
    const [albedo, aux, pores] = textures;
    for (const t of [albedo, aux, pores]) t.anisotropy = 8;
    pores.wrapS = pores.wrapT = THREE.RepeatWrapping;

    for (let i = 0; i < 2; i++) {
      const size = quality.shadow;
      const target = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      this.shadows.push({ camera: new THREE.OrthographicCamera(-SHADOW_REACH, SHADOW_REACH, SHADOW_REACH, -SHADOW_REACH, 1, 120), target, matrix: new THREE.Matrix4() });
    }
    const four = <T>(make: () => T) => [make(), make(), make(), make()];
    this.shared = {
      uLightDir: u(four(() => new THREE.Vector3(0, 0, 1))), uLightColor: u(four(() => new THREE.Vector3())), uLightSize: u([1, 1, 1, 1]),
      uSky: u(new THREE.Color()), uGround: u(new THREE.Color()), uEye: u(new THREE.Vector3()), uTime: u(0), uMode: u(0),
      tShadow: u(this.shadows[0].target.texture), uShadowMatrix: u(this.shadows[0].matrix), tShadow2: u(this.shadows[1].target.texture), uShadowMatrix2: u(this.shadows[1].matrix),
    };
    this.from = { colors: four(() => new THREE.Color()), dirs: four(() => new THREE.Vector3()), sizes: [1, 1, 1, 1], sky: new THREE.Color(), ground: new THREE.Color(), exposure: 1 };
    this.eyes = { L: {}, R: {} };
    this.build(albedo, aux, pores);

    const quad = new THREE.BufferGeometry();
    quad.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const pass = (fragmentShader: string, uniforms: Uniforms) =>
      new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: glsl.screenVertex, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
    this.passes = {
      scatter: pass(glsl.scatterFragment, { tLight: u(null), tSkin: u(null), tDepth: u(null), uStep: u(new THREE.Vector2()), uRange: u(new THREE.Vector2()), uScale: u(1), uAmount: u(1) }),
      bloom: pass(glsl.bloomFragment, { tColor: u(null), uStep: u(new THREE.Vector2()), uCut: u(1) }),
      final: pass(glsl.finalFragment, { tLight: u(null), tColor: u(null), tSkin: u(null), tBloom: u(null), uExposure: u(1), uTime: this.shared.uTime, uFade: u(0.12), uMode: this.shared.uMode, uBloom: u(0.12), uWarm: u(new THREE.Vector3(1, 1, 1)) }),
    };
    const mesh = new THREE.Mesh(quad, this.passes.final);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    this.screen = { scene, camera: new THREE.Camera(), mesh };
    this.applyRig(1);
  }

  static async create(canvas: HTMLCanvasElement, options: { base: string; quality: Quality; rig: RigName; signal?: AbortSignal }) {
    const loader = new THREE.TextureLoader();
    const [pack, ...textures] = await Promise.all([
      loadPack(`${options.base}/head.bin`, options.signal),
      ...["albedo", "masks", "pores"].map((name) => loader.loadAsync(`${options.base}/${name}.webp`)),
    ]);
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return new HeadEngine(canvas, pack, textures, options.quality, options.rig);
  }

  private material(vertexShader: string, fragmentShader: string, uniforms: Uniforms, more: Partial<THREE.ShaderMaterialParameters> = {}) {
    return new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: withCamera(vertexShader), fragmentShader, uniforms, blending: THREE.NoBlending, ...more });
  }

  private add(geometry: THREE.BufferGeometry, material: THREE.Material | null, shadow?: THREE.Material) {
    for (const [scene, m] of [[this.scene, material], [this.caster, shadow]] as const) {
      if (!m) continue;
      const mesh = new THREE.Mesh(geometry, m);
      mesh.frustumCulled = false;
      scene.add(mesh);
    }
  }

  private build(albedo: THREE.Texture, aux: THREE.Texture, pores: THREE.Texture) {
    const { pack, shared } = this;
    const { groups, eyes, hair, short } = pack.header;
    const rows = this.deformer.rows;
    const src = pack.raw("src"), index = pack.raw("index"), uv = pack.raw("uv"), pos = pack.real("pos");
    const ao = pack.raw("ao"), thick = pack.raw("thick"), scalp = pack.raw("scalp"), tongue = pack.raw("tongue");
    const deform = { tDeform: u(this.deformTexture) };
    const rest = new Float32Array(src.length * 3), shade = new Uint8Array(src.length * 3);
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      rest.set(pos.subarray(v * 3, v * 3 + 3), i * 3);
      shade.set([ao[v], thick[v], Math.max(scalp[v], tongue[v])], i * 3);
    }
    const attributes: Record<string, THREE.BufferAttribute> = {
      src: new THREE.BufferAttribute(Float32Array.from(src), 1),
      uv: new THREE.BufferAttribute(uv, 2, true),
      tile: new THREE.BufferAttribute(Float32Array.from(pack.raw("tile")), 1),
      shade: new THREE.BufferAttribute(shade, 3, true),
      rest: new THREE.BufferAttribute(rest, 3),
      position: new THREE.BufferAttribute(rest, 3),
    };
    const part = (name: string) => {
      const geometry = new THREE.BufferGeometry();
      for (const key in attributes) geometry.setAttribute(key, attributes[key]);
      const [start, count] = groups[name];
      geometry.setIndex(new THREE.BufferAttribute(index.slice(start, start + count) as Uint16Array | Uint32Array, 1));
      return geometry;
    };
    const vertex = glsl.skinVertex(rows);
    const skinDepth = this.material(vertex, glsl.depthFragment, { ...deform, uShadowMatrix: this.depth.uShadowMatrix }, { side: THREE.DoubleSide });
    this.add(part("skin"), this.material(vertex, glsl.skinFragment, { ...shared, ...deform, tAlbedo: u(albedo), tAux: u(aux), tPores: u(pores), uJaw: this.jaw, uFlush: u(0.8) }), skinDepth);
    ["socket", "gums", "teeth"].forEach((name, i) => {
      this.add(part(name), this.material(vertex, glsl.mouthFragment, { ...shared, ...deform, uPart: u(i), uJaw: this.jaw }, { side: THREE.DoubleSide }));
    });
    for (const side of ["L", "R"] as const) {
      const uniforms: Uniforms = {
        uHead: this.head, uLook: u(new THREE.Matrix3()), uCenter: u(new THREE.Vector3(...eyes[side].center)), uRadius: u(eyes[side].radius), uPupil: this.pupil, uSide: u(side === "L" ? 1 : -1),
        uLidX: u(new THREE.Vector4()), uLidY: u(new THREE.Vector4()),
      };
      this.eyes[side] = uniforms;
      this.add(part(`eye${side}`), this.material(glsl.eyeVertex, glsl.eyeFragment, { ...shared, ...uniforms }));
    }

    const strip = (segments: number) => {
      const geometry = new THREE.InstancedBufferGeometry();
      const along: number[] = [], side: number[] = [], faces: number[] = [];
      for (let i = 0; i <= segments; i++) {
        along.push(i / segments, i / segments);
        side.push(-1, 1);
        if (i < segments) faces.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
      }
      geometry.setAttribute("along", new THREE.Float32BufferAttribute(along, 1));
      geometry.setAttribute("side", new THREE.Float32BufferAttribute(side, 1));
      geometry.setIndex(faces);
      return geometry;
    };
    const per = (array: THREE.TypedArray, size: number, normalized = false) => new THREE.InstancedBufferAttribute(array, size, normalized);
    const hairSettings: Partial<THREE.ShaderMaterialParameters> = { side: THREE.DoubleSide, alphaToCoverage: true };

    const guideXyz = pack.real("guides"), heights = pack.raw("guideHeight"), guides = new Float32Array(hair.guides * hair.points * 4);
    for (let i = 0; i < heights.length; i++) guides.set([guideXyz[i * 3], guideXyz[i * 3 + 1], guideXyz[i * 3 + 2], heights[i] / 255], i * 4);
    const guideTexture = new THREE.DataTexture(guides, hair.points, hair.guides, THREE.RGBAFormat, THREE.FloatType);
    guideTexture.needsUpdate = true;
    const long = strip(this.quality.strands > 0.6 ? 23 : 15);
    long.setAttribute("root", per(pack.real("hairRoot"), 3));
    long.setAttribute("pick", per(Float32Array.from(pack.raw("hairPick")), 1));
    long.setAttribute("seed", per(pack.raw("hairSeed"), 2, true));
    long.instanceCount = hair.strands;
    const longVertex = (lit: boolean) => glsl.scalpVertex(hair.guides, hair.points, lit);
    const longUniforms = { tGuides: u(guideTexture), uHead: this.head, uTime: shared.uTime, uWind: this.wind };
    this.add(long, this.material(longVertex(true), glsl.hairFragment, { ...shared, ...longUniforms, ...this.ribbons }, hairSettings));
    // A third of the hairs, drawn thicker, is enough to cast the shadow.
    const thin = strip(11);
    for (const key of ["root", "pick", "seed"]) thin.setAttribute(key, long.attributes[key]);
    thin.instanceCount = Math.round(hair.strands / 3);
    this.add(thin, null, this.material(longVertex(false), glsl.depthFragment, { ...longUniforms, ...this.depth }, { side: THREE.DoubleSide }));

    const tuft = strip(5);
    tuft.setAttribute("tri", per(Float32Array.from(pack.raw("shortTri")), 3));
    tuft.setAttribute("bary", per(pack.raw("shortBary"), 2, true));
    tuft.setAttribute("dir", per(pack.real("shortDir"), 3));
    tuft.setAttribute("bend", per(pack.real("shortBend"), 3));
    tuft.setAttribute("len", per(pack.real("shortLen"), 1));
    tuft.setAttribute("kind", per(Float32Array.from(pack.raw("shortKind")), 1));
    tuft.setAttribute("order", per(Float32Array.from({ length: short.count }, (_, i) => i), 1));
    tuft.instanceCount = short.count;
    const tuftVertex = (lit: boolean) => glsl.shortVertex(rows, lit);
    this.add(tuft, this.material(tuftVertex(true), glsl.hairFragment, { ...shared, ...deform, uHead: this.head, ...this.ribbons }, hairSettings), this.material(tuftVertex(false), glsl.depthFragment, { ...deform, uHead: this.head, ...this.depth }, { side: THREE.DoubleSide }));
    this.strands.push(long);
  }

  /** The jacket and shirt come in after the face, so the first picture is not held up by them. */
  async dress(base: string) {
    const loader = new THREE.TextureLoader();
    const [gltf, shellNormal, shellOcc, teeNormal, teeOcc, weave] = await Promise.all([
      new GLTFLoader().loadAsync(`${base}/jacket.glb`),
      ...["shell_normal", "shell_ao", "tee_normal", "tee_ao", "nylon"].map((name) => loader.loadAsync(`${base}/${name}.webp`)),
    ]);
    for (const t of [shellNormal, shellOcc, teeNormal, teeOcc]) { t.flipY = false; t.needsUpdate = true; t.anisotropy = 8; }
    weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
    const depth = this.material(glsl.clothVertex, glsl.depthFragment, { uSway: this.sway, uBreath: this.breath, uShadowMatrix: this.depth.uShadowMatrix }, { side: THREE.DoubleSide });
    const kinds = { shell: [0, "#b23a1a", shellNormal, shellOcc], zip: [1, "#6b5a50", shellNormal, shellOcc], tee: [2, "#39242f", teeNormal, teeOcc] } as const;
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const kind = (Object.keys(kinds) as (keyof typeof kinds)[]).find((k) => node.name.toLowerCase().startsWith(k)) ?? "shell";
      const [cloth, tint, normal, occ] = kinds[kind];
      const geometry = (node.geometry as THREE.BufferGeometry).clone().applyMatrix4(node.matrixWorld);
      this.add(geometry, this.material(glsl.clothVertex, glsl.clothFragment, { ...this.shared, uSway: this.sway, uBreath: this.breath, tNormal: u(normal), tOcc: u(occ), tWeave: u(weave), uTint: u(new THREE.Color(tint)), uCloth: u(cloth), uHasMaps: u(kind === "zip" ? 0 : 1) }, { side: THREE.DoubleSide }), depth);
    });
  }

  resize(width: number, height: number) {
    const ratio = Math.min(Math.max(window.devicePixelRatio || 1, this.quality.least ?? 1), this.quality.dpr);
    const w = Math.max(2, Math.round(width * ratio)), h = Math.max(2, Math.round(height * ratio));
    if (this.main && this.size[0] === w && this.size[1] === h) return;
    this.size = [w, h];
    this.renderer.setSize(w, h, false);
    for (const t of [this.main, this.blurA, this.blurB, this.glowA, this.glowB]) t?.dispose();
    const plain = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.main = new THREE.WebGLRenderTarget(w, h, { count: 3, type: THREE.HalfFloatType, samples: this.quality.samples, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) });
    this.main.textures[2].type = THREE.UnsignedByteType;
    this.blurA = new THREE.WebGLRenderTarget(w, h, plain);
    this.blurB = new THREE.WebGLRenderTarget(w, h, plain);
    this.glowA = new THREE.WebGLRenderTarget(w >> 2 || 1, h >> 2 || 1, plain);
    this.glowB = new THREE.WebGLRenderTarget(w >> 2 || 1, h >> 2 || 1, plain);
  }

  setQuality(quality: Quality) {
    this.quality = quality;
    for (const { target } of this.shadows) target.setSize(quality.shadow, quality.shadow);
    this.main?.dispose();
    const [w, h] = [this.canvas.clientWidth, this.canvas.clientHeight];
    this.size = [0, 0];
    this.resize(w, h);
  }

  setMode(mode: Mode) {
    this.shared.uMode.value = modes.indexOf(mode);
  }

  setRig(rig: Rig) {
    if (rig === this.rig) return;
    const s = this.shared;
    this.from.colors.forEach((c, i) => c.setRGB(...(s.uLightColor.value[i] as THREE.Vector3).toArray()));
    this.from.dirs.forEach((d, i) => d.copy(s.uLightDir.value[i]));
    this.from.sizes = [...s.uLightSize.value];
    this.from.sky.copy(s.uSky.value);
    this.from.ground.copy(s.uGround.value);
    this.from.exposure = this.passes.final.uniforms.uExposure.value;
    this.rig = rig;
    this.blend = 0;
  }

  /** Swing the key light around the head, in radians. Used when a visitor drags the light. */
  swing(angle: number) {
    this.orbit = angle;
    this.applyRig(this.blend);
  }

  private applyRig(t: number) {
    const { shared, from, rig } = this;
    const k = t * t * (3 - 2 * t);
    const color = new THREE.Color();
    const cue: Cue = !this.life.calm && rig.play ? rig.play(shared.uTime.value) : {};
    rig.lights.forEach((light, i) => {
      const dir = new THREE.Vector3(...(cue.at?.index === i ? cue.at.dir : light.at)).normalize();
      if (i === 0 && this.orbit) dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.orbit);
      (shared.uLightDir.value[i] as THREE.Vector3).copy(from.dirs[i]).lerp(dir, k).normalize();
      color.set(cue.color?.index === i ? cue.color.value : light.color).multiplyScalar(light.power * (cue.gain?.[i] ?? 1));
      const c = from.colors[i].clone().lerp(color, k);
      (shared.uLightColor.value[i] as THREE.Vector3).set(c.r, c.g, c.b);
      shared.uLightSize.value[i] = from.sizes[i] + (light.size - from.sizes[i]) * k;
    });
    (shared.uSky.value as THREE.Color).copy(from.sky).lerp(color.set(rig.sky[0]).multiplyScalar(rig.sky[1]), k);
    (shared.uGround.value as THREE.Color).copy(from.ground).lerp(color.set(rig.ground[0]).multiplyScalar(rig.ground[1]), k);
    this.passes.final.uniforms.uExposure.value = from.exposure + (rig.exposure - from.exposure) * k;
  }

  /** Move the mouth to a line that is already playing. Resolves when it ends or is stopped. */
  speak(track: Track, element: HTMLAudioElement): Promise<void> {
    this.hush();
    return new Promise((resolve) => {
      const done = () => {
        if (this.audio?.element !== element) return;
        this.audio = null;
        this.life.mouth = null;
        element.removeEventListener("ended", done);
        resolve();
      };
      this.audio = { element, done };
      this.life.speechTime = 0;
      this.life.mouth = new Mouth(track);
      element.addEventListener("ended", done);
    });
  }

  hush() {
    this.audio?.done();
  }

  start() {
    if (this.request) return;
    this.last = performance.now();
    const loop = (now: number) => {
      this.request = requestAnimationFrame(loop);
      // After a pause the browser can report a frame that began before the restart; never step backwards.
      const gap = Math.max(0, now - this.last);
      // On a fast screen, or when little is moving, skip frames instead of heating up the graphics card.
      if (gap < 1000 / this.rate - 4) return;
      this.last = now;
      this.render(Math.min(0.05, gap / 1000));
      this.spend += (gap - this.spend) * 0.05;
      this.onFrame?.(this.spend);
    };
    this.request = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this.request);
    this.request = 0;
  }

  render(dt: number) {
    if (!this.main) return;
    const { renderer, shared, camera, framing, life } = this;
    if (this.audio) life.speechTime = this.audio.element.currentTime;
    if (this.blend < 1 || this.rig.play) this.applyRig((this.blend = Math.min(1, this.blend + dt / 0.9)));
    shared.uTime.value += dt;
    const pose = life.step(dt);
    this.deformer.update(pose.weights, pose.quaternion, pose.shift);
    this.deformTexture.needsUpdate = true;
    const q = new THREE.Quaternion(...pose.quaternion), pivot = new THREE.Vector3(...NECK), shift = new THREE.Vector3(...pose.shift);
    this.head.value.makeRotationFromQuaternion(q).setPosition(pivot.clone().add(shift).sub(pivot.clone().applyQuaternion(q)));
    const back = this.head.value.clone().invert();
    this.jaw.value = pose.jaw;
    this.breath.value = pose.breath;
    this.pupil.value = pose.pupil;
    this.sway.value.copy(shift);
    for (const side of ["L", "R"] as const) {
      const [yaw, pitch] = pose.gaze[side];
      const look = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(pitch), THREE.MathUtils.degToRad(yaw), 0, "YXZ"));
      this.eyes[side].uLook.value.setFromMatrix4(look);
      const [outer, inner, upper, lower] = this.pack.header.lids[side].map((v) => new THREE.Vector3(...this.deformer.at(v)).applyMatrix4(back));
      this.eyes[side].uLidX.value.set(outer.x, inner.x, 0, 0);
      this.eyes[side].uLidY.value.set(outer.y, inner.y, upper.y, lower.y);
    }

    const [w, h] = this.size;
    const half = Math.tan(THREE.MathUtils.degToRad(FOV / 2)), distance = framing.height / 2 / half;
    const target = new THREE.Vector3(framing.x, framing.y, 2);
    camera.aspect = w / h;
    camera.position.set(target.x + Math.sin(framing.turn) * distance, target.y + 1, target.z + Math.cos(framing.turn) * distance);
    camera.near = Math.max(6, distance - 34);
    camera.far = distance + 40;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.onCamera?.(camera);
    shared.uEye.value.copy(camera.position);
    this.ribbons.uView.value.copy(camera.position);
    this.ribbons.uPixel.value = (2 * half) / h;
    const long = this.strands[0], share = this.quality.strands * Math.min(1, Math.max(0.3, h / 900));
    long.instanceCount = Math.round(this.pack.header.hair.strands * share);
    this.ribbons.uWiden.value = Math.min(2.4, 1 / Math.sqrt(share));
    

    // The two shadow maps take turns: nothing here moves far in one frame.
    this.shadows.forEach((shadow, i) => {
      if (this.frame > 1 && this.frame % 2 !== i) return;
      const dir = shared.uLightDir.value[i] as THREE.Vector3, middle = new THREE.Vector3(0, -6, 2);
      shadow.camera.position.copy(middle).addScaledVector(dir, 60);
      shadow.camera.up.set(0, 1, 0.01);
      shadow.camera.lookAt(middle);
      shadow.camera.updateMatrixWorld();
      const x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3(), r = 0.5 / SHADOW_REACH;
      shadow.camera.matrixWorld.extractBasis(x, y, z);
      shadow.matrix.set(x.x * r, x.y * r, x.z * r, 0.5 - x.dot(middle) * r, y.x * r, y.y * r, y.z * r, 0.5 - y.dot(middle) * r, -z.x, -z.y, -z.z, z.dot(middle), 0, 0, 0, 1);
      this.depth.uShadowMatrix.value.copy(shadow.matrix);
      this.depth.uView.value.copy(middle).addScaledVector(dir, 4000);
      renderer.setRenderTarget(shadow.target);
      renderer.setClearColor(new THREE.Color(1000, 0, 0), 1);
      renderer.clear();
      renderer.render(this.caster, shadow.camera);
    });

    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.main);
    renderer.clear();
    renderer.render(this.scene, camera);

    const [light, color, skin] = this.main.textures;
    const s = this.passes.scatter.uniforms;
    s.tSkin.value = skin;
    s.tDepth.value = this.main.depthTexture;
    s.uRange.value.set(camera.near, camera.far);
    s.uAmount.value = this.shared.uMode.value === 3 ? 0 : this.scatter;
    // Kernel units are millimetres; this turns them into a share of the picture at 1 cm distance.
    s.uScale.value = (0.1 * 1.15) / (2 * half);
    s.tLight.value = light;
    s.uStep.value.set(h / w, 0);
    this.draw(this.passes.scatter, this.blurA);
    s.tLight.value = this.blurA.texture;
    s.uStep.value.set(0, 1);
    this.draw(this.passes.scatter, this.blurB);

    const b = this.passes.bloom.uniforms;
    b.tColor.value = color;
    b.uCut.value = 1;
    b.uStep.value.set(2.5 / w, 0);
    this.draw(this.passes.bloom, this.glowA);
    b.tColor.value = this.glowA.texture;
    b.uCut.value = 0;
    b.uStep.value.set(0, 6 / h);
    this.draw(this.passes.bloom, this.glowB);

    const f = this.passes.final.uniforms;
    f.tLight.value = this.blurB.texture;
    f.tColor.value = color;
    f.tSkin.value = skin;
    f.tBloom.value = this.glowB.texture;
    f.uFade.value = Math.max(0.0001, framing.fade);
    this.draw(this.passes.final, null);
    this.frame++;
  }

  private draw(material: THREE.RawShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.screen.mesh.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.screen.scene, this.screen.camera);
  }

  dispose() {
    this.stop();
    this.hush();
    for (const scene of [this.scene, this.caster]) {
      scene.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        node.geometry.dispose();
        (node.material as THREE.Material).dispose();
      });
    }
    for (const t of [this.main, this.blurA, this.blurB, this.glowA, this.glowB, ...this.shadows.map((x) => x.target)]) t?.dispose();
    this.deformTexture.dispose();
    this.renderer.dispose();
  }
}
