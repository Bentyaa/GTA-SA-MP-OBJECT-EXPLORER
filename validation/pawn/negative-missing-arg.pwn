#include <a_samp>

main() {}

public OnGameModeInit()
{
	CreateObject(325, 0.0, 0.0, 1.0, 0.0, 0.0, undefined_symbol_xyz); // simbol tak dikenal — harus gagal
	return 1;
}
