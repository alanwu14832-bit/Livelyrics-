# The workshop of the 立體主角

The library's 3D subjects (peony, microphone, lantern …) are made here, in Blender, one script each. The
site never runs Blender: a script writes one file, `public/models/<id>.bin`, and the stage draws that.

What is in the file is the shape and, for every vertex, its **answer to light from every direction**
(precomputed radiance transfer): how much of it arrives past the neighbours, off them, through a thin
petal. So the stage's lamps may keep turning round the model while a song plays, and its soft light stays
right. Colours are not in the file either: every song brings its own.

| File | |
| --- | --- |
| `kit.py` | shapes, materials, the light, the file. Every model script imports it |
| `light.c` | the light calculation (compiled by the kit on first use, needs `cc`) |
| `models/<id>.py` | one subject each |
| `skins.py` | the height maps surfaces are covered with (`public/models/skins/*.webp`) |
| `rig.cjs <id>` | a library entry's rig as JSON, as the kit reads it |
| `look.cjs`, `look-page.ts` | the model as the stage draws it, without starting the site |

## Running it

Once: `python3.13 -m venv ~/bpy && ~/bpy/bin/pip install bpy==5.3.1` (about 400 MB; `bpy` is Blender as a Python module, no display needed).

```sh
~/bpy/bin/python scripts/blender/models/peony.py --quick   # rough light, seconds: for looking at shapes
node scripts/blender/look.cjs peony /tmp/peony.png         # the sheet, see below
~/bpy/bin/python scripts/blender/models/peony.py           # the file that is committed
```

## The rig is the library's

Materials (their colour roles, kinds, tones), groups and how they move, lamps, camera, floor and `size` come
from the subject's entry in `src/lib/stage/sculpture/library/*.ts`. A script only says which shape hangs
where: `m.add(shape, "brass", group="lamp", at=…)`. The entry's own `parts` stay: the server checks pictures
with them, and they are drawn where the file cannot be.

- **Axes and units are the site's:** x right, **y up**, z toward the viewer, floor y = 0, a subject 2–3 units tall.
- What is added with a group is in that group's own frame, exactly as in the library.
- A part that moves by itself takes `moves=` (one dict or a list, the library's `move`): `spin` (turns a
  minute), `sway` (degrees, `period`), `bob` (`at`), `open` (closed in a verse, open in a chorus: `at`, `rot`,
  `scale`, `begin`, `end`, `stagger` with `copy=` 0–1), `song` (once through the song), `beat`.
- Light is told in a part's own frame and turns with it. For what spins about an upright axis that is right (the
  floor stays below). What spins about a leaning one (an umbrella) is lit without the floor, or the floor's shade
  would come round over its head: the kit sees to it.
- `morph=dict(ob=other, begin=.., end=..)`: what a soft shape becomes when it opens. The same mesh, other places
  (write one function with the opening as an argument); give both `smooth=180`.
- `aside=True`: company for the subject (a cable, a flock, a track). Not framed, no shadow on the subject.
- `printed=False`: left out of 音樂祭看板, where a flat black figure would only be a blot.

## Shapes

`lathe` (profile bottom to top, outside on the right), `tube` (path, radius or r(t)), `sphere`, `torus` (lies
flat), `box`, `extrude` (outlines in x–y, holes allowed), `text`, `sheet(fn(u, v))` and `grid` (their front is
where u × v points), `mesh`; `fillet` and `curve` round a polyline; `cut` (boolean), `subsurf`, `modify` (any
Blender modifier), `bake_down`, `bend`, `rough`, `place`, `join`; `dice` cuts a large flat face along a grid, so that light has points
to lie on; `ring` gives the frames of n copies. `points` / `put` change a mesh by hand. Anything else Blender can do is one `bpy` call away: simulate cloth, remesh, bridge
loops, then hand the object to `add`.

`grid(rows, closed_u=True)` joins the end of every **row** to its beginning: rows run round the object (sin a, y,
cos a), the lowest first, or the front is inside and the thing turns black. Give what
is not simply bottom to top its own `tip` (one point `p` in `lathe` and `mesh`, `x, y, z` in `m.add`).

Light is kept in the vertices: a long straight tube or a wide plain face needs points along its way (more points in
the path, `dice`), or a shadow across it is smeared from end to end. `text()` uses Blender's own letters unless it is
given a font; signs that also exist as emoji (♈, ☾) need one that draws them as plain shapes (`armillary.py`).

`sheet=thickness` turns an open surface (petal, paper, cloth) into two sides and a round edge, and lets light
through (`through=` in its skin). `taper` thins it where it ends.

## Surfaces: `m.skin(material, …)`

| | |
| --- | --- |
| `detail` | height map: `vein` petal veins · `paper` fibres · `crumple` creased paper, foil · `weave` cloth · `wood` · `brushed` · `hammer` beaten metal · `stone` · `bark` · `leather` · `scratch` · `groove` a record · `grille` · `rope` · `plaster` · `none` |
| `scale` | how many units one repeat covers, or `(across, along)` |
| `bump` | how steep the relief is on average: .03–.06 petal, polished wood; .1 paper; .3 bark; .45 sand |
| `tint`, `wear` | how far hollows are darker, duller |
| `coat` | a clear second skin, 0–1: lacquer, varnish, glaze, wet leaves |
| `sheen` | light along soft edges: silk, velvet, petals |
| `through` | the share of light that passes a sheet: .3 cloth, .6 a lantern's paper |
| `deep` | how much deeper its colour gets in creases (.35) |
| `aniso` | highlights drawn out along (or, below 0, across) the pattern's lines: a record |
| `soft` | a radius: light gets into the material and comes out beside where it went in (wax .2, snow .1, enamel .1) |
| `core` | for `glow`: how much hotter the middle of what shines is than its edge (a flame .85, a tube of gas) |
| `rough`, `color`, `tone`, `tip`, `tipTone` | instead of the library's own for this material |

The material's `kind` does the rest: `metal` mirrors a photographer's room (soft box, strips, floor), `gloss` and
`satin` a little of it, `glass` is clear with thick edges, `glow` is light itself.

**What shines, shines on something.** A library lamp is one small ball of light at one place. When the light has a
shape (a neon tube, a flame, lit windows, a screen), say so: `m.shines("hot", lamp=0, power=5)`. Everything made of
that `glow` material then throws the lamp's colour, with its beat, on what stands near it, shadows and all. The ball
of that lamp is off, `ball=.3` keeps some of it. `power` 2–12, to be judged by eye: the light should be clearly
there and still leave the paint its colour. See `neon.py` (three colours on lacquer), `candles.py` (light in wax).

## Looking at it

`node scripts/blender/look.cjs <id> <out.png>` draws a sheet: verse, chorus · two other colours, turned · **close
up**, bridge · **print** closed, open. (The finish — bloom, grading — is not on it.) One picture, any view:

```sh
node scripts/blender/look.cjs peony /tmp/a.png one '{"open":1,"colors":"city","crop":[0.3,0.3,0.7,0.7]}'
#   colors city ember jade neon ice rose mono · open 0–1 · turn, time, song 0–1 · from [yaw, pitch] · crop [x0,y0,x1,y1], y from the bottom · print · hit · w, h
#   see: one ingredient alone — open key rim air normal paint mirror relief shadow tip — or any expression of baked/shader.ts
node scripts/blender/look.cjs peony /tmp/old.png old       # the parts version, to compare
```

`one` also takes a list, `'[{"open":0},{"open":1,"print":true}]'`: a sheet, two pictures to a row, and each may name
another subject with `"id"`. `crop` counts in fractions of the model's own frame, y upward. Give output paths as
absolute ones: a relative one starts at the repository, not where you stand.

When a subject is finished, its picture in the design tab is taken again, on the whole stage with the subject's own
set: `node scripts/blender/look.cjs thumbs peony` (no name: all of them) writes `public/sculptures/<id>.webp`.

It also prints numbers. Lit: the model's luminance at its 10th / 50th / 90th percentile; a chorus around
.03 / .1 / .25 has depth and light (.1 / .15 / .2 is flat, .005 / .02 / .08 too dark to read across a field).
Print: how much of it is paper, dots, ink; 30–60 % paper with 20–40 % ink reads best, the exposure in front is what
the stage found for it (print.ts). A gain at its limit (0.7 or 2.6) means the shape gives it nothing to work with.

## What makes a good one

It is seen from the back of a field, next to lyrics, for four minutes, sometimes printed in three steps of ink.

1. **One silhouette.** It must be named at thumbnail size, in black. Exaggerate what makes it itself: a big head, a
   short stand. Long thin subjects fill no frame.
2. **Broad, clear forms, then one level of real detail:** seams, collars, screws, stitches, a chamfer. Not more:
   what is finer than about .012 shimmers.
3. **Nothing has a razor edge.** Bevel everything (`fillet`, `box(bevel=)`, `extrude(bevel=)`): the light on an
   edge is what makes it look made.
4. **Things are built.** Parts sit in or on each other, hang from something, are fixed with something. Think of how
   the real object is assembled.
5. **Print:** dark lines need a radius of ≈ .016 or more; rings and ribs stand proud of what they sit on; shapes
   that should separate need depth between them (the ink line is drawn where depth jumps). Metal prints as paper
   wherever light falls on it, whatever its tone: a mark on metal (a scale, frets, a brand) needs a `gloss`, `satin` or
   `matte` material. A large flat board is one or the other as a whole: tone ≈ .04 prints as ink, ≈ .13 and up as paper.
   What shines prints by its paint: light glow is paper, dark glow is dots or ink (the bars of a test card). A flat pane
   of glass seen at a slant turns to solid ink: bow it a little and add it with `printed=False`.
6. **Hand-made is not random.** Small, smooth variation (a petal's curl, a rope's lay), the same seed every time.

Learned the hard way: sample outlines evenly (steps at a tip make corners) · sheets that run through each other look
broken from every side, try several placements and keep the one that touches least (`BVHTree.overlap`) · polished
metal wants `detail="none"` (fine scratches read as cracks) · mesh and weave want a scale of .3 or more · wood on
turned parts wants `uv="box"`, or its grain runs like spokes (the grain of `wood` lies along v) · normals pointing inward
show as black: `see normal`; a face wound the wrong way can still look plausible, a high count of "vertices inside other
parts" gives it away · `noise.noise_vector` differs from run to run, `noise.noise` and `noise.fractal` do not · a small
patterned `box` has no pattern coordinates of its own: give it one flat value and `smooth=180`, or every face pays for a
seam · the caps of `tube(flat=…)` are as wide as `r`: give a real radius and flat ratios · a shining sheet close to
paper looks blotchy in a `--quick` bake and is clean in the full one.

Budget: at most 60 000 vertices and 110 000 triangles, about half a megabyte to one. The kit adds vertices where
light changes (`budget=`), so begin with fewer.
