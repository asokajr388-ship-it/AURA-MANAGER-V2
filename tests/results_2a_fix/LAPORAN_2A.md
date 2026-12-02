# Laporan Tahap 2A - perbaikan bug aksi paralel (branch fix/parallel-actions-2a-fix)

Akar masalah: saveData() dan safeRoundMixMutation() berjalan di dua antrean terpisah. Mutasi yang selesai
belakangan mengganti players lokal dengan salinan server (tanpa member yang baru ditambah operator), lalu
saveData() melihat "tidak ada perubahan" dan melapor sukses. Bukti: trace_base_N3b.txt (dev0, ronde 1, n1_0).

Perubahan (index.html): antrean tulis tunggal (_enqueueWrite) untuk saveData, mutasi Round Mix, persistStateOnly;
saveData antre digabung; member lokal tertunda dipertahankan saat mutasi menyerap hasil server; refresh menunggu
antrean kosong; idleNow sadar antrean (celah ini ada di prototipe 2A lama).

Hasil (wifi, RAPID = dua member beruntun per device; hilang = member dilaporkan sukses tapi tidak ada di DB):
| Skenario              | Asli                | Prototipe 2A lama | Perbaikan |
| 6 dev RAPID (2 run)   | 5 dan 14 /24 hilang | 1 dan 2 /24       | 0 dan 0   |
| 10 dev RAPID          | 10/40 hilang, ronde 2 gagal | -         | 0 hilang, lulus |
| 6 dev seluler RAPID   | 2/24 hilang, ronde 2 gagal, 3 finish gagal | - | 0 hilang, semua cek lulus; 2 add_member gagal TERLIHAT |
Mode normal (regresi): wifi 6 dan 10 device lulus semua.
Biaya: antrean tunggal menambah latensi per aksi di seluler (median aksi paralel 60 s vs 49 s pada kode asli, 6 device).
Batas: lambat tidak diuji; seluler 10 device tidak diuji; edit member yang sudah ada via saveData saat mutasi
berjalan belum dilindungi/diuji; jalur skor safeApplyToServer tidak masuk antrean; sm_* di DB uji adalah versi minimal.
