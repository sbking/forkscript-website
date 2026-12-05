"""Render the reflection probe and orthographic irradiance receiver in Cycles."""
import math
import subprocess
import tempfile
import numpy as np
from pathlib import Path
import bpy
from mathutils import Vector

assets = Path(__file__).resolve().parent
app = assets.parents[3]
temporary = tempfile.TemporaryDirectory()
work = Path(temporary.name)

# Read the same indexed triangles used by both renderers. Blender's up axis is Z.
exporter = """
import { buildStaticHardwareMesh } from './src/render/rack3d/scene.ts';
import { MagazineLightField } from './src/render/rack3d/layout.ts';
import { MatId, VertexStrideFloats } from './src/render/rack3d/geometry.ts';
const { vertices, indices } = buildStaticHardwareMesh();
const ids = Uint32Array.from(indices);
const data = new Float32Array(vertices.length / VertexStrideFloats * 4);
for(let i=0;i<data.length/4;i++){
  const p=i*VertexStrideFloats;
  data.set([vertices[p],-vertices[p+2],vertices[p+1],vertices[p+8]],i*4);
}
await Bun.write(process.env.BAKE_DIR+'/points',data);
await Bun.write(process.env.BAKE_DIR+'/triangles',ids);
console.log(JSON.stringify({ materials: MatId, field: MagazineLightField }));
"""
import os
import json
layout = json.loads(subprocess.check_output(
    ["bun", "-e", exporter], cwd=app, env={**os.environ, "BAKE_DIR":str(work)}, text=True))
materials = layout["materials"]
field = layout["field"]
points = np.fromfile(work/"points", dtype=np.float32).reshape(-1,4)
faces = np.fromfile(work/"triangles", dtype=np.uint32).reshape(-1,3)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.seed = 19
scene.cycles.samples = 160
scene.cycles.max_bounces = 5
scene.cycles.use_denoising = True
scene.render.resolution_percentage = 100
scene.render.dither_intensity = 0
scene.render.image_settings.color_depth = "8"
scene.render.image_settings.compression = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.view_settings.view_transform = "Standard"
scene.render.film_transparent = False
world = bpy.data.worlds.new("Studio surround")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
bg.inputs[0].default_value = (.15,.17,.205,1)
bg.inputs[1].default_value = .3

def material(name, color, emission=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    node = m.node_tree.nodes.get("Principled BSDF")
    node.inputs["Base Color"].default_value = (*color,1)
    node.inputs["Roughness"].default_value = .88
    node.inputs["Emission Color"].default_value = (*color,1)
    node.inputs["Emission Strength"].default_value = emission
    return m

def box(name, pos, dimensions, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=pos)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = dimensions
    obj.data.materials.append(mat)
    return obj

def card(name, pos, dimensions, mat):
    obj = box(name,pos,dimensions,mat)
    obj.rotation_euler = (-Vector(pos)).to_track_quat('Z','Y').to_euler()

def render(name, width, height):
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.filepath = str(assets / name)
    bpy.ops.render.render(write_still=True)

card("Warm key softbox",(3.4,-3,4.6),(5.2,2.6,.08),material("Silk",(1,.8,.6),4.1))
card("Slate fill strip",(-4.4,-2.2,1.8),(.8,4.4,.06),material("Scrim",(.56,.68,.88),.75))
card("Black flag",(4.6,1.4,.8),(3,5,.1),material("Duvetyne",(.013,.014,.016)))
card("Black ceiling",(-2.6,1.8,4.4),(5,4,.1),material("Duvetyne",(.012,.013,.015)))
card("Return",(1.5,-2,-4),(10,8,.1),material("Walnut",(.3,.14,.065)))
bpy.ops.object.camera_add(location=(0,0,0),rotation=(math.pi/2,0,0))
cam = bpy.context.object
scene.camera = cam
cam.data.type = "PANO"
cam.data.panorama_type = "EQUIRECTANGULAR"
scene.view_settings.exposure = -2
render("studio-probe.png",512,256)
for obj in list(scene.objects):
    if obj != cam:
        bpy.data.objects.remove(obj,do_unlink=True)
scene.view_settings.exposure = 0
ground = material("Unit diffuse",(.78,.78,.78))
floor = -6.34
box("Receiver",(1,3,floor-.05),(90,90,.1),ground)
black = material("Cabinet",(.065,.06,.055))
def scene_mesh(name, triangles, mat, visible):
    mesh = bpy.data.meshes.new(name)
    used, remap = np.unique(triangles.flatten(), return_inverse=True)
    mesh.from_pydata(points[used,:3].tolist(), [], remap.reshape(-1,3).tolist())
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.visible_camera = visible
    return obj

mat_ids = points[faces[:,0],3]
paper_faces = np.isin(mat_ids, [materials["paperNext"], materials["paperStock"]])
cabinet = faces[~paper_faces & (mat_ids != materials["deskMat"])]
scene_mesh("Console and magazine", cabinet, black, False)
scene_mesh("Paper pad", faces[paper_faces], black, False)
scene.render.image_settings.color_mode="BW"
bpy.ops.object.light_add(type="AREA",location=(13,-12,13))
lamp=bpy.context.object
lamp.data.energy=5600
lamp.data.shape="RECTANGLE"
lamp.data.size=9
lamp.data.size_y=5
lamp.rotation_euler=(Vector((6,-2,floor))-lamp.location).to_track_quat('-Z','Y').to_euler()
cam.data.type="ORTHO"
cam.data.ortho_scale=40
cam.location=(1,4,22)
cam.rotation_euler=(0,0,0)
previous_slot=None
previous_paper=None
if (assets/"bench-irradiance.png").exists():
    old=bpy.data.images.load(str(assets/"bench-irradiance.png"),check_existing=False)
    old_pixels=np.empty(old.size[0]*old.size[1]*4,dtype=np.float32)
    old.pixels.foreach_get(old_pixels)
    bpy.data.images.remove(old)
    previous_slot=np.percentile(old_pixels.reshape(-1,4)[:,1],[99.0])[0]
    previous_paper=np.percentile(old_pixels.reshape(-1,4)[:,2],[99.0])[0]
scene.cycles.samples=384
render("bench-irradiance.png",768,576)

def channel(file):
    img=bpy.data.images.load(str(file),check_existing=False)
    pixels=np.empty(768*576*4,dtype=np.float32)
    img.pixels.foreach_get(pixels)
    bpy.data.images.remove(img)
    return pixels.reshape(-1,4)[:,0].copy()

out=assets/"bench-irradiance.png"
desk=channel(out)
for obj in list(scene.objects):
    if obj!=cam and obj!=lamp:
        bpy.data.objects.remove(obj,do_unlink=True)
lamp.location=(field["centerX"]+6,-8,12)
lamp.rotation_euler=(Vector((field["centerX"],1,0))-lamp.location).to_track_quat('-Z','Y').to_euler()
bpy.ops.object.light_add(type="AREA",location=(field["centerX"]+3,-9,17))
overhead=bpy.context.object
overhead.data.energy=1900
overhead.data.shape="RECTANGLE"
overhead.data.size=7
overhead.data.size_y=3
overhead.rotation_euler=(Vector((field["centerX"],0,1))-overhead.location).to_track_quat('-Z','Y').to_euler()
scene.cycles.samples=1024
magazine = cabinet[np.min(points[cabinet,0],axis=1)>field["woodX0"]]
scene_mesh("Anodized rack and walnut cheeks", magazine, ground, True)
cam.data.ortho_scale=field["width"]
cam.location=(field["centerX"], -15, field["top"] - field["height"]/2)
cam.rotation_euler=(math.pi/2,0,0)
render("magazine-light.tmp.png",768,576)
slot_file=assets/"magazine-light.tmp.png"
slot=channel(slot_file)
slot_file.unlink()
if previous_slot is not None:
    slot=np.clip(slot*(previous_slot/max(np.percentile(slot,99.0),1e-4)),0,1)
scene_mesh("Mounted paper receiver", faces[paper_faces], ground, True)
render("paper-light.tmp.png",768,576)
paper_file=assets/"paper-light.tmp.png"
paper=channel(paper_file)
paper_file.unlink()
if previous_paper is not None:
    paper=np.clip(paper*(previous_paper/max(np.percentile(paper,99.0),1e-4)),0,1)
rgb=np.column_stack((desk,slot,paper,np.ones_like(desk))).ravel()
packed=bpy.data.images.new("Receiver lightfields",width=768,height=576,alpha=False,float_buffer=True)
packed.pixels.foreach_set(rgb)
scene.render.image_settings.color_mode="RGB"
packed.save_render(str(out),scene=scene)
