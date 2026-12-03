#!/bin/bash
# uso: mkdb.sh <nama_db>  -> membuat ulang database uji dari tests/db/schema_test.sql
DB=${1:-st2}; HERE=$(cd $(dirname $0) && pwd)
su postgres -c "psql -h /tmp/pgtest -p 55432 -q -d postgres -c 'drop database if exists $DB' -c 'create database $DB'" >/dev/null
su postgres -c "psql -h /tmp/pgtest -p 55432 -q -d $DB -v ON_ERROR_STOP=1 -f $HERE/schema_test.sql" >/dev/null
# migrasi 002 (arsip event) - file ASLI dari repo, diterapkan hanya di DB uji lokal
su postgres -c "psql -h /tmp/pgtest -p 55432 -q -d $DB -v ON_ERROR_STOP=1 -f $HERE/../../migrations/002_event_archive.sql" >/dev/null
