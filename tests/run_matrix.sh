#!/bin/bash
# uso: run_matrix.sh <db> <outdir> <profil> <repeat> ; menjalankan N=3,6,10 x LOCK=1,0 berurutan
DB=$1; OUT=$2; PROF=$3; REP=${4:-1}; mkdir -p $OUT
for r in $(seq 1 $REP); do for N in 3 6 10; do for L in 1 0; do
  f=$OUT/${PROF}_N${N}_lock${L}_r${r}.json
  /tmp/mkdb.sh $DB
  N=$N LOCK=$L PROFILE=$PROF ROUNDS=2 DB=$DB timeout 900 node stage2.js > $f 2>$f.err || echo '{"semua_lulus":false,"error":"timeout/crash"}' > $f
done; done; done
echo selesai > $OUT/DONE_$PROF
