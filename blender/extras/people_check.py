"""Clay renders of the people and the joint check: poses them with the same maths as the vertex shader.

    blender -b --python-exit-code 1 -P blender/extras/people_check.py -- line|poses|heads|hands|lod out.png [index,index,..]
"""
import math, os, sys
import bpy
import numpy as np
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import people as P

SKIN = [(.62, .38, .26), (.70, .46, .34), (.45, .26, .16), (.60, .36, .25), (.22, .12, .075), (.66, .43, .32)]
HAIR = [(.04, .025, .018), (.12, .06, .03), (.03, .025, .02), (.018, .012, .01), (.012, .01, .01), (.35, .33, .31)]
TOP = [(.05, .09, .13), (.30, .06, .06), (.20, .21, .22), (.62, .58, .50), (.55, .56, .55), (.33, .22, .13)]
BOT = [(.05, .075, .14), (.02, .022, .027), (.16, .13, .10), (.07, .09, .06), (.06, .09, .17), (.035, .035, .04)]
SHOE = [(.55, .55, .55), (.03, .03, .03), (.12, .07, .04), (.07, .035, .02), (.6, .6, .6), (.03, .03, .03)]
POSES = {
    'up': dict(armL=(2.95, .22, 0, .08), armR=(2.75, .32, 0, .35)),
    'cheer': dict(armL=(2.55, .3, 0, .85), armR=(1.6, .9, 0, 1.4), head=(-.2, .5, 0)),
    'seated': dict(legs=(1.52, .1, 1.52, .1), knees=(1.52, 1.52), armL=(.45, .08, .4, .75), armR=(.45, .08, .4, .75), torso=(.05, 0, 0)),
    'stride': dict(legs=(.52, .035, -.42, .035), knees=(.12, .45), armL=(-.42, .1, .12, .3), armR=(.42, .1, .12, .5), torso=(.06, .1, 0)),
    'run': dict(legs=(1.0, .035, -.35, .035), knees=(1.5, .9), armL=(-.8, .15, .4, 1.6), armR=(.9, .15, .4, 1.6), torso=(.2, -.12, 0)),
    'phone': dict(armR=(.75, .32, .55, 2.35), armL=(.02, .1, .1, .2), head=(0, 0, -.12)),
    'folded': dict(armL=(.42, .06, 1.0, 1.75), armR=(.5, .05, 1.05, 1.7), head=(.1, -.8, 0)),
    'squat': dict(legs=(1.9, .15, 1.9, .15), knees=(2.2, 2.2), armL=(1.25, .25, 0, .35), armR=(1.25, .25, 0, .35), torso=(.4, 0, 0)),
}


def studio(w, h):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene; sc.render.engine = 'BLENDER_EEVEE'; sc.eevee.taa_render_samples = 24
    sc.render.resolution_x, sc.render.resolution_y = w, h; sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
    wd = bpy.data.worlds.new('W'); sc.world = wd; wd.use_nodes = True; bg = next(n for n in wd.node_tree.nodes if n.type == 'BACKGROUND'); bg.inputs[0].default_value = (.55, .68, .85, 1); bg.inputs[1].default_value = .75
    l = bpy.data.lights.new('Sun', 'SUN'); l.energy = 3.4; l.angle = .03; l.color = (1, .95, .88); o = bpy.data.objects.new('Sun', l); sc.collection.objects.link(o); o.rotation_euler = (math.radians(48), 0, math.radians(38))
    me = bpy.data.meshes.new('G'); s = 40; me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)]); g = bpy.data.objects.new('G', me); sc.collection.objects.link(g)
    m = bpy.data.materials.new('G'); m.use_nodes = True; next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = (.2, .2, .2, 1); me.materials.append(m)
    m = bpy.data.materials.new('Cloth'); m.use_nodes = True; m.use_backface_culling = True; b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'); b.inputs['Roughness'].default_value = .75
    a = m.node_tree.nodes.new('ShaderNodeVertexColor'); a.layer_name = 'Color'; m.node_tree.links.new(a.outputs[0], b.inputs['Base Color'])


def put(i, x, yaw=0., pose=None, lod=0, z=0., lift=None):
    V, N, T, part, region, shade = P.build(i, lod); ao = P.occlusion(V, N, T, part, rays=32) * shade
    col = np.array([SKIN[i], HAIR[i], TOP[i], BOT[i], SHOE[i]])[region.astype(int)]
    if pose is not None: V, N = P.pose(V, N, part, P.pivots(P.PEOPLE[i]), **pose); V = V - [0, V[:, 1].min(), 0] if lift is None else V + [0, lift, 0]
    c, s = math.cos(yaw), math.sin(yaw); R = np.array([[c, 0, -s], [0, 1, 0], [s, 0, c]])
    o = P.make(f'p{i}_{x}_{z}', V @ R + [x, 0, z], N @ R, T, part, region, ao, col); o.data.materials.append(bpy.data.materials['Cloth'])
    return len(T)


def shoot(path, eye, target, fov):
    sc = bpy.context.scene; cam = bpy.data.objects.new('C', bpy.data.cameras.new('C')); sc.collection.objects.link(cam); sc.camera = cam
    f = lambda v: Vector((v[0], -v[2], v[1])); cam.data.angle = math.radians(fov); cam.data.clip_start = .01; cam.location = f(eye); cam.rotation_euler = (f(target) - f(eye)).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = os.path.abspath(path); bpy.ops.render.render(write_still=True)


def main():
    a = sys.argv[sys.argv.index('--') + 1:]; mode, out = a[0], a[1]; who = [int(k) for k in a[2].split(',')] if len(a) > 2 else list(range(6))
    if mode == 'line':
        studio(1600, 1500)
        for k, i in enumerate(who):
            x = (k - (len(who) - 1) / 2) * -.95; put(i, x, .0, z=0); put(i, x, math.pi / 2 if k % 2 else math.pi * .8, z=-3.2)
        shoot(out, (0, 2.6, 12), (0, .62, -1.2), 26)
    if mode == 'pair':
        studio(1500, 1100)
        for k, i in enumerate(who):
            for j, y in enumerate((0, .7, math.pi / 2, math.pi)): put(i, (1.5 - j) * .85 - 3.6 * k, y)
        shoot(out, (-1.8 * (len(who) - 1), 1.1, 9), (-1.8 * (len(who) - 1), .92, 0), 21 * (1 + .9 * (len(who) - 1)))
    if mode == 'poses':
        studio(1600, 1150)
        for r, i in enumerate(who):
            for k, n in enumerate(POSES): put(i, (k - 3.5) * -1.05, .55 if n not in ('stride', 'run', 'seated') else 1.1, POSES[n], z=-r * 2.6)
        shoot(out, (0, 2.2 + 1.2 * (len(who) - 1), 12), (0, .95, -1.1 * (len(who) - 1)), 39)
    if mode == 'heads':
        studio(1600, 1100)
        for k, i in enumerate(who):
            h = P.EYE * P.PEOPLE[i]['H']; x = (k % 3 - 1) * -1.0; y = 0 if k < 3 else -.42
            for j, yaw in enumerate((0, .75, math.pi / 2)): put(i, x - (j - 1) * .31, yaw); o = bpy.context.scene.collection.objects[-1]; o.location.z += 1.6 - h + y
            for ob in bpy.context.scene.collection.objects[-3:]:
                me = ob.data; import bmesh; bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < h - .20], context='VERTS'); bm.to_mesh(me); bm.free()
        shoot(out, (0, 1.42, 9), (0, 1.40, 0), 19)
    if mode == 'hands':
        studio(1500, 900); i = who[0]
        for j, yaw in enumerate((0, math.pi / 2, math.pi, -math.pi / 2)): put(i, (j - 1.5) * -.62, yaw)
        shoot(out, (0, .85, 5), (0, .80, 0), 28)
    if mode == 'sit':
        studio(1600, 800)
        for k, i in enumerate(who): put(i, (k - (len(who) - 1) / 2) * -1.0, .7, POSES['seated'])
        shoot(out, (0, 1.5, 8), (0, .62, 0), 14 + 7 * len(who))
    if mode == 'lod':
        studio(1600, 700)
        for k, i in enumerate(who): put(i, (k - 2.5) * -.95, .4, lod=1)
        shoot(out, (0, 1.5, 11), (0, .9, 0), 30)


main()
