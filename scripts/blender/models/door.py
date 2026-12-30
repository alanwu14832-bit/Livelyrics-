"""一扇門 — a panelled door in a deep frame, standing alone, opening onto a lit room, and someone on the threshold.

The frame is one section (stop, rebate, bead, flat, back band) led round the opening with mitred corners, as a
joiner does it. The room beyond is a sheet of light in the back of the frame: nothing else lights the jambs, the
inner side of the leaf, the landing in front, or the edge of the person who stands in it with a suitcase, one
hand on the jamb.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("door", seed=6)
paint = dict(detail="wood", bump=0.02, tint=0.35, wear=0.35, coat=0.3)
m.skin("frame", scale=(1.5, 0.5), **paint)
m.skin("leaf", scale=(1.5, 0.5), **paint)
m.skin("panel", scale=(1.5, 0.5), **paint)
m.skin("brass", detail="none")
m.skin("light", core=0.15)
m.skin("stone", detail="stone", scale=0.7, bump=0.12, tint=0.4)
m.skin("someone", detail="none")
m.shines("light", 0, power=8.0, ball=1.0)

HW, Y0, TOP = 0.65, 0.105, 2.712  # half the opening, the landing's top, the head of the opening
BACK, FACE = -0.29, 0.105  # the frame from its back to the flat of its casing


def spread(a, b, step):
    n = max(1, round(np.linalg.norm(np.subtract(b, a)) / step))
    return [tuple(lerp(np.asarray(a, float), np.asarray(b, float), i / n)) for i in range(n)]


def grain(ob):
    """The wood's grain runs along a section's length, not across it."""
    uv = ob.data.uv_layers.active.data
    for q in uv:
        q.uv = (q.uv[1], q.uv[0])
    return ob


def round_rect(w, h, prof, step=0.12):
    """A section led round a rectangle, its corners mitred: prof = [(how far in from the edge, height)…]."""
    n = [spread((-1, -1), (1, -1), 2 * step / w), spread((1, -1), (1, 1), 2 * step / h), spread((1, 1), (-1, 1), 2 * step / w), spread((-1, 1), (-1, -1), 2 * step / h)]
    at = [q for side in n for q in side]
    rows = [[(sx * (w / 2 - d), sy * (h / 2 - d), z) for sx, sy in at] for d, z in prof]
    return grain(grid(rows, closed_u=True))


# ---- the frame: jambs and head in one, mitred
sec = [(0, BACK), (0, -0.012), (0.014, -0.012), (0.014, 0.088), (0.016, 0.104), (0.032, 0.121), (0.048, 0.104), (0.056, 0.098), (0.066, FACE), (0.136, FACE), (0.142, 0.128), (0.168, 0.146), (0.2, 0.14), (0.208, 0.118), (0.208, BACK), (0, BACK)]
sec = fillet(sec, [0, 0.004, 0.003, 0.004, 0.008, 0.014, 0.008, 0.004, 0.006, 0.006, 0.01, 0.016, 0.014, 0.008, 0.012, 0], 3)
way = lambda d: [*spread((-HW - d, Y0), (-HW - d, TOP + d), 0.1), *spread((-HW - d, TOP + d), (HW + d, TOP + d), 0.1), *spread((HW + d, TOP + d), (HW + d, Y0), 0.1), (HW + d, Y0)]
rows = []
n_up, n_over = 26, 14
for d, z in sec:
    a, b = HW + d, TOP + d
    line = [(-a, lerp(Y0, b, i / n_up), z) for i in range(n_up)] + [(lerp(-a, a, i / n_over), b, z) for i in range(n_over)] + [(a, lerp(b, Y0, i / n_up), z) for i in range(n_up + 1)]
    rows.append(line)
m.add(grain(grid(rows)), "frame")
for s in (-1, 1):  # the blocks the casing stands on
    m.add(box(0.2, 0.3, 0.085, 0.012), "frame", at=(s * (HW + 0.119), Y0 + 0.148, FACE + 0.01))
    m.add(box(0.212, 0.03, 0.1, 0.01), "frame", at=(s * (HW + 0.119), Y0 + 0.306, FACE + 0.01))

# ---- the cornice: a frieze, a bead, a cove, a drip, a cyma; it returns round both ends
w, d0 = 2 * (HW + 0.2), FACE - BACK
corn = [(0.03, 2.86), (0.0, 2.9), (0.0, 3.0), (-0.022, 3.004), (-0.034, 3.02), (-0.022, 3.036), (-0.022, 3.052), (-0.04, 3.085), (-0.095, 3.108), (-0.125, 3.11), (-0.125, 3.156), (-0.138, 3.162), (-0.146, 3.185), (-0.172, 3.206), (-0.172, 3.228), (0.1, 3.25), (0.2, 3.252)]
corn = fillet(corn, [0, 0, 0.004, 0.004, 0.014, 0.004, 0.004, 0.03, 0.006, 0.006, 0.006, 0.004, 0.014, 0.014, 0.008, 0.02, 0], 3)
top = round_rect(w, d0, corn, 0.1)
m.add(bend(top, lambda x, y, z: (x, z, (FACE + BACK) / 2 - y)), "frame")

# ---- the landing: two half-round steps of cut stone, each with a rounded nose, laid in blocks


def step_plan(rx, rz, back):
    arc = [(-rx * math.cos(t), -0.08 - rz * math.sin(t)) for t in (math.pi * i / 56 for i in range(57))]
    return [(-rx, back), *arc, (rx, back)]


for rx, rz, back, y0, y1, step in ((1.13, 0.94, 0.36, 0.05, Y0, 0.065), (1.42, 1.26, 0.5, 0.0, 0.056, 0.09)):
    slab = extrude(step_plan(rx, rz, back), y1 - y0, 0.018, 4)
    m.add(dice(slab, step), "stone", at=(0, (y0 + y1) / 2, 0), rot=(-90, 0, 0), uv="box")

# ---- the lit room: a sheet of light, a little full, hotter low in its middle
glow = lambda u, v: (lerp(-HW, HW, u), lerp(Y0, TOP, v), BACK + 0.012 + 0.05 * math.sin(math.pi * u) ** 0.8 * math.sin(math.pi * clamp(0.08 + 0.84 * v)))
m.add(sheet(glow, 20, 34, tip=lambda u, v: clamp(1.1 * math.hypot((u - 0.5) / 0.8, (v - 0.32) / 0.72) ** 1.5)), "light", smooth=180)

# ---- the leaf, hung by its front edge: stiles and rails, and in each opening a moulding and a raised panel
W, H, F, B = 1.296, 2.586, -0.012, -0.084
leaf = dict(group="leaf")
cols = ((0.172, 0.592), (0.704, 1.124))
fields = [(x0, x1, y0, y1) for x0, x1 in cols for y0, y1 in ((0.235, 0.955), (1.29, 2.42))]
holes = [[(x0, y0), (x1, y0), (x1, y1), (x0, y1)] for x0, x1, y0, y1 in fields]
m.add(dice(extrude([[(0.004, 0), (W, 0), (W, H), (0.004, H)], *holes], F - B, 0.007, 2), 0.11), "leaf", at=(0, 0, (F + B) / 2), uv="box", **leaf)
bead = fillet([(-0.026, -0.004), (-0.026, 0.008), (-0.012, 0.02), (0.008, 0.016), (0.014, 0.004), (0.034, -0.012), (0.044, -0.026), (0.052, -0.027)], [0, 0.006, 0.01, 0.008, 0.004, 0.02, 0.004, 0], 3)
raised = fillet([(0.05, -0.027), (0.07, -0.027), (0.118, -0.009), (0.124, -0.002), (0.15, -0.002)], [0, 0.006, 0.006, 0.004, 0], 3)
for x0, x1, y0, y1 in fields:
    w, h = x1 - x0, y1 - y0
    flat = [(0.15 + (w / 2 - 0.153) * i / 3, -0.002) for i in range(1, 4)]
    for z, turned in ((F, 0), (B, 180)):
        at = dict(at=((x0 + x1) / 2, (y0 + y1) / 2, z), rot=(0, turned, 0), **leaf)
        m.add(round_rect(w, h, bead), "leaf", **at)
        field = round_rect(w, h, [*raised, *flat])
        bm = bmesh.new()
        bm.from_mesh(field.data)
        bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary and abs(e.verts[0].co.x) < 0.01], sides=0)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        if sum(f.normal.z * f.calc_area() for f in bm.faces) < 0:
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bm.to_mesh(field.data)
        bm.free()
        m.add(field, "panel", uv="box", **at)

# ---- brass: knobs, plates, a letter slot, hinges on the axis
rose = [(0, 0), *fillet([(0.07, 0), (0.07, 0.009), (0.052, 0.018), (0.032, 0.022), (0.025, 0.034), (0.025, 0.056)], [0, 0.004, 0.006, 0.006, 0.008, 0], 5)]
rose += [(0.072 * math.sin(t), 0.098 - 0.047 * math.cos(t)) for t in (lerp(0.42, math.pi, i / 22) for i in range(22))] + [(0, 0.145)]
KX, KY = 1.21, 1.13
scut = [(0.034 * math.cos(t), 0.034 * math.sin(t)) for t in (math.pi * i / 12 for i in range(13))]
scut = [*scut, (-0.024, -0.06), *[(-0.031 * math.cos(t), -0.1 - 0.031 * math.sin(t)) for t in (math.pi * i / 10 for i in range(11))], (0.024, -0.06)]
hole = [(0.0125 * math.cos(t), 0.0125 * math.sin(t)) for t in (math.pi * (-0.3 + 1.6 * i / 12) for i in range(13))]
hole = [*hole, (-0.0125, -0.05), (0.0125, -0.05)]
for z, turned in ((F, 0), (B, 180)):
    s = 1 if turned == 0 else -1
    m.add(lathe(rose, 40), "brass", at=(KX, KY, z), rot=(90 * s, 0, 0), smooth=80, **leaf)
    m.add(extrude([scut, hole], 0.012, 0.004, 2), "brass", at=(KX, KY - 0.15, z + 0.005 * s), rot=(0, turned, 0), **leaf)
    m.add(extrude(hole, 0.004, 0.0005, 1), "someone", at=(KX, KY - 0.15, z + 0.002 * s), rot=(0, turned, 0), **leaf)
    slot = fillet([(0.0, 0.0), (0.0, 0.012), (0.014, 0.022), (0.03, 0.018), (0.034, 0.006), (0.044, 0.006)], [0, 0.005, 0.008, 0.006, 0.001, 0], 3)
    m.add(round_rect(0.42, 0.15, slot, 0.06), "brass", at=(W / 2, KY, z), rot=(0, turned, 0), **leaf)
    m.add(box(0.335, 0.066, 0.03, 0.013), "brass", at=(W / 2, KY, z + 0.007 * s), **leaf)
barrel = fillet([(0, -0.135), (0.012, -0.13), (0.018, -0.118), (0.01, -0.106), (0.022, -0.1), (0.022, -0.036), (0.018, -0.034), (0.018, -0.03), (0.022, -0.028), (0.022, 0.028), (0.018, 0.03), (0.018, 0.034), (0.022, 0.036), (0.022, 0.1), (0.01, 0.106), (0.018, 0.118), (0.012, 0.13), (0, 0.135)], [0, 0.004, 0.006, 0.002, 0.002, 0.002, 0, 0, 0.002, 0.002, 0, 0, 0.002, 0.002, 0.002, 0.006, 0.004, 0], 2)
for y in (0.3, 1.24, 2.26):
    m.add(lathe(barrel, 20), "brass", at=(-0.004, y, 0.01), **leaf)
    m.add(box(0.075, 0.19, 0.01, 0.004), "brass", at=(0.042, y, F + 0.003), **leaf)
m.add(box(W - 0.05, 0.16, 0.036, 0.015), "brass", at=(W / 2, 0.105, F + 0.004), **leaf)  # a kicking plate

# ---- someone: a long coat, a suitcase, the weight on one leg, a hand on the jamb. Facing the light


def oval(rows, seg=44):
    """A body lofted through ovals: (y, x, z, half its width, half its depth, how deep its folds are)."""
    out = []
    for y, cx, cz, a, b, f in rows:
        ring_ = []
        for i in range(seg):
            t = i / seg * TAU
            k = 1 + f * (0.6 * math.sin(5 * t + 0.6) + 0.4 * math.sin(8 * t + 2.0))
            ring_.append((cx + a * k * math.sin(t), y, cz + b * k * math.cos(t)))
        out.append(ring_)
    ob = grid(out, closed_u=True)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def along(knots, n=6):
    """Rows between a few measured ones, smooth."""
    return [tuple(p) for p in curve(knots, n)]


def limb(pts, radii, n=6, flat=None):
    p = curve(pts, n)
    return tube(p, lambda t: float(np.interp(t, np.linspace(0, 1, len(radii)), radii)), 16, flat=flat)


def blob(at, r):
    return place(sphere(1.0, 24, 14), at=at, scale=r)


coat = oval(along([(0.50, 0.02, 0.03, 0.262, 0.185, 0.085), (0.62, 0.022, 0.022, 0.25, 0.172, 0.07), (0.82, 0.024, 0.012, 0.226, 0.152, 0.035), (0.99, 0.022, 0.012, 0.204, 0.142, 0.012), (1.14, 0.012, 0.01, 0.17, 0.118, 0.0), (1.28, 0.002, 0.006, 0.186, 0.122, 0.0), (1.42, -0.004, 0.008, 0.214, 0.126, 0.0), (1.515, -0.004, 0.012, 0.212, 0.108, 0.0), (1.565, -0.002, 0.008, 0.155, 0.09, 0.0), (1.60, 0.0, 0.0, 0.09, 0.075, 0.0)]))
# the head is turned a little aside, so that there is a face against the light
head = join(
    blob((0, 1.80, 0.004), (0.078, 0.1, 0.098)), blob((0, 1.762, -0.034), (0.058, 0.084, 0.062)), blob((0, 1.699, -0.066), (0.03, 0.025, 0.03)),
    limb([(0, 1.79, -0.09), (0, 1.768, -0.108), (0, 1.75, -0.119)], [0.012, 0.012, 0.013], 3), blob((0, 1.727, -0.093), (0.02, 0.019, 0.014)),
    blob((0, 1.828, 0.022), (0.094, 0.092, 0.107)), blob((0, 1.836, -0.018), (0.078, 0.066, 0.074)), blob((0, 1.75, 0.05), (0.083, 0.08, 0.068)), blob((0, 1.7, 0.058), (0.066, 0.045, 0.05)),
)
place(head, rot=(0, 80, 0))
vent = place(box(0.035, 0.5, 0.12, 0.001, 1), at=(-0.02, 0.56, 0.2), rot=(0, 0, 4))
coat = cut(coat, vent)
belt = tube([(0.012 + 0.172 * math.sin(t), 1.12, 0.01 + 0.122 * math.cos(t)) for t in (lerp(-1.2, 1.2, i / 16) for i in range(17))], 0.022, 10, flat=(0.45, 1.0))
body = [
    coat,
    belt,
    *[blob((0.012 + s * 0.085, 1.12, 0.137), (0.014, 0.014, 0.008)) for s in (-1, 1)],
    oval([(1.555, 0, 0.004, 0.105, 0.09, 0), (1.6, 0, 0.004, 0.088, 0.085, 0), (1.645, 0, 0.0, 0.08, 0.08, 0)], 28),  # the collar, turned up
    limb([(0, 1.58, 0.0), (0.002, 1.66, -0.005), (0.004, 1.72, -0.01)], [0.056, 0.05, 0.052]),
    head,
    # the arm that holds the case hangs a little away from the coat
    limb([(0.15, 1.51, 0.01), (0.225, 1.42, 0.015), (0.262, 1.3, 0.02), (0.284, 1.18, 0.018), (0.298, 1.05, -0.005), (0.305, 0.95, -0.02)], [0.055, 0.068, 0.062, 0.054, 0.05, 0.045]),
    blob((0.306, 0.905, -0.024), (0.03, 0.05, 0.042)),
    # the other goes to the jamb
    limb([(-0.15, 1.505, 0.0), (-0.215, 1.44, -0.01), (-0.28, 1.35, -0.02), (-0.36, 1.27, -0.035), (-0.44, 1.325, -0.03), (-0.525, 1.425, -0.02)], [0.055, 0.067, 0.062, 0.056, 0.05, 0.044]),
    limb([(-0.52, 1.42, -0.02), (-0.565, 1.475, -0.016), (-0.598, 1.515, -0.012)], [0.024, 0.036, 0.03], flat=(1.0, 0.7)),
    *[limb([(-0.592, 1.505, z0), (-0.618, 1.55, z0 * 1.25), (-0.632, 1.6 - abs(k - 1.2) * 0.012, z0 * 1.4)], [0.0125, 0.012, 0.0095], 4) for k, z0 in enumerate((-0.042, -0.015, 0.012, 0.036))],
    # legs: he stands on the right one, the left knee is loose
    limb([(0.085, 0.62, 0.0), (0.082, 0.44, 0.008), (0.078, 0.24, 0.02), (0.076, 0.07, 0.022)], [0.085, 0.076, 0.066, 0.06]),
    limb([(-0.07, 0.62, 0.0), (-0.1, 0.44, -0.03), (-0.128, 0.25, 0.0), (-0.14, 0.08, 0.02)], [0.085, 0.076, 0.064, 0.058]),
    limb([(0.076, 0.04, 0.045), (0.084, 0.036, -0.03), (0.098, 0.03, -0.13)], [0.046, 0.046, 0.034]),
    limb([(-0.14, 0.045, 0.04), (-0.158, 0.038, -0.03), (-0.185, 0.03, -0.12)], [0.044, 0.044, 0.034]),
]
who = join(*body)
modify(who, "REMESH", mode="VOXEL", voxel_size=0.0095)
modify(who, "SMOOTH", factor=0.5, iterations=3)
modify(who, "DECIMATE", ratio=0.13)
stand = dict(at=(0.045, Y0 - 0.002, -0.1), scale=(1, 1, 0.9))
m.add(bake_down(who), "someone", smooth=180, **stand)
turned = placed(at=(0.045 + 0.31, Y0 + 0.7, -0.12), rot=(0, 62, 1.5))
m.add(box(0.46, 0.3, 0.115, 0.022, 4), "someone", frame=turned)
m.add(tube(fillet([(-0.075, 0.14, 0), (-0.07, 0.198, 0), (0.07, 0.198, 0), (0.075, 0.14, 0)], 0.03, 5), 0.0125, 10), "someone", frame=turned)

m.finish(quick="--quick" in sys.argv)
