#!/usr/bin/env python3
"""Phase 18 stage 1 read-only probe of the real bengkel_free2 RSC7 corpus.

Reads validation/phase17/bengkel_free2/source/bengkel_free2/stream/* only;
never writes to the sources. Proves, against the data itself:
  1. the flags -> segment-size formula (system+graphics == inflated size
     for every RSC7 file), and
  2. the binary YTD dictionary layout (hash array, texture pointer array,
     name/dims/format/mips/stride, graphics pixel references).

Usage: python3 validation/phase18/probe_rsc7.py
Exit 0 = every check passed, 1 = a check failed.
"""
import collections
import glob
import hashlib
import os
import struct
import sys
import zlib

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                    "..", "phase17", "bengkel_free2", "source",
                    "bengkel_free2", "stream")


def segment_size(flags):
    """Flags -> segment bytes, derived from the corpus (see
    RSC7_BINARY_FORMAT_NOTES.md). Bits 28-31 do not affect the size."""
    low = flags & 0xF
    units = (16 * ((flags >> 4) & 1) + 8 * ((flags >> 5) & 3)
             + 4 * ((flags >> 7) & 0xF) + 2 * ((flags >> 11) & 0x3F)
             + ((flags >> 17) & 0x7F))
    v = (flags >> 24) & 0xF
    rev4 = ((v & 1) << 3) | ((v & 2) << 1) | ((v & 4) >> 1) | ((v & 8) >> 3)
    return (512 << low) * (16 * units + rev4)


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


def main():
    failures = 0
    files = sorted(glob.glob(os.path.join(ROOT, "*")))
    rsc7 = 0
    for path in files:
        data = open(path, "rb").read()
        name = os.path.basename(path)
        if data[:4] != b"RSC7":
            print(f"{name}: magic {data[:4]!r} (not RSC7, skipped)")
            continue
        rsc7 += 1
        ver, sf, gf = struct.unpack("<III", data[4:16])
        out = zlib.decompress(data[16:], -15)
        ss, gs = segment_size(sf), segment_size(gf)
        ok = ss + gs == len(out)
        failures += 0 if ok else 1
        print(f"{name:42s} v{ver:<4} sys_flags=0x{sf:08x} gfx_flags=0x{gf:08x} "
              f"sys={ss} gfx={gs} inflated={len(out)} {'OK' if ok else 'MISMATCH'}")
    print(f"segment formula: {rsc7 - failures}/{rsc7} exact")

    # ---- YTD binary dictionary -------------------------------------------
    path = os.path.join(ROOT, "bengkelgratisnew.ytd")
    data = open(path, "rb").read()
    print("ytd sha256", hashlib.sha256(data).hexdigest())
    ver, sf, gf = struct.unpack("<III", data[4:16])
    out = zlib.decompress(data[16:], -15)
    ss, gs = segment_size(sf), segment_size(gf)
    sysb, gfx = out[:ss], out[ss:]
    u32 = lambda o: struct.unpack_from("<I", sysb, o)[0]
    u16 = lambda o: struct.unpack_from("<H", sysb, o)[0]
    # root: +0x20 hashes array ptr, +0x28 count/cap u16s,
    #       +0x30 texture ptr array, +0x38 count/cap u16s
    hash_ptr, count, cap = u32(0x20), u16(0x28), u16(0x2A)
    tex_ptr, count2, cap2 = u32(0x30), u16(0x38), u16(0x3A)
    print(f"ytd v{ver} sys={ss} gfx={gs} hashes@0x{hash_ptr & 0x0FFFFFFF:x} "
          f"count={count}/{cap} textures@0x{tex_ptr & 0x0FFFFFFF:x} count={count2}/{cap2}")
    hashes = [u32((hash_ptr & 0x0FFFFFFF) + i * 4) for i in range(count)]
    ptrs = [u32((tex_ptr & 0x0FFFFFFF) + i * 8) for i in range(count)]
    checks = {
        "hash ptr is system pointer (0x5...)": hash_ptr >> 28 == 5,
        "texture ptr is system pointer (0x5...)": tex_ptr >> 28 == 5,
        "counts agree": count == count2 and cap == cap2,
        "hashes sorted ascending": hashes == sorted(hashes),
        "all texture ptrs system + in-bounds":
            all(p >> 28 == 5 and (p & 0x0FFFFFFF) + 0x90 <= ss for p in ptrs),
    }
    formats = collections.Counter()
    dims = collections.Counter()
    mips = collections.Counter()
    joaat_ok = stride_ok = data_ok = 0
    names = []
    for i, p in enumerate(ptrs):
        base = p & 0x0FFFFFFF
        name_ptr = u32(base + 0x28)
        name = sysb[name_ptr & 0x0FFFFFFF:].split(b"\0")[0].decode()
        names.append(name)
        w, h, depth, stride = u16(base + 0x50), u16(base + 0x52), u16(base + 0x54), u16(base + 0x56)
        fmt = sysb[base + 0x58:base + 0x5C]
        levels = sysb[base + 0x5D]
        data_ptr = u32(base + 0x70)
        formats[fmt] += 1
        dims[(w, h)] += 1
        mips[levels] += 1
        joaat_ok += joaat(name) == hashes[i]
        expect_stride = {b"DXT1": w // 2, b"DXT5": w, b"\x15\0\0\0": w * 4}.get(fmt)
        stride_ok += expect_stride == stride
        level0 = stride * h if fmt in (b"DXT1", b"DXT5", b"\x15\0\0\0") else 0
        data_ok += (data_ptr >> 28 == 6 and depth == 1
                    and (data_ptr & 0x0FFFFFFF) + level0 <= gs)
    checks["joaat(lower(name)) == dictionary hash for all"] = joaat_ok == count
    checks["stride matches format/width for all"] = stride_ok == count
    checks["data ptr graphics (0x6...) + level0 in-bounds for all"] = data_ok == count
    checks["names unique (case-insensitive)"] = len({n.lower() for n in names}) == count
    for label, ok in checks.items():
        print(("OK  " if ok else "FAIL"), label)
        failures += 0 if ok else 1
    print("formats", dict(formats))
    print("mip levels", dict(sorted(mips.items())))
    print("top dims", dims.most_common(6))
    print("first textures", names[:5])
    print("RESULT", "PASS" if failures == 0 else f"FAIL ({failures})")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
