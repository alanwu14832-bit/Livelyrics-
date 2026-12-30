"""雨傘 — an old cloth umbrella of eight gores on steel ribs, open in the rain, turning slowly.

The cloth is what the frame makes of it: taut along the ribs, straight across from rib to rib and pulled a
little hollow between them, so that every gore is a saddle and its hem a shallow arc. Light comes through
it, and the ribs stand dark against that.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("umbrella", seed=3)
m.skin("cloth", detail="weave", scale=0.36, bump=0.09, through=0.36, sheen=0.35, deep=0.7)
m.skin("hem", detail="none", through=0.1)
m.skin("steel", detail="none")
m.skin("brass", detail="none")
m.skin("wood", detail="wood", scale=0.4, bump=0.05, tint=0.6, coat=0.9)
top, u = dict(group="top"), dict(group="u")

RIBS, R, BASE, HIGH, WIDE = 8, 1.70, 0.98, 0.98, 1.27  # the dome: its breadth, the height it springs from, its rise, how far down it comes (radians)


def rib(t):
    """The curve a rib is bent to, from the crown (0) to its end (1): distance from the shaft, height."""
    a = lerp(0.045, WIDE, t)
    return R * math.sin(a), BASE + HIGH * math.cos(a)


def cloth(g, v):
    """The cloth at g (0 … 8, whole numbers on a rib) and v (crown 0 … hem 1)."""
    f = g % 1.0
    mid = math.sin(math.pi * f)
    t = v * (1 - 0.085 * mid * v)
    r, y = rib(t)
    # straight across between two ribs, and drawn in: taut one way, it gives the other
    r *= math.cos(math.pi / RIBS) / math.cos((f - 0.5) * TAU / RIBS)
    pull = 0.055 * mid * math.sin(math.pi * clamp(v**1.7 * 0.78))
    da = 0.01
    (r0, y0), (r1, y1) = rib(max(0, t - da)), rib(min(1, t + da))
    ln = math.hypot(r1 - r0, y1 - y0)
    nr, ny = -(y1 - y0) / ln, (r1 - r0) / ln
    # (it lies on the rib and its seam there stands up a little)
    lift = 0.026 + 0.010 * math.exp(-((min(f, 1 - f) / 0.022) ** 2)) - pull
    a = g / RIBS * TAU
    r, y = r + nr * lift, y + ny * lift
    return (r * math.sin(a), y, r * math.cos(a))


def around(n):
    """Even steps across each gore, closer beside its seams."""
    out = []
    for k in range(RIBS):
        out += [k + f for f in (0.0, 0.014, 0.032, 0.06, *(lerp(0.11, 0.89, i / n) for i in range(n + 1)), 0.94, 0.968, 0.986)]
    return out


gs = around(9)
vs = [0.0, 0.03, *(lerp(0.07, 1.0, i / 28) for i in range(29))]
m.add(grid([[cloth(g, v) for g in gs] for v in vs], closed_u=True, tip=np.repeat(np.array(vs) ** 1.2, len(gs))), "cloth", sheet=0.012, taper=0, smooth=180, **top)
m.add(tube([cloth(g, 1.0) for g in around(20)], 0.0145, 8, closed=True), "hem", smooth=180, **top)

# ---- the frame: ribs in the cloth, stretchers from the runner, a ball where each rib ends
JOINT, RUN = 0.52, 1.12  # where a stretcher takes hold of its rib; the runner's height on the shaft
ends = np.array(rib(1.0))
way = ends - np.array(rib(0.97))
way /= np.linalg.norm(way)
ribs, struts, balls, clips = [], [], [], []
jr, jy = rib(JOINT)
for q in ring(RIBS):
    def into(ob):
        p = points(ob)
        return put(ob, p @ q[:3, :3].T)

    ribs.append(into(tube([(0, y, r) for r, y in (rib(i / 26) for i in range(27))], 0.0165, 8)))
    struts.append(into(tube([(0, RUN, 0.085), (0, lerp(RUN, jy, 0.5) + 0.012, lerp(0.085, jr, 0.5)), (0, jy - 0.028, jr - 0.012)], 0.0155, 8)))
    e = ends + way * 0.035
    balls.append(into(join(place(sphere(0.034, 16, 10), at=(0, e[1], e[0])), tube([(0, *(ends - way * 0.05)[::-1]), (0, *(ends + way * 0.02)[::-1])], 0.021, 10))))
    clips.append(into(place(box(0.044, 0.050, 0.085, 0.012, 2), at=(0, jy - 0.012, jr), rot=(math.degrees(JOINT * WIDE), 0, 0))))
m.add(join(*ribs), "steel", smooth=60, **top)
m.add(join(*struts), "steel", smooth=60, **top)
m.add(join(*balls), "brass", smooth=60, **top)
m.add(join(*clips), "steel", **top)

# ---- on the shaft: the crown the ribs hinge in, the runner, both slotted
crown = rib(0)[1]
# (points all along it: the light is known only where there are some, and its two ends are inside other parts)
m.add(tube([(0, lerp(0.18, crown + 0.02, i / 24), 0) for i in range(25)], 0.030, 20), "steel", **u)
m.add(lathe(fillet([(0.030, crown - 0.12), (0.058, crown - 0.11), (0.058, crown - 0.045), (0.098, crown - 0.030), (0.098, crown + 0.008), (0.03, crown + 0.012)], [0, 0.01, 0.01, 0.01, 0.01, 0], 3), 40), "brass", **top)
run = [(0.032, RUN - 0.34), (0.052, RUN - 0.335), (0.052, RUN - 0.30), (0.043, RUN - 0.285), (0.043, RUN - 0.07), (0.060, RUN - 0.050), (0.098, RUN - 0.035), (0.106, RUN), (0.098, RUN + 0.030), (0.050, RUN + 0.040), (0.032, RUN + 0.044)]
m.add(lathe(fillet(run, [0, 0.008, 0.008, 0.01, 0.015, 0.015, 0.012, 0.01, 0.012, 0.01, 0], 3), 40), "brass", **top)

# ---- on top: the cap, its skirt pressed on the cloth, and the ferrule
y = crown + 0.030
cap = [(0.0, y - 0.012), (0.106, y - 0.012), (0.114, y + 0.008), (0.066, y + 0.056), (0.036, y + 0.080), (0.036, y + 0.115), (0.046, y + 0.125), (0.046, y + 0.145), (0.030, y + 0.155), (0.024, y + 0.33), (0.030, y + 0.345), (0.026, y + 0.375), (0.0, y + 0.38)]
m.add(lathe(fillet(cap, [0, 0.008, 0.01, 0.02, 0.012, 0.006, 0.006, 0.006, 0.006, 0.004, 0.008, 0.012, 0], 3), 40), "brass", **top)

# ---- the handle: a collar, a crook bent from one stick, a brass end
C = 0.185
hook = [(0, 0.22, 0), (0, 0.12, 0), (0, 0.02, 0), *((C - C * math.cos(a), 0.0 - C * math.sin(a), 0) for a in np.linspace(0.12, math.pi * 1.0, 18)), (2 * C + 0.004, 0.05, 0)]
m.add(tube(curve(hook, 3), lambda t: lerp(0.060, 0.052, t) + 0.006 * math.exp(-(((t - 1) / 0.05) ** 2)), 24), "wood", smooth=60, **u)
m.add(lathe(fillet([(0.031, 0.36), (0.044, 0.352), (0.050, 0.33), (0.050, 0.25), (0.070, 0.24), (0.074, 0.215), (0.070, 0.19), (0.05, 0.185)][::-1], [0, 0.008, 0.01, 0.008, 0.008, 0.01, 0.008, 0], 3), 40), "brass", **u)
m.add(place(lathe(fillet([(0.05, -0.03), (0.064, -0.028), (0.066, 0.02), (0.05, 0.05), (0, 0.058)], [0, 0.006, 0.02, 0.02, 0], 4), 32), at=(2 * C + 0.004, 0.07, 0)), "brass", **u)

m.finish(quick="--quick" in sys.argv)
