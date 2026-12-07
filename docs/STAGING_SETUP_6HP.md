# Setup STAGING 6 HP — hasil (7 Des 2026)

| Item | Nilai |
|---|---|
| Supabase staging | `aura-manager-v2-staging`, ref `nzjzdwcrzkjrakywylns`, ap-southeast-1, plan Free (tanpa biaya) |
| Supabase Production (TIDAK diubah, hanya dibaca) | `pfubqkcgzkmbljecrdjf` |
| Vercel staging | project `aura-manager-v2-staging` (prj_dT7MzTtSnA2iryxZUZ8qFMoNEslb), terpisah dari `aura-manager-v2` |
| URL uji HP | https://aura-manager-v2-staging.vercel.app |
| Branch build staging | `staging/6hp-archive` (HANYA 3 baris beda dari v3: URL, kunci publishable staging, `ARCHIVE_ENABLED=true`) — JANGAN merge ke main |
| Build skip | project staging hanya membangun branch itu (ignored build step) |
| Login | email `aurasportsclub@aura-manager.app` (sama dengan Production), password khusus staging (diberikan lewat chat, tidak disimpan di repo) |

Migration di staging (berurutan, semua sukses): 000 (struktur dasar = salinan katalog Production), 001, 002, 002b, 002c. Cron purge TIDAK dijadwalkan.
Seed: `tests/staging/seed_staging.sql` (dibangkitkan di database; identik dengan fixture teruji): 24 member, 3 event lama x 60 match, 1 event berjalan, 6 lapangan.

Verifikasi awal (R0) staging: 4 event, 0 stub, 0 arsip, 0 riwayat arsip, 24 member, event aktif evt-3, 0 event/member ganda, lock bebas, 0 op tercatat. Paritas katalog (policy, trigger, publication, hak) sama dengan Production + tabel/fungsi arsip. anon ditolak pada sm_event_archive; akun bersama bisa membaca state/arsip dan memakai lock.
Halaman yang tayang diperiksa: SUPABASE_URL = staging, ARCHIVE_ENABLED = true, tidak ada referensi ke project Production.
