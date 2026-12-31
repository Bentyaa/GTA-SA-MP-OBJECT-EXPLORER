# Phase 17 open.mp Compatibility
Status: BLOCKED (toolchain qawno/include/server open.mp tidak tersedia
di workspace; tidak diunduh otomatis).
Inspeksi sumber: output Pawn memakai CreateObject/CreateDynamicObject
(streamer)/CreatePlayerObject/SetObjectMaterial/SetDynamicObjectMaterial/
SetPlayerObjectMaterial/RemoveBuildingForPlayer/AddSimpleModel(newid
negatif, API 0.3.DL). AddSimpleModel adalah fitur 0.3.DL; padanan
open.mp (AddSimpleModel di omp) TIDAK terverifikasi compiler/runtime.
SA-MP 0.3.DL terverifikasi in-game (Phase 14/16) != open.mp verified.
Prasyarat: qawno + include open.mp + server omp untuk compile/runtime.
