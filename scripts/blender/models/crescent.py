"""月亮 — a stage-prop crescent moon of carved plaster with gilded edges, hung on a rope; under it a swing, and stars on threads.

The clean curve is two circles; the body is a fat lens between them, blunt where the gilding wraps its edges.
Craters are pressed into the lens before anything else is laid on it.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("crescent", seed=4)
m.skin("moon", detail="plaster", scale=1.0, bump=0.055, tint=0.1, wear=0.0, deep=1.0)
m.skin("gold", detail="none")
m.skin("star", detail="none")
m.skin("thread", detail="none")
m.skin("wood", detail="wood", scale=0.45, bump=0.09, tint=0.5, coat=0.4)
moon = dict(group="moon")

TILT = 14  # how the moon hangs (its group is turned by this): what hangs from it is turned back
R, r, C = 1.25, 1.02, 0.63  # the outer circle, the bite taken out of it, and how far to the right that is
X = (R * R - r * r + C * C) / (2 * C)
A0, B0 = math.atan2(math.sqrt(R * R - X * X), X), math.atan2(math.sqrt(R * R - X * X), X - C)


def curl(p):
    """The horns turn in a little further than their circles do."""
    p = np.asarray(p, float)
    a = np.abs(np.arctan2(p[..., 1], p[..., 0]))
    k = 1 - 0.10 * smoothstep(1.75, A0, a) ** 2
    return p * np.asarray(k)[..., None]


def outer(t):
    a = A0 + (TAU - 2 * A0) * np.asarray(t, float)
    return curl(np.stack([np.cos(a) * R, np.sin(a) * R], -1))


def inner(t):
    b = B0 + (TAU - 2 * B0) * np.asarray(t, float)
    return curl(np.stack([C + np.cos(b) * r, np.sin(b) * r], -1))


def band(t):
    """Half the thickness of the edge the gilding wraps."""
    return 0.016 + 0.040 * np.sin(np.pi * clamp(np.asarray(t, float))) ** 0.7


def body(t, s, side):
    """The bare lens: t from horn to horn, s from the outer edge to the inner one."""
    o, i = outer(t), inner(t)
    wide = np.linalg.norm(o - i, axis=-1)
    q = 2 * s - 1
    z = band(t) * 0.9 + 0.47 * wide * (1 - np.abs(q) ** 2.3) ** 0.72
    # (fuller toward the outside: the light rolls round its back)
    return np.concatenate([o + (i - o) * np.asarray(s, float)[..., None], np.asarray(side * z)[..., None]], -1)


# ---- craters: where (t, s), how wide; big ones first, small ones cut into them
CRATERS = [(0.43, 0.48, 0.225), (0.60, 0.59, 0.165), (0.285, 0.50, 0.150), (0.70, 0.40, 0.120), (0.525, 0.28, 0.095), (0.34, 0.28, 0.080), (0.185, 0.46, 0.085), (0.52, 0.72, 0.075), (0.80, 0.54, 0.075), (0.365, 0.72, 0.070)]
CRATERS += [(0.475, 0.57, 0.050), (0.655, 0.27, 0.055), (0.245, 0.31, 0.045), (0.60, 0.43, 0.042), (0.125, 0.50, 0.045), (0.745, 0.62, 0.045), (0.87, 0.50, 0.042), (0.23, 0.67, 0.040), (0.44, 0.76, 0.035), (0.575, 0.76, 0.034), (0.325, 0.40, 0.034), (0.66, 0.50, 0.034), (0.49, 0.38, 0.036), (0.40, 0.62, 0.034)]


def pressed(p, w):
    """How far the surface sinks (below 0) or stands up at the points p, and how deep in a bowl they are."""
    h, deep = np.zeros(len(p)), np.zeros(len(p))
    for c, size_, wob in w:
        d = p - c
        a = np.arctan2(d[:, 1], d[:, 0])
        x = np.linalg.norm(d, axis=1) / (size_ * (1 + 0.035 * np.sin(2 * a + wob) + 0.025 * np.sin(3 * a + wob * 2)))
        depth = 0.43 * size_ ** 0.95
        bowl = -depth * (1 - smoothstep(0.30, 1.0, x)) * (1 + 0.12 * np.minimum(x, 1) ** 2)
        rim = 0.30 * depth * np.where(x < 1, smoothstep(0.72, 1.0, x), np.exp(-(((x - 1) / 0.27) ** 2) * 1.6))
        inside = 1 - smoothstep(0.8, 1.05, x)
        h = h * (1 - 0.75 * inside) + bowl + rim
        if size_ > 0.2:  # the largest has a hill in its middle
            h += 0.5 * depth * np.exp(-((x / 0.2) ** 2))
        deep = np.maximum(deep * (1 - 0.4 * inside), 1 - smoothstep(0.45, 0.95, x))
    return h, deep


def face(side, nt, ns):
    """One side of the moon, its points spread evenly along it and closer where the surface turns."""
    u = np.linspace(0, 1, 2001)
    mid = body(u, np.full_like(u, 0.5), 1)
    ln = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(mid, axis=0), axis=1))])
    t = np.interp(np.linspace(0, ln[-1], nt + 1), ln, u)
    s = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, ns + 1))
    s = lerp(np.linspace(0, 1, ns + 1), s, 0.55)
    tt, ss = np.meshgrid(t, s)
    f = lambda a, b: body(a, b, side)
    p = f(tt, ss)
    e = 1e-4
    n = np.cross(f(np.clip(tt + e, 0, 1), ss) - f(np.clip(tt - e, 0, 1), ss), f(tt, np.clip(ss + e, 0, 1)) - f(tt, np.clip(ss - e, 0, 1)))
    n /= np.maximum(1e-12, np.linalg.norm(n, axis=-1))[..., None]
    n *= np.where(n[..., 2:3] * side < 0, -1, 1)
    shift = 0 if side > 0 else 0.07
    where = [(body(np.array(a if side > 0 else 1 - a + shift), np.array(b), side), q, i * 1.7) for i, (a, b, q) in enumerate(CRATERS if side > 0 else CRATERS[:7])]
    q = p.reshape(-1, 3)
    h, deep = pressed(q, where)
    if side < 0:  # (all one sees of its back is its outline behind the front's)
        h *= 0.45
    h += np.array([0.005 * noise.noise(Vector(x) * 2.6) + 0.003 * noise.noise(Vector(x) * 7) for x in q])
    keep = np.minimum(1, np.minimum(ss, 1 - ss).reshape(-1) / 0.15) * np.minimum(1, np.minimum(tt, 1 - tt).reshape(-1) / 0.05)
    q = q + n.reshape(-1, 3) * (h * keep)[:, None]
    rows = q.reshape(p.shape)
    # warm in its bowls and toward its back, where the gilding throws its colour on the plaster
    warm = clamp(0.14 + 0.24 * (deep * keep).reshape(tt.shape) + 0.22 * (1 - smoothstep(0.0, 0.45, ss)))
    flip = slice(None, None, 1 if side > 0 else -1)  # (its front is where u × v points)
    ob = grid(rows[:, flip], tip=warm[:, flip].reshape(-1))
    # the pattern is laid on along the surface, out from the middle line: it is not squeezed at the horns nor drawn out at the edges
    row = np.concatenate([np.zeros((1, nt + 1)), np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=2), 0)])
    row -= row[ns // 2]
    over = inner(t) - outer(t)
    over /= np.maximum(1e-9, np.linalg.norm(over, axis=1))[:, None]
    lay = (p[ns // 2, :, :2] + row[..., None] * over)[:, flip].reshape(-1, 2)
    ix = np.empty(len(ob.data.loops), np.int32)
    ob.data.loops.foreach_get("vertex_index", ix)
    ob.data.uv_layers.active.data.foreach_set("uv", lay[ix].astype(np.float32).reshape(-1))
    return ob


m.add(face(1, 250, 54), "moon", smooth=180, **moon)
m.add(face(-1, 150, 28), "moon", smooth=180, **moon)

# ---- the gilding: a moulding round each edge, thinner toward the horns
SECTION = [(-0.6, -1.36), (0.30, -1.36), (0.46, -1.22), (0.46, -0.90), (0.60, -0.76), (0.98, -0.46), (1.12, 0.0)]
SECTION = SECTION + [(a, -b) for a, b in SECTION[-2::-1]]
for line, out in ((outer, 1), (inner, -1)):
    t = np.linspace(0, 1, 150)
    p = line(t)
    d = np.gradient(p, axis=0)
    d /= np.linalg.norm(d, axis=1)[:, None]
    nrm = np.stack([d[:, 1], -d[:, 0]], 1) * out
    b = band(t)
    rows = [np.concatenate([p + nrm * (b * a * 0.9)[:, None], (b * z)[:, None]], 1) for a, z in SECTION]
    ob = grid(rows, tip=np.repeat(1.0, len(rows) * len(t)))
    if out < 0:
        ob.data.flip_normals()
    m.add(ob, "gold", smooth=34, **moon)
for t in (0.0, 1.0):  # each horn ends in a bead
    p = outer(t)
    m.add(sphere(0.034, 20, 14), "gold", at=(p[0], p[1], 0), **moon)


# ---- ropes, rings


def rope(path, r=0.029, pitch=0.11, seg=12):
    """Three strands laid round each other, as one skin: a clover that turns as it goes."""
    p = np.asarray(path, float)
    ln = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    n = max(4, int(ln[-1] / pitch * 11))
    p = np.stack([np.interp(np.linspace(0, ln[-1], n), ln, p[:, k]) for k in range(3)], 1)
    d = np.gradient(p, axis=0)
    d /= np.linalg.norm(d, axis=1)[:, None]
    side = np.cross(d[0], (0, 0, 1) if abs(d[0][2]) < 0.9 else (1, 0, 0))
    rows = []
    for i in range(n):
        side = side - d[i] * (side @ d[i])
        side /= np.linalg.norm(side)
        up = np.cross(d[i], side)
        a = np.arange(seg) / seg * TAU
        q = a + i / n * ln[-1] / pitch * TAU / 3 * 1.0
        k = r * (0.72 + 0.34 * np.abs(np.cos(1.5 * a)))
        rows.append(p[i] + side * (np.cos(q) * k)[:, None] + up * (np.sin(q) * k)[:, None])
    return grid(rows, closed_u=True)


def eye(frame, group):
    """A brass eye screwed into the edge (its +y points out of it), its ring facing the hall."""
    foot = fillet([(0, -0.02), (0.052, -0.02), (0.052, 0.012), (0.024, 0.02), (0.018, 0.045), (0, 0.045)], [0, 0, 0.007, 0.01, 0.008, 0])
    m.add(lathe(foot, 28), "gold", frame=frame, group=group)
    m.add(torus(0.046, 0.0135, 32, 10), "gold", frame=frame @ move((0, 0.082, 0)) @ turn((1, 0, 0), 90), group=group)


def knotted(length, up=False):
    """A rope from where it bends through a ring (the origin) straight down, its eye bound with thread."""
    a = np.linspace(math.pi * 0.98, 0.02 * math.pi, 14)
    loop_ = [(0, -0.115, 0.012)] + [(0, 0.0 + 0.012 * math.sin(q), 0.040 * math.cos(q)) for q in a[::-1]] + [(0, -0.075, -0.030), (0, -0.125, -0.012)]
    return [rope(curve([(0, -length, 0), (0, -length * 0.5, 0), (0, -0.16, 0), *loop_[:1]], 6)), rope(curve(loop_, 3), 0.021)], lathe(fillet([(0.0, -0.185), (0.030, -0.185), (0.034, -0.175), (0.034, -0.105), (0.030, -0.095), (0, -0.095)], [0, 0.004, 0.004, 0.004, 0.004, 0]), 20)


# ---- the swing: from two eyes under the belly
g = m.groups["swing"]
HALF, DROP = 0.25, 0.70
for x in (-HALF, HALF):
    # where the edge is, seen from the swing's own upright frame
    w = placed(g["at"], g["rot"])
    a = np.linspace(0, 1, 4001)
    e = np.concatenate([outer(a), np.zeros((4001, 1)), np.ones((4001, 1))], 1) @ np.linalg.inv(w).T
    k = np.argmin(np.abs(e[:, 0] - x) + (e[:, 1] > 0.3) * 9)
    y = e[k, 1]
    eye(placed((x, y - 0.02, 0), (180, 0, 0)), "swing")
    ropes, bind = knotted(DROP + y)
    for q in ropes:
        m.add(q, "thread", at=(x, y - 0.142, 0), group="swing", smooth=180)
    m.add(bind, "gold", at=(x, y - 0.142, 0), group="swing")
    # through the seat, a knot under it
    end = sphere(0.043, 20, 12)
    bend(end, lambda a, b, c: (a * (1 + 0.12 * math.sin(b * 90 + a * 40)), b * 0.8, c * (1 + 0.12 * math.sin(b * 90 + c * 40))))
    m.add(end, "thread", at=(x, -DROP - 0.142 - 0.052, 0), group="swing")
    m.add(lathe(fillet([(0.024, -0.004), (0.046, -0.004), (0.046, 0.008), (0.024, 0.012)], [0, 0.003, 0.004, 0]), 24), "gold", at=(x, -DROP - 0.142 + 0.032, 0), group="swing")
seat = box(0.74, 0.06, 0.30, 0.02, 3)
modify(seat, "SUBSURF", subdivision_type="SIMPLE", levels=2)
bake_down(seat)
bend(seat, lambda x, y, z: (x * (1 - 0.03 * (abs(z) / 0.15) ** 4), y + 0.022 * (x / 0.37) ** 2, z))  # worn hollow where one sits
# (its grain runs from end to end)
ix = np.empty(len(seat.data.loops), np.int32)
seat.data.loops.foreach_get("vertex_index", ix)
q = points(seat)[ix]
(seat.data.uv_layers.active or seat.data.uv_layers.new(name="uv")).data.foreach_set("uv", np.stack([q[:, 2] + q[:, 1], q[:, 0]], 1).astype(np.float32).reshape(-1))
m.add(seat, "wood", at=(0, -DROP - 0.142, 0), group="swing")

# ---- the rope it all hangs from: up into the dark
top = np.radians(90 - TILT + 8)
hook = np.array([math.cos(top) * R, math.sin(top) * R, 0])
eye(placed(hook, (0, 0, math.degrees(top) - 90)), "moon")
ropes, bind = knotted(3.2)
f = placed(hook + [math.cos(top) * 0.122, math.sin(top) * 0.122, 0], (0, 0, 180 - TILT))
m.add(ropes[0], "thread", frame=f, aside=True, smooth=180, **moon)
m.add(ropes[1], "thread", frame=f, smooth=180, **moon)
m.add(bind, "gold", frame=f, **moon)


# ---- stars


def star(size_, depth):
    """Five points, each folded along its middle: a ridge from the heart to every tip, a valley to every corner."""
    pts = [(math.sin(i / 10 * TAU) * size_ * (0.42 if i % 2 else 1), math.cos(i / 10 * TAU) * size_ * (0.42 if i % 2 else 1)) for i in range(10)]
    v = [(0, 0, depth), (0, 0, -depth)] + [(x, y, 0) for x, y in pts]
    f = [q for i in range(10) for q in ((0, 2 + (i + 1) % 10, 2 + i), (1, 2 + i, 2 + (i + 1) % 10))]
    ob = mesh("star", v, f)
    modify(ob, "BEVEL", width=size_ * 0.035, segments=2, limit_method="ANGLE", angle_limit=0.35)
    bake_down(ob)
    ob["hard"] = 1
    return ob


# t along the inside or outside of the moon, length of the thread, size, what of
HANG = [(outer, 0.004, 0.54, 0.185, "star", 5.5), (inner, 0.085, 1.02, 0.14, "gold", 6.8), (outer, 0.996, 0.36, 0.125, "gold", 5.0), (outer, 0.955, 0.70, 0.19, "star", 6.2), (inner, 0.175, 0.50, 0.105, "star", 4.6)]
for i, (line, t, length, size_, mat, period) in enumerate(HANG):
    p = line(t)
    f = placed((p[0], p[1], 0), (0, 0, -TILT))
    swing = dict(kind="sway", axis=[0, 0, 1], amount=2.2, period=period)
    # (the thread winds up and unwinds: a star that spun right round would be a splinter half of the time)
    # (over its tip a small loop, and the thread down to it)
    lines = join(
        tube([(0, 0.0, 0), (0, -length * 0.5, 0), (0, -length + size_ + 0.03, 0)], 0.0065, 6),
        place(torus(0.017, 0.006, 16, 6), (0, -length + size_ + 0.014, 0), (90, 0, 0)),
    )
    m.add(lines, "thread", frame=f, moves=swing, smooth=180, **moon)
    m.add(place(star(size_, size_ * 0.30), (0, -length, 0)), mat, frame=f, moves=[swing, dict(kind="sway", axis=[0, 1, 0], amount=(34 + 4 * i) * (1 if i % 2 else -1), period=11 + 1.7 * i)], smooth=12, **moon)

m.finish(quick="--quick" in sys.argv)
