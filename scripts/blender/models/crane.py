"""紙鶴 — the paper crane every child in East Asia can fold, on the wing, its flock behind.

A true orizuru: the small body between two broad wings, its humped back drawn open when the wings were
pulled down, the neck and the tail two legs of the same square folded thin, the head one last small fold.
Every part is paper in two layers; each wing hangs on a line inside the body, so its root stays hidden.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("crane", seed=6)
m.skin("paper", detail="paper", scale=0.8, bump=0.09, through=0.3, deep=0.5)
m.skin("shade", detail="paper", scale=0.8, bump=0.09, through=0.3, deep=0.5)
m.skin("flock", detail="paper", scale=0.8, bump=0.09, through=0.3, deep=0.5)

HINGE = 0.17  # the height of the line the wings turn on (the groups' own place in the library)
HALF, HUMP, KEEL, BROAD = 0.56, 0.47, -0.36, 0.25  # the body: half its length, its back, its lowest point, half its breadth
SPAN, ROOT = 1.62, 0.55  # a wing's length, half its width where it leaves the body


def steps(marks, n, soft=0.012):
    """Even steps between the creases, and two more close to each: a fold is a small round, not a line."""
    out = [marks[0]]
    for a, b in zip(marks, marks[1:]):
        out += [a + soft * 0.35, *(lerp(a + soft * 1.6, b - soft * 1.6, i / n) for i in range(n + 1)), b - soft * 0.35]
    return out + [marks[-1]]


def body(n, k):
    """Four ridges running to the neck and the tail; between them flat fields, a little full."""
    rows, tip = [], []
    for s in steps((-1.0, 0.0, 1.0), n, 0.016):
        e = 0.03 + 0.97 * (1 - abs(s))
        corner = [(lerp(HINGE, HUMP, e), 0.0), (HINGE, BROAD * e), (lerp(HINGE, KEEL, e), 0.0), (HINGE, -BROAD * e)]
        row = []
        for i in range(4):
            (y0, z0), (y1, z1) = corner[i], corner[(i + 1) % 4]
            ny, nz = z1 - z0, y0 - y1
            ln = math.hypot(ny, nz)
            for q in [0.02, *((j + 0.5) / k for j in range(k)), 0.98]:
                full = 0.012 * math.sin(math.pi * q) * math.sin(math.pi * abs(s)) + 0.004
                tip.append(0.0 if i in (0, 3) else 0.55 * ((q if i == 1 else 1 - q) * e) ** 1.5)
                row.append((s * HALF, lerp(y0, y1, q) + ny / ln * -full * -1, lerp(z0, z1, q) + nz / ln * full))
        rows.append(row)
    return grid(rows, closed_u=True, tip=tip)


def side_flap(sgn, end, n):
    """The outer layer below a wing: from the ridge down, two of them meeting in the middle."""

    def at(u, v):
        s = end * (0.012 + 0.86 * u)
        e = 1 - abs(s)
        q = 0.02 + v * (0.03 + 0.87 * (1 - u))  # (its free edge runs from the ridge's end to the keel)
        out = 0.012 + 0.022 * v**2 * (1 - u) + 0.014 * (1 - u) ** 4 * v
        y0, z0, y1 = HINGE, BROAD * e, lerp(HINGE, KEEL, e)
        ny, nz = -z0, y0 - y1
        ln = max(1e-6, math.hypot(ny, nz))
        return s * HALF, lerp(y0, y1, q) + ny / ln * out, sgn * (z0 * (1 - q) + nz / ln * out)

    return sheet(at, n, n, tip=lambda u, v: 0.55 * (v * (1 - u)) ** 1.5)


def leg(axis, width, gap, n, tip0=0.0, tip1=1.0, back=1):
    """Neck, tail, beak: a long narrow leg folded in half along its outer edge. axis(t) → x, y; `back` = the side its fold is on."""
    us = steps((0.0, 0.5, 1.0), 3, 0.03)
    rows = []
    for j in range(n + 1):
        t = j / n
        p, q = np.array(axis(max(0.0, t - 0.01))), np.array(axis(min(1.0, t + 0.01)))
        d = (q - p) / np.linalg.norm(q - p)
        side = np.array([-d[1], d[0]]) * back
        c, w, g = np.array(axis(t)), width(t), gap(t)
        row = []
        for u in us:
            a = abs(2 * u - 1)
            x, y = c + side * w * (0.5 - a)
            z = (0.004 + g * a**0.8 + 0.10 * w * math.sin(math.pi * a)) * (1 if u > 0.5 else -1 if u < 0.5 else 0)
            row.append((x, y, z))
        rows.append(row)
    return grid(rows, tip=np.repeat([lerp(tip0, tip1, (j / n) ** 1.3) for j in range(n + 1)], len(us)))


# where a wing's middle runs, out from the hinge: level until it has left the body's ridge (so that no flap of
# it bares what the light has never reached), then up, and curling over
N = 60
line = [(0.0, 0.0)]
for j in range(N):
    x = (j + 0.5) / N
    a = math.radians(lerp(3, lerp(40, 6, x**1.3), smoothstep(0.10, 0.27, x)))
    line.append((line[-1][0] + math.cos(a) * SPAN / N, line[-1][1] + math.sin(a) * SPAN / N))


def wing(q, t, out=0.0, inset=0.0):
    k = clamp(t) * N
    j = min(N - 1, int(k))
    (z0, y0), (z1, y1) = line[j], line[j + 1]
    z, y = lerp(z0, z1, k - j), lerp(y0, y1, k - j)
    ln = math.hypot(z1 - z0, y1 - y0)
    nz, ny = -(y1 - y0) / ln, (z1 - z0) / ln
    half = max(0.004, ROOT * (1 - t) + 0.014 - inset)
    e = abs(q)
    # a roof over its middle crease, each half a little hollow; toward its end the edges hang
    h = 0.24 * half * (1 - e) * smoothstep(0.08, 0.34, t) + 0.035 * half * math.sin(math.pi * e) + out
    # (swept toward the tail a little, as the hand that pulls the wings leaves them)
    return q * half + 0.10 * t**2, y + ny * h, 0.02 + z + nz * h


def wing_top(n, nt):
    qs, ts = steps((-1.0, 0.0, 1.0), n, 0.02), [j / nt for j in range(nt + 1)]
    return grid([[wing(q, t) for q in qs] for t in ts], tip=np.repeat([t**1.6 for t in ts], len(qs)))


def wing_under(end, n, nt):
    """The other half of the double layer: two flaps folded in, meeting under the crease."""

    def at(u, v):
        t = 0.985 * v
        return wing(end * (0.03 + 0.97 * u), t, out=-0.014 - 0.030 * (1 - u) ** 3 * (1 - t), inset=0.020)

    return sheet(at, n, nt)


neck = lambda t: (-0.28 - 0.86 * t - 0.03 * math.sin(math.pi * t), 0.02 + 1.20 * t)
tail = lambda t: (0.28 + 1.10 * t + 0.03 * math.sin(math.pi * t), 0.02 + 1.12 * t)
paper = dict(sheet=0.013, taper=0.25, smooth=180)
bird = dict(group="bird", **paper)
m.add(body(16, 9), "paper", **bird)
for a in (1, -1):
    for b in (1, -1):
        m.add(side_flap(a, b, 12), "paper", **bird)
m.add(leg(neck, lambda t: lerp(0.235, 0.078, t**0.9) * smoothstep(-0.12, 0.16, t), lambda t: lerp(0.050, 0.018, t), 24, back=1), "paper", **bird)
m.add(leg(tail, lambda t: lerp(0.235, 0.008, t) * smoothstep(-0.12, 0.16, t), lambda t: lerp(0.050, 0.004, t), 24, back=-1), "paper", **bird)
# the head: the neck's end folded over, outside it
top = np.array(neck(1.0))
beak = lambda t: tuple(top + np.array([0.045, 0.012]) + np.array([-0.46, -0.215]) * t)
m.add(leg(beak, lambda t: lerp(0.145, 0.008, t), lambda t: lerp(0.042, 0.004, t), 12, back=-1), "shade", **bird)

for g, s in (("left", 1), ("right", -1)):
    w = dict(group=g, scale=(1, 1, s), **paper)
    m.add(wing_top(9, 26), "paper", **w)
    for end in (1, -1):
        m.add(wing_under(end, 8, 20), "shade", **w)

# ---- the flock: the same crane, folded with fewer steps
# (placed as the camera sees them: to its right, how high, how far behind the first)
YAW = math.radians(-36)
for i, (right, high, back, k) in enumerate([(0.95, 1.95, 4.4, 0.36), (0.05, 1.75, 8.4, 0.38), (1.5, 1.6, 11.0, 0.40)]):
    at = (math.cos(YAW) * right - math.sin(YAW) * back, high, -math.sin(YAW) * right - math.cos(YAW) * back)
    f = placed(at, (0, 14 * i - 16, 8), (k, k, k))
    far = dict(aside=True, **paper)
    m.add(body(3, 2), "flock", frame=f, **far)
    m.add(leg(neck, lambda t: lerp(0.27, 0.10, t), lambda t: 0.04, 5, back=1), "flock", frame=f, **far)
    m.add(leg(tail, lambda t: lerp(0.27, 0.008, t), lambda t: 0.03, 5, back=-1), "flock", frame=f, **far)
    m.add(leg(beak, lambda t: lerp(0.165, 0.008, t), lambda t: 0.03, 3, back=-1), "flock", frame=f, **far)
    for s in (1, -1):
        m.add(wing_top(2, 8), "flock", frame=f @ move((0, HINGE, 0)) @ size((1, 1, s)), moves=dict(kind="sway", axis=[1, 0, 0], amount=12, period=3 + 0.4 * i), **far)

m.finish(quick="--quick" in sys.argv)
