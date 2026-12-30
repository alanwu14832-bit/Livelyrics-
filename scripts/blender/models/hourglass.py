"""沙漏 — an hourglass whose sand runs once through the whole song.

Two turned plates, three twisted brass columns, one blown glass. The sand above is a funnel that shrinks into
the neck, the heap below grows from a pinch to a hill: both only by size, about the point they stand on.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("hourglass", seed=4)
m.skin("wood", detail="wood", scale=(1.7, 0.6), bump=0.02, tint=0.45, coat=1.0)
m.skin("brass", detail="none")
m.skin("glass", detail="none")
m.skin("sand", detail="stone", scale=0.075, bump=0.45, tint=0.35)
m.skin("fall", detail="none")

NECK, HALF = 1.42, 1.17  # the height of its waist, half the glass's height


def bulb(s):
    """How wide the glass is, s = 0 at the waist to 1 at the plate."""
    s = min(1.0, s)
    return 0.045 + 0.575 * math.sin(math.pi * 0.6 * s**0.86) ** 1.12


# ---- the plates: a stepped, turned profile, brass let into the edge
plate = [(0, 0), (0.86, 0), (0.93, 0.035), (0.93, 0.085), (0.885, 0.115), (0.885, 0.135), (0.8, 0.155), (0.755, 0.205), (0.66, 0.215), (0.64, 0.25), (0, 0.25)]
plate = fillet(plate, [0, 0.012, 0.02, 0.02, 0.012, 0.012, 0.02, 0.03, 0.01, 0.01, 0], 4)
for y, up in ((0.0, 1), (2 * NECK, -1)):
    m.add(lathe(plate if up > 0 else [(r, -q) for r, q in plate][::-1], 88), "wood", at=(0, y, 0), uv="box")
    m.add(torus(0.893, 0.02, 88, 8), "brass", at=(0, y + 0.127 * up, 0))
    m.add(lathe(fillet([(0.6, 0.0), (0.665, 0.0), (0.65, 0.05), (0.6, 0.06)], [0, 0.008, 0.012, 0], 3), 72), "brass", at=(0, y + 0.248 * up, 0), scale=(1, up, 1))
for q in ring(3, 0.8, start=60):  # three feet
    m.add(sphere(0.075, 24, 12), "brass", frame=move((0, -0.02, 0)) @ q @ size((1, 0.62, 1)))

# ---- the columns: a rope of three strands between two turned ends
end = fillet([(0, 0), (0.078, 0), (0.078, 0.03), (0.05, 0.05), (0.062, 0.1), (0.062, 0.13), (0.036, 0.16), (0.036, 0.22), (0, 0.22)], [0, 0.01, 0.01, 0.01, 0.02, 0.02, 0.01, 0.0, 0], 4)
Y0, Y1 = 0.21, 2 * NECK - 0.21
for q in ring(3, 0.745, start=0):
    m.add(lathe(end, 28), "brass", frame=q @ move((0, Y0 - 0.02, 0)))
    m.add(lathe([(r, -y) for r, y in end][::-1], 28), "brass", frame=q @ move((0, Y1 + 0.02, 0)))
    for k in range(3):
        pts = [(0.019 * math.sin(t * 9 * TAU + k / 3 * TAU), lerp(Y0 + 0.18, Y1 - 0.18, t), 0.019 * math.cos(t * 9 * TAU + k / 3 * TAU)) for t in [i / 90 for i in range(91)]]
        m.add(tube(pts, 0.021, 7, caps=False), "brass", frame=q)
    m.add(lathe(fillet([(0, -0.07), (0.045, -0.06), (0.066, 0.0), (0.045, 0.06), (0, 0.07)], [0, 0.02, 0.04, 0.02, 0], 5), 28), "brass", frame=q @ move((0, NECK, 0)))

# ---- the glass, a collar round its waist
prof = [(bulb(abs(2 * t - 1)), NECK + HALF * (2 * t - 1)) for t in [i / 56 for i in range(57)]]
m.add(lathe(prof, 72), "glass")
m.add(lathe(fillet([(0.05, -0.05), (0.085, -0.045), (0.1, 0.0), (0.085, 0.045), (0.05, 0.05)], [0, 0.01, 0.03, 0.01, 0], 4), 40), "brass", at=(0, NECK, 0))

# ---- the sand
inner = lambda s: bulb(s) * 0.94 - 0.006
heap = [(0, 0)] + [(inner(s), s * HALF) for s in [0.02 + 0.62 * i / 14 for i in range(15)]]
r1, y1 = heap[-1]
heap += [(r1 * (1 - t), y1 - 0.03 * math.sin(t * math.pi) - 0.22 * smoothstep(0.35, 1.0, t)) for t in [(i + 1) / 9 for i in range(9)]]
m.add(lathe(heap, 64), "sand", at=(0, NECK, 0), moves=dict(kind="song", **{"from": 1}, scale=0.12), smooth=60)
hill = [(0, 0), (0.545, 0), (0.565, 0.05), (0.52, 0.14), (0.42, 0.265), (0.3, 0.4), (0.18, 0.52), (0.08, 0.6), (0, 0.63)]
m.add(rough(lathe(fillet(hill, [0, 0.01, 0.03, 0.12, 0.1, 0.1, 0.1, 0.06, 0], 4), 64), 0.012, 5.0, 3, seed=2), "sand", at=(0, 0.252, 0), moves=dict(kind="song", **{"from": 0.3}, scale=1.0), smooth=60)
m.add(tube([(0, NECK + 0.02, 0), (0, 0.9, 0), (0, 0.34, 0)], 0.0125, 10, caps=False), "fall")

m.finish(quick="--quick" in sys.argv)
