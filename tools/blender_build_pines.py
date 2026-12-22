"""
Builds the Da Lat pines (Pinus kesiya): tall bare reddish trunk, irregular crown of needle clouds.
Three tree shapes plus the lone hero pine, each with three levels of detail in one mesh and one texture.

  Blender -b --factory-startup -P tools/blender_build_pines.py
  bun tools/asset-pipeline/packWebModels.ts dalat_pines.glb

Texture layout (1024x512), also relied on by PineForest.tsx:
  u 0 to 0.4375       loose needle cluster, for close trees
  u 0.4375 to 0.875   dense needle cluster, for distant trees
  u 0.875 to 1        bark, repeats along v
"""
import math
import os
import random

import bpy
import numpy as np
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets_src", "web_glb", "dalat_pines.glb")
CELL = 448
TEX_W, TEX_H = 1024, 512
UP = Vector((0, 0, 1))


# ---------------------------------------------------------------- texture
def needle_cluster(rng, sprigs, disc, length):
    """Light value and coverage of many small needle fans, drawn at double size and averaged down"""
    size = CELL * 2
    light = np.zeros((size, size))
    cover = np.zeros((size, size))
    for i in range(sprigs):
        # Outer sprigs first, so inner ones overlap them
        r = disc * math.sqrt(1 - i / sprigs)
        a = i * 2.39996 + rng.uniform(-0.4, 0.4)
        cx, cy = 0.5 + r * math.cos(a), 0.5 + r * math.sin(a)
        tone = rng.uniform(0.72, 1.0)
        out = a if r > 0.05 else rng.uniform(0, 6.283)
        for _ in range(74):
            spread = rng.gauss(0, 1.0)
            na = out + spread
            nl = length * rng.uniform(0.65, 1.0) * (1.0 - 0.12 * abs(spread))
            steps = int(nl * size * 1.2)
            t = np.linspace(0, 1, steps)
            bend = rng.uniform(-0.25, 0.25)
            x = cx + np.cos(na + bend * t) * nl * t
            y = cy + np.sin(na + bend * t) * nl * t
            value = tone * rng.uniform(0.78, 1.0) * (0.62 + 0.38 * t)
            for ox, oy in ((0, 0), (1, 0), (0, 1), (1, 1)):
                px = np.clip((x * size).astype(int) + ox, 0, size - 1)
                py = np.clip((y * size).astype(int) + oy, 0, size - 1)
                light[py, px] = value
                cover[py, px] = 1
    light = light.reshape(CELL, 2, CELL, 2)
    cover = cover.reshape(CELL, 2, CELL, 2)
    c = cover.mean(axis=(1, 3))
    v = np.where(c > 0, (light * cover).sum(axis=(1, 3)) / np.maximum(cover.sum(axis=(1, 3)), 1), 0.7)
    return v, np.clip(c * 1.25, 0, 1)


def bark(width, height, rng):
    np_rng = np.random.default_rng(5)
    y, x = np.mgrid[0:height, 0:width]
    u, v = x / width, y / height

    def noise(cu, cv):
        grid = np_rng.random((cv, cu))
        gx, gy = u * cu, v * cv
        ix, iy = gx.astype(int), gy.astype(int)
        fx, fy = gx - ix, gy - iy
        fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
        g = lambda a, b: grid[b % cv, a % cu]
        return (g(ix, iy) * (1 - fx) + g(ix + 1, iy) * fx) * (1 - fy) + (
            g(ix, iy + 1) * (1 - fx) + g(ix + 1, iy + 1) * fx
        ) * fy

    plates = noise(9, 7) * 0.5 + noise(16, 20) * 0.5
    cracks = np.clip((plates - 0.36) / 0.22, 0, 1)
    return (0.58 + 0.38 * cracks) * (0.86 + 0.28 * noise(40, 110))


def build_image():
    rng = random.Random(11)
    rgba = np.zeros((TEX_H, TEX_W, 4), dtype=np.float32)
    rgba[..., :3] = 0.7
    pad = (TEX_H - CELL) // 2
    for i, (sprigs, disc, length) in enumerate(((17, 0.29, 0.19), (34, 0.32, 0.17))):
        light, alpha = needle_cluster(rng, sprigs, disc, length)
        x0 = i * CELL
        # Slightly warmer needle tips
        rgba[pad : pad + CELL, x0 : x0 + CELL, 0] = light * (0.92 + 0.1 * light)
        rgba[pad : pad + CELL, x0 : x0 + CELL, 1] = light
        rgba[pad : pad + CELL, x0 : x0 + CELL, 2] = light * 0.94
        rgba[pad : pad + CELL, x0 : x0 + CELL, 3] = alpha
    b = np.clip(bark(TEX_W - 2 * CELL, TEX_H, rng), 0, 1)
    rgba[:, 2 * CELL :, 0] = b
    rgba[:, 2 * CELL :, 1] = b * 0.97
    rgba[:, 2 * CELL :, 2] = b * 0.93
    rgba[:, 2 * CELL :, 3] = 1
    image = bpy.data.images.new("DalatPine", TEX_W, TEX_H, alpha=True)
    image.alpha_mode = "CHANNEL_PACKED"
    image.pixels.foreach_set(rgba.ravel())
    image.update()
    image.pack()
    return image


# ---------------------------------------------------------------- tree shape
def lerp(a, b, t):
    return a + (b - a) * t


class Skeleton:
    """Trunk, branches and needle clouds of one tree; all levels of detail are drawn from it"""

    def __init__(self, seed, height, crown_base, branches, reach, lean, radius, puff):
        rng = random.Random(seed)
        self.height, self.radius = height, radius
        phase, wobble = rng.uniform(0, 6.28), rng.uniform(0.14, 0.3)

        def trunk(t):
            bend = lean * t * t + wobble * math.sin(t * 4.4 + phase) * t
            side = wobble * 0.8 * math.sin(t * 3.3 + phase * 1.7) * t
            return Vector((bend, side, height * t))

        self.trunk = trunk
        self.branches, self.puffs = [], []
        for i in range(branches):
            k = i / max(1, branches - 1)
            t = lerp(crown_base, 0.95, k**0.88) + rng.uniform(-0.012, 0.012)
            a = i * 2.39996 + rng.uniform(-0.5, 0.5)
            # Widest a third of the way up the crown, open and uneven below
            shape = math.sin(math.pi * min(1, 0.3 + 0.7 * k) ** 0.85) ** 0.85
            length = reach * max(0.24, shape) * rng.uniform(0.72, 1.12)
            rise = lerp(0.12, 0.75, k) + rng.uniform(-0.12, 0.16)
            start = trunk(t)
            out = Vector((math.cos(a), math.sin(a), 0))
            tip = start + out * length + UP * (rise * length * 0.55 + 0.1)
            mid = start.lerp(tip, 0.55) - UP * length * 0.07
            self.branches.append((start, mid, tip, radius * lerp(0.3, 0.14, k)))
            size = puff * lerp(1.06, 0.74, k) * rng.uniform(0.84, 1.16)
            self.puffs.append((tip, size))
            if length > reach * 0.55:
                sideways = Vector((-out.y, out.x, 0)) * rng.choice((-1, 1))
                self.puffs.append((start.lerp(tip, 0.6) + sideways * size * 0.6 + UP * 0.22, size * 0.82))
        top = trunk(1)
        self.puffs.append((top + UP * 0.05, puff * 0.74))
        self.puffs.append((trunk(0.93) + Vector((0.2, -0.15, 0)), puff * 0.8))
        self.center = sum((p for p, _ in self.puffs), Vector()) / len(self.puffs)
        self.low = min(p.z - s * 0.5 for p, s in self.puffs)
        self.high = max(p.z + s * 0.5 for p, s in self.puffs)


class Builder:
    def __init__(self):
        self.verts, self.faces, self.uvs, self.normals, self.colors = [], [], [], [], []

    def vert(self, p, uv, n, c):
        self.verts.append(p)
        self.uvs.append(uv)
        self.normals.append(n.normalized())
        self.colors.append(c)
        return len(self.verts) - 1

    def tube(self, points, radii, sides, color, v_scale):
        rings, along = [], 0.0
        for i, (p, r) in enumerate(zip(points, radii)):
            tangent = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
            x = tangent.cross(Vector((0.31, 0.95, 0.02))).normalized()
            y = tangent.cross(x)
            if i:
                along += (p - points[i - 1]).length
            ring = []
            for s in range(sides + 1):
                a = s / sides * math.tau
                n = x * math.cos(a) + y * math.sin(a)
                u = lerp(0.885, 0.99, s / sides)
                ring.append(self.vert(p + n * r, (u, along * v_scale), n, color(p)))
            rings.append(ring)
        for a, b in zip(rings, rings[1:]):
            for s in range(sides):
                self.faces.append((a[s], a[s + 1], b[s + 1], b[s]))

    def card(self, center, normal, size, roll, cell, tree, puff_center, puff_size):
        x = normal.cross(UP if abs(normal.z) < 0.9 else Vector((1, 0, 0))).normalized()
        y = normal.cross(x)
        c, s = math.cos(roll), math.sin(roll)
        x, y = x * c + y * s, y * c - x * s
        ids = []
        for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            p = center + (x * sx + y * sy) * size * 0.5
            # Round shading for every needle cloud and for the crown as a whole, not per flat card
            n = (p - puff_center) / puff_size * 0.75 + (p - tree.center) / tree.height * 1.5 + UP * 0.42
            crown = (p.z - tree.low) / (tree.high - tree.low)
            inside = (p - puff_center).z / puff_size
            trunk = tree.trunk(min(1, max(0, p.z / tree.height)))
            outward = min(1, (Vector((p.x, p.y, 0)) - Vector((trunk.x, trunk.y, 0))).length / 2.6)
            shade = min(1.12, max(0.3, 0.42 + 0.2 * crown + 0.34 * inside + 0.3 * outward))
            deep, lit = (0.040, 0.100, 0.042), (0.215, 0.350, 0.095)
            color = tuple(lerp(d, l, shade) for d, l in zip(deep, lit))
            u = (cell + 0.5 + sx * 0.49) * CELL / TEX_W
            v = 0.5 + sy * 0.49 * CELL / TEX_H
            ids.append(self.vert(p, (u, v), n, color))
        self.faces.append(tuple(ids))

    def to_object(self, name, material):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.verts, [], self.faces)
        layer = mesh.uv_layers.new(name="UVMap")
        color = mesh.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
        for i, c in enumerate(self.colors):
            color.data[i].color = (*c, 1)
        mesh.color_attributes.active_color = color
        for loop in mesh.loops:
            layer.data[loop.index].uv = self.uvs[loop.vertex_index]
        for polygon in mesh.polygons:
            polygon.use_smooth = True
        mesh.normals_split_custom_set_from_vertices(self.normals)
        mesh.materials.append(material)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        return obj


# Trunk rings and sides, branch sides (0: no branches), cards per needle cloud, card size, texture cell
LEVELS = (
    dict(rings=8, sides=8, branch=4, cards=7, size=1.5, cell=0),
    dict(rings=5, sides=5, branch=3, cards=3, size=1.75, cell=1),
    dict(rings=2, sides=3, branch=0, cards=1, size=1.95, cell=1),
)


def build_tree(name, material, tree, detail=1.0):
    for level, spec in enumerate(LEVELS):
        rng = random.Random(name + str(level))
        b = Builder()
        bark_low, bark_high = (0.150, 0.094, 0.066), (0.330, 0.150, 0.080)

        def bark_color(p):
            t = min(1, p.z / tree.height * 1.25)
            return tuple(lerp(a, c, t) for a, c in zip(bark_low, bark_high))

        rings = int(spec["rings"] * detail)
        ts = [i / rings for i in range(rings + 1)]
        radii = [tree.radius * (lerp(1, 0.2, t**0.85) + 0.55 * max(0, 1 - t * 14)) for t in ts]
        if level == 0:
            # Extra ring where the roots flare out
            ts.insert(1, 0.045)
            radii.insert(1, tree.radius * 1.06)
        b.tube([tree.trunk(t) for t in ts], radii, int(spec["sides"] * detail), bark_color, 0.34)
        if spec["branch"]:
            for start, mid, tip, r in tree.branches:
                points = [start, mid, tip] if level == 0 else [start, tip]
                rs = [r, r * 0.66, r * 0.25] if level == 0 else [r, r * 0.3]
                b.tube(points, rs, spec["branch"], bark_color, 0.5)
        cards = max(1, round(spec["cards"] * (detail if level == 0 else 1)))
        for index, (center, size) in enumerate(tree.puffs):
            for i in range(cards):
                if cards == 1:
                    a = index * 1.9
                    normal, offset, scale = Vector((math.cos(a), math.sin(a), 0.35)), Vector(), 1
                else:
                    # Spread over a flattened ball
                    z = 1 - 2 * (i + 0.5) / cards
                    a = i * 2.39996 + rng.uniform(-0.4, 0.4) + index
                    ring = math.sqrt(1 - z * z)
                    way = Vector((ring * math.cos(a), ring * math.sin(a), z))
                    offset = Vector((way.x, way.y, way.z * 0.42)) * size * 0.55
                    normal = way + Vector((rng.uniform(-0.6, 0.6), rng.uniform(-0.6, 0.6), rng.uniform(-0.2, 0.7)))
                    scale = rng.uniform(0.85, 1.12)
                b.card(
                    center + offset, normal.normalized(), size * spec["size"] * scale,
                    rng.uniform(0, 6.28), spec["cell"], tree, center, size,
                )
        obj = b.to_object(f"{name}_LOD{level}", material)
        print(obj.name, "triangles", sum(len(f) - 2 for f in b.faces))


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    material = bpy.data.materials.new("DalatPine")
    material.use_nodes = True
    nodes, links = material.node_tree.nodes, material.node_tree.links
    texture = nodes.new("ShaderNodeTexImage")
    texture.image = build_image()
    shader = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    links.new(texture.outputs["Color"], shader.inputs["Base Color"])
    links.new(texture.outputs["Alpha"], shader.inputs["Alpha"])
    shader.inputs["Roughness"].default_value = 0.85

    build_tree("PineTall", material, Skeleton(3, 13.4, 0.42, 19, 3.1, 0.5, 0.25, 1.22))
    build_tree("PineFull", material, Skeleton(8, 11.4, 0.24, 24, 3.2, -0.25, 0.24, 1.18))
    build_tree("PineLeaning", material, Skeleton(21, 12.4, 0.5, 15, 3.6, 1.6, 0.23, 1.3))
    build_tree("PineHero", material, Skeleton(42, 17.5, 0.34, 34, 6.2, 1.1, 0.52, 1.75), detail=1.4)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT, export_format="GLB", export_yup=True, export_normals=True, export_texcoords=True,
        export_vertex_color="ACTIVE", export_animations=False, export_image_format="AUTO",
    )
    print("saved", OUT, os.path.getsize(OUT))


main()
