#!/bin/bash
# Menyalakan cluster Postgres UJI (bukan Supabase, bukan Production). Socket /tmp/pgtest, port 55432.
PGBIN=$(ls -d /usr/lib/postgresql/*/bin | tail -1)
D=/tmp/pgtest_data
mkdir -p /tmp/pgtest && chown postgres /tmp/pgtest
if [ ! -d $D ]; then
  mkdir -p $D && chown postgres $D
  su postgres -c "$PGBIN/initdb -D $D -A trust >/dev/null"
fi
if ! su postgres -c "$PGBIN/pg_ctl -D $D status" >/dev/null 2>&1; then
  su postgres -c "$PGBIN/pg_ctl -D $D -o \"-p 55432 -k /tmp/pgtest -c listen_addresses='' -c fsync=off -c max_connections=200\" -l /tmp/pgtest.log -w start" >/dev/null
fi
