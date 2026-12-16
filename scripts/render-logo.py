"""
Renders the app logo: a photoreal silver foil candy-bar wrapper, on a transparent background.
Needs Blender's Python module:  pip install bpy
Run:  node scripts/make-label.mjs build/label.png
      python scripts/render-logo.py build/logo-render.png [size] [samples] [label.png]
"""
import math
import sys

import bpy  # must come first: it makes bmesh and mathutils importable
import bmesh
from mathutils import Vector, noise

out = sys.argv[1] if len(sys.argv) > 1 else "logo-render.png"
size = int(sys.argv[2]) if len(sys.argv) > 2 else 1024
samples = int(sys.argv[3]) if len(sys.argv) > 3 else 160
label = sys.argv[4] if len(sys.argv) > 4 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---------------- geometry ----------------
L = 1.45  # half length of the filled body
SEAL = 0.42  # seal length past the body
W = 0.62  # half width
T = 0.24  # half thickness of the filled body


def smoothstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


# One continuous sheet: a tube flattened into a pillow in the middle and pressed flat at the ends.
nx, nu = 360, 160
bm = bmesh.new()
grid = []
for i in range(nx + 1):
    x = -L - SEAL + (2 * (L + SEAL)) * i / nx
    ax = abs(x)
    pinch = smoothstep(L - 0.42, L + 0.02, ax)  # 0 in body, 1 at seal
    ring = []
    for j in range(nu):
        u = 2 * math.pi * j / nu
        # superellipse cross-section: flat top/bottom, rounded sides
        c, s = math.cos(u), math.sin(u)
        y = W * math.copysign(abs(c) ** 0.55, c)
        z = T * math.copysign(abs(s) ** 0.8, s)
        # flatten toward the seal; width flares slightly where the foil is pressed
        z *= 1 - 0.985 * pinch
        y *= 1 + 0.06 * pinch
        # crinkles: stronger near the pinch, gentle on the body
        p = Vector((x * 3.0, y * 3.0, z * 3.0))
        # soft, large dents on the body; tight folds only where the foil is pinched
        n = noise.noise(p * 1.3) * 0.010 * (1 - pinch) + noise.noise(p * 5.0) * 0.006 * pinch
        fold = noise.noise(Vector((x * 6.0, y * 3.0, 0.3))) * 0.06 * pinch * (1 - pinch) * 4
        seal_flat = smoothstep(L, L + 0.06, ax)
        z += math.copysign(1, s) * (n + fold) * (1 - seal_flat) if abs(s) > 0.05 else 0
        # crimp ridges along the length on the sealed part
        if ax > L:
            z += 0.011 * math.sin(y * 110) * smoothstep(L, L + 0.05, ax)
        ring.append(bm.verts.new((x, y, z)))
    grid.append(ring)
for i in range(nx):
    for j in range(nu):
        a, b = grid[i][j], grid[i][(j + 1) % nu]
        c, d = grid[i + 1][(j + 1) % nu], grid[i + 1][j]
        bm.faces.new((a, b, c, d))

# Serrated (pinked) edge: zig-zag the outermost rings.
teeth = 34
for ring, sign in ((grid[0], -1), (grid[-1], 1)):
    for v in ring:
        phase = (v.co.y / (W * 1.06) + 1) * teeth
        tri = abs((phase % 2) - 1)  # 0..1 triangle wave
        v.co.x += sign * (tri - 0.5) * 0.05

# UVs: u along the bar, v around it (the top face sits around v = 0.25).
uv_layer = bm.loops.layers.uv.new("UVMap")
index = {v: (i, j) for i, ring in enumerate(grid) for j, v in enumerate(ring)}
for f in bm.faces:
    js = [index[l.vert][1] for l in f.loops]
    wraps = 0 in js and (nu - 1) in js
    for l in f.loops:
        i, j = index[l.vert]
        if wraps and j == 0:
            j = nu
        l[uv_layer].uv = (i / nx, j / nu)

mesh = bpy.data.meshes.new("wrapper")
bm.to_mesh(mesh)
bm.free()
for poly in mesh.polygons:
    poly.use_smooth = True
obj = bpy.data.objects.new("wrapper", mesh)
scene.collection.objects.link(obj)
obj.rotation_euler = (0, 0, math.radians(30))

# ---------------- material: brushed-ish silver foil ----------------
mat = bpy.data.materials.new("foil")
mat.use_nodes = True
nt = mat.node_tree
bsdf = nt.nodes["Principled BSDF"]
bsdf.inputs["Base Color"].default_value = (0.86, 0.87, 0.89, 1)
bsdf.inputs["Metallic"].default_value = 1.0
bsdf.inputs["Roughness"].default_value = 0.12
tex = nt.nodes.new("ShaderNodeTexNoise")
tex.inputs["Scale"].default_value = 14.0
tex.inputs["Detail"].default_value = 8.0
rough_ramp = nt.nodes.new("ShaderNodeMapRange")
rough_ramp.inputs["To Min"].default_value = 0.08
rough_ramp.inputs["To Max"].default_value = 0.18
nt.links.new(tex.outputs["Fac"], rough_ramp.inputs["Value"])
nt.links.new(rough_ramp.outputs["Result"], bsdf.inputs["Roughness"])
bump = nt.nodes.new("ShaderNodeBump")
bump.inputs["Strength"].default_value = 0.04
bump.inputs["Distance"].default_value = 0.02
nt.links.new(tex.outputs["Fac"], bump.inputs["Height"])
nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
if label:
    # Printed ink on the foil: matte-ish dark ink where the label is opaque.
    img = nt.nodes.new("ShaderNodeTexImage")
    img.image = bpy.data.images.load(label)
    img.extension = "CLIP"
    ink = nt.nodes.new("ShaderNodeBsdfPrincipled")
    ink.inputs["Base Color"].default_value = (0.012, 0.012, 0.018, 1)
    ink.inputs["Metallic"].default_value = 0.0
    ink.inputs["Roughness"].default_value = 0.32
    nt.links.new(bump.outputs["Normal"], ink.inputs["Normal"])
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(img.outputs["Alpha"], mix.inputs["Fac"])
    nt.links.new(bsdf.outputs["BSDF"], mix.inputs[1])
    nt.links.new(ink.outputs["BSDF"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], nt.nodes["Material Output"].inputs["Surface"])
obj.data.materials.append(mat)

# ---------------- studio lighting ----------------
world = bpy.data.worlds.new("studio")
scene.world = world
world.use_nodes = True
wn = world.node_tree
bg = wn.nodes["Background"]
grad = wn.nodes.new("ShaderNodeTexGradient")
coord = wn.nodes.new("ShaderNodeTexCoord")
sep = wn.nodes.new("ShaderNodeSeparateXYZ")
ramp = wn.nodes.new("ShaderNodeValToRGB")
wn.links.new(coord.outputs["Generated"], sep.inputs[0])
wn.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
ramp.color_ramp.elements[0].color = (0.02, 0.02, 0.025, 1)
ramp.color_ramp.elements[1].color = (0.9, 0.92, 0.95, 1)
wn.links.new(ramp.outputs["Color"], bg.inputs["Color"])
bg.inputs["Strength"].default_value = 0.45


def softbox(name, loc, size, energy, rot_target=(0, 0, 0)):
    """Big emissive card: shows up as crisp highlights in the chrome."""
    bpy.ops.mesh.primitive_plane_add(size=1, location=loc)
    p = bpy.context.active_object
    p.name = name
    p.scale = (size[0], size[1], 1)
    direction = Vector(rot_target) - Vector(loc)
    p.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    em = m.node_tree.nodes.new("ShaderNodeEmission")
    em.inputs["Strength"].default_value = energy
    m.node_tree.links.new(em.outputs[0], m.node_tree.nodes["Material Output"].inputs["Surface"])
    p.data.materials.append(m)
    p.visible_camera = False


softbox("key", (-2.2, -2.0, 4.0), (4.0, 0.9), 14.0)
softbox("rim", (2.6, 2.6, 2.2), (4.0, 0.5), 10.0)
softbox("top", (0.4, 0.2, 5.5), (0.7, 6.0), 6.0)
softbox("fill", (0.5, -4.5, 1.2), (5.0, 0.8), 3.0)

# ---------------- camera + render ----------------
cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 66
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
cam.location = (0.0, -5.2, 6.4)
cam.rotation_euler = (Vector((0, 0, 0)) - cam.location).to_track_quat("-Z", "Y").to_euler()
scene.camera = cam

scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = samples
scene.cycles.use_denoising = True
scene.render.film_transparent = True
scene.render.resolution_x = size
scene.render.resolution_y = size
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = 0.55
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
print("wrote", out)
