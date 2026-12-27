// validate-pawn-compile gamemode — kode ekspor nyata dari debug hook exportPawn lewat CDP (scene uji: rz=-90 membuktikan normalisasi rotasi, objek skala 1.5, 1 objek tanpa Model ID dilewati, objek a bermaterial 4 slot tekstur/warna/alpha/teks P7-2/P7-3)
// Disusun mengikuti instruksi header ekspor: Bagian 1 include di atas,
// Bagian 2 panggilan di dalam OnGameModeInit.
#include <a_samp>
#include <streamer>

main() {}

public OnGameModeInit()
{
// GTA SA-MP Object Explorer — Mapping Studio
// Scene: Untitled Scene
// Target: CreateDynamicObject (streamer) (streamer)
// Objects: exported 2, skipped 1, warnings 4
// Material: slot tekstur+warna diekspor sebagai SetDynamicObjectMaterial, slot teks sebagai SetDynamicObjectMaterialText (objek bermaterial menangkap handle obj_<n>; modelId sumber 0 = alpha, -1 = warna saja, warna ARGB, 0 = warna lama; teks maks 2048, fontSize maks 255). Collision toggle belum didukung ekspor ini.
// Catatan streamer: world/interior/player/area/priority bersifat global untuk semua objek ekspor ini.
// --- Bagian 1: include — taruh di atas file gamemode, di luar fungsi apa pun ---
// --- Bagian 2: panggilan objek — tempel di dalam OnGameModeInit (atau callback init lain), JANGAN tempel #include di atas ke dalam fungsi ---

// Group: Group 1
// flowera — flowera
new obj_1 = CreateDynamicObject(325, 12.500, -34.250, 1.500, 0.000, 0.000, 270.000, -1, -1, -1, -1.000, 0.000);
SetDynamicObjectMaterial(obj_1, 0, 325, "validationtxd", "validationtexture", 0xFF112233);
SetDynamicObjectMaterial(obj_1, 1, -1, "", "", 0x80FF0000);
SetDynamicObjectMaterial(obj_1, 2, 0, "", "", 0);
SetDynamicObjectMaterialText(obj_1, 3, "Validasi \"teks\" 100% \\ baris\nkedua", 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 0); // OBJECT_MATERIAL_SIZE_256x128
// flowera 2 — flowera [scale preview-only]
CreateDynamicObject(325, -100.125, 200.500, 3.250, 344.500, 10.250, 270.000, -1, -1, -1, -1.000, 0.000);

// --- Catatan export (1 dilewati, 4 peringatan) ---
// SKIPPED [flowera 3] flowera.dff: Model ID tidak diketahui (tidak ada di IDE)
// WARNING streamDistance -1 negatif: objek menjadi static resmi streamer (cek jarak diabaikan, selalu visible) — diekspor apa adanya
// WARNING [flowera] rotasi dinormalisasi ke rentang 0-360 (rz -90 -> 270)
// WARNING [flowera 2] rotasi dinormalisasi ke rentang 0-360 (rx -15.5 -> 344.5)
// WARNING [flowera 2] skala (1.500, 1.000, 1.000) tidak didukung CreateDynamicObject (streamer) — diekspor tanpa skala

	return 1;
}
