# Phase 17 Production Safety
Guard SERVER_SAMP_CEF: commands.rs guard_export_dir_resolved (lexical
kedua separator + trailing dot/space + canonical ancestor, symlink/
junction), convert14 guard_dir (canonical), convert16 guard_folder,
scripts lib-guard.mjs (traversal/drive-relative/UNC) + test-guard.
Celah ditemukan & diperbaiki stage ini: convert16 guard_folder
membuat folder SEBELUM cek produksi — kini lexical+ancestor-canonical
dicek sebelum create_dir_all, regression test
production_folder_refused_before_creation (direct/nested/traversal,
folder produksi tidak tercipta). GLB cache convert.rs menulis ke
folder cache aplikasi, bukan path user. Uji hanya sandbox temp;
direktori produksi tidak disentuh.
