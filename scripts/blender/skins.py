# skins.py: the height maps a model's materials are covered with (petal veins, paper fibres, brushed steel).
# Each is one square that repeats without a seam, grey: 1 = the surface, 0 = the bottom of its deepest
# hollow. The stage turns their slope into relief and darkens, dulls their hollows (baked/shader.ts).
#
#   python skins.py [name …]      writes public/models/skins/<name>.webp and baked/skins.json
#
# The list keeps each map's fingerprint and how steep it is on average (its height against one repeat), so
# that a skin's `bump` can say how steep the relief should look (kit.py), whatever the map.
#
# needs the Python that has bpy (its numpy and mathutils) and ffmpeg.

import hashlib
import json
import os
import subprocess
import sys

import bpy  # noqa: F401  (mathutils comes with it)
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, "public", "models", "skins")
LIST = os.path.join(ROOT, "src", "lib", "stage", "sculpture", "baked", "skins.json")
S = 512
TAU = 2 * np.pi
Y, X = np.mgrid[0:S, 0:S] / S


def rng(seed):
    return np.random.default_rng(seed)


def fbm(seed, lo, hi, tilt=1.0, ax=1.0, ay=1.0):
    """Noise that repeats: random waves between `lo` and `hi` to the square, the small ones weaker by `tilt`; ax, ay stretch it."""
    r = rng(seed)
    fy, fx = np.meshgrid(np.fft.fftfreq(S) * S, np.fft.fftfreq(S) * S, indexing="ij")
    f = np.hypot(fx * ax, fy * ay)
    amp = np.where((f >= lo) & (f <= hi), 1 / np.maximum(f, 1e-9) ** (tilt + 1), 0)
    z = np.fft.ifft2(np.fft.fft2(r.normal(size=(S, S))) * amp).real
    return norm(z)


def norm(z, lo=0.5, hi=99.5):
    a, b = np.percentile(z, [lo, hi])
    return np.clip((z - a) / max(b - a, 1e-9), 0, 1)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def cells(seed, n, stretch=(1.0, 1.0)):
    """Distance to the nearest and the second nearest of n scattered points (repeating)."""
    r = rng(seed)
    # (evenly scattered: one in each square of a grid, moved about)
    k = max(1, int(round(n ** 0.5)))
    gx, gy = np.meshgrid(np.arange(k), np.arange(k))
    px = ((gx.ravel() + r.uniform(0.05, 0.95, k * k)) / k)
    py = ((gy.ravel() + r.uniform(0.05, 0.95, k * k)) / k)
    a = np.full((S, S), 9.0)
    b = np.full((S, S), 9.0)
    who = np.zeros((S, S), int)
    for i, (x, y) in enumerate(zip(px, py)):
        dx = np.abs(X - x)
        dy = np.abs(Y - y)
        d = np.hypot(np.minimum(dx, 1 - dx) * stretch[0], np.minimum(dy, 1 - dy) * stretch[1])
        near = d < a
        b = np.where(near, a, np.minimum(b, d))
        who = np.where(near, i, who)
        a = np.where(near, d, a)
    return a, b, who


def lines(field, width):
    """Thin dark lines where a smooth field crosses whole numbers."""
    d = np.abs(field - np.round(field))
    g = np.hypot(np.gradient(field, axis=1), np.gradient(field, axis=0)) * S
    return smooth(0, 1, d / np.maximum(g / S * width, 1e-6))


def vein():
    # a petal, its foot at v = 0: fine veins run side by side to the rim, fork on the way and fade before it
    out = np.zeros((S, S))
    wob = (fbm(3, 1, 4, 1.0) - 0.5) * 0.05 + (fbm(4, 3, 14, 0.8) - 0.5) * 0.012
    for n, w, start, depth in ((14, 1.5, -0.2, 0.5), (28, 1.15, 0.14, 0.36), (56, 0.95, 0.4, 0.26)):
        f = (X + wob) * n + (fbm(6 + n, 1, 6, 0.8) - 0.5) * 0.5
        d = np.abs(f - np.round(f)) / n * S
        out -= np.exp(-((d / w) ** 2)) * depth * smooth(start, start + 0.22, Y) * (1 - 0.7 * smooth(0.6, 1.0, Y))
    # between them the flesh swells, and fine furrows run along it
    swell = 0.5 - 0.5 * np.cos((X + wob) * 14 * TAU)
    fine = fbm(5, 12, 200, 0.1, 1.0, 14.0)
    return norm(out * 0.55 + swell * 0.1 + fine * 0.3 + 0.16 * fbm(7, 2, 30, 0.7, 1.0, 2.5), 0.2, 99.8)


def paper():
    # washi: long fibres lying every way in a cloudy sheet
    r = rng(11)
    z = np.zeros((S, S))
    for _ in range(620):
        x, y, a = r.uniform(0, 1), r.uniform(0, 1), r.uniform(0, TAU)
        c, l = r.normal(0, 0.9), r.uniform(0.06, 0.26)
        t = np.linspace(0, 1, int(l * S * 1.6))
        ang = a + c * t
        fx = (x + np.cumsum(np.cos(ang)) * l / len(t)) % 1
        fy = (y + np.cumsum(np.sin(ang)) * l / len(t)) % 1
        np.maximum.at(z, ((fy * S).astype(int) % S, (fx * S).astype(int) % S), r.uniform(0.2, 1.0) ** 2 * np.sin(t * np.pi) ** 0.4)
    k = np.fft.fft2(z)
    fy, fx = np.meshgrid(np.fft.fftfreq(S), np.fft.fftfreq(S), indexing="ij")
    z = np.fft.ifft2(k * np.exp(-(fx**2 + fy**2) * 2 * (np.pi * 1.0) ** 2)).real
    return norm(0.34 * norm(z, 1, 99.9) + 0.4 * fbm(12, 2, 40, 0.7) + 0.3 * fbm(13, 50, 256, 0.0), 0.2, 99.8)


def folds(seed, n):
    """Points at random heights, flat triangles between them: a sheet folded every way (repeating)."""
    from mathutils import Vector
    from mathutils.geometry import delaunay_2d_cdt

    r = rng(seed)
    k = max(1, int(round(n ** 0.5)))
    gx, gy = np.meshgrid(np.arange(k), np.arange(k))
    x = (gx.ravel() + r.uniform(0.02, 0.98, k * k)) / k
    y = (gy.ravel() + r.uniform(0.02, 0.98, k * k)) / k
    h = r.uniform(0, 1, k * k)
    pts = np.concatenate([np.stack([x + i, y + j, h], 1) for i in (-1, 0, 1) for j in (-1, 0, 1)])
    pts = pts[(pts[:, 0] > -0.5) & (pts[:, 0] < 1.5) & (pts[:, 1] > -0.5) & (pts[:, 1] < 1.5)]
    _, _, tris, origin, _, _ = delaunay_2d_cdt([Vector((a, b)) for a, b in pts[:, :2]], [], [], 0, 1e-9)
    z = np.zeros((S, S))
    for t in tris:
        a, b, c = (pts[origin[i][0]] for i in t)
        lo, hi = np.minimum(np.minimum(a, b), c), np.maximum(np.maximum(a, b), c)
        i0, i1 = max(0, int(lo[1] * S) - 1), min(S, int(hi[1] * S) + 2)
        j0, j1 = max(0, int(lo[0] * S) - 1), min(S, int(hi[0] * S) + 2)
        if i0 >= i1 or j0 >= j1:
            continue
        px, py = X[i0:i1, j0:j1], Y[i0:i1, j0:j1]
        det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(det) < 1e-12:
            continue
        u = ((b[1] - c[1]) * (px - c[0]) + (c[0] - b[0]) * (py - c[1])) / det
        v = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (py - c[1])) / det
        inside = (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6)
        z[i0:i1, j0:j1] = np.where(inside, u * a[2] + v * b[2] + (1 - u - v) * c[2], z[i0:i1, j0:j1])
    return z


def crumple():
    # folded and smoothed out again: flat facets, sharp creases between them
    return norm(folds(21, 36) + 0.4 * folds(22, 196) + 0.14 * folds(23, 900) + 0.05 * fbm(24, 40, 256, 0.1))


def weave():
    n = 32
    u, v = X * n, Y * n
    over = (np.floor(u) + np.floor(v)) % 2
    a = np.sin((u % 1) * np.pi) ** 0.7
    b = np.sin((v % 1) * np.pi) ** 0.7
    warp = a * (0.55 + 0.45 * np.sin((v % 1) * np.pi))
    weft = b * (0.55 + 0.45 * np.sin((u % 1) * np.pi))
    z = np.where(over > 0.5, np.maximum(warp, weft * 0.55), np.maximum(weft, warp * 0.55))
    thread = 0.5 * fbm(31, 8, 200, 0.2, 1.0, 6.0) + 0.5 * fbm(32, 8, 200, 0.2, 6.0, 1.0)
    return norm(z * 0.8 + 0.28 * thread + 0.12 * fbm(33, 1, 8, 0.6))


def wood():
    # the grain runs along v: rings cut lengthwise, and the pores between them
    w = (fbm(41, 1, 4, 1.0, 1.0, 4.0) - 0.5) * 0.7 + (fbm(42, 2, 12, 1.0, 1.0, 8.0) - 0.5) * 0.2
    f = X * 13 + w * 2.2
    ring = f - np.floor(f)
    late = smooth(0.25, 0.95, ring) * (1 - smooth(0.95, 1.0, ring))
    pores = fbm(43, 24, 256, -0.2, 1.0, 26.0)
    return norm(1 - 0.4 * late - 0.5 * smooth(0.6, 0.95, pores) - 0.3 * fbm(44, 8, 160, 0.2, 1.0, 16.0))


def brushed():
    # fine lines along u
    return norm(0.6 * fbm(51, 20, 256, -0.35, 60.0, 1.0) + 0.4 * fbm(52, 6, 90, 0.2, 40.0, 1.0))


def hammer():
    # beaten: shallow bowls that meet in soft ridges
    a, b, who = cells(61, 81)
    r = rng(62).uniform(0.8, 1.1, 200)
    bowl = np.clip(a * 9 * r[who] * 0.8, 0, 1) ** 2
    soft = np.fft.ifft2(np.fft.fft2(bowl) * np.exp(-((np.fft.fftfreq(S)[:, None] ** 2 + np.fft.fftfreq(S)[None, :] ** 2)) * 2 * (np.pi * 3.0) ** 2)).real
    return 0.4 + 0.6 * norm(0.94 * norm(soft) + 0.06 * fbm(63, 20, 200, 0.3))


def stone():
    a, b, _ = cells(71, 900)
    pit = smooth(0.1, 0.45, fbm(72, 18, 120, 0.4))
    return norm(0.5 * fbm(73, 2, 256, 0.55) + 0.34 * pit + 0.2 * norm(a))


def bark():
    # plates that split lengthwise, cracks across them
    z = np.zeros((S, S))
    for seed, f, w in ((81, 3, 1.0), (82, 7, 0.55), (83, 16, 0.3)):
        q = fbm(seed, f, f * 2.2, 0.4, 1.0, 3.2)
        z += w * smooth(0.02, 0.42, np.abs(q * 2 - 1))
    across = smooth(0.0, 0.2, np.abs(fbm(84, 6, 14, 0.4, 3.4, 1.0) * 2 - 1))
    return norm(z * (0.72 + 0.28 * across) + 0.35 * fbm(85, 12, 240, 0.25, 1.0, 3.0))


def leather():
    a, b, who = cells(91, 1500)
    r = rng(92).uniform(0.7, 1.0, 4000)
    pebble = smooth(0.0, 0.016, b - a) * r[who]
    fold = lines(fbm(93, 1, 4, 0.8) * 5, 5.0)
    return norm(pebble * 0.7 + 0.18 * fold + 0.16 * fbm(94, 4, 90, 0.5))


def scratch():
    # a surface that has been used: hair lines, a few deeper ones, wiped patches
    r = rng(101)
    z = np.ones((S, S))
    for k in range(260):
        x, y = r.uniform(0, 1, 2)
        a = r.normal(0.5, 0.5) if k % 3 else r.uniform(0, TAU)
        l, c, d = r.uniform(0.08, 0.6), r.normal(0, 0.25), r.uniform(0.15, 1) ** 2
        t = np.linspace(0, 1, int(l * S * 2))
        ang = a + c * t
        fx = (x + np.cumsum(np.cos(ang)) * l / len(t)) % 1
        fy = (y + np.cumsum(np.sin(ang)) * l / len(t)) % 1
        i, j = (fy * S).astype(int) % S, (fx * S).astype(int) % S
        z[i, j] = np.minimum(z[i, j], 1 - 0.75 * d * np.sin(t * np.pi) ** 0.3)
    return np.clip(z - 0.2 * smooth(0.45, 0.8, fbm(102, 1, 14, 0.7)) - 0.06 * fbm(103, 60, 256, 0.0), 0, 1)


def groove():
    # a record: grooves run along v; across u every pressing's bands of loud and soft
    n = 64
    f = X * n
    band = fbm(111, 1, 24, 0.4, 1.0, 400.0)
    wob = (fbm(112, 20, 200, 0.2, 1.0, 1.0) - 0.5) * 0.22 * band
    g = 0.5 + 0.5 * np.cos((f + wob) * TAU)
    return norm(g * (0.55 + 0.45 * band) + 0.12 * band)


def grille():
    # woven wire: round wires over and under, holes between them
    n = 16
    u, v = X * n, Y * n
    du, dv = np.abs((u % 1) - 0.5), np.abs((v % 1) - 0.5)
    r = 0.24
    a = np.sqrt(np.clip(1 - (du / r) ** 2, 0, 1))
    b = np.sqrt(np.clip(1 - (dv / r) ** 2, 0, 1))
    side = np.where((np.floor(u) + np.floor(v)) % 2 > 0.5, 1.0, -1.0)
    wa = np.cos((v % 1 - 0.5) * np.pi) * side
    za = np.where(a > 0, a * 0.45 + 0.4 + 0.15 * wa, 0)
    zb = np.where(b > 0, b * 0.45 + 0.4 - 0.15 * np.cos((u % 1 - 0.5) * np.pi) * side, 0)
    return np.clip(np.maximum(za, zb), 0, 1)


def rope():
    # strands lying at a slant; repeats along v and round u
    f = X * 5 + Y * 5
    s = np.sin((f % 1) * np.pi) ** 0.6
    hair = fbm(121, 10, 200, 0.2, 1.0, 1.0)
    fine = 0.5 + 0.5 * np.sin((f * 6 - X * 40) * TAU / 1)
    return norm(s * 0.8 + 0.12 * fine + 0.14 * hair)


def plaster():
    return norm(0.6 * fbm(131, 2, 60, 0.7) + 0.4 * fbm(132, 20, 256, 0.1))


MAPS = [vein, paper, crumple, weave, wood, brushed, hammer, stone, bark, leather, scratch, groove, grille, rope, plaster]


def main():
    want = sys.argv[1:]
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(os.path.dirname(LIST), exist_ok=True)
    try:
        listed = json.load(open(LIST))
    except (OSError, ValueError):
        listed = {}
    for fn in MAPS:
        name = fn.__name__
        if want and name not in want:
            continue
        z = np.round(np.clip(fn(), 0, 1) * 255).astype(np.uint8)
        path = os.path.join(OUT, f"{name}.webp")
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{S}x{S}", "-i", "-", "-c:v", "libwebp", "-quality", "82", "-compression_level", "6", "-pix_fmt", "yuv420p", path],
            input=z.tobytes(), check=True,
        )
        data = open(path, "rb").read()
        # (as it is seen from a few steps away: at half its size)
        half = z.reshape(S // 2, 2, S // 2, 2).mean((1, 3)) / 255
        dx, dy = (np.roll(half, -1, k) - np.roll(half, 1, k) for k in (1, 0))
        slope = float(np.sqrt(np.mean(dx**2 + dy**2)) / 2 * (S // 2))
        listed[name] = {"v": hashlib.sha256(data).hexdigest()[:10], "slope": round(slope, 2)}
        print(f"{name}: {len(data) / 1024:.0f} KB, middle {np.median(z) / 255:.2f}, slope {slope:.1f}")
    with open(LIST, "w") as f:
        f.write("{\n" + ",\n".join(f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in sorted(listed.items())) + "\n}\n")


if __name__ == "__main__":
    main()
