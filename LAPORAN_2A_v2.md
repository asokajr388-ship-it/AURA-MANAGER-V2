# LAPORAN 2A v2 — Perbaikan aksi paralel (branch `fix/parallel-actions-2a-v2`)

Status: **untuk review final. Tidak di-merge, tidak di-deploy, tidak menyentuh Supabase Production.** `sm_write_lock` dan TTL 8 detik tidak diubah.

## 1. Yang diminta dan hasilnya

| Permintaan | Hasil |
|---|---|
| Uji edit member yang sudah ada saat mutasi berjalan | **Bug nyata ditemukan** di kode asli dan di patch 2A sebelumnya; diperbaiki (lihat §2). |
| Uji aksi paralel bersama jalur skor | Mode `SCORE=1`: ketukan skor berjalan bersamaan dengan selesai match, tambah member, waiting list, edit member. 4/4 run lulus (wifi, 6 device). |
| Seluler 10 device dan jaringan lambat | Sudah diuji. **Data aman, tetapi pemakaian tidak layak** (lihat §4). |
| Tidak ada deadlock / antrean tak pernah selesai | Antrean tulis kosong di akhir **semua** run; ada pengaman waktu (aksi macet > 15 menit dicatat sebagai pelanggaran). Tidak ada satu pun deadlock. |

## 2. Akar masalah (dibuktikan dengan kode asli + Postgres nyata)

1. **Edit member yang sudah ada hilang diam-diam.** Setelah mutasi Round Mix berhasil, kode memasang kembali daftar `players` dari salinan server dan hanya mempertahankan member *baru*. Nama/level member lama yang baru diedit di layar dan belum tersimpan ikut terhapus. Patch 2A sebelumnya hanya memperbaiki member baru. **Perbaikan:** gabungkan 3 arah `merge3(baseline, layar, server)` untuk `players`, sama seperti jalur simpan biasa.
2. **Bug lama (juga ada di Production): baseline berbagi objek dengan layar.** Di `performSaveToSupabase_raw`, setelah menyerap hasil merge, `lastSyncedRow` memakai array/objek yang sama dengan state layar. Edit berikutnya ikut mengubah baseline, sehingga `saveData()` menganggap "tidak ada perubahan", melaporkan sukses, dan **tidak mengirim apa pun**. **Perbaikan:** `lastSyncedRow = cloneJSON(...)` (salinan terpisah).

Perubahan hanya di `index.html` (2 titik) + harness uji. Tidak ada perubahan UI, rumus skor, lock, atau TTL.

## 3. Bukti pengujian (Postgres 16 nyata + kode asli `index.html`; DB uji, bukan Production)

Skenario: tiap device = 1 lapangan; semua device melakukan aksi bersamaan (selesai match, tambah member + masuk event, ubah kehadiran, **edit nama+level member yang sudah ada 2x berturut-turut**, ketukan skor), 2 ronde.

| Versi | Run | Hasil |
|---|---|---|
| Kode asli (main) | 3 | **0/3 lulus** — edit hilang; member baru juga hilang (4/12, 4/12, 8/12 tersimpan), tanpa pesan error ke user |
| Patch 2A sebelumnya (fix1) | 3 | **0/3 lulus** — edit member lama hilang 1/6 per run, tanpa pesan error |
| **2A v2 (fix3)** | 14 | **14/14 lulus**, wifi 6 device (10 run PAR+EDIT+RAPID, 4 run PAR+EDIT+SCORE+RAPID) |

Pemeriksaan di tiap run (dari database, sumber kebenaran): member tidak hilang/ganda; masuk waiting list; kehadiran tersimpan; tiap match tercatat tepat 1x; skor akhir = jumlah klik; statistik pemain = hitungan riwayat; statistik snapshot = riwayat; rotasi; tiap lapangan tepat 1 match tanpa pemain ganda; NEXT tanpa pemain ganda; edit member terakhir tersimpan; antrean kosong.

Mentah: `tests/results_2a_v2/` (24 file JSON). Harness: `tests/stage2.js` (env `PAR=1 EDIT=1 SCORE=1 N=… PROFILE=wifi|seluler|lambat`).

## 4. Seluler 10 device dan jaringan lambat (jujur)

| Skenario (semua aksi serentak) | Run | Data | Antrean/deadlock | Pengalaman user |
|---|---|---|---|---|
| Seluler, 10 device | 3 | tidak ada member/match hilang atau ganda; statistik = riwayat | kosong, tanpa deadlock | aksi median **109–121 detik**; 12/10/5 lock direbut TTL; 76–77% CAS ditolak; 10–11 error sinkron terlihat per run; 1–3 "selesai match" gagal terlihat sehingga ronde 2 tidak mulai |
| Lambat, 6 device | 1 | semua cek lulus | kosong | aksi median **258 detik**; 36 lock direbut; 76% CAS ditolak; 11 error terlihat |

Artinya: **tidak ada kehilangan data diam-diam**; kegagalan selalu terlihat user ("Gagal setelah batas percobaan"), tetapi pada jaringan seluler dengan 10 HP yang aksi bersamaan, sistem terlalu lambat untuk dipakai. Penyebab terukur (dari 2B): lock ditahan 3–110 detik karena payload besar × jaringan lambat, lebih lama dari TTL 8 detik dan batas tunggu klien 15 detik. TTL tidak diubah sesuai instruksi; mengecilkan payload (2C) adalah satu-satunya perbaikan yang terbukti membantu (lihat laporan 2C: median seluler 6 device 69–75 s → 30 s).

Catatan jujur harness: pada run seluler-10 pertama, cek "edit member terakhir" sekali menandai 1 dari 10 tidak cocok pada device yang simpan keduanya sudah dilaporkan **gagal terlihat**. Harness kini membedakan (nilai server boleh = edit sukses terakhir atau edit lebih baru yang dilaporkan gagal; tidak boleh nilai lebih lama). Tidak ada bukti kehilangan diam-diam, tetapi run lama itu belum diulang dengan cek baru untuk 2A saja.

## 5. Risiko tersisa

- Jalur skor (`safeApplyToServer`) tetap di luar antrean tulis tunggal; terbukti aman lewat CAS + `sm_court_apply` di semua run SCORE, tetapi belum dimasukkan ke antrean.
- Di bawah beban seluler/lambat, aksi tetap bisa gagal (terlihat) — bukan perbaikan 2A.
- Harness memakai klien Supabase tiruan di atas Postgres nyata dan simulasi latensi; bukan 6–10 ponsel fisik. Dibatasi 2 core CPU.
- 1 kejadian "NEXT ganda" tak terjelaskan di batch awal (1 dari >30 run); tidak muncul lagi pada batch berikutnya; diagnostik `diagNext` ditambahkan.

## 6. Rekomendasi

- **Aman diuji dengan 6 HP di wifi** (di lingkungan uji/staging, bukan Production) dengan branch ini.
- **Belum aman** untuk 10 HP di seluler dengan aksi serentak; jangan dipakai di hari pertandingan sebelum payload dikecilkan (2C) dan diuji ulang.
- Perbaikan #2 (baseline cloneJSON) adalah bug yang juga ada di Production; layak dipertimbangkan terpisah.

Patch: `patches/2A_v2_vs_2A_fix.patch` (inkremental dari branch 2A sebelumnya) dan `patches/2A_v2_vs_main_index.patch` (kumulatif `index.html` terhadap main).
