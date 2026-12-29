"""街燈 — an old cast-iron gas lamp with an empty bench beside it, a few leaves come down.

The lantern is the subject, two fifths of the whole: four tapered panes in narrow bars, a pagoda roof with a
crest of scrolls, a chimney and a finial. Nothing but its flame lights the bars, the ladder rest and the bench.
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("streetlamp", seed=6)
m.skin("iron", detail="hammer", scale=0.6, bump=0.035, coat=0.8)
m.skin("trim", detail="none")
m.skin("glass", detail="none")
m.skin("frost", detail="plaster", scale=0.5, bump=0.02, through=0.85, coat=0.7, deep=0.3)
m.skin("flame", core=1.0, color="acc", tone=0.9)
m.skin("wood", detail="wood", scale=(0.42, 1.5), bump=0.045, tint=0.5, coat=0.35)
m.skin("leaf", detail="vein", scale=0.3, bump=0.06, through=0.3)
m.shines("flame", 0, power=26.0)  # (the library's second lamp, just outside the pane, carries that light down to the bench)

SILL, EAVE = 1.86, 2.52  # the lantern's lower and upper frame
A0, A1 = 0.25, 0.43  # half its width there


def square(profile, soft=0.02, cols=6, bow=0.0, tip=None):
    """A `lathe` with four sides: [(half its width, height)…], its corners rounded by `soft`, its sides cut in `cols`."""
    rows = []
    for w, y in profile:
        r = min(soft, w * 0.6)
        side = [(-(w - r) + 2 * (w - r) * i / cols, w - bow * w * math.sin(math.pi * i / cols)) for i in range(cols + 1)]
        turn_ = [(w - r + r * math.sin(a), w - r + r * math.cos(a)) for a in (math.pi / 2 * k / 4 for k in range(1, 4))]
        row = []
        for q in range(4):
            c, s = math.cos(q * math.pi / 2), math.sin(q * math.pi / 2)
            row += [(x * c + z * s, y, z * c - x * s) for x, z in side + turn_]
        rows.append(row)
    return grid(rows, closed_u=True, tip=tip)


def spiral(cx, cy, r0, r1, a0, turns, n=20):
    """Points of a scroll in x–y about (cx, cy), from radius r0 at the angle a0 to r1."""
    return [(cx + lerp(r0, r1, (t := i / n) ** 0.8) * math.cos(a0 + turns * TAU * t), cy + lerp(r0, r1, t**0.8) * math.sin(a0 + turns * TAU * t), 0) for i in range(n + 1)]


# ---- the foot: a square plinth, a bell of leaves, rings
m.add(square(fillet([(0, 0), (0.31, 0), (0.31, 0.055), (0.285, 0.075), (0.285, 0.11), (0.23, 0.135), (0, 0.135)], [0, 0.012, 0.014, 0.01, 0.01, 0.02, 0], 3), 0.03), "iron")
bell = [(0, 0.12), (0.215, 0.12), (0.225, 0.15), (0.2, 0.185), (0.165, 0.21), (0.158, 0.3), (0.15, 0.4), (0.115, 0.5), (0.105, 0.545), (0.128, 0.565), (0.128, 0.6), (0.1, 0.62), (0, 0.62)]
m.add(lathe(fillet(bell, [0, 0.01, 0.02, 0.02, 0.02, 0.05, 0.06, 0.04, 0.015, 0.012, 0.012, 0.012, 0], 3), 48), "iron")


def leaf(u, v):
    """One leaf of the bell: it lies on it, its tip rolls outward."""
    w = 0.07 * (math.sin(math.pi * min(1, 0.22 + 0.78 * v)) ** 0.6) * (1 - 0.25 * v)
    x = (2 * u - 1) * w
    curl = smoothstep(0.62, 1.0, v)
    y = 0.182 + 0.285 * v - 0.05 * curl**2
    z = 0.178 - 0.032 * v + 0.034 * curl + 0.014 * math.exp(-(((2 * u - 1) / 0.22) ** 2)) - 2.2 * x * x
    return (x, y, z)


for q in ring(8, start=22.5):
    m.add(sheet(leaf, 10, 14), "iron", frame=q, sheet=0.016, taper=0.3, smooth=70)
m.add(torus(0.128, 0.013, 48, 10), "trim", at=(0, 0.583, 0))

# ---- the post: ten flutes between two rings
Y0, Y1, SEG = 0.615, 1.47, 80
rows = []
for j in range(15):
    t = j / 14
    y = lerp(Y0, Y1, t)
    r = lerp(0.088, 0.062, t)
    d = 0.015 * smoothstep(0, 0.09, t) * smoothstep(1, 0.91, t)
    rows.append([(math.sin(a) * q, y, math.cos(a) * q) for a, q in ((i / SEG * TAU, r - d * abs(math.cos(i / SEG * TAU * 5)) ** 0.9) for i in range(SEG))])
m.add(grid(rows, closed_u=True), "iron", smooth=60)
neck = [(0, 1.45), (0.064, 1.45), (0.09, 1.47), (0.09, 1.5), (0.066, 1.52), (0.06, 1.56), (0.075, 1.6), (0.075, 1.65), (0.055, 1.69), (0.05, 1.74), (0.075, 1.8), (0.13, 1.835), (0.13, 1.86), (0, 1.86)]
m.add(lathe(fillet(neck, [0, 0.01, 0.012, 0.012, 0.012, 0.03, 0.02, 0.02, 0.03, 0.04, 0.04, 0.012, 0.01, 0], 3), 40), "iron")
m.add(torus(0.088, 0.012, 40, 10), "trim", at=(0, 1.485, 0))

# the ladder's rest, its ends turned; four scrolls carry the lantern
for s in (-1, 1):
    m.add(tube([(0.05 * s, 1.625, 0), (0.2 * s, 1.625, 0), (0.37 * s, 1.625, 0)], 0.022, 14), "iron")
    m.add(lathe(fillet([(0, -0.02), (0.032, -0.02), (0.032, 0.0), (0.026, 0.01), (0.044, 0.035), (0.044, 0.05), (0.02, 0.078), (0, 0.082)], [0, 0.005, 0.005, 0.005, 0.015, 0.015, 0.02, 0], 3), 24), "trim", at=(0.37 * s, 1.625, 0), rot=(0, 0, -90 * s))
for q in ring(4, start=45):
    hold = curve([(0.05, 1.56, 0), (0.12, 1.6, 0), (0.2, 1.69, 0), (0.285, 1.79, 0), (0.33, 1.845, 0)], 5)
    m.add(tube([(p[0], p[1], 0) for p in hold], 0.021, 10), "iron", frame=q @ turn((0, 1, 0), -90))
    m.add(tube(spiral(0.205, 1.795, 0.055, 0.018, -0.75, 1.25), lambda t: lerp(0.017, 0.013, t), 8), "iron", frame=q @ turn((0, 1, 0), -90))

# ---- the lantern's frame
SPLIT = 0.79  # where the clear pane ends and the small frosted lights begin
SILL_ = [(0, SILL - 0.01), (A0 - 0.02, SILL - 0.01), (A0 + 0.035, SILL + 0.005), (A0 + 0.035, SILL + 0.04), (A0 + 0.005, SILL + 0.055), (A0 - 0.03, SILL + 0.055), (0, SILL + 0.05)]
m.add(square(fillet(SILL_, [0, 0.01, 0.012, 0.012, 0.01, 0.005, 0], 3), 0.02, 8), "iron")
bar = lambda t, w=0.0: (lerp(A0, A1, t) + w, lerp(SILL + 0.045, EAVE + 0.01, t))
for q in ring(4):
    (a, ya), (b, yb) = bar(0, -0.008), bar(1, -0.008)
    m.add(tube([(a, ya, a), (b, yb, b)], 0.0235, 12), "iron", frame=q)
    # one pane: a real sheet of glass between the bars, and the bar that parts its small upper light from it
    lean = math.degrees(math.atan2(A1 - A0, yb - ya))
    c, yc = bar(SPLIT, -0.012)
    m.add(tube([(-c, yc, c), (0, yc, c), (c, yc, c)], 0.0145, 10), "iron", frame=q)
    for x in (-0.36, 0.36):
        d, yd = bar(1, -0.012)
        m.add(tube([(x * c, yc, c), (x * d, yd, d)], 0.012, 8), "iron", frame=q)
    ln = math.hypot(A1 - A0, yb - ya)
    # (cylinder glass is never flat: bowed a little it mirrors a streak, not a white slab; a printer leaves it out)
    face = move((0, ya, a - 0.012)) @ turn((1, 0, 0), lean)
    P = lambda u, v: ((2 * u - 1) * lerp(a, b, v), ln * v, 0.045 * (1 - (2 * u - 1) ** 2) - 0.02)
    m.add(sheet(lambda u, v: P(u, v * SPLIT), 14, 8), "glass", frame=q @ face, smooth=180, printed=False)
    m.add(sheet(lambda u, v: ((2 * u - 1) * lerp(a, b, lerp(SPLIT, 1, v)), ln * lerp(SPLIT, 1, v), 0), 12, 5), "frost", frame=q @ face, sheet=0.014, taper=0)

# ---- the roof: a pagoda in iron, hips, a crest of scrolls, the chimney, a finial
roof = [(0, EAVE - 0.004), (A1 - 0.03, EAVE - 0.004), (A1 + 0.07, EAVE + 0.004), (A1 + 0.085, EAVE + 0.02), (A1 + 0.085, EAVE + 0.05), (A1 + 0.05, EAVE + 0.066)]
hip = curve([(A1 + 0.045, EAVE + 0.066, 0), (0.36, EAVE + 0.125, 0), (0.255, EAVE + 0.205, 0), (0.185, EAVE + 0.29, 0), (0.155, EAVE + 0.36, 0)], 4)
m.add(square([*fillet(roof, [0, 0.01, 0.012, 0.014, 0.012, 0], 3), *[(p[0], p[1]) for p in hip[1:]], (0.0, EAVE + 0.36)], 0.012, 10), "iron", uv="box")
for q in ring(4):
    m.add(tube([(p[0] - 0.004, p[1] + 0.002, p[0] - 0.004) for p in hip], 0.0165, 8), "iron", frame=q)
    corner = spiral(0.045, 0.06, 0.062, 0.018, -1.9, -1.2)
    m.add(tube(corner, lambda t: lerp(0.019, 0.014, t), 8), "trim", frame=q @ move((A1 + 0.055, EAVE + 0.045, A1 + 0.055)) @ turn((0, 1, 0), -45))
    for s in (-1, 1):  # two scrolls back to back, a bud between them
        m.add(tube([(p[0] * s, p[1], 0) for p in spiral(0.088, 0.062, 0.058, 0.017, -2.2, 1.35)], lambda t: lerp(0.0165, 0.013, t), 8), "trim", frame=q @ move((0, EAVE + 0.055, A1 + 0.055)))
    m.add(lathe(fillet([(0, -0.02), (0.02, 0.0), (0.03, 0.06), (0.014, 0.11), (0, 0.135)], [0, 0.01, 0.03, 0.02, 0], 4), 16), "trim", at=(0, 0, 0), frame=q @ move((0, EAVE + 0.055, A1 + 0.055)))
Y = EAVE + 0.35
stack = [(0, 0), (0.175, 0), (0.175, 0.025), (0.1, 0.045), (0.1, 0.13), (0.15, 0.145), (0.205, 0.14), (0.21, 0.155), (0.17, 0.2), (0.1, 0.235), (0.05, 0.25), (0.042, 0.28), (0, 0.28)]
m.add(lathe(fillet(stack, [0, 0.008, 0.008, 0.01, 0.01, 0.006, 0.006, 0.008, 0.04, 0.04, 0.02, 0.01, 0], 3), 48), "iron", at=(0, Y, 0))
for q in ring(10):  # its vents
    m.add(tube([(0, Y + 0.035, 0.132), (0, Y + 0.132, 0.132)], 0.014, 8), "iron", frame=q)
fin = [(0, 0), (0.03, 0.0), (0.03, 0.02), (0.02, 0.03), (0.05, 0.065), (0.05, 0.08), (0.018, 0.115), (0.013, 0.14), (0.02, 0.155), (0.006, 0.215), (0, 0.22)]
m.add(lathe(fillet(fin, [0, 0.005, 0.005, 0.01, 0.02, 0.02, 0.02, 0.01, 0.01, 0.003, 0], 4), 28), "trim", at=(0, Y + 0.275, 0))

# ---- the burner, and its flame in a gallery of brass
burn = [(0, 0), (0.12, 0), (0.12, 0.018), (0.05, 0.03), (0.034, 0.045), (0.034, 0.055), (0.066, 0.075), (0.066, 0.092), (0.03, 0.1), (0, 0.1)]
m.add(lathe(fillet(burn, [0, 0.006, 0.006, 0.015, 0.015, 0.012, 0.01, 0.008, 0.005, 0], 4), 36), "trim", at=(0, SILL + 0.045, 0))


def fire(h, r0, k):
    """A gas flame: three tongues that turn a little and close to one point."""
    rows = []
    for j in range(23):
        t = j / 22
        r = r0 * math.sin(math.pi * min(1.0, t**0.55)) ** 0.8 * (1 - 0.45 * t) + 0.0005
        d = 0.3 * smoothstep(0.02, 0.3, t)
        rows.append([(r * (1 - d + d * math.cos(3 * (a - 2.2 * t - k))) * math.sin(a), h * t, r * (1 - d + d * math.cos(3 * (a - 2.2 * t - k))) * math.cos(a)) for a in (i / 40 * TAU for i in range(40))])
    return grid(rows, closed_u=True, tip=np.repeat([smoothstep(0.3, 0.95, j / 22) for j in range(23)], 40))


m.add(fire(0.345, 0.115, 0.3), "flame", at=(0, SILL + 0.14, 0), moves=[dict(kind="open", **{"from": 0.7}, scale=1.12), dict(kind="sway", axis=[0.5, 0, 1], amount=2, period=3.1)], smooth=180)

# ---- the bench: two cast ends, boards bolted to them
bench = move((1.2, 0, 0.1)) @ turn((0, 1, 0), -32)  # turned a little toward the lamp
HALF = 0.66
bow = lambda z: 0.475 - 0.028 * math.cos(z / 0.24 * math.pi / 2) + 0.03 * smoothstep(0.1, 0.26, z) * 0
back = curve([(0, 0.44, -0.235), (0, 0.56, -0.262), (0, 0.78, -0.312), (0, 1.0, -0.375), (0, 1.075, -0.41)], 5)
for s in (-1, 1):
    f = bench @ move((s * (HALF - 0.09), 0, 0)) @ turn((0, 1, 0), -90)  # (drawn in x–y, x toward the viewer)
    iron = lambda pts, r=0.023, n=5: m.add(tube(curve([(*p, 0) for p in pts], n), r, 10, flat=(1.0, 1.35)), "iron", frame=f @ size((1, 1, 1)))
    iron([(0.315, 0.012), (0.285, 0.05), (0.215, 0.16), (0.2, 0.28), (0.245, 0.4), (0.262, 0.462)], lambda t: lerp(0.026, 0.021, t))
    iron([(-0.36, 0.012), (-0.325, 0.05), (-0.235, 0.18), (-0.2, 0.32), (-0.232, 0.46), (-0.262, 0.56), (-0.312, 0.78), (-0.375, 1.0), (-0.42, 1.09), (-0.465, 1.1), (-0.478, 1.06), (-0.45, 1.045)], lambda t: lerp(0.027, 0.018, t))
    iron([(0.262, 0.46), (0.12, 0.437), (0.0, 0.43), (-0.12, 0.432), (-0.235, 0.45)], 0.022)
    # the arm: out of the back, forward, and rolled down on itself
    iron([(-0.292, 0.7), (-0.12, 0.735), (0.08, 0.722), (0.22, 0.715), (0.3, 0.675), (0.305, 0.605), (0.25, 0.575), (0.205, 0.61), (0.225, 0.65)], lambda t: lerp(0.024, 0.016, t))
    iron([(0.262, 0.46), (0.31, 0.53), (0.312, 0.6)], 0.018)
    for pts in (spiral(-0.06, 0.585, 0.105, 0.026, 2.6, 1.3), spiral(0.02, 0.3, 0.1, 0.024, 0.5, -1.3)):
        m.add(tube(pts, lambda t: lerp(0.018, 0.013, t), 8), "iron", frame=f)
    iron([(0.206, 0.2), (0.13, 0.215), (0.105, 0.265)], 0.015)
    iron([(-0.222, 0.2), (-0.13, 0.2), (-0.06, 0.24)], 0.015)
    for z in (0.318, -0.362):
        m.add(lathe(fillet([(0, 0), (0.045, 0), (0.045, 0.012), (0.02, 0.03), (0, 0.032)], [0, 0.004, 0.006, 0.01, 0], 3), 20), "iron", frame=f @ move((z, 0, 0)))
m.add(tube([(-HALF + 0.09, 0.2, -0.225), (0, 0.2, -0.225), (HALF - 0.09, 0.2, -0.225)], 0.016, 10), "iron", frame=bench)

rnd = random.Random(12)


def slat(w, t):
    """A board, its grain along its length."""
    ob = dice(box(2 * HALF, t, w, 0.012, 3), 0.11, "x")
    p, off = points(ob), rnd.random()
    layer = ob.data.uv_layers.new(name="uv")
    layer.data.foreach_set("uv", np.array([(p[l.vertex_index][1] + p[l.vertex_index][2] + off, p[l.vertex_index][0] + 3 * off) for l in ob.data.loops], np.float32).reshape(-1))
    return ob



bolt = lambda: lathe([(0, 0.013), (0.0125, 0.01), (0.017, 0.0)][::-1], 14)
for i in range(5):
    z = lerp(-0.175, 0.225, i / 4)
    y = 0.452 + 0.03 * ((z + 0.02) / 0.24) ** 2 + 0.017
    tilt = -7 * (z + 0.02) / 0.24
    fr = bench @ move((rnd.uniform(-0.006, 0.006), y, z)) @ turn((1, 0, 0), tilt)
    m.add(slat(0.083, 0.034), "wood", frame=fr)
    for s in (-1, 1):
        m.add(bolt(), "trim", frame=fr @ move((s * (HALF - 0.09), 0.016, 0)))
for i, y in enumerate((0.6, 0.735, 0.87, 1.005)):
    k = min(range(len(back)), key=lambda j: abs(back[j][1] - y))
    z = back[k][2]
    a = math.degrees(math.atan2(back[k + 1][2] - back[k - 1][2], back[k + 1][1] - back[k - 1][1]))
    fr = bench @ move((rnd.uniform(-0.006, 0.006), y, z + 0.036)) @ turn((1, 0, 0), 90 + a)
    m.add(slat(0.108, 0.032), "wood", frame=fr)
    for s in (-1, 1):
        m.add(bolt(), "trim", frame=fr @ move((s * (HALF - 0.09), 0.015, 0)))


# ---- leaves come down: a few on the seat, a few on the ground
def fallen(sz, curl, seed):
    def at(u, v):
        w = 0.36 * math.sin(math.pi * v**0.8) ** 0.8
        x = (2 * u - 1) * w
        return (x * sz, (curl * (x * x * 2.2 + (v - 0.5) ** 2 * 1.1) + 0.05 * math.sin(4 * v + seed)) * sz, (0.5 - v) * sz)

    return sheet(at, 8, 12, tip=lambda u, v: 0.15 + 0.7 * abs(2 * u - 1))


LEAVES = [(-0.34, 0.488, 0.1, 0.19, 40), (-0.16, 0.482, -0.02, 0.16, 200), (0.3, 0.487, 0.05, 0.17, 100)]
for i, (x, y, z, s, a) in enumerate(LEAVES):
    m.add(fallen(s, 0.7, i), "leaf", frame=bench @ move((x, y, z)) @ turn((0, 1, 0), a), sheet=0.007, smooth=180)
for i, (x, z, s, a) in enumerate([(0.4, 0.5, 0.19, 30), (-0.42, 0.3, 0.17, 160), (0.86, 0.78, 0.2, 250), (1.86, 0.3, 0.16, 70)]):
    m.add(fallen(s, 0.8, i + 4), "leaf", at=(x, 0.012, z), rot=(0, a, 0), sheet=0.007, smooth=180)

m.finish(quick="--quick" in sys.argv)
