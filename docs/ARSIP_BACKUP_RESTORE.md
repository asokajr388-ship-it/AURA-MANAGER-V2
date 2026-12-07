# Backup & restore `sm_event_archive` (rancangan untuk review; belum diterapkan di mana pun selain DB uji lokal)

## 1. Apa yang dilindungi dan oleh siapa
| Data | Perlindungan |
|---|---|
| Baris state (`sport_manager_state`) | trigger riwayat yang sudah ada (`sport_manager_state_history`) |
| Isi penuh event yang sudah diarsipkan | **migrasi 002b**: trigger `sm_event_archive_hist` menyalin versi lama ke `sm_event_archive_history` setiap kali baris arsip DIUBAH atau DIHAPUS (upsert identik tidak membuat riwayat). Klien hanya bisa MEMBACA riwayat. |
| Seluruh database | backup Supabase sesuai paket project (**perlu Anda konfirmasi paket & retensi**; paket Free tidak menjamin backup yang bisa diunduh) + ekspor manual di bawah |

## 2. Ekspor manual (sebelum deploy, sebelum rollback, dan terjadwal mingguan)
```
pg_dump "$STAGING_OR_PROD_DB_URL" -t public.sm_event_archive -t public.sm_event_archive_history -t public.sport_manager_state --data-only --inserts -f aura_arsip_$(date +%F).sql
```
(atau `supabase db dump --data-only -f ...` dengan CLI). Simpan di luar Supabase (mis. drive tim). Ukuran kecil (puluhan–ratusan KB per event).

## 3. Prosedur pemulihan (operator, lewat SQL editor/`service_role`; klien tidak bisa memanggil fungsi ini)
1. **Baris arsip tertimpa/terhapus tetapi event masih stub di baris utama** → `select public.sm_event_archive_restore('<event_id>');` (versi riwayat terbaru) atau dengan `, <id_riwayat>` untuk versi tertentu. Lihat versi: `select id, op, changed_at from sm_event_archive_history where event_id='<event_id>' order by id desc;`
2. **Event terhapus dari aplikasi** (deleteEvent menghapus event + arsip) → `select public.sm_event_restore_deleted('<event_id>');` menambahkan kembali sebagai event PENUH berstatus selesai (menolak bila event masih ada). `updated_at` dinaikkan pasti sehingga HP yang sedang menyimpan ditolak CAS lalu merge.
3. **Kehilangan lebih besar** → muat ulang dari ekspor (bagian 2) ke project/DB sementara, bandingkan memakai `tests/staging/verify_round.sql` (B1/B2), baru salin baris yang perlu.
4. Setelah pemulihan: jalankan `verify_round.sql` (semua bagian B harus kosong) dan buka event itu dari satu HP.

## 4. Retensi riwayat (keputusan Anda)
Default: riwayat disimpan tanpa batas (kecil). Opsi: hapus yang lebih tua dari N hari dengan `delete from sm_event_archive_history where changed_at < now() - interval '180 days';` (operator, manual/terjadwal).

## 5. Rollback
`migrations/002b_rollback.sql` hanya menghapus trigger dan fungsi pemulihan; tabel riwayat dipertahankan. `migrations/002_rollback.sql` (menghapus `sm_event_archive`) memeriksa identitas dan riwayat per-match arsip sebelum DROP; trigger ikut terhapus bersama tabel, riwayat tetap ada.

## 6. Bukti uji
`tests/archive_backup.js` (24/24), `tests/rls_http.js` (31/31 lewat PostgREST asli).

## 7. Keputusan 7 Des 2026 (Michael) - hanya STAGING
- Riwayat (`sm_event_archive_history`): retensi **90 hari**; arsip utama (`sm_event_archive`) tetap ada sampai event dihapus lewat aplikasi.
- Pembersihan: `migrations/002c_staging_retention_revoke.sql` -> `sm_event_archive_history_purge(90)` (service_role saja, minimal 30 hari, hanya menghapus baris riwayat lebih tua dari batas; arsip utama dan state tidak tersentuh). Penjadwalan pg_cron opsional (perintah ada di akhir file 002c).
- `revoke all on sm_event_archive from anon` diterapkan di staging (authenticated tetap penuh). Uji: `tests/retention_002c.js` 18/18, `WITH_002C=1 node tests/rls_http.js` 31/31.
- Rollback: `migrations/002c_rollback.sql`. **Jangan dijalankan di Production.**
