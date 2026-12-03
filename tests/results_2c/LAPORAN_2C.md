# Laporan Tahap 2C - prototipe arsip event (branch proto/payload-2c-archive, di atas fix 2A)

Masalah: seluruh registry event ada di satu kolom rr_settings.__eventRegistry; hampir tiap save membaca & menulis
penuh, dan tiap realtime refresh mengunduh baris penuh. Tumbuh ~23 KB per event.

Prototipe (saklar ARCHIVE_ENABLED=false secara default): event Round Mix SELESAI (kecuali yang terbaru & aktif)
disalin penuh ke tabel sm_event_archive, lalu di baris utama jadi stub (metadata + riwayat ringkas berisi hanya field
yang dibaca statistik karier). Dibuka penuh lagi lewat hydrateEvent (selectEvent/reopenEvent). Urutan aman: salin ke
arsip dulu, baru baris utama dikecilkan. Migrasi: migrations/002_event_archive.sql + 002_rollback.sql (BELUM diterapkan
di Supabase; hanya di DB uji lokal).

Uji unit (tests/archive_unit.js): statistik karier & statistik event IDENTIK penuh vs stub (termasuk id match
beririsan antar event); stub idempoten; hydrate->kompak ulang tanpa drift; keepHydrated. 8/8 lulus.
Uji rollback SQL: event kembali identik (urutan & isi), lalu tabel di-drop. Lulus.

Pengukuran (20 event lama x 15 match, mode normal, kode 2A-fix; arsip mati vs hidup):
| kondisi        | baris KB | unduh MB   | aksi median | pemeriksaan data |
| wifi 6 dev     | 520->169 | 50.9->13.3 | 3.3->2.5 s  | lulus/lulus |
| wifi 10 dev    | 597->232 | 103->30    | 4.3->3.0 s  | lulus/lulus |
| seluler 6 dev  | 519->168 | 111.8->23.1| 12.9->5.5 s | lulus/lulus |
Gabungan 2A+2C, 6 dev wifi, aksi paralel RAPID, arsip hidup: lulus, 0 member hilang.

BELUM TERUJI / RISIKO: alur UI (selectEvent/reopenEvent/hydrate, deleteEvent, arsip otomatis setelah selesai event)
tidak tercakup harness (UI di-stub) - wajib uji di browser; baris utama masih tumbuh linear (~40% dari ukuran semula per
event); event RR (bukan Round Mix) tidak diarsipkan; RLS 002 harus dicocokkan dengan RLS Production; seluler 10 device
dan jaringan lambat tidak diuji; fixture buatan, bukan data Production.
