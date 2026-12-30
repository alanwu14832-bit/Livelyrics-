"""鏡球 — a mirror ball: some eight hundred flat glass mirrors on a dark globe, hung from its motor.

Every tile is one plane plate with ground edges, and none lies quite true: each leans its own degree or two,
so the room breaks up from tile to tile, one blazing, the next black. That contrast is the whole subject.
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("mirror-ball", seed=11)
m.skin("tile", detail="none")
m.skin("tint", detail="none")
m.skin("smoke", detail="none", coat=1.0)
m.skin("flash", detail="none")
m.skin("core", detail="none")
m.skin("chrome", detail="none")
rnd = random.Random(11)
ball = dict(group="ball")

R, ROWS = 1.12, 24
STEP = math.pi / ROWS  # one row
GAP, THICK, EDGE = 0.014, 0.019, 0.007  # the grout between two tiles, a tile's height over it, its ground edge


def tile(w0, w1, h, lean):
    """A plate w0 wide below and w1 above, its face plane; `lean` turns it about its own middle."""
    e = EDGE
    rim = [(-w0 / 2, -h / 2), (w0 / 2, -h / 2), (w1 / 2, h / 2), (-w1 / 2, h / 2)]
    top = [(x - math.copysign(e, x), y - math.copysign(e, y)) for x, y in rim]
    v = [(x, y, -0.03) for x, y in rim] + [(x, y, THICK - e * 0.62) for x, y in rim] + [(x, y, THICK) for x, y in top]
    f = [(8, 9, 10, 11)]
    for a in (0, 4):
        f += [(a + i, a + (i + 1) % 4, a + 4 + (i + 1) % 4, a + 4 + i) for i in range(4)]
    return (lean[:3, :3] @ np.array(v).T).T, f


# (one in five is of smoked glass: in a dark hall most of a mirror ball mirrors the dark; and here and there,
# wherever it stands, one has caught a spotlight full on)
plates = {k: ([], []) for k in ("tile", "tint", "smoke", "flash")}
rows = [(j, (j + 0.5) * STEP - math.pi / 2) for j in range(1, ROWS - 1)]  # (the poles are the cap's and a small disc's)
rows = [(j, lat, max(5, round(TAU * math.cos(lat) / STEP)), rnd.random()) for j, lat in rows]
struck = {(j, i): False for j, _, n, _ in rows for i in range(n)}
for k in range(34):  # spread evenly, so that some are seen from every side
    y = 0.86 - 1.72 * (k + 0.5) / 34
    j, _, n, shift = min(rows, key=lambda q: abs(q[1] - math.asin(y)))
    struck[(j, round(k * 0.618034 * n - shift) % n)] = True
for j, lat, n, shift in rows:
    lo, hi = lat - STEP / 2, lat + STEP / 2
    for i in range(n):
        w0, w1 = (2 * R * math.cos(q) * math.tan(math.pi / n) - GAP for q in (lo, hi))
        # most lie nearly true, a few were pressed in crooked
        a, d = rnd.uniform(0, TAU), rnd.uniform(4, 8) if 2 < j < ROWS - 3 and rnd.random() < 0.3 else rnd.uniform(1.0, 2.8)
        lean = turn((math.cos(a), math.sin(a), 0), d)
        v, f = tile(max(w0, 0.03), max(w1, 0.03), R * STEP - GAP, lean)
        at = turn((0, 1, 0), (i + shift) / n * 360) @ turn((1, 0, 0), -lat / RAD) @ move((0, 0, R * math.cos(STEP / 2)))
        k = 9 if struck[(j, i)] else rnd.random()
        V, F = plates["flash" if k > 1 else "tint" if k < 0.055 else "smoke" if k < 0.24 else "tile"]
        base = len(V)
        V.extend((at[:3, :3] @ v.T).T + at[:3, 3])
        F.extend([tuple(base + k for k in q) for q in f])
for mat, (V, F) in plates.items():
    m.add(mesh(mat, V, F), mat, smooth=20, dense=0, **ball)
m.add(sphere(R - 0.006, 72, 40), "core", smooth=180, **ball)

# ---- what holds it: a spun cap, an eye, a hook on the motor's shaft
cap = [(0.0, 1.0), (0.3, 1.075), (0.335, 1.07), (0.345, 1.095), (0.31, 1.125), (0.25, 1.14), (0.225, 1.18), (0.12, 1.2), (0.1, 1.27), (0.0, 1.275)]
m.add(lathe(fillet(cap, [0, 0.008, 0.01, 0.012, 0.03, 0.02, 0.03, 0.03, 0.02, 0], 4), 56), "chrome", **ball)
for q in ring(4, 0.275, start=45):
    m.add(sphere(0.026, 12, 6, y0=0), "chrome", frame=move((0, 1.128, 0)) @ q @ turn((1, 0, 0), 14), **ball)
m.add(lathe(fillet([(0, -1.17), (0.12, -1.165), (0.15, -1.145), (0.14, -1.08), (0, -1.08)], [0, 0.02, 0.02, 0, 0], 4), 40), "chrome", **ball)
m.add(torus(0.08, 0.021, 40, 12), "chrome", at=(0, 1.345, 0), rot=(90, 0, 0), **ball)

m.add(torus(0.07, 0.02, 32, 10), "chrome", at=(0, 1.75 + 1.45, 0), rot=(90, 90, 0))
shaft = [(0.0, 3.25), (0.03, 3.255), (0.03, 3.36), (0.075, 3.37), (0.075, 3.42), (0, 3.42)]
m.add(lathe(fillet(shaft, [0, 0.008, 0.004, 0.012, 0.01, 0], 3), 24), "chrome")
# (the motor and the bar it hangs on are company: the picture is framed round the ball)
motor = [(0.0, 3.41), (0.2, 3.41), (0.24, 3.45), (0.24, 3.66), (0.2, 3.7), (0.06, 3.72), (0.05, 3.8), (0.0, 3.8)]
m.add(lathe(fillet(motor, [0, 0.03, 0.03, 0.03, 0.03, 0.02, 0, 0], 4), 48), "core", aside=True)
m.add(torus(0.24, 0.014, 48, 8), "chrome", at=(0, 3.5, 0), aside=True)
m.add(lathe([(0.034, 3.78), (0.034, 7.0)], 20), "chrome", aside=True)

m.finish(quick="--quick" in sys.argv)
