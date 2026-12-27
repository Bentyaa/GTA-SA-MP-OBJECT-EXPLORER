// validate-material compile gamemode — ekspor nyata debug hook exportPawn lewat CDP (scene Studio dibersihkan script)
#include <a_samp>
#include <streamer>

main() {}

public OnGameModeInit()
{
// GTA SA-MP Object Explorer — Mapping Studio
// Scene: Untitled Scene
// Target: CreateDynamicObjectEx (streamer) (streamer-ex)
// Objects: exported 6, skipped 0, warnings 0
// Material: slot tekstur+warna diekspor sebagai SetDynamicObjectMaterial, slot teks sebagai SetDynamicObjectMaterialText (objek bermaterial menangkap handle obj_<n>; modelId sumber 0 = alpha, -1 = warna saja, warna ARGB, 0 = warna lama; teks maks 2048, fontSize maks 255). Collision toggle belum didukung ekspor ini.
// Catatan streamer: world/interior/player/area/priority bersifat global untuk semua objek ekspor ini; array Ex selalu satu elemen (multi-world/interior/player/area belum diekspresikan).
// --- Bagian 1: include — taruh di atas file gamemode, di luar fungsi apa pun ---
// --- Bagian 2: panggilan objek — tempel di dalam OnGameModeInit (atau callback init lain), JANGAN tempel #include di atas ke dalam fungsi ---

// Group: (tanpa grup)
// bar_gatebar01 — bar_gatebar01
CreateDynamicObjectEx(966, 1500.000, -2573.000, 14.000, 0.000, 0.000, 0.000, 300.000, 0.000, {-1}, {-1}, {-1}, {-1}, 0);
// bar_gatebar01 2 — bar_gatebar01
new obj_1 = CreateDynamicObjectEx(966, 1510.000, -2573.000, 14.000, 0.000, 0.000, 0.000, 300.000, 0.000, {-1}, {-1}, {-1}, {-1}, 0);
SetDynamicObjectMaterial(obj_1, 0, 966, "cj_barr_set_1", "redband_64Ha", 0);
// bar_gatebar01 3 — bar_gatebar01
new obj_2 = CreateDynamicObjectEx(966, 1520.000, -2573.000, 14.000, 0.000, 0.000, 0.000, 300.000, 0.000, {-1}, {-1}, {-1}, {-1}, 0);
SetDynamicObjectMaterial(obj_2, 0, -1, "", "", 0xFFFF0000);
// bar_gatebar01 4 — bar_gatebar01
new obj_3 = CreateDynamicObjectEx(966, 1530.000, -2573.000, 14.000, 0.000, 0.000, 0.000, 300.000, 0.000, {-1}, {-1}, {-1}, {-1}, 0);
SetDynamicObjectMaterial(obj_3, 0, 0, "", "", 0);
// bar_gatebar01 5 — bar_gatebar01
new obj_4 = CreateDynamicObjectEx(966, 1540.000, -2573.000, 14.000, 0.000, 0.000, 0.000, 300.000, 0.000, {-1}, {-1}, {-1}, {-1}, 0);
SetDynamicObjectMaterialText(obj_4, 0, "EVOSTATE P7-4", 90, "Arial", 48, 1, 0xFFFFFFFF, 0xFF000000, 1); // OBJECT_MATERIAL_SIZE_256x128
// bar_gatebar01 6 — bar_gatebar01
new obj_5 = CreateDynamicObjectEx(966, 1550.000, -2573.000, 14.000, 0.000, 0.000, 0.000, 300.000, 0.000, {-1}, {-1}, {-1}, {-1}, 0);
SetDynamicObjectMaterial(obj_5, 0, 966, "cj_barr_set_1", "redband_64Ha", 0xFF112233);
SetDynamicObjectMaterial(obj_5, 1, -1, "", "", 0x80FF0000);
SetDynamicObjectMaterial(obj_5, 2, 0, "", "", 0);
SetDynamicObjectMaterialText(obj_5, 3, "Validasi \"teks\" 100% \\ baris\nkedua", 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 0); // OBJECT_MATERIAL_SIZE_256x128

	return 1;
}
