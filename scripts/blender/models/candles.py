"""燭火 — half burnt candles on a brass dish: hollow tops full of melted wax, runs of it down their sides.

Nothing else lights them: the flames shine by themselves (`shines`), and the wax lets that light in and out
again a little way off (`soft`), so each candle glows from its top down and the runs stand dark against it.
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from kit import *  # noqa: E402,F403

m = Model("candles", seed=5)
m.skin("wax", detail="none", soft=0.2, coat=0.4, rough=0.45, tone=0.42)
m.skin("wick", detail="none")
m.skin("flame", core=0.85)
m.skin("brass", detail="hammer", scale=0.5, bump=0.03, rough=0.3, tone=0.8)
m.shines("flame", 0, power=5.0)

# ---- the dish: a rolled rim, a turned line, a ring to carry it by
dish = [(0, 0.0), (0.8, 0.0), (0.93, 0.012), (1.06, 0.07), (1.15, 0.15), (1.17, 0.18), (1.14, 0.185), (1.05, 0.12), (0.95, 0.078), (0.9, 0.07), (0.885, 0.062), (0.87, 0.07), (0, 0.07)]
m.add(lathe(fillet(dish, [0, 0.02, 0.05, 0.1, 0.03, 0.01, 0.02, 0.08, 0.03, 0.008, 0.008, 0.008, 0], 4), 112), "brass")
m.add(torus(1.165, 0.024, 112, 10), "brass", at=(0, 0.178, 0))
m.add(torus(0.8, 0.022, 96, 8), "brass", at=(0, -0.004, 0))
hand = 62  # (degrees round to the right and toward the eye)
hx, hz = math.sin((90 - hand) * RAD), math.cos((90 - hand) * RAD)
m.add(torus(0.15, 0.027, 40, 12), "brass", at=(1.335 * math.cos(hand * RAD * 0.4), 0.17, 1.335 * math.sin(hand * RAD * 0.4)), rot=(90, 0, 0))


def candle(i, h, R, nu, nv):
    """One pillar as one skin: the pool, its inner wall, the rim it has eaten away, the side with its runs, the foot."""
    rnd = random.Random(40 + i)
    f1, f2, f3 = (rnd.uniform(0, TAU) for _ in range(3))
    notch = rnd.uniform(-0.9, 0.9) if i < 3 else rnd.uniform(0, TAU)  # where it ran over (the front ones: toward the eye)
    runs = [(notch, 0.066, h * rnd.uniform(0.5, 0.78), 0.042)]
    for k in range(5 if i < 3 else 3):
        runs.append((notch + (k + 1) * TAU / 6 + rnd.uniform(-0.3, 0.3), rnd.uniform(0.034, 0.055), h * rnd.uniform(0.14, 0.62), rnd.uniform(0.024, 0.036)))
    apart = lambda a, b: abs((a - b + math.pi) % TAU - math.pi)
    rim = lambda a: h + 0.022 * math.sin(2 * a + f1) + 0.014 * math.sin(3 * a + f2) - 0.075 * math.exp(-((apart(a, notch) / 0.42) ** 2))
    pool = rim(notch) - 0.014

    def side(a):
        y = rim(a)
        up = [(0.0, pool + 0.016), (0.16, pool + 0.004), (0.4, pool), (0.62, pool), (0.76, pool + 0.012), (0.85, lerp(pool, y, 0.55)), (0.91, y - 0.006), (0.96, y), (1.0, y - 0.02), (1.005, y - 0.06)]
        down = [(1.0 + 0.012 * math.sin(5 * t + f3 + a), (y - 0.06) * (1 - t)) for t in (j / (nv - 14) for j in range(1, nv - 14))]
        return [*up, *down, (1.03, 0.02), (1.1, 0.004), (0.6, 0.0), (0.0, 0.0)]

    rows = []
    for u in range(nu):
        a = u / nu * TAU
        row = []
        for q, y in side(a):
            r, s = q * R, rim(a) - y
            if q > 0.86:
                for b, w, ln, e in runs:
                    d = apart(a, b) * R / (w * (1 + 0.35 * smoothstep(ln - 0.16, ln - 0.03, s)))
                    if d < 1 and s < ln:
                        thick = 0.55 + 0.75 * math.exp(-(((s - ln + 0.05) / 0.05) ** 2))
                        cap = math.sqrt(max(0, 1 - max(0, (s - ln + 0.045) / 0.045) ** 2))
                        r += e * thick * cap * (0.5 + 0.5 * math.cos(math.pi * d)) * smoothstep(0.86, 0.98, q)
                if q > 0.99:
                    r += 0.03 * math.exp(-y / 0.03) * (0.6 + 0.4 * math.sin(3 * a + f2))
            row.append((r * math.sin(a), y, r * math.cos(a)))
        rows.append(row)
    g = f"k{i}"
    # (rows round the candle, from its foot up: so its seam closes and its front is outside)
    m.add(grid(list(zip(*rows))[::-1], closed_u=True), "wax", tip=lambda x, y, z: 0.25 * smoothstep(0.55, 1.0, y / h), group=g, smooth=70)
    lean = rnd.uniform(0, TAU)
    lx, lz = math.sin(lean), math.cos(lean)
    m.add(tube(curve([(0, pool - 0.01, 0), (0.004 * lx, pool + 0.045, 0.004 * lz), (0.016 * lx, pool + 0.085, 0.016 * lz), (0.04 * lx, pool + 0.105, 0.04 * lz)], 5), 0.0105, 8), "wick", group=g)
    k = 1.08 if i < 3 else 0.98
    drop = curve([(0, 0), (0.03, 0.02), (0.052, 0.08), (0.046, 0.15), (0.026, 0.235), (0.008, 0.31), (0, 0.345)], 3)
    fire = lathe([(max(0, p[0]) * k, p[1] * k) for p in drop], 20, tip=lambda p: 0.55 + 0.45 * smoothstep(0.3, 0.95, p[1] / (0.345 * k)))
    m.add(fire, "flame", group=g, at=(0.006 * lx, pool + 0.035, 0.006 * lz), copy=i / 7, smooth=180, moves=[dict(kind="sway", axis=[0.4, 0, 1], amount=5, period=2.6 + i * 0.37), dict(kind="open", **{"from": 0.8}, scale=1.2)])


ALL = [(1.32, 0.255), (0.84, 0.225), (0.56, 0.245), (1.1, 0.19), (0.99, 0.185), (1.62, 0.2), (1.36, 0.18)]
for i, (h, R) in enumerate(ALL):
    candle(i, h, R, *((112, 58) if i < 3 else (72, 46)))

m.finish(quick="--quick" in sys.argv)
