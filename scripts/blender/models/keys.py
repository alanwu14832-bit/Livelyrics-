"""琴鍵階梯 — a spiral staircase of piano keys winding round a turned brass post.

Every white key is a tread: ivory with a lip over a wooden body, cut as a wedge. It is hinged where a piano's
key is, at the far end: it rocks about the post by a degree or two, one after the other, and swings with the beat.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("keys", seed=6)
# (one material, so that a key is one part: `tip` 0 is its ivory, 1 the wood under it)
m.skin("ivory", detail="none", coat=1.0, tone=0.84, tip="acc", tipTone=0.17)
m.skin("ebony", detail="none", coat=1.0, tone=0.014)
m.skin("spine", detail="none")
m.skin("edge", detail="none", tone=0.6)
A = dict(group="all")

N, PITCH, RISE = 28, 19.6, 0.088
Y0 = 0.42  # the lowest key's face
R0, R1 = 0.235, 1.45
GAP = 0.034
DEEP = 0.034  # the ivory
frame = lambda k: move((0, Y0 + k * RISE, 0)) @ turn((0, 1, 0), -PITCH * k)
rock = dict(kind="sway", axis=[0, 0, 1], amount=1.5, period=6, stagger=-2)
half = lambda r: r * math.tan(PITCH / 2 * RAD) - GAP / 2


def wedge(r0, r1, y0, y1, inset, bevel, seg=3, corner=0.0):
    """A tread seen from above: wide in front, narrow at the post; its front edge bows a hair."""
    n = 6
    front = [(r1 - 0.028 * (z / half(r1)) ** 2, z) for z in [(half(r1) - inset) * (1 - 2 * i / n) for i in range(n + 1)]]
    line = [(r0, half(r0) - inset)] + front + [(r0, -half(r0) + inset)]
    line = fillet(line, [0.012, corner] + [0] * (n - 1) + [corner, 0.012], 4, closed=True)
    ob = extrude([(x, -z) for x, z in line], y1 - y0, bevel, seg)
    return place(ob, (0, (y0 + y1) / 2, 0), (-90, 0, 0))


def white():
    ivory = wedge(R0, R1, -DEEP, 0.0, 0.0, 0.0125, 4, 0.024)
    wood = wedge(R0 + 0.01, R1 - 0.028, -0.125, -DEEP - 0.0005, 0.007, 0.006, 2, 0.014)
    return join(ivory, wood)


def black():
    """Higher and shorter: its sides lean in, its front is a slope."""
    r0, r1, lo, hi = 0.44, 1.05, -0.03, RISE / 2 + 0.082
    ob = box(r1 - r0, hi - lo, 0.2, 0.021, 4)

    def shape(x, y, z):
        u, v = x / (r1 - r0) + 0.5, y / (hi - lo) + 0.5
        r = lerp(r0, r1, u)
        w = lerp(0.112, 0.176, u) / 0.2 * (1 - 0.2 * v)
        r -= 0.075 * v * smoothstep(0.8, 1.0, u)
        return (r, lerp(lo, hi, v) - 0.012 * smoothstep(0.55, 1.0, u) * v, z * w)

    return bend(ob, shape)


for k in range(N):
    m.add(white(), "ivory", frame=frame(k), moves=rock, copy=k / N, tip=lambda x, y, z: 1.0 if y < -DEEP - 0.0002 else 0.0, **A)
    if k % 7 in (0, 1, 3, 4, 5) and k + 1 < N:
        m.add(black(), "ebony", frame=frame(k + 0.5), moves=rock, copy=(k + 0.5) / N, **A)

# ---- what carries them: a collar on the post for each key, its arm, and a rail that winds along under the arms' ends
RAIL, DROP = 1.06, 0.26
collar = fillet([(0.12, -0.036), (0.168, -0.036), (0.178, -0.02), (0.178, 0.02), (0.168, 0.036), (0.12, 0.036)], [0, 0.006, 0.006, 0.006, 0.006, 0], 2)
for k in range(N):
    f = frame(k) @ move((0, -0.17, 0))
    m.add(lathe(collar, 32), "spine", frame=f, **A)
    m.add(tube([(0.15, 0, 0), (0.5, -0.012, 0), (RAIL, 0.17 - DROP, 0)], lambda t: 0.028 - 0.012 * t, 8), "spine", frame=f, **A)
path = [(frame(k) @ np.array([RAIL, -DROP, 0, 1]))[:3] for k in np.linspace(-0.35, N - 0.65, 150)]
m.add(tube(path, 0.021, 8), "edge", **A)
for p in (path[0], path[-1]):
    m.add(sphere(0.036, 16, 10), "spine", at=p, **A)

# ---- the post, turned: a stepped base of black lacquer, a vase and a ball on top
TOP = Y0 + (N - 1) * RISE
m.add(lathe([(0.13, 0.1), (0.13, TOP + 0.02)], 40), "spine", **A)
base = [(0, 0.0), (0.68, 0.0), (0.70, 0.025), (0.70, 0.07), (0.62, 0.095), (0.62, 0.112), (0.50, 0.145), (0.34, 0.165), (0.22, 0.20), (0.18, 0.235), (0, 0.235)]
m.add(lathe(fillet(base, [0, 0.012, 0.015, 0.02, 0.01, 0.01, 0.03, 0.05, 0.05, 0.01, 0], 4), 80), "ebony", at=(0, -0.08, 0), **A)
m.add(torus(0.628, 0.0175, 80, 10), "spine", at=(0, 0.022, 0), **A)
m.add(torus(0.196, 0.022, 44, 10), "spine", at=(0, 0.152, 0), **A)
fin = [(0.13, 0.0), (0.178, 0.004), (0.178, 0.045), (0.12, 0.062), (0.10, 0.09), (0.15, 0.15), (0.155, 0.19), (0.085, 0.245), (0.085, 0.262), (0.125, 0.275), (0.125, 0.30), (0.07, 0.315), (0, 0.315)]
m.add(lathe(fillet(fin, [0, 0.008, 0.01, 0.012, 0.03, 0.05, 0.04, 0.02, 0.006, 0.008, 0.01, 0.006, 0], 4), 44), "spine", at=(0, TOP, 0), scale=(1, 0.8, 1), **A)
m.add(sphere(0.15, 44, 26), "spine", at=(0, TOP + 0.378, 0), **A)

m.finish(budget=58_000, quick="--quick" in sys.argv)
