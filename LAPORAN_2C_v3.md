# LAPORAN 2C v3 — arsip event, siap uji STAGING 6 HP (belum Production)

Branch: `proto/payload-2c-archive-v3` (di atas v2). `ARCHIVE_ENABLED = false` tetap default. `sm_write_lock` dan TTL 8 dtk tidak diubah. Tidak ada perubahan Production, tidak ada merge/deploy, migration 002/002b **belum** dijalankan di Production, rumus skor/UI tidak diubah, Tahap 3 belum dimulai.

## Lima permintaan
| # | Permintaan | Hasil | Bukti |
|---|---|---|---|
| 1 | Guard race archive/reopen lintas-device | `guardArchiveStubs` di dalam putaran CAS: stub lokal hanya dipertahankan bila isi server sama persis dengan yang diarsipkan HP ini; perubahan lokal pada event penuh menang atas stub server. | `tests/browser/race.js`: 50/50 (5×10) di kode baru; 5/10 di kode sebelum guard |
| 2 | Rollback lebih ketat sebelum `DROP TABLE` | Abort bila arsip berupa stub, tanpa attendance/matchesHistory, id/nama/mode/status/updatedAt beda, atau tanda tangan riwayat per-match (skor, id pemain) beda; cek pasca-pemulihan; transaksi dengan lock_timeout; `DROP` paling akhir. | `tests/rollback_002.js` 28/28 |
| 3 | Backup/restore `sm_event_archive` | Migration `002b`: tabel riwayat (setiap UPDATE/DELETE tersimpan), fungsi `sm_event_archive_restore` & `sm_event_restore_deleted` (hanya service_role), rollback 002b yang mempertahankan riwayat. Panduan: `docs/ARSIP_BACKUP_RESTORE.md`. | `tests/archive_backup.js` 24/24 |
| 4 | RLS/grants dengan sesi nyata | PostgREST 12.2.3 asli + JWT anon dan authenticated: anon ditolak, authenticated terbatas, riwayat/fungsi pemulihan tidak terbuka, arsip tidak masuk publication Realtime. | `tests/rls_http.js` 31/31, `rls_archive.js` 14/14 |
| 5 | Default aman | `ARCHIVE_ENABLED=false`, TTL 8 dtk. | diff kode |

## Regresi penuh di kode final (komit 343aac1 + perbaikan harness)
- Browser Chromium asli (`flow.js`): **50/50**. Unit arsip: semua lulus. Race: 50/50.
- Gabungan 2A+2C, Wi-Fi, mode serentak + edit member + skor cepat (`tests/results_2c_v3/gabungan/`):

| Konfigurasi | Hasil | Waktu total | Median aksi | Unduhan |
|---|---|---|---|---|
| 6 HP arsip MATI (3×) | 3/3 lulus | ±45 dtk | 14–16 dtk | ±58 MB |
| 6 HP arsip HIDUP (3×) | 3/3 lulus | ±39 dtk | 8,3–9 dtk | 30–34 MB |
| 10 HP arsip HIDUP (2×) | 2/2 lulus | ±57 dtk | 14,5–15,5 dtk | ±58 MB |

Semua: 0 member/match hilang atau ganda, 0 CAS ditolak, 0 aksi gagal terlihat user, 0 event terbuka berubah jadi stub.
- Catatan jujur: percobaan pertama arsip HIDUP gagal di harness `stage2.js` (`_archivedHash is not defined`). Penyebab: harness menyusun ulang state sendiri dan belum mendeklarasikan variabel baru; kode `index.html` benar (browser asli lulus). Harness diperbaiki, lalu diulang — hasil di atas.

## Yang belum dibuktikan / risiko
- Belum diuji di Supabase asli, HP nyata, atau jaringan seluler; semua bukti memakai Postgres + PostgREST lokal dan Chromium. Latensi/Realtime nyata bisa berbeda.
- 10 HP seluler tetap lambat (hasil v2); jangan diuji sebelum 6 HP stabil.
- Keputusan Anda: retensi riwayat arsip (002b) dan apakah `revoke ... from anon` diterapkan di staging.

## Langkah berikut (menunggu persetujuan Anda)
`docs/RUNBOOK_STAGING_6HP.md` (5 ronde, `tests/staging/verify_round.sql` setelah tiap ronde, kriteria lulus/henti). Perlu persetujuan: membuat project Supabase staging (berbiaya) atau Anda yang membuat, plus project Vercel preview terpisah.
