"""一封信 — an airmail envelope of thick laid paper, sealed with wax; it opens and a written page rises out of it.

The envelope is folded as real ones are: a back, two side flaps and a lower flap brought round over each other,
each a sheet with an edge that lifts a little and throws a thin shadow. A light lies in the pocket (`shines`)
and comes through the paper. The page is folded in three: it lies flat inside, and unfolds as it comes up
(`morph`), its handwriting with it.
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("letter", seed=9)
laid = dict(detail="paper", scale=0.8, bump=0.09, deep=0.5)
m.skin("paper", through=0.16, **laid)
m.skin("flap", through=0.16, **laid)
m.skin("lining", through=0.3, **laid)
m.skin("sheet", through=0.2, **laid)
m.skin("stripe", through=0.0, **laid)
m.skin("ink", detail="none")
m.skin("wax", detail="none", soft=0.08, coat=0.7, rough=0.35)
m.skin("petal", detail="vein", scale=0.3, bump=0.05, through=0.45, sheen=0.5)
m.skin("light", core=0.4)
m.shines("light", 0, power=17.0, ball=0.3)
env, page, flap = dict(group="env"), dict(group="page"), dict(group="flap")
rnd = random.Random(12)

W, H = 1.05, 1.4  # half its width, its height
MID, LOW = 0.7, 0.86  # where the side flaps meet, how high the lower one reaches


def front(x, y):
    """The front of the pocket: full in the middle, where a page and a light lie in it."""
    return 0.032 + 0.085 * math.cos(math.pi / 2 * clamp(x / W, -1, 1)) ** 0.8 * math.sin(math.pi * clamp((y + 0.2) / 1.75))


# ---- the back, its upper edge turned a little forward, and the lining inside
m.add(sheet(lambda u, v: (lerp(-W, W, u), H * v, -0.075 - 0.01 * smoothstep(0.8, 1.0, v)), 26, 20), "paper", sheet=0.014, taper=0, **env)
m.add(sheet(lambda u, v: (lerp(-W + 0.03, W - 0.03, u), 0.03 + (H - 0.05) * v, -0.062 - 0.01 * smoothstep(0.8, 1.0, v)), 24, 24), "lining", sheet=0.008, taper=0, **env)


def tongue(t, c=0.045):
    """How wide a pointed flap still is at t (0 its fold, 1 its point): straight sides, a round point."""
    return math.sqrt(max(0.0, (1 - t) * (1 - t + 2 * c) / (1 + 2 * c)))


def reach(v):
    """0–1 along a flap from its fold to its point, closer steps where the point rounds."""
    return 1 - (1 - v) ** 1.8


FOLD = 5  # the first rows go round the fold


def side(s):
    """A side flap: round the edge of the envelope, then in to the middle."""
    rows = []
    for j in range(FOLD):
        a = lerp(-1.2, 1.1, j / FOLD)
        rows.append([(s * (W - 0.012 + 0.04 * math.cos(a)), lerp(0.012, H - 0.012, i / 40), -0.012 + 0.042 * math.sin(a)) for i in range(41)])
    n = 32
    for j in range(n + 1):
        t = reach(j / n)
        x = lerp(W, -0.05, t)
        k = tongue(t)
        lo, hi = MID - (MID - 0.012) * k, MID + (H - 0.012 - MID) * k
        row = []
        for i in range(41):
            v = i / 40
            y = lerp(lo, hi, v) - 0.05 * math.sin(math.pi * t) * (2 * v - 1) * k * 0.6
            free = smoothstep(0.82, 1.0, v) * 0.016 * math.sin(math.pi * clamp(t * 0.9 + 0.05))
            row.append((s * x, y, front(x, y) + free + 0.002 * (1 - t) + (0.004 if s > 0 else -0.004) * smoothstep(0.75, 1.0, t)))
        rows.append(row)
    return grid(rows if s > 0 else [r[::-1] for r in rows])


for s in (-1, 1):
    m.add(side(s), "paper", sheet=0.013, taper=0.15, smooth=60, **env)


def low(x, y):
    """The lower flap lies over the side ones."""
    return front(x, y) + 0.018


# (its rows are the same share of its height at every x: the edges of the side flaps under it, which stop the light
# in the pocket, run along them, and the line between one layer and two comes out clean)
ts = [i / 400 for i in range(401)]
xs = [(W + 0.022) * tongue(t) - 0.05 * math.sin(math.pi * t) * tongue(t) for t in ts]
high = lambda x: LOW * float(np.interp(-abs(x), [-q for q in xs], ts))
across = [math.copysign((W + 0.022) * abs(q) ** 1.35, q) for q in (2 * i / 72 - 1 for i in range(73))]
rows = []
for j in range(FOLD):
    a = lerp(-1.2, 1.1, j / FOLD)
    rows.append([(x, 0.008 - 0.038 * math.cos(a), -0.008 + 0.05 * math.sin(a)) for x in across])
for j in range(33):
    f = j / 32
    row = []
    for x in across:
        y = f * high(x)
        lift = 0.02 * smoothstep(0.8, 1.0, f) * smoothstep(1.0, 0.75, abs(x) / W)
        row.append((x, y + 0.002 * f, low(x, y) + lift))
    rows.append(row)
m.add(grid(rows), "paper", sheet=0.014, taper=0.15, smooth=60, **env)
hem = [(x, 0.955 * high(x) - 0.012) for x in (lerp(-0.93, 0.93, i / 60) for i in range(61))]
m.add(tube([(x, y, low(x, y) + 0.022) for x, y in hem], 0.013, 8, flat=(1.0, 0.4)), "stripe", smooth=180, **env)

# ---- the airmail edge: slanted bars all round


def bar(edge, along, wide, z, slant=0.05, near=0.02, deep=0.085):
    """One bar beside an edge: edge(along, in) → x, y; it lies on the surface z(x, y)."""
    def fn(u, v):
        x, y = edge(along + (u - 0.5) * wide + slant * (v - 0.5), near + deep * v)
        return (x, y, z(x, y) + 0.011)
    return sheet(fn, 3, 3)


GAP = 0.148
for i in range(13):
    m.add(bar(lambda a, d: (a, d), (i - 6) * GAP, 0.082, low), "stripe" if i % 2 else "lining", sheet=0.006, taper=0.3, **env)
for s in (-1, 1):
    for i in range(7):
        m.add(bar(lambda a, d: (s * (W - d), a), 0.235 + i * GAP, 0.082, front, slant=0.05 * s), "stripe" if (i + (s > 0)) % 2 else "lining", sheet=0.006, taper=0.3, **env)

# ---- the big flap: its own paper outside, lining inside, bars along its fold
D = 0.88


def tri(grow, z, n=24, wide=44):
    rows = []
    for j in range(n + 1):
        t = reach(j / n)
        k = tongue(t, 0.06)
        row = []
        for i in range(wide + 1):
            q = 2 * i / wide - 1
            x = q * max(0.0, (W + 0.016) * k + 0.045 * math.sin(math.pi * t) * k - grow)
            y = -(grow * 0.4 + (D - grow * 1.75) * t)
            row.append((x, y, z + bow(x, y)))
        rows.append(row)
    return grid(rows)


def bow(x, y):
    """Thick paper is never flat: it bellies out a little, and its point turns up."""
    t = -y / D
    return 0.03 * math.sin(math.pi * clamp(t)) * (1 - 0.5 * (x / W) ** 2) - 0.02 * math.exp(-t / 0.025)


m.add(tri(0.0, 0.0), "flap", sheet=0.015, taper=0.15, smooth=60, **flap)
m.add(tri(0.055, -0.017), "lining", sheet=0.006, taper=0.3, smooth=60, **flap)
for i in range(13):
    x = (i - 6) * GAP
    m.add(bar(lambda a, d: (a, -d), x, 0.082, bow, slant=-0.05, near=0.03, deep=0.07), "stripe" if i % 2 else "lining", sheet=0.006, taper=0.3, **flap)

edge = []  # a painted line that follows the flap's edge
for j in range(1, 30):
    t = reach(j / 29)
    x = max(0.0, (W + 0.016) * tongue(t, 0.06) + 0.045 * math.sin(math.pi * t) * tongue(t, 0.06) - 0.06)
    edge.append((x, -(0.03 + (D - 0.085) * t)))
edge = [q for q in edge if q[1] < -0.12]
edge = [*edge, *[(-x, y) for x, y in reversed(edge[:-1] if edge[-1][0] < 1e-4 else edge)]]
m.add(tube([(x, y, bow(x, y) + 0.0085) for x, y in edge], 0.016, 8, flat=(1.0, 0.4)), "stripe", smooth=180, **flap)

# ---- the seal: a poured drop, a die pressed into it, a heart left standing
R = 0.185
prof = fillet([(0, 0.0), (R, 0.0), (R + 0.012, 0.018), (R - 0.004, 0.046), (0.142, 0.052), (0.128, 0.026), (0, 0.026)], [0, 0.008, 0.02, 0.022, 0.014, 0.012, 0], 6)
prof = [*prof[:-1], *[(0.115 * (1 - i / 5), 0.026) for i in range(6)]]
drop = lathe(prof, 72)
q = points(drop)
r, a = np.hypot(q[:, 0], q[:, 2]), np.arctan2(q[:, 0], q[:, 2])
k = 1 + np.where(r > 0.135, 0.055 * np.sin(3 * a + 0.7) + 0.04 * np.sin(5 * a + 2.1) + 0.02 * np.sin(8 * a), 0) * np.clip((r - 0.135) / 0.05, 0, 1)
q[:, 0] *= k
q[:, 2] *= k
put(drop, q)
SY = -0.71
tilt = math.degrees(math.atan2(bow(0, SY + 0.05) - bow(0, SY - 0.05), 0.1))
on = lambda z: move((0, SY, bow(0, SY) + 0.017)) @ turn((1, 0, 0), -tilt) @ move((0, 0, z))
up = turn((1, 0, 0), 90)
m.add(drop, "wax", smooth=70, frame=on(0) @ up, **flap)
m.add(torus(0.117, 0.0085, 56, 8), "wax", frame=on(0.027) @ up, **flap)
heart = [(0.0042 * 16 * math.sin(t) ** 3, 0.0042 * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)) + 0.008) for t in (math.pi * (0.1 + 0.83 * i / 22) for i in range(23))]
heart = [p[:2] for p in fillet([(*p, 0) for p in [*heart, *[(-x, y) for x, y in reversed(heart)]]], 0.01, 4, closed=True)]
m.add(extrude(heart, 0.026, 0.006, 3), "wax", frame=on(0.031), **flap)

# (what lies in the shade of the wax and of the heart, kept dark in print too)
rim = [(p[0], p[2]) for p in points(lathe([(R + 0.024, 0.0), (R + 0.024, 0.001)], 72))[:72]]
rim = [(x * (1 + w), z * (1 + w)) for x, z in rim for w in [0.055 * math.sin(3 * math.atan2(x, z) + 0.7) + 0.04 * math.sin(5 * math.atan2(x, z) + 2.1) + 0.02 * math.sin(8 * math.atan2(x, z))]]
m.add(extrude([(x, -z) for x, z in rim], 0.016, 0.006, 2), "ink", frame=on(0.001), **flap)
m.add(extrude([(x * 1.2, y * 1.2) for x, y in heart], 0.006, 0.002, 1), "ink", frame=on(0.027), **flap)

# ---- what shines in the pocket
m.add(sheet(lambda u, v: (0.7 * math.sin((u - 0.5) * math.pi * 0.98), 0.33 + 0.2 * (2 * v - 1) * math.cos((u - 0.5) * math.pi * 0.98), 0.004), 16, 6), "light", **env)

# ---- the page. y: 0 its foot, 1 its head
PW, TALL, FLAT = 0.87, 1.86, 1.3
FOOT = -0.42  # (open, its foot stays in the pocket while the page has risen)
CREASE = (1 / 3, 2 / 3)


def paper(x, y, o, lift=0.0):
    """The page's surface: o = 0 folded flat in the envelope, 1 standing open."""
    def at(x, y):
        if o < 0.5:
            return np.array([x * 0.985, 0.0 + FLAT * y, -0.016])
        zig = float(np.interp(y, (0, 1 / 3, 2 / 3, 1), (-0.018, -0.03, 0.095, -0.01)))
        for c, sgn in zip(CREASE, (1, -1)):  # a fold is a small round
            zig += sgn * 0.004 * math.exp(-(((y - c) / 0.012) ** 2))
        up = smoothstep(0.3, 1.0, y)
        curl = up * (0.10 * (x / PW) ** 2 - 0.02) + 0.09 * smoothstep(0.86, 1.06, y) ** 1.5 + 0.07 * smoothstep(0.55, 1.0, x / PW) * smoothstep(0.78, 1.0, y)
        return np.array([x * (1 - 0.03 * up), FOOT + TALL * y - 0.03 * up * (x / PW) ** 2, zig + curl])
    p = at(x, y)
    if lift:
        e = 1e-3
        n = np.cross(at(x + e, y) - at(x - e, y), at(x, y + e) - at(x, y - e))
        p = p + n / np.linalg.norm(n) * lift
    return tuple(p)


ys = sorted({*(i / 30 for i in range(31)), *(c + d for c in CREASE for d in (-0.022, -0.012, -0.006, 0.0, 0.006, 0.012, 0.022))})
leaves = [grid([[paper(lerp(-PW, PW, i / 28), y, o) for i in range(29)] for y in ys]) for o in (0, 1)]
grown = dict(begin=0.25, end=1.0)
m.add(leaves[0], "sheet", sheet=0.012, taper=0.2, smooth=180, morph=dict(ob=leaves[1], **grown), **page)


def scrawl(x0, x1, y, size=1.0, seed=0):
    """A line of joined-up hand that says nothing: words of loops, some tall, some hanging."""
    r = random.Random(seed)
    words, x = [], x0
    while x < x1 - 0.08:
        n = r.choice((2, 3, 4, 5, 6, 3, 4))
        pts, base = [], y + r.uniform(-0.008, 0.008)
        for k in range(n):
            tall = r.random()
            h = (0.135 if tall > 0.74 else 0.058) * size * r.uniform(0.9, 1.1)
            down = 0.055 * size if tall < 0.13 else 0.0
            w = r.uniform(0.05, 0.066) * size
            arch = tall < 0.42 and k  # an n between its loops
            for j in range(9):
                t = j / 9
                lift = math.sin(math.pi * t) ** 0.8 if arch else 0.5 - 0.5 * math.cos(TAU * t)
                pts.append((x + w * (t + (0 if arch else 0.27 * math.sin(TAU * t))) + 0.22 * h * lift, base + h * lift - down * math.sin(math.pi * clamp((t - 0.6) / 0.4))))
            x += w
        pts.append((x + 0.02 * size, base + 0.012))
        words.append(pts)
        x += 0.075 * size
        if x > x1:
            break
    return words


Y = lambda v: (v - FOOT) / TALL  # from the open page's own height to 0–1
hand = scrawl(-0.68, -0.18, 1.17, 1.1, 3)
for i, (end, sd) in enumerate(((0.66, 11), (0.5, 16), (0.7, 21), (0.6, 29), (0.68, 31), (-0.2, 38))):
    hand += scrawl(-0.68 + (0.1 if i == 0 else 0), end, 0.98 - 0.158 * i, 1.0, sd)
name = curve([(0.06, 0.03), (0.13, 0.17), (0.2, 0.2), (0.17, 0.06), (0.1, -0.02), (0.2, 0.04), (0.29, 0.1), (0.27, 0.02), (0.35, 0.08), (0.37, 0.015), (0.45, 0.1), (0.5, 0.19), (0.45, 0.16), (0.45, 0.02), (0.55, 0.055), (0.63, 0.09)], 5)
hand.append([tuple(p) for p in name])
hand.append([tuple(p) for p in curve([(0.62, -0.03), (0.4, -0.055), (0.14, -0.045), (0.3, -0.07), (0.52, -0.075)], 5)])


def written(o):
    out = []
    for w in hand:
        n = len(w)
        line = np.array([paper(x, Y(y), o, 0.0095) for x, y in w])
        out.append(tube(line, lambda t: 0.0122 * (0.75 + 0.25 * math.sin(math.pi * t) + 0.12 * math.sin(t * n * 0.9)), 6))
    return join(*out)


m.add(written(0), "ink", smooth=180, morph=dict(ob=written(1), **grown), **page)

# ---- petals that were pressed in it, drawn up by its rising


def petal(u, v):
    x = 2 * u - 1
    w = 0.062 * math.sin(math.pi * clamp(0.04 + 0.9 * v)) ** 0.7 * (0.75 + 0.5 * v)
    return (x * w, 0.17 * v - 0.08 - 0.02 * v**4 * math.exp(-((x / 0.2) ** 2)), 0.05 * v * v + 0.024 * x * x * v)


N = 24
for i in range(N):
    s = -1 if i % 2 else 1
    a = i / N
    x = s * rnd.uniform(1.3, 1.72)
    y = lerp(-0.8, 0.62, (a * 7.3) % 1) + rnd.uniform(-0.08, 0.08)
    if i % 5 == 0:
        x, y = s * rnd.uniform(1.25, 1.6), rnd.uniform(-1.5, -0.9)
    z = rnd.uniform(-0.05, 0.4) if s < 0 else rnd.uniform(-0.55, -0.05)  # (the eye stands to the right: these stay beside the page)
    k = rnd.uniform(0.75, 1.35)
    m.add(sheet(petal, 6, 9), "petal", at=(x, y, z), rot=(rnd.uniform(-70, 70), rnd.uniform(0, 360), rnd.uniform(0, 360)), scale=(k, k, k), sheet=0.007, taper=0.6, smooth=180, copy=a, aside=True, moves=[dict(kind="open", **{"from": 0}, scale=1, stagger=0.6, begin=0.4), dict(kind="bob", at=[0.05, 0.1, 0], period=7, stagger=1)], group="air")

m.finish(quick="--quick" in sys.argv)
