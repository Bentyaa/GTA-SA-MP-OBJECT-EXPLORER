// validate-pawn-compile fixture gamemode — kode ekspor nyata dari debug hook exportPawn lewat CDP
#include <a_samp>

main() {}

public OnGameModeInit()
{
// GTA SA-MP Object Explorer — Mapping Studio
// Scene: Phase5 Scale 2000 2026-12-26T06-56-11-041Z
// Target: CreateObject (SA-MP / open.mp) (samp)
// Objects: exported 2, skipped 1, scale warnings 1
// Paste these calls into OnGameModeInit (or another init callback).

// Group: Group 1
// flowera — flowera
CreateObject(325, 13, -34, 2, 0, 0, 90);
// flowera 2 — flowera [scale preview-only]
CreateObject(325, -100, 201, 3, -15, 10, 270);

// --- Catatan export (1 dilewati, 1 peringatan) ---
// SKIPPED [flowera 3] flowera.dff: Model ID tidak diketahui (tidak ada di IDE)
// WARNING [flowera 2] skala (1.500, 1.000, 1.000) tidak didukung CreateObject (SA-MP / open.mp) — diekspor tanpa skala

	return 1;
}
