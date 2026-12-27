// validate-pawn-compile gamemode — kode ekspor nyata dari debug hook exportPawn lewat CDP (scene uji: rz=-90 membuktikan normalisasi rotasi, objek skala 1.5, 1 objek tanpa Model ID dilewati)
// Disusun mengikuti instruksi header ekspor: Bagian 1 include di atas,
// Bagian 2 panggilan di dalam OnGameModeInit.
#include <a_samp>

main() {}

public OnGameModeInit()
{
// GTA SA-MP Object Explorer — Mapping Studio
// Scene: Untitled Scene
// Target: CreateObject (SA-MP / open.mp) (samp)
// Objects: exported 2, skipped 1, warnings 4
// Material/collision: belum didukung ekspor ini — material, material-text, dan collision toggle tidak diekspor. Tambahkan SetObjectMaterial/SetDynamicObjectMaterial manual bila perlu, setelah menangkap return value panggilan di bawah sendiri.
// --- Bagian 1: include — taruh di atas file gamemode, di luar fungsi apa pun ---
// --- Bagian 2: panggilan objek — tempel di dalam OnGameModeInit (atau callback init lain), JANGAN tempel #include di atas ke dalam fungsi ---

// Group: Group 1
// flowera — flowera
CreateObject(325, 13, -34, 2, 0, 0, 270);
// flowera 2 — flowera [scale preview-only]
CreateObject(325, -100, 201, 3, 345, 10, 270);

// --- Catatan export (1 dilewati, 4 peringatan) ---
// SKIPPED [flowera 3] flowera.dff: Model ID tidak diketahui (tidak ada di IDE)
// WARNING presisi 0 membulatkan koordinat/rotasi ke bilangan bulat (geser sampai 0.5 unit)
// WARNING [flowera] rotasi dinormalisasi ke rentang 0-360 (rz -90 -> 270)
// WARNING [flowera 2] rotasi dinormalisasi ke rentang 0-360 (rx -15.5 -> 344.5)
// WARNING [flowera 2] skala (1.500, 1.000, 1.000) tidak didukung CreateObject (SA-MP / open.mp) — diekspor tanpa skala

	return 1;
}
