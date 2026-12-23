"""Puffer jacket, step 3: the V-neck tee, one sheet of jersey on the torso.
    python jacket_03_tee.py <jacket work folder>"""
import sys, time
import numpy as np, torch
from jacket_common import *
ROOT = sys.argv[1]
D = np.load(f"{ROOT}/work/form.npz")
body = Field(np.minimum(D["torso"], D["body"]), D["lo"], D["hi"])
T0 = torch.tensor(D["T"], device=dev)
S = slice
BAND = 1.9


def dist(X, sa, sb, rest, k, mode=0):
    d = X[sb] - X[sa]; l = d.norm(dim=-1, keepdim=True).clamp_min(1e-7); c = l - rest
    if mode: c = c.clamp_min(0)
    m = d * (0.5 * k * c / l)
    X[sa] = X[sa] + m; X[sb] = X[sb] - m


def bend(X, k, st):
    for ax in (0, 1):
        Y = X.transpose(0, ax); C = Y[st:-st] - 0.5 * (Y[2 * st:] + Y[:-2 * st]); G = torch.zeros_like(Y)
        G[st:-st] -= C; G[2 * st:] += 0.5 * C; G[:-2 * st] += 0.5 * C
        X += (G * 0.5 * k).transpose(0, ax)


def level(l, X, steps, dt):
    k = 2 ** l; nu, nv = 256 * k + 1, 128 * k + 1
    J = up(T0, (nu, nv))
    X = J.clone() if X is None else up(X, (nu, nv))
    X = X + 0.01 / k * torch.randn_like(X)
    ru = (J[1:] - J[:-1]).norm(dim=-1, keepdim=True); rv = (J[:, 1:] - J[:, :-1]).norm(dim=-1, keepdim=True)
    av = torch.zeros(nu, nv, device=dev); av[:, 1:] = rv[..., 0].cumsum(1)
    n1 = noise3(J, 7.0, 5); n2 = noise3(J, 2.2, 6)
    off = torch.sigmoid((av - BAND) / 0.4)
    eu = (off * (0.030 + 0.022 * n1 + 0.012 * n2) - (1 - off) * 0.004)[..., None]
    ev = (off * (0.026 + 0.018 * n1))[..., None]
    ru = ru * (1 + 0.5 * (eu[1:] + eu[:-1])); rv = rv * (1 + 0.5 * (ev[:, 1:] + ev[:, :-1]))
    rd = (0.5 * (ru[:, 1:] + ru[:, :-1])).square().add((0.5 * (rv[1:] + rv[:-1])).square()).sqrt()
    V = torch.zeros_like(X); keep = (1.6 * off + 420 * (1 - off))[..., None]
    for it in range(steps):
        A = torch.zeros_like(X); A[..., 1] = -110; A += keep * (J - X)
        V = (V + A * dt) * 0.985
        X0 = X.clone(); X = X + V * dt
        for c in (0, 1):
            dist(X, (S(c, -1, 2), S(None, -1)), (S(c + 1, None, 2), S(1, None)), rd[c::2], 0.3)
            dist(X, (S(c, -1, 2), S(1, None)), (S(c + 1, None, 2), S(None, -1)), rd[c::2], 0.3)
        bend(X, 0.25, 1); bend(X, 0.35, 2)
        if l: bend(X, 0.3, 3 * k // 2)
        for c in (0, 1):
            dist(X, (S(c, -1, 2),), (S(c + 1, None, 2),), ru[c::2], 1.0)
            dist(X, (S(None), S(c, -1, 2)), (S(None), S(c + 1, None, 2)), rv[:, c::2], 1.0)
        m = 0.5 * (X[0] + X[-1]); X[0] = m; X[-1] = m
        d, g = body(X)
        pen = (0.20 - d).clamp_min(0)[..., None]; X = X + pen * g
        top = (d - 0.62).clamp_min(0)[..., None]; X = X - 0.3 * top * g          # the jacket lies on it
        f = (pen > 0).float() * 0.5; dx = X - X0
        X = X - f * (dx - (dx * g).sum(-1, keepdim=True) * g)
        V = (X - X0) / dt
    d, _ = body(X)
    print(f"tee level {l}: distance to body {d.min().item():.2f}..{d.max().item():.2f}")
    return X, J, av


X, J, av = level(0, None, 700, 1 / 400)
X, J, av = level(1, X, 500, 1 / 700)
X, J, av = level(2, X, 400, 1 / 1100)
np.savez(f"{ROOT}/work/tee.npz", X=X.cpu().numpy(), J=J.cpu().numpy(), av=av.cpu().numpy())
