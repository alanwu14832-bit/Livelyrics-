"""夜車 — a small old tram at night: two tones of lacquer, a lit saloon with a few people left in it.

The walls are flat boards with their windows cut in (`extrude`, so every opening has a rounded edge), bent
round one plan with bowed ends. All that is fixed to them (mouldings, frames, rivets, lamps) is placed on the
same plan, so it sits on the wall wherever the wall goes. The saloon is a real room: lamps under its ceiling
light the benches, the blinds and the passengers (`shines`), and come out through the windows.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("tram", seed=6)
m.skin("body", detail="none", coat=1.0)
m.skin("band", detail="none", coat=0.6)
m.skin("dark", detail="none", coat=1.0, rough=0.3, tone=0.09)
m.skin("steel", detail="none")
m.skin("brass", detail="none")
m.skin("wood", detail="wood", scale=(0.9, 0.3), bump=0.02, coat=0.5)
m.skin("cabin", detail="none", through=0.4)
m.skin("person", detail="none", sheen=0.5)
m.skin("window", core=0.5)
m.skin("lamp", core=1.0)
m.shines("window", 0, power=14.0)
m.shines("lamp", 1, power=5.0, ball=0.7)

_add = m.add


def lean(ob, mat, smooth=62, **kw):
    """Most of the car is smooth paint and metal: without a pattern there is no need of its place (`uv`), nor of a
    vertex for every seam of it. A third fewer points."""
    if mat != "wood":
        bake_down(ob)
        me = ob.data
        for a in list(me.uv_layers):
            me.uv_layers.remove(a)
        if len(me.loops):
            me.uv_layers.new(name="uv", do_init=False).data.foreach_set("uv", np.zeros(len(me.loops) * 2, np.float32))
    return _add(ob, mat, smooth=smooth, **kw)


m.add = lean
UP = 0.2  # (the group's own height)


def car(ob, mat, at=(0, 0, 0), **kw):
    """Hung on the car; heights are told from the street."""
    return m.add(ob, mat, group="car", at=(at[0], at[1] - UP, at[2]), **kw)


# ---- the plan: straight sides, bowed ends, round corners. s runs along it, to the right of who looks at the wall
L, W, R, BOW = 1.42, 0.56, 0.2, 0.13
SKIRT, FLOOR, BELT, SILL, HEAD, EAVE = 0.5, 0.7, 1.12, 1.2, 1.76, 1.9


def _plan():
    core, nor = [], []
    lx, wz = L - R, W - R
    end = []
    for i in range(25):
        z = lerp(wz, -wz, i / 24)
        n = np.array([1.0, 0.0, 2 * BOW * z / wz**2])
        end.append(((lx - BOW * (z / wz) ** 2, 0, z), n / np.linalg.norm(n)))
    a1 = math.atan2(end[0][1][0], end[0][1][2])
    corner = [(end[0][0], np.array([math.sin(a1 * i / 14), 0, math.cos(a1 * i / 14)])) for i in range(14)]
    back = [(p, n * (1, 1, -1)) for p, n in corner[::-1]]
    back = [((p[0], 0, -wz), n) for p, n in back]
    half = corner + end + back  # round the end at +x, from the side at +z to the side at −z
    turned = [((-p[0], 0, -p[2]), n * (-1, 1, -1)) for p, n in half]
    every = [((0.0, 0, -wz), np.array([0, 0, -1.0]))] + turned + half + [((0.0, 0, -wz), np.array([0, 0, -1.0]))]
    for p, n in every:
        core.append(p)
        nor.append(n)
    return np.array(core, float), np.array(nor, float)


CORE, NOR = _plan()
_out = CORE + NOR * R
ALONG = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(_out, axis=0), axis=1))])
ROUND = ALONG[-1]


def tuck(y):
    """The lower panel swells a little and draws in toward the skirt: a flat one would mirror nothing."""
    return 0.03 * math.sin(math.pi * clamp((y - SKIRT) / (BELT - SKIRT))) ** 0.8 - 0.075 * smoothstep(BELT, SKIRT - 0.05, y) if y < BELT else 0.0


def strip(path, w, h, seg=8):
    """A flat bar along a line: w half its width (level), h half its height."""
    return tube(path, w, seg, flat=(1, h / w))


def wall(s, y, z=0.0):
    """A point of the wall: s along the plan, y up, z out of it."""
    s = s % ROUND
    c = np.array([np.interp(s, ALONG, CORE[:, k]) for k in range(3)])
    n = np.array([np.interp(s, ALONG, NOR[:, k]) for k in range(3)])
    n /= np.linalg.norm(n)
    p = c + n * (R + z + tuck(y))
    return (p[0], y, p[2])


def s_at(x, z):
    """Where on the plan the wall passes nearest to (x, z)."""
    s = np.linspace(0, ROUND, 3000, endpoint=False)
    q = np.stack([np.interp(s, ALONG, _out[:, k]) for k in (0, 2)], 1)
    return float(s[np.linalg.norm(q - (x, z), axis=1).argmin()])


def frame_at(s, y, z=0.0):
    """A place on the wall, looking out of it (+z)."""
    p, q = np.array(wall(s, y, z)), np.array(wall(s + 0.01, y, z)) - np.array(wall(s - 0.01, y, z))
    x = q / np.linalg.norm(q)
    out = np.eye(4)
    out[:3, 0], out[:3, 1], out[:3, 2], out[:3, 3] = x, (0, 1, 0), np.cross(x, (0, 1, 0)), p - (0, UP, 0)
    return out


def on(ob, mat, s, y, z=0.0, turn_=None, **kw):
    f = frame_at(s, y, z)
    return m.add(ob, mat, group="car", frame=f @ turn_ if turn_ is not None else f, **kw)


# where the plan bends the boards need more points than where it is straight
CUTS = sorted({round(s, 4) for s in ALONG[::3]} | {round(q, 4) for a, b in zip(ALONG, ALONG[1:]) if b - a > 0.2 for q in np.linspace(a, b, int((b - a) / 0.17) + 1)})


def wrap(ob, z=0.0, rows=(), lo=0.0, hi=ROUND):
    """Bend a flat board (x = along the plan, y = up, z = its thickness) round the car."""
    bake_down(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    for at, no in [((s, 0, 0), (1, 0, 0)) for s in CUTS if lo + 0.005 < s < hi - 0.005] + [((0, y, 0), (0, 1, 0)) for y in rows]:
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=0.002, plane_co=at, plane_no=no)
    # (cut into triangles while it is still flat, and by shape: a sliver bent round a corner has no normal)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=1e-4)
    bmesh.ops.triangulate(bm, faces=bm.faces[:], quad_method="BEAUTY", ngon_method="BEAUTY")
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=1e-4)
    bm.to_mesh(ob.data)
    bm.free()
    ob["hard"] = 1
    bend(ob, lambda x, y, q: wall(min(max(x, 0.0), ROUND - 1e-6), y, q + z))
    return ob


def rrect(x, y, w, h, r, n=5):
    """A rectangle with round corners, by its middle."""
    return [(p[0], p[1]) for p in fillet([(x - w / 2, y - h / 2, 0), (x + w / 2, y - h / 2, 0), (x + w / 2, y + h / 2, 0), (x - w / 2, y + h / 2, 0)], r, n, closed=True)]


# ---- where the openings are
FRONT, REAR = s_at(-L, 0), s_at(L, 0)
sides = []  # (middle, width) of every window
for mid in (FRONT, REAR):
    sides += [(mid, 0.42), (mid - 0.445, 0.34), (mid + 0.445, 0.34)]
BAYS = [-0.52, -0.145, 0.23, 0.605, 0.98]
glass = [(s_at(x, W), 0.305, x, 1) for x in BAYS] + [(s_at(-x, -W), 0.305, -x, -1) for x in BAYS]
DOORS = [s_at(-0.95, W), s_at(0.95, -W)]
DW, DLOW = 0.36, 0.58
windows = [(s, w) for s, w in sides] + [(s, w) for s, w, _, _ in glass]
MID, TALL = (SILL + HEAD) / 2, HEAD - SILL

# ---- the walls: lacquer below the belt, cream above it, the doorways cut through both
TH = 0.045
low, high = [(0.0, SKIRT)], [(0.0, BELT)]
for s in sorted(DOORS):
    low += [(s - DW / 2, SKIRT), (s - DW / 2, BELT), (s + DW / 2, BELT), (s + DW / 2, SKIRT)]
low += [(ROUND, SKIRT), (ROUND, BELT)]
# (three boards between the doorways: an outline may not touch itself)
cuts = [0.0] + [q for s in sorted(DOORS) for q in (s - DW / 2, s + DW / 2)] + [ROUND]
for a, b in zip(cuts[::2], cuts[1::2]):
    m.add(wrap(extrude([(a, SKIRT), (b, SKIRT), (b, BELT), (a, BELT)], TH, 0.012), -TH / 2, (0.57, 0.64, 0.71, 0.78, 0.85, 0.92, 0.99, 1.06), a, b), "body", group="car", at=(0, -UP, 0))
high = [(0.0, BELT)]
for s in sorted(DOORS):
    top = [(p[0], p[1]) for p in fillet([(s - DW / 2, BELT, 0), (s - DW / 2, HEAD, 0), (s + DW / 2, HEAD, 0), (s + DW / 2, BELT, 0)], [0, 0.07, 0.07, 0], 5)]
    high += top
high += [(ROUND, BELT), (ROUND, EAVE), (0.0, EAVE)]
holes = [rrect(s, MID, w, TALL, 0.075, 1 if i >= len(windows) - len(BAYS) else 3) for i, (s, w) in enumerate(windows)]
m.add(wrap(extrude([high, *holes], TH, 0.012, 2), -TH / 2, (SILL + 0.14, HEAD - 0.14)), "band", group="car", at=(0, -UP, 0))


def run(y, z, r, a=0.0, b=ROUND, flat=None, n=None, seg=10):
    """A line of moulding along the wall."""
    ss = [a] + [s for s in CUTS if a + 0.01 < s < b - 0.01] + [b]
    return tube([wall(s, y, z) for s in ss], r, seg, flat=flat, closed=False)


for a, b in zip(cuts[::2], cuts[1::2]):  # the belt, stopped at the doorways
    car(run(BELT + 0.005, 0.004, 0.026, a, b, flat=(1, 1.4)), "band")
    car(run(BELT - 0.055, 0.0, 0.0135, a, b), "brass")
    car(run(SKIRT + 0.02, 0.002, 0.02, a, b), "steel")
car(run(HEAD + 0.075, 0.006, 0.0165), "brass")

# a rubber seal and a brass sash in every opening; its sill
for s, w in windows[:-len(BAYS)]:  # (its far side is never turned to the hall: what is fixed to the wall there is left away)
    ring_ = extrude([rrect(s, MID, w + 0.012, TALL + 0.012, 0.08, 6), rrect(s, MID, w - 0.052, TALL - 0.052, 0.055, 6)], 0.034, 0.011, 1)
    m.add(wrap(ring_, -0.02, (), s - w, s + w), "brass", group="car", at=(0, -UP, 0))
    car(strip([wall(s + (i / 6 - 0.5) * (w + 0.05), SILL - 0.022, 0.012) for i in range(7)], 0.024, 0.013, 8), "band")

# lining on the lower panels, rivets under the belt
rivet = lambda: sphere(0.017, 7, 2, y0=0.0)
face = turn((1, 0, 0), 90)
for a, b in ((s_at(-0.66, W), s_at(1.17, W)),):
    line = rrect((a + b) / 2, 0.815, b - a, 0.33, 0.06, 6)
    pts = []
    for i, p in enumerate(line):
        q = line[(i + 1) % len(line)]
        k = max(1, int(math.dist(p, q) / 0.16))
        pts += [wall(lerp(p[0], q[0], j / k), lerp(p[1], q[1], j / k), 0.002) for j in range(k)]
    car(tube(pts, 0.012, 6, closed=True), "brass")
mid_ = s_at(0.255, W)
on(torus(0.112, 0.0135, 40, 8), "brass", mid_, 0.815, 0.004, face)
star = [(r_ * math.sin(i * math.pi / 5), r_ * math.cos(i * math.pi / 5)) for i in range(10) for r_ in ((0.078, 0.036)[i % 2],)]
on(extrude(star, 0.026, 0.009, 2), "brass", mid_, 0.812, 0.004)
rv = []
for a, b in zip(cuts[::2], cuts[1::2]):
    n = max(1, round((b - a - 0.08) / 0.115))
    rv += [a + 0.04 + (b - a - 0.08) * i / n for i in range(n + 1)]
dots = []
for s in (q for q in rv if wall(q, 1)[2] > -0.45):
    for y in (SKIRT + 0.066,):
        d = rivet()
        f = frame_at(s, y, -0.003) @ face
        put(d, (f[:3, :3] @ points(d).T).T + f[:3, 3])
        dots.append(d)
m.add(join(*dots), "body", group="car")

# ---- the roof: an eave with a gutter, a curve up to the deck; the clerestory with its own lights on it
IDX = [i for i in range(len(CORE) - 1)]


def plan(g, y, k=(1.0, 1.0), every=1):
    """The whole plan grown by g, its core drawn in by k."""
    return [(CORE[i][0] * k[0] + NOR[i][0] * (R + g), y, CORE[i][2] * k[1] + NOR[i][2] * (R + g)) for i in IDX[::every]]


def dome(prof, mat, every=1, **kw):
    rows = [plan(g, y, k, every) for g, y, k in prof]
    c = np.array(rows[-1])
    c[:, 0] *= 0.5
    c[:, 2] *= 0.02
    rows.append([tuple(q) for q in c])
    return car(grid(rows[::-1], closed_u=True), mat, **kw)


one = (1.0, 1.0)
eave = [(-0.05, EAVE - 0.01, one), (0.05, EAVE - 0.015, one), (0.066, EAVE - 0.002, one), (0.07, EAVE + 0.02, one), (0.06, EAVE + 0.034, one), (0.045, EAVE + 0.036, one)]
eave += [(0.035 - 0.225 * (1 - math.cos(t)), EAVE + 0.04 + 0.13 * math.sin(t), one) for t in (math.pi / 2 * i / 7 for i in range(8))]
eave += [(-0.19, EAVE + 0.176, (0.9, 0.62)), (-0.19, EAVE + 0.18, (0.8, 0.3))]
dome(eave, "dark", smooth=50)
CL = EAVE + 0.155
k2 = (0.83, 0.62)
clere = [(-0.12, CL, k2), (-0.12, CL + 0.12, k2), (-0.09, CL + 0.125, k2), (-0.078, CL + 0.135, k2), (-0.078, CL + 0.15, k2), (-0.095, CL + 0.165, k2)]
clere += [(-0.1 - 0.09 * (1 - math.cos(t)), CL + 0.168 + 0.045 * math.sin(t), k2) for t in (math.pi / 2 * i / 4 for i in range(1, 5))]
clere += [(-0.19, CL + 0.222, (0.8, 0.3))]
dome(clere, "dark", 2, smooth=50)
TOP = CL + 0.222
zc = (W - R) * k2[1] + R - 0.12
for sgn in (1, -1):
    for i in range(6):
        x = -0.78 + i * 0.312
        car(box(0.235, 0.062, 0.02, 0.006, 1), "window", at=(x, CL + 0.072, sgn * zc))
        fr = extrude([rrect(0, 0, 0.27, 0.096, 0.028, 2), rrect(0, 0, 0.222, 0.05, 0.016, 2)], 0.024, 0.008, 1)
        if sgn > 0:
            car(fr, "band", at=(x, CL + 0.072, sgn * (zc + 0.006)))
# three torpedo vents along the middle of the roof
for x in (-0.88, 0.78, 1.0):
    car(lathe(fillet([(0, 0), (0.036, 0), (0.036, 0.04), (0.075, 0.045), (0.078, 0.06), (0.05, 0.088), (0, 0.098)], [0, 0.004, 0.006, 0.006, 0.01, 0.03, 0], 1), 18), "steel", at=(x, TOP - 0.012, 0))

# ---- both ends: the destination box over the windows, the headlight in its ring, rails to hold on by, the bumper
for sgn, mid in ((-1, FRONT), (1, REAR)):
    x = sgn * (L + 0.035)
    turned = (0, 90 * sgn, 0)
    y = EAVE + 0.11
    car(box(0.56, 0.17, 0.26, 0.04, 3), "dark", at=(x - sgn * 0.13, y, 0), rot=turned)
    car(extrude([rrect(0, 0, 0.56, 0.17, 0.045, 3), rrect(0, 0, 0.475, 0.092, 0.022, 3)], 0.034, 0.011, 2), "brass", at=(x + sgn * 0.002, y, 0), rot=turned)
    car(box(0.485, 0.1, 0.03, 0.01, 2), "window", at=(x - sgn * 0.006, y, 0), rot=turned)
    yl = 0.845
    drum = [(0, 0), (0.185, 0), (0.185, 0.02), (0.16, 0.035), (0.156, 0.085), (0.178, 0.095), (0.185, 0.11), (0.178, 0.126), (0.15, 0.13), (0.146, 0.112), (0, 0.112)]
    on(lathe(fillet(drum, [0, 0.01, 0.008, 0.01, 0.01, 0.012, 0.012, 0.012, 0.01, 0.004, 0], 2), 36), "brass", mid, yl, -0.015, face)
    on(lathe([(0.147 * math.cos(t), 0.05 * math.sin(t)) for t in (math.pi / 2 * i / 8 for i in range(8))] + [(0, 0.05)], 40), "lamp" if sgn < 0 else "window", mid, yl, 0.094, face)
    for d in (-0.655, 0.655):  # the grab rails at the corners
        pole = [wall(mid + d, 0.66, 0.0), wall(mid + d, 0.66, 0.05), wall(mid + d, 1.06, 0.055), wall(mid + d, 1.06, 0.0)]
        car(tube(fillet(pole, [0, 0.03, 0.03, 0], 5), 0.0145, 8), "brass")
    a, b = mid - 0.62, mid + 0.62
    bar = [wall(lerp(a, b, i / 26), SKIRT + 0.045, 0.075 - 0.075 * abs(2 * i / 26 - 1) ** 8) for i in range(27)]
    car(strip(bar, 0.026, 0.045, 12), "steel")
    # the coupler, and the slotted guard that hangs over the rails
    car(box(0.2, 0.085, 0.1, 0.02), "dark", at=(sgn * (L + 0.02), 0.41, 0))
    car(lathe(fillet([(0, -0.055), (0.06, -0.055), (0.06, 0.055), (0, 0.055)], [0, 0.012, 0.012, 0], 3), 24), "steel", at=(sgn * (L + 0.12), 0.41, 0))
    a, b = mid - 0.5, mid + 0.5
    slots = [rrect(mid + d, 0.275, 0.066, 0.19, 0.03, 2) for d in np.linspace(-0.4, 0.4, 7)]
    m.add(wrap(extrude([rrect(mid, 0.285, b - a, 0.3, 0.05, 2), *slots], 0.035, 0.01, 1), -0.045, (), a, b), "dark", group="car", at=(0, -UP, 0))
    car(run(0.135, 0.022, 0.017, a + 0.03, b - 0.03), "steel")
    for d in (-0.3, 0.3):
        car(tube([wall(mid + d, 0.46, -0.03), wall(mid + d, 0.4, -0.02)], 0.03, 8), "steel")

# ---- the doorways: two leaves set back, a brass pole each side, two steps down to the street
for s in DOORS:
    for d in (-1, 1):
        c = s + d * DW / 4
        w = DW / 2 - 0.008
        leaf = extrude([rrect(c, (DLOW + HEAD) / 2 + 0.02, w, HEAD - DLOW + 0.02, 0.02, 2), rrect(c, 1.36, w - 0.07, 0.6, 0.03, 4)], 0.03, 0.009, 2)
        m.add(wrap(leaf, -0.046, (), c - w, c + w), "wood", group="car", at=(0, -UP, 0), uv="box")
        if s != DOORS[0]:  # (the far one: only seen from inside)
            continue
        pad = extrude(rrect(c, 0.82, w - 0.08, 0.3, 0.02, 3), 0.02, 0.008, 2)
        m.add(wrap(pad, -0.03, (), c - w, c + w), "wood", group="car", at=(0, -UP, 0), uv="box")
        pole = [wall(s + d * (DW / 2 + 0.028), 0.7, 0.0), wall(s + d * (DW / 2 + 0.028), 0.7, 0.05), wall(s + d * (DW / 2 + 0.028), 1.62, 0.052), wall(s + d * (DW / 2 + 0.028), 1.62, 0.0)]
        car(tube(fillet(pole, [0, 0.03, 0.03, 0], 5), 0.015, 8), "brass")
    if s != DOORS[0]:
        continue
    q = np.array(wall(s, 0.5, 0))
    sz = 1 if q[2] > 0 else -1
    for y, out, w in ((0.52, 0.0, DW + 0.0), (0.33, 0.07, DW + 0.06)):
        car(box(w, 0.035, 0.2, 0.012), "wood", at=(q[0], y, q[2] + sz * (out - 0.035)), uv="box")
        car(tube([(q[0] - w / 2 + 0.01, y, q[2] + sz * (out + 0.065)), (q[0] + w / 2 - 0.01, y, q[2] + sz * (out + 0.065))], 0.017, 8), "brass")
    for d in (-1, 1):
        car(box(0.022, 0.27, 0.15, 0.008, 2), "dark", at=(q[0] + d * (DW / 2 + 0.005), 0.43, q[2] - sz * 0.02))

# ---- the saloon: ceiling, floor, wainscot, lamps, rods with straps, benches, blinds
half = lambda *q: plan(*q, *([one] if len(q) == 2 else []), 2)
ceil = [half(-0.05, HEAD + 0.06), half(-0.09, HEAD + 0.105), half(-0.16, HEAD + 0.125), half(-0.19, HEAD + 0.13, (0.85, 0.5)), half(-0.19, HEAD + 0.13, (0.6, 0.05))]
car(grid(ceil, closed_u=True), "cabin", tip=lambda x, y, z: 0.8)
car(grid([half(-0.19, FLOOR, (0.6, 0.05)), half(-0.19, FLOOR, (0.8, 0.5)), half(-0.19, FLOOR), half(-0.165, FLOOR + 0.02), half(-0.12, 0.9), half(-0.09, BELT), half(-0.09, SILL - 0.03), half(-0.05, SILL - 0.025)][::-1], closed_u=True), "cabin", tip=lambda x, y, z: 0.0)
LAMPS = (-0.78, -0.02, 0.74)
for x in LAMPS:
    car(lathe(fillet([(0, 0), (0.05, 0), (0.05, 0.02), (0.02, 0.03), (0.02, 0.05), (0, 0.05)], [0, 0.005, 0.005, 0.005, 0, 0], 2), 20), "brass", at=(x, HEAD + 0.08, 0))
    car(sphere(0.075, 18, 10), "window", at=(x, HEAD + 0.02, 0), scale=(1, 0.85, 1))
for sgn in (1, -1):
    z = sgn * 0.24
    car(tube([(-0.72, HEAD - 0.02, z), (0, HEAD - 0.02, z), (1.1, HEAD - 0.02, z)], 0.0135, 8), "brass")
    for x in (-0.72, 0.19, 1.1):
        car(tube([(x, HEAD - 0.02, z), (x, HEAD + 0.12, z)], 0.0125, 8), "brass")
    for i in range(8 if sgn > 0 else 0):
        x = -0.6 + i * 0.215 + 0.02 * math.sin(i * 5)
        car(strip([(x, HEAD - 0.01, z), (x, HEAD - 0.1, z)], 0.016, 0.009, 6), "wood")
        car(torus(0.037, 0.0115, 12, 5), "wood", at=(x, HEAD - 0.135, z), rot=(90, 0, 12 * math.sin(i * 3)))
for x in BAYS:
    for sgn in (1, -1):
        z = sgn * 0.305
        back = [(-0.135, 0.0, 0), (0.135, 0.0, 0), (0.135, 0.36, 0), (-0.135, 0.36, 0)]
        car(extrude([(p[0], p[1]) for p in fillet(back, [0.01, 0.01, 0.06, 0.06], 3, closed=True)], 0.036, 0.012, 1), "wood", at=(x + 0.145, 0.88, z), rot=(0, 90, -9), uv="box")
        car(box(0.24, 0.05, 0.27, 0.015, 1), "wood", at=(x + 0.02, 0.9, z), uv="box")
DROP = {-0.52: 0.13, -0.145: 0.1, 0.23: 0.2, 0.605: 0.11, 0.98: 0.16}
hot = lambda x, y, z: clamp(max(math.exp(-(((x - q) / 0.3) ** 2)) for q in LAMPS) * smoothstep(0.75, HEAD - 0.05, y))
blinds = [(s, w, DROP[x] if sgn > 0 else 0.53) for s, w, x, sgn in glass] + [(s, w, d) for (s, w), d in zip(sides, (0, 0.5, 0.09, 0.5, 0.1, 0.5))] + [(DOORS[1], DW, 0.6)]
for s, w, drop in blinds:  # down on the side away from the hall: a lit wall behind whoever sits there
    top = HEAD + 0.03
    if drop:
        car(sheet(lambda u, v: wall(s + (u - 0.5) * (w + 0.03), lerp(top - drop - 0.04, top, v), -0.062), 5, 5), "cabin", sheet=0.01, taper=0, tip=hot)
        car(tube([wall(s + (q / 4 - 0.5) * (w + 0.03), top - drop - 0.04, -0.062) for q in range(5)], 0.0125, 6), "wood")


# ---- who is still aboard: a coat, a face, hair or a cap, each one soft mass melted together out of simple ones
def melt(parts, keep, step=0.011):
    ob = join(*parts)
    modify(ob, "REMESH", mode="VOXEL", voxel_size=step)
    modify(ob, "SMOOTH", factor=0.5, iterations=4)
    modify(ob, "DECIMATE", ratio=keep)
    return bake_down(ob)


def ball(r, at, k=(1, 1, 1), seg=18):
    return place(sphere(r, seg, seg * 2 // 3), at=at, scale=k)


def somebody(at, tall, lean_=0.0, hair="short", arm=None, look=0.0, nod=0.0):
    """Head and shoulders down to the hips, facing −x; `tall` = the crown's height over the hips."""
    k = tall / 0.6
    face_ = [ball(0.066, (0, 0.5, 0), (1.02, 1.2, 0.88)), ball(0.04, (-0.026, 0.448, 0), (1.05, 0.85, 0.95)), ball(0.0165, (-0.07, 0.492, 0), (1.0, 1.25, 0.75), 12), tube([(0.018, 0.36, 0), (0.008, 0.46, 0)], 0.034, 10)]
    top = [ball(0.073, (0.014, 0.525, 0), (1.0, 1.02, 0.98)), ball(0.05, (0.036, 0.48, 0), (0.9, 1.1, 1.25))]
    if hair == "bun":
        top += [ball(0.036, (0.078, 0.575, 0))]
    elif hair == "long":
        top += [ball(0.066, (0.04, 0.42, 0), (0.75, 1.5, 1.12))]
    elif hair == "cap":
        top = [ball(0.079, (0.004, 0.556, 0), (1.06, 0.55, 1.0)), ball(0.05, (-0.066, 0.536, 0), (1.05, 0.2, 1.15)), ball(0.045, (0.036, 0.49, 0), (0.8, 1.0, 1.3))]
    torso = lathe([(0, 0.0), (0.1, 0.0), (0.108, 0.08), (0.114, 0.18), (0.118, 0.26), (0.108, 0.315), (0.075, 0.355), (0.045, 0.385), (0, 0.388)], 24)
    coat = [place(torso, at=(0.02, 0, 0), scale=(0.76, 1, 1.3)), place(torus(0.045, 0.017, 20, 8), at=(0.014, 0.385, 0), rot=(0, 0, 12))]
    hands = []
    for sd in (1, -1):
        if sd == arm:
            line, hand = [(0.02, 0.3, sd * 0.125), (-0.03, 0.44, sd * 0.2), (-0.04, 0.63, sd * 0.13)], (-0.04, 0.66, sd * 0.125)
        else:
            line, hand = [(0.02, 0.3, sd * 0.132), (0.03, 0.17, sd * 0.16), (-0.08, 0.08, sd * 0.13)], (-0.11, 0.08, sd * 0.12)
        coat += [tube(curve(line, 5), lambda t: lerp(0.046, 0.033, t), 10)]
        hands += [ball(0.027, hand, seg=10)]
    for q in (*face_, *top):  # the head turns on its neck
        place(q, at=(0, -0.4, 0))
        place(q, at=(0, 0.4, 0), rot=(0, look, nod))
    for q, mat, keep in ((melt(coat, 0.14, 0.014), "person", 0), (melt(top, 0.2), "person", 0), (melt(face_, 0.24), "wood", 0), (join(*hands), "wood", 0)):
        car(place(q, rot=(0, 0, lean_), scale=(k, k, k)), mat, at=at, smooth=180, printed=False, dense=0)


SEAT = 0.88
somebody((BAYS[1] + 0.03, SEAT, 0.31), 0.6, 4, "long", look=24, nod=6)
somebody((BAYS[1] + 0.02, SEAT, 0.02), 0.62, -3, "short", look=-35)
somebody((BAYS[4], SEAT, 0.3), 0.6, 6, "bun", look=38, nod=10)
somebody((BAYS[3] - 0.03, 0.94, 0.12), 0.68, 0, "short", arm=1, look=20)
somebody((-1.05, 0.93, -0.06), 0.68, 0, "cap")
car(tube([(-1.27, 0.75, -0.08), (-1.27, 1.1, -0.08)], 0.05, 14), "brass")
car(tube(curve([(-1.27, 1.15, -0.08), (-1.2, 1.17, -0.03), (-1.16, 1.17, 0.02)], 4), 0.016, 8), "brass")

# ---- the truck: two axles in a sprung frame. It stays on the rails while the car nods above it
AX, GAUGE, RAIL, WR = 0.55, 0.4, 0.075, 0.2
for x in (-AX, AX):
    for z in (GAUGE, -GAUGE):
        sg = 1 if z > 0 else -1
        prof = fillet([(0, -0.05), (WR + 0.024, -0.05), (WR + 0.024, -0.03), (WR, -0.022), (WR - 0.006, 0.035), (WR - 0.035, 0.035), (WR - 0.045, 0.01), (0.085, 0.004), (0.075, 0.04), (0, 0.045)], [0, 0.006, 0.006, 0.005, 0.008, 0.008, 0.01, 0.02, 0.012, 0], 1)
        m.add(lathe(prof, 32 if sg > 0 else 18), "steel", at=(x, RAIL + WR, z), rot=(90 * sg, 0, 0))
        for i in range(5 if sg > 0 else 0):  # holes in the disc, as dark buttons
            a = i / 5 * TAU
            m.add(lathe([(0, 0), (0.026, 0), (0.024, 0.006), (0, 0.007)], 10), "dark", at=(x + 0.115 * math.sin(a), RAIL + WR + 0.115 * math.cos(a), z + sg * 0.004), rot=(90 * sg, 0, 0))
    m.add(tube([(x, RAIL + WR, -0.4), (x, RAIL + WR, 0.4)], 0.035, 12), "steel")
for sg in (1,):
    z = sg * 0.485
    y = RAIL + WR
    for x in (-AX, AX):
        m.add(box(0.13, 0.14, 0.08, 0.018), "dark", at=(x, y, z + sg * 0.01))
        m.add(lathe(fillet([(0, 0), (0.046, 0), (0.046, 0.02), (0.03, 0.032), (0, 0.034)], [0, 0.004, 0.006, 0.006, 0], 3), 24), "steel", at=(x, y, z + sg * 0.048), rot=(90 * sg, 0, 0))
        for k in range(4):  # leaf springs, bowed over the box
            h = 0.155 - k * 0.032
            leaf = [(x + h * q, y + 0.085 + 0.018 * k + 0.034 * (1 - (h * q / 0.155) ** 2), z) for q in np.linspace(-1, 1, 9)]
            m.add(strip(leaf, 0.03, 0.0095, 6), "steel")
    side = [(-0.84, 0.0), (-0.84, 0.055), (0.84, 0.055), (0.84, 0.0), (AX + 0.09, -0.01), (AX + 0.08, 0.02), (AX - 0.08, 0.02), (AX - 0.09, -0.09), (0.2, -0.11), (-0.2, -0.11), (-AX + 0.09, -0.09), (-AX + 0.08, 0.02), (-AX - 0.08, 0.02), (-AX - 0.09, -0.01)]
    m.add(extrude(side, 0.035, 0.01, 2), "dark", at=(0, y + 0.045, z - sg * 0.012))
    for x in (-0.79, 0.79, -0.27, 0.27):  # coils between the frame and the car
        h = 0.115
        coil = [(x + 0.036 * math.sin(t * 4 * TAU), y + 0.1 + h * t, z - sg * 0.01 + 0.036 * math.cos(t * 4 * TAU)) for t in (i / 24 for i in range(25))]
        m.add(tube(coil, 0.0125, 5), "steel")
car(box(2.3, 0.1, 0.86, 0.03), "dark", at=(0, 0.52, 0))
car(box(0.42, 0.16, 0.5, 0.03), "dark", at=(0, 0.42, 0.05))

# ---- the pantograph, up against the wire
PX, PZ, WIRE = 0.02, 0.21, 2.86
for x in (-0.2, 0.2):
    for z in (-PZ, PZ):
        ins = lathe(fillet([(0, 0), (0.026, 0), (0.026, 0.01), (0.036, 0.018), (0.026, 0.028), (0.036, 0.04), (0.022, 0.052), (0, 0.055)], [0, 0, 0, 0.005, 0, 0.005, 0, 0], 1), 12)
        car(ins, "band", at=(PX + x, TOP - 0.02, z))
yb = TOP + 0.045
base = [(PX - 0.25, yb, -PZ), (PX + 0.25, yb, -PZ), (PX + 0.25, yb, PZ), (PX - 0.25, yb, PZ)]
car(tube(fillet(base, 0.04, 4, closed=True), 0.0185, 10, closed=True), "steel")
yk, yt = yb + 0.21, WIRE - 0.055
for d in (1, -1):
    for z in (-1, 1):
        car(tube([(PX + d * 0.09, yb + 0.01, z * PZ), (PX - d * 0.0 + d * 0.41, yk, z * PZ * 0.98)], 0.0185, 8), "steel")
        car(tube([(PX + d * 0.41, yk, z * PZ * 0.98), (PX + d * 0.03, yt, z * PZ * 0.62)], 0.0165, 8), "steel")
        car(sphere(0.03, 14, 8), "steel", at=(PX + d * 0.41, yk, z * PZ * 0.98))
    car(tube([(PX + d * 0.41, yk, -PZ), (PX + d * 0.41, yk, PZ)], 0.0165, 8), "steel")
    car(tube([(PX + d * 0.09, yb + 0.01, -PZ), (PX + d * 0.09, yb + 0.01, PZ)], 0.022, 8), "steel")
    bow = curve([(PX + d * 0.055, yt - 0.06, -0.43), (PX + d * 0.055, yt - 0.005, -0.38), (PX + d * 0.055, yt + 0.03, -0.29), (PX + d * 0.055, yt + 0.035, 0), (PX + d * 0.055, yt + 0.03, 0.29), (PX + d * 0.055, yt - 0.005, 0.38), (PX + d * 0.055, yt - 0.06, 0.43)], 5)
    car(strip(bow, 0.024, 0.015, 8), "steel")
for z in (-1, 1):
    car(tube([(PX - 0.06, yt + 0.01, z * PZ * 0.62), (PX + 0.06, yt + 0.01, z * PZ * 0.62)], 0.02, 8), "steel")

# ---- what runs on past it: rails, sleepers, the wire
for z in (GAUGE, -GAUGE):
    rail = [(-0.055, 0.0), (0.055, 0.0), (0.055, 0.012), (0.014, 0.024), (0.014, 0.046), (0.032, 0.052), (0.032, 0.075), (-0.032, 0.075), (-0.032, 0.052), (-0.014, 0.046), (-0.014, 0.024), (-0.055, 0.012)]
    xs = np.concatenate([np.linspace(-26, -3.4, 9), np.linspace(-3, 3, 25), np.linspace(3.4, 26, 9)])
    m.add(grid([[(x, y, z + q) for q, y in rail] for x in xs], closed_u=True), "steel", aside=True, smooth=30, dense=0)
for i in range(-52, 53):
    if abs(i) < 8:
        tie = box(0.17, 0.034, 1.24, 0.01, 1)
    else:  # (far off, its top and its two long sides)
        tie = grid([[(x, y, z) for z in (0.62, -0.62)] for x, y in ((-0.085, -0.017), (-0.085, 0.017), (0.085, 0.017), (0.085, -0.017))])
    m.add(tie, "dark", at=(i * 0.5 + 0.1, 0.012, 0), aside=True, dense=0, smooth=38)
m.add(tube([(x, WIRE + 0.0009 * x * x, 0) for x in np.linspace(-26, 26, 41)], 0.0135, 6), "dark", aside=True, dense=0)

m.finish(budget=59_800, quick="--quick" in sys.argv)
