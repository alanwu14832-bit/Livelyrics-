"""霓虹招牌 — a round enamel sign with a neon thunderbolt, a neon ring and a crown of bulbs, hung from an iron bar.

The tubes are bent glass standing off the board: one length each, both ends going back into it through their
electrode caps. They light the board, the caps and the rim themselves (`shines`), so the sign is dark enamel
with light lying on it, not a flat dark disc.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("neon", seed=3)
m.skin("board", detail="plaster", scale=0.9, bump=0.012, coat=0.5, tone=0.04, rough=0.35, soft=0.1)
m.skin("face", detail="plaster", scale=0.9, bump=0.012, coat=0.6, tone=0.13, soft=0.12)
m.skin("rim", detail="none", rough=0.18)
m.skin("hot", core=1.0)
m.skin("cool", core=0.9)
m.skin("bulb", core=0.8)
m.skin("iron", detail="hammer", scale=0.5, bump=0.05, tone=0.16)
m.shines("hot", 0, power=5.0)
m.shines("cool", 1, power=12.0)
m.shines("bulb", 0, power=4.4)
sign = dict(group="sign")
flat = (90, 0, 0)  # a turned part faces the street

# ---- the board: a dished disc, a raised band for the bulbs, trims of bright metal
R = 1.42
pan = [(0, -0.12), (R - 0.1, -0.12), (R, -0.05), (R, 0.1), (R - 0.03, 0.14), (1.19, 0.14), (1.155, 0.11), (1.13, 0.035), (1.09, 0.02)]
pan = fillet(pan, [0, 0.05, 0.05, 0.03, 0.02, 0.02, 0.02, 0.02, 0], 4)
# (rings of points across the dish: the light of the tubes lies on it)
m.add(lathe([*pan, *[(1.09 * (1 - i / 26), 0.02) for i in range(1, 27)]], 128), "board", rot=flat, **sign)
for r, z, w in ((R - 0.012, 0.13, 0.024), (1.165, 0.135, 0.017)):
    m.add(torus(r, w, 128, 10), "rim", at=(0, 0, z), rot=flat, **sign)

# ---- the painted bolt, and the tube that follows it
BOLT = [(0.24, 0.9), (-0.5, -0.1), (-0.07, -0.1), (-0.25, -0.92), (0.52, 0.2), (0.08, 0.2)]


def grown(pts, d):
    """An outline moved outward by d (its corners stay corners)."""
    n = len(pts)
    out = []
    for i in range(n):
        a, b, c = (np.array(pts[(i + k) % n], float) for k in (-1, 0, 1))
        u, v = (b - a) / np.linalg.norm(b - a), (c - b) / np.linalg.norm(c - b)
        nu, nv = np.array([u[1], -u[0]]), np.array([v[1], -v[0]])
        q = nu + nv
        out.append(b + q * (d / max(0.35, (1 + float(nu @ nv)))))
    return [tuple(p) for p in out]


area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(BOLT, BOLT[1:] + BOLT[:1]))
side = 1 if area > 0 else -1
plate = extrude([p[:2] for p in fillet([(*p, 0) for p in grown(BOLT, side * 0.075)], 0.05, 5, closed=True)], 0.05, 0.014, 3)
m.add(dice(plate, 0.06), "face", at=(0, 0, 0.045), **sign)


def lamp(path, r, mat, stands, z):
    """One length of glass: its ends go back into the board through black caps, clips hold it in between."""
    p = [np.asarray(q, float) for q in path]
    a, b = p[0] - (p[1] - p[0]) / np.linalg.norm(p[1] - p[0]) * 0.02, p[-1] + (p[-1] - p[-2]) / np.linalg.norm(p[-1] - p[-2]) * 0.02
    down = lambda q: np.array([q[0], q[1], 0.03])
    whole = fillet([down(a), a, *p, b, down(b)], [0, 0.06] + [0] * len(p) + [0.06, 0], 6)
    m.add(tube(whole, r, 14), mat, **sign)
    for q in (a, b):
        m.add(lathe(fillet([(0, 0), (0.062, 0), (0.062, 0.02), (0.05, 0.03), (0.05, 0.085), (r + 0.004, 0.095)], [0, 0.006, 0.006, 0.004, 0.012, 0], 3), 24), "iron", at=(q[0], q[1], 0.02), rot=flat, **sign)
    for q in stands:
        m.add(tube([(q[0], q[1], 0.02), (q[0], q[1], z - r)], 0.014, 10), "rim", **sign)
        m.add(lathe([(0, 0), (0.04, 0), (0.034, 0.014), (0, 0.016)], 20), "rim", at=(q[0], q[1], 0.02 if math.hypot(q[0], q[1]) > 0.9 else 0.07), rot=flat, **sign)


Z = 0.168  # (close to its painted bolt: seen from the side they stay one thing)
corners = [np.array((*p, Z)) for p in BOLT]
start = (corners[4] + corners[5]) / 2  # it begins and ends on the short step at its right
gap = np.array([0.05, 0, 0])
line = fillet([start - gap, corners[5], corners[0], corners[1], corners[2], corners[3], corners[4], start + gap], 0.055, 6)
mids = [lerp(BOLT[0][0], BOLT[1][0], 0.5), lerp(BOLT[0][1], BOLT[1][1], 0.5)], [lerp(BOLT[2][0], BOLT[3][0], 0.45), lerp(BOLT[2][1], BOLT[3][1], 0.45)], [lerp(BOLT[3][0], BOLT[4][0], 0.55), lerp(BOLT[3][1], BOLT[4][1], 0.55)], [lerp(BOLT[5][0], BOLT[0][0], 0.6), lerp(BOLT[5][1], BOLT[0][1], 0.6)]
lamp(line, 0.036, "hot", mids, Z)
RING = 0.985
arc = lambda d: (math.sin(d * RAD) * RING, math.cos(d * RAD) * RING, 0.14)
lamp([arc(184 + 352 * i / 120) for i in range(121)], 0.03, "cool", [arc(d)[:2] for d in (230, 280, 330, 20, 70, 120)], 0.14)

# ---- the bulbs: a crown of little globes in brass cups, brighter as the chorus opens
N = 26
for i in range(N):
    a = (i + 0.5) / N * 360
    x, y = math.sin(a * RAD) * 1.29, math.cos(a * RAD) * 1.29
    m.add(lathe(fillet([(0.0, 0.0), (0.066, 0.0), (0.066, 0.016), (0.046, 0.022), (0.044, 0.045), (0.036, 0.05)], [0, 0.005, 0.005, 0.004, 0.006, 0], 2), 20), "rim", at=(x, y, 0.138), rot=flat, **sign)
    globe = lathe([(0.026, 0.0), (0.032, 0.02), (0.05, 0.05), (0.0545, 0.075), (0.05, 0.1), (0.034, 0.122), (0.0, 0.13)], 18)
    m.add(globe, "bulb", at=(x, y, 0.178), rot=flat, moves={"kind": "open", "from": 0.72, "scale": 1.12, "stagger": 0.6}, copy=i / N, smooth=180, **sign)

# ---- what it hangs from: a bar with caps, two shackles, the box that feeds the tubes and its cable
BAR = 1.72
for s in (-1, 1):
    x = 0.62 * s
    y0 = math.sqrt(R * R - x * x) - 0.03
    m.add(box(0.15, 0.1, 0.13, 0.02), "iron", at=(x, y0, 0.0), rot=(0, 0, -math.degrees(math.asin(x / R))), **sign)
    loop = [(0.055 * math.sin(t), 0.055 * math.cos(t)) for t in (math.pi * i / 10 for i in range(-10, 11))]
    m.add(tube([(x + 0.0, y0 + 0.02, 0.0), (x, BAR - 0.02, 0.0)], 0.03, 12), "rim", **sign)
    m.add(torus(0.085, 0.026, 32, 10), "rim", at=(x, BAR, 0), rot=(0, 0, 90), **sign)
bar = dict(at=(0, 1.85 + BAR, 0))
m.add(tube([(-1.12, 0, 0), (0, 0, 0), (1.12, 0, 0)], 0.055, 20), "iron", **bar)
for s in (-1, 1):
    m.add(sphere(0.082, 24, 14), "iron", at=(1.14 * s, 1.85 + BAR, 0))
m.add(box(0.5, 0.2, 0.2, 0.035, 4), "iron", at=(0, 1.85 + BAR + 0.13, -0.02))
for i in range(5):  # its cooling slots
    m.add(box(0.3, 0.012, 0.02, 0.004, 2), "board", at=(0, 1.85 + BAR + 0.09 + i * 0.026, 0.078))
m.add(tube(curve([(0.25, 1.85 + BAR + 0.1, -0.02), (0.36, 1.85 + BAR + 0.02, -0.06), (0.36, 1.85 + BAR - 0.2, -0.12), (0.22, 1.85 + 1.3, -0.14)], 6), 0.02, 8), "iron")

m.finish(quick="--quick" in sys.argv)
