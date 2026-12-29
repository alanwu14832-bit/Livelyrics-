"""老電視 — a wooden television of the sixties on four splayed legs, a test card glowing in its bulging tube.

Everything on the front is led round an outline of its own: the cabinet's rolled lip, the dark mask that slopes
in to the glass, the brass line between them. The tube is one bulge cut into five bars of light; they throw their
colours on the mask, the face and the floor (`shines`). It is a little wider above than below, as one draws it.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("television", seed=2)
m.skin("wood", detail="wood", scale=(0.55, 1.6), bump=0.007, tint=0.4, coat=0.9)
m.skin("face", detail="none", coat=0.25)
m.skin("dark", detail="none", coat=0.8, rough=0.25)
m.skin("chrome", detail="none")
m.skin("brass", detail="none")
for k in range(5):
    m.skin(f"s{k}", core=0.3, coat=1.0)
for k, lamp in ((0, 0), (1, 0), (2, 1), (3, 1), (4, 1)):
    m.shines(f"s{k}", lamp, power=9.0, ball=0.4)
tv = dict(group="set")

A, B = 1.27, 0.8  # half the cabinet's width and height


def outline(a, b, r, n=8, full=0.0, wide=0.0, step=0.11):
    """A rounded rectangle, its sides a little full (`full`), a little wider above (`wide`): points and outward normals."""
    pts = [np.array(p) for p in fillet([(-a, -b, 0), (a, -b, 0), (a, b, 0), (-a, b, 0)], r, n, closed=True)]
    out = []
    for i, p in enumerate(pts):
        q = pts[(i + 1) % len(pts)]
        k = max(1, round(np.linalg.norm(q - p) / step))
        out += [lerp(p, q, j / k) for j in range(k)]
    out = np.array(out)[:, :2]
    u, v = out[:, 0] / a, out[:, 1] / b
    out = np.stack([(out[:, 0] + full * u * (1 - v * v)) * (1 + wide * v), out[:, 1] + full * v * (1 - u * u)], 1)
    t = np.roll(out, -1, 0) - np.roll(out, 1, 0)
    t /= np.linalg.norm(t, axis=1)[:, None]
    return out, np.stack([t[:, 1], -t[:, 0]], 1)


def led(line, prof, along=False):
    """A section led round an outline: prof = [(how far outside it, z)…], from outside in as one faces it."""
    p, n = line
    rows = [[(*(q + k * g), z) for q, k in zip(p, n)] for g, z in prof]
    ob = grid(rows, closed_u=True)
    if along:  # the grain follows the outline, as veneer is laid
        for q in ob.data.uv_layers.active.data:
            q.uv = (q.uv[1], q.uv[0])
    return ob


# ---- the cabinet: a bent shell of veneered wood with a rolled lip, a back let into it
body = outline(A, B, 0.2, 9, full=0.035, wide=0.028)
shell = fillet([(-0.09, -0.5), (-0.01, -0.5), (0.0, -0.44), (0.0, 0.43), (0.004, 0.5), (-0.04, 0.535), (-0.082, 0.51), (-0.088, 0.4)], [0, 0.03, 0.03, 0.04, 0.03, 0.03, 0.02, 0], 5)
dense = [shell[0]]
for a, b in zip(shell, shell[1:]):
    k = max(1, round(abs(b[1] - a[1]) / 0.13))
    dense += [lerp(a, b, j / k) for j in range(1, k + 1)]
m.add(led(body, dense, along=True), "wood", **tv)
inner = [tuple(p) for p in body[0] + body[1] * -0.086]
m.add(extrude(inner, 0.04, 0.01, 2), "dark", at=(0, 0, -0.47), **tv)
m.add(dice(extrude(inner, 0.05, 0.004, 1), 0.075), "face", at=(0, 0, 0.415), **tv)
m.add(led(body, fillet([(-0.082, 0.435), (-0.08, 0.462), (-0.1, 0.468), (-0.113, 0.452), (-0.113, 0.435)], [0, 0.006, 0.01, 0.006, 0], 3)), "brass", **tv)

# ---- the tube: a dark mask sloping in to it, a brass line round that, and the light behind the glass
TX, TA, TB = -0.315, 0.755, 0.575
glass = outline(TA, TB, 0.2, 10, full=0.035, step=0.07)
at = dict(at=(TX, 0, 0), **tv)
m.add(led(glass, fillet([(0.105, 0.43), (0.105, 0.5), (0.08, 0.524), (0.05, 0.518), (-0.004, 0.468), (-0.03, 0.449), (-0.16, 0.443)], [0, 0.02, 0.02, 0.02, 0.01, 0.01, 0], 4)), "dark", **at)
m.add(led(glass, fillet([(0.128, 0.43), (0.128, 0.468), (0.112, 0.474), (0.1, 0.466), (0.1, 0.43)], [0, 0.008, 0.008, 0.006, 0], 3)), "brass", **at)
gx, gy = glass[0][:, 0], glass[0][:, 1]
up = gy > 0
order = np.argsort(gx[up])
half = lambda x: float(np.interp(x, gx[up][order], gy[up][order])) + 0.018
X = TA + 0.045


def bulge(x, y):
    """How far the glass stands out: it meets the mask all round and is fullest in the middle."""
    q = (abs(x / 0.82) ** 3.4 + abs(y / 0.645) ** 3.4) ** (2 / 3.4)
    return 0.441 + 0.17 * (1 - q)


for k in range(5):
    x0, x1 = lerp(-X, X, k / 5), lerp(-X, X, (k + 1) / 5)

    def bar(u, v):
        x = lerp(x0, x1, u)
        h = half(clamp(x, -X + 0.004, X - 0.004))
        y = lerp(-h, h, v)
        return (x, y, bulge(x, y))

    def dim(u, v):
        x, y, _ = bar(u, v)
        return clamp(1.0 * ((x / X) ** 4 + (y / 0.6) ** 4)) ** 1.2

    if k:  # the bars are told apart by a dark line, on the wall and in print
        h = half(x0) - 0.01
        m.add(tube([(x0, lerp(-h, h, i / 30), bulge(x0, lerp(-h, h, i / 30)) + 0.0015) for i in range(31)], 0.014, 8, flat=(1, 0.5)), "dark", **at)
    m.add(sheet(bar, 14, 34, tip=dim), f"s{k}", smooth=180, **at)

# ---- beside it: two knobs over a loudspeaker behind slats
PX = 0.845
plate = outline(0.225, 0.62, 0.07, 6, step=0.07)
m.add(led(plate, fillet([(0.02, 0.435), (0.02, 0.458), (0.008, 0.464), (-0.006, 0.458), (-0.006, 0.44)], [0, 0.008, 0.006, 0.006, 0], 3)), "brass", at=(PX, 0, 0), **tv)
m.add(dice(extrude([tuple(p) for p in plate[0]], 0.02, 0.004, 1), 0.07), "dark", at=(PX, 0, 0.435), **tv)
N = 9
for i in range(N):
    y = lerp(-0.545, -0.07, i / (N - 1))
    w = 0.185 if 0 < i < N - 1 else 0.172
    m.add(tube([(-w, y, 0), (-w / 2, y, 0), (0, y, 0), (w / 2, y, 0), (w, y, 0)], 0.0185, 12, flat=(1.35, 1.0)), "face", at=(PX, 0, 0.462), **tv)
skirt = fillet([(0, 0), (0.142, 0), (0.142, 0.016), (0.118, 0.026), (0.106, 0.09), (0.094, 0.104), (0, 0.108)], [0, 0.005, 0.008, 0.006, 0.014, 0.01, 0], 5)
for y, turned in ((0.43, 38), (0.115, -52)):
    knob = lathe(skirt, 72)
    q = points(knob)
    r, a = np.hypot(q[:, 0], q[:, 2]), np.arctan2(q[:, 0], q[:, 2])
    mill = 1 - 0.035 * (0.5 + 0.5 * np.cos(18 * a)) * ((q[:, 1] > 0.028) & (q[:, 1] < 0.1) & (r > 0.05))
    q[:, 0] *= mill
    q[:, 2] *= mill
    put(knob, q)
    f = move((PX, y, 0.446)) @ turn((0, 0, 1), -turned) @ turn((1, 0, 0), 90)
    m.add(knob, "chrome", frame=f, smooth=60, **tv)
    m.add(lathe(fillet([(0, 0), (0.077, 0), (0.077, 0.006), (0.07, 0.01), (0, 0.007)], [0, 0.002, 0.003, 0.003, 0], 3), 40), "brass", frame=f @ move((0, 0.107, 0)), **tv)
    m.add(box(0.026, 0.02, 0.13, 0.007), "dark", frame=f @ move((0, 0.112, -0.062)), **tv)
    if y > 0.3:
        for d in range(-120, 121, 40):
            m.add(sphere(0.0135, 12, 8), "brass", at=(PX + 0.178 * math.sin(d * RAD), y + 0.178 * math.cos(d * RAD), 0.446), **tv)

# ---- it stands on a rail and four turned legs in brass shoes
m.add(box(2.02, 0.075, 0.68, 0.02), "wood", at=(0, -B - 0.045, -0.02), **tv)
for sx in (-1, 1):
    for sz in (-1, 1):
        head, foot = np.array([0.86 * sx, -B - 0.05, 0.22 * sz - 0.02]), np.array([1.04 * sx, -1.4, 0.36 * sz - 0.02])
        d = foot - head
        L = np.linalg.norm(d)
        z = np.array([0, 0, 1.0]) - d / L * (d[2] / L)
        z /= np.linalg.norm(z)
        f = np.eye(4)
        f[:3, 1], f[:3, 2], f[:3, 0] = -d / L, z, np.cross(-d / L, z)
        f[:3, 3] = foot
        m.add(lathe(fillet([(0.036, 0.13), (0.042, 0.2), (0.058, L - 0.08), (0.062, L - 0.02), (0.06, L)], [0, 0, 0.05, 0.01, 0], 3), 28), "wood", frame=f, **tv)
        m.add(lathe(fillet([(0, 0.004), (0.03, 0.004), (0.036, 0.02), (0.043, 0.136), (0.04, 0.146), (0.03, 0.148)], [0, 0.008, 0.01, 0.006, 0.004, 0], 3), 28), "brass", frame=f, **tv)
        m.add(lathe(fillet([(0.0, 0.0), (0.095, 0.0), (0.095, -0.012), (0.06, -0.022), (0, -0.022)], [0, 0.004, 0.004, 0.004, 0], 2), 32), "brass", at=(head[0], -B - 0.08, head[2]), **tv)

# ---- rabbit ears in a little pot
pot = fillet([(0, -0.03), (0.2, -0.03), (0.205, 0.02), (0.18, 0.045), (0.12, 0.095), (0.06, 0.12), (0, 0.124)], [0, 0.01, 0.02, 0.03, 0.05, 0.03, 0], 6)
TY, TZ = B + 0.035, -0.18
m.add(lathe(pot, 48), "dark", at=(0.05, TY, TZ), **tv)
m.add(torus(0.196, 0.013, 48, 8), "brass", at=(0.05, TY + 0.026, TZ), **tv)
for s, tip_ in ((-1, (-0.72, 0.62, -0.05)), (1, (0.62, 0.78, -0.08))):
    a, b = np.array([0.05 + 0.05 * s, TY + 0.1, TZ]), np.array([0.05, TY, TZ]) + tip_
    m.add(sphere(0.034, 20, 12), "chrome", at=a, **tv)
    for t0, t1, r in ((0.0, 0.42, 0.0185), (0.4, 0.74, 0.0145), (0.72, 1.0, 0.0115)):
        m.add(tube([lerp(a, b, t) for t in (t0, (t0 + t1) / 2, t1)], r, 10), "chrome", **tv)
    m.add(sphere(0.036, 20, 12), "brass", at=b, **tv)

m.finish(quick="--quick" in sys.argv)
