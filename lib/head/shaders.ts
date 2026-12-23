// GLSL for the head. Every material writes three targets: light arriving on skin (blurred later, that is the
// subsurface scattering), light leaving everything else, and the skin's own colour.

const common = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
#define PI 3.14159265
#define LIGHTS 4
uniform vec3 uLightDir[LIGHTS];
uniform vec3 uLightColor[LIGHTS];
uniform float uLightSize[LIGHTS];
uniform vec3 uSky;
uniform vec3 uGround;
uniform vec3 uEye;
uniform sampler2D tShadow;
uniform mat4 uShadowMatrix;
uniform sampler2D tShadow2;
uniform mat4 uShadowMatrix2;
uniform float uTime;
uniform int uMode;
vec3 clean(vec3 c) { return any(isnan(c)) || any(isinf(c)) ? vec3(0.) : clamp(c, 0., 60.); }
float sat(float x) { return clamp(x, 0., 1.); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
vec3 ambient(vec3 n) { return mix(uGround, uSky, n.y * .5 + .5); }
`;

const shadowing = /* glsl */ `
// Points on a sunflower spiral, turned a little from pixel to pixel so that too few samples show as fine grain, not bands.
vec2 seed(int i, float n, float a) { float t = float(i) * 2.39996 + a; return sqrt((float(i) + .5) / n) * vec2(cos(t), sin(t)); }
// Soft shadow: the penumbra widens with the distance to whatever blocks the light. Depths are centimetres along the light.
float shadowOf(sampler2D map, mat4 m, vec3 p, float size, float bias) {
  vec4 s = m * vec4(p, 1.); vec2 uv = s.xy; if (any(greaterThan(abs(uv - .5), vec2(.499)))) return 1.;
  float a = 6.283 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))), blockers = 0., depth = 0.;
  for (int i = 0; i < 8; i++) { float d = texture(map, uv + seed(i, 8., a) * .035 * size).r; if (d < s.z - bias) { blockers++; depth += d; } }
  if (blockers < .5) return 1.;
  float w = clamp((s.z - depth / blockers) * .0021 * size, .0011, .03), lit = 0.;
  for (int i = 0; i < 20; i++) lit += smoothstep(-bias * 1.4, -bias * .4, texture(map, uv + seed(i, 20., a) * w).r - s.z);
  return lit / 20.;
}
`;

const outputs = /* glsl */ `
layout(location = 0) out vec4 oLight;
layout(location = 1) out vec4 oColor;
layout(location = 2) out vec4 oSkin;
`;

const deform = (rows: number) => /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D tDeform;
vec3 at(int i) { return texelFetch(tDeform, ivec2(i & 255, i >> 8), 0).xyz; }
vec3 normalAt(int i) { return texelFetch(tDeform, ivec2(i & 255, (i >> 8) + ${rows}), 0).xyz; }
`;

const specular = /* glsl */ `
float ggx(float nh, float a) { float a2 = a * a, d = nh * nh * (a2 - 1.) + 1.; return a2 / (PI * d * d); }
float smith(float nl, float nv, float a) { float k = a * .5; return .25 / ((nl * (1. - k) + k) * (nv * (1. - k) + k)); }
float fresnel(float f0, float vh) { return f0 + (1. - f0) * pow(1. - vh, 5.); }
// A light with a size reads as a rougher highlight of the same energy.
float spec(vec3 n, vec3 v, vec3 l, float rough, float size, float f0) {
  vec3 h = normalize(l + v); float nl = sat(dot(n, l)), nv = max(dot(n, v), .05), a = rough * rough, w = min(1., a + size * .18);
  return ggx(sat(dot(n, h)), w) * smith(nl, nv, a) * fresnel(f0, sat(dot(v, h))) * nl;
}
`;

/* ---------- Skin, mouth ---------- */

export const skinVertex = (rows: number) => /* glsl */ `${deform(rows)}
in float src; in vec2 uv; in float tile; in vec3 shade;
out vec3 vP; out vec3 vN; out vec2 vUv; out float vTile; out vec3 vShade; out vec3 vRest;
in vec3 rest;
void main() { int i = int(src + .5); vP = at(i); vN = normalAt(i); vUv = uv; vTile = tile; vShade = shade; vRest = rest; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`;

export const skinFragment = /* glsl */ `${common}${shadowing}${specular}${outputs}
in vec3 vP; in vec3 vN; in vec2 vUv; in float vTile; in vec3 vShade; in vec3 vRest;
uniform sampler2D tAlbedo; uniform sampler2D tAux; uniform sampler2D tPores;
uniform float uJaw; uniform float uFlush;
float relief(vec2 uv, vec4 k, bool face) {
  float p = texture(tPores, uv * 9.).r * k.x + texture(tPores, uv * 23. + .37).r * k.y;
  return face ? p + texture(tAux, uv).r * k.z : p;
}
void main() {
  bool face = vTile < .5; vec3 v = normalize(uEye - vP), g = vN / max(length(vN), 1e-5); if (dot(g, v) < -.2) g = -g;
  vec3 aux = face ? texture(tAux, vUv).rgb : vec3(.5, 0., 0.); float lips = aux.g, hairy = aux.b, scalp = vShade.z;
  vec3 albedo = face ? pow(texture(tAlbedo, vUv).rgb, vec3(2.2)) : vec3(.272, .140, .094) * (.95 + .10 * noise(vUv * 60.));
  float nose = exp(-dot((vRest - vec3(0., .6, 12.)) / vec3(1.9, 2.2, 3.), (vRest - vec3(0., .6, 12.)) / vec3(1.9, 2.2, 3.)));
  float brow = smoothstep(5.5, 7., vRest.y) * smoothstep(4., 8., vRest.z), cheek = smoothstep(3., 5., abs(vRest.x)) * smoothstep(5., 8., vRest.z) * smoothstep(-3., 0., vRest.y) * smoothstep(4., 2., vRest.y);
  albedo *= mix(vec3(1.), vec3(1.10, .90, .88), uFlush * (nose + cheek * .7));
  albedo = mix(albedo, vec3(.034, .026, .023), smoothstep(.1, 1., scalp) * .93);
  albedo *= mix(vec3(1.), vec3(.56, .80, .94), hairy * .9);          // light glowing through skin does not colour the hair that stands on it
  albedo *= 1. + .20 * smoothstep(-8.4, -10., vRest.y);             // the neck sees less sun
  // Relief from the pores and the creases kept from the photographs, read along the screen so it needs no tangents.
  vec4 k = vec4(.023 + .016 * nose + .006 * cheek, .010, .04, 0.) * mix(1., .55, lips); vec2 dx = dFdx(vUv), dy = dFdy(vUv); float h0 = relief(vUv, k, face);
  vec3 sx = dFdx(vP), sy = dFdy(vP), r1 = cross(sy, g), r2 = cross(g, sx); float det = dot(sx, r1); vec2 dh = vec2(relief(vUv + dx, k, face), relief(vUv + dy, k, face)) - h0;
  vec3 n = abs(det) * g - sign(det) * (dh.x * r1 + dh.y * r2); n = dot(n, n) > 1e-20 ? normalize(n) : g; float nv = sat(dot(g, v));
  float cavity = face ? mix(1., .62 + .76 * texture(tPores, vUv * 9.).r, .55) : 1.;
  float ao = vShade.x, thick = vShade.y * 6.; ao = mix(ao, ao * .72 + .02, hairy * .6) * mix(1., .2, scalp);
  float rough = mix(.47, .33, sat(nose * 1.1 + brow * .45)); rough = mix(rough, .5, hairy); rough = mix(rough, .33, lips); rough = mix(rough, .75, scalp); rough = mix(rough, .66, smoothstep(-8.2, -10.4, vRest.y));
  vec3 aoTint = pow(vec3(ao), vec3(.88, 1.02, 1.08)), light = ambient(n) * aoTint, shine = vec3(0.);
  float s0 = shadowOf(tShadow, uShadowMatrix, vP + g * .06, uLightSize[0], .16), s1 = shadowOf(tShadow2, uShadowMatrix2, vP + g * .06, uLightSize[1], .16);
  for (int i = 0; i < LIGHTS; i++) {
    vec3 l = uLightDir[i]; float s = i == 0 ? s0 : i == 1 ? s1 : mix(ao, 1., .35), soft = uLightSize[i] * .16;
    vec3 nl = vec3(dot(mix(n, g, .72), l), dot(mix(n, g, .3), l), dot(mix(n, g, .1), l)); light += uLightColor[i] * clamp((nl + soft) / (1. + soft), 0., 1.) * s;
    // Light that enters from behind and glows through thin parts: ears, nostrils.
    vec3 pass = exp(-thick * vec3(1.05, 3.1, 5.2)); light += uLightColor[i] * pass * sat(.35 - dot(g, l)) * .6 * ao;
    float sp = spec(n, v, l, rough, uLightSize[i], .028) * .78 + spec(n, v, l, rough * .55, uLightSize[i], .028) * .22;
    shine += uLightColor[i] * sp * s * PI * .8;
  }
  shine *= smoothstep(.12, .6, ao) * cavity * mix(1., .12, hairy) * mix(1., .15, scalp);
  vec3 r = reflect(-v, n); shine += ambient(r) * (.028 + .55 * pow(1. - nv, 5.)) * ao * ao * mix(.8, .3, max(hairy, scalp)) * (1. - rough * .5);
  if (uMode == 1) albedo = vec3(mix(.42, .035, scalp));
  if (uMode == 3) shine *= 0.;
  vec3 root = sqrt(albedo); oLight = vec4(clean(light * root), 1.); oColor = vec4(clean(shine), 1.); oSkin = vec4(root, 1.);
  if (uMode == 2) { oLight = vec4(0., 0., 0., 1.); oColor = vec4(pow(n * .5 + .5, vec3(2.2)) * mix(.9, .12, scalp), 1.); oSkin = vec4(0.); }
}`;

export const mouthFragment = /* glsl */ `${common}${specular}${outputs}
in vec3 vP; in vec3 vN; in vec2 vUv; in float vTile; in vec3 vShade; in vec3 vRest;
uniform int uPart; uniform float uJaw;
void main() {
  vec3 v = normalize(uEye - vP), fn = cross(dFdx(vP), dFdy(vP)), n = normalize(fn / max(length(fn), 1e-9) * (dot(fn, v) < 0. ? -1. : 1.) + (uPart == 2 ? v * .9 : vec3(0.))), g = uPart == 0 ? vN / max(length(vN), 1e-5) : n; if (dot(g, v) < 0.) g = -g;
  float back = smoothstep(4., 10.6, vRest.z), open = smoothstep(.0, .3, uJaw), dark = mix(.03, 1., back * back) * mix(.02, .62, open);
  vec3 albedo = vec3(.24, .055, .05); float rough = .35;
  if (uPart == 1) { float tongue = vShade.z; albedo = mix(vec3(.36, .10, .095), vec3(.36, .12, .11) * (.8 + .35 * noise(vUv * 190.)), tongue); rough = .3; dark *= mix(.75, 1., tongue); }
  if (uPart == 2) { float edge = vRest.y > -3.2 ? smoothstep(-1.4, -3., vRest.y) : smoothstep(-5.2, -3.7, vRest.y); albedo = mix(vec3(.60, .47, .34), vec3(.80, .74, .64), edge); rough = .24; dark *= mix(.92, 1.35, open); }
  if (uMode == 1) albedo = vec3(.42);
  vec3 light = ambient(g) * .8, shine = vec3(0.);
  for (int i = 0; i < 3; i++) { if (uLightDir[i].z < 0.) continue; light += uLightColor[i] * sat(dot(g, uLightDir[i]) * .7 + .3) * .6; shine += uLightColor[i] * spec(g, v, uLightDir[i], rough, uLightSize[i], .045) * PI; }
  vec3 c = (light * albedo + shine * .8) * dark; if (uMode == 2) c = pow(g * .5 + .5, vec3(2.2)) * .9;
  oLight = vec4(0., 0., 0., 1.); oColor = vec4(clean(c), 1.); oSkin = vec4(0.);
}`;

/* ---------- Eyes ---------- */

export const eyeVertex = /* glsl */ `
precision highp float;
in vec3 position; uniform mat4 uHead; uniform mat3 uLook; uniform vec3 uCenter;
out vec3 vP; out vec3 vLocal; out vec3 vHead;
void main() { vLocal = position - uCenter; vHead = uCenter + uLook * vLocal; vP = (uHead * vec4(vHead, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`;

export const eyeFragment = /* glsl */ `${common}${shadowing}${specular}${outputs}
in vec3 vP; in vec3 vLocal; in vec3 vHead;
uniform mat4 uHead; uniform mat3 uLook; uniform vec3 uCenter; uniform float uRadius; uniform float uPupil; uniform float uSide;
uniform vec4 uLidX; uniform vec4 uLidY; // corners x (outer, inner) and y; then upper and lower lid height at the middle
const float IRIS = .63;
void main() {
  mat3 toWorld = mat3(uHead) * uLook; vec3 v = normalize(uEye - vP), l = normalize(vLocal); vec3 ve = transpose(toWorld) * v;
  // The clear dome over the iris bends the view ray before it reaches the coloured disc below.
  vec3 c = vec3(0., 0., uRadius * .52), dome = normalize(vLocal - c); float ang = length(vLocal.xy), wet = smoothstep(IRIS * 1.12, IRIS * .8, ang); vec3 nl = normalize(mix(l, dome, wet));
  vec3 n = normalize(toWorld * nl); float depth = uRadius * .865; vec3 r = refract(-ve, nl, 1. / 1.336); float t = (depth - vLocal.z) / min(r.z, -.05); vec2 q = (vLocal + r * max(t, 0.)).xy; if (vLocal.z < depth) q = vLocal.xy; float rho = length(q) / IRIS, a = atan(q.y, q.x);
  float fibre = noise(vec2(a * 34., rho * 5.)) * .55 + noise(vec2(a * 71., rho * 9. + 4.)) * .45, collar = exp(-pow((rho - uPupil - .13) / .075, 2.));
  vec3 iris = mix(vec3(.010, .0066, .0052), vec3(.040, .021, .0135), fibre * fibre * 1.25) * (1. + collar * .75); iris *= mix(1., .3, smoothstep(.70, 1., rho)); iris *= smoothstep(uPupil - .02, uPupil + .05, rho);
  float limbus = smoothstep(.90, 1.09, max(rho, ang / IRIS)); float corner = smoothstep(.55, 1.5, abs(vLocal.x));
  float vein = smoothstep(.60, .92, noise(vec2(vLocal.y * 9. + noise(vLocal.xy * 6.) * 2.6, vLocal.x * 2.3))) * corner; vec3 white = mix(vec3(.90, .83, .78), vec3(.70, .47, .39), corner * .5); white = mix(white, vec3(.42, .11, .085), vein * .42);
  // The lids shade the ball, and the upper one always hangs over it a little.
  float x = clamp((vHead.x - uLidX.x) / (uLidX.y - uLidX.x), 0., 1.), arch = pow(max(4. * x * (1. - x), 0.), .62), base = mix(uLidY.x, uLidY.y, x), up = mix(base, uLidY.z, arch), lo = mix(base, uLidY.w, arch);
  float ao = smoothstep(-.10, .46, up - vHead.y) * smoothstep(-.12, .24, vHead.y - lo) * smoothstep(0., .13, x) * smoothstep(1., .90, x); ao = mix(.18, 1., pow(ao, .6)); float duct = smoothstep(.885, .955, x); white = mix(white, vec3(.40, .15, .115), duct);
  float sh = shadowOf(tShadow, uShadowMatrix, vP + n * .1, uLightSize[0], .34), sh1 = shadowOf(tShadow2, uShadowMatrix2, vP + n * .1, uLightSize[1], .34);
  vec3 light = ambient(n) * ao, deep = ambient(n) * ao, shine = vec3(0.); vec3 bowl = normalize(toWorld * normalize(vec3(-q * .55, 1.)));
  for (int i = 0; i < LIGHTS; i++) {
    float s = (i == 0 ? sh : i == 1 ? sh1 : 1.) * ao; light += uLightColor[i] * sat(dot(n, uLightDir[i]) * .7 + .3) * s; deep += uLightColor[i] * pow(sat(dot(bowl, uLightDir[i])), 1.5) * 1.7 * s;
    // Crisp softbox reflections on the wet surface.
    vec3 rr = reflect(-v, n), ld = normalize(uLightDir[i] * (i == 0 ? vec3(.85, .42, 1.) : vec3(1.))), lx = normalize(cross(vec3(0., 1., .001), ld)), ly = cross(ld, lx); vec2 b = vec2(dot(rr, lx), dot(rr, ly)) / (.10 + .13 * uLightSize[i]); float box = smoothstep(1.02, .62, abs(b.x)) * smoothstep(1.28, .85, abs(b.y)) * step(0., dot(rr, ld));
    shine += uLightColor[i] * box * (.34 + .5 * pow(1. - sat(dot(n, v)), 5.)) * 1.5 * smoothstep(.12, .5, ao) * mix(.35, 1., wet) * (i == 0 ? 2.6 * mix(.6, 1., sh) : step(0., ld.z));
  }
  shine += ambient(reflect(-v, n)) * (.03 + .5 * pow(1. - sat(dot(n, v)), 5.)) * ao; if (uMode == 1) { white = vec3(.42); iris = vec3(.42) * smoothstep(uPupil - .02, uPupil + .05, rho); }
  vec3 col = mix(iris * deep, white * light, limbus) + shine; float wetline = smoothstep(.075, .02, vHead.y - lo) * smoothstep(-.02, .02, vHead.y - lo); col += ambient(vec3(0., 1., 0.)) * wetline * .42; for (int i = 0; i < 3; i++) col += uLightColor[i] * sat(uLightDir[i].y * .6 + .5) * step(0., uLightDir[i].z) * (wetline * .05 + duct * .025 * smoothstep(.55, .8, noise(vHead.xy * 14.))); if (uMode == 2) col = pow(n * .5 + .5, vec3(2.2)) * .9;
  oLight = vec4(0., 0., 0., 1.); oColor = vec4(clean(col), 1.); oSkin = vec4(0.);
}`;

/* ---------- Hair ---------- */

// Each instance is one strand, drawn as a thin ribbon that always faces the camera (or the light, in the shadow pass).
const ribbon = /* glsl */ `
uniform vec3 uView; uniform float uPixel; uniform float uWiden;
void ribbon(vec3 p, vec3 t, float side, float width, vec3 eye, out vec3 q, out float cover) {
  vec3 toEye = eye - p; float dist = length(toEye), pixel = dist * uPixel; vec3 s = normalize(cross(t, toEye)); float w = max(width * uWiden, pixel * 1.1); cover = min(1., width * uWiden / (pixel * 1.1)); q = p + s * side * w * .5;
}`;

// Hair is lit once per point along a strand and the result carried across the ribbon. A strand is a pixel or two wide,
// so it looks the same as lighting every pixel and costs a fraction of it.
const hairLight = (short: boolean) => /* glsl */ `
float lobe(float b, float t) { return exp(-.5 * t * t / (b * b)) / (2.5066 * b); }
const vec2 taps[3] = vec2[](vec2(-.6, .45), vec2(.75, .2), vec2(-.05, -.8));
// Hair lets some light through, less the deeper a strand sits.
float through(sampler2D map, mat4 m, vec3 p, float k) {
  vec4 s = m * vec4(p, 1.); if (any(greaterThan(abs(s.xy - .5), vec2(.498)))) return 1.; float sum = 0.;
  for (int i = 0; i < 3; i++) sum += exp(-max(s.z - textureLod(map, s.xy + taps[i] * .0032, 0.).r - .12, 0.) * k); return sum / 3.;
}
vec3 hairLight(vec3 p, vec3 t, float along, float height, float id, float kind) {
  vec3 v = normalize(uEye - p); float sv = dot(t, v), cv = sqrt(max(1. - sv * sv, .0004)), grey = step(.994, fract(id * 71.3));
  vec3 tint = mix(vec3(.0025, .0027, .0033), vec3(.0044, .0045, .0051), fract(id * 9.7)); ${short ? "if (kind < .5) tint = mix(tint, vec3(.016, .0092, .0062), step(.88, fract(id * 5.3)));" : "tint = mix(tint, vec3(.075, .075, .08), grey);"} if (uMode == 1) tint = vec3(.075);
  if (uMode == 2) return pow(t * .5 + .5, vec3(2.2)) * .9;
  vec3 c = vec3(0.); float deep = ${short ? "1." : "mix(.10, 1., smoothstep(.12, 1.02, height)) * mix(.45, 1., smoothstep(0., .4, along))"};
  for (int i = 0; i < LIGHTS; i++) {
    vec3 l = uLightDir[i]; float s = i == 0 ? through(tShadow, uShadowMatrix, p, ${short ? "2.4" : "1.7"}) : i == 1 ? through(tShadow2, uShadowMatrix2, p, ${short ? "2.4" : "1.7"}) : deep;
    ${short ? "" : "s *= mix(.45, 1., smoothstep(.0, .42, along)); "}vec3 lit = ${short ? "uLightColor[i]" : "mix(uLightColor[i], vec3(dot(uLightColor[i], vec3(.3, .59, .11))), .22)"};      // roots sit in the shade of their neighbours; black hair takes little of a lamp's colour
    float sl = dot(t, l), cl = sqrt(max(1. - sl * sl, 0.)); vec3 lp = l - sl * t, vp = v - sv * t; float cp = dot(lp, vp) / sqrt(dot(lp, lp) * dot(vp, vp) + 1e-4), half_ = sqrt(sat(.5 + .5 * cp)), jitter = (id - .5) * .10, broad = uLightSize[i] * .05;
    float r = lobe(.075 + broad, sl + sv + .07 + jitter) * .25 * half_ * ${short ? ".018" : ".019"}, trt = lobe(.24 + broad, sl + sv - .13 + jitter) * exp(17. * cp - 16.78) * .55, tt = lobe(.20 + broad, sl + sv - .035) * exp(-3.65 * cp - 3.98) * .9;
    vec3 body = sqrt(tint) * (tint * .3 + ${short ? ".0009" : ".0021"}) * sat(cl * .6 + .25); c += lit * s * PI * (vec3(r) * mix(1., 1.35, grey) + trt * pow(tint, vec3(.62)) * .5 + tt * pow(tint, vec3(.55)) * .5 + body);
  }
  return clean(c + ambient(normalize(v - sv * t)) * (tint * .8 + ${short ? ".0008" : ".0017"}) * deep);
}`;

/** lit: false builds the version that only writes depth, for the shadow maps. */
export const scalpVertex = (guides: number, points: number, lit: boolean) => /* glsl */ `${lit ? common + hairLight(false) : "precision highp float; precision highp int; precision highp sampler2D; uniform float uTime;"}
in float along; in float side; in vec3 root; in float pick; in vec2 seed;
uniform sampler2D tGuides; uniform mat4 uHead; uniform float uWind;
${ribbon}
out vec3 vP; ${lit ? "out vec3 vC; out float vCover;" : ""}
void main() {
  int g = int(pick + .5); vec4 g0 = texelFetch(tGuides, ivec2(0, g), 0); float h1 = seed.x, h2 = seed.y, clump = .08 + .30 * fract(h1 * 13.7 + h2 * 3.1), len = .74 + .26 * h2, t = along;
  float f = t * len * ${points - 1}., i = min(floor(f), ${points - 2}.); f -= i; int j = int(i);
  // A smooth curve through the lock's points, so loops have no corners.
  vec4 a = texelFetch(tGuides, ivec2(j, g), 0), b = texelFetch(tGuides, ivec2(j + 1, g), 0), ma = .5 * (b - texelFetch(tGuides, ivec2(max(j - 1, 0), g), 0)), mb = .5 * (texelFetch(tGuides, ivec2(min(j + 2, ${points - 1}), g), 0) - a);
  vec4 c3 = 2. * (a - b) + ma + mb, c2 = 3. * (b - a) - 2. * ma - mb, c = a + f * (ma + f * (c2 + f * c3)); vec3 slope = (ma + f * (2. * c2 + 3. * f * c3)).xyz;
  float lock = clamp(distance(c.xyz, g0.xyz) / (4.2 * max(t, .15)), .10, 1.), k = 5. + 4. * h1, w = t * k + h2 * 40., amp = .050 * (1. + 1.8 * step(.95, h1)) * lock; vec3 off = root - g0.xyz, stray = (vec3(h1, h2, fract(h1 * 7.3 + h2)) - .5) * lock * mix(.42, 1.05, step(.96, h2));
  // Loose hairs leave the lock, and every hair has its own slight wave.
  vec3 p = c.xyz + off * (1. - clump * smoothstep(0., .75, t)) + vec3(sin(w), cos(w * 1.13), sin(w * .87 + 2.)) * amp * t + stray * t * t;
  p += vec3(sin(uTime * 1.1 + g0.x * .7), .3 * sin(uTime * 1.7 + g0.z), cos(uTime * .9 + g0.z * .6)) * uWind * t * t * smoothstep(5., 13., g0.y);
  vec3 d = slope * len * ${points - 1}. + vec3(cos(w), -1.13 * sin(w * 1.13), .87 * cos(w * .87 + 2.)) * amp * t * k + stray * 2. * t; p = (uHead * vec4(p, 1.)).xyz; d = normalize(mat3(uHead) * d);
  vec3 q; float cover; ribbon(p, d, side, .020 * (1. - .72 * smoothstep(.5, 1., t)), uView, q, cover); vP = q; ${lit ? "vCover = clamp(cover + (fract(h1 * 57.3 + h2 * 91.7) - .5) * min(1.1, 2.4 * (1. - cover)), 0., 1.); vC = hairLight(p, d, t, c.w * 1.3, h1, 0.);" : ""} gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.);
}`;

export const shortVertex = (rows: number, lit: boolean) => /* glsl */ `${lit ? common + hairLight(true) + deform(rows).replace(/precision[^;]+;\n/g, "") : deform(rows)}
in float along; in float side; in vec3 tri; in vec2 bary; in vec3 dir; in vec3 bend; in float len; in float kind; in float order;
uniform mat4 uHead; ${ribbon}
out vec3 vP; ${lit ? "out vec3 vC; out float vCover;" : ""}
void main() {
  ivec3 i = ivec3(tri + .5); vec3 w = vec3(bary, 1. - bary.x - bary.y), root = at(i.x) * w.x + at(i.y) * w.y + at(i.z) * w.z, n = normalize(normalAt(i.x) * w.x + normalAt(i.y) * w.y + normalAt(i.z) * w.z);
  mat3 m = mat3(uHead); vec3 d = m * dir, b = m * bend; float t = along; vec3 p = root - n * .03 + d * len * t + b * t * t, g = normalize(d * len + 2. * b * t); if (kind < 1.5) { float under = dot(p - root, n); p += n * max(.018 * smoothstep(0., .3, t) - under, 0.); }
  float wide = (kind > 1.5 ? .013 : kind > .5 ? .0085 : .013) * (1. - .8 * smoothstep(.35, 1., t)); vec3 q; float cover; ribbon(p, g, side, wide, uView, q, cover); vP = q; ${lit ? "vCover = clamp(cover + (fract(order * .7548) - .5) * min(1.1, 2.4 * (1. - cover)), 0., 1.); vC = hairLight(p, g, t, 1., fract(order * .618), kind);" : ""} gl_Position = projectionMatrix * viewMatrix * vec4(q, 1.);
}`;

export const hairFragment = /* glsl */ `precision highp float;${outputs}
in vec3 vC; in float vCover;
// Each strand is wholly there or partly there, by lot. If all were half there, they would fill the same half of every pixel and stay see-through.
void main() { oLight = vec4(0., 0., 0., vCover); oColor = vec4(vC, 1.); oSkin = vec4(0.); }`;

/* ---------- Clothes ---------- */

export const clothVertex = /* glsl */ `
precision highp float;
in vec3 position; in vec3 normal; in vec2 uv; uniform vec3 uSway; uniform float uBreath;
out vec3 vP; out vec3 vN; out vec2 vUv;
void main() { float chest = smoothstep(-14., -30., position.y) * smoothstep(-4., 10., position.z); vP = position + uSway * .5 + normal * uBreath * chest * .22; vN = normal; vUv = uv; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`;

export const clothFragment = /* glsl */ `${common}${shadowing}${specular}${outputs}
in vec3 vP; in vec3 vN; in vec2 vUv;
uniform sampler2D tNormal; uniform sampler2D tOcc; uniform sampler2D tWeave; uniform vec3 uTint; uniform int uCloth; uniform float uHasMaps;
void main() {
  vec3 v = normalize(uEye - vP), g = normalize(vN), n = g; if (dot(g, v) < 0.) { g = -g; n = g; } float ao = 1.;
  if (uHasMaps > .5) { vec3 dp1 = dFdx(vP), dp2 = dFdy(vP), p2 = cross(dp2, g), p1 = cross(g, dp1); vec2 u1 = dFdx(vUv), u2 = dFdy(vUv); vec3 t = p2 * u1.x + p1 * u2.x, b = p2 * u1.y + p1 * u2.y; float m = inversesqrt(max(dot(t, t), dot(b, b)) + 1e-12);
    vec3 k = texture(tNormal, vUv).xyz * 2. - 1., w = texture(tWeave, vUv * (uCloth == 0 ? 26. : 34.)).xyz * 2. - 1.; k.xy = k.xy * (uCloth == 0 ? 1.35 : 1.) + w.xy * (uCloth == 0 ? .2 : .5); n = normalize(mat3(t * m, b * m, g) * normalize(k)); ao = texture(tOcc, vUv).r; }
  vec3 albedo = uTint; float rough = uCloth == 0 ? .4 : uCloth == 1 ? .32 : .85, f0 = uCloth == 1 ? .5 : .042; if (uMode == 1) albedo = vec3(.42);
  float s0 = shadowOf(tShadow, uShadowMatrix, vP + g * .1, uLightSize[0], .3), s1 = shadowOf(tShadow2, uShadowMatrix2, vP + g * .1, uLightSize[1], .3); vec3 c = ambient(n) * albedo * ao;
  for (int i = 0; i < LIGHTS; i++) { vec3 l = uLightDir[i]; float s = i == 0 ? s0 : i == 1 ? s1 : ao, nl = sat((dot(n, l) + .05) / 1.05), back = sat(-dot(n, l)) * .06; c += uLightColor[i] * (albedo * (nl * s + (uCloth == 0 ? back : 0.)) + spec(n, v, l, rough, uLightSize[i], f0) * s * PI * (uCloth == 2 ? .3 : .9)); }
  float rim = pow(1. - sat(dot(n, v)), 3.5); c += ambient(reflect(-v, n)) * (rim * (uCloth == 2 ? .10 : .32) + .03) * ao * mix(vec3(1.), albedo * 2., .5);
  if (uMode == 2) c = pow(n * .5 + .5, vec3(2.2)) * .9; oLight = vec4(0., 0., 0., 1.); oColor = vec4(clean(c), 1.); oSkin = vec4(0.);
}`;

/* ---------- Passes ---------- */

export const depthFragment = /* glsl */ `precision highp float; in vec3 vP; uniform mat4 uShadowMatrix; out vec4 o; void main() { o = vec4((uShadowMatrix * vec4(vP, 1.)).z, 0., 0., 1.); }`;

export const screenVertex = /* glsl */ `precision highp float; in vec3 position; out vec2 vUv; void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }`;

// Skin scattering: a separable blur whose width is fixed in centimetres, wider for red than for green and blue.
// It follows the surface (depth) and stops where skin stops.
export const scatterFragment = /* glsl */ `precision highp float; precision highp sampler2D;
in vec2 vUv; out vec4 o; uniform sampler2D tLight; uniform sampler2D tSkin; uniform sampler2D tDepth; uniform vec2 uStep; uniform vec2 uRange; uniform float uScale; uniform float uAmount;
float z(vec2 u) { float d = texture(tDepth, u).r; return uRange.x * uRange.y / (uRange.y - d * (uRange.y - uRange.x)); }
vec3 gauss(float v, float r) { vec3 f = vec3(1., .47, .27); vec3 q = r / (.001 + f); return exp(-(q * q) / (2. * v)) / (2. * 3.14159 * v); }
vec3 profile(float r) { return .100 * gauss(.0484, r) + .118 * gauss(.187, r) + .113 * gauss(.567, r) + .358 * gauss(1.99, r) + .078 * gauss(7.41, r); }
void main() {
  vec4 c = texture(tLight, vUv); float mask = texture(tSkin, vUv).a; if (mask < .02 || uAmount < .01) { o = c; return; }
  float depth = z(vUv); vec2 s = uStep * uScale * uAmount / depth; vec3 sum = vec3(0.), total = vec3(0.);
  for (int i = -10; i <= 10; i++) { float t = float(i) / 10., r = sign(t) * t * t * 3.; vec3 w = profile(r) * (i == 0 ? .012 : abs(t) * .2); vec2 u = vUv + s * r; vec3 k = texture(tLight, u).rgb; float far = clamp(abs(z(u) - depth) * 1.3 / max(uAmount, .2), 0., 1.), m = texture(tSkin, u).a; k = mix(c.rgb, k / max(m, .25), m * (1. - far)); sum += k * w; total += w; }
  o = vec4(sum / total, c.a);
}`;

export const finalFragment = /* glsl */ `precision highp float; precision highp int; precision highp sampler2D;
in vec2 vUv; out vec4 o; uniform sampler2D tLight; uniform sampler2D tColor; uniform sampler2D tSkin; uniform sampler2D tBloom; uniform float uExposure; uniform float uTime; uniform float uFade; uniform int uMode; uniform float uBloom; uniform vec3 uWarm;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// AgX (Troy Sobotka), the compact fit by Benjamin Wrensch: keeps bright skin from turning orange.
vec3 agx(vec3 c) { c = mat3(.842479, .0423283, .0423757, .0784336, .878469, .0784336, .0792237, .0791661, .879142) * c; c = clamp(log2(max(c, 1e-6)), -12.47393, 4.026069); c = (c + 12.47393) / 16.5; vec3 x = c * c, y = x * x; c = 15.5 * y * x - 40.14 * y * c + 31.96 * y - 6.868 * x * c + .4298 * x + .1191 * c - .00232;
  float l = dot(c, vec3(.2126, .7152, .0722)); c = pow(max(c, 0.), vec3(1.22)); c = mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, 1.28); return mat3(1.19687900512, -.0528968517574, -.0529716355144, -.0980208811401, 1.15190312990, -.0980434501171, -.0990297440797, -.0989611768448, 1.15107367264) * c; }
void main() {
  vec4 k = texture(tColor, vUv), s = texture(tSkin, vUv); vec3 light = texture(tLight, vUv).rgb; vec3 c = uMode == 3 ? light * .45 : light * s.rgb + k.rgb; if (uMode == 3 && s.a < .5) c = k.rgb * .5;
  float a = k.a; c /= max(a, .001); c += texture(tBloom, vUv).rgb * uBloom; c = uMode == 2 ? pow(clamp(c, 0., 1.), vec3(1. / 2.2)) : clamp(agx(c * uExposure * uWarm), 0., 1.);
  c += (hash(gl_FragCoord.xy + fract(uTime) * 61.) - .5) * .018; // Hair is thinner than a real head of it, so let what there is cover more of the page behind.
  a = 1. - pow(1. - a, 2.6); a *= smoothstep(0., uFade, vUv.y); o = vec4(clamp(c, 0., 1.) * a, a);
}`;

export const bloomFragment = /* glsl */ `precision highp float; precision highp sampler2D; in vec2 vUv; out vec4 o; uniform sampler2D tColor; uniform vec2 uStep; uniform float uCut;
void main() { vec3 c = vec3(0.); float w = 0.; for (int i = -6; i <= 6; i++) { float g = exp(-float(i * i) / 14.); vec3 k = texture(tColor, vUv + uStep * float(i)).rgb; if (uCut > .5) k = max(min(k, 12.) - 1.1, 0.); c += k * g; w += g; } o = vec4(c / w, 1.); }`;
