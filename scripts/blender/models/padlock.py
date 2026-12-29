"""鎖與鏈 — an old brass padlock that holds two steel chains, and lets them fall in the chorus.

Three poses of the chains are worked out link by link, each hooked into the last: taut in the verse; still on the
hoop when it has sprung (half way); and open, the left chain down on the floor before the lock, the right one slack.
A link goes from one to the next by two moves of the rig's kind, in the same stretches of the opening as the hoop's.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403
from mathutils.geometry import delaunay_2d_cdt  # noqa: E402

m = Model("padlock", seed=2)
m.skin("steel", detail="none", tone=0.42, rough=0.17)
# dark iron: links as bright as the hoop flicker where they fall across a dark wall
m.skin("chain", detail="none", tone=0.26, rough=0.33)
m.skin("brass", detail="none", rough=0.2, tone=0.92)
m.skin("worn", detail="none", rough=0.27, tone=0.5)
m.skin("hole", detail="none")
L = dict(group="lock")


def even(pts, step):
    """A closed line through the points, its own points an even step apart, the inside on its left."""
    q = np.array([*pts, pts[0]])[:, :2]
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    t = np.arange(n := int(round(s[-1] / step))) / n * s[-1]
    return np.stack([np.interp(t, s, q[:, k]) for k in (0, 1)], 1)


def inward(p):
    d = np.roll(p, -1, 0) - np.roll(p, 1, 0)
    return np.stack([-d[:, 1], d[:, 0]], 1) / np.linalg.norm(d, axis=1)[:, None]


def from_edge(q, p):
    d = np.roll(p, -1, 0) - p
    q = np.atleast_2d(q)
    t = np.clip(((q[:, None] - p) * d).sum(2) / (d * d).sum(1), 0, 1)
    return np.linalg.norm(q[:, None] - p - d * t[..., None], axis=2).min(1)


def slab(line, face, thick, r, steps=5, cell=0.06):
    """A plate cut along `line`, its face at the height face(q), its edge a quarter round of radius r; open below."""
    nrm, n = inward(line), len(line)
    rows = [np.column_stack([line, np.full(n, face(line).min() - thick)])]
    for a in [math.pi / 2 * j / steps for j in range(steps + 1)]:
        q = line + nrm * r * (1 - math.cos(a))
        rows.append(np.column_stack([q, face(q) - r * (1 - math.sin(a))]))
    verts = [tuple(v) for row in rows for v in row]
    faces = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(len(rows) - 1) for i in range(n)]
    base, rim = (len(rows) - 1) * n, rows[-1][:, :2]
    lo, hi = rim.min(0), rim.max(0)
    g = np.array([(x + (cell / 2 if j % 2 else 0), y) for j, y in enumerate(np.arange(lo[1], hi[1], cell * 0.866)) for x in np.arange(lo[0], hi[0], cell)])
    a, b = rim, np.roll(rim, -1, 0)
    odd = ((a[:, 1] > g[:, None, 1]) != (b[:, 1] > g[:, None, 1])) & (g[:, None, 0] < (b[:, 0] - a[:, 0]) * (g[:, None, 1] - a[:, 1]) / np.where(b[:, 1] == a[:, 1], 1e-9, b[:, 1] - a[:, 1]) + a[:, 0])
    g = g[(odd.sum(1) % 2 == 1) & (from_edge(g, rim) > cell * 0.55)]
    vs, _, fs, own, _, _ = delaunay_2d_cdt([Vector(q) for q in np.concatenate([rim, g])], [(i, (i + 1) % n) for i in range(n)], [], 1, 1e-6)
    z = face(np.array([tuple(v) for v in vs]))
    at = {}
    for i, v in enumerate(vs):
        o = own[i][0] if own[i] else -1
        at[i] = base + o if 0 <= o < n else len(verts)
        if at[i] == len(verts):
            verts.append((v[0], v[1], float(z[i])))
    faces += [tuple(at[i] for i in f) for f in fs]
    return mesh("slab", verts, faces)


# ---- the body: two brass shells on a frame, heavy shoulders, sides that swell a little
RB, BAR = 0.29, 0.078  # the hoop: half its width, its bar
CASE = even(fillet([(-0.455, -0.43), (0.455, -0.43), (0.505, 0.0), (0.47, 0.43), (-0.47, 0.43), (-0.505, 0.0)], [0.12, 0.12, 0.9, 0.2, 0.2, 0.9], 10, closed=True), 0.028)
D = 0.2
# (its faces are pillows: a flat one would mirror one spot of the room, this one draws the lamps out over it)
full = lambda q: D - 0.02 + 0.085 * (1 - (q[:, 0] / 0.53) ** 2) * (1 - (q[:, 1] / 0.47) ** 2)
case = slab(CASE, full, 0.1, 0.075, steps=6)
m.add(case, "brass", smooth=60, **L)
m.add(place(slab(CASE, full, 0.1, 0.075, steps=6), scale=(1, 1, -1)), "brass", smooth=60, **L)
band = CASE - inward(CASE) * 0.014
m.add(grid([np.column_stack([band + inward(band) * k, np.full(len(band), z)]) for k, z in ((0.02, -0.062), (0.004, -0.058), (0, -0.05), (0, 0.05), (0.004, 0.058), (0.02, 0.062))], closed_u=True), "worn", smooth=50, **L)

# ---- the face plate, riveted on
PLATE = even(fillet([(-0.345, -0.335), (0.345, -0.335), (0.372, 0.0), (0.345, 0.3), (-0.345, 0.3), (-0.372, 0.0)], [0.06, 0.06, 0.6, 0.09, 0.09, 0.6], 8, closed=True), 0.026)
plate = lambda q: full(np.atleast_2d(np.asarray(q, float))) + 0.03
m.add(slab(PLATE, plate, 0.06, 0.014, steps=3), "worn", smooth=60, **L)
up = lambda x, y, z=0.0: move((x, y, float(plate((x, y))[0]) + z)) @ turn((1, 0, 0), 90)
rivet = [(0, 0.03), (0.015, 0.028), (0.028, 0.019), (0.036, 0.0), (0.036, -0.02)][::-1]
for x in (-0.285, 0.285):
    for y in (-0.27, 0.235):
        m.add(lathe(rivet, 24), "brass", frame=up(x, y), **L)

# ---- the stamped ring, the escutcheon with its keyhole, the cover swung aside
KY = -0.03
face = float(plate((0, KY))[0])
m.add(torus(0.232, 0.0165, 72, 10), "brass", frame=up(0, KY, 0.002), **L)
for q in ring(28, 0.196, "z"):
    m.add(sphere(0.0125, 10, 6, y0=0.0), "brass", frame=move((0, KY, face - 0.002)) @ q @ turn((1, 0, 0), 90), smooth=70, **L)
oval = [(0.118 * math.sin(-a / 56 * TAU), 0.155 * math.cos(a / 56 * TAU)) for a in range(56)]
w = math.asin(0.026 / 0.046)
key = [(0.046 * math.sin(a), 0.046 * math.cos(a)) for a in np.linspace(-math.pi + w, math.pi - w, 25)]
key = [(x, y + 0.038) for x, y in key] + [(0.043, -0.088), (0.034, -0.097), (-0.034, -0.097), (-0.043, -0.088)]
m.add(extrude([oval, key], 0.05, 0.012, 3), "brass", at=(0, KY, face + 0.02), smooth=50, **L)
m.add(extrude([(x * 0.6, y * 0.9) for x, y in oval], 0.012, 0.002, 1), "hole", at=(0, KY, face + 0.006), **L)
drop = [(0.066 * math.cos(a), 0.066 * math.sin(a) - 0.19) for a in np.linspace(math.pi, TAU, 17)] + [(0.024 * math.cos(a), 0.024 * math.sin(a)) for a in np.linspace(0, math.pi, 9)]
swing = move((0, KY + 0.128, face + 0.05)) @ turn((0, 0, 1), 62)
m.add(extrude(drop, 0.022, 0.008, 3), "steel", frame=swing @ move((0, 0, 0.007)), **L)
m.add(lathe(rivet, 20), "brass", frame=swing @ move((0, 0, 0.02)) @ turn((1, 0, 0), 90) @ size(0.72), **L)

# ---- the hoop: a long leg it turns on (right), a short one with its notch (left)
JOIN = 0.24  # how high its legs stand before they bend
for s in (-1, 1):
    m.add(lathe(fillet([(BAR + 0.002, -0.03), (0.118, -0.03), (0.118, 0.018), (0.104, 0.036), (BAR + 0.002, 0.036)], [0, 0, 0.012, 0.012, 0.006], 3), 40), "steel", at=(s * RB, 0.43, 0), **L)
    m.add(lathe([(0, 0.02), (BAR + 0.004, 0.02)], 24), "hole", at=(s * RB, 0.43, 0), **L)
hoop = [(0, -0.36, 0), (0, -0.2, 0), (0, 0.0, 0), (0, 0.12, 0)] + [(-RB + RB * math.cos(a), JOIN + RB * math.sin(a), 0) for a in np.linspace(0, math.pi, 30)] + [(-2 * RB, 0.12, 0), (-2 * RB, 0.0, 0), (-2 * RB, -0.10, 0)]
toe = [(-2 * RB, -0.10 - 0.075 * math.sin(a), 0) for a in np.linspace(0, math.pi / 2, 9)[1:]]  # its end is turned round
end = [BAR] * len(hoop) + [BAR * max(0.03, math.cos(a) ** 0.7) for a in np.linspace(0, math.pi / 2, 9)[1:]]
m.add(tube(hoop + toe, lambda t: end[int(round(t * (len(end) - 1)))], 26), "steel", group="bow", smooth=60)
m.add(torus(BAR - 0.004, 0.0125, 28, 8), "worn", group="bow", at=(-2 * RB, -0.085, 0))

# ---- the chains
R, W, H = 0.047, 0.142, 0.235  # a link: its bar, half its width and half its length along the bar's middle
SWAP = 0.45  # where the first stretch of the opening ends (the library's own moves say the same)


def link():
    """A round bar bent to an oval, thicker where it was welded, on one of its long sides."""
    pts = [(W * math.sin(a), H - W + W * math.cos(a), 0) for a in np.linspace(-math.pi / 2, math.pi / 2, 17)]
    pts += [(W, y, 0) for y in np.linspace(H - W, W - H, 10)[1:-1]]
    pts += [(-x, -y, 0) for x, y, _ in pts]
    return tube(pts, lambda t: R * (1 + 0.07 * math.exp(-(((t - 0.418) / 0.05) ** 2))), 14, closed=True)


def pose(open_):
    """The hoop's and the lock's places at a moment of the opening (their sways aside)."""
    g = {}
    for k, v in m.groups.items():
        rest = placed(v["at"], v["rot"]) @ kit_moved(v["move"], open_)
        g[k] = (g[v["parent"]] if v["parent"] else np.eye(4)) @ rest
    return g


def kit_moved(ms, open_):
    out = np.eye(4)
    for v in ms:
        if v["kind"] == "open":
            k = ease((open_ - v["begin"]) / (v["end"] - v["begin"]))
            out = out @ move(np.asarray(v["at"], float) * k) @ euler([q * k for q in v["rot"]])
    return out


unit = lambda v: np.asarray(v, float) / np.linalg.norm(v)


def on_hoop(bow, phi, d):
    """Where a chain that pulls along d sits on the hoop, phi degrees from its crown: the bar's middle, the first link's normal, d."""
    t = unit(bow[:3, :3] @ (math.cos(phi * RAD), -math.sin(phi * RAD), 0))
    q = (bow @ np.array([-RB + RB * math.sin(phi * RAD), JOIN + RB * math.cos(phi * RAD), 0, 1]))[:3]
    d = unit(np.asarray(d, float) - t * (t @ d))
    return q - d * (BAR + R), t, d


def chain(foot, n0, dirs):
    """The frames of links that go up from `foot` (the middle of the first one's lower bar), one hooked in the other."""
    out, n = [], unit(n0)
    at = np.asarray(foot, float)
    for k, d in enumerate(dirs):
        d = unit(d)
        if k:
            u = unit(d + last)
            at = at - u * 2 * R
            n = np.cross(d, n)
        n = unit(n - d * (n @ d))
        f = np.eye(4)
        f[:3, 0], f[:3, 1], f[:3, 2], f[:3, 3] = np.cross(d, n), d, n, at + d * H
        out.append(f)
        at, last = at + d * 2 * H, d
    return out


def angles(r):
    return [math.asin(clamp(-r[1, 2], -1, 1)) / RAD, math.atan2(r[0, 2], r[2, 2]) / RAD, math.atan2(r[1, 0], r[1, 1]) / RAD]


def step(a, b):
    """The move from frame a to frame b (a link turned half round is the same link: the nearer of the two)."""
    best = None
    for h in (0, 180):
        q = np.linalg.inv(a) @ b @ turn((0, 1, 0), h)
        e = angles(q)
        if best is None or sum(abs(x) for x in e) < sum(abs(x) for x in best[1]):
            best = (q[:3, 3], e, b @ turn((0, 1, 0), h))
    return best


COUNT = 15
lean = lambda s, a, z=0.0: (s * math.sin(a * RAD), math.cos(a * RAD), z)
shut, half, wide = pose(0.0), pose(SWAP), pose(1.0)
runs = {}
for side, s in (("left", -1), ("right", 1)):
    foot, n, d = on_hoop(shut["bow"], s * 38, lean(s, 38))
    a = chain(foot, n, [d] + [lean(s, 38)] * (COUNT - 1))
    foot, n, d = on_hoop(half["bow"], s * 42, lean(s, 44))
    b = chain(foot, n, [d] + [lean(s, x) for x in np.linspace(46, 37, COUNT - 1)])
    if s > 0:
        foot, n, d = on_hoop(wide["bow"], 58, lean(1, 58, 0.15))
        c = chain(foot, n, [d] + [lean(1, x, z) for x, z in zip([66, 62, 54, 46, 39, 34, 30, 27, 25, 24, 23, 22, 22, 22], [0.05, 0.0] + [0.0] * 12)])
    else:
        c = chain((-0.06, 0.150, 0.56), (0.05, 1, 1), [(-1, 0.0, -0.12), (-0.88, 0.05, -0.40), (-0.55, 0.62, -0.55), (-0.2, 1, -0.3), (-0.08, 1, -0.12)] + [(-0.05, 1, 0.0)] * (COUNT - 5))
    runs[side] = (a, b, c)
    up_ = np.linalg.inv(m.groups[side]["rest"])
    for k in range(COUNT):
        p1, r1, b2 = step(a[k], b[k])
        p2, r2, _ = step(b2, c[k])
        moves = [dict(kind="open", at=[float(x) for x in p1], rot=[float(x) for x in r1], begin=0, end=SWAP), dict(kind="open", at=[float(x) for x in p2], rot=[float(x) for x in r2], begin=SWAP, end=1)]
        m.add(link(), "chain", group=side, frame=up_ @ a[k], moves=moves, aside=k > 1, smooth=70, dense=0.4)


def check():
    """How far apart the bars of neighbouring links are, all the way open (0 = they touch)."""
    for o in (0, 0.2, 0.45, 0.6, 0.75, 0.9, 1):
        for side in runs:
            fr = [it["m"] @ kit_moved(it["moves"], o) for it in m.items if it["group"] == side]
            gap = [np.linalg.norm((f @ np.array([0, H, 0, 1]))[:3] - (g @ np.array([0, -H, 0, 1]))[:3]) - 2 * R for f, g in zip(fr, fr[1:])]
            along = [float(((f @ np.array([0, H, 0, 1]))[:3] - (g @ np.array([0, -H, 0, 1]))[:3]) @ unit(f[:3, 1] + g[:3, 1])) - 2 * R for f, g in zip(fr, fr[1:])]
            low = min(f[1, 3] - abs(f[1, 0]) * W - abs(f[1, 1]) * (H - W) - R for f in [m.groups[side]["rest"] @ f for f in fr])
            print(f"  {side} {o}: {' '.join(f'{x:+.2f}' for x in along[:9])}   lowest {low:.2f}")


if "--check" in sys.argv:
    check()
m.finish(quick="--quick" in sys.argv)
