# LAPORAN 2C v2 — Arsip event / optimasi payload (branch `proto/payload-2c-archive-v2`, di atas `fix/parallel-actions-2a-v2`)

Status: **untuk review final. Tidak di-merge, tidak di-deploy. Migration 002 TIDAK diterapkan ke mana pun selain DB uji lokal. Supabase Production tidak diubah** (hanya query katalog read-only untuk mencocokkan RLS). `sm_write_lock` dan TTL 8 detik tidak diubah. Fitur dimatikan secara default (`ARCHIVE_ENABLED = false`).

## 1. Ringkasan permintaan → hasil

| Permintaan | Hasil |
|---|---|
| Urutan `deleteEvent` | Diperbaiki: simpan state utama → baca ulang & verifikasi event sudah hilang → **baru** hapus arsip. Gagal simpan/verifikasi → arsip dipertahankan. Teruji di browser asli (§3). |
| Rollback 002 periksa seluruh arsip sebelum `DROP TABLE` | Diperbaiki: satu transaksi atomik; bila ada stub tanpa arsip / arsip lebih sedikit, rollback **berhenti dan tabel tidak dihapus**. 17/17 uji. |
| `updated_at` di rollback | Direview: baris di-lock (`FOR UPDATE`), `updated_at` dinaikkan pasti (tidak mundur), sehingga save bersamaan yang memakai CAS ditolak lalu di-merge, bukan tertimpa. Teruji (save bersamaan tidak tertimpa; save lama ditolak CAS). |
| RLS & privilege cocok dengan Production | Katalog Production dibaca read-only: RLS aktif (tidak forced), policy `TO authenticated` dengan `email = aurasportsclub@aura-manager.app`, privilege default anon/authenticated/service_role. Migration 002 memakai pola yang sama (satu policy FOR ALL), arsip **tidak** masuk publication Realtime. 14/14 uji paritas di DB uji. (Opsional `revoke … from anon` tersedia, dikomentari — perlu keputusan Anda.) |
| Alur browser asli | Chromium + `index.html` sungguhan + Postgres nyata: **50/50 lulus** (§3). |
| Koneksi terputus saat hydrate / upsert arsip / persist state | Diuji request-hilang dan respons-hilang; semua aman (§3). |
| Pengujian gabungan 2A+2C | 6 dan 10 device; wifi/seluler/lambat (§4). |

## 2. Bug nyata yang ditemukan oleh pengujian baru (semuanya diperbaiki + diberi uji)

1. **Pengarsipan tidak pernah berlaku.** `archiveFinishedEvents` menandai `archived` pada objek event yang sudah diganti oleh merge/save berikutnya, jadi baris utama tetap penuh dan arsip jadi yatim. Sekarang event HIDUP dicari berdasarkan id dan baru ditandai bila isinya masih persis sama dengan yang diarsipkan (dicoba ulang sampai 3 putaran).
2. **Event terhapus bisa "hidup lagi" (berlaku juga untuk kode Production).** Perbandingan state (`_m3eq`, `columnsEqual`) peka urutan key, padahal `jsonb` Postgres mengembalikan key dalam urutan lain. Baseline ≠ server sehingga merge menganggap server "mengubah" event dan mempertahankannya. Perbandingan sekarang tidak peduli urutan key (`canonJSON`). **Catatan:** perubahan ini ada di branch 2C tetapi bersifat umum; layak dipertimbangkan terpisah untuk Production.
3. **Event yang sedang dibuka bisa menjadi stub di layar pada jaringan lambat.** `hydrateEvent` memasang hasil unduhan ke objek lama; bila refresh dari device lain mengganti seluruh `eventRegistry` selama unduhan, layar menampilkan stub. Ditemukan pada uji gabungan seluler 10 device (115 kali stub saat dibuka). Sekarang hasil dipasang ke event hidup berdasarkan id. Ada uji regresi (`d6`): **gagal di kode lama, lulus di kode baru**.
4. **Pengarsipan bertumpuk** (mungkin di jaringan lambat) bisa menyimpan salinan dengan flag `archived` nyasar. Sekarang satu pengarsipan per device pada satu waktu, tidak upsert ulang event yang sudah diarsipkan, dan flag dibuang dari salinan. Isi tidak pernah hilang.

## 3. Alur browser asli (`tests/browser/flow.js`, hasil `tests/results_2c_v2/browser_flow.txt`)

Dibandingkan dengan **kode yang sama dengan arsip mati** (tampilan layar + statistik karier + kartu daftar):
- Event selesai → 4 event lama otomatis jadi stub; baris utama 103 KB → 23 KB; semua salinan arsip terkonfirmasi **sebelum** baris utama dikecilkan; isi arsip identik 100% dengan event asli.
- Pilih event terarsip (hydrate): tampilan identik dengan aslinya; **tidak menjadi stub** setelah save berikutnya; di server tetap stub + arsip utuh.
- Buka kembali (reopen): kembali penuh di baris utama, data identik.
- Hapus event: urutan terbukti dari log operasi (UPDATE state → SELECT verifikasi → DELETE arsip); hilang dari baris utama dan arsip; statistik karier identik dengan kode asli.
- Refresh halaman dan device lain: kartu event & statistik karier identik; device B tetap menampilkan event terbuka PENUH walau device A menyimpan; perubahan A sampai ke B.
- Koneksi terputus (request-hilang & respons-hilang): hydrate (pesan ke user, event tidak rusak, server tak berubah, retry berhasil); upsert arsip (tidak ada stub tanpa arsip, retry idempoten tanpa duplikat); persist state setelah arsip (baris utama tetap penuh, refresh aman, pulih lalu menjadi stub, data identik); hapus saat persist gagal / verifikasi gagal (**arsip dipertahankan**, event masih bisa dibuka).
- Tanpa error JavaScript tak terduga.

Uji lain: `archive_unit.js` 8/8, `rollback_002.js` 17/17, `rls_archive.js` 14/14.

## 4. Pengujian gabungan 2A+2C (harness `tests/stage2.js`, `ARCH=1`)

Beban: aksi serentak per device (selesai match, tambah member, waiting list, edit member lama, ketukan skor) + **2 device mengarsipkan bersamaan** + 1 device viewer yang membuka event terarsip dan di-refresh terus. Cek tambahan: event lama utuh atau stub dengan arsip identik; event aktif tidak pernah stub; event yang dibuka viewer tidak pernah jadi stub (0 kejadian di semua run akhir); device baru membuka tiap event lama → identik; statistik karier = awal + match event berjalan.

Perbandingan beban sama, arsip MATI vs HIDUP (rata-rata; 2 event lama × 150 match):

| Skenario | Arsip mati: median aksi / unduh | Arsip hidup: median aksi / unduh | Hasil data |
|---|---|---|---|
| 6 device, wifi | 13,4 s / 58 MB (2 run) | **8,6 s / 33 MB** (3 run) | semua cek lulus, 3/3 |
| 10 device, wifi | 23,8 s / 118 MB (2 run) | **14,6 s / 58 MB** (2 run) | semua cek lulus, 2/2 |
| 6 device, seluler | 69–75 s / 63–67 MB (2 run) | **30 s / 54 MB** (2 run) | semua lulus 2/2; 0–1 error terlihat (arsip mati: 3–4) |
| 10 device, seluler | (2A saja: 109–121 s) | 54–56 s / 152–156 MB (2 run) | **data lulus 2/2**, tetapi 4–7 error sinkron terlihat |
| 6 device, lambat | (2A saja: 258 s) | 94–102 s / 49–71 MB (2 run) | data lulus; 3–4 error terlihat; ronde 2 tidak mulai pada 1 dari 2 run |
| 10 device, lambat | — | 121–125 s / 104–110 MB (2 run) | data lulus; 13–16 error terlihat; ronde 2 tidak mulai |

"Data lulus" = semua pemeriksaan database dan arsip (tanpa kehilangan, tanpa ganda, statistik = riwayat, arsip identik, tidak ada stub di layar). Pada seluler-10 dan lambat, kegagalan yang terjadi selalu **terlihat user** (pesan "gagal setelah batas percobaan"); run ditandai tidak lulus karena ronde 2 tidak bisa dimulai setelah "selesai match" gagal terlihat. Satu pemeriksaan "pemain pengganti tercatat" pada run lambat lama mencurigakan; harness kini hanya menghitung match yang selesainya dilaporkan sukses, dan run lambat diulang dengan cek itu (6 device lulus penuh; 10 device hanya pelanggaran ronde-2).

Mentah: `tests/results_2c_v2/gabungan/` dan `pembanding_tanpa_arsip/`.

## 5. Risiko yang tersisa

1. **Reopen di device B saat device A mengarsipkan event yang sama** (balapan lintas device): arsip bisa ditimpa salinan lama A, sementara baris utama B tetap penuh. Data B tidak hilang (ada di baris utama) tetapi arsip bisa usang sampai diarsipkan ulang. Belum ada guard (mis. periksa arsip/versi server sebelum upsert) dan belum ada uji lintas-device khusus untuk ini.
2. Seluler 10 dan lambat tetap lambat dan memunculkan kegagalan terlihat; payload yang lebih kecil membantu (≈ 2×) tetapi bukan penyelesaian. Baris utama masih tumbuh (event aktif + event RR/lain tidak diarsipkan; hanya event Round Mix yang selesai).
3. Tabel arsip tidak tercakup trigger riwayat/backup baris `sport_manager_state`; rencana backup/restore arsip perlu keputusan.
4. Semua uji memakai DB lokal + harness; **belum** diuji di project Supabase staging (RLS/JWT nyata, Realtime nyata) dan belum dengan ponsel fisik.
5. Perubahan perbandingan key-order (§2.2) menyentuh jalur merge umum; sudah lulus seluruh uji 2A (14/14 wifi) tetapi sebaiknya direview terpisah.

## 6. Rekomendasi

- **Boleh diuji dengan 6 HP** hanya di **project Supabase staging terpisah**: terapkan migration 002 di sana (bukan Production), aktifkan `ARCHIVE_ENABLED`, wifi, event lama ≥ 2. Jangan 10 HP seluler dulu.
- Sebelum ke Production: (a) review SQL `migrations/002_event_archive.sql`, `002_rollback_precheck.sql`, `002_rollback.sql`; (b) putuskan `revoke anon`; (c) putuskan guard risiko #1; (d) uji staging dengan ponsel; (e) rencana backup arsip.
- Belum memulai Tahap 3.

Patch: `patches/2C_v2_vs_2A_v2.patch` (inkremental dari 2A v2, termasuk migrasi SQL); migrasi terpisah di `migrations/`.
