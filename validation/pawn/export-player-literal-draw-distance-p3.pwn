// validate-pawn-compile gamemode — kode ekspor nyata dari debug hook exportPawn lewat CDP (scene uji: rz=-90 membuktikan normalisasi rotasi, objek skala 1.5, 1 objek tanpa Model ID dilewati, objek a bermaterial 4 slot tekstur/warna/alpha/teks P7-2/P7-3)
// Disusun mengikuti instruksi header ekspor: Bagian 1 include di atas,
// Bagian 2 panggilan di dalam OnGameModeInit.
#include <a_samp>

main() {}

public OnGameModeInit()
{
// GTA SA-MP Object Explorer — Mapping Studio
// Scene: Untitled Scene
// Target: CreatePlayerObject (player)
// Objects: exported 2, skipped 1, warnings 3
// Material: slot tekstur+warna diekspor sebagai SetPlayerObjectMaterial, slot teks sebagai SetPlayerObjectMaterialText (objek bermaterial menangkap handle obj_<n>; modelId sumber 0 = alpha, -1 = warna saja, warna ARGB, 0 = warna lama; teks maks 2048, fontSize maks 255). Collision toggle belum didukung ekspor ini.
// Catatan target player: playerid ditulis sebagai literal 4 (perilaku Studio dipertahankan); objek hanya tampil untuk player itu, jadi pastikan player tersebut terhubung saat panggilan dijalankan — menempel di OnGameModeInit menargetkan player 4.
// Catatan include: <a_samp> adalah include SA-MP; untuk open.mp ganti baris include di bawah dengan include open.mp proyekmu (signatur panggilan sama menurut docs open.mp, tetapi kompilasi open.mp hasil ekspor ini belum terverifikasi).
// --- Bagian 1: include — taruh di atas file gamemode, di luar fungsi apa pun ---
// --- Bagian 2: panggilan objek — tempel di kode yang berjalan setelah player 4 terhubung (mis. OnPlayerConnect untuk player itu); OnGameModeInit hanya benar bila player tersebut sudah terhubung saat itu, JANGAN tempel #include di atas ke dalam fungsi ---

// Group: Group 1
// flowera — flowera
new obj_1 = CreatePlayerObject(4, 325, 12.500, -34.250, 1.500, 0.000, 0.000, 270.000, 500.000);
SetPlayerObjectMaterial(4, obj_1, 0, 325, "validationtxd", "validationtexture", 0xFF112233);
SetPlayerObjectMaterial(4, obj_1, 1, -1, "", "", 0x80FF0000);
SetPlayerObjectMaterial(4, obj_1, 2, 0, "", "", 0);
SetPlayerObjectMaterialText(4, obj_1, "Validasi \"teks\" 100% \\ baris\nkedua", 3, 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 0); // OBJECT_MATERIAL_SIZE_256x128
// flowera 2 — flowera [scale preview-only]
CreatePlayerObject(4, 325, -100.125, 200.500, 3.250, 344.500, 10.250, 270.000, 500.000);

// --- Catatan export (1 dilewati, 3 peringatan) ---
// SKIPPED [flowera 3] flowera.dff: Model ID tidak diketahui (tidak ada di IDE)
// WARNING [flowera] rotasi dinormalisasi ke rentang 0-360 (rz -90 -> 270)
// WARNING [flowera 2] rotasi dinormalisasi ke rentang 0-360 (rx -15.5 -> 344.5)
// WARNING [flowera 2] skala (1.500, 1.000, 1.000) tidak didukung CreatePlayerObject — diekspor tanpa skala

	return 1;
}
