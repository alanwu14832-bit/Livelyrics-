"""綻放的花 — a peony that is a loose cup of petals in the verse and lies open in the chorus.

Every petal is a thin sheet hinged at its foot. Opening is two things at once: the petal swings out on
its hinge (a move of the rig's kind) and its edge uncurls (a morph between two shapes of the same sheet).
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403
from mathutils.bvhtree import BVHTree  # noqa: E402

m = Model("peony", seed=11)
# (their rims are paler than their feet: `tip` is how far a petal's paint has faded, see `pale`)
m.skin("petal", detail="vein", scale=1.0, bump=0.045, sheen=0.5, through=0.42, deep=0.6, tone=0.62, tip="ink", tipTone=1.0)
m.skin("inner", detail="vein", scale=1.0, bump=0.045, sheen=0.5, through=0.46, deep=0.6, tone=0.66, tip="ink", tipTone=1.0)
m.skin("green", detail="vein", scale=0.7, bump=0.16, coat=0.25, through=0.18)
m.skin("stamen", detail="none", sheen=0.3)

GOLDEN = math.pi * (3 - math.sqrt(5))
NU, NV = 22, 15


def petal(length, width, lean, bend, cup, ruffle, seed, point=0.0, flare=0.0, roll=0.0):
    """A petal standing at its foot, facing +z: it leaves at `lean` from upright and has turned by `bend` at its edge (radians).
    `roll` lifts one side over the next petal's and tucks the other under (as a pinwheel lies)."""
    rnd = random.Random(seed)
    ph = [rnd.uniform(0, 6.28) for _ in range(6)]
    fr = [rnd.uniform(2.0, 3.2), rnd.uniform(4.4, 6.2), rnd.uniform(7.0, 9.5)]
    notch, twist, n = rnd.uniform(0.02, 0.09), rnd.uniform(-0.18, 0.18), 48
    line = [(0.0, 0.0)]
    for j in range(n):
        a = lean + bend * ((j + 0.5) / n) ** 1.35
        z, y = line[-1]
        line.append((z + math.sin(a) * length / n, y + math.cos(a) * length / n))

    def at(u, v):
        # (its outline is round: a superellipse, gone round in even steps, so that the top runs into the sides without a corner)
        th = (2 * u - 1) * math.pi / 2
        u = math.copysign(abs(math.sin(th)) ** 0.8, th)
        a = lean + bend * v**1.35
        half = width * (0.16 + 0.84 * math.sin(min(1.0, v * 1.12) * math.pi * 0.56) ** 1.25) * (1 - point * v**3)
        top = 1 - 0.46 * (1 - max(0.0, math.cos(th)) ** 0.8) - notch * math.exp(-((u - 0.12) ** 2) / 0.02) - 0.03 * math.sin(fr[1] * u + ph[0])
        w = v * top
        k = w * n
        j = min(n - 1, int(k))
        z, y = lerp(line[j][0], line[j + 1][0], k - j), lerp(line[j][1], line[j + 1][1], k - j)
        edge = max(v**3, 0.65 * abs(u) ** 4 * v)
        wave = ruffle * edge * (0.6 * math.sin(fr[0] * u * 2 + ph[1]) + 0.35 * math.sin(fr[1] * u * 1.6 + ph[2] + v * 3) + 0.16 * math.sin(fr[2] * u * 1.6 + ph[3]))
        # a petal is a bowl: its sides stand toward the heart of the flower
        d = -cup * u * u * half * (0.5 + 0.7 * v) + wave + twist * u * v * half * 0.5 + flare * v**4 * (1 - 0.5 * u * u) + roll * u * half
        return (u * half * (1 - 0.12 * cup * u * u), y - math.sin(a) * d, z + math.cos(a) * d)

    return at


# count, length, width, foot's distance, height · in the cup: lean, bend, cup · open: lean, bend, cup, ruffle   (inside → outside)
RINGS = [
    (6, 0.56, 0.22, 0.12, 0.03, 0.10, -0.75, 0.72, 0.52, -0.50, 0.60, 0.05),
    (7, 0.72, 0.29, 0.14, 0.02, 0.18, -0.80, 0.70, 0.64, -0.46, 0.56, 0.06),
    (8, 0.90, 0.37, 0.15, 0.00, 0.26, -0.82, 0.66, 0.78, -0.34, 0.50, 0.075),
    (9, 1.06, 0.45, 0.16, -0.02, 0.34, -0.80, 0.62, 0.92, -0.14, 0.42, 0.09),
    (9, 1.18, 0.53, 0.17, -0.05, 0.42, -0.74, 0.58, 1.08, 0.10, 0.34, 0.10),
    (9, 1.28, 0.60, 0.18, -0.08, 0.50, -0.66, 0.54, 1.24, 0.34, 0.27, 0.105),
    (8, 1.34, 0.64, 0.18, -0.11, 0.62, -0.50, 0.50, 1.44, 0.48, 0.20, 0.11),
]


def pale(u, v):
    """Deep at its foot, faded where the sun was: the rim, and a little of the sides."""
    u = abs(math.sin((2 * u - 1) * math.pi / 2)) ** 0.8
    return clamp(0.12 * v**2.6 + 0.22 * smoothstep(0.88, 1.0, v) + 0.12 * smoothstep(0.84, 1.0, u) * v)


def spread(fn, nu, nv, frame):
    """The upper part of a petal as triangles in the flower's frame: what must not run through its neighbours."""
    g = np.array([[fn(i / nu, 0.4 + 0.6 * j / nv) for i in range(nu + 1)] for j in range(nv + 1)])
    p = g.reshape(-1, 3) @ frame[:3, :3].T + frame[:3, 3]
    f = [(j * (nu + 1) + i, j * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i) for j in range(nv) for i in range(nu)]
    return BVHTree.FromPolygons([tuple(q) for q in p], f)


placed_shut, placed_wide, through = [], [], 0
n = 0
for r, (count, length, width, foot, lift, lean0, bend0, cup0, lean1, bend1, cup1, ruffle) in enumerate(RINGS):
    for i in range(count):
        # of thirty petals that could grow here, the one that runs through its neighbours the least
        best = None
        for _ in range(30):
            yaw = (i / count * TAU + r * GOLDEN + random.uniform(-0.12, 0.12)) / RAD
            ln, wd = length * random.uniform(0.93, 1.06), width * random.uniform(0.92, 1.07)
            l0, l1 = lean0 + random.uniform(-0.05, 0.05), lean1 + random.uniform(-0.09, 0.09)
            b0, b1 = bend0 + random.uniform(-0.08, 0.08), bend1 + random.uniform(-0.14, 0.14)
            ru, ro, seed = ruffle * random.uniform(0.7, 1.25), random.uniform(0.12, 0.24), random.randrange(10**6)
            f0, f1 = petal(ln, wd, l0, b0, cup0, ru * 0.55, seed, roll=ro), petal(ln, wd, l0, b1, cup1, ru, seed, roll=ro)
            swing = (l1 - l0) / RAD
            base = turn((0, 1, 0), yaw) @ move((0, lift + random.uniform(-0.01, 0.01), foot))
            t0, t1 = spread(f0, 14, 8, base), spread(f1, 14, 8, base @ turn((1, 0, 0), swing))
            cost = sum(len(t1.overlap(q)) for q in placed_wide) + 0.35 * sum(len(t0.overlap(q)) for q in placed_shut)
            if best is None or cost < best[0]:
                best = (cost, yaw, f0, f1, swing, base, t0, t1)
        cost, yaw, f0, f1, swing, base, t0, t1 = best
        placed_shut.append(t0)
        placed_wide.append(t1)
        through += cost
        nu, nv = (16, 12) if r < 2 else (18, 13) if r < 3 else (NU, NV)
        shut = sheet(f0, nu, nv, tip=pale)
        # the open shape, told before the hinge has turned it
        wide = sheet(f1, nu, nv, tip=pale)
        late = 1 - r / (len(RINGS) - 1)  # the outer petals go first
        m.add(
            shut, "inner" if r < 2 else "petal", "head", at=base[:3, 3], rot=(0, yaw, 0), sheet=0.010, taper=0.75,
            moves=dict(kind="open", rot=[swing, 0, 0], stagger=0.35), copy=clamp(late * 0.85 + random.uniform(0, 0.15)), morph=dict(ob=wide), smooth=180,
        )
        n += 1

print(f"petals: {n}, {through:.0f} faces through a neighbour")

# the heart: stamens round a small green cushion
m.add(lathe([(0, -0.02), (0.10, 0.0), (0.12, 0.05), (0.085, 0.12), (0.03, 0.15), (0, 0.152)], 20), "green", "head")
threads, heads = [], []
for i in range(96):
    a, q = i * GOLDEN, math.sqrt((i + 0.5) / 96)
    lean = 0.10 + 0.72 * q + random.uniform(-0.05, 0.05)
    ln = 0.36 - 0.10 * q + random.uniform(-0.025, 0.025)
    base = np.array([math.sin(a) * 0.09 * q, 0.02, math.cos(a) * 0.09 * q])
    d = np.array([math.sin(a) * math.sin(lean), math.cos(lean), math.cos(a) * math.sin(lean)])
    side = np.array([math.cos(a), 0, -math.sin(a)]) * random.uniform(-0.02, 0.02)
    tip = base + d * ln
    threads.append(tube(curve([base, base + d * ln * 0.55 + side, tip], 3), lambda t: 0.0055 - 0.0012 * t, 4, caps=False))
    h = sphere(0.022, 7, 5)
    q4 = Vector((0, 1, 0)).rotation_difference(Vector(d)).to_matrix()
    bend(h, lambda x, y, z: tuple(Vector(tip) + q4 @ Vector((x * 0.75, y * 1.45, z * 0.75))))
    heads.append(h)
m.add(join(*threads), "stamen", "head", tip=lambda x, y, z: 0.25)
m.add(join(*heads), "stamen", "head", tip=lambda x, y, z: 1.0)

# sepals, stem, leaves
for i in range(5):
    yaw = i * 72 + 20
    sep = sheet(petal(0.46, 0.17, 1.25, 0.75, 0.3, 0.02, 700 + i, point=0.75), 8, 8)
    m.add(sep, "green", "head", at=turn((0, 1, 0), yaw)[:3, :3] @ np.array([0, -0.15, 0.1]), rot=(0, yaw, 0), sheet=0.014, smooth=180)
stem = curve([[0.12, 0, -0.3], [0.10, 0.6, -0.26], [0.03, 1.2, -0.14], [0, 1.62, -0.05], [0, 1.70, -0.03]], 7)
m.add(tube(stem, lambda t: 0.043 + 0.05 * smoothstep(0.9, 1.0, t) - 0.006 * t, 14), "green")


def leaf(length, width, lean, bend, seed):
    rnd = random.Random(seed)
    ph = rnd.uniform(0, 6.28)
    n = 40
    line = [(0.0, 0.0)]
    for j in range(n):
        a = lean + bend * ((j + 0.5) / n) ** 1.2
        line.append((line[-1][0] + math.sin(a) * length / n, line[-1][1] + math.cos(a) * length / n))

    def at(u, v):
        u = 2 * u - 1
        a = lean + bend * v**1.2
        k = v * n
        j = min(n - 1, int(k))
        z, y = lerp(line[j][0], line[j + 1][0], k - j), lerp(line[j][1], line[j + 1][1], k - j)
        half = width * (0.05 + math.sin(math.pi * min(1, v * 0.96 + 0.04)) ** 0.8 * (1 - 0.35 * v)) * (1 - v**9)
        # folded along its middle, a little wavy at the side
        d = -0.42 * abs(u) ** 1.2 * half + 0.05 * math.sin(v * 13 + ph) * abs(u) ** 2 * half * 2.2
        return (u * half, y - math.sin(a) * d, z + math.cos(a) * d)

    return at


for at, rot, ln, wd, period, seed in (([0.10, 0.52, -0.26], [0, 62, 0], 1.25, 0.25, 8, 1), ([0.06, 0.82, -0.2], [0, -98, 0], 1.08, 0.21, 9.5, 2), ([0.10, 0.62, -0.26], [0, 170, 0], 0.9, 0.2, 8.8, 3)):
    m.add(sheet(leaf(ln, wd, 0.42, 1.25, seed), 10, 20), "green", at=at, rot=rot, sheet=0.012, smooth=180, moves=dict(kind="sway", axis=[1, 0, 0], amount=3, period=period))

m.finish(quick="--quick" in sys.argv, out=None)
