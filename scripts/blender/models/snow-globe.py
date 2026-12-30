"""雪花球 — a log cabin, lit, among pines under a ball of glass, on a turned and lacquered foot.

The house is built a little crooked: straight first, then bent as one (`crook`). Its windows are the only lamp in
there (`shines`), so the snow before the door is warm and the rest is the hall's cool light.
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("snow-globe", seed=9)
m.skin("wood", detail="none", coat=1.0)
m.skin("brass", detail="none")
m.skin("glass", detail="none")
m.skin("snow", detail="plaster", scale=0.6, bump=0.05, soft=0.1, sheen=0.25)
m.skin("roof", detail="none", soft=0.03)
m.skin("wall", detail="wood", scale=(0.3, 0.9), bump=0.05, tint=0.5, coat=0.2)
m.skin("pine", detail="none", sheen=0.3)
m.skin("lamp", core=0.15, tone=0.9)
m.skin("flake", core=0.5)
m.shines("lamp", 0, power=11.0, ball=0.3)  # (the ball: what the open snow before the door gets of it)

C, R = 1.56, 1.2  # the ball
IN = 1.135  # what may be reached inside it
rnd = random.Random(4)


def soft(ob, voxel=0.03, smooth=6, lumps=0.0, seed=1):
    """Snow: whatever was piled up becomes one skin without corners."""
    modify(ob, "REMESH", mode="VOXEL", voxel_size=voxel, use_smooth_shade=True)
    modify(ob, "SMOOTH", factor=0.5, iterations=smooth)
    bake_down(ob)
    ob["hard"] = 0
    return rough(ob, lumps, 4.0, 2, seed=seed) if lumps else ob


# ---- the foot: turned, lacquered; brass where the glass sits; a plate
foot = [(0, 0), (0.98, 0), (1.04, 0.03), (1.04, 0.085), (0.99, 0.12), (0.97, 0.135), (0.955, 0.2), (0.9, 0.36), (0.865, 0.46), (0.865, 0.49), (0.905, 0.52), (0.905, 0.585), (0.87, 0.615), (0.6, 0.615), (0, 0.6)]
m.add(lathe(fillet(foot, [0, 0.015, 0.025, 0.025, 0.01, 0.02, 0.05, 0.1, 0.02, 0.012, 0.018, 0.018, 0.015, 0, 0], 3), 96), "wood")
m.add(torus(0.985, 0.017, 96, 8), "brass", at=(0, 0.132, 0))
seat = [(0.74, 0.6), (0.885, 0.6), (0.9, 0.615), (0.9, 0.64), (0.875, 0.655), (0.868, 0.668), (0.868, 0.7), (0.85, 0.725), (0.82, 0.73), (0.79, 0.7)]
m.add(lathe(fillet(seat, [0, 0.008, 0.01, 0.01, 0.006, 0.006, 0.014, 0.012, 0.01, 0], 3), 96), "brass")


def on_foot(ob, y, lift):
    """Bend what was drawn flat (x across, y up, z out) round the foot's flank."""
    def to(x, q, z):
        r = lerp(0.955, 0.9, (y + q - 0.2) / 0.16) + lift + z
        return (r * math.sin(x / 0.93), y + q, r * math.cos(x / 0.93))
    return bend(ob, to)


oval = lambda a, b, n=64: [(a * math.copysign(abs(math.sin(t)) ** 0.75, math.sin(t)), b * math.copysign(abs(math.cos(t)) ** 0.75, math.cos(t))) for t in (i / n * TAU for i in range(n))]
m.add(on_foot(dice(extrude(oval(0.31, 0.098), 0.03, 0.01, 3), 0.045, "x"), 0.29, 0.008), "brass")
star = [tube([(0, 0, 0), (0.026 * math.sin(k), 0.026 * math.cos(k), 0), (0.06 * math.sin(k), 0.06 * math.cos(k), 0)], 0.0085, 8) for k in (i * TAU / 6 for i in range(6))]
m.add(on_foot(join(*star), 0.29, 0.024), "wood")
for s in (-1, 1):
    m.add(on_foot(join(*[place(sphere(0.012, 12, 8), (s * x, 0, 0), (0, 0, 0), (1, 1, 0.6)) for x in (0.125, 0.17, 0.215)]), 0.29, 0.024), "wood")

# ---- the ball
g0 = math.asin((0.705 - C) / R)
m.add(lathe([(max(0.0, R * math.cos(a)) if i < 32 else 0.0, C + R * math.sin(a)) for i, a in ((i, lerp(g0, math.pi / 2, i / 32)) for i in range(33))], 80), "glass", smooth=180)

# ---- the ground: a hill with a trodden path from the door, up against the glass all round
TURN = -7  # the house's heading
hx, hz = -0.13, -0.1
door = turn((0, 1, 0), TURN) @ np.array([-0.2, 0, 0.5, 1.0]) + np.array([hx, 0, hz, 0])
PATH = curve([(door[0], 0, door[2] - 0.1), (door[0] + 0.02, 0, door[2] + 0.12), (0.02, 0, 0.62), (0.2, 0, 0.8), (0.3, 0, 0.98)], 10)
to_path = lambda x, z: min(math.hypot(x - p[0], z - p[2]) for p in PATH)


def ground(x, z):
    r = math.hypot(x, z)
    y = 1.035 - 0.13 * smoothstep(0.35, 0.95, r) + 0.02 * math.sin(3.1 * x + 1) * math.cos(2.7 * z) + 0.045 * math.exp(-(((x - 0.69) / 0.24) ** 2) - ((z + 0.16) / 0.3) ** 2) + 0.05 * math.exp(-(((x + 0.66) / 0.25) ** 2) - ((z - 0.1) / 0.3) ** 2)
    d = to_path(x, z)
    return y + smoothstep(0.92, 0.7, r) * (-0.055 * math.exp(-((d / 0.09) ** 4)) + 0.02 * math.exp(-(((d - 0.125) / 0.035) ** 2)))


rows = []
N = 104
for j in range(40):
    row = []
    for i in range(N):
        a = i / N * TAU
        e = 0.93
        s = (j + 0.02) / 33
        if s <= 1:
            # (closer rings toward the glass; the last one turns down along it)
            x, z = e * s**0.9 * math.sin(a), e * s**0.9 * math.cos(a)
            y = ground(x, z) - 0.05 * smoothstep(0.93, 1.0, s) ** 2
            top = y
        else:
            q = (j - 33) / 6
            y = lerp(row_top[i], 0.72, q)
            r = math.sqrt(max(0.1, (R - 0.035) ** 2 - (y - C) ** 2))
            r = lerp(min(e + 0.012, r), r, min(1, q * 3))
            x, z = r * math.sin(a), r * math.cos(a)
        row.append((x, y, z))
    if (j + 0.02) / 33 <= 1:
        row_top = [p[1] for p in row]
    rows.append(row)
m.add(grid(rows[::-1], closed_u=True), "snow", smooth=180)

# ---- the house, drawn straight (front +z, floor y = 0) and bent as one
S = 1.05
W, D, HW, UP = 0.66, 0.68, 0.42, 0.56  # width, depth, the walls' height, the gable's above them
house = move((hx, ground(hx, hz) - 0.03, hz)) @ turn((0, 1, 0), TURN) @ size(S)


def crook(x, y, z):
    k = smoothstep(0.35, 1.1, y)
    return (x * (1 + 0.13 * y) + 0.075 * y * y, y - 0.035 * k * math.cos(z / D * 2.4) + 0.05 * x * smoothstep(0, 0.6, y), z * (1 + 0.06 * y) + 0.02 * y)


def H(ob, mat, at=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), **kw):
    m.add(bend(place(bake_down(ob), at, rot, scale), crook), mat, frame=house, **kw)


LOG = 0.047
log = lambda n=7: (lambda ln, r: tube([(0, 0, -ln / 2 + ln * i / n) for i in range(n + 1)], r, 10))
H(box(W - 0.06, HW + 0.04, D - 0.06, 0.01), "wall", (0, HW / 2, 0))
H(extrude([(-W / 2 + 0.02, 0), (W / 2 - 0.02, 0), (0, UP - 0.02)], D - 0.06, 0.01), "wall", (0, HW, 0))
rows_ = int(round(HW / (2 * LOG * 0.95)))
for i in range(rows_):
    y = LOG + i * 2 * LOG * 0.96
    for s in (-1, 1):
        H(log()(W + 0.17 + rnd.uniform(-0.02, 0.03), LOG * rnd.uniform(0.96, 1.05)), "wall", (0, y, s * (D / 2 - 0.02)), (0, 90, 0), smooth=60)
        H(log()(D + 0.17 + rnd.uniform(-0.02, 0.03), LOG * rnd.uniform(0.96, 1.05)), "wall", (s * (W / 2 - 0.02), y + LOG, 0), (0, 0, 0), smooth=60)
y = LOG + rows_ * 2 * LOG * 0.96
while y < HW + UP - 0.09:
    ln = (W + 0.02) * (1 - (y - HW + 0.03) / UP)
    for s in (-1, 1):
        H(log(5)(ln, LOG), "wall", (0, y, s * (D / 2 - 0.02)), (0, 90, 0), smooth=60)
    y += 2 * LOG * 0.96

# windows: a lit pane, a painted frame, a dark cross, a sill with snow on it; the door, its lamp-lit light and its step
def window(at, rot, w, h, sill=True):
    f = placed(at, rot)
    def put_(ob, mat, q=(0, 0, 0), **kw):
        p = points(bake_down(ob)) + np.array(q)
        put(ob, (f[:3, :3] @ p.T).T + f[:3, 3])
        m.add(bend(ob, crook), mat, frame=house, **kw)
    put_(dice(box(w, h, 0.02, 0.004, 2), 0.05), "lamp", (0, 0, 0.0))
    b = 0.031
    for s in (-1, 1):
        put_(box(b, h + 2 * b, 0.05, 0.009, 1), "roof", (s * (w / 2 + b / 2), 0, 0.012))
        put_(box(w + 0.02, b, 0.05, 0.009, 1), "roof", (0, s * (h / 2 + b / 2), 0.012))
    put_(box(0.024, h, 0.026, 0.006, 1), "wood", (0, 0, 0.018))
    put_(box(w, 0.024, 0.026, 0.006, 1), "wood", (0, 0.01, 0.018))
    if sill:
        put_(box(w + 0.1, 0.05, 0.078, 0.024, 3), "snow", (0, -h / 2 - 0.042, 0.04), smooth=180)


F = D / 2 + 0.03
window((0.165, 0.235, F), (0, 0, 0), 0.17, 0.19)
window((0.0, 0.64, F), (0, 0, 0), 0.125, 0.14)
window((0.0, 0.3, -F), (0, 180, 0), 0.22, 0.19)
for s in (-1, 1):
    for z in (-0.155, 0.155):
        window((s * (W / 2 + 0.03), 0.245, z), (0, 90 * s, 0), 0.16, 0.18)
DX = -0.155
arch = lambda w, h: [(-w / 2, 0), (w / 2, 0)] + [(w / 2 * math.cos(t), h - w / 2 + w / 2 * math.sin(t)) for t in (math.pi * i / 14 for i in range(15))]
H(extrude([arch(0.27, 0.385), [(x, y + 0.001) for x, y in arch(0.2, 0.345)]], 0.07, 0.01, 2), "roof", (DX, -0.01, F + 0.004))
H(dice(extrude(arch(0.212, 0.35), 0.03, 0.006, 2), 0.07, "y"), "wood", (DX, 0, F))
for x in (-0.034, 0.034):
    H(box(0.006, 0.2, 0.012, 0.002, 1), "wall", (DX + x, 0.11, F + 0.012))
H(extrude([(0.062 * math.cos(t), 0.05 * math.sin(t)) for t in (math.pi * i / 14 for i in range(15))], 0.03, 0.006, 2), "lamp", (DX, 0.262, F + 0.01))
H(sphere(0.016, 14, 9), "brass", (DX + 0.072, 0.15, F + 0.032))
H(torus(0.043, 0.018, 24, 8), "pine", (DX, 0.175, F + 0.026), (90, 0, 0))
H(sphere(0.014, 12, 8), "brass", (DX, 0.134, F + 0.045))
H(box(0.32, 0.05, 0.13, 0.014), "wall", (DX, -0.012, F + 0.065))

# ---- the roof: boards that show at the edge, and the winter on top of them
slope = math.atan2(UP, W / 2)
for s in (-1, 1):
    ln = math.hypot(UP, W / 2) + 0.13
    H(dice(box(ln, 0.045, D + 0.24, 0.012), 0.12, "xz"), "wood", (s * (W / 2 + 0.065 * math.cos(slope)) / 2 + 0.0, HW + UP / 2 - 0.065 * math.sin(slope) / 2 + 0.047, 0), (0, 0, -s * math.degrees(slope)))
ex, ey = W / 2 + 0.105, HW - 0.095
crest = [(-ex, ey), (0, HW + UP + 0.075), (ex, ey), (ex + 0.075, ey + 0.045), (ex + 0.02, ey + 0.18), (0.05, HW + UP + 0.21), (-0.05, HW + UP + 0.21), (-ex - 0.02, ey + 0.18), (-ex - 0.075, ey + 0.045)]
cover = soft(extrude([p[:2] for p in fillet([(*p, 0) for p in crest], [0.01, 0.01, 0.01, 0.03, 0.08, 0.05, 0.05, 0.08, 0.03], 4, closed=True)], D + 0.3, 0.045, 4), 0.041, 4, 0.02, 3)
H(cover, "snow", smooth=180)
for s in (-1, 1):  # icicles
    for k in range(6):
        z, ln = lerp(-0.36, 0.38, k / 5) + rnd.uniform(-0.03, 0.03), rnd.uniform(0.045, 0.11)
        H(lathe(fillet([(0, -ln), (0.008, -ln * 0.7), (0.0185, 0), (0.0, 0.02)], [0, 0.01, 0.01, 0], 3), 10), "roof", (s * (ex + 0.03), ey + 0.02, z), smooth=80)

# the chimney: stone, a cap, a hat of snow
CH = (0.19, 0.0, -0.17)
H(dice(box(0.13, 0.44, 0.13, 0.018, 2), 0.045, "y"), "wall", (CH[0], 0.9, CH[2]), (0, 0, 3))
H(box(0.17, 0.045, 0.17, 0.014, 2), "roof", (CH[0] - 0.01, 1.115, CH[2]), (0, 0, 3))
H(soft(box(0.165, 0.08, 0.165, 0.03), 0.026, 4, 0.01, 5), "snow", (CH[0] - 0.012, 1.162, CH[2]), smooth=180)


# ---- pines: skirts of eight boughs, snow lying on each
def pine(x, z, h, r, seed, layers=4):
    rn = random.Random(seed)
    base = ground(x, z)
    f = move((x, base - 0.02, z)) @ turn((0, 0, 1), rn.uniform(-4, 4)) @ turn((0, 1, 0), rn.uniform(0, 360))
    m.add(tube([(0, 0, 0), (0, h * 0.2, 0), (0, h * 0.4, 0)], lambda t: r * 0.16, 10), "wall", frame=f)
    for k in range(layers):
        t = k / (layers - 1)
        rr, top = r * lerp(1.0, 0.42, t**0.9), h * lerp(0.46, 1.0, t)
        hh = h * lerp(0.4, 0.31, t)
        n, ph, sg = 8, rn.uniform(0, TAU), 32

        def at(a, q, lift=0.0):
            bough = 0.5 + 0.5 * math.cos(n * (a - ph) + 0.6 * math.sin(3 * a + seed))
            rad = rr * (0.02 + 0.98 * q) * (1 - 0.24 * (1 - bough) * q**2)
            y = top - hh * (q**0.8) - 0.1 * hh * bough * q**3 + lift
            return (rad * math.sin(a), y, rad * math.cos(a))

        A = [i / sg * TAU for i in range(sg)]
        skirt = [[at(a, q) for a in A] for q in (0.0, 0.2, 0.42, 0.64, 0.84, 0.95, 1.0)]
        under = [[(p[0] * w, p[1] + u, p[2] * w) for p in skirt[-1]] for w, u in ((0.97, -0.018), (0.8, -0.002), (0.45, 0.03))]
        tips = [*([0.0, 0.1, 0.25, 0.45, 0.8, 1.0, 1.0]), 0.5, 0.0, 0.0]
        m.add(grid([*skirt, *under][::-1], closed_u=True, tip=np.repeat(tips[::-1], sg)), "pine", frame=f, smooth=70)
        thick = 0.03 + 0.05 * rr
        edge = lambda a: 0.8 + 0.09 * math.cos(n * (a - ph)) + 0.05 * math.sin(2 * a + k * 2 + seed)
        snow = [[at(a, q * edge(a), thick * math.sqrt(max(0, 1 - max(0, (q - 0.72) / 0.28) ** 2)) * (0.75 + 0.25 * q)) for a in A] for q in (0.0, 0.15, 0.35, 0.56, 0.74, 0.87, 0.95, 0.99, 1.0)]
        low = [[at(a, 0.97 * edge(a), -0.012) for a in A], [at(a, 0.7 * edge(a), -0.012) for a in A]]
        m.add(grid([*snow, *low][::-1], closed_u=True), "snow", frame=f, smooth=180)
    m.add(sphere(0.026 + 0.02 * r, 12, 8), "snow", frame=f @ move((0, h + 0.012, 0)))


pine(0.69, -0.16, 1.0, 0.3, 3)
pine(-0.52, -0.66, 0.98, 0.27, 5)
pine(0.72, 0.3, 0.52, 0.2, 8, 3)
pine(-0.79, 0.27, 0.54, 0.17, 6, 3)

# ---- a fence along the front, a gap for the path, a cap of snow on each post
R_F = 0.79
for k in range(15):
    a = lerp(-58, 62, k / 14) * RAD
    x, z = R_F * math.sin(a), R_F * math.cos(a)
    if to_path(x, z) < 0.13:
        continue
    y = ground(x, z)
    f = move((x, y, z)) @ turn((0, 1, 0), a / RAD) @ turn((0, 0, 1), rnd.uniform(-5, 5))
    ln = 0.16 + rnd.uniform(-0.012, 0.014)
    m.add(box(0.05, ln + 0.06, 0.03, 0.01, 2), "wall", frame=f @ move((0, ln / 2 - 0.03, 0)))
    m.add(place(sphere(0.034, 12, 7), (0, 0, 0), (0, 0, 0), (1.05, 0.72, 0.85)), "snow", frame=f @ move((0, ln + 0.006, 0)))
    b = lerp(-58, 62, (k + 1) / 14) * RAD
    x1, z1 = R_F * math.sin(b), R_F * math.cos(b)
    if k < 14 and to_path(x1, z1) >= 0.13:
        for u in (0.05, 0.11):
            m.add(tube([(x * 0.98, y + u, z * 0.98), ((x + x1) / 2 * 0.985, (y + ground(x1, z1)) / 2 + u, (z + z1) / 2 * 0.985), (x1 * 0.98, ground(x1, z1) + u, z1 * 0.98)], 0.0135, 8), "wall")

# ---- the snow in the air. The two swarms turn: only flakes stay whose whole way keeps inside the glass and out of the house
RIG = {g["id"]: g for g in m.rig["groups"]}
inv = np.linalg.inv(house)


def free(group, p, r):
    g = RIG[group]
    rest = placed(g["at"], g["rot"])
    bob = max(abs(v["at"][1]) * v["amount"] for v in g["move"] if v["kind"] == "bob")
    for up in (-bob, 0, bob):
        for i in range(36):
            q = rest @ move((0, up, 0)) @ turn((0, 1, 0), i * 10) @ np.array([*p, 1.0])
            if math.hypot(q[0], q[1] - C, q[2]) > IN - r or q[1] < 1.06 + r:
                return False
            h = inv @ q
            if abs(h[0]) < 0.52 + r and abs(h[2]) < 0.52 + r and h[1] < HW + UP + 0.26 - 1.1 * max(0, abs(h[0]) - 0.1):
                return False
    return True


def crystal(r):
    """Six arms, wider toward their ends: one thin star, thickest in its middle."""
    ring_ = []
    for i in range(6):
        for q, d in ((0.17, -30), (0.62, -9.5), (1.0, 0), (0.62, 9.5)):
            a = (60 * i + d) * RAD
            ring_.append((r * q * math.sin(a), r * q * math.cos(a), 0))
    n = len(ring_)
    front = [(k, (k + 1) % n) for k in range(n)]
    faces = [(n, b, a) for a, b in front] + [(n + 1, a, b) for a, b in front]
    return mesh("crystal", [*ring_, (0, 0, 0.16 * r), (0, 0, -0.16 * r)], faces, np.zeros((3 * len(faces), 2)))


for group, n, seed in (("fall", 34, 3), ("fall2", 30, 8)):
    rn, kept, tries = random.Random(seed), [], 0
    while len(kept) < n and tries < 9000:
        tries += 1
        p = np.array([rn.uniform(-1.08, 1.08) for _ in range(3)])
        r = 0.056 if len(kept) % 3 == 0 else rn.uniform(0.018, 0.027)
        if any(np.linalg.norm(p - q) < 0.17 for q, _ in kept) or not free(group, p, r):
            continue
        kept.append((p, r))
    for p, r in kept:
        rot = [rn.uniform(-40, 40), rn.uniform(0, 360), rn.uniform(0, 60)]
        m.add(crystal(r) if r > 0.04 else sphere(r, 9, 6), "flake", group=group, at=p, rot=rot, dense=0, smooth=180)

m.finish(budget=58_500, quick="--quick" in sys.argv)
