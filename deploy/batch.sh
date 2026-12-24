#!/usr/bin/env bash
# Run from repository root. The original private ZIP stays outside the build tree.
set -euo pipefail
umask 077
archive=${1:?需要首批三节点 zip}
mode=${2:-check}
case "$mode" in check|apply) ;; *) exit 2;; esac
tmp=$(mktemp -d)
trap 'rm -r "$tmp"' EXIT
python3 - "$archive" "$tmp" <<'PY'
import hashlib,sys,zipfile
from pathlib import Path
p=Path(sys.argv[1])
if hashlib.sha256(p.read_bytes()).hexdigest()!='19083944455bc04104d2e870f93607787fabcd448bf3efa896945fc60bf35dea':
    sys.exit('首批三节点文件校验失败')
zipfile.ZipFile(p).extractall(sys.argv[2])
PY
dirs=("$tmp/首批三节点/"{北京小毛驴市民农园,绿手指份额农园,晶喜庄园})
ids=(3mtluovvvsjr5 3mtluovwwqmr5 3mtluoweykqr5)
for i in 0 1 2; do
  node dist/scripts/import-merchants.js "${dirs[$i]}" --dry-run | tee "$tmp/report"
  grep -Fq "(${ids[$i]})" "$tmp/report"
  grep -Fq '待导入商户: 1 家' "$tmp/report"
  grep -Fq '照片 3 张' "$tmp/report"
  if grep -Fq '[提示]' "$tmp/report"; then exit 1; fi
done
if [[ "$mode" == apply ]]; then
  [[ ${NODE_ENV:-} == production && ${OSS_PREFIX:-} == xiangji/v3 ]]
  : "${DATABASE_URL:?}" "${OSS_ACCESS_KEY_ID:?}" "${OSS_ACCESS_KEY_SECRET:?}" "${OSS_REGION:?}" "${OSS_BUCKET:?}"
  selected=${3:-all}
  [[ "$selected" == all || " ${ids[*]} " == *" $selected "* ]] || exit 2
  for i in 0 1 2;do
    [[ "$selected" == all || "$selected" == "${ids[$i]}" ]] || continue
    node dist/scripts/import-merchants.js "${dirs[$i]}" --insert-only
  done
fi
