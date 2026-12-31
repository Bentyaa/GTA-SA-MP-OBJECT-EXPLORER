#!/usr/bin/env python3
"""Phase 18 stage 3 read-only probe: binary YTYP/YMAP (RSC7 v2 meta).

Reads the bengkel_free2 stream folder in this repo and, when
PHASE18_LSHH points at it, the ls_hills_house stream folder.
Never writes to the sources. Proves against the data itself:
  1. the meta container layout (header tables, structure/enum/
     data-block infos, meta pointer = (offset<<12)|(block+1)),
  2. bengkel MLO interior: 6 rooms (limbo, Room1..Room5),
     9 portals, 12 entities, portalCounts 5/6/3/2/1/1,
     attachedObjects covering entities 0..11 exactly once,
  3. entity counts per YMAP (bengkel 885, ls_hills 801) and
     archetype hash cross-checks against YDR/YTD/YBN stems.

Usage: PHASE18_LSHH=~/workspace/ls_hills_house/ls_hills_house/stream \
         python3 validation/phase18/probe_ytyp_ymap.py
Exit 0 = every check passed, 1 = a check failed.
"""
import collections
import glob
import math
import os
import struct
import sys
import zlib

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                    "..", "phase17", "bengkel_free2", "source",
                    "bengkel_free2", "stream")


def segment_size(flags):
    low = flags & 0xF
    units = (16 * ((flags >> 4) & 1) + 8 * ((flags >> 5) & 3)
             + 4 * ((flags >> 7) & 0xF) + 2 * ((flags >> 11) & 0x3F)
             + ((flags >> 17) & 0x7F))
    v = (flags >> 24) & 0xF
    rev4 = ((v & 1) << 3) | ((v & 2) << 1) | ((v & 4) >> 1) | ((v & 8) >> 3)
    return (512 << low) * (16 * units + rev4)


def joaat(s, lower=True):
    h = 0
    for c in (s.lower() if lower else s).encode():
        h = (h + c) & 0xFFFFFFFF
        h = (h + (h << 10)) & 0xFFFFFFFF
        h ^= h >> 6
    h = (h + (h << 3)) & 0xFFFFFFFF
    h ^= h >> 11
    h = (h + (h << 15)) & 0xFFFFFFFF
    return h


def meta_hash(s):
    return joaat(s, lower=False)


class Meta:
    def __init__(self, path):
        data = open(path, "rb").read()
        assert data[:4] == b"RSC7", path
        ver, sf, gf = struct.unpack_from("<III", data, 4)
        assert ver == 2, (path, ver)
        out = zlib.decompress(data[16:], -15)
        ss, gs = segment_size(sf), segment_size(gf)
        assert ss + gs == len(out) and gs == 0, (path, ss, gs, len(out))
        self.s = out[:ss]
        w = struct.unpack_from("<24I", self.s, 0)
        assert w[4] == 0x50524430, (path, hex(w[4]))
        ns, ne, nb = w[0x48 // 4] & 0xFFFF, w[0x48 // 4] >> 16, w[0x4C // 4]
        sp, ep, bp = w[0x20 // 4] & 0xFFFFFFF, w[0x28 // 4] & 0xFFFFFFF, w[0x30 // 4] & 0xFFFFFFF
        self.structs = {}
        for i in range(ns):
            x = struct.unpack_from("<8I", self.s, sp + i * 0x20)
            entries = [struct.unpack_from("<4I", self.s, (x[4] & 0xFFFFFFF) + j * 16)
                       for j in range(x[7] >> 16)]
            self.structs[x[0]] = (x, entries)
        self.enums = {}
        for i in range(ne):
            x = struct.unpack_from("<6I", self.s, ep + i * 0x18)
            self.enums[x[0]] = [struct.unpack_from("<2I", self.s, (x[2] & 0xFFFFFFF) + j * 8)
                                for j in range(x[4])]
        self.blocks = [struct.unpack_from("<4I", self.s, bp + i * 16) for i in range(nb)]
        for key, length, ptr, _ in self.blocks:
            assert (ptr & 0xFFFFFFF) + length <= ss, (path, hex(key))
        # Root instance: the unique block keyed by the root
        # structure hash. (The header +8 descriptor word at +8 is
        # 1 or 2 on the corpus; its meaning is unproven and it is
        # NOT a meta pointer to the root block.)
        self.root_word = struct.unpack_from(
            "<I", self.s, (w[2] & 0xFFFFFFF) + 8)[0]
        # optional name-string table
        self.name_strings = []
        if w[0x38 // 4]:
            pos = w[0x38 // 4] & 0xFFFFFFF
            while pos < ss:
                nul = self.s.find(b"\0", pos)
                if nul <= pos or nul - pos > 512:
                    break
                chunk = self.s[pos:nul]
                if not all(0x20 <= c < 0x7F for c in chunk):
                    break
                self.name_strings.append(chunk.decode())
                pos = nul + 1

    def meta_ptr(self, v):
        if v == 0:
            return None
        block, off = (v & 0xFFF) - 1, v >> 12
        assert 0 <= block < len(self.blocks), hex(v)
        assert off <= self.blocks[block][1], hex(v)
        return block, off

    def base(self, block, off):
        return (self.blocks[block][2] & 0xFFFFFFF) + off

    def field(self, struct_hash, name):
        _, entries = self.structs[struct_hash]
        h = meta_hash(name)
        for e in entries:
            if e[0] == h:
                return e
        raise KeyError(name)

    def get(self, struct_hash, base, name):
        e = self.field(struct_hash, name)
        off, t = e[1], e[2] & 0xFF
        if t in (20, 98):
            return struct.unpack_from("<i", self.s, base + off)[0]
        if t in (21, 74):
            return struct.unpack_from("<I", self.s, base + off)[0]
        if t == 33:
            return struct.unpack_from("<f", self.s, base + off)[0]
        if t == 51:
            return struct.unpack_from("<3f", self.s, base + off)
        if t == 52:
            return struct.unpack_from("<4f", self.s, base + off)
        raise ValueError((name, t))

    def array(self, base, off):
        v, _hi, cntcap, _pad = struct.unpack_from("<4I", self.s, base + off)
        return self.meta_ptr(v), cntcap & 0xFFFF, cntcap >> 16

    def ptr_array(self, base, off):
        p, cnt, cap = self.array(base, off)
        assert cnt <= cap
        if cnt == 0:
            return []
        start = self.base(*p)
        return [self.meta_ptr(struct.unpack_from("<I", self.s, start + i * 8)[0])
                for i in range(cnt)]

    def struct_array(self, base, off, elem_len):
        p, cnt, cap = self.array(base, off)
        assert cnt <= cap
        if cnt == 0:
            return []
        start = self.base(*p)
        return [(p[0], start + i * elem_len) for i in range(cnt)]

    def prim_array(self, base, off, fmt, stride=None):
        p, cnt, _cap = self.array(base, off)
        if cnt == 0:
            return []
        start = self.base(*p)
        stride = stride or struct.calcsize(fmt)
        return [struct.unpack_from(fmt, self.s, start + i * stride) for i in range(cnt)]

    def string(self, base, off):
        p, cnt, _cap = self.array(base, off)
        if cnt == 0:
            return None
        start = self.base(*p)
        return self.s[start:start + cnt].decode()


def stems(folder, ext):
    return {os.path.basename(p)[:-len(ext)] for p in glob.glob(os.path.join(folder, "*" + ext))}


def main():
    failures = []

    def check(label, ok):
        print(("OK  " if ok else "FAIL"), label)
        if not ok:
            failures.append(label)

    folders = [("bengkel", ROOT, 11, 885)]
    lshh = os.environ.get("PHASE18_LSHH")
    if lshh:
        folders.append(("ls_hills", os.path.expanduser(lshh), 19, 801))

    for label, folder, want_ymaps, want_entities in folders:
        ydr, ytd, ybn = stems(folder, ".ydr"), stems(folder, ".ytd"), stems(folder, ".ybn")
        by_hash = {joaat(n): n for n in ydr | ytd | ybn}
        total_entities = 0
        mlo_instances = 0
        for path in sorted(glob.glob(os.path.join(folder, "*.ymap"))):
            m = Meta(path)
            roots = [i for i, b in enumerate(m.blocks)
                     if b[0] == meta_hash("CMapData")]
            assert len(roots) == 1 and m.blocks[roots[0]][1] == 512, path
            base = m.base(roots[0], 0)
            ents = m.ptr_array(base, 96)
            total_entities += len(ents)
            for b, o in ents:
                sh = m.blocks[b][0]
                assert sh in (meta_hash("CEntityDef"), meta_hash("CMloInstanceDef")), path
                eb = m.base(b, o)
                pos = m.get(sh, eb, "position")
                rot = m.get(sh, eb, "rotation")
                assert all(math.isfinite(x) for x in pos + rot), path
                assert abs(sum(x * x for x in rot) - 1) < 0.01, (path, rot)
                if sh == meta_hash("CMloInstanceDef"):
                    mlo_instances += 1
                    print(f"{label} MLO instance {os.path.basename(path)} "
                          f"arch=0x{m.get(sh, eb, 'archetypeName'):08x} pos={pos} "
                          f"numExitPortals={m.get(sh, eb, 'numExitPortals')}")
        check(f"{label}: {want_ymaps} YMAP, {want_entities} entities",
              len(glob.glob(os.path.join(folder, '*.ymap'))) == want_ymaps
              and total_entities == want_entities)
        print(f"{label}: MLO instances in YMAPs = {mlo_instances}")

        for path in sorted(glob.glob(os.path.join(folder, "*.ytyp"))):
            m = Meta(path)
            roots = [i for i, b in enumerate(m.blocks)
                     if b[0] == meta_hash("CMapTypes")]
            assert len(roots) == 1 and m.blocks[roots[0]][1] == 80, path
            base = m.base(roots[0], 0)
            archs = m.ptr_array(base, 24)
            kinds = collections.Counter()
            resolved = 0
            for b, o in archs:
                sh = m.blocks[b][0]
                kinds[sh] += 1
                ab = m.base(b, o)
                name_hash = m.get(sh, ab, "name")
                name = by_hash.get(name_hash) or next(
                    (s for s in m.name_strings if joaat(s) == name_hash), None)
                resolved += name is not None
                if sh != meta_hash("CMloArchetypeDef"):
                    continue
                ents = m.ptr_array(ab, 152)
                rooms = m.struct_array(ab, 168, 112)
                portals = m.struct_array(ab, 184, 64)
                room_names = [m.string(rbase, 8) for _rb, rbase in rooms]
                portal_counts = [m.get(meta_hash("CMloRoomDef"), rbase, "portalCount")
                                 for _rb, rbase in rooms]
                attached = []
                for _rb, rbase in rooms:
                    attached += [v[0] for v in m.prim_array(rbase, 96, "<i")]
                for _pb, pbase in portals:
                    attached += [v[0] for v in m.prim_array(pbase, 48, "<i")]
                    for f in ("roomFrom", "roomTo"):
                        assert 0 <= m.get(meta_hash("CMloPortalDef"), pbase, f) < len(rooms)
                    assert len(m.prim_array(pbase, 32, "<3f", stride=16)) == 4
                print(f"{label} MLO archetype 0x{name_hash:08x} ({name}): "
                      f"{len(rooms)} rooms {room_names}, {len(portals)} portals, "
                      f"{len(ents)} entities, portalCounts={portal_counts}")
                check(f"{label}: rooms limbo+Room1..5",
                      room_names == ["limbo", "Room1", "Room2", "Room3", "Room4", "Room5"])
                check(f"{label}: 9 portals / 12 entities",
                      len(portals) == 9 and len(ents) == 12)
                check(f"{label}: portalCounts 5/6/3/2/1/1",
                      portal_counts == [5, 6, 3, 2, 1, 1])
                check(f"{label}: attachedObjects cover 0..11 exactly once",
                      sorted(attached) == list(range(12)))
                for b2, o2 in ents:
                    eb = m.base(b2, o2)
                    arch_hash = m.get(m.blocks[b2][0], eb, "archetypeName")
                    assert arch_hash in by_hash, hex(arch_hash)
            print(f"{label} {os.path.basename(path)}: {len(archs)} archetypes "
                  f"{dict((hex(k), v) for k, v in kinds.items())}, "
                  f"names resolved {resolved}/{len(archs)}")

    print("RESULT", "PASS" if not failures else f"FAIL ({len(failures)})")
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
