"""星象儀 — a brass armillary sphere on its turned stand, a lit globe in the middle.

What stands still: the horizon on four arms, the meridian with its scale, the axis, drawn as an arrow. Inside
them, each with room to spare, turn the cage of the heavens (colures, equator, the zodiac), an orbit with its
planets, and a second one within: no ring ever lies so steep that it would meet the axis.
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("armillary", seed=6)
m.skin("brass", detail="none")
m.skin("dark", detail="none")
m.skin("core", detail="none")
m.skin("star", detail="none")
m.skin("wood", detail="none", coat=1.0)
every, cage, orbit, inner = (dict(group=g) for g in ("all", "a", "b", "c"))
CY = 1.95  # the middle of the world


def hoop(r0, r1, h, ch=0.009, seg=96, y=0.0):
    """A flat band bent into a ring round y: from r0 to r1, h high, its four edges chamfered."""
    a, b = y - h / 2, y + h / 2
    p = [(r0, a + ch), (r0 + ch, a), (r1 - ch, a), (r1, a + ch), (r1, b - ch), (r1 - ch, b), (r0 + ch, b), (r0, b - ch), (r0, a + ch)]
    ob = lathe(p, seg)
    ob["hard"] = 1  # (its faces stay flat, the chamfers carry the turn)
    return ob


def tick(w, ln, up):
    """A raised stroke lying in x–y (no underside)."""
    x, y, c = w / 2, ln / 2, min(w, up * 2) * 0.28
    v = [(sx * x, sy * y, -0.004) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))] + [(sx * (x - c), sy * (y - c), up) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    return mesh("tick", v, [(4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)])


def put_at(ob, f):
    p = points(ob)
    return put(ob, (f[:3, :3] @ p.T).T + f[:3, 3])


# ---- the horizon: a lacquered ring between two brass edges, a stroke every five degrees
m.add(hoop(1.385, 1.555, 0.05, 0.004), "wood", at=(0, CY, 0), smooth=60)
m.add(hoop(1.36, 1.392, 0.072, 0.009), "brass", at=(0, CY, 0), smooth=60)
m.add(hoop(1.548, 1.585, 0.072, 0.009), "brass", at=(0, CY, 0), smooth=60)
strokes = []
for i, q in enumerate(ring(72)):
    big = i % 6 == 0
    strokes.append(put_at(tick(0.017, 0.12 if big else 0.055, 0.01), q @ move((0, 0.025, 1.47 if big else 1.512)) @ turn((1, 0, 0), -90)))
m.add(join(*strokes), "brass", at=(0, CY, 0), dense=0, smooth=20)

# ---- the meridian: it stands, runs through two notches of the horizon and rests in the stand
MER = [1.215, 1.325]
m.add(hoop(*MER, 0.062, 0.011), "brass", rot=(90, 0, 0), **every, smooth=60)
strokes = []
for face in (1, -1):
    for i, q in enumerate(ring(72, axis="z")):
        big = i % 6 == 0
        strokes.append(put_at(tick(0.018 if big else 0.0145, 0.078 if big else 0.04, 0.009), (turn((0, 1, 0), 180) if face < 0 else np.eye(4)) @ q @ move((0, 1.27 if big else 1.289, 0.031))))
m.add(join(*strokes), "wood", dense=0, smooth=20, **every)  # (lacquer: on 看板 metal turns to paper, and the scale would be gone)
for s in (1, -1):
    m.add(box(0.075, 0.1, 0.11, 0.014), "brass", at=(s * 1.345, CY, 0))
    m.add(sphere(0.026, 16, 6, y0=0), "dark", at=(s * 1.345, CY + 0.048, 0))

# ---- the axis: an arrow through everything
m.add(tube([(0, -1.5, 0), (0, 1.52, 0)], 0.019, 14), "brass", **every)
tip = [(0.0, 1.47), (0.03, 1.47), (0.034, 1.5), (0.085, 1.485), (0.092, 1.497), (0.012, 1.74), (0, 1.745)]
m.add(lathe(fillet(tip, [0, 0.004, 0.006, 0.006, 0.006, 0.006, 0], 3), 36), "brass", **every)
vane = fillet([(0.01, -1.36), (0.085, -1.43), (0.085, -1.6), (0.01, -1.53)], 0.012, 3, closed=True)
for q in ring(4, start=45):
    m.add(extrude(vane, 0.018, 0.005, 2), "brass", frame=q, **every)
for s in (1, -1):
    boss = fillet([(0, 0), (0.062, 0), (0.062, 0.05), (0.04, 0.07), (0, 0.07)], [0, 0.006, 0.01, 0.01, 0], 3)
    m.add(lathe(boss, 32), "dark", at=(0, s * 1.318, 0), rot=(0, 0, 0 if s > 0 else 180), **every)
    m.add(lathe(fillet([(0, 0), (0.05, 0), (0.05, 0.026), (0, 0.026)], [0, 0.005, 0.005, 0], 3), 28), "dark", at=(0, s * 1.217, 0), rot=(0, 0, 180 if s > 0 else 0), **every)

# ---- the cage: two colures, the polar circles, the equator, the zodiac over it, its twelve signs alight
W = 0.092
m.add(hoop(1.085, 1.115, W), "brass", rot=(90, 0, 0), **cage, smooth=60)
m.add(hoop(1.098, 1.128, W), "brass", rot=(0, 0, 90), **cage, smooth=60)
m.add(hoop(1.122, 1.15, 0.1), "brass", **cage, smooth=60)
for s in (1, -1):
    m.add(hoop(0.42, 0.452, 0.092, seg=80), "brass", at=(0, s * 1.035, 0), **cage, smooth=60)
    m.add(lathe(fillet([(0, 0), (0.095, 0), (0.095, 0.018), (0.07, 0.034), (0, 0.036)], [0, 0.005, 0.008, 0.01, 0], 3), 36), "dark", at=(0, s * 1.112, 0), rot=(0, 0, 0 if s > 0 else 180), **cage)
tilt = turn((1, 0, 0), 23.5)
m.add(hoop(1.146, 1.17, 0.225, 0.004), "wood", frame=tilt, **cage, smooth=60)
for s in (1, -1):
    m.add(hoop(1.138, 1.182, 0.03, 0.007, y=s * 0.115), "brass", frame=tilt, **cage, smooth=60)
SIGNS = os.path.join(bpy.utils.resource_path("LOCAL"), "datafiles", "fonts", "NotoSansSymbols-VariableFont_wght.woff2")
for i in range(12):
    f = tilt @ turn((0, 1, 0), i * 30)
    m.add(box(0.024, 0.205, 0.016, 0.005, 2), "brass", frame=f @ move((0, 0, 1.172)), **cage)
    g = text(chr(0x2648 + i), 0.19, 0.016, 0.0, SIGNS, seg=1)
    bake_down(modify(g, "DECIMATE", decimate_type="DISSOLVE", angle_limit=9 * RAD))
    p = points(g)
    p[:, :2] -= (p[:, :2].min(0) + p[:, :2].max(0)) / 2
    p[:, :2] *= 0.145 / max(np.ptp(p[:, 1]), np.ptp(p[:, 0]) * 0.9)
    put(g, p)
    m.add(g, "star", frame=f @ turn((0, 1, 0), 15) @ move((0, 0, 1.172)), dense=0, **cage)

# ---- an orbit with its planets; within it another, with a moon
m.add(hoop(0.94, 1.03, 0.036, 0.009, 96), "brass", **orbit, smooth=60)
for a, r, mat in ((20, 0.088, "star"), (150, 0.07, "brass"), (255, 0.058, "brass")):
    f = turn((0, 1, 0), a) @ move((0, 0, 0.985))
    m.add(sphere(r, 32, 18), mat, frame=f, **orbit)
    m.add(hoop(r - 0.004, r + 0.014, 0.022, 0.005, 40), "brass" if mat == "star" else "dark", frame=f, **orbit, smooth=60)
m.add(hoop(0.8, 0.83, W, 0.009, 96), "dark", **inner, smooth=60)
for a, r, mat in ((70, 0.062, "star"), (230, 0.056, "brass")):
    f = turn((0, 1, 0), a) @ move((0, 0, 0.815))
    m.add(sphere(r, 28, 16), mat, frame=f, **inner)
    m.add(hoop(r - 0.004, r + 0.012, 0.02, 0.005, 36), "brass" if mat == "star" else "dark", frame=f, **inner, smooth=60)

# ---- the globe: a sea of light, the land in brass. The land is one shell that dips under the sea at its coasts
LAND = [
    # Africa; Europe with Asia; India and Arabia belong to them; North America; South America; the islands
    [(-17, 15), (-16, 21), (-10, 29), (-6, 35.5), (3, 37), (10, 37), (11, 33.5), (20, 31), (25, 32), (32, 31.2), (36, 24), (39, 16), (43, 11.7), (51, 12), (48, 5), (41, -2), (39, -8), (40.5, -15), (35, -21), (35, -25), (32, -29), (27, -34), (19, -34.5), (14.5, -23), (12, -16), (13.5, -9), (9, -1), (9, 4.5), (4, 6.3), (-4, 5), (-8, 4.4), (-13, 8.5)],
    [(-9, 37), (-9, 43.5), (-1.5, 44), (-4, 48.4), (3, 51), (8, 54), (8.5, 57), (11, 56), (14, 54), (20, 55), (23, 59), (30, 60), (22, 61), (25, 65.5), (21, 65), (17, 60.5), (15, 56), (11, 59.5), (5, 59), (6, 62.5), (14, 68), (25, 71), (40, 67.5), (44, 66), (45, 68.5), (60, 69), (70, 73), (80, 73), (100, 77.5), (113, 74), (140, 73), (160, 70), (179, 69), (179, 65), (170, 60), (163, 60), (162, 56), (157, 51.5), (155, 57), (163, 62), (150, 59.5), (138, 54), (141, 52), (138, 46), (131, 43), (127, 40), (129.5, 36), (126, 34.5), (125, 39), (121.5, 39), (118, 38), (122, 36.5), (121.5, 30), (118, 24), (110, 20.5), (106, 19), (109, 12), (105, 9), (100, 13), (103, 2), (98, 9), (97, 16.5), (91, 22), (87, 20.5), (80, 14), (77.5, 8), (73, 17), (71, 21), (66.5, 25), (57, 26), (51, 29), (48, 30), (51, 25), (56, 26), (59.5, 22), (52, 16), (43.5, 12.6), (39, 21), (35, 28), (35, 36), (27, 37), (27, 40.5), (23, 40), (23, 36.5), (19, 41), (13, 45.5), (18, 40), (16, 38), (9, 44.3), (3, 43), (0, 39), (-5, 36)],
    [(-168, 66), (-156, 71), (-128, 70), (-110, 68), (-95, 69), (-83, 69), (-94, 61), (-93, 58), (-82, 55), (-79, 52), (-78, 62), (-66, 59), (-56, 52), (-65, 49), (-65, 44.5), (-70, 43), (-75, 38), (-81, 31), (-80, 25.5), (-83, 29.5), (-94, 29.5), (-97.5, 25), (-96, 19), (-91, 18.5), (-90, 21.3), (-87, 21), (-88.5, 16), (-83.5, 15), (-83, 10), (-78, 9), (-80, 7.5), (-86, 11), (-95, 16), (-105, 20), (-112, 29), (-110, 23), (-117, 33), (-124, 41), (-124, 48), (-134, 58), (-150, 60), (-162, 55), (-157, 59), (-165, 62)],
    [(-77, 8), (-72, 12), (-62, 10.5), (-51, 4), (-50, 0), (-35, -5.5), (-39, -16), (-41, -22), (-48, -26), (-54, -34), (-58, -38), (-65, -41), (-68, -50), (-69, -55), (-75, -50), (-73, -38), (-70, -19), (-76, -14), (-81, -5), (-80, 1)],
    [(114, -22), (122, -18), (130, -12), (136, -12), (140, -17.5), (142.5, -11), (146, -19), (153, -26), (150, -37.5), (141, -38), (131, -31.5), (116, -35)],
    [(-54, 60), (-54, 68), (-68, 76), (-60, 82), (-30, 83.5), (-18, 78), (-22, 70), (-42, 60)],
    [(-5, 50), (1.5, 51.3), (0, 54), (-3, 58.6), (-6, 57), (-3, 53.5)], [(130, 31), (136, 34), (141, 36), (142, 43.5), (139, 38), (132, 35)],
    [(95.5, 5.5), (104, -2), (106, -6), (101, -2)], [(109, 1), (117, 7), (118, 1), (114, -4)], [(131, -1), (141, -3), (150, -10), (141, -9), (136, -4.5)], [(44, -16), (50, -15.5), (47, -25), (44, -22)],
    [(167, -46), (174, -41), (173, -34.5), (178, -38), (172, -44)], [(106, -6), (114.5, -8), (106, -8)], [(-85, 22), (-75, 20.5), (-80, 23.4)], [(-24, 65), (-14, 65), (-19, 66.7), (-20, 63.4)],
]
G, SEA = 0.548, 0.53


def ashore(lon, lat):
    """How far inland (degrees; below 0: out at sea)."""
    best, k = np.full(lon.shape, -99.0), np.cos(np.radians(lat))
    for poly in LAND:
        q = np.array(poly, float)
        a, b = q, np.roll(q, -1, 0)
        far, inside = np.full(lon.shape, 99.0), np.zeros(lon.shape, bool)
        for (x0, y0), (x1, y1) in zip(a, b):
            ex, ey, px, py = (x1 - x0) * k, y1 - y0, (lon - x0) * k, lat - y0
            t = np.clip((px * ex + py * ey) / np.maximum(ex * ex + ey * ey, 1e-9), 0, 1)
            far = np.minimum(far, np.hypot(px - ex * t, py - ey * t))
            if y0 != y1:
                inside ^= ((y0 > lat) != (y1 > lat)) & (lon < (x1 - x0) * (lat - y0) / (y1 - y0) + x0)
        best = np.maximum(best, np.where(inside, far, -far))
    return np.maximum(best, -72 - lat)  # (and the ice at the bottom)


NU, NV = 150, 80
lon, lat = np.meshgrid(-180 + 360 * np.arange(NU) / NU, np.linspace(-88, 86, NV))
inland = ashore(lon, lat)
up = np.array([[noise.fractal(Vector((math.sin(math.radians(x)) * math.cos(math.radians(y)), math.sin(math.radians(y)), math.cos(math.radians(x)) * math.cos(math.radians(y)))) * 5, 1.0, 2.0, 4) for x, y in zip(*r)] for r in zip(lon, lat)])
r = lerp(SEA - 0.02, G, np.clip((inland + 2.4) / 4.8, 0, 1) ** 0.8) + 0.012 * np.clip(up, 0, 1) * np.clip(inland / 8, 0, 1)
a, b = np.radians(lon), np.radians(lat)
P = np.stack([r * np.sin(a) * np.cos(b), r * np.sin(b), r * np.cos(a) * np.cos(b)], -1)
faces = []
for j in range(NV - 1):
    for i in range(NU):
        q = [(j, i), (j, (i + 1) % NU), (j + 1, (i + 1) % NU), (j + 1, i)]
        if max(inland[c] for c in q) > -1.9:
            faces.append([c[0] * NU + c[1] for c in q])
whirl = dict(moves=dict(kind="spin", axis=[0, 1, 0], amount=1.2), **every)
m.add(sphere(SEA, 72, 40), "core", smooth=180, **whirl)
m.add(mesh("land", P.reshape(-1, 3), faces), "wood", smooth=60, dense=0, **whirl)
for s in (1, -1):
    m.add(lathe(fillet([(0, 0), (0.075, 0), (0.06, 0.03), (0.034, 0.05), (0, 0.05)], [0, 0.006, 0.012, 0.01, 0], 3), 32), "brass", at=(0, s * (SEA - 0.004), 0), rot=(0, 0, 0 if s > 0 else 180), **every)

# ---- the stand: three feet, a stepped lacquered base, a baluster, four arms under the horizon
base = [(0, 0.05), (0.66, 0.05), (0.7, 0.075), (0.7, 0.125), (0.63, 0.15), (0.62, 0.17), (0.52, 0.2), (0.45, 0.215), (0.44, 0.235), (0.28, 0.26), (0.16, 0.3), (0.15, 0.32), (0, 0.32)]
m.add(lathe(fillet(base, [0, 0.01, 0.02, 0.02, 0.012, 0.012, 0.03, 0.01, 0.012, 0.05, 0.03, 0.006, 0], 3), 84), "wood")
m.add(torus(0.634, 0.0165, 96, 10), "brass", at=(0, 0.158, 0))
m.add(torus(0.45, 0.0135, 80, 8), "brass", at=(0, 0.224, 0))
for q in ring(3, 0.52, start=60):
    m.add(sphere(0.085, 26, 14), "brass", frame=move((0, 0.045, 0)) @ q @ size((1, 0.62, 1)))
stem = [(0, 0.31), (0.165, 0.31), (0.165, 0.335), (0.1, 0.35), (0.085, 0.365), (0.15, 0.42), (0.14, 0.455), (0.075, 0.48), (0.075, 0.495), (0.155, 0.5), (0.165, 0.52), (0.155, 0.575), (0.0, 0.575)]
m.add(lathe(fillet(stem, [0, 0.008, 0.008, 0.012, 0.01, 0.045, 0.045, 0.012, 0.006, 0.008, 0.012, 0.012, 0], 3), 44), "brass")
for s in (1, -1):  # the fork the meridian rests in
    m.add(box(0.17, 0.17, 0.034, 0.012), "brass", at=(0, 0.635, s * 0.052))
    m.add(sphere(0.026, 16, 6, y0=0), "dark", at=(0, 0.65, s * 0.067), rot=(90 * s, 0, 0))
ARM = 1.43
for q in ring(4, start=45):
    way = [(0, CY - ARM * math.cos(t), ARM * math.sin(t)) for t in [lerp(0.085, 1.555, i / 24) for i in range(25)]]
    m.add(tube(way, lambda t: 0.043 - 0.012 * t, 12, flat=(1.0, 0.62)), "brass", frame=q)
    m.add(sphere(0.052, 24, 14), "brass", frame=q @ move((0, CY - 0.075, ARM + 0.0)))
    m.add(lathe(fillet([(0, 0), (0.05, 0), (0.062, 0.03), (0, 0.03)], [0, 0.006, 0.004, 0], 3), 24), "brass", frame=q @ move((0, CY - 0.055, ARM + 0.0)))

if "--count" in sys.argv:
    for it in sorted(m.items, key=lambda q: -len(q["ob"].data.vertices))[:24]:
        print(it["mat"], it["ob"].name, len(it["ob"].data.vertices), len(m._read(it["ob"], it["smooth"], it["uv"], it["tip"])["p"]))
m.finish(quick="--quick" in sys.argv)
