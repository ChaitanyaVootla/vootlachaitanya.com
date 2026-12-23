"""Small off-screen rasteriser on top of moderngl: draws triangles with per-corner attributes into float images."""
import numpy as np, moderngl
_ctx = None
def ctx():
    global _ctx
    if _ctx is None: _ctx = moderngl.create_standalone_context(require=330)
    return _ctx

def draw(clip, attrs, size, cull=False):
    """clip: (T*3,4) clip-space corners; attrs: (T*3,K) with K<=8; size: (W,H). Returns (H,W,K) float32 and a coverage mask. Row 0 is the top."""
    c = ctx(); W, H = size; K = attrs.shape[1]; pad = np.zeros((len(attrs), 8), np.float32); pad[:, :K] = attrs
    prog = c.program(vertex_shader="""#version 330
in vec4 p; in vec4 a; in vec4 b; out vec4 va; out vec4 vb; void main(){ gl_Position=p; va=a; vb=b; }""",
        fragment_shader="""#version 330
in vec4 va; in vec4 vb; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; layout(location=2) out vec4 o2;
void main(){ o0=va; o1=vb; o2=vec4(1.); }""")
    vb = c.buffer(np.hstack([clip.astype(np.float32), pad]).astype(np.float32).tobytes())
    vao = c.vertex_array(prog, [(vb, "4f 4f 4f", "p", "a", "b")])
    tex = [c.texture((W, H), 4, dtype="f4") for _ in range(3)]
    fbo = c.framebuffer(tex, c.depth_renderbuffer((W, H))); fbo.use(); fbo.clear(0, 0, 0, 0, depth=1.0)
    c.enable(moderngl.DEPTH_TEST)
    if cull: c.enable(moderngl.CULL_FACE)
    else: c.disable(moderngl.CULL_FACE)
    vao.render(moderngl.TRIANGLES)
    im = [np.frombuffer(t.read(), np.float32).reshape(H, W, 4)[::-1].copy() for t in tex]
    for o in (*tex, fbo, vao, vb, prog): o.release()
    return np.concatenate(im[:2], -1)[..., :K], im[2][..., 0] > .5

def tris(quads):
    """Quads (with -1 padding for triangles) to triangles, plus the quad each came from."""
    a = quads[:, [0, 1, 2]]; ok = quads[:, 3] >= 0; b = quads[ok][:, [0, 2, 3]]
    return np.concatenate([a, b]), np.concatenate([np.arange(len(quads)), np.nonzero(ok)[0]])

def normals(v, t):
    n = np.zeros_like(v); f = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    for i in range(3): np.add.at(n, t[:, i], f)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-9)

def persp(v, R, T, f, W, H, cx=None, cy=None):
    """Model units to clip space. Camera looks down -Z after v*R'+T; f in pixels. Returns clip coords and pixel coords (y down)."""
    p = v @ R.T + T; cx = W / 2 if cx is None else cx; cy = H / 2 if cy is None else cy
    z = -p[:, 2]; x = f * p[:, 0] / z + cx; y = cy - f * p[:, 1] / z
    n, fa = max(z.min() * .9, .1), z.max() * 1.1
    clip = np.stack([(2 * x / W - 1) * z, (1 - 2 * y / H) * z, (fa + n) / (fa - n) * z - 2 * fa * n / (fa - n), z], 1)
    return clip, np.stack([x, y, z], 1)
