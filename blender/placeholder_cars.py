"""Box cars that satisfy the node contract, so runtime code has something to load until the real models land.
Run: blender -b --python-exit-code 1 -P blender/placeholder_cars.py"""
import bpy, os, math
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'models')
CARS = {  # length width height wheelbase trackF trackR rF rR wF wR frontOverhang
 'meridian': (4.57,1.93,1.196,2.67,1.68,1.629,.327,.3455,.245,.305,1.03), 'fulgor': (4.947,2.033,1.16,2.779,1.72,1.701,.347,.37,.265,.345,1.12),
 'stahl': (4.572,1.9,1.322,2.457,1.63,1.582,.35,.367,.275,.335,1.0), 'sedan': (4.7,1.82,1.45,2.8,1.56,1.56,.33,.33,.215,.215,.9),
 'suv': (4.8,1.95,1.75,2.85,1.65,1.65,.37,.37,.255,.255,.92), 'taxi': (4.7,1.82,1.45,2.8,1.56,1.56,.33,.33,.215,.215,.9),
 'van': (5.5,2.02,2.45,3.4,1.7,1.7,.35,.35,.225,.225,.95), 'bus': (11.8,2.55,3.05,5.9,2.1,1.9,.48,.48,.28,.28,2.7)}
def mat(n, c, e=0):
    m = bpy.data.materials.get(n) or bpy.data.materials.new(n); m.use_nodes = True
    b = next(x for x in m.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'); b.inputs['Base Color'].default_value = (*c, 1); b.inputs['Roughness'].default_value = .4
    if e: b.inputs['Emission Color'].default_value = (*c, 1); b.inputs['Emission Strength'].default_value = e
    return m
def box(name, size, loc, m, sub=6):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc); o = bpy.context.object; o.name = name; o.scale = size
    bpy.ops.object.transform_apply(location=False, scale=True); o.data.materials.append(m)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.subdivide(number_cuts=sub); bpy.ops.object.mode_set(mode='OBJECT'); return o
# Blender: -Y is forward, +X is the car's left, Z up  ->  glTF: +Z forward, +X left, +Y up
for cid, (L,W,H,WB,TF,TR,rF,rR,wF,wR,FO) in CARS.items():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    front = -(WB/2+FO); rear = front+L; mid = (front+rear)/2; low = H < 1.4
    paint, glass, rub, rim, dark = mat('Paint',(.8,.2,.05)), mat('Glass',(.02,.03,.04)), mat('Rubber',(.02,.02,.02)), mat('Rim',(.5,.5,.5)), mat('Interior',(.05,.05,.05))
    bh = H*.5
    box('Body',(W,L-.5,bh),(0,mid,.12+bh/2),paint,10)
    box('Bumper_F',(W*.96,.25,bh*.7),(0,front+.125,.12+bh*.4),paint); box('Bumper_R',(W*.96,.25,bh*.7),(0,rear-.125,.12+bh*.4),paint)
    cw, cl = W*.72, L*(.42 if low else .6)
    box('Roof',(cw,cl*.6,.05),(0,mid+.1,H-.025),paint)
    box('Glass_Windshield',(cw,.05,H-bh-.17),(0,mid+.1-cl*.3,.12+bh+(H-bh-.12)/2),glass); box('Glass_Rear',(cw,.05,H-bh-.17),(0,mid+.1+cl*.3,.12+bh+(H-bh-.12)/2),glass)
    for s, n in ((1,'L'),(-1,'R')):
        box(f'Glass_Side_{n}',(.04,cl*.6,H-bh-.17),(s*cw/2,mid+.1,.12+bh+(H-bh-.12)/2),glass)
        box(f'Door_{n}',(.05,1.1,bh*.8),(s*(W/2+.005),mid,.12+bh*.5),paint); box(f'Mirror_{n}',(.18,.12,.1),(s*(W/2+.05),mid-.7,.12+bh+.1),paint)
        box(f'Light_Head_{n}',(.35,.04,.12),(s*W*.33,front-.01,.12+bh*.65),mat('LightHead',(1,.95,.85),2)); box(f'Light_Tail_{n}',(.4,.04,.08),(s*W*.32,rear+.01,.12+bh*.7),mat('LightTail',(1,.02,.02),1))
        box(f'Light_Brake_{n}',(.2,.04,.05),(s*W*.32,rear+.012,.12+bh*.55),mat('LightBrake',(1,.02,.02),1)); box(f'Light_Reverse_{n}',(.1,.04,.05),(s*W*.16,rear+.012,.12+bh*.55),mat('LightReverse',(1,1,1),1))
        for e, y in (('F',front-.012),('R',rear+.014)): box(f'Light_Indicator_{e}{n}',(.08,.04,.05),(s*W*.46,y,.12+bh*.6),mat('LightIndicator',(1,.4,0),1))
        bpy.ops.object.empty_add(location=(s*.3,rear,.3)); bpy.context.object.name = f'Exhaust_{n}'
    box('Hood',(W*.8,L*.22,.03),(0,front+.25+L*.13,.12+bh+.015),paint); box('Wing',(W*.85,.25,.03),(0,rear-.2,.12+bh+.18),paint); box('Interior',(cw*.8,cl*.4,.3),(0,mid+.1,.12+bh),dark)
    bpy.ops.mesh.primitive_torus_add(major_radius=.17,minor_radius=.018,location=(cw*.24,mid-.25,.12+bh+.12),rotation=(math.radians(70),0,0)); o=bpy.context.object; o.name='SteeringWheel'; o.data.materials.append(dark)
    for n, l in (('Cam_Cockpit',(cw*.24,mid+.15,H-.18)),('Cam_Hood',(0,front+.9,.12+bh+.25))): bpy.ops.object.empty_add(location=l); bpy.context.object.name = n
    for n, x, y, r, w in (('FL',TF/2,-WB/2,rF,wF),('FR',-TF/2,-WB/2,rF,wF),('RL',TR/2,WB/2,rR,wR),('RR',-TR/2,WB/2,rR,wR)):
        bpy.ops.mesh.primitive_cylinder_add(vertices=32,radius=r,depth=w,location=(x,y,r),rotation=(0,math.pi/2,0)); t=bpy.context.object; t.name=f'Wheel_{n}'; bpy.ops.object.transform_apply(location=False,rotation=True); t.data.materials.append(rub)
        bpy.ops.mesh.primitive_cylinder_add(vertices=5,radius=r*.65,depth=w+.02,location=(x,y,r),rotation=(0,math.pi/2,0)); h=bpy.context.object; h.name=f'Rim_{n}'; bpy.ops.object.transform_apply(location=False,rotation=True); h.data.materials.append(rim); h.parent=t; h.matrix_parent_inverse=t.matrix_world.inverted()
        c=box(f'Caliper_{n}',(.08,.12,.2),(x*.93,y+r*.35,r),mat('Caliper',(.8,.05,.05)),1)
    os.makedirs(OUT, exist_ok=True)
    for suffix in ('','_lod1'):
        f = os.path.join(OUT, cid+suffix+'.glb')
        bpy.ops.export_scene.gltf(filepath=f, export_format='GLB', export_apply=True, export_yup=True, export_attributes=True)
print('PLACEHOLDERS OK')
