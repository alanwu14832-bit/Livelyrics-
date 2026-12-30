"""黑膠唱盤 — a record player: lacquered plinth, brushed plate, a heavy platter with its strobe dots, an S-shaped arm.

The arm turns 17 degrees through the song about a real pivot: its length and its offset are chosen so that the
needle runs from the first groove (song 0) to the last (song 1), and stands on the vinyl all the way.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("turntable", seed=3)
REC = 0.862  # the record's radius
m.skin("wood", detail="wood", scale=(1.9, 0.62), bump=0.02, tint=0.5, coat=1.0)
m.skin("deck", detail="brushed", scale=0.7, bump=0.045, tint=0.16, coat=0.8)
m.skin("vinyl", detail="groove", scale=(0.75, TAU * REC / 4), bump=0.1, tint=0.1, aniso=-1.0)
m.skin("gap", detail="none")
m.skin("label", detail="paper", scale=0.6, bump=0.03)
m.skin("ink", detail="none")
m.skin("chrome", detail="none")
m.skin("steel", detail="none")
m.skin("rubber", detail="none")
m.skin("lamp", detail="none")
disc, arm = dict(group="disc"), dict(group="arm")
DX, DY = -0.26, 0.4  # the disc's group
PX, PY, PZ = 0.96, 0.44, -0.62  # the arm's


def plate(w, d, r, n=10):
    """A rectangle with round corners, corner by corner."""
    out = []
    for k, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        for i in range(n + 1):
            a = (k + i / n) * math.pi / 2
            out.append((sx * (w / 2 - r) + r * math.cos(a), sy * (d / 2 - r) + r * math.sin(a)))
    return out


def slab(w, d, r, y0, y1, bevel, seg=4, at=(0, 0)):
    return place(extrude(plate(w, d, r), y1 - y0, bevel, seg), (at[0], (y0 + y1) / 2, at[1]), (-90, 0, 0))


def lengthwise(ob):
    """The pattern laid on from the sides, its grain running along the board, not up it."""
    me = ob.data
    co, uv = points(ob), []
    for f in me.polygons:
        n = [abs(q) for q in f.normal]
        for li in f.loop_indices:
            x, y, z = co[me.loops[li].vertex_index]
            uv += (y, z) if n[0] > max(n[1], n[2]) else (z, x) if n[1] > n[2] else (y, x)
    layer = me.uv_layers.active or me.uv_layers.new(name="uv")
    layer.data.foreach_set("uv", np.asarray(uv, np.float32))
    return ob


# ---- the plinth on its four feet
m.add(lengthwise(slab(2.74, 2.16, 0.17, 0.075, 0.278, 0.03)), "wood")
m.add(lengthwise(slab(2.62, 2.04, 0.12, 0.262, 0.294, 0.009, 3)), "deck")
TOP = 0.294
foot = fillet([(0, 0), (0.115, 0), (0.125, 0.02), (0.125, 0.045), (0.095, 0.055), (0.095, 0.08), (0, 0.08)], [0, 0.008, 0.01, 0.01, 0.006, 0, 0], 3)
for x in (-1.1, 1.1):
    for z in (-0.82, 0.82):
        m.add(lathe(foot, 32), "chrome", at=(x, 0, z))
badge = slab(0.36, 0.062, 0.03, 0, 0.016, 0.005, 3)
m.add(badge, "chrome", at=(-0.95, 0.178, 1.075), rot=(90, 0, 0))

# ---- the platter: a machined edge with three rows of strobe dots
m.add(lathe([(0.62, TOP - 0.01), (0.62, 0.31)], 64), "rubber", at=(DX, 0, 0))
rim0, rim1 = (0.972, -0.072), (0.908, -0.002)
body = [(0.0, -0.094), (0.965, -0.094), (0.978, -0.085), rim0, rim1, (0.9, -0.002)]
m.add(lathe(fillet(body, [0, 0.004, 0.006, 0.004, 0.004, 0], 3), 112), "steel", **disc)
m.add(lathe(fillet([(0.895, -0.03), (0.909, -0.001), (0.902, 0.007), (0.888, 0.007), (0.884, -0.02)], [0, 0.003, 0.004, 0.004, 0], 3), 112), "chrome", **disc)
slope = math.degrees(math.atan2(rim1[1] - rim0[1], rim0[0] - rim1[0]))
dots = []
for k, s in enumerate((0.2, 0.5, 0.8)):
    r, y = lerp(rim0[0], rim1[0], s), lerp(rim0[1], rim1[1], s)
    for q in ring(104, start=k * 180 / 104):
        d = sphere(0.0125, 8, 3, y0=0.0)
        f = q @ move((0, y, r)) @ turn((1, 0, 0), 90 - slope) @ size((1, 0.75, 1))
        put(d, (f[:3, :3] @ points(d).T).T + f[:3, 3])
        dots.append(d)
m.add(join(*dots), "chrome", smooth=180, dense=0, **disc)
m.add(lathe(fillet([(0, -0.012), (0.886, -0.012), (0.884, 0.0), (0, 0.0)], [0, 0, 0.004, 0], 3), 96), "rubber", **disc)

# ---- the record: bands of grooves, a smoother ring between two songs, a raised edge
H = 0.02


def swap(ob):
    """The groove pattern's lines run round the record: its two directions change places."""
    q = ob.data.uv_layers.active.data
    a = np.empty(len(q) * 2, np.float32)
    q.foreach_get("uv", a)
    q.foreach_set("uv", a.reshape(-1, 2)[:, ::-1].reshape(-1))
    return ob


edge = fillet([(0.3, 0.001), (REC - 0.006, 0.001), (REC, 0.006), (REC, H - 0.004), (REC - 0.01, H + 0.002), (REC - 0.034, H - 0.001)], [0, 0.003, 0.003, 0.003, 0.006, 0], 3)
m.add(lathe(edge, 112), "gap", **disc)
ends = [0.829, 0.727, 0.652, 0.548, 0.468, 0.386]
for a, b in zip(ends, ends[1:]):
    a, b = a, b + 0.017
    prof = [(a, H - 0.004), (a - 0.004, H)] + [(lerp(a - 0.004, b + 0.004, i / 4), H) for i in range(1, 4)] + [(b + 0.004, H), (b, H - 0.004)]
    m.add(swap(lathe(prof, 112)), "vinyl", smooth=60, **disc)
for r in ends[1:-1]:
    m.add(lathe([(r + 0.018, H - 0.0045), (r - 0.001, H - 0.0045)], 112), "gap", **disc)
m.add(lathe([(ends[-1] + 0.018, H - 0.0045), (0.33, H - 0.0045), (0.322, H - 0.001), (0.29, H - 0.001)], 112), "gap", **disc)

# ---- its label: printed rings, and a figure that is not in the middle: it shows how the disc turns
m.add(lathe(fillet([(0.302, H - 0.004), (0.3, H + 0.003), (0.0, H + 0.003)], [0, 0.002, 0], 3), 80), "label", **disc)
L = H + 0.003


def band(r0, r1, a0, a1, up=0.004):
    """A flat printed piece of a ring, from a0 to a1 degrees."""
    n = max(6, int(abs(a1 - a0) / 5))
    at = [math.radians(lerp(a0, a1, i / n)) for i in range(n + 1)]
    pts = [(r1 * math.sin(a), r1 * math.cos(a)) for a in at] + [(r0 * math.sin(a), r0 * math.cos(a)) for a in at[::-1]]
    return place(extrude(pts, up, 0.001, 1), (0, L + up / 2 - 0.001, 0), (-90, 0, 0))


for r0, r1 in ((0.268, 0.282), (0.062, 0.078)):
    m.add(lathe([(r1, L - 0.001), (r1, L + 0.003), (r0, L + 0.003), (r0, L - 0.001)], 72), "ink", **disc)
m.add(band(0.105, 0.232, -78, 78), "ink", **disc)
m.add(band(0.105, 0.135, 110, 168), "ink", **disc)
m.add(band(0.165, 0.195, 110, 220), "ink", **disc)
m.add(lathe(fillet([(0.034, 0), (0.034, L + 0.006), (0.02, L + 0.012), (0.018, L + 0.05), (0.0, L + 0.066)], [0, 0.004, 0.004, 0.012, 0], 4), 28), "chrome", **disc)

# ---- the arm's base: a turned foot, a ring one lifts it by, a post
m.add(lathe(fillet([(0, 0), (0.215, 0), (0.215, 0.028), (0.19, 0.04), (0.17, 0.04), (0.17, 0.075), (0.0, 0.075)], [0, 0.006, 0.01, 0.008, 0.004, 0.012, 0], 4), 64), "chrome", at=(PX, TOP, PZ))
knurl = [((0.186 if i % 2 else 0.176) * math.sin(i / 72 * TAU), (0.186 if i % 2 else 0.176) * math.cos(i / 72 * TAU)) for i in range(72)]
m.add(place(extrude(knurl, 0.022, 0.004, 2), (0, 0.058, 0), (90, 0, 0)), "steel", at=(PX, TOP, PZ))
# what turns: a round table, two cheeks, the bearings the tube lies in
AY = 0.118  # the tube's height over the arm's origin
m.add(lathe(fillet([(0, -0.071), (0.125, -0.071), (0.125, -0.02), (0.1, 0.0), (0, 0.0)], [0, 0.004, 0.012, 0.01, 0], 4), 48), "chrome", **arm)
for s in (1, -1):
    cheek = [(-0.05, 0), (0.05, 0), (0.042, 0.12), (0.024, 0.155), (-0.024, 0.155), (-0.042, 0.12)]
    m.add(extrude(fillet(cheek, 0.016, 3, closed=True), 0.024, 0.006, 3), "chrome", at=(s * 0.078, -0.008, 0), rot=(0, 90, 0), **arm)
    m.add(lathe(fillet([(0, 0), (0.026, 0), (0.024, 0.016), (0, 0.02)], [0, 0.003, 0.006, 0], 3), 24), "steel", at=(s * 0.088, AY, 0), rot=(0, 0, -90 * s), **arm)
m.add(place(box(0.095, 0.075, 0.1, 0.016), (0, AY, 0)), "steel", **arm)

# ---- the tube, its weight, its head. The needle: 1.40 from the pivot, 12.2 degrees inward
REACH, IN = 1.4, math.radians(-12.2)
nx, nz = REACH * math.sin(IN), REACH * math.cos(IN)
OFF = -37.0
fx, fz = math.sin(math.radians(OFF)), math.cos(math.radians(OFF))
neck = (nx - 0.2 * fx, 0.07, nz - 0.2 * fz)
way = curve([(0, AY, 0.02), (0.0, AY, 0.3), (0.045, AY - 0.008, 0.55), (0.068, AY - 0.018, 0.76), (0.02, AY - 0.034, 0.98), (neck[0] - 0.09 * fx, 0.074, neck[2] - 0.09 * fz), neck], 9)
m.add(tube(way, 0.0225, 16), "chrome", **arm)
m.add(tube([(0, AY, 0), (0, AY, -0.42)], 0.02, 14), "chrome", **arm)
weight = [(0.0, 0), (0.07, 0), (0.088, 0.018), (0.088, 0.115), (0.082, 0.121), (0.082, 0.129), (0.088, 0.135), (0.088, 0.165), (0.074, 0.18), (0, 0.18)]
m.add(lathe(fillet(weight, [0, 0.006, 0.01, 0.003, 0.002, 0.002, 0.003, 0.012, 0.006, 0], 3), 48), "steel", at=(0, AY, -0.2), rot=(-90, 0, 0), **arm)
m.add(lathe(fillet([(0.02, 0), (0.075, 0), (0.075, 0.03), (0.02, 0.03)], [0, 0.006, 0.006, 0], 3), 48), "label", at=(0, AY, -0.165), rot=(-90, 0, 0), **arm)
head = placed((nx, 0, nz), (0, OFF, 0))  # from here on: the needle's own place, z the way the head points
m.add(lathe(fillet([(0, 0), (0.033, 0), (0.033, 0.05), (0, 0.05)], [0, 0.007, 0.007, 0], 3), 32), "steel", frame=head @ placed((0, 0.07, -0.215), (90, 0, 0)), **arm)
shell = [(-0.032, -0.16), (0.032, -0.16), (0.06, -0.11), (0.06, 0.045), (0.036, 0.085), (-0.036, 0.085), (-0.06, 0.045), (-0.06, -0.11)]
slot = lambda x: [(x + 0.009 * math.cos(a) , -0.03 + 0.05 * (1 if math.sin(a) > 0 else -1) + 0.009 * math.sin(a)) for a in [(i + 0.5) / 12 * TAU for i in range(12)]]
m.add(place(extrude([fillet(shell, 0.016, 3, closed=True), slot(-0.03), slot(0.03)], 0.02, 0.006, 3), (0, 0.075, 0), (90, 0, 0)), "chrome", frame=head, **arm)
m.add(place(box(0.082, 0.05, 0.15, 0.01), (0, 0.042, -0.01)), "label", frame=head, **arm)
m.add(place(box(0.062, 0.022, 0.085, 0.007), (0, 0.012, 0.01)), "rubber", frame=head, **arm)
m.add(tube([(0, 0.008, -0.01), (0, -0.0, 0.0), (0, -0.0215, 0.004)], lambda t: lerp(0.0075, 0.0035, t), 8), "chrome", frame=head, **arm)
m.add(tube(curve([(0.05, 0.076, 0.03), (0.1, 0.078, 0.035), (0.15, 0.092, 0.045), (0.185, 0.122, 0.055)], 6), 0.011, 10), "chrome", frame=head, **arm)

# ---- the rest it is parked on, and the lever that lowers it
RX, RZ = 1.035, 0.13
m.add(lathe(fillet([(0, 0), (0.046, 0), (0.046, 0.014), (0.019, 0.026), (0.019, 0.17), (0, 0.17)], [0, 0.004, 0.006, 0.01, 0, 0], 3), 28), "chrome", at=(RX, TOP, RZ))
m.add(tube([(0.042 * math.sin(a), 0.21 - 0.042 * math.cos(a), 0) for a in [lerp(-1.9, 1.9, i / 16) for i in range(17)]], 0.013, 10), "rubber", at=(RX, TOP, RZ))
m.add(lathe(fillet([(0, 0), (0.04, 0), (0.04, 0.045), (0, 0.05)], [0, 0.004, 0.012, 0], 3), 28), "steel", at=(1.22, TOP, -0.34))
m.add(tube(curve([(1.22, TOP + 0.03, -0.34), (1.225, TOP + 0.075, -0.28), (1.23, TOP + 0.1, -0.2)], 5), 0.012, 10), "chrome")

# ---- what one touches: start, the speeds, the pitch
key = dict(at=(-1.13, TOP, 0.84))
m.add(slab(0.235, 0.235, 0.04, 0, 0.014, 0.004, 3), "chrome", **key)
m.add(slab(0.19, 0.19, 0.03, 0.004, 0.036, 0.009, 3), "steel", **key)
for i, x in enumerate((-0.925, -0.80)):
    m.add(slab(0.1, 0.07, 0.016, 0, 0.024, 0.007, 3), "steel", at=(x, TOP, 0.935 + 0.0 * i))
m.add(lathe(fillet([(0.026, 0), (0.04, 0), (0.038, 0.016), (0.026, 0.02)], [0, 0, 0.005, 0], 3), 28), "chrome", at=(-1.215, TOP, 0.645))
m.add(sphere(0.029, 24, 7, y0=0), "lamp", at=(-1.215, TOP + 0.006, 0.645))
m.add(slab(0.2, 0.62, 0.03, 0, 0.012, 0.004, 3), "steel", at=(1.16, TOP, 0.62))
m.add(slab(0.03, 0.52, 0.014, 0.002, 0.0135, 0.002, 2), "rubber", at=(1.16, TOP, 0.62))
for i in range(9):
    w = 0.05 if i % 4 == 0 else 0.03
    m.add(slab(w, 0.013, 0.005, 0.008, 0.018, 0.003, 1), "ink", at=(1.235 - w / 2, TOP, 0.62 + (i - 4) * 0.058))
m.add(slab(0.125, 0.075, 0.014, 0.012, 0.05, 0.012, 3), "chrome", at=(1.15, TOP, 0.53))
m.add(slab(0.118, 0.014, 0.004, 0.044, 0.055, 0.003, 2), "label", at=(1.15, TOP, 0.53))
knob = [((0.083 if i % 2 else 0.077) * math.sin(i / 44 * TAU), (0.083 if i % 2 else 0.077) * math.cos(i / 44 * TAU)) for i in range(44)]
m.add(lathe(fillet([(0, 0), (0.105, 0), (0.102, 0.012), (0, 0.014)], [0, 0, 0.004, 0], 3), 40), "chrome", at=(0.84, TOP, 0.86))
m.add(place(extrude(knob, 0.06, 0.012, 3), (0, 0.038, 0), (90, 0, 0)), "steel", at=(0.84, TOP, 0.86))
m.add(slab(0.014, 0.055, 0.005, 0.064, 0.073, 0.002, 2), "label", at=(0.84 + 0.02, TOP, 0.86 - 0.035), rot=(0, -30, 0))

m.finish(quick="--quick" in sys.argv)
