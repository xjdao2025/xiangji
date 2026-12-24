#!/usr/bin/env bash
set -euo pipefail
umask 077
archive=${1:?需要首批三节点 zip}
tmp=$(mktemp -d /tmp/xiangji-v3.XXXXXXXX)
trap 'if [[ -n ${web:-} ]]; then kill "$web" || true; wait "$web" 2>/dev/null || true; fi; pg_ctl -D "$tmp/db" -m immediate stop >/dev/null 2>&1 || true; rm -r "$tmp"' EXIT
port(){ python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])'; }
unset PGHOSTADDR PGSERVICE PGOPTIONS PGDATABASE PGUSER PGURL
export PGHOST="$tmp" PGPORT="$(port)" PGUSER=postgres
initdb -U postgres --auth-local=trust --auth-host=scram-sha-256 -D "$tmp/db" >/dev/null
pg_ctl -D "$tmp/db" -l "$tmp/log" -o "-k $tmp -c listen_addresses=127.0.0.1 -p $PGPORT" start
psql -X -d postgres -f deploy/bootstrap.sql
pw=$(openssl rand -hex 24)
psql -X -v ON_ERROR_STOP=1 -d postgres <<SQL
ALTER ROLE postgres PASSWORD '$pw';
CREATE DATABASE rice;
SQL
export NODE_ENV=production HOST=127.0.0.1 PORT="$(port)" PUBLIC_SITE_URL=https://xiangji.xjdao.xyz
export DATABASE_URL="postgres://postgres:$pw@127.0.0.1:$PGPORT/xiangji"
if DATABASE_URL="${DATABASE_URL%/*}/rice" node dist/scripts/migrate.js >/dev/null 2>&1; then exit 1; fi
test "$(psql -XAt -d rice -c "select count(*) from pg_tables where schemaname='public'")" = 0
node dist/scripts/migrate.js
node dist/scripts/migrate.js
export COOKIE_SECRET="$(openssl rand -hex 32)" OSS_ENDPOINT=oss.invalid OSS_REGION=fixture OSS_BUCKET=fixture OSS_PREFIX=xiangji/v3 OSS_ACCESS_KEY_ID=fixture OSS_ACCESS_KEY_SECRET=fixture OSS_PUBLIC_BASE_URL=https://images.invalid OSS_STS_TOKEN='' FIXTURE_DIR="$tmp/media"
mkdir "$FIXTURE_DIR"
export NODE_OPTIONS=--import=./deploy/mock-oss.mjs
bash deploy/batch.sh "$archive" apply
if bash deploy/batch.sh "$archive" apply >"$tmp/repeat" 2>&1;then exit 1;fi
grep -q '同节点同名商户' "$tmp/repeat"
test "$(ls "$FIXTURE_DIR"|wc -l|tr -d ' ')" = 11
test "$(psql -XAt -d xiangji -c "SELECT count(*) FROM nodes")" = 30
test "$(psql -XAt -d xiangji -c "SELECT count(*) FROM nodes WHERE status='active'")" = 3
test "$(psql -XAt -d xiangji -c "SELECT count(*) FROM merchants WHERE phone_public AND public_consent AND owner_user_id IS NULL AND jsonb_array_length(photos_json)=3")" = 3
test "$(psql -XAt -d xiangji -c 'SELECT sum(jsonb_array_length(shops_json)) FROM merchants')" = 2
node dist/server.js >"$tmp/server.log" 2>&1 &
web=$!
sleep 1
curl -fsS "http://127.0.0.1:$PORT/api/health"
curl -fsS "http://127.0.0.1:$PORT/api/bootstrap" | python3 -c "import sys,json; d=json.load(sys.stdin);assert len(d['nodes'])==30 and len(d['merchants'])==3 and d['publicSiteUrl']=='https://xiangji.xjdao.xyz';assert all('remark' not in m and len(m['photos'])==3 and m['coverPhoto'].startswith('https://images.invalid/xiangji/v3/') for m in d['merchants'])"
echo '3 merchants, 11 mock uploads, duplicate rejected'
