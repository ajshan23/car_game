"""Everything that touches bpy: materials, mesh creation, export, preview renders."""
import bpy, math, os, sys, tempfile
import numpy as np
from mathutils import Vector, Matrix

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MODELS = os.path.join(ROOT, 'public', 'models')
SHOTS = os.path.join(ROOT, 'shots', 'extras')
SCRATCH = os.path.join(tempfile.gettempdir(), 'apex-extras')

# name: base colour (linear), roughness, metalness, extra
MATS = {
    'Paint': ((0.55, 0.57, 0.58), 0.28, 0.0, {'coat': 1.0}),
    'Glass': ((0.012, 0.018, 0.02), 0.03, 0.0, {'alpha': 0.55}),
    'Rubber': ((0.018, 0.018, 0.019), 0.85, 0.0, {}),
    'Rim': ((0.42, 0.43, 0.45), 0.3, 1.0, {}),
    'Chrome': ((0.75, 0.76, 0.78), 0.12, 1.0, {}),
    'Interior': ((0.035, 0.034, 0.036), 0.75, 0.0, {}),
    'Disc': ((0.3, 0.3, 0.31), 0.35, 1.0, {}),
    'Caliper': ((0.12, 0.12, 0.13), 0.5, 0.6, {}),
    'Underbody': ((0.016, 0.016, 0.018), 0.6, 0.0, {}),
    'Grille': ((0.012, 0.012, 0.014), 0.38, 0.0, {}),
    'Plate': ((0.8, 0.8, 0.77), 0.45, 0.0, {}),
    'LightHead': ((0.9, 0.92, 1.0), 0.15, 0.0, {'emit': ((1.0, 0.96, 0.88), 1.5)}),
    'LightTail': ((0.35, 0.004, 0.006), 0.12, 0.0, {'emit': ((1.0, 0.01, 0.01), 0.25)}),
    'LightBrake': ((0.45, 0.006, 0.008), 0.12, 0.0, {'emit': ((1.0, 0.01, 0.01), 0.1)}),
    'LightReverse': ((0.75, 0.76, 0.78), 0.15, 0.0, {}),
    'LightIndicator': ((0.8, 0.2, 0.01), 0.15, 0.0, {'emit': ((1.0, 0.3, 0.0), 0.1)}),
    'LightLens': ((0.5, 0.53, 0.56), 0.04, 0.0, {'alpha': 0.16}),
    # lit surfaces that are not vehicle lamps: taxi sign, destination displays, saloon lighting. Emits the picture in SCREEN
    'Screen': ((0.004, 0.004, 0.005), 0.12, 0.0, {'screen': True}),
    # materials the game has no preset for keep the values given here
    'Livery': ((0.62, 0.63, 0.62), 0.32, 0.0, {}),
    'Shroud': ((0.34, 0.35, 0.36), 0.55, 0.0, {}),
    'Seat': ((0.014, 0.030, 0.085), 0.85, 0.0, {}),
    'Handrail': ((0.62, 0.36, 0.02), 0.35, 0.0, {}),
    'Lining': ((0.20, 0.20, 0.21), 0.7, 0.0, {}),
    'Skin': ((0.24, 0.115, 0.07), 0.6, 0.0, {}),
    'Cloth': ((0.05, 0.06, 0.09), 0.9, 0.0, {}),  # colour per vehicle, see CLOTH
    'Reflector': ((0.42, 0.13, 0.01), 0.2, 0.0, {}),
}
CLOTH = None  # what the driver of the vehicle being built wears
SCREEN = None  # sRGB picture (rows from the bottom, w × 3) shown by the 'Screen' material of the vehicle being built


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name):
    m = bpy.data.materials.get(name)
    if m: return m
    c, rough, metal, x = MATS[name]
    if name == 'Cloth' and CLOTH: c = CLOTH
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (*c, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if 'coat' in x: b.inputs['Coat Weight'].default_value = x['coat']; b.inputs['Coat Roughness'].default_value = 0.03
    if 'alpha' in x: b.inputs['Alpha'].default_value = x['alpha']; m.surface_render_method = 'BLENDED'
    if 'emit' in x: b.inputs['Emission Color'].default_value = (*x['emit'][0], 1); b.inputs['Emission Strength'].default_value = x['emit'][1]
    if 'screen' in x and SCREEN is not None:
        h, w = SCREEN.shape[:2]; im = bpy.data.images.new('screen', w, h); im.pixels.foreach_set(np.dstack([SCREEN, np.ones((h, w))]).astype(np.float32).ravel()); im.file_format = 'PNG'; im.pack()
        t = m.node_tree.nodes.new('ShaderNodeTexImage'); t.image = im; m.node_tree.links.new(t.outputs['Color'], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 1.0
    m.use_backface_culling = name not in ('Paint', 'Glass')  # panels and panes come loose and are then seen from behind
    return m


def g2b(v):
    """game (+X left, +Y up, +Z forward) → Blender (+X left, −Y forward, +Z up). A proper rotation, so winding survives."""
    v = np.asarray(v, float)
    return np.stack([v[..., 0], -v[..., 2], v[..., 1]], -1)


def make(part, attrs=None):
    V, N, T, UV = part.arrays()
    M = np.array(part.M)
    order = sorted(set(part.M), key=list(MATS).index) if set(part.M) <= set(MATS) else sorted(set(part.M))
    me = bpy.data.meshes.new(part.name)
    R = np.eye(3)
    if part.rot:
        c, s = math.cos(part.rot), math.sin(part.rot); R = np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
    me.from_pydata(g2b((V - part.origin) @ R).tolist(), [], T.tolist())
    for n in order: me.materials.append(material(n))
    me.polygons.foreach_set('material_index', np.array([order.index(m) for m in part.M], int))
    uv = me.uv_layers.new(name='UVMap'); uv.data.foreach_set('uv', UV[T.ravel()].ravel())
    me.polygons.foreach_set('use_smooth', [True] * len(T))
    me.normals_split_custom_set_from_vertices(g2b(N @ R).tolist())
    me.update()
    o = bpy.data.objects.new(part.name, me); bpy.context.scene.collection.objects.link(o)
    o.location = g2b(part.origin).tolist()
    if part.rot: o.rotation_euler = (part.rot, 0, 0)
    return o


def empty(name, at):
    o = bpy.data.objects.new(name, None); bpy.context.scene.collection.objects.link(o); o.location = g2b(np.array(at, float)).tolist(); o.empty_display_size = 0.1
    return o


def export(path, colors=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True, export_yup=True, export_attributes=True, export_tangents=False,
                              export_animations=False, export_vertex_color='ACTIVE' if colors else 'NONE')


# ───────── previews ─────────
def studio(paint=None, sun=3.2, samples=24, size=(1200, 675), ground=(0.11, 0.11, 0.115)):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'; sc.eevee.taa_render_samples = samples
    sc.eevee.use_raytracing = True
    sc.render.resolution_x, sc.render.resolution_y = size; sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
    w = bpy.data.worlds.new('W'); sc.world = w; w.use_nodes = True; nt = w.node_tree; nt.nodes.clear()
    # a bright overcast sky with a hard horizon: the horizon line in the paint is what shows whether a surface is fair
    out, bg, ramp, sep, geo = (nt.nodes.new(t) for t in ('ShaderNodeOutputWorld', 'ShaderNodeBackground', 'ShaderNodeValToRGB', 'ShaderNodeSeparateXYZ', 'ShaderNodeTexCoord'))
    mr = nt.nodes.new('ShaderNodeMapRange'); mr.inputs['From Min'].default_value = -1
    nt.links.new(geo.outputs['Generated'], sep.inputs[0]); nt.links.new(sep.outputs['Z'], mr.inputs['Value']); nt.links.new(mr.outputs[0], ramp.inputs[0])
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.0, (0.05, 0.05, 0.055, 1); e[1].position, e[1].color = 1.0, (0.30, 0.45, 0.75, 1)
    for p, c in ((0.485, (0.07, 0.07, 0.075, 1)), (0.505, (0.75, 0.8, 0.86, 1)), (0.62, (0.62, 0.72, 0.88, 1))):
        x = e.new(p); x.color = c
    nt.links.new(ramp.outputs[0], bg.inputs[0]); nt.links.new(bg.outputs[0], out.inputs[0]); bg.inputs[1].default_value = 1.0
    l = bpy.data.lights.new('Sun', 'SUN'); l.energy = sun; l.angle = 0.02; l.color = (1, 0.95, 0.88)
    so = bpy.data.objects.new('Sun', l); sc.collection.objects.link(so); so.rotation_euler = (math.radians(42), math.radians(8), math.radians(-38))
    me = bpy.data.meshes.new('Ground'); s = 60; me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)]); g = bpy.data.objects.new('Ground', me); sc.collection.objects.link(g)
    gm = bpy.data.materials.new('GroundM'); gm.use_nodes = True; b = next(n for n in gm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'); b.inputs['Base Color'].default_value = (*ground, 1); b.inputs['Roughness'].default_value = 0.8; me.materials.append(gm)
    if paint: recolor('Paint', paint)
    for m in bpy.data.materials: m.use_backface_culling = False  # the game draws both sides of everything


def recolor(mat, rgb):
    for m in bpy.data.materials:
        if m.name.split('.')[0] == mat:
            next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = (*rgb, 1)


def shoot(path, eye, target, fov=35):
    """eye/target in the game frame."""
    sc = bpy.context.scene
    cam = bpy.data.objects.get('PreviewCam')
    if not cam:
        cam = bpy.data.objects.new('PreviewCam', bpy.data.cameras.new('PreviewCam')); sc.collection.objects.link(cam); sc.camera = cam
    cam.data.angle = math.radians(fov); cam.data.clip_end = 500
    e, t = Vector(g2b(np.array(eye, float))), Vector(g2b(np.array(target, float)))
    cam.location = e; cam.rotation_euler = (t - e).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = path; os.makedirs(os.path.dirname(path), exist_ok=True); bpy.ops.render.render(write_still=True)


def sheet(files, out, cols=2):
    """Tile equally sized PNGs into one contact sheet."""
    ims = []
    for f in files:
        im = bpy.data.images.load(f); w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a); ims.append(a.reshape(h, w, 4)); bpy.data.images.remove(im)
    while len(ims) % cols: ims.append(np.zeros_like(ims[0]))
    rows = [np.concatenate(ims[i:i + cols], 1) for i in range(0, len(ims), cols)]
    a = np.concatenate(rows[::-1], 0); h, w = a.shape[:2]
    im = bpy.data.images.new('sheet', w, h); im.pixels.foreach_set(a.ravel().astype(np.float32)); im.filepath_raw = out; im.file_format = 'PNG'; im.save(); bpy.data.images.remove(im)
