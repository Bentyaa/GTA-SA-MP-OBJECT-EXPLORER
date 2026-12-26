// validate-pawn-compile fixture gamemode — kode ekspor nyata dari debug hook exportPawn lewat CDP
#include <a_samp>
#include <streamer>

main() {}

public OnGameModeInit()
{
// GTA SA-MP Object Explorer — Mapping Studio
// Scene: Phase5 Scale 2000 2026-12-26T06-56-11-041Z
// Target: CreateDynamicObject (streamer) (streamer)
// Objects: exported 2, skipped 1, scale warnings 1
// Paste these calls into OnGameModeInit (or another init callback).

// Group: Group 1
// flowera — flowera
CreateDynamicObject(325, 12.500000, -34.250000, 1.500000, 0.000000, 0.000000, 90.000000, -1, -1, -1, 300.000000, 0.000000);
// flowera 2 — flowera [scale preview-only]
CreateDynamicObject(325, -100.125000, 200.500000, 3.250000, -15.500000, 10.250000, 270.000000, -1, -1, -1, 300.000000, 0.000000);

// --- Catatan export (1 dilewati, 1 peringatan) ---
// SKIPPED [flowera 3] flowera.dff: Model ID tidak diketahui (tidak ada di IDE)
// WARNING [flowera 2] skala (1.500, 1.000, 1.000) tidak didukung CreateDynamicObject (streamer) — diekspor tanpa skala

	return 1;
}
