# Runbook uji STAGING 6 HP (Wi-Fi) — arsip event (2C) di atas perbaikan 2A

**Aturan keras:** hanya project Supabase **staging terpisah** (bukan `pfubqkcgzkmbljecrdjf`). Jangan jalankan migration 001/002/002b di Production. `ARCHIVE_ENABLED` di kode tetap `false`; build staging mengubahnya menjadi `true` hanya pada salinan yang di-deploy ke staging. `sm_write_lock` dan TTL 8 detik tidak diubah. Jangan merge/deploy ke `main`.

## 0. Yang perlu persetujuan Anda sebelum saya kerjakan
1. Membuat project Supabase staging baru (ada biaya/kuota di organisasi Anda). Alternatif: Anda yang membuatnya dan memberi saya akses.
2. Build staging di Vercel **project/preview terpisah** (bukan project Production, bukan branch `main`).
3. Akun login bersama staging (email sama, password terpisah) — dibuat Anda atau lewat Auth staging.

## 1. Persiapan (urut)
1. Schema staging = schema Production (dibaca read-only dari katalog/dump) + `migrations/001_*.sql` (idempotensi skor) + `002_event_archive.sql` + `002b_event_archive_backup.sql` + `002c_staging_retention_revoke.sql` (revoke anon + retensi 90 hari; staging saja). Cocokkan RLS dengan `tests/rls_http.js` dan query paritas di header 002.
2. Seed sintetis: `node tests/staging/make_seed_sql.js > seed_staging.sql` → jalankan di SQL editor staging (24 member, 3 event lama × 60 match, 6 lapangan; **bukan data Production**).
3. Build staging: salin `index.html`, ganti `ARCHIVE_ENABLED = false` → `true`, arahkan URL/anon key ke staging; deploy ke preview terpisah. Catat commit SHA branch yang diuji.
4. Cadangan awal: ekspor sesuai `docs/ARSIP_BACKUP_RESTORE.md` bagian 2.
5. Verifikasi awal: `tests/staging/verify_round.sql` → bagian B kosong, catat ringkasan A (R0).
6. Semua 6 HP: Wi-Fi sama, login akun staging, buka build staging, nonaktifkan mode hemat daya, rekam layar (opsional tetapi disarankan).

## 2. Peran 6 HP
HP1–HP6 = Lapangan 1–6 (satu operator per lapangan). HP1 juga memegang aksi "selesai event"; HP2 menjadi **pengamat arsip** (membuka event lama, membiarkannya terbuka); HP3 melakukan edit member.

## 3. Skenario (tiap ronde ≈ 15 menit; setelah tiap ronde jalankan `verify_round.sql`, catat, baru lanjut)
| Ronde | Aksi | Yang diamati |
|---|---|---|
| R1 | Semua HP main normal: ketuk skor, selesai match, NEXT. Tanpa arsip. | waktu aksi (stopwatch), error di layar |
| R2 | Serentak di semua HP: selesai match + tambah member + ubah kehadiran; HP3 edit nama/level member lama 2×. | tidak ada member/match hilang atau ganda; edit HP3 tersimpan |
| R3 | HP1 "Selesaikan event" (memicu arsip otomatis); HP2 membuka event lama dan membiarkannya terbuka; HP4–6 lanjut main. | event lama jadi stub di server (B1/B2 kosong); layar HP2 **tidak berubah jadi stub**; angka karier tidak berubah |
| R4 | HP2 "Buka kembali" salah satu event lama sementara HP1 mengarsipkan lagi (balapan lintas-device); HP5 refresh halaman; HP6 buka event terarsip. | event dibuka kembali tetap penuh (tidak stub); tidak ada perubahan hilang |
| R5 | Matikan Wi-Fi di HP3 selama ±30 dtk saat ia membuka event terarsip, lalu hidupkan; hapus satu event lama di HP1. | pesan jelas saat gagal hydrate; arsip event terhapus tetap ada di riwayat (`sm_event_archive_history`) |

## 4. Setelah SETIAP ronde
1. Tunggu semua HP idle (indikator sinkron selesai), lalu jalankan `tests/staging/verify_round.sql`.
2. Catat: ringkasan A (ukuran, jumlah stub/arsip) dan hasil B (harus kosong). Bila B tidak kosong → **HENTI**, jangan lanjut, simpan keluaran, laporkan.
3. Log operasi: Supabase Dashboard → Logs (API dan Postgres) untuk rentang ronde; ekspor/screenshot. (Bila saya diberi akses ke project staging, saya tarik log lewat tool Supabase.)
4. Lembar HP: jam mulai/selesai tiap aksi, pesan error yang muncul (screenshot).

## 5. Kriteria
**Lulus staging 6 HP:** semua B kosong di semua ronde; tidak ada event yang terbuka berubah jadi stub; statistik karier/event identik sebelum–sesudah arsip; tidak ada aksi yang harus diulang >1× oleh operator; median aksi ≤ ±15 dtk di Wi-Fi.
**Gagal/hentikan:** salah satu B tidak kosong; pesan "gagal setelah batas percobaan" >2× per ronde; member/match hilang; stub tanpa arsip.
**Evaluasi 10 HP:** hanya setelah 6 HP stabil di 2 sesi berbeda; mulai dari Wi-Fi, bukan seluler.

## 6. Setelah uji
Laporan: tabel per ronde (waktu aksi, error, hasil A/B), temuan, rekomendasi. Staging dihapus/di-pause sesuai keputusan Anda. Tidak ada perubahan ke Production.
