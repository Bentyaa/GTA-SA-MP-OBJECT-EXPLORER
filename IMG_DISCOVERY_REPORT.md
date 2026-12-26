# IMG_DISCOVERY_REPORT.md — Discovery & scan arsip IMG (Phase 6)

> Status: **dijalankan** 2026-12-26T20:24:50.413Z terhadap `D:\GTA\GTA SAMP ORI\data\gta.dat` lewat CDP (aplikasi Tauri di Windows). Aset GTA hanya dibaca dan tidak diubah; database aplikasi berubah karena scan arsip dan re-impor IDE pada run ini. Scene tidak disentuh.

## Provenance

- Waktu run (UTC): 2026-12-26T20:24:50.413Z
- gta.dat: `D:\GTA\GTA SAMP ORI\data\gta.dat`
- Install root (discovery): `D:\GTA\GTA SAMP ORI`
- Flag: include-samp=false, include-unreferenced=false, discover-only=false, scan-all=false, rescan-all=false
- Kategori IDE yang diikutkan (opt-in eksplisit): map, core, gameplay; menurut laporan backend: map, core, gameplay
- Coverage basi (stale): discovery=false; laporan=false

## Arsip IMG terdeteksi (discovery, sebelum scan run ini)

| Arsip | Declared by | Ada | Ukuran | Sudah di-scan | Status scan terakhir | Scan terakhir | Entry |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DATA\PATHS\CARREC.IMG | gta.dat | ya | 2.2 MB | belum | - | - | - |
| DATA\SCRIPT\SCRIPT.IMG | gta.dat | ya | 568.0 KB | belum | - | - | - |
| MODELS\CUTSCENE.IMG | gta.dat+models-scan | ya | 25.7 MB | belum | - | - | - |
| models\gta3.img | models-scan | ya | 896.5 MB | ya | completed | 2026-12-25 12:54:55 | 16316 |
| models\gta_int.img | models-scan | ya | 143.1 MB | belum | - | - | - |
| models\player.img | models-scan | ya | 63.6 MB | belum | - | - | - |

## Scan + re-impor IDE

- Arsip dipilih untuk scan: 5
- File IDE dipilih untuk re-impor: 57
- Berhenti sebelum re-impor IDE: false
- Coverage basi setelah batch: false

| Jenis | Path | Hasil | Ringkasan | Error |
| --- | --- | --- | --- | --- |
| IMG | D:\GTA\GTA SAMP ORI\DATA/PATHS/CARREC.IMG | ok | 426 entry, 0 duplikat, 0 out-of-bounds, 7 ms | - |
| IMG | D:\GTA\GTA SAMP ORI\DATA/SCRIPT/SCRIPT.IMG | ok | 79 entry, 0 duplikat, 0 out-of-bounds, 4 ms | - |
| IMG | D:\GTA\GTA SAMP ORI\MODELS/CUTSCENE.IMG | ok | 634 entry, 0 duplikat, 0 out-of-bounds, 8 ms | - |
| IMG | D:\GTA\GTA SAMP ORI\models\gta_int.img | ok | 2484 entry, 0 duplikat, 0 out-of-bounds, 28 ms | - |
| IMG | D:\GTA\GTA SAMP ORI\models\player.img | ok | 542 entry, 0 duplikat, 0 out-of-bounds, 9 ms | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/generic/vegepart.IDE | ok | 171 model, link DFF/TXD/COL 171/171/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/generic/barriers.IDE | ok | 33 model, link DFF/TXD/COL 33/33/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/generic/dynamic.IDE | ok | 119 model, link DFF/TXD/COL 119/119/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/generic/dynamic2.IDE | ok | 246 model, link DFF/TXD/COL 246/246/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/generic/multiobj.IDE | ok | 125 model, link DFF/TXD/COL 125/125/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/generic/procobj.IDE | ok | 107 model, link DFF/TXD/COL 107/107/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/LA/LAn.IDE | ok | 265 model, link DFF/TXD/COL 265/265/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/LA/LAn2.IDE | ok | 213 model, link DFF/TXD/COL 213/213/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/LA/LAs.IDE | ok | 283 model, link DFF/TXD/COL 283/283/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/LA/LAs2.IDE | ok | 271 model, link DFF/TXD/COL 271/271/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/LA/LAe.IDE | ok | 293 model, link DFF/TXD/COL 293/293/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/LA/LAe2.IDE | ok | 477 model, link DFF/TXD/COL 477/477/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/LA/LAw2.IDE | ok | 245 model, link DFF/TXD/COL 245/245/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/LA/LAw.IDE | ok | 222 model, link DFF/TXD/COL 222/222/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/LA/LAwn.IDE | ok | 308 model, link DFF/TXD/COL 308/308/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/LA/LAhills.IDE | ok | 219 model, link DFF/TXD/COL 219/219/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/LA/LAxref.IDE | ok | 227 model, link DFF/TXD/COL 227/227/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/SF/SFn.IDE | ok | 273 model, link DFF/TXD/COL 273/273/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/SF/SFs.IDE | ok | 430 model, link DFF/TXD/COL 430/430/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/SF/SFse.IDE | ok | 668 model, link DFF/TXD/COL 668/668/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/SF/SFe.IDE | ok | 411 model, link DFF/TXD/COL 411/411/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/SF/SFw.IDE | ok | 418 model, link DFF/TXD/COL 418/418/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/SF/SFxref.IDE | ok | 101 model, link DFF/TXD/COL 101/101/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/vegas/vegasN.IDE | ok | 530 model, link DFF/TXD/COL 530/530/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/vegas/vegasS.IDE | ok | 412 model, link DFF/TXD/COL 412/412/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/vegas/vegasE.IDE | ok | 804 model, link DFF/TXD/COL 804/804/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/vegas/vegasW.IDE | ok | 559 model, link DFF/TXD/COL 559/559/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/vegas/vegaxref.IDE | ok | 125 model, link DFF/TXD/COL 125/125/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/country/countryN.IDE | ok | 262 model, link DFF/TXD/COL 262/262/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/country/countN2.IDE | ok | 791 model, link DFF/TXD/COL 791/791/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/country/countryS.IDE | ok | 431 model, link DFF/TXD/COL 431/431/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/country/countryE.IDE | ok | 764 model, link DFF/TXD/COL 764/764/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/country/countryW.IDE | ok | 475 model, link DFF/TXD/COL 475/475/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/country/counxref.IDE | ok | 193 model, link DFF/TXD/COL 193/193/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/int_LA.IDE | ok | 146 model, link DFF/TXD/COL 146/146/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/int_SF.IDE | ok | 28 model, link DFF/TXD/COL 28/28/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/int_veg.IDE | ok | 84 model, link DFF/TXD/COL 84/84/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/int_cont.IDE | ok | 8 model, link DFF/TXD/COL 8/8/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/leveldes/levelmap.IDE | ok | 84 model, link DFF/TXD/COL 84/84/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/leveldes/levelxre.IDE | ok | 251 model, link DFF/TXD/COL 251/251/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/gen_int1.IDE | ok | 37 model, link DFF/TXD/COL 37/37/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/gen_int2.IDE | ok | 29 model, link DFF/TXD/COL 29/29/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/gen_intb.IDE | ok | 31 model, link DFF/TXD/COL 31/31/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/gen_int3.IDE | ok | 72 model, link DFF/TXD/COL 72/72/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/gen_int4.IDE | ok | 59 model, link DFF/TXD/COL 59/59/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/gen_int5.IDE | ok | 106 model, link DFF/TXD/COL 106/106/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/savehous.IDE | ok | 40 model, link DFF/TXD/COL 40/40/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/stadint.IDE | ok | 78 model, link DFF/TXD/COL 78/78/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/leveldes/seabed.IDE | ok | 302 model, link DFF/TXD/COL 302/302/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/props.IDE | ok | 660 model, link DFF/TXD/COL 660/660/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/props2.IDE | ok | 523 model, link DFF/TXD/COL 523/523/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/interior/propext.IDE | ok | 55 model, link DFF/TXD/COL 55/55/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/MAPS/veh_mods/veh_mods.IDE | ok | 194 model, link DFF/TXD/COL 194/146/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\DATA/TXDCUT.IDE | ok | 0 model, link DFF/TXD/COL 0/0/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\data/default.ide | ok | 86 model, link DFF/TXD/COL 55/51/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\data/vehicles.ide | ok | 0 model, link DFF/TXD/COL 0/0/0 | - |
| IDE | D:\GTA\GTA SAMP ORI\data/peds.ide | ok | 276 model, link DFF/TXD/COL 265/265/0 | - |

## Laporan discovery (setelah run ini)

### Resolved/missing sebelum → sesudah

|  | DFF resolved | DFF missing | TXD resolved | TXD missing |
| --- | --- | --- | --- | --- |
| Sebelum batch | 12732 | 1974 | 12681 | 2025 |
| Sesudah batch | 14633 | 73 | 14577 | 129 |

### Arsip terpindai per ekstensi

| Arsip | Entry | Per ekstensi |
| --- | --- | --- |
| gta3.img | 16316 | dff 12964, txd 2759, col 216, ipl 164, ifp 149, dat 64 |
| CARREC.IMG | 426 | rrr 426 |
| SCRIPT.IMG | 79 | scm 79 |
| CUTSCENE.IMG | 634 | dff 317, txd 317 |
| gta_int.img | 2484 | dff 1901, txd 517, col 35, ipl 26, ifp 5 |
| player.img | 542 | txd 390, dff 152 |

### Baru ter-resolve (500)

| Jenis | Nama | File IDE |
| --- | --- | --- |
| dff | 2labigone_bits.dff | gen_int2.IDE |
| dff | 711_c.dff | gen_int1.IDE |
| dff | 711_d.dff | gen_int1.IDE |
| dff | 8bar5.dff | stadint.IDE |
| dff | 8road2.dff | stadint.IDE |
| dff | 8screen.dff | stadint.IDE |
| dff | 8screen01.dff | stadint.IDE |
| dff | 8stad.dff | stadint.IDE |
| dff | 8track1.dff | stadint.IDE |
| dff | a_vgsgymboxa.dff | gen_int3.IDE |
| dff | ab_abattoir_box1.dff | int_veg.IDE |
| dff | ab_abattoir_box2.dff | int_veg.IDE |
| dff | ab_abbatoir01.dff | int_veg.IDE |
| dff | ab_abbatoir02.dff | int_veg.IDE |
| dff | ab_abbatoir03.dff | int_veg.IDE |
| dff | ab_abbatoir04.dff | int_veg.IDE |
| dff | ab_abbatoir05.dff | int_veg.IDE |
| dff | ab_abbatoir06.dff | int_veg.IDE |
| dff | ab_caligulasfront.dff | int_veg.IDE |
| dff | ab_carcass.dff | props2.IDE |
| dff | ab_hook.dff | props2.IDE |
| dff | ab_mafcaslaund.dff | int_veg.IDE |
| dff | ab_mafiasuite01zzz.dff | int_veg.IDE |
| dff | ab_mafsuitedoor.dff | int_veg.IDE |
| dff | ab_partition1.dff | props2.IDE |
| dff | ab_pillartemp1.dff | int_veg.IDE |
| dff | ab_pillartemp2.dff | int_veg.IDE |
| dff | ab_pillartemp3.dff | int_veg.IDE |
| dff | ab_pillartemp4.dff | int_veg.IDE |
| dff | ab_sfammuitems01.dff | gen_int5.IDE |
| dff | ab_sfammuitems02.dff | gen_int5.IDE |
| dff | ab_sfammumain.dff | gen_int5.IDE |
| dff | ab_sfammuunits.dff | gen_int5.IDE |
| dff | ab_sfgymbeams1.dff | gen_int3.IDE |
| dff | ab_sfgymbits01a.dff | gen_int3.IDE |
| dff | ab_sfgymbits01a2.dff | gen_int3.IDE |
| dff | ab_sfgymbits02a.dff | gen_int3.IDE |
| dff | ab_sfgymbits03a.dff | gen_int3.IDE |
| dff | ab_sfgymmain1.dff | gen_int3.IDE |
| dff | ab_slottable.dff | props2.IDE |
| dff | ab_slottable6.dff | props2.IDE |
| dff | ab_vaultdoor.dff | props2.IDE |
| dff | ab_vegasgymlitesa.dff | gen_int3.IDE |
| dff | ab_vegasgymmain2.dff | gen_int3.IDE |
| dff | ab_vgsgymbits01a.dff | gen_int3.IDE |
| dff | ab_warehouseshelf.dff | props2.IDE |
| dff | ab_woozies01.dff | int_SF.IDE |
| dff | ab_woozies02.dff | int_SF.IDE |
| dff | ab_woozies03.dff | int_SF.IDE |
| dff | ab_woozies04.dff | int_SF.IDE |
| dff | ab_wooziesglass.dff | int_SF.IDE |
| dff | ab_wooziesshad.dff | int_SF.IDE |
| dff | abatoir_daylite.dff | int_veg.IDE |
| dff | ah_chiller2.dff | gen_intb.IDE |
| dff | ammo_box_c2.dff | props.IDE |
| dff | ammo_box_c5.dff | props.IDE |
| dff | ammo_box_m1.dff | props.IDE |
| dff | ammo_box_m2.dff | props.IDE |
| dff | ammo_box_m3.dff | props.IDE |
| dff | ammo_box_m4.dff | props.IDE |
| dff | ammo_box_s1.dff | props.IDE |
| dff | ammo_box_s2.dff | props.IDE |
| dff | ammu_twofloor.dff | gen_int5.IDE |
| dff | ammun3_counter.dff | gen_int5.IDE |
| dff | ammunationwwws01.dff | gen_int5.IDE |
| dff | androm_des_obj.dff | int_SF.IDE |
| dff | arse.dff | stadint.IDE |
| dff | arsehole.dff | int_LA.IDE |
| dff | arsewinows.dff | gen_intb.IDE |
| dff | b_lights.dff | gen_int5.IDE |
| dff | ballustrades.dff | gen_intb.IDE |
| dff | bar2.dff | int_LA.IDE |
| dff | bar_bar1.dff | gen_int5.IDE |
| dff | barb-pipes.dff | gen_int4.IDE |
| dff | barb_curtain.dff | gen_int5.IDE |
| dff | barbara-cop.dff | gen_int4.IDE |
| dff | barber_blinds.dff | gen_int5.IDE |
| dff | barber_blinds02.dff | gen_int5.IDE |
| dff | barber_blinds03.dff | gen_int5.IDE |
| dff | barrier_4andy.dff | props.IDE |
| dff | basketball.dff | props.IDE |
| dff | baskgamenet.dff | props.IDE |
| dff | baskt_ball_hi.dff | props.IDE |
| dff | bath_high.dff | props.IDE |
| dff | bdups_graf.dff | gen_int3.IDE |
| dff | bdups_interior.dff | gen_int3.IDE |
| dff | bdups_main.dff | gen_int3.IDE |
| dff | bdups_plant.dff | gen_int3.IDE |
| dff | bdupshifi.dff | gen_int3.IDE |
| dff | bdupslight01.dff | gen_int3.IDE |
| dff | bdupsnew.dff | gen_int3.IDE |
| dff | bdupsnew_int.dff | gen_int3.IDE |
| dff | bench1.dff | int_LA.IDE |
| dff | big_seats.dff | gen_int5.IDE |
| dff | biglashadow.dff | savehous.IDE |
| dff | bigniceveghotel.dff | savehous.IDE |
| dff | bigsanfranhoose.dff | gen_intb.IDE |
| dff | bihotelshad.dff | savehous.IDE |
| dff | bikeschl_daylite.dff | int_veg.IDE |
| dff | bikeschl_main.dff | int_veg.IDE |

_(menampilkan 100 dari 500; lengkap di JSON)_

### Missing (menampilkan 202 dari total 202)

Per file IDE (dari sample yang dikembalikan backend; total sebenarnya di atas):

| File IDE | Missing pada sample |
| --- | --- |
| default.ide | 132 |
| veh_mods.IDE | 48 |
| peds.ide | 22 |

| Jenis | Nama | Model ID | Model | File IDE | Klasifikasi |
| --- | --- | --- | --- | --- | --- |
| dff | airtrain_vlo.dff | 320 | airtrain_vlo | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | airtrain_vlo.dff | 320 | airtrain_vlo | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 384 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 385 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 386 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 387 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 388 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 389 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 390 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 391 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 392 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 393 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 384 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 385 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 386 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 387 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 388 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 389 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 390 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 391 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 392 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | clothes01.dff | 393 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj01.dff | 300 | cutobj01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj01.dff | 300 | cutobj01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj02.dff | 301 | cutobj02 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj02.dff | 301 | cutobj02 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj03.dff | 302 | cutobj03 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj03.dff | 302 | cutobj03 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj04.dff | 303 | cutobj04 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj04.dff | 303 | cutobj04 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj05.dff | 304 | cutobj05 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj05.dff | 304 | cutobj05 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj06.dff | 305 | cutobj06 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj06.dff | 305 | cutobj06 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj07.dff | 306 | cutobj07 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj07.dff | 306 | cutobj07 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj08.dff | 307 | cutobj08 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj08.dff | 307 | cutobj08 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj09.dff | 308 | cutobj09 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj09.dff | 308 | cutobj09 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj10.dff | 309 | cutobj10 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj10.dff | 309 | cutobj10 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj11.dff | 310 | cutobj11 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj11.dff | 310 | cutobj11 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj12.dff | 311 | cutobj12 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj12.dff | 311 | cutobj12 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj13.dff | 312 | cutobj13 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj13.dff | 312 | cutobj13 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj14.dff | 313 | cutobj14 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj14.dff | 313 | cutobj14 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj15.dff | 314 | cutobj15 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj15.dff | 314 | cutobj15 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj16.dff | 315 | cutobj16 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj16.dff | 315 | cutobj16 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj17.dff | 316 | cutobj17 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj17.dff | 316 | cutobj17 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj18.dff | 317 | cutobj18 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj18.dff | 317 | cutobj18 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj19.dff | 318 | cutobj19 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj19.dff | 318 | cutobj19 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj20.dff | 319 | cutobj20 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| dff | cutobj20.dff | 319 | cutobj20 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 320 | airtrain_vlo | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 384 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 385 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 386 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 387 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 388 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 389 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 390 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 391 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 392 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 393 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 394 | SHANDL | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 395 | SHANDR | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 396 | FHANDL | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 397 | FHANDR | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 300 | cutobj01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 301 | cutobj02 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 302 | cutobj03 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 303 | cutobj04 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 304 | cutobj05 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 305 | cutobj06 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 306 | cutobj07 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 307 | cutobj08 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 308 | cutobj09 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 309 | cutobj10 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 310 | cutobj11 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 311 | cutobj12 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 312 | cutobj13 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 313 | cutobj14 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 314 | cutobj15 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 315 | cutobj16 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 316 | cutobj17 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 317 | cutobj18 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 318 | cutobj19 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 319 | cutobj20 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 320 | airtrain_vlo | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 384 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |
| txd | generic.txd | 385 | clothes01 | default.ide | tidak ada di arsip ter-scan maupun file lepas yang diperiksa |

### Bentrok nama antar-arsip (menampilkan 6 dari total 6)

| Nama | Arsip |
| --- | --- |
| barrier.txd | D:\GTA\GTA SAMP ORI\models\gta_int.img, D:\\GTA\\GTA SAMP ORI\\models\\gta3.img |
| changeme.txd | D:\GTA\GTA SAMP ORI\models\gta_int.img, D:\\GTA\\GTA SAMP ORI\\models\\gta3.img |
| coach.dff | D:\GTA\GTA SAMP ORI\models\player.img, D:\\GTA\\GTA SAMP ORI\\models\\gta3.img |
| coach.txd | D:\GTA\GTA SAMP ORI\models\player.img, D:\\GTA\\GTA SAMP ORI\\models\\gta3.img |
| kbmiscfrn1.txd | D:\GTA\GTA SAMP ORI\models\gta_int.img, D:\\GTA\\GTA SAMP ORI\\models\\gta3.img |
| lawest1.txd | D:\GTA\GTA SAMP ORI\models\gta_int.img, D:\\GTA\\GTA SAMP ORI\\models\\gta3.img |

## Cara menjalankan ulang

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
# jalankan aplikasi Tauri, lalu:
node scripts/img-discovery-report.mjs
# opsional: --discover-only, --include-samp, --include-unreferenced, --rescan-all
```

Hasil mentah: `validation/img-discovery.json`.
