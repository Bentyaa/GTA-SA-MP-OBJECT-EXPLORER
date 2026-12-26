// validate-pawn-compile gamemode — kode ekspor nyata dari debug hook exportPawn lewat CDP (scene uji: rz=-90 membuktikan normalisasi rotasi, objek skala 1.5, 1 objek tanpa Model ID dilewati)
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
// Material/collision: belum didukung ekspor ini — material, material-text, dan collision toggle tidak diekspor. Tambahkan SetObjectMaterial/SetDynamicObjectMaterial manual bila perlu, setelah menangkap return value panggilan di bawah sendiri.
// Catatan streamer: world/interior/player/area/priority bersifat global untuk semua objek ekspor ini.
// --- Bagian 1: include — taruh di atas file gamemode, di luar fungsi apa pun ---
// --- Bagian 2: panggilan objek — tempel di dalam OnGameModeInit (atau callback init lain), JANGAN tempel #include di atas ke dalam fungsi ---

// Group: Group 1
// flowera — flowera
CreateDynamicObject(325, 12.500, -34.250, 1.500, 0.000, 0.000, 270.000, -1, -1, -1, -1.000, 0.000);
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
