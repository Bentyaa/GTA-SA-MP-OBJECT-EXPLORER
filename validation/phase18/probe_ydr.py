#!/usr/bin/env python3
"""Phase 18 stage 2 read-only probe of binary YDR v165 decoding.

Proves the layout in RSC7_BINARY_FORMAT_NOTES.md section 7 against:
  1. the three XML ground-truth pairs (vertex/index counts, positions,
     UVs, colours, indices, shader/parameter hashes, embedded
     textures, embedded Box bounds), and
  2. the bengkel_free2 (16 YDR) + ls_hills_house (23 YDR) corpora
     (counts, declaration stride == attribute-size sum, indices in
     range, shader parameter name-hash array placement).

Sources are read-only. Ground-truth fixtures live outside the repo
(~/workspace/work/manz01-ped-conversion/tools); ls_hills_house is
~/workspace/ls_hills_house. Missing optional corpora are reported,
not silently skipped.

Usage: python3 validation/phase18/probe_ydr.py
Exit 0 = every check passed, 1 = a check failed.
"""
import glob
import os
import struct
import sys
import xml.etree.ElementTree as ET
import zlib

HOME = os.path.expanduser("~")
REPO = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
BENGKEL = os.path.join(REPO, "validation", "phase17", "bengkel_free2",
                       "source", "bengkel_free2", "stream")
LSHILLS = os.path.join(HOME, "workspace", "ls_hills_house",
                       "ls_hills_house", "stream")
TOOLS = os.path.join(HOME, "workspace", "work",
                     "manz01-ped-conversion", "tools")

PAIRS = [
    (os.path.join(TOOLS, "szio/tests/data/gta5/gen8/test_drawable.ydr"),
     os.path.join(TOOLS, "szio/tests/data/gta5/test_drawable.ydr.xml")),
    (os.path.join(TOOLS, "Sollumz/tests/assets/gen8/model_with_simple_bounds.ydr"),
     os.path.join(TOOLS, "Sollumz/tests/assets/cwxml/model_with_simple_bounds.ydr.xml")),
    (os.path.join(TOOLS, "Sollumz/tests/assets/gen8/model_with_embedded_textures.ydr"),
     os.path.join(TOOLS, "Sollumz/tests/assets/cwxml/model_with_embedded_textures.ydr.xml")),
]

ATTRS = ["Position", "BlendWeights", "BlendIndices", "Normal",
         "Colour0", "Colour1", "TexCoord0", "TexCoord1", "TexCoord2",
         "TexCoord3", "TexCoord4", "TexCoord5", "TexCoord6",
         "TexCoord7", "Tangent"]
TSIZE = {5: 8, 6: 12, 7: 16, 9: 4}
FAILURES = []


def check(cond, msg):
    if not cond:
        FAILURES.append(msg)
        print("FAIL", msg)


def segment_size(f):
    low = f & 0xF
    units = (16 * ((f >> 4) & 1) + 8 * ((f >> 5) & 3)
             + 4 * ((f >> 7) & 0xF) + 2 * ((f >> 11) & 0x3F)
             + ((f >> 17) & 0x7F))
    v = (f >> 24) & 0xF
    rev = ((v & 1) << 3) | ((v & 2) << 1) | ((v & 4) >> 1) | ((v & 8) >> 3)
    return (512 << low) * (16 * units + rev)


def joaat(s):
    h = 0
    for c in s.lower().encode():
        h = (h + c) & 0xFFFFFFFF
        h = (h + (h << 10)) & 0xFFFFFFFF
        h ^= h >> 6
    h = (h + (h << 3)) & 0xFFFFFFFF
    h ^= h >> 11
    h = (h + (h << 15)) & 0xFFFFFFFF
    return h


class Ydr:
    def __init__(self, path):
        data = open(path, "rb").read()
        self.name = os.path.basename(path)
        magic, self.version, sf, gf = struct.unpack("<4sIII", data[:16])
        assert magic == b"RSC7", self.name
        payload = zlib.decompress(data[16:], -15)
        ss = segment_size(sf)
        assert ss + segment_size(gf) == len(payload), self.name
        self.sys, self.gfx = payload[:ss], payload[ss:]

    def u32(self, o):
        return struct.unpack_from("<I", self.sys, o)[0]

    def u16(self, o):
        return struct.unpack_from("<H", self.sys, o)[0]

    def f32(self, o):
        return struct.unpack_from("<f", self.sys, o)[0]

    def ptr(self, o):
        raw = self.u32(o)
        if raw == 0:
            return None
        assert self.u32(o + 4) == 0, (self.name, hex(o))
        assert raw >> 28 in (5, 6), (self.name, hex(o), hex(raw))
        return raw >> 28, raw & 0x0FFFFFFF

    def sysptr(self, o):
        p = self.ptr(o)
        if p:
            assert p[0] == 5, (self.name, hex(o))
        return p[1] if p else None

    def cstr(self, o):
        return self.sys[o:self.sys.index(b"\0", o)].decode()

    def array(self, o):
        return self.sysptr(o), self.u16(o + 8), self.u16(o + 10)

    def parse(self):
        """Return dict with shaders, embedded, geometries (decoded)."""
        out = {"name": self.cstr(self.sysptr(0xA8)), "shaders": [],
               "embedded": [], "geoms": [], "bounds": None,
               "lod_dist": [self.f32(0x70 + i * 4) for i in range(4)]}
        sg = self.sysptr(0x10)
        td = self.sysptr(sg + 8)
        if td:
            hp, hc, _ = self.array(td + 0x20)
            tp, tc, _ = self.array(td + 0x30)
            check(hc == tc, f"{self.name}: embedded dict count mismatch")
            for i in range(tc):
                t = self.sysptr(tp + i * 8)
                out["embedded"].append({
                    "name": self.cstr(self.sysptr(t + 0x28)),
                    "hash": self.u32(hp + i * 4),
                    "w": self.u16(t + 0x50), "h": self.u16(t + 0x52),
                    "fmt": self.u32(t + 0x58), "mips": self.sys[t + 0x5D],
                    "data": self.ptr(t + 0x70)})
        sp, sc, _ = self.array(sg + 0x10)
        for i in range(sc):
            sh = self.sysptr(sp + i * 8)
            params = self.sysptr(sh)
            cnt = self.u32(sh + 0x10) & 0xFF
            hoff = self.u32(sh + 0x14) & 0xFFFF
            plist, vectors = [], 0
            for j in range(cnt):
                typ = self.sys[params + j * 16]
                data = self.ptr(params + j * 16 + 8)
                val = None
                if typ == 0:
                    # Null texture params exist in the real corpus
                    # (int_noyagarage_room3); recorded as None.
                    val = (self.cstr(self.sysptr(data[1] + 0x28))
                           if data else None)
                elif typ == 1:
                    vectors += 1
                    val = tuple(self.f32(data[1] + k * 4) for k in range(4))
                plist.append((typ, self.u32(params + hoff + j * 4), val))
            check(hoff == cnt * 16 + vectors * 16,
                  f"{self.name} shader{i}: hash offset {hoff}")
            out["shaders"].append({
                "name_hash": self.u32(sh + 8),
                "file_hash": self.u32(sh + 0x18), "params": plist})
        for lod in range(4):
            mp = self.sysptr(0x50 + lod * 8)
            if not mp:
                continue
            ap, ac, _ = self.array(mp)
            for mi in range(ac):
                m = self.sysptr(ap + mi * 8)
                gp, gc, _ = self.array(m + 8)
                check(((self.u32(m + 0x2C) >> 16) & 0xFF) == gc,
                      f"{self.name}: model geometry count tail")
                for gi in range(gc):
                    g = self.sysptr(gp + gi * 8)
                    vb, ib = self.sysptr(g + 0x18), self.sysptr(g + 0x38)
                    decl = self.sysptr(vb + 0x30)
                    flags = self.u32(decl)
                    types = struct.unpack_from("<Q", self.sys, decl + 8)[0]
                    attrs, offs, cur = [], {}, 0
                    for a in range(15):
                        if flags >> a & 1:
                            code = (types >> (4 * a)) & 0xF
                            attrs.append(ATTRS[a])
                            offs[ATTRS[a]] = (cur, code)
                            cur += TSIZE[code]
                    stride = self.u32(vb + 8)
                    vc = self.u32(vb + 0x18)
                    check(cur == stride == self.sys[decl + 4],
                          f"{self.name}: decl stride sum {cur} vs {stride}")
                    check(vc == self.u16(g + 0x60),
                          f"{self.name}: vertex count mismatch")
                    data = self.ptr(vb + 0x20)
                    check(data == self.ptr(g + 0x78),
                          f"{self.name}: vb data != geometry data ptr")
                    raw = (self.sys if data[0] == 5 else self.gfx)
                    verts = []
                    for v in range(vc):
                        base = data[1] + v * stride
                        vert = {}
                        for attr in ("Position", "Normal"):
                            if attr in offs:
                                o = base + offs[attr][0]
                                vert[attr] = struct.unpack_from("<3f", raw, o)
                        if "Colour0" in offs:
                            o = base + offs["Colour0"][0]
                            vert["Colour0"] = tuple(raw[o:o + 4])
                        if "TexCoord0" in offs:
                            o = base + offs["TexCoord0"][0]
                            vert["TexCoord0"] = struct.unpack_from("<2f", raw, o)
                        verts.append(vert)
                    ic = self.u32(ib + 8)
                    check(ic == self.u32(g + 0x58),
                          f"{self.name}: index count mismatch")
                    idata = self.ptr(ib + 0x10)
                    iraw = (self.sys if idata[0] == 5 else self.gfx)
                    indices = list(struct.unpack_from(
                        f"<{ic}H", iraw, idata[1]))
                    check(not indices or max(indices) < vc,
                          f"{self.name}: index out of range")
                    out["geoms"].append({"lod": lod, "attrs": attrs,
                                         "verts": verts,
                                         "indices": indices})
        b = self.sysptr(0xC8)
        if b:
            out["bounds"] = {
                "type": self.u32(b + 0x10),
                "radius": self.f32(b + 0x14),
                "max": tuple(self.f32(b + 0x20 + i * 4) for i in range(3)),
                "margin": self.f32(b + 0x2C),
                "min": tuple(self.f32(b + 0x30 + i * 4) for i in range(3)),
                "center": tuple(self.f32(b + 0x40 + i * 4) for i in range(3)),
                "material": self.sys[b + 0x4C],
                "sphere": tuple(self.f32(b + 0x50 + i * 4) for i in range(3))}
        out["total_v"] = sum(len(g["verts"]) for g in out["geoms"])
        out["total_i"] = sum(len(g["indices"]) for g in out["geoms"])
        return out


def xml_geometries(root):
    """(verts, indices) per geometry in document order, GTAV1 widths."""
    widths = {"Position": 3, "Normal": 3, "Colour0": 4, "TexCoord0": 2}
    geoms = []
    for geo in root.iter("Geometries"):
        for item in geo.findall("Item"):
            layout = [c.tag for c in item.find("VertexBuffer/Layout")]
            toks = item.find("VertexBuffer/Data").text.split()
            stride = sum(widths[a] for a in layout)
            verts = []
            for v in range(len(toks) // stride):
                vert, cur = {}, v * stride
                for attr in layout:
                    vals = toks[cur:cur + widths[attr]]
                    cur += widths[attr]
                    vert[attr] = (tuple(int(float(x)) for x in vals)
                                  if attr == "Colour0"
                                  else tuple(float(x) for x in vals))
                verts.append(vert)
            indices = [int(x) for x in
                       item.find("IndexBuffer/Data").text.split()]
            geoms.append((verts, indices))
    return geoms


def close(a, b, tol=1e-6):
    return len(a) == len(b) and all(abs(x - y) <= tol for x, y in zip(a, b))


def ground_truth():
    for bin_path, xml_path in PAIRS:
        if not os.path.exists(bin_path):
            print(f"SKIP ground truth (missing): {bin_path}")
            continue
        y = Ydr(bin_path)
        check(y.version == 165, f"{y.name}: version {y.version}")
        got = y.parse()
        root = ET.parse(xml_path).getroot()
        check(got["name"] == root.findtext("Name"),
              f"{y.name}: name {got['name']}")
        xml_geoms = xml_geometries(root)
        check(len(got["geoms"]) == len(xml_geoms),
              f"{y.name}: geometry count {len(got['geoms'])} vs {len(xml_geoms)}")
        normal_garbage = 0
        for gi, ((xverts, xidx), g) in enumerate(zip(xml_geoms, got["geoms"])):
            check(len(g["verts"]) == len(xverts),
                  f"{y.name} geom{gi}: {len(g['verts'])}v vs XML {len(xverts)}v")
            check(g["indices"] == xidx, f"{y.name} geom{gi}: indices differ")
            for vi, (xv, bv) in enumerate(zip(xverts, g["verts"])):
                check(close(bv["Position"], xv["Position"]),
                      f"{y.name} geom{gi} v{vi}: position {bv['Position']} vs {xv['Position']}")
                check(close(bv["TexCoord0"], xv["TexCoord0"]),
                      f"{y.name} geom{gi} v{vi}: uv differ")
                check(bv["Colour0"] == xv["Colour0"],
                      f"{y.name} geom{gi} v{vi}: colour differ")
                if not close(bv["Normal"], xv["Normal"]):
                    normal_garbage += 1
        # test_drawable: the binary itself stores garbage in Normal
        # x/y of the first 4 vertices (z=-1 face); every other
        # fixture normal matches XML exactly. Reported, not hidden.
        print(f"{y.name}: {got['total_v']}v/{got['total_i']}i "
              f"geoms={len(got['geoms'])} shaders={len(got['shaders'])} "
              f"embedded={len(got['embedded'])} bounds={got['bounds']} "
              f"normal_mismatches_vs_xml={normal_garbage}")
        if y.name != "test_drawable.ydr":
            check(normal_garbage == 0, f"{y.name}: normal mismatches")
        # Shader name/file hashes + first parameters vs XML.
        xml_shaders = root.findall("ShaderGroup/Shaders/Item")
        check(len(got["shaders"]) == len(xml_shaders),
              f"{y.name}: shader count")
        for sh, xsh in zip(got["shaders"], xml_shaders):
            check(sh["name_hash"] == joaat(xsh.findtext("Name")),
                  f"{y.name}: shader name hash")
            check(sh["file_hash"] == joaat(xsh.findtext("FileName")),
                  f"{y.name}: shader file hash")
            for xparam in xsh.findall("Parameters/Item"):
                name = xparam.get("name")
                match = [p for p in sh["params"] if p[1] == joaat(name)]
                check(len(match) == 1,
                      f"{y.name}: param {name} hash not found exactly once")
                if not match:
                    continue
                typ, _, val = match[0]
                if xparam.get("type") == "Texture":
                    check(typ == 0 and val == xparam.findtext("Name"),
                          f"{y.name}: texture param {name} = {val}")
                else:
                    want = tuple(float(xparam.get(k)) for k in "xyzw")
                    check(typ == 1 and close(val, want),
                          f"{y.name}: vector param {name} = {val} vs {want}")
        # Embedded textures vs XML.
        xml_tex = root.findall("ShaderGroup/TextureDictionary/Item")
        check(len(got["embedded"]) == len(xml_tex),
              f"{y.name}: embedded texture count")
        for tex, xtex in zip(got["embedded"], xml_tex):
            check(tex["name"] == xtex.findtext("Name")
                  and tex["hash"] == joaat(tex["name"])
                  and tex["w"] == int(xtex.find("Width").get("value"))
                  and tex["h"] == int(xtex.find("Height").get("value"))
                  and tex["mips"] == int(xtex.find("MipLevels").get("value")),
                  f"{y.name}: embedded texture {tex}")
        # Embedded Box bounds vs XML.
        xbounds = root.find("Bounds")
        if xbounds is not None:
            b = got["bounds"]
            check(b is not None and b["type"] == 3,
                  f"{y.name}: bounds type {b}")
            if b:
                def xyz(tag):
                    e = xbounds.find(tag)
                    return tuple(float(e.get(k)) for k in "xyz")
                check(close(b["min"], xyz("BoxMin"))
                      and close(b["max"], xyz("BoxMax"))
                      and close(b["center"], xyz("BoxCenter"))
                      and close(b["sphere"], xyz("SphereCenter"))
                      and abs(b["radius"] - float(xbounds.find("SphereRadius").get("value"))) < 1e-6
                      and abs(b["margin"] - float(xbounds.find("Margin").get("value"))) < 1e-6
                      and b["material"] == int(xbounds.find("MaterialIndex").get("value")),
                      f"{y.name}: Box bounds fields {b}")


def corpus(label, pattern, expect_files):
    files = sorted(glob.glob(pattern))
    if not files:
        print(f"SKIP corpus {label} (missing): {pattern}")
        return
    check(len(files) == expect_files,
          f"{label}: {len(files)} files, expected {expect_files}")
    tv = ti = 0
    for path in files:
        y = Ydr(path)
        check(y.version == 165, f"{y.name}: version {y.version}")
        got = y.parse()
        tv += got["total_v"]
        ti += got["total_i"]
        print(f"{label} {y.name}: v={got['total_v']} i={got['total_i']} "
              f"geoms={len(got['geoms'])} shaders={len(got['shaders'])} "
              f"embedded={len(got['embedded'])} "
              f"bounds_type={got['bounds']['type'] if got['bounds'] else None}")
    print(f"{label}: {len(files)} files, total vertices={tv}, indices={ti}")


def main():
    ground_truth()
    corpus("bengkel", os.path.join(BENGKEL, "*.ydr"), 16)
    corpus("ls_hills", os.path.join(LSHILLS, "*.ydr"), 23)
    if FAILURES:
        print(f"{len(FAILURES)} FAILURES")
        return 1
    print("ALL CHECKS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
