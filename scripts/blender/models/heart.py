"""金屬氣球的心 — a foil party balloon in the shape of a heart, blown up tight.

It is made the way the real one is: two flat hearts of foil welded along their outline, then gas (`fill`
finds where it comes to rest). Foil does not stretch, so the outline has to shorten as the cheeks fill, and the
puckers along the seam are what is left over.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403
from mathutils.geometry import delaunay_2d_cdt  # noqa: E402

m = Model("heart", seed=3)
m.skin("foil", detail="none")
m.skin("seam", detail="none")
m.skin("string", detail="none", sheen=0.3)

STEP = 0.0585  # between two points of the flat foil, halved twice as it fills
# (the foil's stiffness is 1: what the gas pulls it by, and how hard it is to bend)
GAS, STIFF = 0.022, 9e-8


# ---------------------------------------------------------------- the flat foil


def heart(n):
    """The outline as it is cut, n points an equal step apart, from the cleft round the right lobe to the point.
    Wider than the heart one wants: filling it takes a fifth off its width and less off its height."""
    half = [((0, 0.82), (0.16, 1.05), (0.38, 1.19), (0.68, 1.19)), ((0.68, 1.19), (1.06, 1.19), (1.32, 0.92), (1.32, 0.54)), ((1.32, 0.54), (1.32, 0.0), (0.66, -0.46), (0.05, -1.02))]
    t = np.linspace(0, 1, 400, endpoint=False)[:, None]
    q = np.concatenate([(1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t**3 * d for a, b, c, d in np.array(half, float)])
    a = np.linspace(0, 1, 40)[:, None] * 0.8  # (the point is a small round)
    q = np.concatenate([q, np.stack([0.05 * np.cos(a * 1.9)[:, 0], -1.02 - 0.05 * np.sin(a * 1.9)[:, 0]], 1)[1:]])
    q = np.concatenate([q, (q * [-1, 1])[::-1]])
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
    t = np.arange(n) / n * s[-1]
    return np.stack([np.interp(t, s, q[:, k]) for k in (0, 1)], 1), s[-1]


def inside(p, o):
    r = np.zeros(len(p), bool)
    for (x0, y0), (x1, y1) in zip(o, np.roll(o, -1, 0)):
        if y0 != y1:
            r ^= ((y0 > p[:, 1]) != (y1 > p[:, 1])) & (p[:, 0] < (x1 - x0) * (p[:, 1] - y0) / (y1 - y0) + x0)
    return r


def cut_foil():
    """Both foils as one mesh: the first `nb` points are the weld they share."""
    nb = int(heart(10)[1] / STEP / 2) * 2
    o, _ = heart(nb)
    to = lambda p: np.sqrt(((p[:, None] - o[None]) ** 2).sum(2)).min(1)
    g = np.array([(x + (j % 2) * STEP / 2, y) for j, y in enumerate(np.arange(-1.6, 1.6, STEP * 0.866)) for x in np.arange(-1.6, 1.6, STEP)])
    g = g[inside(g, o)]
    g = g[to(g) > STEP * 0.7]
    v, _, f, *_ = delaunay_2d_cdt([Vector(p) for p in np.concatenate([o, g])], [], [list(range(nb))], 1, 1e-6)
    v, f = np.array([tuple(q) for q in v]), np.array([list(q) for q in f])
    z = np.minimum(to(v), 0.15) * 0.5
    z[:nb] = 0
    z[nb:] += np.random.default_rng(3).uniform(-0.001, 0.001, len(v) - nb)
    back = np.concatenate([np.arange(nb), np.arange(nb, len(v)) - nb + len(v)])
    p = np.concatenate([np.c_[v, z], np.c_[v[nb:], -z[nb:]]])
    return p, np.concatenate([f, back[f][:, ::-1]]), nb


def halve(p, f, line):
    """Every triangle into four, nothing moved: how the flat foil is made finer."""
    ed = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1)
    key, inv = np.unique(ed, axis=0, return_inverse=True)
    n = len(p)
    e = inv.reshape(3, -1).T + n
    at = {tuple(q): n + i for i, q in enumerate(key.tolist())}
    weld_ = [q for a, c in zip(line, np.roll(line, -1)) for q in (a, at[tuple(sorted((a, c)))])]
    out = np.concatenate([np.stack(q, 1) for q in ((f[:, 0], e[:, 0], e[:, 2]), (e[:, 0], f[:, 1], e[:, 1]), (e[:, 2], e[:, 1], f[:, 2]), (e[:, 0], e[:, 1], e[:, 2]))])
    return np.concatenate([p, (p[key[:, 0]] + p[key[:, 1]]) / 2]), out, np.array(weld_)


def table(n, a, b):
    """For each of n points its entries b, as a rectangle filled up with -1."""
    o = np.argsort(a, kind="stable")
    a, b = a[o], b[o]
    cnt = np.bincount(a, minlength=n)
    col = np.arange(len(a)) - np.repeat(np.cumsum(cnt) - cnt, cnt)
    t = np.full((n, cnt.max()), -1)
    t[a, col] = b
    return t


def fill(p, flat, f, line, steps):
    """Where the foil comes to rest with gas in it: springs along the edges, pressure, a little stiffness (FIRE).
    Away from the weld what is slack is drawn in, as a hair dryer does it: the cheeks are smooth mirrors."""
    n = len(p)
    ed = np.unique(np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1), axis=0)
    J = table(n, np.concatenate([ed[:, 0], ed[:, 1]]), np.concatenate([ed[:, 1], ed[:, 0]]))
    on = (J >= 0).astype(float)
    J = np.where(J >= 0, J, np.arange(n)[:, None])
    L = np.linalg.norm(flat[J] - flat[:, None], axis=2)
    K = table(n, f.reshape(-1), np.repeat(np.arange(len(f)), 3))
    K = np.where(K >= 0, K, len(f))
    deg = on.sum(1)[:, None]
    h = np.median(L[on > 0])
    c = 13.86 * STIFF / h**2
    free = np.ones((n, 1))
    free[line] = 0
    away = np.concatenate([np.sqrt(((q[:, None, :2] - flat[line][None, :, :2]) ** 2).sum(2)).min(1) for q in np.array_split(flat, 20)])
    draw = smoothstep(0.10, 0.34, away)[:, None] * 0.02
    v, dt, al, good = np.zeros_like(p), 0.2, 0.1, 0
    for i in range(steps):
        d = p[J] - p[:, None]
        ln = np.sqrt((d * d).sum(2)) + 1e-9
        F = (d * ((ln - L) / ln * on)[:, :, None]).sum(1)
        L += np.minimum(ln - L, 0) * draw * on
        q = p[f]
        g = np.zeros((len(f) + 1, 3))
        g[:-1] = np.cross(q[:, 1] - q[:, 0], q[:, 2] - q[:, 0])
        F += GAS / 6 * g[K].sum(1)
        y = (d.sum(1) / deg) * free
        F -= c * (y[J] * on[:, :, None]).sum(1) / deg - c * y
        w = (F * v).sum()
        if w > 0:
            good += 1
            v = (1 - al) * v + al * F * np.sqrt((v * v).sum() / max((F * F).sum(), 1e-30))
            if good > 5:
                dt, al = min(dt * 1.1, 0.45), al * 0.99
        else:
            v[:] = 0
            dt, al, good = dt * 0.5, 0.1, 0
        v += F * dt
        p = p + v * dt
    print(f"  {n} points, left over {np.abs(F).max():.1e}, {np.ptp(p, 0).round(3)}")
    return p


# ---------------------------------------------------------------- finer and rounder


def loop_subdivide(p, f, crease):
    """One step of Loop's subdivision; `crease` = the weld, a closed line of points that stays a line."""
    n = len(p)
    ed = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    opp = np.concatenate([f[:, 2], f[:, 0], f[:, 1]])
    key, inv = np.unique(np.sort(ed, 1), axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    far = np.zeros((len(key), 3))
    np.add.at(far, inv, p[opp])
    mid = (p[key[:, 0]] + p[key[:, 1]]) * 0.375 + far * 0.125
    weld = {tuple(sorted(q)) for q in zip(crease, np.roll(crease, -1))}
    on = np.array([tuple(q) in weld for q in key.tolist()])
    mid[on] = (p[key[on, 0]] + p[key[on, 1]]) / 2
    cnt = np.bincount(key.reshape(-1), minlength=n)
    around = np.zeros((n, 3))
    np.add.at(around, key[:, 0], p[key[:, 1]])
    np.add.at(around, key[:, 1], p[key[:, 0]])
    b = np.where(cnt == 3, 3 / 16, 3 / (8 * np.maximum(cnt, 1)))
    old = p * (1 - cnt * b)[:, None] + around * b[:, None]
    old[crease] = p[crease] * 0.75 + (np.roll(p[crease], 1, 0) + np.roll(p[crease], -1, 0)) * 0.125
    e = inv.reshape(3, -1).T + n
    out = np.concatenate([np.stack(q, 1) for q in ((f[:, 0], e[:, 0], e[:, 2]), (e[:, 0], f[:, 1], e[:, 1]), (e[:, 2], e[:, 1], f[:, 2]), (e[:, 0], e[:, 1], e[:, 2]))])
    at = {tuple(q): n + i for i, q in enumerate(key.tolist())}
    line = [q for a, c in zip(crease, np.roll(crease, -1)) for q in (a, at[tuple(sorted((a, c)))])]
    return np.concatenate([old, mid]), out, np.array(line)


CACHE = os.environ.get("HEART_CACHE")  # a file to keep the filled foil in while working on the rest
full, faces, nb = cut_foil()
flat, weld = full * [1, 1, 0], np.arange(nb)
if CACHE and os.path.exists(CACHE):
    k = np.load(CACHE)
    full, faces, weld = k["p"], k["f"], k["w"]
else:
    for i, steps in enumerate((1500, 2500)):
        if i:
            full, _, _ = halve(full, faces, weld)
            flat, faces, weld = halve(flat, faces, weld)
        full = fill(full, flat, faces, weld, steps)
    if CACHE:
        np.savez(CACHE, p=full, f=faces, w=weld)
full -= [0, full[weld, 1].min() + 1.12, 0]
full[:, 0] -= (full[:, 0].min() + full[:, 0].max()) / 2
P, F, weld = loop_subdivide(full, faces, weld)
print("heart:", len(P), "points,", np.ptp(P, 0).round(2))
h = dict(group="h")
m.add(mesh("foil", P, F), "foil", smooth=60, **h)

# ---- the weld: a flat hem that stands out all round, pressed, its edge rounded
side = normals(mesh("t", P, F))[weld]  # (between the two cheeks: straight out)
line, side = P[weld][::2], side[::2]
t = np.roll(line, -1, 0) - np.roll(line, 1, 0)
t /= np.linalg.norm(t, axis=1)[:, None]
side -= t * (side * t).sum(1)[:, None]
for _ in range(4):
    side = (np.roll(side, 1, 0) + side * 2 + np.roll(side, -1, 0)) / 4
side /= np.linalg.norm(side, axis=1)[:, None]
up = np.cross(t, side)
up /= np.linalg.norm(up, axis=1)[:, None]
hem = [(-0.02, 0.005), (0.012, 0.009), (0.02, 0.004), (0.038, 0.005), (0.044, 0.0)]
hem = hem + [(a, -b) for a, b in hem[-2::-1]]
m.add(grid([line + side * a + up * b for a, b in hem], closed_u=True), "seam", smooth=50, **h)

# ---- its neck: the foil gathered and tied, the tail of it spread again
foot = P[weld][np.argmin(P[weld][:, 1])]
neck = [(0.085, 0.10, 0.0), (0.066, 0.05, 0.25), (0.044, 0.0, 0.7), (0.036, -0.045, 1), (0.036, -0.075, 1), (0.046, -0.115, 1), (0.066, -0.165, 1), (0.085, -0.215, 1), (0.088, -0.222, 1), (0.078, -0.216, 1), (0.04, -0.13, 1), (0.02, -0.09, 1)]
rows = []
for r, y, k in curve([np.array(q) for q in neck], 3)[::-1]:
    a = np.arange(72) / 72 * TAU
    q = r * (1 + 0.17 * k * np.sin(a * 9) + 0.05 * k * np.sin(a * 4 + 1))
    rows.append(np.stack([foot[0] + np.sin(a) * q * (1 + 0.35 * clamp(-(y + 0.08) / 0.1)), np.full(72, foot[1] + 0.03 + y + 0.0), foot[2] + np.cos(a) * q * (1 - 0.3 * clamp(-(y + 0.08) / 0.1))], 1))
m.add(grid(rows, closed_u=True), "seam", smooth=60, **h)

# ---- the ribbon: wound round the neck, a knot in front, two ends drawn over a blade so that they curl
T = np.array([foot[0], foot[1] - 0.03, foot[2]])
for k in range(3):
    m.add(tube([T + [math.sin(a) * 0.047, (k - 1) * 0.02 + 0.004 * math.sin(a + k), math.cos(a) * 0.047] for a in np.linspace(0, TAU, 28, endpoint=False)], 1.0, 8, closed=True, flat=(0.009, 0.013)), "string", **h)
knot = sphere(0.034, 20, 12)
bend(knot, lambda x, y, z: (x * 1.25, y * 0.95 + 0.004 * math.sin(x * 160), z * 0.7))
m.add(knot, "string", at=T + [0, 0, 0.056], **h)


def curl(length, turns, r0, r1, sway, phase, width=0.066):
    """A ribbon hanging from the knot: its flat side lies on a cylinder that widens downward."""

    def at(u, v):
        k = smoothstep(0.0, 0.16, v)
        a = phase + turns * TAU * v**0.92
        r = lerp(r0, r1, v**1.3) * k * (1 - 0.25 * smoothstep(0.93, 1, v))
        y = -length * v
        x0, z0 = sway * math.sin(v * 3.4) * v, 0.03 * (1 - k)
        w = (u - 0.5) * width * lerp(0.55, 1, k)
        lean = 0.35 * k
        # (at the knot it still lies flat to the viewer)
        fx, fz = math.sin(a), math.cos(a)
        return (x0 + fx * r + (1 - k) * w * 0.9 - fz * w * lean * 0.5, y + w * lerp(0.5, 0.95, k), z0 + fz * r + fx * w * lean * 0.5)

    return at


for (length, turns, r0, r1, sway, phase, nv), amount, period in (((0.76, 4.4, 0.05, 0.125, 0.12, 0.4, 150), 4, 6.5), ((0.42, 2.3, 0.05, 0.095, -0.30, 3.3, 100), 5, 5.2)):
    m.add(sheet(curl(length, turns, r0, r1, sway, phase), 4, nv), "string", at=T + [0, 0, 0.06], sheet=0.008, taper=0.2, smooth=180, moves=dict(kind="sway", axis=[0.3, 0, 1], amount=amount, period=period), **h)

m.finish(quick="--quick" in sys.argv)
