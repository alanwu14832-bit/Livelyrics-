"""老式麥克風 — a chrome microphone of the fifties on its desk stand.

The housing is one solid (a superellipsoid, a little narrower below) taken apart into ribs, two side
shells and a waist band; between the ribs one looks through to a woven mesh a finger's breadth further in.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("microphone", seed=5)
m.skin("chrome", detail="none")
m.skin("mesh", detail="weave", scale=0.36, bump=0.5, tint=0.8, wear=0.25)
m.skin("body", detail="none", coat=1.0)
m.skin("gold", detail="none")

A, B, H = 0.66, 0.50, 0.93  # half its width, depth, height
N, M = 2.5, 2.9


def narrow(p):
    p = np.asarray(p, float)
    k = 1 - 0.2 * smoothstep(0.35, -1.0, p[:, 1] / H)
    return p * np.stack([k, np.ones_like(k), k], 1)


def loop(at, g, n):
    """The outline where a plane cuts the housing grown by g: `at(r, a)` gives the plane's points; n of them an equal step apart."""
    a = np.linspace(0, TAU, 721)
    lo, hi = np.zeros_like(a), np.full_like(a, 2.0)
    for _ in range(36):
        r = (lo + hi) / 2
        x, y, z = (np.abs(at(r, a)) / (A + g, H + g, B + g)).T
        inside = (x**N + z**N) ** (M / N) + y**M < 1
        lo, hi = np.where(inside, r, lo), np.where(inside, hi, r)
    p = at(lo, a)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    t = np.arange(n) / n * s[-1]
    return narrow(np.stack([np.interp(t, s, p[:, k]) for k in range(3)], 1))


upright = lambda x: lambda r, a: np.stack([np.full_like(a, x), r * np.sin(a), r * np.cos(a)], 1)
level = lambda y: lambda r, a: np.stack([r * np.sin(a), np.full_like(a, y), r * np.cos(a)], 1)
head = dict(group="head")

# ---- the grille: ribs over the top and down the back, a mesh behind them
STEP, SIDE = 0.158, 0.545
for k in range(-3, 4):
    m.add(tube(loop(upright(k * STEP), -0.012, 88), 1.0, 12, closed=True, flat=(0.042, 0.043)), "chrome", **head)
rows = [loop(level(-(H - 0.075) * math.cos((j + 0.02) / 30.04 * math.pi)), -0.075, 60) for j in range(31)]
m.add(grid(rows, closed_u=True), "mesh", **head)

# ---- the side shells: one deep drawn piece each, its rim turned in
for s in (1, -1):
    rows = [loop(upright(SIDE + 0.004), -0.09, 72), loop(upright(SIDE), -0.03, 72), loop(upright(SIDE), 0.008, 72), loop(upright(SIDE + 0.012), 0.02, 72)]
    for j in range(1, 13):
        x = SIDE + 0.012 + (A + 0.02 - SIDE - 0.012) * math.sin(math.pi / 2 * min(j / 12, 0.996))
        rows.append(loop(upright(x), 0.02, 72))
    m.add(grid(rows[::-1], closed_u=True), "chrome", scale=(s, 1, 1), **head)

# ---- the waist: a band over the ribs, two lines of gold, a badge
prof = [(-0.1, -0.05), (-0.1, 0.03), (-0.092, 0.045), (-0.06, 0.052), (0.0, 0.054), (0.06, 0.052), (0.092, 0.045), (0.1, 0.03), (0.1, -0.05)]
m.add(grid([loop(level(y), g, 104) for y, g in prof], closed_u=True), "chrome", **head)
for y in (-0.058, 0.058):
    m.add(tube(loop(level(y), 0.054, 104), 0.012, 8, closed=True), "gold", **head)
zf = float(narrow([(0, 0, B)])[0, 2])
oval = [(0.15 * math.sin(a / 40 * TAU), 0.115 * math.cos(a / 40 * TAU)) for a in range(40)]
m.add(extrude(oval, 0.05, 0.012), "gold", at=(0, 0, zf + 0.055), **head)
m.add(tube([(x * 0.93, y * 0.93, zf + 0.082) for x, y in oval], 0.012, 8, closed=True), "chrome", **head)
bolt = [(0.03, 0.085), (-0.045, -0.012), (-0.004, -0.012), (-0.03, -0.085), (0.045, 0.014), (0.004, 0.014)]
m.add(extrude(bolt, 0.03, 0.005), "body", at=(0, 0, zf + 0.084), **head)

# ---- the neck, and the swivel it nods on
neck = fillet([(0.0, -1.2), (0.105, -1.2), (0.12, -1.14), (0.12, -1.08), (0.19, -1.04), (0.19, -0.965), (0.235, -0.95), (0.25, -0.86)], [0, 0.01, 0.01, 0.02, 0.015, 0.012, 0.01, 0])
m.add(lathe(neck, 48), "chrome", **head)
m.add(lathe(fillet([(0.192, -1.026), (0.203, -1.02), (0.203, -0.985), (0.192, -0.978)], [0, 0.005, 0.005, 0]), 48), "gold", **head)
SW = -1.2
m.add(lathe(fillet([(0, -0.2), (0.1, -0.2), (0.1, 0.2), (0, 0.2)], [0, 0.014, 0.014, 0], 4), 40), "chrome", at=(0, SW, 0), rot=(0, 0, 90), **head)
for s in (1, -1):  # knurled knobs
    teeth = [((0.135 if i % 2 else 0.122) * math.sin(i / 56 * TAU), (0.135 if i % 2 else 0.122) * math.cos(i / 56 * TAU)) for i in range(56)]
    m.add(extrude(teeth, 0.085, 0.012, 2), "body", at=(s * 0.262, SW, 0), rot=(0, 90, 0), **head)
    m.add(lathe(fillet([(0, -0.012), (0.075, -0.012), (0.075, 0.012), (0, 0.02)], [0, 0.006, 0.006, 0]), 32), "chrome", at=(s * 0.312, SW, 0), rot=(0, 0, -90 * s), **head)

# ---- the stand
tilt = placed((0, 2.35, 0), (-14, 0, 0))
top = (tilt @ np.array([0, SW, 0, 1]))[:3]
Z = float(top[2])
at = (0, 0, Z)
y = float(top[1])
m.add(lathe(fillet([(0, y - 0.24), (0.1, y - 0.24), (0.112, y - 0.2), (0.112, y - 0.05), (0.09, y), (0, y + 0.02)], [0, 0.01, 0.01, 0.03, 0.02, 0]), 40), "chrome", at=at)
m.add(lathe(fillet([(0.1, y - 0.36), (0.125, y - 0.35), (0.125, y - 0.25), (0.1, y - 0.24)], [0, 0.012, 0.012, 0]), 40), "gold", at=at)
m.add(lathe([(0.066, 0.4), (0.066, y - 0.3)], 32), "chrome", at=at)
base = [(0.0, 0.0), (0.84, 0.0), (0.88, 0.03), (0.88, 0.09), (0.8, 0.125), (0.8, 0.15), (0.7, 0.205), (0.69, 0.225), (0.42, 0.29), (0.2, 0.36), (0.125, 0.48), (0.12, 0.54), (0.075, 0.55), (0.0, 0.55)]
m.add(lathe(fillet(base, [0, 0.01, 0.02, 0.03, 0.012, 0.012, 0.012, 0.03, 0.12, 0.12, 0.03, 0.012, 0.01, 0], 5), 88), "body", at=at)
m.add(torus(0.806, 0.018, 88, 10), "chrome", at=(0, 0.138, Z))
m.add(torus(0.7, 0.012, 88, 8), "gold", at=(0, 0.214, Z))
m.add(lathe(fillet([(0.12, 0.5), (0.142, 0.505), (0.142, 0.545), (0.12, 0.55)], [0, 0.008, 0.008, 0]), 40), "chrome", at=at)
# its pilot lamp, on the slope of the base toward the hall
lean = placed((0.0, 0.262, Z + 0.55), (14, 0, 0))
m.add(lathe(fillet([(0.052, -0.02), (0.078, -0.02), (0.074, 0.022), (0.055, 0.03)], [0, 0.0, 0.01, 0]), 32), "chrome", frame=lean)
m.add(sphere(0.056, 28, 8, y0=0.0), "lamp", frame=lean @ move((0, 0.012, 0)) @ size((1, 0.8, 1)))

# ---- its cable: out of the neck, down behind the stand, away over the floor
plug = tilt @ placed((0, -1.0, -0.15), (-118, 0, 0))
m.add(lathe(fillet([(0.045, 0.0), (0.062, 0.0), (0.062, 0.13), (0.05, 0.15), (0.05, 0.25), (0.034, 0.3), (0, 0.3)], [0, 0.004, 0.008, 0.008, 0.02, 0.01, 0]), 28), "chrome", frame=plug)
p0, p1 = (plug @ np.array([0, 0.26, 0, 1]))[:3], (plug @ np.array([0, 0.42, 0, 1]))[:3]
R = 0.034
hang = [p0, p1, (0.02, 0.86, -0.5), (0.06, 0.45, -0.62), (0.13, 0.14, -0.72), (0.26, R, -0.9)]
m.add(tube(curve(hang, 7), R, 10), "body")
m.add(tube(curve([hang[-2], hang[-1], (0.62, R, -1.02), (1.1, R, -0.72), (1.32, R, -0.12), (1.16, R, 0.5), (0.98, R, 1.0), (1.2, R, 1.46), (1.75, R, 1.6), (2.5, R, 1.4)], 9), R, 10), "body", aside=True)

m.finish(quick="--quick" in sys.argv)
