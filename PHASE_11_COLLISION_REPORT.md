# Phase 11 — P11-4 Collision Engine Advanced

Tanggal: 29 Desember 2026. Branch `phase11-asset-engine`.
Tanpa commit/push per instruksi Bent (push di akhir rangkaian).

## Audit awal

Parser COL (`src-tauri/src/assets/col.rs`) dan collision viewer
Phase 5 (`src/three/viewer.ts`, panel di `src/views/viewer.ts`)
sudah kuat: COLL v1/COL2/COL3 body-valid (10.155 model korpus),
sphere/box/vertex/face/face-group/shadow, cap ukuran/jumlah,
per-model malformed tanpa menghentikan archive, COL4 eksplisit
`unsupported: COL4` (0 sampel — tetap UNSUPPORTED, format tidak
ditebak), toggle visible/solid/wireframe/bounds/hide-model/shadow,
primitif sphere/box berwarna per material byte, warnings tampil.

Celah yang ditutup tahap ini:

1. Tidak ada pilih/inspect elemen collision.
2. Tidak ada readout ukuran collision.
3. Face group tidak digambar; primitif tidak bisa ditoggle sendiri.
4. Diagnostic degenerat/cakupan face-group belum ada.
5. Belum ada cap jumlah model per archive.

## Perubahan

### Backend (`col.rs`)

- Cap `MAX_MODELS = 100.000` pada walk archive (guard alokasi);
  berhenti dengan warning tercatat.
- Diagnostic baru di `body.warnings` (dicatat, tidak ditolak/
  "diperbaiki"): jumlah face degenerat (indeks berulang), shadow
  face degenerat, box dengan flag surface > 1, face yang tidak
  tercakup face group, face yang tercakup >1 face group.
- Fixture sintetis baru (`tests_col_glb_p11.rs`): COL2 valid
  (sphere+box+mesh+face group, diagnostic degenerat/uncovered/
  flag terbukti), truncated, invalid count, invalid face index,
  overflow declared size, face offset korup, COL4 unsupported
  tanpa geometri karangan, unknown magic = error archive.

### Frontend

- `src/three/collision-inspect.ts` (baru, murni tanpa Three.js):
  `measureCollision` (ukuran/diagonal bbox header, ukuran/diagonal/
  pusat mesh, radius bounding sphere, hitungan sphere/box/face/
  group/shadow, degenerat, uncovered, overlap) dan
  `describeCollisionElement` (face: vertex GTA, material/light
  byte, luas, panjang sisi, face group, degenerat; sphere: pusat/
  radius/diameter/surface; box: min/max/ukuran/diagonal/surface;
  face group: bounds + rentang face). Koordinat GTA Z-up apa
  adanya dari payload.
- `src/three/viewer.ts`: layer face-group (kotak oranye, cap
  helper sama 512) + toggle `faceGroups`, toggle `primitives`
  terpisah, klik viewport (bukan drag, ≤4px) raycast memilih
  face/sphere/box/face-group, highlight wireframe kuning,
  `selectCollision`/`pickCollision`, `collisionInfo()` kini
  membawa `measurement` + `selected`. Collision tetap layer
  terpisah dari visual mesh (renderOrder + root sendiri).
- `src/views/viewer.ts`: toggle "Primitif sphere/box" + "Face
  group", readout ukuran bbox/mesh/radius, baris diagnostic,
  panel elemen terpilih, hint klik; hook validasi
  `selectCollision`/`pickCollisionCenter`.

## Test

- Rust `npm run test:rust-linux`: **215 passed, 0 failed,
  26 ignored** (stub linking Linux — bukan bukti Windows/WebView2).
- JS `test:collision-inspect`: 13 passed, 0 failed.
- `tsc --noEmit`: bersih.
- Windows: `npm run validate:phase11-collision-glb` disiapkan
  (collision_payload sampel .col nyata, viewer toggle/measurement/
  select, screenshot; structural-only exit 0 terverifikasi).
  **Pending di Windows Bent.**

## Batas jujur

- COL4 tetap UNSUPPORTED — no verified sample.
- Warna per indeks material byte; nama material/surface belum
  diverifikasi.
- Helper primitif/face-group dibatasi 512 per jenis (truncation
  sphere/box tercatat di panel; face-group cap sama).
- Picking face memakai solid mesh; bila solid dimatikan, klik
  memilih primitif/face-group yang terlihat saja.
