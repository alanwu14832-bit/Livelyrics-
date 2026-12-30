"""一棵樹 — one old broad-crowned camphor, the kind that stands in every school yard.

The crown is chosen first, as rounded masses with sky between them; heavy limbs are led under them and the
branches grow into them by themselves (space colonisation), as thick as what they carry (the pipe model).
Trunk, roots and limbs are one skin; it is drawn out with the crown when that opens.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("tree", seed=8)
m.skin("bark", detail="bark", scale=0.55, bump=0.3, tint=0.45, wear=0.2)
m.skin("leaf", detail="none", coat=0.25, through=0.45, sheen=0.2, deep=0.5)
m.skin("shade", detail="none", deep=0.5)
m.skin("pale", detail="none", coat=0.25, through=0.45, sheen=0.2, deep=0.5)
rnd = np.random.default_rng(8)

# ---------------------------------------------------------------- the crown: masses of leaves (x, y, z, radius), by cluster
MASSES = {
    "c0": [(-1.56, 1.72, 0.10, 0.38), (-1.08, 2.10, 0.32, 0.47), (-1.10, 2.02, -0.44, 0.41)],
    "c1": [(1.20, 2.26, 0.24, 0.47), (1.24, 2.12, -0.46, 0.41), (1.68, 1.80, 0.00, 0.37)],
    "c2": [(0.14, 2.98, 0.02, 0.50), (0.08, 2.66, -0.56, 0.42)],
    "c3": [(-0.58, 2.66, 0.08, 0.48), (-0.60, 2.44, -0.58, 0.40)],
    "c4": [(0.78, 2.68, 0.06, 0.45), (0.74, 1.94, 0.62, 0.32)],
    "c5": [(0.10, 2.32, 0.62, 0.42), (-0.52, 1.88, 0.66, 0.30)],
}
ALL = [q for v in MASSES.values() for q in v]


def noisy(p, scale, amount, seed=0):
    # (mathutils' own noise_vector gives other numbers in every run)
    o = [Vector((seed * 5.1 + k * 31.7, seed * 9.7 - k * 17.3, seed * 2.3 + k * 7.9)) for k in range(3)]
    return np.array([[amount * noise.noise(Vector(q) * scale + v) for v in o] for q in p])


# ---------------------------------------------------------------- the wood: a list of nodes, each with the one it grew from
P, UP = [], []


def grow(path, parent):
    for q in path:
        P.append(np.array(q, float))
        UP.append(parent)
        parent = len(P) - 1
    return parent


STEP = 0.06


def led(pts):
    """A curve through the points in even steps, not quite straight: old wood has changed its mind."""
    c = np.array(curve([np.array(p, float) for p in pts], 24))
    ln = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))])
    t = np.linspace(0, ln[-1], int(ln[-1] / STEP) + 1)
    q = np.stack([np.interp(t, ln, c[:, k]) for k in range(3)], 1)
    away = np.minimum(1, t / 0.35)[:, None]
    return q + noisy(q, 2.6, 0.075, 3) * away


TRUNK = [(0.0, -0.06, 0.0), (0.05, 0.32, 0.03), (-0.045, 0.74, 0.0), (0.05, 1.18, 0.0)]
fork = grow(led(TRUNK), -1)
F = P[fork]
low = fork - 3
for start, pts in (
    (low, [(-0.42, 1.44, 0.12), (-0.78, 1.60, 0.10), (-1.12, 1.80, -0.02)]),
    (fork, [(0.42, 1.44, -0.04), (0.78, 1.72, -0.10), (1.16, 1.88, -0.06)]),
    (fork, [(0.06, 1.56, -0.12), (-0.02, 1.98, -0.16), (0.10, 2.42, -0.16)]),
    (fork, [(0.24, 1.46, 0.22), (0.40, 1.78, 0.32), (0.62, 2.16, 0.24)]),
    (fork, [(-0.12, 1.50, -0.20), (-0.34, 1.86, -0.32), (-0.52, 2.16, -0.28)]),
    (low, [(-0.10, 1.42, 0.26), (-0.20, 1.74, 0.40), (-0.28, 2.00, 0.42)]),
):
    grow(led([P[start], *pts])[1:], start)

goals = []
for x, y, z, r_ in ALL:
    for _ in range(15):
        d = rnd.normal(size=3)
        goals.append(np.array([x, y, z]) + d / np.linalg.norm(d) * r_ * 0.86 * rnd.uniform(0.2, 1) ** 0.5 * [1, 0.8, 1])
goals = np.array(goals)
for _ in range(60):
    if not len(goals):
        break
    p = np.array(P)
    d = np.linalg.norm(goals[:, None] - p[None], axis=2)
    d[:, : fork + 5] = 9
    near = d.argmin(1)
    for i in np.unique(near[d.min(1) < 0.9]):
        to = goals[near == i] - P[i]
        w = (to / np.linalg.norm(to, axis=1)[:, None]).sum(0)
        back = P[i] - P[UP[i]]
        w = w / (np.linalg.norm(w) + 1e-9) + 0.55 * back / np.linalg.norm(back) + rnd.normal(size=3) * 0.16
        grow([P[i] + w / np.linalg.norm(w) * STEP], int(i))
    p = np.array(P)
    goals = goals[np.linalg.norm(goals[:, None] - p[None], axis=2).min(1) > 0.10]
P = np.array(P)
kids = [[] for _ in P]
for i, u in enumerate(UP):
    if u >= 0:
        kids[u].append(i)
EXP, TWIG = 2.1, 0.0075
R = np.zeros(len(P))
for i in range(len(P) - 1, -1, -1):  # (a child always comes after its parent)
    R[i] = (TWIG**EXP + sum(R[k] ** EXP for k in kids[i])) ** (1 / EXP) if kids[i] else TWIG
R = np.minimum(R * 0.165 / R[fork], 0.17)
R = np.maximum(R, TWIG)
h = P[:, 1]
R[: fork + 1] = 0.178 + 0.035 * smoothstep(0.6, 0.0, h[: fork + 1])


def chains():
    """The wood as lines: each follows its thickest child to the end, the others begin where they leave it."""
    out, start = [], [(0, None)]
    while start:
        i, src = start.pop()
        line = ([src] if src is not None else []) + [i]
        while kids[line[-1]]:
            ks = sorted(kids[line[-1]], key=lambda k: -R[k])
            start += [(k, line[-1]) for k in ks[1:]]
            line.append(ks[0])
        out.append(line)
    return out


THICK = 0.026
heavy, twigs = [], []
for line in chains():
    if len(line) < 2:
        continue
    p, r_ = P[line].copy(), R[line].copy()
    if line[0] != 0:
        r_[0] = min(r_[0], r_[1] * 1.25)
    for _ in range(2):
        p[1:-1] = (p[:-2] + 2 * p[1:-1] + p[2:]) / 4
        r_[1:-1] = (r_[:-2] + 2 * r_[1:-1] + r_[2:]) / 4
    n = int(np.argmax(r_ < THICK)) if (r_ < THICK).any() else len(line)
    if n >= 2:
        k = min(len(line), n + 2)  # (its end runs on inside the twig that goes on from it)
        heavy.append((p[:k], r_[:k]))
    s = max(0, n - 1)
    if len(line) - s >= 2:
        twigs.append((p[s:], r_[s:]))

# ---------------------------------------------------------------- one skin for trunk, roots and limbs
at = lambda q, r_: (lambda t: float(np.interp(t * (len(q) - 1), np.arange(len(q)), r_)))
solids, bones = [], []
for p, r_ in heavy:
    solids.append(tube(p, at(p, r_), 16))
    bones.append((p, r_))
ROOTS = 8
for i in range(ROOTS):
    a = i / ROOTS * TAU + rnd.uniform(-0.22, 0.22)
    ln = rnd.uniform(0.62, 0.98)
    turn_ = rnd.uniform(-0.5, 0.5)
    pts = []
    for k, (d, y) in enumerate([(0.06, 0.44), (0.13, 0.24), (0.23, 0.105), (0.40, 0.045), (ln * 0.75, 0.012), (ln, -0.05)]):
        b = a + turn_ * d
        pts.append((math.sin(b) * d, y, math.cos(b) * d))
    p = np.array(curve([np.array(q) for q in pts], 6))
    p[8:] += noisy(p[8:], 4.0, 0.05, i) * [1, 0.15, 1]
    r_ = np.interp(np.linspace(0, 1, len(p)), [0, 0.3, 0.55, 1], [0.085, 0.092, 0.066, 0.018])
    solids.append(tube(p, at(p, r_), 12))
    bones.append((p, r_))
skin = join(*solids)
modify(skin, "REMESH", mode="VOXEL", voxel_size=0.017)
bake_down(skin)
modify(skin, "SMOOTH", factor=0.5, iterations=7)
bake_down(skin)

# the furrows of old bark: they run along the wood and turn slowly round it
bp = np.concatenate([p[:-1] for p, _ in bones])
bd = np.concatenate([np.diff(p, axis=0) for p, _ in bones])
br = np.concatenate([r_[:-1] for _, r_ in bones])
bl = np.concatenate([np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])[:-1] for p, _ in bones])
q = points(skin)
nq = normals(skin)
move_ = np.zeros(len(q))
for lo_ in range(0, len(q), 2000):
    s = q[lo_ : lo_ + 2000]
    t = np.clip(((s[:, None] - bp[None]) * bd[None]).sum(2) / (bd * bd).sum(1)[None], 0, 1)
    foot = bp[None] + t[..., None] * bd[None]
    d = np.linalg.norm(s[:, None] - foot, axis=2) - br[None]
    b = d.argmin(1)
    row = np.arange(len(s))
    e = (s - foot[row, b]) / np.maximum(1e-9, np.linalg.norm(s - foot[row, b], axis=1))[:, None]
    along = bl[b] + t[row, b] * np.linalg.norm(bd[b], axis=1)
    for j in range(len(s)):
        x = Vector(e[j]) * (br[b[j]] * 13)
        x = Vector((x.x + 0.9 * math.sin(along[j] * 3), x.y, x.z)) + Vector(bd[b[j]]).normalized() * (along[j] * 2.6)
        v = 1 - abs(noise.noise(x)) * 2.4
        move_[lo_ + j] = (v * 0.5 + 0.35 * noise.noise(x * 0.4 + Vector((9, 2, 4)))) * min(0.14 * br[b[j]] + 0.002, 0.024)
q = q + nq * move_[:, None]
q[:, 1] = np.maximum(q[:, 1], -0.01)  # (what stands in the ground)
put(skin, q)
modify(skin, "DECIMATE", ratio=0.205)
bake_down(skin)
bpy.context.view_layer.update()
q = points(skin)
C = np.array(m.groups["crown"]["at"], float)


def drawn(p, k):
    """The wood with its crown at the size k: still at the fork, all the way out from there."""
    w = smoothstep(1.12, 1.62, p[:, 1])[:, None]
    return p + (p - C) * (k - 1) * w


wide = skin.copy()
wide.data = skin.data.copy()
bpy.context.scene.collection.objects.link(wide)
put(skin, drawn(q, 0.82))
put(wide, drawn(q, 1.04))
m.add(skin, "bark", uv="box", smooth=180, morph=dict(ob=wide), tip=lambda x, y, z: clamp(y / 2.4), dense=0)
print("tree:", len(q), "points of wood,", len(twigs), "twigs,", len(heavy), "limbs")
own = np.linalg.inv(m.groups["crown"]["rest"])
into = lambda p: p @ own[:3, :3].T + own[:3, 3]
fine = []
for p, r_ in twigs:
    if len(p) > 4:  # every other node is enough for a twig
        ix = sorted({0, *range(0, len(p), 2), len(p) - 1})
        p, r_ = p[ix], r_[ix]
    fine.append(tube(into(p), at(p, r_), 6 if r_[0] > 0.015 else 5, caps=False))
m.add(join(*fine), "bark", "crown", smooth=180, tip=lambda x, y, z: 0.6, dense=0)


# ---------------------------------------------------------------- leaves


def leaf(length, width, fold, curl):
    """Nine points round and along a blade folded along its rib, its tip bent down. It lies along +z, its face up."""
    half = [(0.64, 0.17), (1.0, 0.43), (0.66, 0.74)]
    pts = [(0, 0.0, 0), *[(-x, z, x) for x, z in half], (0, 1.0, 0), *[(x, z, x) for x, z in half[::-1]], (0, 0.46, 0)]
    out = []
    for x, z, side in pts:
        out.append((x * width / 2, side * fold * width / 2 - curl * length * z * z, (z - 0.5) * length))
    return np.array(out)


FACES = [((i + 1) % 8, 8, i) for i in range(8)]


def leaves(items, thick=0.0):
    """Many leaves as one mesh: (where, along, face, length, width, tip). With a thickness each is its own two sides,
    closed along the edge: half the points of a `sheet`, so twice the leaves (light does not pass them: a mass of
    them is lit from outside)."""
    v, f, tip = [], [], []
    for w, along, up, ln, wd, tp in items:
        along = along / np.linalg.norm(along)
        up = up - along * (up @ along)
        up /= np.linalg.norm(up)
        q = leaf(ln, wd, rnd.uniform(0.18, 0.5), rnd.uniform(0.02, 0.22)) @ np.stack([np.cross(up, along), up, along]) + w
        b = len(v)
        v += list(q)
        tip += [tp - 0.06, tp, tp, tp, tp + 0.06, tp, tp, tp, tp - 0.1]
        f += [tuple(b + i for i in t) for t in FACES]
        if thick:
            v.append(q[8] - up * thick)
            tip.append(tp - 0.12)
            f += [(b + j, b + 9, b + i) for i, _, j in FACES]
    return mesh("leaves", v, f, np.zeros((len(f) * 3, 2)), np.clip(tip, 0, 1))


def lump(c, d, r_):
    """The rim of a mass in the direction d: a cloud, not a ball."""
    k = 1 + 0.30 * noise.noise(Vector(d) * 1.7 + Vector(c) * 3) + 0.13 * noise.noise(Vector(d) * 4.2 + Vector(c) * 7)
    return c + np.array(d) * [1.04, 0.84, 1.0] * r_ * k


PER = 2740
area = sum(q[3] ** 2 for q in ALL)
count = 0
for g, masses in MASSES.items():
    rest = np.linalg.inv(m.groups[g]["rest"])
    items, cores = [], []
    for x, y, z, r_ in masses:
        c = np.array([x, y, z])
        # what one sees between its leaves is more leaves: shade, so that a mass is a mass
        core = sphere(1.0, 16, 10)
        put(core, [c + (lump(c, d, r_) - c) * (0.62 + 0.10 * noise.noise(Vector(d) * 6)) for d in points(core)])
        cores.append(core)
        n = int(PER * r_ * r_ / area)
        for i in range(n):
            # evenly over the mass, none right under it, fewer behind
            u = 1 - (i + 0.5) / n * 1.80
            a = i * 2.399963 + rnd.uniform(-0.25, 0.25)
            s = math.sqrt(max(0, 1 - u * u))
            d = np.array([math.cos(a) * s, u, math.sin(a) * s]) + rnd.normal(size=3) * 0.08
            d /= np.linalg.norm(d)
            if d[2] < -0.3 and rnd.uniform() < 0.8:
                continue
            w = c + (lump(c, d, r_) - c) * (rnd.uniform(0.88, 1.06) if i % 3 else rnd.uniform(0.70, 0.86))
            down = np.array([0, -1.0, 0]) - d * -d[1]
            along = down * 0.75 + d * 0.5 + rnd.normal(size=3) * 0.42
            up = d + [0, 0.35, 0] + rnd.normal(size=3) * 0.26
            ln = rnd.uniform(0.135, 0.195)
            items.append((w, along, up, ln, ln * rnd.uniform(0.50, 0.62), 0.12 + 0.88 * smoothstep(-0.5, 0.9, d[1]) + rnd.uniform(-0.12, 0.12)))
    count += len(items)
    for ob, tip in ((leaves(items, 0.007), None), (join(*cores), lambda x, y, z: 0.0)):
        put(ob, points(ob) @ rest[:3, :3].T + rest[:3, 3])
        m.add(ob, "shade" if tip else "leaf", g, smooth=70 if tip is None else 180, dense=0, tip=tip)

# those that have come down
items = []
for i in range(46):
    a, d = i * 2.399963, 0.42 + 1.5 * math.sqrt((i + 0.5) / 46)
    b = rnd.uniform(0, TAU)
    items.append((np.array([math.sin(a) * d, rnd.uniform(0.018, 0.034), math.cos(a) * d * 0.72]), np.array([math.sin(b), rnd.uniform(-0.1, 0.1), math.cos(b)]), np.array([rnd.uniform(-0.25, 0.25), 1, rnd.uniform(-0.25, 0.25)]), rnd.uniform(0.12, 0.17), rnd.uniform(0.07, 0.10), rnd.uniform(0.2, 0.9)))
m.add(leaves(items[::3]), "pale", sheet=0.007, taper=0.0, smooth=180, dense=0)
m.add(leaves([q for i, q in enumerate(items) if i % 3]), "leaf", sheet=0.007, taper=0.0, smooth=180, dense=0)
print("tree:", count, "leaves")

m.finish(quick="--quick" in sys.argv)
