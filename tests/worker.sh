#!/bin/bash
# uso: worker.sh <db> <profil> "<daftar N>" <repeat>
cd /home/claude/v2-remote/tests; R=/tmp/claude-0/-home-claude/3db45261-9576-58af-9619-1ce8fd76ffcf/scratchpad/s2res
DB=$1; PROF=$2; NS=$3; REP=${4:-1}
for r in $(seq 1 $REP); do for N in $NS; do for L in 1 0; do
  f=$R/${PROF}_N${N}_lock${L}_r${r}.json
  /tmp/startpg.sh; /tmp/mkdb.sh $DB
  for try in 1 2; do /tmp/startpg.sh; N=$N LOCK=$L PROFILE=$PROF ROUNDS=2 DB=$DB timeout 1500 node stage2.js > $f 2>$f.err && break; /tmp/mkdb.sh $DB; done; [ -s $f ] || echo '{"semua_lulus":false,"error":"crash"}' > $f
done; done; done
echo selesai > $R/DONE_${PROF}_${DB}
