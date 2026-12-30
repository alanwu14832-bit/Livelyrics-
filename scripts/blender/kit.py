"""kit.py — the workshop of the library's 立體主角 (round 47): what every script in models/ is written with.

A model script builds its shapes in Blender (any modifier, curve, boolean or simulation will do), says what
each is made of and which part of the rig it hangs on, and calls `finish()`. The kit then

  1. takes the finished meshes out of Blender (normals, seams, thin sheets given their two sides),
  2. adds vertices where light changes faster than the mesh (`refine`),
  3. works out how much light from every direction reaches each vertex, closed and open (light.c),
  4. writes public/models/<id>.bin and its line in src/lib/stage/sculpture/baked/models.json.

The rig — materials, groups and how they move, lamps, camera, floor — is the library entry's own
(src/lib/stage/sculpture/library/*.ts, read through rig.cjs): change it there, not here.

Units and axes are the site's: a model is 2–3 units tall, x right, **y up**, z toward the viewer, floor y = 0.
Everything given to `add` with a group is in that group's own frame, as in the library.
"""

import fcntl
import hashlib
import json
import math
import os
import random
import subprocess
import sys
import tempfile
import time
import zlib

import bpy  # first: bmesh and mathutils come with it
import bmesh
import numpy as np
from mathutils import Matrix, Vector, noise
from mathutils.kdtree import KDTree

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, "public", "models")
MANIFEST = os.path.join(ROOT, "src", "lib", "stage", "sculpture", "baked", "models.json")
TAU = 2 * math.pi
RAD = math.pi / 180

# ---------------------------------------------------------------- numbers


def lerp(a, b, t):
    return a + (b - a) * t


def clamp(x, lo=0.0, hi=1.0):
    return np.clip(x, lo, hi) if isinstance(x, np.ndarray) else min(hi, max(lo, x))


def ease(x):
    t = clamp(x)
    return t * t * (3 - 2 * t)


def smoothstep(a, b, x):
    return ease((x - a) / (b - a))


def turn(axis, deg):
    """A rotation of `deg` degrees about `axis`, 4 × 4 (row vectors on the right, as numpy reads it)."""
    x, y, z = np.asarray(axis, float) / max(1e-9, np.linalg.norm(axis)) if np.linalg.norm(axis) > 1e-9 else (0.0, 1.0, 0.0)
    s, c = math.sin(deg * RAD), math.cos(deg * RAD)
    k = 1 - c
    return np.array([[x * x * k + c, x * y * k - z * s, x * z * k + y * s, 0], [y * x * k + z * s, y * y * k + c, y * z * k - x * s, 0], [z * x * k - y * s, z * y * k + x * s, z * z * k + c, 0], [0, 0, 0, 1.0]])


def move(v):
    m = np.eye(4)
    m[:3, 3] = v
    return m


def size(v):
    return np.diag([*(v if hasattr(v, "__len__") else (v, v, v)), 1.0])


def euler(r):
    """The site's order: roll (z), then pitch (x), then heading (y)."""
    return turn((0, 1, 0), r[1]) @ turn((1, 0, 0), r[0]) @ turn((0, 0, 1), r[2])


def placed(at=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    return move(at) @ euler(rot) @ size(scale)


def ring(n, r=0.0, axis="y", start=0.0, arc=360.0):
    """The frames of n copies round an axis (each faces outward along +z; +y for a ring seen face on)."""
    full = abs(abs(arc) - 360) < 0.01
    out = []
    for i in range(n):
        a = start + arc * i / max(1, n if full else n - 1)
        out.append(turn((0, 1, 0), a) @ move((0, 0, r)) if axis == "y" else turn((0, 0, 1), -a) @ move((0, r, 0)) if axis == "z" else turn((1, 0, 0), a) @ move((0, r, 0)))
    return out


# ---------------------------------------------------------------- shapes: each returns a Blender object, ready for modifiers


def _link(ob):
    bpy.context.scene.collection.objects.link(ob)
    return ob


def mesh(name, verts, faces, cuv=None, tip=None):
    """An object from points and faces; `cuv` = a uv per face corner, `tip` = 0–1 per point (which way the colour runs)."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(int(i) for i in f) for f in faces])
    if cuv is not None:
        layer = me.uv_layers.new(name="uv")
        layer.data.foreach_set("uv", np.asarray(cuv, np.float32).reshape(-1))
    if tip is not None:
        a = me.attributes.new("tip", "FLOAT", "POINT")
        a.data.foreach_set("value", np.asarray(tip, np.float32).reshape(-1))
    me.validate(clean_customdata=False)
    return _link(bpy.data.objects.new(name, me))


def grid(rows, closed_u=False, name="grid", uv=None, tip=None, close_v=False):
    """Rows of points → quads with shared vertices; the seam of a closed row is only in the uv."""
    rows = np.asarray(rows, float)
    h, w = rows.shape[:2]
    faces, cuv = [], []
    cols = w if closed_u else w - 1
    lines = h if close_v else h - 1
    if uv is None:
        du = np.linalg.norm(np.diff(np.concatenate([rows, rows[:, :1]], 1) if closed_u else rows, axis=1), axis=2)
        dv = np.linalg.norm(np.diff(np.concatenate([rows, rows[:1]], 0) if close_v else rows, axis=0), axis=2)
        us = np.concatenate([[0], np.cumsum(du.max(0))])
        vs = np.concatenate([[0], np.cumsum(dv.mean(1))])
    else:
        us, vs = uv
    for j in range(lines):
        for i in range(cols):
            i1, j1 = (i + 1) % w, (j + 1) % h
            faces.append((j * w + i, j * w + i1, j1 * w + i1, j1 * w + i))
            cuv += [(us[i], vs[j]), (us[i + 1], vs[j]), (us[i + 1], vs[j + 1]), (us[i], vs[j + 1])]
    if tip is None:
        tip = np.repeat(np.linspace(0, 1, h), w)
    return mesh(name, rows.reshape(-1, 3), faces, cuv, tip)


def sheet(fn, nu=16, nv=16, name="sheet", tip=None):
    """A sheet: fn(u, v) → (x, y, z), u and v 0–1. Its front is where u × v points. Give `add` its thickness (`sheet=`).
    tip(u, v) → 0–1: how far its paint has gone toward the material's second colour (default: along v)."""
    at = [[(i / nu, j / nv) for i in range(nu + 1)] for j in range(nv + 1)]
    return grid([[fn(*q) for q in row] for row in at], name=name, tip=None if tip is None else np.array([clamp(tip(*q)) for row in at for q in row]))


def fillet(pts, r, n=4, closed=False):
    """A polyline with its corners rounded by radius r (a number, or one per point; 0 keeps a corner sharp)."""
    pts = [np.asarray(p, float) for p in pts]
    m = len(pts)
    out = []
    for i, p in enumerate(pts):
        q = r[i] if hasattr(r, "__len__") else r
        if q <= 0 or (not closed and i in (0, m - 1)):
            out.append(p)
            continue
        a, b = pts[i - 1] - p, pts[(i + 1) % m] - p
        la, lb = np.linalg.norm(a), np.linalg.norm(b)
        if la < 1e-9 or lb < 1e-9:
            out.append(p)
            continue
        a, b = a / la, b / lb
        ang = math.acos(clamp(float(a @ b), -1, 1))
        if ang > math.pi - 0.03 or ang < 0.02:
            out.append(p)
            continue
        d = min(q / math.tan(ang / 2), la * 0.49, lb * 0.49)
        rr = d * math.tan(ang / 2)
        c = p + (a + b) / np.linalg.norm(a + b) * (rr / math.sin(ang / 2))
        s, e = p + a * d - c, p + b * d - c
        w = math.acos(clamp(float(s @ e) / (np.linalg.norm(s) * np.linalg.norm(e)), -1, 1))
        for k in range(n + 1):
            t = k / n
            out.append(c + (s * math.sin((1 - t) * w) + e * math.sin(t * w)) / math.sin(w) if w > 1e-4 else c + s * (1 - t) + e * t)
    return out


def curve(pts, n=8, closed=False):
    """A smooth line through the points (Catmull–Rom), n steps between each two."""
    p = [np.asarray(q, float) for q in pts]
    m = len(p)
    at = (lambda i: p[i % m]) if closed else (lambda i: p[min(m - 1, max(0, i))])
    out = []
    for i in range(m if closed else m - 1):
        a, b, c, d = at(i - 1), at(i), at(i + 1), at(i + 2)
        for s in range(n):
            t = s / n
            out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
    if not closed:
        out.append(p[-1])
    return out


def lathe(profile, seg=48, arc=360.0, name="lathe", tip=None):
    """A solid of revolution about y from its outline [(radius, height)…], bottom to top (outside on the right)."""
    prof = [np.asarray(p, float) for p in profile]
    full = abs(arc - 360) < 1e-6
    cols = seg if full else seg + 1
    verts, idx = [], []
    for r, y in prof:
        if r < 1e-6:
            idx.append([len(verts)] * (seg + 1))
            verts.append((0, y, 0))
        else:
            base = len(verts)
            for i in range(cols):
                a = i / seg * arc * RAD
                verts.append((math.sin(a) * r, y, math.cos(a) * r))
            idx.append([base + (i % cols) for i in range(seg + 1)])
    ln = np.concatenate([[0], np.cumsum([np.linalg.norm(prof[i + 1] - prof[i]) for i in range(len(prof) - 1)])])
    rmax = max(p[0] for p in prof)
    us = [i / seg * arc * RAD * rmax for i in range(seg + 1)]
    faces, cuv = [], []
    for j in range(len(prof) - 1):
        for i in range(seg):
            f = [(idx[j][i], us[i], ln[j]), (idx[j][i + 1], us[i + 1], ln[j]), (idx[j + 1][i + 1], us[i + 1], ln[j + 1]), (idx[j + 1][i], us[i], ln[j + 1])]
            keep = [f[k] for k in range(4) if f[k][0] != f[k - 1][0]]
            if len(keep) >= 3:
                faces.append([q[0] for q in keep])
                cuv += [(q[1], q[2]) for q in keep]
    ys = [v[1] for v in verts]
    lo, hi = min(ys), max(ys)
    return mesh(name, verts, faces, cuv, [(y - lo) / max(1e-6, hi - lo) for y in ys] if tip is None else [tip(v) for v in verts])


def tube(path, r=0.05, seg=12, closed=False, caps=True, name="tube", flat=None, roll=0.0):
    """A tube along a line of points; r = a number, or r(t). `flat` = (width, height) factors of an oval section."""
    p = np.asarray(path, float)
    n = len(p)
    R = [r(i / max(1, n - 1)) if callable(r) else r for i in range(n)]
    d = np.array([p[(i + 1) % n if closed else min(n - 1, i + 1)] - p[(i - 1) % n if closed else max(0, i - 1)] for i in range(n)])
    d /= np.maximum(1e-9, np.linalg.norm(d, axis=1))[:, None]
    side = np.cross((0, 1, 0) if abs(d[0][1]) < 0.9 else (1, 0, 0), d[0])
    side /= np.linalg.norm(side)
    sides = []
    for i in range(n):
        side = side - d[i] * (side @ d[i])
        side /= max(1e-9, np.linalg.norm(side))
        sides.append(side.copy())
    if closed:  # spread the twist left over at the seam along the whole ring
        s1 = sides[-1] - d[0] * (sides[-1] @ d[0])
        s1 /= np.linalg.norm(s1)
        off = math.atan2(float(np.cross(s1, sides[0]) @ d[0]), float(s1 @ sides[0]))
    else:
        off = 0.0
    fx, fy = flat or (1, 1)

    def at(i, radius, lift=0.0):
        a0 = roll + off * i / max(1, n)
        up = np.cross(d[i], sides[i])
        out = []
        for k in range(seg):
            a = k / seg * TAU + a0
            out.append(p[i] + d[i] * lift + (sides[i] * math.cos(a) * fx + up * math.sin(a) * fy) * radius)
        return out

    rows, tip = [], []
    if caps and not closed:
        for k in (0.98, 0.8, 0.45):
            rows.append(at(0, R[0] * math.sqrt(max(0.0, 1 - k * k)) if k < 0.98 else R[0] * 0.08, -R[0] * k))
            tip.append(0.0)
    for i in range(n):
        rows.append(at(i, R[i]))
        tip.append(i / max(1, n - 1))
    if caps and not closed:
        for k in (0.45, 0.8, 0.98):
            rows.append(at(n - 1, R[-1] * math.sqrt(max(0.0, 1 - k * k)) if k < 0.98 else R[-1] * 0.08, R[-1] * k))
            tip.append(1.0)
    ob = grid(rows, closed_u=True, name=name, tip=np.repeat(tip, seg), close_v=closed)
    if caps and not closed:
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(ob.data)
        bm.free()
    return ob


def sphere(r=0.5, seg=40, rings=24, name="sphere", y0=-1.0, y1=1.0):
    """A ball (or the slice of it between the heights y0 and y1, in radii)."""
    a0, a1 = math.acos(clamp(-y0, -1, 1)), math.acos(clamp(-y1, -1, 1))
    prof = [(r * math.sin(lerp(a0, a1, j / rings)), -r * math.cos(lerp(a0, a1, j / rings))) for j in range(rings + 1)]
    return lathe([(0 if q[0] < 1e-6 else q[0], q[1]) for q in prof], seg, name=name)


def torus(R=0.5, r=0.05, seg=48, side=14, arc=360.0, name="torus"):
    """A ring lying flat (its axis is y)."""
    n = seg
    pts = [(math.sin(i / n * arc * RAD) * R, 0, math.cos(i / n * arc * RAD) * R) for i in range(n if abs(arc - 360) < 1e-6 else n + 1)]
    return tube(pts, r, side, closed=abs(arc - 360) < 1e-6, name=name)


def _from_bm(bm, name):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return _link(bpy.data.objects.new(name, me))


def box(w, h, d, bevel=0.02, seg=3, name="box"):
    """A box with rounded edges, centred on the origin."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=(w, h, d), verts=bm.verts)
    b = min(bevel, w * 0.49, h * 0.49, d * 0.49)
    if b > 1e-5:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=b, offset_type="OFFSET", segments=seg, profile=0.5, affect="EDGES", clamp_overlap=True)
    ob = _from_bm(bm, name)
    ob["hard"] = 1
    return ob


def extrude(outlines, depth=0.1, bevel=0.01, seg=3, name="extrude"):
    """Flat outlines [(x, y)…] (one, or several: those inside another are holes) given depth along z, their edges rounded."""
    if not hasattr(outlines[0][0], "__len__"):
        outlines = [outlines]
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "2D"
    cu.fill_mode = "BOTH"
    b = min(bevel, depth * 0.49)
    cu.extrude = max(0.0, depth / 2 - b)
    cu.bevel_depth = b
    cu.bevel_resolution = max(0, seg - 1)
    cu.offset = -b
    for o in outlines:
        sp = cu.splines.new("POLY")
        sp.points.add(len(o) - 1)
        for q, c in zip(sp.points, o):
            q.co = (float(c[0]), float(c[1]), 0, 1)
        sp.use_cyclic_u = True
    ob = _link(bpy.data.objects.new(name, cu))
    return _solid(ob, name)


def text(s, size=0.2, depth=0.02, bevel=0.004, font=None, align="CENTER", name="text", seg=2, space=1.0):
    """Letters standing on the x axis, facing +z."""
    cu = bpy.data.curves.new(name, "FONT")
    cu.body = s
    cu.size = size
    cu.align_x = align
    cu.align_y = "CENTER"
    cu.extrude = max(0.0, depth / 2 - bevel)
    cu.bevel_depth = bevel
    cu.bevel_resolution = max(0, seg - 1)
    cu.space_character = space
    cu.resolution_u = 6
    if font:
        cu.font = bpy.data.fonts.load(font)
    return _solid(_link(bpy.data.objects.new(name, cu)), name)


def _solid(ob, name):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.name = name
    ob = _link(bpy.data.objects.new(name, me))
    ob["hard"] = 1
    return ob


def modify(ob, kind, **kw):
    """Any Blender modifier: modify(ob, "BEVEL", width=0.01, segments=3)."""
    m = ob.modifiers.new(kind.lower(), kind)
    for k, v in kw.items():
        setattr(m, k, v)
    return ob


def subsurf(ob, levels=1):
    return modify(ob, "SUBSURF", levels=levels, render_levels=levels)


def cut(ob, other, op="DIFFERENCE"):
    """A boolean with another object, which is used up."""
    modify(ob, "BOOLEAN", operation=op, object=other, solver="EXACT")
    bake_down(ob)
    bpy.data.objects.remove(other)
    return ob


def dice(ob, step, axes="xy"):
    """Cut a mesh along a square grid: a large flat face has no points inside it, and light is kept in points.
    For boards and walls that a lamp, a tube, a shadow draws on."""
    bake_down(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    for ax in axes:
        k = "xyz".index(ax)
        at = [v.co[k] for v in bm.verts]
        lo, hi = min(at), max(at)
        n = max(1, round((hi - lo) / step))
        no = [0.0, 0.0, 0.0]
        no[k] = 1.0
        for i in range(1, n):
            co = [0.0, 0.0, 0.0]
            co[k] = lo + (hi - lo) * i / n
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=step * 0.02, plane_co=co, plane_no=no)
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def bake_down(ob):
    """Apply every modifier: the object is its finished mesh from here on."""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    ob.modifiers.clear()
    ob.data = me
    return ob


def points(ob):
    """The mesh's points as an array to change and give back to `put`."""
    a = np.empty(len(ob.data.vertices) * 3, np.float64)
    ob.data.vertices.foreach_get("co", a)
    return a.reshape(-1, 3)


def put(ob, p):
    ob.data.vertices.foreach_set("co", np.asarray(p, np.float32).reshape(-1))
    ob.data.update()
    return ob


def bend(ob, fn):
    """Move every point: fn(x, y, z) → (x, y, z)."""
    return put(ob, [fn(*q) for q in points(ob)])


def normals(ob):
    ob.data.update()
    a = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.vertices.foreach_get("normal", a)
    return a.reshape(-1, 3).astype(float)


def rough(ob, amount=0.01, scale=3.0, octaves=4, seed=0, along=None):
    """Push the surface in and out by noise (along its normals, or one way): dents, stone, a hand-made edge."""
    n = normals(ob) if along is None else np.broadcast_to(along, points(ob).shape)
    o = Vector((seed * 7.13, seed * 3.7, seed * 11.9))
    p = points(ob)
    d = [noise.fractal(Vector(q) * scale + o, 1.0, 2.0, octaves) for q in p]
    return put(ob, p + n * (np.asarray(d) * amount)[:, None])


def join(*obs):
    """Several objects made of the same thing as one."""
    vs, fs, uv, tips, base, any_uv = [], [], [], [], 0, all(o.data.uv_layers for o in obs)
    for o in obs:
        bake_down(o)
        m = np.array(o.matrix_world)
        p = points(o)
        vs.append((m[:3, :3] @ p.T).T + m[:3, 3])
        flip = np.linalg.det(m[:3, :3]) < 0
        for f in o.data.polygons:
            ix = [base + i for i in f.vertices]
            fs.append(ix[::-1] if flip else ix)
            if any_uv:
                q = [tuple(o.data.uv_layers.active.data[li].uv) for li in f.loop_indices]
                uv += q[::-1] if flip else q
        t = o.data.attributes.get("tip")
        a = np.zeros(len(p), np.float32)
        if t:
            t.data.foreach_get("value", a)
        tips.append(a)
        base += len(p)
    hard = any(o.get("hard") for o in obs)
    for o in obs:
        bpy.data.objects.remove(o)
    ob = mesh("join", np.concatenate(vs), fs, uv if any_uv else None, np.concatenate(tips))
    if hard:
        ob["hard"] = 1
    return ob


def place(ob, at=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    """Move the points themselves (an object to be joined, or cut with)."""
    m = placed(at, rot, scale)
    p = points(ob)
    put(ob, (m[:3, :3] @ p.T).T + m[:3, 3])
    if np.linalg.det(m[:3, :3]) < 0:
        ob.data.flip_normals()
    return ob


# ---------------------------------------------------------------- the model


def rig_of(ident):
    r = subprocess.run(["node", os.path.join(HERE, "rig.cjs"), ident], capture_output=True, text=True, cwd=ROOT)
    if r.returncode:
        raise SystemExit(f"rig.cjs: {r.stderr.strip() or r.stdout.strip()}")
    return json.loads(r.stdout)


def _light_tool():
    """light.c, compiled once per version of it."""
    src = os.path.join(HERE, "light.c")
    tag = hashlib.sha256(open(src, "rb").read()).hexdigest()[:12]
    exe = os.path.join(tempfile.gettempdir(), f"livelyrics-light-{tag}")
    if not os.path.exists(exe):
        tmp = f"{exe}.{os.getpid()}"
        subprocess.run(["cc", "-O3", "-march=native", "-ffast-math", "-o", tmp, src, "-lpthread", "-lm"], check=True)
        os.replace(tmp, exe)
    return exe


MOVE = {"kind": "sway", "amount": 1, "axis": [0, 0, 1], "period": 9, "at": [0, 0, 0], "rot": [0, 0, 0], "scale": 1, "from": 1, "stagger": 0, "begin": 0, "end": 1}


def _moves(ms):
    out = []
    for m in [ms] if isinstance(ms, dict) else (ms or []):
        k = {**MOVE, **m}
        if "amount" not in m:
            k["amount"] = {"spin": 1, "sway": 4, "bob": 1, "open": 1, "song": 1, "beat": 0.04}[k["kind"]]
        if "axis" not in m:
            k["axis"] = [0, 0, 1] if k["kind"] == "sway" else [0, 1, 0]
        if "at" not in m and k["kind"] == "bob":
            k["at"] = [0, 0.05, 0]
        out.append(k)
    return out


def _moved(ms, copy, open_):
    """pose.ts `moved`, at the first moment of the song's own clock and half way through the song."""
    m = np.eye(4)
    for v in ms:
        if v["kind"] in ("open", "song"):
            x = open_ if v["kind"] == "open" else 0.5
            way = clamp((x - v["begin"]) / (v["end"] - v["begin"]))
            own = clamp(way * (1 + v["stagger"]) - copy * v["stagger"])
            k = (own if v["kind"] == "song" else ease(own)) * v["amount"]
            s = max(lerp(v["from"], v["scale"], abs(k)), 0.001)
            m = m @ move(np.asarray(v["at"], float) * k) @ euler([q * k for q in v["rot"]]) @ size(s)
    return m


class Model:
    """One subject. `skins` say how a material's surface looks close up (see README.md)."""

    def __init__(self, ident, seed=7):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        random.seed(seed)
        self.id = ident
        self.t0 = time.time()
        self.rig = rig_of(ident)
        self.items = []
        self.skins = {}
        self.soft = {}
        self.sparks = {}
        self.groups = {}
        for g in self.rig["groups"]:
            up = self.groups[g["parent"]]["rest"] if g["parent"] else np.eye(4)
            self.groups[g["id"]] = {**g, "rest": up @ placed(g["at"], g["rot"]), "index": len(self.groups)}

    def skin(self, mat, **kw):
        if mat not in self.rig["materials"]:
            raise SystemExit(f"{self.id}: no material '{mat}' in the library entry")
        # (what only matters while the light is worked out stays out of the file)
        self.soft[mat] = kw.pop("soft", 0.0)
        self.skins[mat] = kw

    def shines(self, mat, lamp=0, power=2.0, ball=0.0):
        """What is made of `mat` (a neon tube, a flame, a screen) throws light on what stands near it, in the colour
        and with the beat of the library entry's lamp number `lamp`. `ball` = how much of that lamp's own small ball
        of light is kept beside it (without `shines`, the ball is all there is)."""
        if self.rig["materials"][mat]["kind"] != "glow" or lamp >= len(self.rig["lights"]):
            raise SystemExit(f"{self.id}: '{mat}' cannot shine: it needs the kind glow and one of the entry's {len(self.rig['lights'])} lamps")
        self.sparks[mat] = (lamp, power, ball)

    def add(self, ob, mat, group=None, at=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), frame=None, sheet=0.0, taper=0.6, moves=None, copy=0.0, aside=False, printed=True, smooth=38.0, tip=None, uv=None, morph=None, dense=1.0):
        """Hang a finished object on the rig.

        sheet   thickness of an open surface (petal, paper, cloth): it gets two sides and an edge, and light comes through
        taper   how much of that thickness is gone where the sheet ends (0 = cut board, 0.6 paper, 0.8 a petal)
        moves   the object's own moves, about its own origin and axes (as in the library), `copy` 0–1 = its place among its kind
        aside   company for the subject: not framed, throws no shadow on it · printed=False: left out of 看板 (a silhouette)
        smooth  faces meeting at more than this many degrees keep a hard edge
        tip     fn(x, y, z) → 0–1 in the object's own space (default: the shape's own, else its height)
        uv      "box" to lay the pattern on from its sides instead of the shape's own uv
        morph   a second object of the same mesh: what this one becomes when the chorus opens (dict: ob, begin, end)
        frame   a 4 × 4 used instead of at / rot / scale
        dense   how readily vertices are added where light changes (0 = never)
        """
        if mat not in self.rig["materials"]:
            raise SystemExit(f"{self.id}: no material '{mat}' in the library entry (it has {', '.join(self.rig['materials'])})")
        if group is not None and group not in self.groups:
            raise SystemExit(f"{self.id}: no group '{group}' in the library entry")
        m = np.asarray(frame, float) if frame is not None else placed(at, rot, scale)
        self.items.append(dict(ob=ob, mat=mat, group=group, m=m, sheet=sheet, taper=taper, moves=_moves(moves), copy=copy, aside=aside, printed=printed, smooth=smooth, tip=tip, uv=uv, morph=morph, dense=dense))
        return ob

    # ---- out of Blender

    def _read(self, ob, smooth, uv_mode, tip, like=None):
        dg = bpy.context.evaluated_depsgraph_get()
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        me.shade_smooth()
        me.set_sharp_from_angle(angle=smooth * RAD)
        if ob.get("hard"):
            # flat faces stay flat and the bevels carry the turn
            t = _link(bpy.data.objects.new("t", me))
            w = t.modifiers.new("w", "WEIGHTED_NORMAL")
            w.keep_sharp = True
            w.weight = 50
            dg = bpy.context.evaluated_depsgraph_get()
            me2 = bpy.data.meshes.new_from_object(t.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
            bpy.data.objects.remove(t)
            me = me2
        me.calc_loop_triangles()
        nv, nl, nt = len(me.vertices), len(me.loops), len(me.loop_triangles)
        co, cn, lv, tl = np.empty(nv * 3, np.float32), np.empty(nl * 3, np.float32), np.empty(nl, np.int32), np.empty(nt * 3, np.int32)
        me.vertices.foreach_get("co", co)
        me.corner_normals.foreach_get("vector", cn)
        me.loops.foreach_get("vertex_index", lv)
        me.loop_triangles.foreach_get("loops", tl)
        co, cn = co.reshape(-1, 3).astype(float), cn.reshape(-1, 3).astype(float)
        dead = np.linalg.norm(cn, axis=1) < 0.5
        if dead.any():
            # a sliver without an area has no normal of its own: it takes that of the faces round its point
            v3 = lv[tl].reshape(-1, 3)
            fn, vn = np.cross(co[v3[:, 1]] - co[v3[:, 0]], co[v3[:, 2]] - co[v3[:, 0]]), np.zeros_like(co)
            for k in range(3):
                np.add.at(vn, v3[:, k], fn)
            ln = np.linalg.norm(vn, axis=1)
            vn = np.where(ln[:, None] > 1e-12, vn / np.maximum(ln, 1e-12)[:, None], [0.0, 1.0, 0.0])
            cn[dead] = vn[lv[dead]]
            print(f"  {self.id}: {int(dead.sum())} corners of '{ob.name}' belong to slivers: they took their neighbours' normal")
        if uv_mode == "none":
            uv = np.zeros((nl, 2))
        elif me.uv_layers and uv_mode != "box":
            uv = np.empty(nl * 2, np.float32)
            me.uv_layers.active.data.foreach_get("uv", uv)
            uv = uv.reshape(-1, 2).astype(float)
        else:
            fn = np.empty(len(me.polygons) * 3, np.float32)
            me.polygons.foreach_get("normal", fn)
            fn = fn.reshape(-1, 3)
            ls, lt = np.empty(len(me.polygons), np.int32), np.empty(len(me.polygons), np.int32)
            me.polygons.foreach_get("loop_start", ls)
            me.polygons.foreach_get("loop_total", lt)
            ax = np.repeat(np.abs(fn).argmax(1), lt)
            q = co[lv]
            uv = np.where((ax == 0)[:, None], q[:, [2, 1]], np.where((ax == 1)[:, None], q[:, [0, 2]], q[:, [0, 1]]))
        a = me.attributes.get("tip")
        if tip is not None:
            t = np.array([tip(*q) for q in co])
        elif a is not None and a.domain == "POINT":
            t = np.empty(nv, np.float32)
            a.data.foreach_get("value", t)
        else:
            t = (co[:, 1] - co[:, 1].min()) / max(1e-6, np.ptp(co[:, 1]))
        if like is not None:  # the other shape of a morph: the same corners, wherever they are now
            pick, tri = like["pick"], like["tri"]
            if nl != like["loops"]:
                raise SystemExit(f"{self.id}: a morph must be the same mesh ({like['loops']} / {nl} corners)")
            bpy.data.meshes.remove(me)
            return dict(p=co[lv[pick]], n=cn[pick], uv=like["uv"], t=like["t"], tri=tri)
        # one vertex per point, normal and place on the pattern
        key = np.concatenate([lv[:, None], np.round(cn * 512).astype(np.int64), np.round(uv * 20000).astype(np.int64)], 1)
        _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        order = np.argsort(first)  # keep Blender's order: neighbours stay neighbours
        rank = np.empty_like(order)
        rank[order] = np.arange(len(order))
        first = first[order]
        tri = rank[inv.reshape(-1)][tl].reshape(-1, 3)
        bpy.data.meshes.remove(me)
        return dict(p=co[lv[first]], n=cn[first], uv=uv[first], t=np.clip(t[lv[first]], 0, 1), tri=tri, pick=first, loops=nl)

    def _collect(self):
        mats = list(self.rig["materials"])
        cols = {k: [] for k in ("p", "n", "p2", "n2", "uv", "t", "mat", "node", "pair", "rho", "tau", "who", "dense")}
        nodes, buckets, tris, base = [], {}, [], 0
        for it in self.items:
            kind = self.rig["materials"][it["mat"]]["kind"]
            glass = kind == "glass"
            # (what has no pattern needs no place on one: no seams, a fifth fewer vertices)
            plain = self.skins.get(it["mat"], {}).get("detail", "none") == "none" and not it["morph"]
            a = self._read(it["ob"], it["smooth"], "none" if plain else it["uv"], it["tip"])
            b = self._read(it["morph"]["ob"], it["smooth"], it["uv"], it["tip"], like=a) if it["morph"] else a
            up = self.groups[it["group"]]["rest"] if it["group"] else np.eye(4)
            own = up @ it["m"]
            nm = np.linalg.inv(own[:3, :3])
            flip = np.linalg.det(own[:3, :3]) < 0

            def world(s):
                n = s["n"] @ nm
                return (own[:3, :3] @ s["p"].T).T + own[:3, 3], n / np.maximum(1e-9, np.linalg.norm(n, axis=1))[:, None]

            (p, n), (p2, n2) = world(a), world(b)
            tri = a["tri"][:, ::-1] if flip else a["tri"]
            uv, t = a["uv"] * np.cbrt(abs(np.linalg.det(own[:3, :3]))), a["t"]
            if it["sheet"] and not plain:
                # (no two petals are cut from the same place of the pattern)
                sc = self.skins.get(it["mat"], {}).get("scale", 1.0)
                uv = uv + [((len(cols["p"]) * 0.618034) % 1) * (sc[0] if hasattr(sc, "__len__") else sc), 0]
            m = len(p)
            pair = np.full(m, -1)
            through = 0.0
            if it["sheet"]:
                k = it["sheet"] / 2
                through = self.skins.get(it["mat"], {}).get("through", 0.42 if kind == "paper" else 0.25 if kind == "cloth" else 0.0)
                ed = np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]])
                pos = np.unique(np.round(p * 1e5).astype(np.int64), axis=0, return_inverse=True)[1].reshape(-1)
                q = np.sort(pos[ed], 1)
                _, ix, cnt = np.unique(q, axis=0, return_index=True, return_counts=True)
                rim = ed[ix[cnt == 1]]  # one triangle only: the sheet ends here, wound as that triangle is
                if it["taper"] and len(rim):
                    # it thins out toward where it ends: a petal's rim, a worn sheet's edge
                    kd = KDTree(len(np.unique(rim)))
                    for i in np.unique(rim):
                        kd.insert(Vector(p[i]), int(i))
                    kd.balance()
                    away = np.array([kd.find(Vector(q))[2] for q in p])
                    k = (k * (1 - it["taper"] * (1 - np.clip(away / max(1e-6, it["sheet"] * 9), 0, 1) ** 0.7)))[:, None]
                else:
                    k = np.full((m, 1), k)
                P = [p + n * k, p - n * k]
                P2 = [p2 + n2 * k, p2 - n2 * k]
                N, N2, T, UV = [n, -n], [n2, -n2], [t, t], [uv, uv]
                F = [tri, tri[:, ::-1] + m]
                pair = np.concatenate([np.arange(m) + m, np.arange(m)])
                if len(rim):
                    ends = np.unique(rim)
                    at = {int(e): i for i, e in enumerate(ends)}

                    def outward(pp, nn):
                        o = np.zeros((len(ends), 3))
                        for i, j in rim:
                            c = np.cross(pp[j] - pp[i], (nn[i] + nn[j]) / 2)
                            o[at[int(i)]] += c
                            o[at[int(j)]] += c
                        return o / np.maximum(1e-9, np.linalg.norm(o, axis=1))[:, None]

                    o1, o2 = outward(p, n), outward(p2, n2)
                    r = len(ends)
                    # the edge is round: its light turns from one face to the other
                    for s in (1, -1):
                        P.append(p[ends] + n[ends] * k[ends] * s)
                        P2.append(p2[ends] + n2[ends] * k[ends] * s)
                        q = o1 + n[ends] * 0.55 * s
                        N.append(q / np.linalg.norm(q, axis=1)[:, None])
                        q = o2 + n2[ends] * 0.55 * s
                        N2.append(q / np.linalg.norm(q, axis=1)[:, None])
                        T.append(t[ends])
                        UV.append(uv[ends])
                    i = np.array([at[int(e)] for e in rim[:, 0]]) + 2 * m
                    j = np.array([at[int(e)] for e in rim[:, 1]]) + 2 * m
                    F.append(np.concatenate([np.stack([i, i + r, j], 1), np.stack([j, i + r, j + r], 1)]))
                    pair = np.concatenate([pair, np.full(2 * r, -1)])
                p, n, p2, n2, t, uv, tri = map(np.concatenate, (P, N, P2, N2, T, UV, F))
                m = len(p)
            solo = bool(it["moves"] or it["morph"])
            key = ("solo", len(nodes)) if solo else (it["group"], glass, it["aside"], it["printed"])
            if key not in buckets:
                rest = own.copy()
                for c in range(3):
                    rest[:3, c] /= max(1e-9, np.linalg.norm(rest[:3, c]))
                if np.linalg.det(rest[:3, :3]) < 0:
                    rest[:3, 0] *= -1
                buckets[key] = len(nodes)
                nodes.append(dict(group=it["group"], moves=it["moves"], rest=rest if solo else up, copy=it["copy"], glass=glass, aside=it["aside"], printed=it["printed"], morph={k: v for k, v in it["morph"].items() if k != "ob"} if it["morph"] else None, tri=[]))
            ni = buckets[key]
            nodes[ni]["tri"].append(tri + base)
            g = 0.5  # paint in the middle of the scale: what a bounce keeps of its light
            for k, v in dict(p=p, n=n, p2=p2, n2=n2, uv=uv, t=t, mat=np.full(m, mats.index(it["mat"])), node=np.full(m, ni), pair=np.where(pair >= 0, pair + base, -1), rho=np.where(pair >= 0, g * (1 - through), g), tau=np.where(pair >= 0, g * through, 0.0), who=np.full(m, 2 if it["aside"] else 1), dense=np.full(m, 0.0 if it["sheet"] or glass else it["dense"])).items():
                cols[k].append(v)
            base += m
        g = {k: np.concatenate(v) for k, v in cols.items()}
        nodes_tri = [np.concatenate(nd.pop("tri")) for nd in nodes]
        g["tri"] = np.concatenate(nodes_tri)
        g["tnode"] = np.concatenate([np.full(len(q), i) for i, q in enumerate(nodes_tri)])
        return g, nodes

    # ---- light

    def _pose(self, nodes, open_):
        gm = {}
        for k, g in self.groups.items():
            rest = g["rest"]
            own = rest @ _moved(g["move"], 0, open_) @ np.linalg.inv(rest)
            gm[k] = (gm[g["parent"]] if g["parent"] else np.eye(4)) @ own
        out = []
        for nd in nodes:
            up = gm[nd["group"]] if nd["group"] else np.eye(4)
            out.append(up @ nd["rest"] @ _moved(nd["moves"], nd["copy"], open_) @ np.linalg.inv(nd["rest"]))
        lamps = []
        for l in self.rig["lights"]:
            m = gm[l["group"]] @ self.groups[l["group"]]["rest"] if l["group"] else np.eye(4)
            lamps.append([*(m @ np.array([*l["at"], 1.0]))[:3], l.get("r", 0.05)])
        return out, lamps

    def _leaning(self, nodes):
        """Which parts turn round an axis that leans. Light is told in a part's own frame, so the shade of a floor would
        come round over their heads with them: they are lit as if they hung in the air."""

        def leans(rest, moves):
            axes = [rest[:3, :3] @ np.array(m["axis"], float) for m in moves if m["kind"] == "spin"]
            return any(abs(a[1]) < 0.985 * np.linalg.norm(a) for a in axes)

        group = {}
        for k, g in self.groups.items():
            group[k] = bool(g["parent"] and group[g["parent"]]) or leans(g["rest"], g["move"])
        return [bool(nd["group"] and group[nd["group"]]) or leans(nd["rest"], nd["moves"]) for nd in nodes]

    def _bake(self, g, nodes, open_, ndir, bounces, extra=None):
        mats = list(self.rig["materials"])
        M, lamps = self._pose(nodes, open_)
        M = np.array(M)
        p, n = (g["p"], g["n"]) if open_ < 0.5 else (g["p2"], g["n2"])
        node, rho, tau, pair, who = g["node"], g["rho"], g["tau"], g["pair"], g["who"]
        if extra is not None:
            a, b = extra[:, 0], extra[:, 1]
            q = n[a] + n[b]
            p = np.concatenate([p, (p[a] + p[b]) / 2])
            n = np.concatenate([n, q / np.maximum(1e-9, np.linalg.norm(q, axis=1))[:, None]])
            node, rho, tau, who = (np.concatenate([x, x[a]]) for x in (node, rho, tau, who))
            pair = np.concatenate([pair, np.full(len(a), -1)])
        R = M[node]
        wp = np.einsum("nij,nj->ni", R[:, :3, :3], p) + R[:, :3, 3]
        wn = np.einsum("nij,nj->ni", np.linalg.inv(R[:, :3, :3]).transpose(0, 2, 1), n)
        wn /= np.maximum(1e-9, np.linalg.norm(wn, axis=1))[:, None]
        frames = []
        for m in M:
            q = m[:3, :3] / np.maximum(1e-9, np.linalg.norm(m[:3, :3], axis=0))
            frames.append(q.T)
        kinds = [self.rig["materials"][k]["kind"] for k in mats]
        casts = np.array([0 if k in ("glass", "glow") else 1 for k in kinds])
        kind = casts[g["mat"][g["tri"][:, 0]]] * np.where(g["who"][g["tri"][:, 0]] == 2, 2, 1)
        sz = self.radius(g)
        floor = self.rig["floor"] != "none"
        sparks, balls = self._sparks(g, wp, sz, ndir)
        head = np.array([len(wp), len(g["tri"]), len(M), len(lamps), ndir, bounces, os.cpu_count() or 4, int(floor), len(sparks), 0, 0, 0], np.int32)
        flt = np.array([0.18 if floor else 0, sz * 0.0016, sz, *balls, 0, 0], np.float32)
        with tempfile.TemporaryDirectory() as d:
            with open(f"{d}/in", "wb") as f:
                for x, ty in ((head, np.int32), (flt, np.float32), (wp, np.float32), (wn, np.float32), (rho, np.float32), (tau, np.float32), (pair, np.int32), (node, np.int32), (who, np.int32), (g["tri"], np.int32), (kind, np.int32), (np.array(frames), np.float32), (np.array(self._leaning(nodes)), np.int32), (np.array(lamps).reshape(-1, 4), np.float32), (sparks, np.float32)):
                    f.write(np.ascontiguousarray(x, ty).tobytes())
            subprocess.run([_light_tool(), f"{d}/in", f"{d}/out"], check=True)
            raw = open(f"{d}/out", "rb").read()
        nv = len(wp)
        return np.frombuffer(raw, np.float32, nv * 12).reshape(nv, 12).astype(float), np.frombuffer(raw, np.uint8, nv, nv * 48)

    def _sparks(self, g, wp, sz, ndir):
        """Points spread evenly over what shines by itself, where it stands in this pose; how much of each lamp's own ball is left."""
        balls, out = [1.0, 1.0, 1.0], []
        for mat, (lamp, power, ball) in self.sparks.items():
            balls[lamp] = ball
            t = g["tri"][g["mat"][g["tri"][:, 0]] == list(self.rig["materials"]).index(mat)]
            if not len(t):
                raise SystemExit(f"{self.id}: nothing is made of '{mat}', so it cannot shine")
            a, b, c = wp[t[:, 0]], wp[t[:, 1]], wp[t[:, 2]]
            n = np.cross(b - a, c - a)
            area = np.linalg.norm(n, axis=1) / 2
            n /= np.maximum(1e-12, 2 * area)[:, None]
            m = int(clamp(area.sum() / (sz * 0.028) ** 2, 160, 1400) * (1 if ndir > 700 else 0.3))
            i = np.arange(m)
            k = np.minimum(np.searchsorted(np.cumsum(area), (i + 0.5) / m * area.sum()), len(t) - 1)
            u, v = (i * 0.7548776662466927) % 1, (i * 0.5698402909980532) % 1
            u, v = np.where(u + v > 1, 1 - u, u)[:, None], np.where(u + v > 1, 1 - v, v)[:, None]
            near = area.sum() / m / math.pi
            out.append(np.concatenate([a[k] + (b - a)[k] * u + (c - a)[k] * v, n[k], np.tile([lamp, power * near, near], (m, 1))], 1))
        return (np.concatenate(out) if out else np.empty((0, 9))), balls

    def _soften(self, g, light, p):
        """Wax, snow, marble: light that enters at one place leaves a little way off (`soft` = how far, in units).
        Half of the hall's light does, so what stands out of the surface keeps its shape; its own lamps are close and
        strong, and sink in much deeper (the glowing top of a candle)."""
        a, b, c = (p[g["tri"][:, k]] for k in range(3))
        area = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 6
        own = np.bincount(g["tri"].reshape(-1), np.repeat(area, 3), len(p))
        for mat, far in self.soft.items():
            of = g["mat"] == list(self.rig["materials"]).index(mat)
            for nd in np.unique(g["node"][of]) if far else []:
                ix = np.nonzero(of & (g["node"] == nd))[0]
                q, w, was = p[ix].astype(np.float32), own[ix].astype(np.float32), light[ix].astype(np.float32)
                for s in range(0, len(ix), 400):
                    d = np.sqrt(np.maximum(0, ((q[s : s + 400, None] - q[None]) ** 2).sum(2)))
                    for part, reach, share in ((slice(0, 9), far, 0.5), (slice(9, None), far * 2.5, 0.7)):
                        k = np.exp(-3 * d / reach) * w
                        light[ix[s : s + 400], part] = was[s : s + 400, part] * (1 - share) + share * (k @ was[:, part] / np.maximum(1e-12, k.sum(1))[:, None])
        return light

    def box(self, g):
        """The subject at rest, both shapes of what changes its own: what the stage frames and turns round."""
        own = g["who"] == 1
        q = np.concatenate([g[k][own if own.any() else slice(None)] for k in ("p", "p2")])
        return q.min(0), q.max(0)

    def radius(self, g):
        """Half its diagonal: the size the stage measures its lamps in."""
        lo, hi = self.box(g)
        return max(0.05, float(np.linalg.norm(hi - lo)) / 2)

    def _refine(self, g, nodes, budget, rounds=3, fine=0.05, ndir=320):
        """New vertices where light changes within a face (a shadow across a guitar's flat body)."""
        for _ in range(rounds):
            tri = g["tri"]
            ed = np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), 1)
            ed = np.unique(ed, axis=0)
            ln = np.linalg.norm(g["p"][ed[:, 0]] - g["p"][ed[:, 1]], axis=1)
            sz = self.radius(g)
            ok = (g["dense"][ed].min(1) > 0) & (ln > sz * 0.045)
            ed, ln = ed[ok], ln[ok]
            if not len(ed) or len(g["p"]) >= budget:
                break
            c, _ = self._bake(g, nodes, 0.0, ndir, 0, ed)
            a, b, m = c[ed[:, 0]], c[ed[:, 1]], c[len(g["p"]) :]
            off = np.abs(m - (a + b) / 2)
            err = (off[:, 0] + 0.5 * off[:, 1:9].max(1) + off[:, 9:].max(1)) * g["dense"][ed].min(1)
            long = ln > sz * 0.5  # (a long edge may hide a shadow between its middle and its ends)
            want = err > np.where(long, fine * 0.35, fine)
            left = budget - len(g["p"])
            if want.sum() > left:
                want &= err >= np.partition(err, len(err) - left)[len(err) - left]
            if not want.any():
                break
            # the same edge on both sides of a seam is split alike: no crack opens
            pos = np.unique(np.round(g["p"] * 1e5).astype(np.int64), axis=0, return_inverse=True)[1].reshape(-1)
            key = np.sort(pos[ed], 1)
            code = key[:, 0].astype(np.int64) * (pos.max() + 1) + key[:, 1]
            want = np.isin(code, np.unique(code[want]))
            g = self._split(g, ed[want])
        return g

    def _split(self, g, ed):
        base = len(g["p"])
        a, b = ed[:, 0], ed[:, 1]
        new = {}
        for k in ("p", "p2", "uv", "t"):
            new[k] = np.concatenate([g[k], (g[k][a] + g[k][b]) / 2])
        for k in ("n", "n2"):
            q = g[k][a] + g[k][b]
            new[k] = np.concatenate([g[k], q / np.maximum(1e-9, np.linalg.norm(q, axis=1))[:, None]])
        for k in ("mat", "node", "rho", "tau", "who", "dense"):
            new[k] = np.concatenate([g[k], g[k][a]])
        new["pair"] = np.concatenate([g["pair"], np.full(len(ed), -1)])
        at = {(int(x), int(y)): base + i for i, (x, y) in enumerate(ed)}
        tris, tn = [], []
        for (x, y, z), nd in zip(g["tri"].tolist(), g["tnode"].tolist()):
            m = [at.get((min(q), max(q))) for q in ((x, y), (y, z), (z, x))]
            k = sum(q is not None for q in m)
            if k == 0:
                out = [(x, y, z)]
            elif k == 3:
                out = [(x, m[0], m[2]), (m[0], y, m[1]), (m[2], m[1], z), (m[0], m[1], m[2])]
            else:
                while m[0] is None or (k == 2 and m[2] is not None and m[1] is None):  # turn it until the split edges come first
                    x, y, z = y, z, x
                    m = m[1:] + m[:1]
                out = [(x, m[0], z), (m[0], y, z)] if k == 1 else [(m[0], y, m[1]), (x, m[0], z), (m[0], m[1], z)]
            tris += out
            tn += [nd] * len(out)
        new["tri"], new["tnode"] = np.array(tris), np.array(tn)
        return new

    # ---- the file

    def finish(self, budget=60_000, ndir=1400, bounces=3, poses=None, quick=False, out=None):
        """Bake and write. `quick` = a rough light for looking at shapes. Prints what it cost."""
        g, nodes = self._collect()
        first = len(g["p"])
        if quick:
            ndir, bounces = 360, 1
            g = self._refine(g, nodes, min(budget, first + 6000), rounds=2, ndir=160)
        elif budget > first:
            g = self._refine(g, nodes, budget)
        t1 = time.time()
        opens = any(m["kind"] == "open" for nd in nodes if not nd["aside"] for m in nd["moves"]) or any(m["kind"] == "open" for q in self.groups.values() for m in q["move"]) or any(nd["morph"] for nd in nodes)
        two = opens if poses is None else poses == 2
        light = [self._bake(g, nodes, k, ndir, bounces) for k in ((0.0, 1.0) if two else (0.0,))]
        light = [(self._soften(g, l.copy(), g["p2"] if k else g["p"]), ins) for k, (l, ins) in enumerate(light)]
        t2 = time.time()
        path = self._write(g, nodes, light, out)
        used = np.bincount(g["mat"], minlength=len(self.rig["materials"]))
        print(
            f"{self.id}: {len(g['p'])} vertices ({first} from Blender), {len(g['tri'])} triangles, {len(nodes)} nodes, {len(light)} pose(s), {os.path.getsize(path) / 1024:.0f} KB; "
            f"{sum(int(l[1].sum()) for l in light)} vertices inside other parts; shapes {t1 - self.t0:.0f} s, light {t2 - t1:.0f} s"
        )
        idle = [m for m, k in zip(self.rig["materials"], used) if not k]
        if idle:
            print(f"  not used: {', '.join(idle)}")
        return path

    def _write(self, g, nodes, light, out):
        # nodes one after the other, glass last; vertices in the order they are used
        rank = sorted(range(len(nodes)), key=lambda i: (nodes[i]["glass"], i))
        tri = np.concatenate([g["tri"][g["tnode"] == i] for i in rank])
        counts = [int((g["tnode"] == i).sum()) for i in rank]
        used, inv = np.unique(tri, return_inverse=True)
        tri = inv.reshape(-1, 3)
        nv = len(used)
        P = [g["p"][used], g["p2"][used]]
        N = [g["n"][used], g["n2"][used]]
        L = [l[0][used] for l in light]
        lo = np.minimum(P[0].min(0), P[1].min(0))
        step = float((np.maximum(P[0].max(0), P[1].max(0)) - lo).max()) / 32767
        uv = g["uv"][used]
        # (a pattern repeats every unit: whole steps may be taken off without moving it)
        ulo = np.floor(uv.min(0))
        ustep = float(max((uv - ulo).max(), 1e-6)) / 65535
        nl = len(self.rig["lights"])
        lmax = [max(1e-6, max(float(l[:, 9 + i].max()) for l in L)) for i in range(nl)]
        streams = []

        def wide(x):
            """16-bit numbers: the step from one to the next, small ones small, low bytes and high bytes apart."""
            x = np.asarray(x, np.int64)
            d = np.diff(x, prepend=0).astype(np.int16).astype(np.int32)
            z = ((d << 1) ^ (d >> 15)) & 0xFFFF
            streams.append((z & 255).astype(np.uint8).tobytes() + (z >> 8).astype(np.uint8).tobytes())

        def narrow(x):
            d = np.diff(np.asarray(x, np.int64), prepend=0).astype(np.int8).astype(np.int32)
            streams.append((((d << 1) ^ (d >> 7)) & 0xFF).astype(np.uint8).tobytes())

        def octa(n):
            q = n / np.abs(n).sum(1)[:, None]
            f = np.where(q[:, 2:3] < 0, (1 - np.abs(q[:, [1, 0]])) * np.where(q[:, :2] >= 0, 1, -1), q[:, :2])
            return np.round(f * 2047).astype(int)

        def answer(l):
            c0 = np.maximum(l[:, 0], 0)
            wide(np.round(np.sqrt(np.clip(c0 / 1.25, 0, 1)) * 4095))
            r = l[:, 1:9] / np.maximum(c0, 1e-4)[:, None] / 2.3
            for i in range(8):
                narrow(np.round(np.clip(r[:, i], -1, 1) * 127))
            for i in range(nl):
                narrow(np.round(np.sqrt(np.clip(l[:, 9 + i] / lmax[i], 0, 1)) * 255))

        q0 = np.round((P[0] - lo) / step).astype(int)
        o0 = octa(N[0])
        for k in range(3):
            wide(q0[:, k])
        for k in range(2):
            wide(o0[:, k])
        for k in range(2):
            wide(np.round((uv[:, k] - ulo[k]) / ustep))
        narrow(g["mat"][used])
        narrow(np.round(g["t"][used] * 255))
        answer(L[0])
        if len(light) > 1:
            q1, o1 = np.round((P[1] - lo) / step).astype(int), octa(N[1])
            for k in range(3):
                wide(q1[:, k] - q0[:, k])
            for k in range(2):
                wide(o1[:, k] - o0[:, k])
            answer(L[1])
        d = np.diff(tri.reshape(-1), prepend=0).astype(np.int64)
        z = (d << 1) ^ (d >> 63)
        streams.append(b"".join(((z >> s) & 255).astype(np.uint8).tobytes() for s in (0, 8, 16)))

        low, high = self.box(g)
        r4 = lambda a: [round(float(x), 4) for x in np.asarray(a).reshape(-1)]
        mats = list(self.rig["materials"])
        head_nodes, at = [], 0
        for i, c in zip(rank, counts):
            nd = nodes[i]
            vs = used[np.unique(tri[at : at + c])]
            k = 14 if nd["moves"] else 42
            far = np.union1d(_hull(g["p"][vs], k), _hull(g["p2"][vs], k)) if nd["morph"] is not None else _hull(g["p"][vs], k)
            h = dict(g=nd["group"], r=r4(nd["rest"].T), f=at * 3, n=c * 3, h=r4(g["p"][vs][far]))
            if nd["moves"]:
                h["m"] = nd["moves"]
            if nd["copy"]:
                h["c"] = round(float(nd["copy"]), 4)
            if nd["morph"] is not None:
                h["o"] = nd["morph"]
                h["h2"] = r4(g["p2"][vs][far])
            for name, on in (("gl", nd["glass"]), ("as", nd["aside"]), ("np", not nd["printed"])):
                if on:
                    h[name] = 1
            head_nodes.append(h)
            at += c
        head = dict(
            v=1, id=self.id, nv=nv, ni=len(tri) * 3, poses=len(light), p0=r4(lo), ps=step, u0=[0, 0], us=ustep, l=[round(x, 5) for x in lmax],
            min=r4(low), max=r4(high), mats=mats, groups=list(self.groups), skins=self.skins, nodes=head_nodes,
        )
        text = json.dumps(head, separators=(",", ":"), ensure_ascii=False).encode()
        text += b" " * (-len(text) % 4)
        data = zlib.compress(len(text).to_bytes(4, "little") + text + b"".join(streams), 9)
        os.makedirs(OUT, exist_ok=True)
        path = out or os.path.join(OUT, f"{self.id}.bin")
        with open(path + ".part", "wb") as f:
            f.write(data)
        os.replace(path + ".part", path)
        if not out:
            self._list(dict(v=hashlib.sha256(data).hexdigest()[:10], bytes=len(data), vertices=nv, triangles=len(tri), min=head["min"], max=head["max"]))
        return path

    def _list(self, line):
        """This model's line in the site's list (several scripts may finish at once)."""
        os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
        with open(os.path.join(tempfile.gettempdir(), "livelyrics-models.lock"), "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                all_ = json.load(open(MANIFEST))
            except (OSError, ValueError):
                all_ = {}
            all_[self.id] = line
            with open(MANIFEST + ".part", "w") as f:
                f.write("{\n" + ",\n".join(f"  {json.dumps(k)}: {json.dumps(all_[k])}" for k in sorted(all_)) + "\n}\n")
            os.replace(MANIFEST + ".part", MANIFEST)


def _hull(p, n):
    """Which points are furthest out in n directions: enough to know where a part reaches on screen."""
    i = np.arange(n)
    y = 1 - (2 * (i + 0.5)) / n
    r = np.sqrt(1 - y * y)
    d = np.concatenate([np.stack([np.cos(i * 2.399963) * r, y, np.sin(i * 2.399963) * r], 1), np.eye(3), -np.eye(3)])
    return np.unique((p @ d.T).argmax(0))
