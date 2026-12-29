"""紙燈籠 — a red paper lantern on bamboo ribs, lit from inside, hung on a cord.

The paper is one sheet drawn over upright ribs: flat between them, a little hollow, so every field catches
the light by itself. The lamp's light comes through it (through=…), brightest where one looks at the flame.
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("lantern", seed=8)
m.skin("paper", detail="paper", scale=0.7, bump=0.1, through=0.62, deep=0.7)
m.skin("rib", detail="none")
m.skin("wood", detail="none", coat=0.9)
m.skin("brass", detail="hammer", scale=0.35, bump=0.05)
m.skin("silk", detail="none", sheen=0.6)
lamp = dict(group="lamp")

C, R, HH, RIBS = -1.5, 1.06, 0.84, 22  # its middle under the hook, half its width and height, how many ribs


def side(v):
    """The outline from the lower collar (v = 0) to the upper one (1): radius, height."""
    a = lerp(-0.355, 0.355, v) * math.pi
    return R * abs(math.cos(a)) ** 0.8, C + HH * math.sin(a) / math.sin(0.355 * math.pi)


def skin(u, v):
    a, (r, y) = u * TAU, side(v)
    k = abs(math.sin(a * RIBS / 2))  # 0 on a rib, 1 midway to the next
    r *= 1 - (1 - math.cos(math.pi / RIBS)) * k * 1.6 - 0.012 * k
    return (r * math.sin(a), y, r * math.cos(a))


m.add(sheet(skin, RIBS * 8, 44), "paper", sheet=0.012, taper=0, smooth=60, **lamp)
rib = curve([(*side(v / 14), 0) for v in range(15)], 3)
for q in ring(RIBS):
    m.add(tube([(0, y, r + 0.006) for r, y, _ in rib], 0.015, 6), "rib", frame=q, **lamp)
for v in (0.27, 0.73):  # threads that hold the ribs apart
    r, y = side(v)
    m.add(torus(r + 0.004, 0.011, 132, 5), "rib", at=(0, y, 0), **lamp)

# ---- the collars, turned and lacquered, a line of brass at each step
top, low = side(1), side(0)
cap = [(0.0, -0.05), (top[0] + 0.03, -0.05), (top[0] + 0.05, 0.0), (top[0] + 0.03, 0.05), (top[0] - 0.05, 0.075), (top[0] - 0.07, 0.15), (top[0] - 0.17, 0.2), (0.16, 0.25), (0.11, 0.33), (0.0, 0.34)]
cap = fillet(cap, [0, 0.02, 0.03, 0.02, 0.015, 0.02, 0.03, 0.05, 0.03, 0], 5)
m.add(lathe(cap, 72), "wood", at=(0, top[1], 0), **lamp)
m.add(lathe([(r, -y) for r, y in cap][::-1], 72), "wood", at=(0, low[1], 0), scale=(1, 0.8, 1), **lamp)
for (r, y), s in ((top, 1), (low, -0.8)):
    m.add(torus(r + 0.042, 0.016, 72, 10), "brass", at=(0, y + 0.03 * s, 0), **lamp)
    m.add(torus(r - 0.062, 0.012, 72, 8), "brass", at=(0, y + 0.115 * s, 0), **lamp)
hook = top[1] + 0.34
m.add(torus(0.085, 0.02, 40, 10), "brass", at=(0, hook + 0.07, 0), rot=(90, 0, 0), **lamp)
m.add(tube(curve([(0, hook + 0.13, 0.0), (0.004, hook + 0.3, 0), (0, 0.0, 0)], 6), 0.02, 8), "rib", **lamp)
m.add(tube([(0, -0.02, 0), (0, 1.5, 0), (0, 3.5, 0)], 0.02, 8), "rib", aside=True, **lamp)

# ---- the tassel: a bead, a knot, a skirt of silk that swings a little later than the lantern
foot = low[1] - 0.272
rnd = random.Random(3)
parts = []
for i in range(84):
    a, r0 = i * 2.39996, 0.062 * math.sqrt((i + 0.5) / 84)
    ln, fl, tw = rnd.uniform(0.62, 0.72), rnd.uniform(0.6, 1.5), rnd.uniform(-0.5, 0.5)
    pts = []
    for j in range(7):
        t = j / 6
        r = r0 * (1 + fl * 1.1 * t - 0.5 * fl * t * t) + 0.004 * math.sin(t * 7 + i)
        pts.append((r * math.sin(a + tw * t), -0.2 - ln * t, r * math.cos(a + tw * t)))
    parts.append(tube(pts, 0.0085, 5))
swing = dict(kind="sway", axis=[1, 0, 0.4], amount=5, period=5.2)
hang = dict(group="lamp", at=(0, foot, 0), moves=swing)
m.add(join(*parts), "silk", tip=lambda x, y, z: clamp((-y - 0.2) / 0.7), smooth=180, **hang)
m.add(join(tube([(0, 0.05, 0), (0, -0.05, 0)], 0.014, 8), lathe(fillet([(0, -0.235), (0.075, -0.235), (0.088, -0.2), (0.07, -0.13), (0.03, -0.11), (0, -0.11)], [0, 0.01, 0.02, 0.02, 0.01, 0]), 32)), "silk", **hang)
m.add(join(sphere(0.062, 28, 16), torus(0.079, 0.011, 32, 8)), "brass", at=(0, foot - 0.07, 0), group="lamp", moves={**swing})
m.add(torus(0.084, 0.009, 32, 8), "brass", at=(0, foot - 0.17, 0), group="lamp", moves={**swing})

m.finish(quick="--quick" in sys.argv)
