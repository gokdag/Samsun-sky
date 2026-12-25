"""
Lays the surface of a mesh flat, for its pictures. Runs inside Blender:
  Blender -b --factory-startup --disable-autoexec --python pipeline/monument/unwrap.py -- in.raw charts.npy out.npy
charts: a number for each triangle; the surface is cut where two of them meet (charts() in atlas.py).
Every closed body of the mesh may have been made larger beforehand: it then gets that much more of the picture.
Writes one place (u, v) for each corner of each triangle, all regions in the same scale but not yet side by side: pack() in atlas.py does that.
"""
import sys

import bpy
import numpy as np

a = sys.argv[sys.argv.index('--') + 1:]
b = open(a[0], 'rb').read()
nv, nt, _ = np.frombuffer(b, '<u4', 3)
v = np.frombuffer(b, '<f4', nv * 3, 12)
t = np.frombuffer(b, '<u4', nt * 3, 12 + int(nv) * 12).astype('i4')
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
m = bpy.data.meshes.new('m')
m.vertices.add(int(nv))
m.vertices.foreach_set('co', v)
m.loops.add(int(nt) * 3)
m.loops.foreach_set('vertex_index', t)
m.polygons.add(int(nt))
m.polygons.foreach_set('loop_start', np.arange(0, nt * 3, 3, dtype='i4'))
m.update(calc_edges=True)
assert len(m.polygons) == nt
o = bpy.data.objects.new('m', m)
bpy.context.scene.collection.objects.link(o)
bpy.context.view_layer.objects.active = o
o.select_set(True)
who = np.load(a[1]).astype('i4')
edge = np.empty(len(m.loops), 'i4')
m.loops.foreach_get('edge_index', edge)
lo, hi = np.full(len(m.edges), 1 << 30, 'i4'), np.full(len(m.edges), -1, 'i4')
np.minimum.at(lo, edge, np.repeat(who, 3))
np.maximum.at(hi, edge, np.repeat(who, 3))
m.edges.foreach_set('use_seam', lo != hi)
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.unwrap(method='ANGLE_BASED', fill_holes=True, correct_aspect=False, margin=0)
bpy.ops.uv.select_all(action='SELECT')
bpy.ops.uv.minimize_stretch(blend=0.0, iterations=40)
bpy.ops.uv.average_islands_scale()
bpy.ops.object.mode_set(mode='OBJECT')
uv = np.empty(len(m.loops) * 2, 'f4')
m.uv_layers.active.data.foreach_get('uv', uv)
np.save(a[2], uv.reshape(-1, 3, 2))
print('unwrapped', nt, uv.min(), uv.max())
