"""Shared bits for the jacket scripts: grids, distance field sampling, noise."""
import numpy as np, torch
import torch.nn.functional as F
dev = "cuda"


def quads(nu, nv, base=0):
    i = np.arange(nu * nv).reshape(nu, nv) + base
    return np.stack([i[:-1, :-1], i[:-1, 1:], i[1:, 1:], i[1:, :-1]], -1).reshape(-1, 4)


class Field:
    """signed distance and its gradient on the GPU"""
    def __init__(s, vol, lo, hi):
        n = vol.shape
        vox = (np.array(hi) - np.array(lo)) / (np.array(n) - 1)
        g = np.stack(np.gradient(vol, *vox), 0)
        s.t = torch.tensor(np.concatenate([vol[None], g]), dtype=torch.float32, device=dev)[None]
        s.lo = torch.tensor(np.array(lo), dtype=torch.float32, device=dev)
        s.d = torch.tensor(np.array(hi) - np.array(lo), dtype=torch.float32, device=dev)

    def __call__(s, p):
        g = ((p - s.lo) / s.d * 2 - 1).flip(-1).reshape(1, -1, 1, 1, 3)
        r = F.grid_sample(s.t, g, align_corners=True, padding_mode="border").reshape(4, -1).T
        r = r.reshape(*p.shape[:-1], 4)
        n = r[..., 1:]
        return r[..., 0], n / n.norm(dim=-1, keepdim=True).clamp_min(1e-6)


def up(t, size, mode="bicubic"):
    """resample a (nu, nv, c) or (L, nu, nv, c) grid"""
    q = t if t.dim() == 4 else t[None]
    r = F.interpolate(q.permute(0, 3, 1, 2), size=size, mode=mode, align_corners=True).permute(0, 2, 3, 1)
    return (r if t.dim() == 4 else r[0]).contiguous()


def noise3(p, scale, seed=0, octaves=2):
    """smooth value noise in space, about -1..1; p in cm"""
    g = torch.Generator(device=dev).manual_seed(seed)
    out = 0
    amp = 1.0
    for o in range(octaves):
        n = 48
        lat = torch.rand((1, 1, n, n, n), generator=g, device=dev) * 2 - 1
        q = (p / (scale / 2 ** o) / n + 0.5) % 1.0 * 2 - 1
        out = out + amp * F.grid_sample(lat, q.reshape(1, -1, 1, 1, 3), align_corners=True, padding_mode="border").reshape(p.shape[:-1])
        amp *= 0.5
    return out


def normals(X):
    """vertex normals of (.., nu, nv, 3) grids"""
    du = torch.empty_like(X); dv = torch.empty_like(X)
    du[..., 1:-1, :, :] = X[..., 2:, :, :] - X[..., :-2, :, :]
    du[..., 0, :, :] = X[..., 1, :, :] - X[..., 0, :, :]; du[..., -1, :, :] = X[..., -1, :, :] - X[..., -2, :, :]
    dv[..., 1:-1, :] = X[..., 2:, :] - X[..., :-2, :]
    dv[..., 0, :] = X[..., 1, :] - X[..., 0, :]; dv[..., -1, :] = X[..., -1, :] - X[..., -2, :]
    n = torch.cross(du, dv, dim=-1)
    return n / n.norm(dim=-1, keepdim=True).clamp_min(1e-9)


def smooth_grid(t, it=1):
    """light 1-2-1 blur of (.., nu, nv, c)"""
    for _ in range(it):
        a = t.clone()
        a[..., 1:-1, :, :] = 0.25 * t[..., :-2, :, :] + 0.5 * t[..., 1:-1, :, :] + 0.25 * t[..., 2:, :, :]
        b = a.clone()
        b[..., 1:-1, :] = 0.25 * a[..., :-2, :] + 0.5 * a[..., 1:-1, :] + 0.25 * a[..., 2:, :]
        t = b
    return t
