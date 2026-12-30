"""紙船 — a boat folded from one square of thick handmade paper, a little lamp hung over its bow.

Folded as a child folds it: a hull of one strip that turns back on itself at bow and stern, its upper edge
folded over as a brim, and between the sides the middle of the square standing up as a hollow peak, with the
two corners that were folded down meeting in a seam on its front.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("paper-boat", seed=4)
m.skin("paper", detail="paper", scale=0.8, bump=0.1, through=0.3, deep=0.5)
m.skin("sail", detail="paper", scale=0.8, bump=0.1, through=0.34, deep=0.5)
m.skin("fold", detail="paper", scale=0.8, bump=0.1, through=0.26, deep=0.5)
m.skin("wire", detail="none")
m.skin("lamp", detail="none")
boat = dict(group="boat")

TOP, KEEL = 1.66, 1.0  # half its length at the brim and at the keel
FOLDS = (-1.0, -0.56, 0.0, 0.56, 1.0)  # where the panels are creased, bow to stern


def steps(marks, n, soft=0.007):
    """Even steps between the creases, and two more close to each: a fold is a small round, not a line."""
    out = []
    for a, b in zip(marks, marks[1:]):
        out += [a + soft * 0.35, *(lerp(a + soft * 1.6, b - soft * 1.6, i / n) for i in range(n + 1)), b - soft * 0.35]
    return out


def side(s, v):
    """The hull's outside at s (bow −1 … stern 1) and height v (keel 0 … brim 1): x, y, half its breadth.
    Paper does not curve two ways: four flat panels a side, turned against each other at the folds."""
    e = abs(s)
    x = s * lerp(KEEL, TOP, v)
    y = lerp(0.0, np.interp(e, (0, 0.56, 1), (0.53, 0.63, 0.86)), v)
    z = lerp(np.interp(e, (0, 0.56, 1), (0.23, 0.165, 0)), np.interp(e, (0, 0.56, 1), (0.50, 0.37, 0)), v)
    for a, b in zip(FOLDS, FOLDS[1:]):  # taut at its folds and a little full between them
        if a <= s <= b:
            z += 0.020 * math.sin(math.pi * (s - a) / (b - a)) * math.sin(math.pi * clamp(0.1 + 0.8 * v))
    return x, float(y), float(z) + 0.010


def round_hull(s_all, v, out=0.0, lift=0.0):
    """Once round the boat at one height: along one side, round the stern, back along the other."""
    row = []
    off = out if callable(out) else lambda q: out
    up = lift if callable(lift) else lambda q: lift
    x, y, _ = side(-1, v)
    row.append((x - 0.012 - off(-1), y + up(-1), 0))
    row += [(side(s, v)[0], side(s, v)[1] + up(s), side(s, v)[2] + off(s)) for s in s_all]
    x, y, _ = side(1, v)
    row.append((x + 0.012 + off(1), y + up(1), 0))
    row += [(side(s, v)[0], side(s, v)[1] + up(s), -side(s, v)[2] - off(s)) for s in reversed(s_all)]
    return row


def hull(n, nv, near=()):
    s = steps(FOLDS, n)
    vs = sorted([i / nv for i in range(nv + 1)] + list(near))
    tip = np.repeat([clamp(1 - v * 1.25) ** 1.5 for v in vs], 2 * len(s) + 2)
    return grid([round_hull(s, v) for v in vs], closed_u=True, tip=tip)


def brim(n, nv, r=0.011):
    """The upper edge folded over: up inside, round the fold, down outside to a free edge."""
    s = steps(FOLDS, n)
    rows = []
    # from its free edge up the outside, over, and down the inside
    for t in (0.0, 0.03, *((i + 1) / nv for i in range(nv - 1)), 0.96, 1.0):
        # (held down at the folds, it gapes a little between them; its edge was torn along a ruler, not cut)
        gape = lambda q: 0.014 + 0.036 * abs(math.sin(math.pi * min((abs(q) + 1e-9) / 0.56, 1 + (abs(q) - 0.56) / 0.44)))
        torn = lambda q: 0.007 * noise.noise(Vector((q * 9, 3, 1)))
        rows.append(round_hull(s, lerp(0.60, 1.0, t), lambda q: 0.0145 + gape(q) * (1 - t), lambda q: torn(q) * (1 - t) ** 2))
    for k in range(1, 5):
        a = k / 5 * math.pi
        rows.append(round_hull(s, 1.0, 0.0145 * math.cos(a) - 0.0005, r * math.sin(a)))
    for i in range(4):
        rows.append(round_hull(s, 1.0 - 0.1 * i, -0.016 - 0.003 * i))
    return grid(rows, closed_u=True, tip=np.repeat(np.linspace(0, 1, len(rows)), 2 * len(s) + 2))


# ---- the peak: the middle of the square, hollow, four-sided
PEAK, FOOT, WIDE, DEEP = 1.68, 0.42, 0.84, 0.40
CREASE = 0.44


def wall(q, t, back=False, out=0.0):
    """The peak at q (left edge −1 … right edge 1) and t (foot 0 … point 1), before or behind."""
    k = 1 - t
    e = abs(q)
    # (a crease across it, from an earlier fold: taut there, a little full above and below)
    w = t / CREASE if t < CREASE else (t - CREASE) / (1 - CREASE)
    full = (0.022 * math.sin(math.pi * e) + 0.014) * math.sin(math.pi * clamp(0.04 + 0.92 * w)) ** 0.8
    x = q * (WIDE * k + 0.004)
    z = DEEP * k * (1 - e) + full * k**0.3 + 0.010 * (1 - e**6) + out
    return x, lerp(FOOT, PEAK, t), -z if back else z


def levels(n):
    return [0.0, *steps((0.0, CREASE, 1.0), n, 0.010), 1.0]


def peak(n, nt):
    q = steps((-1.0, 0.0, 1.0), n)
    ts = levels(nt)
    rows = []
    for t in ts:
        y = lerp(FOOT, PEAK, t)
        rows.append([(-WIDE * (1 - t) - 0.014, y, 0), *(wall(a, t) for a in q), (WIDE * (1 - t) + 0.014, y, 0), *(wall(a, t, True) for a in reversed(q))])
    return grid(rows, closed_u=True, tip=np.repeat(np.array(ts) ** 0.55, len(rows[0])))


def flap(sgn, n, nt):
    """One of the two corners folded down over the front; they meet in the middle, where they stand off a little."""

    def at(u, v):
        t = v * 0.985
        a = 1 - u * (1 - 0.010 / (1 - t + 0.010))  # 1 at the peak's edge, near 0 at the seam
        lift = 0.013 + (0.045 if sgn > 0 else 0.004) * u**4 * (1 - t) ** 0.5 * min(1.0, 0.2 + t * 4)
        x, y, z = wall(a, t, out=lift)
        # over the edge it is one piece with the back
        return sgn * (x + 0.010 * (1 - u) ** 8), y, z * min(1.0, 0.2 + 9 * u)

    ts = levels(nt)
    return grid([[at(1 - i / n if sgn > 0 else i / n, t) for i in range(n + 1)] for t in ts], tip=np.repeat(np.array(ts) ** 0.55, n + 1))


paper = dict(sheet=0.014, taper=0.25, smooth=180, **boat)
m.add(hull(10, 11, (0.50, 0.53, 0.56, 0.58, 0.60, 0.62)), "paper", **paper)
m.add(brim(18, 6), "fold", **paper)
m.add(peak(10, 12), "sail", **paper)
for k in (-1, 1):
    m.add(flap(k, 14, 12), "sail", **paper)
# the bottom, a little way up inside
s = steps(FOLDS, 6)
m.add(grid([[(side(a, 0.12)[0] * 0.99, 0.06 + 0.03 * abs(b), side(a, 0.12)[2] * b) for a in s] for b in (1, 0.5, 0, -0.5, -1)]), "fold", **paper)

# ---- the lamp: a wire pushed through the bow and bent over it, a glass drop on a brass cap
hang = np.array([-1.13, 1.18, 0.0])
stem = curve([(-1.43, 0.50, 0.0), (-1.50, 0.74, 0), (-1.56, 1.02, 0), (-1.50, 1.31, 0), (-1.31, 1.43, 0), (-1.15, 1.35, 0), (-1.125, 1.24, 0)], 8)
m.add(tube(stem, 0.0165, 10), "wire", **boat)
m.add(join(*(torus(0.036, 0.011, 20, 8) for _ in range(1))), "wire", at=(-1.485, 0.80, 0), rot=(0, 0, 10), **boat)
swing = dict(kind="sway", axis=[0, 0, 1], amount=7, period=4.2)
lamp = dict(group="boat", at=hang, moves=swing)
m.add(join(place(torus(0.032, 0.010, 24, 8), rot=(90, 0, 0), at=(0, 0.035, 0)), lathe(fillet([(0, -0.072), (0.07, -0.072), (0.085, -0.062), (0.075, -0.045), (0.03, -0.02), (0.022, 0.012), (0, 0.012)], [0, 0.006, 0.008, 0.012, 0.01, 0.006, 0], 3), 32)), "wire", **lamp)
m.add(lathe(curve([(0.05, -0.07), (0.075, -0.10), (0.112, -0.17), (0.105, -0.245), (0.055, -0.295), (0, -0.305)], 5)[::-1], 32), "lamp", **lamp)
m.add(lathe(fillet([(0, -0.335), (0.016, -0.33), (0.034, -0.305), (0.036, -0.29), (0, -0.285)], [0, 0.005, 0.006, 0.004, 0], 3), 20), "wire", **lamp)

# ---- the ones that follow: the same boat, folded with fewer steps
# (placed as the camera sees them: how far to the right of the boat, how far behind it)
for i, (right, back, k) in enumerate([(1.65, 3.4, 0.40), (3.0, 5.4, 0.42), (1.5, 7.6, 0.42), (3.6, 10.0, 0.42), (2.3, 12.4, 0.44)]):
    x, z = 0.9135 * right - 0.407 * back, -0.407 * right - 0.9135 * back
    far = dict(at=(x, 0.02, z), rot=(0, 16 if i % 2 else -14, 0), scale=(k, k, k), aside=True, moves=dict(kind="sway", axis=[0, 0, 1], amount=4, period=6 + i), sheet=0.014, taper=0.2, smooth=180)
    m.add(hull(3, 4), "paper", **far)
    m.add(brim(3, 2), "fold", **far)
    m.add(peak(3, 2), "sail", **far)

m.finish(quick="--quick" in sys.argv)
