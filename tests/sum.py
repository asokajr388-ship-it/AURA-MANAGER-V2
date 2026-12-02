import json,glob,sys,os
R=sys.argv[1]
for f in sorted(glob.glob(R+'/*.json')):
    n=os.path.basename(f)
    try:
        d=json.load(open(f)); p=d.get('performa',{}); bad=[x for x in d.get('pemeriksaan',[]) if x.startswith('GAGAL')]
        print(f"{n:34s} {'LULUS' if d.get('semua_lulus') else 'GAGAL'} wall={d.get('wall_s')} cas={p.get('cas_ditolak')} ({p.get('persen_cas_ditolak')}%) lockrpc={p.get('panggilan_lock')} aksi med/p90/maks={p.get('aksi_total_ms',{}).get('median')}/{p.get('aksi_total_ms',{}).get('p90')}/{p.get('aksi_total_ms',{}).get('maks')} ulang={p.get('tombol_selesai_diulang')} gagal={p.get('selesai_gagal_total')} sameTs={p.get('updated_at_sama_dua_kali')} err={p.get('error_sinkron_ke_user')}")
        for b in bad: print('     ',b)
    except Exception as e: print(f"{n:34s} (belum selesai)")
