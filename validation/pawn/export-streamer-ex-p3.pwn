// validate-pawn-compile fixture gamemode — kode ekspor nyata dari debug hook exportPawn lewat CDP
#include <a_samp>
#include <streamer>

main() {}

public OnGameModeInit()
{
// GTA SA-MP Object Explorer — Mapping Studio
// Scene: Phase5 Scale 2000 2026-12-26T06-56-11-041Z
// Target: CreateDynamicObjectEx (streamer) (streamer-ex)
// Objects: exported 2, skipped 1, scale warnings 1
// Paste these calls into OnGameModeInit (or another init callback).

// Group: Group 1
// flowera — flowera
CreateDynamicObjectEx(325, 12.500, -34.250, 1.500, 0.000, 0.000, 90.000, 300.000, 0.000, {-1}, {-1}, {-1}, {-1}, 0);
// flowera 2 — flowera [scale preview-only]
CreateDynamicObjectEx(325, -100.125, 200.500, 3.250, -15.500, 10.250, 270.000, 300.000, 0.000, {-1}, {-1}, {-1}, {-1}, 0);

// --- Catatan export (1 dilewati, 1 peringatan) ---
// SKIPPED [flowera 3] flowera.dff: Model ID tidak diketahui (tidak ada di IDE)
// WARNING [flowera 2] skala (1.500, 1.000, 1.000) tidak didukung CreateDynamicObjectEx (streamer) — diekspor tanpa skala

	return 1;
}
