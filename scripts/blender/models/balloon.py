"""熱氣球 — a hot-air balloon seen a little from below, its burner lighting the whole envelope from inside.

Sixteen gores of cloth, each blown out between two load tapes; a cream zigzag is sewn in round the widest
part. The cloth lets light through (`through=`) and the flame shines (`shines`): in a verse a pilot light warms
the mouth, in a chorus the flame opens and the envelope glows like a lantern from the bottom up.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("balloon", seed=9)
# (one cloth is thinner than the other: lit from inside, and in print, the stripes stay two)
for k, thin, paint in (("a", 0.24, dict(tone=0.25, tipTone=0.25)), ("b", 0.42, dict(tone=0.62, tipTone=0.62)), ("c", 0.2, dict(tone=0.8, tipTone=0.8))):
    m.skin(k, detail="weave", scale=0.5, bump=0.03, tint=0.1, through=thin, deep=0.5, sheen=0.25, **paint)
m.skin("band", detail="none", color="acc", tone=0.42, rough=0.8)
m.skin("rope", detail="rope", scale=0.12, bump=0.12)
m.skin("wicker", detail="none", tint=0.3)
m.skin("leather", detail="none", coat=0.4)
m.skin("brass", detail="none")
m.skin("person", detail="none", sheen=0.4)
m.skin("flame", core=0.9)
m.shines("flame", 0, power=18.0, ball=0.75)  # (the ball: the lit air inside, or the crown would see nothing of it)

_add = m.add


def lean(ob, mat, smooth=62, **kw):
    """What has no pattern needs no place on it (`uv`), nor a vertex for every seam of it: a third fewer points."""
    if m.skins[mat].get("detail") == "none":
        bake_down(ob)
        for a in list(ob.data.uv_layers):
            ob.data.uv_layers.remove(a)
        ob.data.uv_layers.new(name="uv", do_init=False).data.foreach_set("uv", np.zeros(len(ob.data.loops) * 2, np.float32))
    return _add(ob, mat, smooth=smooth, **kw)


m.add = lean

GORES = 16
PROF = [(0.4, 0.0), (0.6, 0.24), (0.82, 0.55), (1.04, 0.9), (1.17, 1.3), (1.185, 1.62), (1.08, 1.94), (0.85, 2.2), (0.5, 2.38), (0.14, 2.44)]
_line = np.array(curve([(*p, 0) for p in PROF], 12))[:, :2]
_run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(_line, axis=0), axis=1))])
_run /= _run[-1]


def side(v):
    """The outline along a load tape, mouth (v = 0) to crown (1): radius, height."""
    return float(np.interp(v, _run, _line[:, 0])), float(np.interp(v, _run, _line[:, 1]))


def skin(i, u, v, swell=1.0):
    """A point of gore i: between its two tapes the cloth is blown out, and hangs in small folds at the mouth."""
    r, y = side(v)
    r0, y0 = side(max(0, v - 0.01))
    r1, y1 = side(min(1, v + 0.01))
    n = np.array([y1 - y0, r0 - r1])
    n /= np.linalg.norm(n)
    round_ = math.sin(math.pi * u) ** 0.72
    b = 0.1 * r * round_ * smoothstep(-0.05, 0.3, v) * smoothstep(1.04, 0.8, v) * swell
    b += 0.012 * math.sin(3 * math.pi * u) * smoothstep(0.3, 0.02, v)
    a = (i + u) / GORES * TAU
    flat = math.cos(math.pi / GORES) / math.cos(math.pi / GORES * (2 * u - 1))  # (a chord between the tapes, not an arc)
    q = r * flat + b * n[0]
    return (q * math.sin(a), y + b * n[1], q * math.cos(a))


def envelope(nu, nv, sheet_, add, zig=True):
    """The gores in their two colours, the zigzag sewn in between their lower and upper halves."""
    peak = lambda u: 1 - abs(2 * u - 1)
    for i in range(GORES):
        up = i % 2
        lo, hi = lambda u: 0.45 + 0.075 * peak(u), lambda u: 0.56 + 0.075 * peak(u)
        parts = [("ab"[up], lambda u: 0.0, lo, nv), ("c", lo, hi, max(3, nv // 4)), ("ba"[up], hi, lambda u: 1.0, nv)] if zig else [("ab"[up], lambda u: 0.0, lambda u: 1.0, nv)]
        for mat, f, g, n in parts:
            add(sheet(lambda u, v: skin(i, u, lerp(f(u), g(u), v)), nu, n), mat, sheet=sheet_, taper=0, smooth=70)


fly = dict(group="all")
envelope(10, 16, 0.012, lambda ob, mat, **k: m.add(ob, mat, **k, **fly))
for q in ring(GORES):  # the load tapes, down in the valleys, and the seams of the zigzag between them
    m.add(tube([(0, y, r + 0.004) for r, y in (side(v / 34) for v in range(35))], 0.016, 6), "leather", frame=q, **fly)

# ---- the crown: a cap over the vent, its ring, the tapes run into it
r, y = side(1)
cap = [(0, 0.05), (0.09, 0.045), (0.16, 0.02), (0.215, -0.02), (0.21, -0.035), (0.14, -0.012), (0, 0.02)]
m.add(lathe([(p, y + q) for p, q in cap][::-1], 48), "c", smooth=60, **fly)
m.add(torus(0.215, 0.018, 64, 8), "leather", at=(0, y - 0.022, 0), **fly)
m.add(torus(0.045, 0.014, 24, 8), "brass", at=(0, y + 0.055, 0), **fly)

# ---- the mouth: a hem with a rope in it, a short skirt inside the cables (a deep one hides the lit inside, and leaves two gaps like eyes)
RM, _ = side(0)
m.add(torus(RM + 0.004, 0.024, 96, 8), "leather", at=(0, 0.0, 0), **fly)


def skirt(u, v):
    a = u * TAU
    r = lerp(RM - 0.045, RM - 0.012, v) * (1 + 0.035 * math.cos(8 * a) * (1 - v))
    return (r * math.sin(a), lerp(-0.05 - 0.008 * math.cos(8 * a), 0.0, v), r * math.cos(a))


m.add(sheet(skirt, 96, 6), "c", sheet=0.012, taper=0, smooth=70, **fly)

# ---- the burner: a square frame on four poles, two cans with their coils, the flame between them
FR, FY, RIM, LOW = 0.235, -0.42, -0.83, -1.26
corner = [(FR * x, FR * z) for x, z in ((1, 1), (1, -1), (-1, -1), (-1, 1))]
m.add(tube(fillet([(x, FY, z) for x, z in corner], 0.06, 5, closed=True), 0.0225, 10, closed=True), "brass", **fly)
for d in (-0.075, 0.075):
    m.add(tube([(-FR, FY, d), (FR, FY, d)], 0.015, 8), "brass", **fly)
for d in (-0.085, 0.085):
    m.add(lathe(fillet([(0, -0.07), (0.05, -0.07), (0.055, -0.02), (0.075, 0.0), (0.075, 0.03), (0.05, 0.035), (0, 0.035)], [0, 0.01, 0.01, 0.01, 0.01, 0.006, 0], 3), 28), "leather", at=(d, FY + 0.0, 0), **fly)
    coil = [((0.062 + 0.012 * t) * math.sin(t * 5 * TAU) + d, FY + 0.045 + 0.13 * t, (0.062 + 0.012 * t) * math.cos(t * 5 * TAU)) for t in (i / 90 for i in range(91))]
    m.add(tube(coil, 0.0125, 6), "brass", **fly)
drop = curve([(0.03, 0), (0.042, 0.03), (0.055, 0.1), (0.056, 0.18), (0.042, 0.29), (0.022, 0.42), (0.007, 0.51), (0, 0.54)], 4)
for d, k in ((-0.085, 0.94), (0.085, 1.06)):
    lick = lathe([(max(0, p[0]) * k, p[1] * k) for p in drop], 22, tip=lambda p: smoothstep(0.1, 0.95, p[1] / 0.55))
    lick = bend(lick, lambda x, y, z: (x - d * 0.8 * smoothstep(0, 0.36, y) + 0.012 * math.sin(y * 13 + d * 40), y, z + 0.01 * math.sin(y * 11 + d * 50)))
    m.add(lick, "flame", at=(d, FY + 0.075, 0), copy=0.5 + d, smooth=180, moves=[dict(kind="sway", axis=[0.4, 0, 1], amount=4, period=1.9 + d * 4), dict(kind="open", **{"from": 0.5}, scale=1.3)], **fly)

# ---- the cables, from every second tape to the frame, a brass eye where they meet it
for j, (x, z) in enumerate(corner):
    base = math.atan2(x, z)
    for s in (-1, 1):
        a = base + s * TAU / GORES
        top = np.array([(RM + 0.018) * math.sin(a), 0.0, (RM + 0.018) * math.cos(a)])
        end = np.array([x, FY + 0.02, z])
        m.add(tube([top, (top + end) / 2, end], 0.0135, 6), "rope", **fly)
        m.add(tube([lerp(top, end, 0.8), lerp(top, end, 0.93)], 0.021, 10), "brass", **fly)
    m.add(torus(0.032, 0.013, 18, 8), "brass", at=(x, FY + 0.03, z), rot=(90, 0, math.degrees(base)), **fly)

# ---- the basket: willow woven round stakes, a padded rim, a rail to land on
BW, BD, BR = 0.31, 0.25, 0.1  # half its width and depth at the rim, how round its corners are


def hoop(y, n, g=0.0):
    """The basket's outline at a height (narrower at its foot), n points an equal step apart."""
    k = lerp(0.86, 1.0, smoothstep(LOW, RIM, y))
    p = np.array(fillet([(BW + g, 0, BD + g), (BW + g, 0, -BD - g), (-BW - g, 0, -BD - g), (-BW - g, 0, BD + g)], BR + g, 8, closed=True))
    q = np.concatenate([p, p[:1]])
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    t = np.arange(n) / n * s[-1]
    out = np.stack([np.interp(t, s, q[:, c]) for c in range(3)], 1)
    d = np.roll(out, -1, 0) - np.roll(out, 1, 0)
    nor = np.stack([-d[:, 2], 0 * d[:, 0], d[:, 0]], 1)
    nor /= np.linalg.norm(nor, axis=1)[:, None]
    nor *= np.sign((nor * out).sum(1))[:, None]
    return out * (k, 1, k) + (0, y, 0), nor


STAKES, ROWS = 36, 12
for j in range(ROWS):
    y = lerp(LOW + 0.035, RIM - 0.03, j / (ROWS - 1))
    p, n = hoop(y, STAKES * 2)
    wave = np.where(np.arange(STAKES * 2) % 2 == 0, np.where((np.arange(STAKES * 2) // 2 + j) % 2 == 0, 1.0, -1.0), 0.0)
    m.add(tube(p + n * (0.0115 * wave)[:, None], 0.0178, 6, closed=True), "wicker", tip=lambda x, y, z: 0.5, smooth=70, **fly)
foot, _ = hoop(LOW, STAKES)
head, _ = hoop(RIM, STAKES)
for a, b in zip(foot, head):
    m.add(tube([a, (a + b) / 2, b], 0.0125, 5), "wicker", smooth=70, **fly)
inner = [hoop(y, 40, -0.028)[0] for y in (LOW + 0.03, lerp(LOW, RIM, 0.5), RIM)]
m.add(grid([list(q) for q in inner][::-1], closed_u=True), "leather", **fly)
low, _ = hoop(LOW + 0.02, 40)
m.add(extrude([(p[0], p[2]) for p in low], 0.04, 0.012), "leather", at=(0, LOW + 0.01, 0), rot=(90, 0, 0), **fly)
rim, _ = hoop(RIM + 0.012, 56)
m.add(tube(rim, 0.036, 12, closed=True), "leather", **fly)
for s in np.linspace(0, 56, 14, endpoint=False).astype(int):  # its stitched bands
    d = rim[(s + 1) % 56] - rim[s - 1]
    m.add(torus(0.0375, 0.0095, 12, 5), "band", at=rim[s], rot=(90, math.degrees(math.atan2(d[0], d[2])), 0), **fly)
for y in (LOW + 0.02,):
    p, _ = hoop(y, 48, 0.012)
    m.add(tube(p, 0.024, 8, closed=True), "leather", **fly)
for x, z in corner:  # the poles, sleeved in leather
    a = np.array([math.copysign(BW - 0.055, x), RIM - 0.05, math.copysign(BD - 0.045, z)])
    m.add(tube([a, (x, FY, z)], 0.0225, 10), "leather", **fly)
    m.add(tube([a + (0, 0.06, 0), a + (0, 0.085, 0)], 0.031, 12), "brass", **fly)


# ---- sandbags over the rim, a hank of rope
def bag(at, turned, k=1.0):
    prof = fillet([(0, -0.2), (0.06, -0.2), (0.084, -0.155), (0.06, -0.06), (0.022, -0.008), (0.018, 0.004), (0.04, 0.028), (0.03, 0.034), (0, 0.02)], [0, 0.03, 0.05, 0.04, 0.012, 0.004, 0.006, 0.004, 0], 2)
    sack = rough(lathe(prof, 18), 0.007, 14.0, 2, seed=int(turned * 7) % 9)
    m.add(sack, "band", at=at, rot=(0, turned, 0), scale=(k, k, k * 0.86), smooth=70, **fly)
    m.add(torus(0.02 * k, 0.0125, 16, 6), "leather", at=np.array(at) + (0, -0.002, 0), **fly)
    m.add(tube([np.array(at) + (0, 0.0, 0), np.array(at) + (0, 0.1, 0)], 0.0125, 6), "rope", **fly)


for t, k in ((0.045, 0.85), (0.19, 0.76), (0.44, 0.85), (0.6, 0.8), (0.9, 0.78)):
    i = int(t * 200)
    p, n = hoop(RIM - 0.1, 200)
    q = p[i] + n[i] * 0.075
    bag(tuple(q), math.degrees(math.atan2(n[i][0], n[i][2])), k)
p, n = hoop(RIM - 0.16, 200)
i = 62
f = np.eye(4)
f[:3, 2], f[:3, 1] = n[i], (0, 1, 0)
f[:3, 0] = np.cross((0, 1, 0), n[i])
f[:3, 3] = p[i] + n[i] * 0.045
for k in range(4):
    line = [((0.05 + 0.008 * k) * math.sin(t), (0.085 + 0.007 * math.sin(k * 2)) * math.cos(t), 0.011 * math.sin(k * 3.1 + t)) for t in (i_ / 26 * TAU for i_ in range(26))]
    m.add(tube(line, 0.0135, 6, closed=True), "rope", frame=f, **fly)


# ---- two people at the rim, small
def melt(parts, keep, step):
    ob = join(*parts)
    modify(ob, "REMESH", mode="VOXEL", voxel_size=step)
    modify(ob, "SMOOTH", factor=0.5, iterations=4)
    modify(ob, "DECIMATE", ratio=keep)
    return bake_down(ob)


def ball(r, at, k=(1, 1, 1), seg=16):
    return place(sphere(r, seg, seg * 2 // 3), at=at, scale=k)


def somebody(at, heading, arm=None, hair="short", nod=0.0, k=0.74):
    """Head and shoulders, facing −x before they are turned."""
    face_ = [ball(0.066, (0, 0.5, 0), (1.02, 1.2, 0.88)), ball(0.04, (-0.026, 0.448, 0), (1.05, 0.85, 0.95)), ball(0.0165, (-0.07, 0.492, 0), (1.0, 1.25, 0.75), 12), tube([(0.018, 0.36, 0), (0.008, 0.46, 0)], 0.034, 10)]
    top = [ball(0.073, (0.014, 0.525, 0), (1.0, 1.02, 0.98)), ball(0.05, (0.036, 0.48, 0), (0.9, 1.1, 1.25))]
    if hair == "long":
        top += [ball(0.066, (0.045, 0.41, 0), (0.75, 1.6, 1.12)), ball(0.05, (0.09, 0.34, 0.02), (1.1, 1.2, 0.9))]
    torso = lathe([(0, 0.0), (0.1, 0.0), (0.108, 0.08), (0.114, 0.18), (0.118, 0.26), (0.108, 0.315), (0.075, 0.355), (0.045, 0.385), (0, 0.388)], 24)
    coat = [place(torso, at=(0.02, 0, 0), scale=(0.76, 1, 1.3)), place(torus(0.047, 0.019, 20, 8), at=(0.012, 0.385, 0), rot=(0, 0, 12))]
    hands = []
    for sd in (1, -1):
        if sd == arm:  # waving
            line, hand = [(0.02, 0.3, sd * 0.125), (-0.03, 0.42, sd * 0.25), (-0.04, 0.62, sd * 0.27)], (-0.04, 0.655, sd * 0.275)
        else:
            line, hand = [(0.02, 0.3, sd * 0.132), (-0.02, 0.2, sd * 0.19), (-0.13, 0.17, sd * 0.13)], (-0.17, 0.17, sd * 0.12)
        coat += [tube(curve(line, 5), lambda t: lerp(0.046, 0.033, t), 10)]
        hands += [ball(0.029, hand, seg=10)]
    for q in (*face_, *top):
        place(q, at=(0, -0.4, 0))
        place(q, at=(0, 0.4, 0), rot=(0, 0, nod))
    for q, mat in ((melt(coat, 0.13, 0.014), "person"), (melt(top, 0.2, 0.011), "leather"), (join(melt(face_, 0.22, 0.011), *hands), "wicker")):
        m.add(q, mat, at=at, rot=(0, heading, 0), scale=(k, k, k), smooth=180, dense=0, **fly)


somebody((-0.165, RIM - 0.13, 0.1), 62, arm=-1, nod=-6)
somebody((0.03, RIM - 0.145, 0.1), 145, hair="long", nod=-14)

# ---- another one, far off
far = placed((2.0, 2.9, -5.2), (4, 30, -5), (0.62, 0.62, 0.62))
envelope(4, 9, 0.02, lambda ob, mat, **k: m.add(ob, mat, frame=far, aside=True, dense=0, **k))
for q in ring(8):
    m.add(tube([(0, 0, RM), (0, RIM, 0.2)], 0.014, 5), "rope", frame=far @ q, aside=True, dense=0)
m.add(lathe(fillet([(0, LOW), (0.2, LOW), (0.26, RIM), (0.22, RIM), (0.2, RIM - 0.05), (0, RIM - 0.05)], [0, 0.03, 0.02, 0.02, 0.0, 0], 2), 20), "wicker", frame=far, aside=True, dense=0)
m.add(lathe([(0.02, 0), (0.09, 0.06), (0.09, 0.16), (0.04, 0.32), (0, 0.4)], 12), "flame", frame=far @ move((0, FY, 0)), aside=True, dense=0)

m.finish(budget=59_000, quick="--quick" in sys.argv)
