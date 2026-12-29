"""電吉他 — an electric guitar with an offset waist, of our own design, leaning along the diagonal of its half of the wall.

The body is a slab whose edge is a quarter round and whose face is a very low hill, so that the lamps draw long
lines over the lacquer; everything on it (the guard, the pickups, the bridge) asks `top` how high it stands there.
A real one is a third longer in the neck: at the back of a field that is only a stick.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403
from mathutils.geometry import delaunay_2d_cdt  # noqa: E402

m = Model("guitar", seed=3)
m.skin("body", detail="none", coat=1.0, tone=0.36, tip="pri", tipTone=0.05)
m.skin("guard", detail="none", coat=0.5)
m.skin("maple", detail="wood", scale=(0.5, 1.6), bump=0.02, tint=0.3, coat=0.7)
m.skin("board", detail="wood", scale=(0.3, 1.1), bump=0.02, tint=0.4, tone=0.045)
m.skin("chrome", detail="none")
m.skin("dark", detail="none", coat=0.4)
G = dict(group="g")


def even(pts, step):
    """A closed smooth line through the points, its own points an even step apart, the inside on its left."""
    p = np.array(curve(pts, 24, closed=True))[:, :2]
    q = np.concatenate([p, p[:1]])
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    t = np.arange(n := int(round(s[-1] / step))) / n * s[-1]
    return np.stack([np.interp(t, s, q[:, k]) for k in (0, 1)], 1)


def inward(p):
    d = np.roll(p, -1, 0) - np.roll(p, 1, 0)
    return np.stack([-d[:, 1], d[:, 0]], 1) / np.linalg.norm(d, axis=1)[:, None]


def from_edge(q, p):
    """How far the points q are from the closed line p."""
    a, b = p, np.roll(p, -1, 0)
    d = b - a
    q = np.atleast_2d(q)
    t = np.clip(((q[:, None] - a) * d).sum(2) / (d * d).sum(1), 0, 1)
    return np.linalg.norm(q[:, None] - a - d * t[..., None], axis=2).min(1)


def slab(line, face, thick, r, back=None, steps=5, cell=0.055):
    """A plate cut along `line`: its face at height face(q), its edge a quarter round of radius r, `thick` deep.
    With back(q) it has an under side rounded in the same way; without, it is open where it lies on something."""
    nrm = inward(line)
    rows = []
    turns = [math.pi / 2 * j / steps for j in range(steps + 1)]
    if back is not None:
        for a in turns[::-1]:
            q = line + nrm * r * (1 - math.cos(a))
            rows.append(np.column_stack([q, back(q) + r * (1 - math.sin(a))]))
    else:
        rows.append(np.column_stack([line, face(line) - thick]))
    for a in turns:
        q = line + nrm * r * (1 - math.cos(a))
        rows.append(np.column_stack([q, face(q) - r * (1 - math.sin(a))]))
    n = len(line)
    verts = [tuple(v) for row in rows for v in row]
    faces = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(len(rows) - 1) for i in range(n)]

    def fill(base, height, flip):
        rim = np.array(verts)[base : base + n, :2]
        lo, hi = rim.min(0), rim.max(0)
        g = np.array([(x + (cell / 2 if j % 2 else 0), y) for j, y in enumerate(np.arange(lo[1], hi[1], cell * 0.866)) for x in np.arange(lo[0], hi[0], cell)])
        a, b = rim, np.roll(rim, -1, 0)
        odd = ((a[:, 1] > g[:, None, 1]) != (b[:, 1] > g[:, None, 1])) & (g[:, None, 0] < (b[:, 0] - a[:, 0]) * (g[:, None, 1] - a[:, 1]) / np.where(b[:, 1] == a[:, 1], 1e-9, b[:, 1] - a[:, 1]) + a[:, 0])
        g = g[(odd.sum(1) % 2 == 1) & (from_edge(g, rim) > cell * 0.55)]
        vs, _, fs, own, _, _ = delaunay_2d_cdt([Vector(q) for q in np.concatenate([rim, g])], [(i, (i + 1) % n) for i in range(n)], [], 1, 1e-6)
        z = height(np.array([tuple(v) for v in vs]))
        at = {}
        for i, v in enumerate(vs):
            o = own[i][0] if own[i] else -1
            if 0 <= o < n:
                at[i] = base + o
            else:
                at[i] = len(verts)
                verts.append((v[0], v[1], float(z[i])))
        faces.extend(tuple(at[i] for i in (f[::-1] if flip else f)) for f in fs)

    fill((len(rows) - 1) * n, face, False)
    if back is not None:
        fill(0, back, True)
    return mesh("slab", verts, faces)


# ---- the body
BODY = even([(0.03, -0.90), (0.32, -0.87), (0.555, -0.71), (0.645, -0.46), (0.585, -0.21), (0.455, -0.02), (0.405, 0.13), (0.44, 0.27), (0.535, 0.40), (0.61, 0.535), (0.625, 0.645), (0.55, 0.70), (0.43, 0.655), (0.31, 0.535), (0.20, 0.435),
             (0.0, 0.41), (-0.18, 0.44), (-0.235, 0.55), (-0.30, 0.71), (-0.41, 0.84), (-0.535, 0.905), (-0.635, 0.87), (-0.655, 0.74), (-0.605, 0.54), (-0.54, 0.35), (-0.485, 0.19), (-0.45, 0.01), (-0.505, -0.18), (-0.61, -0.38), (-0.635, -0.60), (-0.49, -0.81), (-0.23, -0.90)], 0.026)
T = 0.105


def top(q):
    q = np.atleast_2d(q)
    x, y = q[:, 0], q[:, 1]
    arm = smoothstep(-0.02, 0.42, -(x * 0.86 - (y + 0.52) * -0.5) - 0.12)  # where the arm rests
    return T + 0.05 * smoothstep(0.0, 0.42, from_edge(q, BODY)) - 0.085 * arm


def under(q):
    q = np.atleast_2d(q)
    return -T + 0.05 * smoothstep(0.1, 0.5, -q[:, 0]) * smoothstep(0.7, 0.0, q[:, 1])




def burst(x, y, z):
    """A sunburst: the colour deepens toward the edge, and down the side of the body."""
    return float(smoothstep(0.15, 0.02, from_edge([(x, y)], BODY)[0]))


m.add(slab(BODY, top, 0, 0.066, back=under, steps=6, cell=0.05), "body", smooth=60, tip=burst, **G)
high = lambda x, y: float(top([(x, y)])[0])
P = high(0, -0.2)  # the plateau the works stand on

# ---- the guard: white over black over the body, its edge cut at a slant so that the black shows as a line
GUARD = even([(0.29, -0.72), (0.42, -0.63), (0.495, -0.45), (0.44, -0.23), (0.325, -0.04), (0.29, 0.12), (0.335, 0.28), (0.43, 0.41), (0.51, 0.54), (0.505, 0.60), (0.43, 0.57), (0.315, 0.455), (0.20, 0.355), (0.0, 0.325), (-0.165, 0.35), (-0.235, 0.44),
              (-0.30, 0.61), (-0.40, 0.745), (-0.51, 0.80), (-0.56, 0.735), (-0.52, 0.55), (-0.455, 0.37), (-0.395, 0.23), (-0.345, 0.04), (-0.345, -0.10), (-0.27, -0.225), (-0.1, -0.27), (0.08, -0.28), (0.18, -0.335), (0.20, -0.48), (0.21, -0.65)], 0.018)
out = lambda p, k: p - inward(p) * k
m.add(slab(out(GUARD, 0.017), lambda q: top(q) + 0.012, 0.02, 0.004, steps=2, cell=0.07), "dark", smooth=60, **G)
m.add(slab(GUARD, lambda q: top(q) + 0.027, 0.02, 0.010, steps=3, cell=0.06), "guard", smooth=60, **G)
lid = lambda x, y: high(x, y) + 0.027
screw = fillet([(0, 0), (0.0165, 0), (0.0165, 0.004), (0.010, 0.010), (0, 0.011)], [0, 0.0, 0.003, 0.003, 0], 2)
for x, y in [(0.30, -0.665), (0.45, -0.44), (0.335, -0.13), (0.25, 0.13), (0.462, 0.545), (-0.25, 0.39), (-0.50, 0.735), (-0.415, 0.345), (-0.285, -0.13)]:
    m.add(lathe(screw, 12), "chrome", at=(x, y, lid(x, y) - 0.001), rot=(90, 0, 0), **G)

# ---- pickups: a black cover, a pale ring round it, six poles
for y, a in ((0.195, 0), (-0.005, 0), (-0.195, 13)):
    f = placed((0, y, lid(0, y)), (0, 0, a))
    pill = lambda w, h: even([(w * math.copysign(abs(math.cos(t)) ** 0.35, math.cos(t)), h * math.copysign(abs(math.sin(t)) ** 0.7, math.sin(t))) for t in [i / 28 * TAU for i in range(28)]], 0.015)
    flat = lambda z: lambda q: np.full(len(np.atleast_2d(q)), z)
    m.add(slab(pill(0.172, 0.058), flat(0.012), 0.02, 0.006, steps=2, cell=0.05), "chrome", frame=f, smooth=60, **G)
    m.add(slab(pill(0.156, 0.044), flat(0.040), 0.05, 0.012, steps=3, cell=0.05), "dark", frame=f, smooth=60, **G)
    for i in range(6):
        m.add(lathe(fillet([(0, 0), (0.0125, 0), (0.0125, 0.014), (0, 0.016)], [0, 0, 0.004, 0], 2), 12), "chrome", frame=f @ move((-0.1 + 0.04 * i, 0, 0.034)) @ turn((1, 0, 0), 90), **G)

# ---- the bridge: a plate, six saddles, the arm
YB, YN = -0.44, 1.42  # where the strings leave the saddles and the nut
SZ, NZ = P + 0.098, P + 0.088
SB, SN = 0.2, 0.128  # how far the outer strings are apart there
m.add(box(0.35, 0.225, 0.024, 0.009, 3), "chrome", at=(0, YB - 0.045, P + 0.008), **G)
m.add(box(0.262, 0.12, 0.016, 0.004, 2), "dark", at=(0, YB - 0.055, P + 0.018), **G)
m.add(box(0.33, 0.03, 0.055, 0.010, 3), "chrome", at=(0, YB - 0.14, P + 0.022), **G)
for i in range(6):
    x = SB * (i / 5 - 0.5)
    m.add(box(0.0345, 0.09, 0.046, 0.0085, 2), "chrome", at=(x, YB - 0.022, SZ - 0.028), rot=(-6, 0, 0), **G)
    m.add(tube([(x, YB - 0.06, P + 0.045), (x, YB - 0.128, P + 0.038)], 0.007, 6), "chrome", **G)
for s in (-1, 1):
    m.add(lathe(screw, 14), "chrome", at=(s * 0.143, YB + 0.035, P + 0.019), rot=(90, 0, 0), scale=1.1, **G)
AX, AY = 0.140, YB - 0.035
m.add(lathe(fillet([(0, 0), (0.025, 0), (0.025, 0.04), (0.017, 0.05), (0, 0.05)], [0, 0, 0.005, 0.004, 0], 2), 18), "chrome", at=(AX, AY, P + 0.015), rot=(90, 0, 0), **G)
arm = curve([(AX, AY, P + 0.05), (AX + 0.004, AY + 0.004, P + 0.105), (AX + 0.045, AY + 0.045, P + 0.150), (0.255, -0.25, P + 0.165), (0.285, -0.02, P + 0.160), (0.268, 0.115, P + 0.150)], 7)
m.add(tube(arm, 0.0125, 10), "chrome", **G)
m.add(tube(arm[-8:], lambda t: 0.013 + 0.0125 * smoothstep(0.0, 0.25, t), 12), "guard", **G)

# ---- knobs, the switch, the jack
for x, y in ((0.385, -0.265), (0.375, -0.425), (0.315, -0.575)):
    z = lid(x, y)
    teeth = [((0.048 if i % 2 else 0.0425) * math.sin(i / 44 * TAU), (0.048 if i % 2 else 0.0425) * math.cos(i / 44 * TAU)) for i in range(44)]
    m.add(lathe(fillet([(0, 0), (0.058, 0), (0.054, 0.010), (0, 0.012)], [0, 0.0, 0.004, 0], 2), 32), "dark", at=(x, y, z - 0.002), rot=(90, 0, 0), **G)
    m.add(extrude(teeth, 0.055, 0.007, 2), "chrome", at=(x, y, z + 0.036), **G)
    m.add(lathe(fillet([(0, 0), (0.034, 0), (0.031, 0.006), (0, 0.004)], [0, 0, 0.002, 0], 2), 28), "chrome", at=(x, y, z + 0.063), rot=(90, 0, 0), **G)
sw = placed((0.33, 0.35, lid(0.33, 0.35)), (0, 0, -36))
m.add(slab(even([(0.03 * math.sin(t), 0.072 * math.cos(t)) for t in [-i / 20 * TAU for i in range(20)]], 0.015), lambda q: np.full(len(np.atleast_2d(q)), 0.008), 0.012, 0.004, steps=2, cell=0.04), "chrome", frame=sw, **G)
m.add(tube([(0, 0, 0.0), (0, 0.012, 0.045)], 0.0085, 8), "chrome", frame=sw, **G)
m.add(sphere(0.021, 16, 10), "dark", frame=sw @ move((0, 0.016, 0.062)), **G)


def on_side(x, y):
    """The frame of something let into the body's side at its point nearest to (x, y): its axis (y) points out."""
    i = int(((BODY - (x, y)) ** 2).sum(1).argmin())
    n = -inward(BODY)[i]
    f = np.eye(4)
    f[:3, 0], f[:3, 1], f[:3, 2] = (n[1], -n[0], 0), (n[0], n[1], 0), (0, 0, 1)
    f[:3, 3] = (*BODY[i], 0.0)
    return f


m.add(lathe(fillet([(0.022, -0.02), (0.022, 0.004), (0.030, 0.016), (0.058, 0.010), (0.062, 0.0), (0.062, -0.02)][::-1], [0, 0.004, 0.004, 0.006, 0.004, 0], 2), 28), "chrome", frame=on_side(0.6, -0.5), **G)
strap = lathe(fillet([(0, -0.01), (0.030, -0.01), (0.030, 0.004), (0.016, 0.014), (0.016, 0.032), (0.034, 0.046), (0.034, 0.056), (0, 0.060)], [0, 0, 0.004, 0.008, 0.008, 0.005, 0.004, 0], 2), 20)
m.add(strap, "chrome", frame=on_side(0.0, -0.9), **G)
m.add(strap.copy(), "chrome", frame=on_side(-0.58, 0.9), **G)
bpy.context.scene.collection.objects.link(m.items[-1]["ob"])

# ---- the neck: maple, rounded at the back, bolted in; a dark board on it
wide = lambda y: lerp(0.218, 0.168, clamp((y - 0.31) / (YN - 0.31)))
B0, B1 = 0.315, YN + 0.004
BZ = P + 0.058  # the board's face
rows = []
for y in np.linspace(0.33, YN + 0.03, 22):
    w, deep = wide(y) / 2, lerp(0.092, 0.078, clamp((y - 0.4) / 1.1))
    ring_ = [(w * math.copysign(abs(math.cos(a)) ** 0.8, math.cos(a)), BZ - 0.024 - deep * abs(math.sin(a)) ** 0.8) for a in [math.pi * i / 14 for i in range(15)]]
    rows.append([(x, y, z) for x, z in ring_])
m.add(grid(rows), "maple", smooth=70, **G)
m.add(box(0.21, 0.02, 0.12, 0.006, 2), "maple", at=(0, 0.33, P - 0.03), **G)
board = [[(0.5 * wide(y) * k, y, z) for k, z in ((-1.0, BZ - 0.03), (-1.0, BZ - 0.008), (-0.955, BZ - 0.0015), (-0.5, BZ + 0.002), (0, BZ + 0.003), (0.5, BZ + 0.002), (0.955, BZ - 0.0015), (1.0, BZ - 0.008), (1.0, BZ - 0.03))] for y in np.linspace(B0, B1, 26)]
m.add(grid(board), "board", smooth=50, uv="box", **G)
m.add(box(wide(B0), 0.012, 0.036, 0.003, 1), "board", at=(0, B0, BZ - 0.016), **G)
fret = lambda i: YN - (YN - YB) * (1 - 2 ** (-i / 12))
for i in range(1, 17):
    y, w = fret(i), wide(fret(i)) / 2 - 0.007
    m.add(tube([(-w, y, BZ - 0.001), (-w * 0.5, y, BZ + 0.002), (0, y, BZ + 0.003), (w * 0.5, y, BZ + 0.002), (w, y, BZ - 0.001)], 0.0075, 8), "chrome", **G)
for i in (3, 5, 7, 9, 12, 15):
    y = (fret(i) + fret(i - 1)) / 2
    for x in ((-0.052, 0.052) if i == 12 else (0,)):
        m.add(lathe([(0, -0.004), (0.0195, -0.004), (0.0195, 0.0), (0, 0.0015)], 20), "dot", at=(x, y, BZ + 0.0025), rot=(90, 0, 0), **G)
m.add(box(wide(YN) + 0.004, 0.026, 0.045, 0.006, 2), "guard", at=(0, YN + 0.012, BZ + 0.0), **G)

# ---- the head: six in a line along its upper edge, a bay cut under the other
HZ = BZ - 0.032  # its face, a step under the board
hd = placed((0, YN + 0.02, HZ), (-7, 0, 0))
HEAD = even([(0.084, 0.0), (0.090, 0.05), (0.125, 0.10), (0.172, 0.155), (0.186, 0.215), (0.150, 0.265), (0.108, 0.33), (0.093, 0.42), (0.098, 0.52), (0.088, 0.60), (0.030, 0.655), (-0.045, 0.645), (-0.085, 0.57), (-0.103, 0.44), (-0.122, 0.28), (-0.140, 0.14), (-0.118, 0.055), (-0.084, 0.0), (0, -0.012)], 0.02)
flat = lambda z: lambda q: np.full(len(np.atleast_2d(q)), z)
m.add(slab(HEAD, flat(0.0), 0, 0.02, back=flat(-0.082), steps=4, cell=0.05), "maple", frame=hd, smooth=60, uv="box", **G)
posts = []
for i in range(6):
    t = i / 5
    x, y = lerp(-0.090, -0.030, t), 0.115 + 0.089 * i
    m.add(lathe(fillet([(0, 0), (0.032, 0), (0.030, 0.010), (0.018, 0.012), (0.018, 0.034), (0.0145, 0.040), (0.0175, 0.052), (0, 0.055)], [0, 0, 0.004, 0.002, 0.004, 0.004, 0.004, 0], 2), 18), "chrome", frame=hd @ move((x, y, -0.001)) @ turn((1, 0, 0), 90), **G)
    e = lerp(-0.138, -0.082, t)
    m.add(tube([(e + 0.02, y, -0.042), (e - 0.036, y, -0.042)], 0.0095, 8), "chrome", frame=hd, **G)
    m.add(sphere(1.0, 20, 12), "chrome", frame=hd @ move((e - 0.062, y, -0.042)) @ size((0.036, 0.0315, 0.017)), **G)
    posts.append((hd @ np.array([x + 0.017, y, 0.038, 1]))[:3])
for x, y in ((0.04, 0.25),):  # what holds the thin ones down
    m.add(box(0.075, 0.018, 0.012, 0.005, 2), "chrome", frame=hd @ placed((x + 0.005, y, 0.032), (0, 0, 6)), **G)
    m.add(lathe([(0, 0), (0.010, 0), (0.010, 0.03), (0, 0.03)], 10), "chrome", frame=hd @ move((x + 0.005, y, 0)) @ turn((1, 0, 0), 90), **G)

# ---- the strings
for i in range(6):
    k = i / 5 - 0.5
    a, b = np.array((SB * k, YB, SZ)), np.array((SN * k, YN + 0.012, NZ - 0.004))
    line = [(SB * k, YB - 0.055, SZ - 0.035)] + [a + (b - a) * t for t in np.linspace(0, 1, 15)] + [b + (posts[i] - b) * t for t in (0.33, 0.66, 1.0)]
    m.add(tube(line, 0.0078 - 0.0005 * i, 6), "chrome", smooth=80, printed=False, **G)

m.finish(quick="--quick" in sys.argv)
