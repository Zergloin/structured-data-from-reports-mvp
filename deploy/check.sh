#!/bin/bash
set -eu
mkdir -p logs
name=$1
shift
log="logs/$name.log"
echo "UTC $(date -u -Is)" >"$log"
echo "$*" >>"$log"
set +e
"$@" >>"$log" 2>&1
rc=$?
echo "exit=$rc" >>"$log"
tail -14 "$log"
exit "$rc"
