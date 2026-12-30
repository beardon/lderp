#!/usr/bin/env bash
set -eu

for command in slapd slapadd ldapsearch; do
    command -v "$command" >/dev/null || { echo "$command is required" >&2; exit 1; }
done

workdir=$(mktemp -d "${TMPDIR:-/tmp}/lderp-openldap.XXXXXXXX")
pid=
cleanup() {
    if [ -n "$pid" ]; then
        kill "$pid" 2>/dev/null || true
        wait "$pid" 2>/dev/null || true
    fi
    rm -rf -- "$workdir"
}
trap cleanup EXIT
mkdir "$workdir/db"
schema_dir=${LDERP_OPENLDAP_SCHEMA_DIR:-/etc/ldap/schema}
module_dir=${LDERP_OPENLDAP_MODULE_DIR:-/usr/lib/ldap}
cat > "$workdir/slapd.conf" <<EOF
include $schema_dir/core.schema
include $schema_dir/cosine.schema
include $schema_dir/inetorgperson.schema
modulepath $module_dir
moduleload back_mdb
database mdb
maxsize 10485760
suffix "dc=example,dc=com"
rootdn "cn=admin,dc=example,dc=com"
rootpw secret
directory "$workdir/db"
index objectClass eq
EOF
slapadd -f "$workdir/slapd.conf" -l test/openldap.ldif
port=$(node -e "const server = require('node:net').createServer(); server.listen(0, '127.0.0.1', () => { console.log(server.address().port); server.close(); });")
url="ldap://127.0.0.1:$port"
slapd -f "$workdir/slapd.conf" -h "$url" -d 1 >"$workdir/slapd.log" 2>&1 &
pid=$!
ready=
for attempt in $(seq 1 50); do
    if ! kill -0 "$pid" 2>/dev/null; then
        status=0
        wait "$pid" || status=$?
        pid=
        cat "$workdir/slapd.log" >&2
        echo "OpenLDAP exited with status $status before becoming ready" >&2
        exit 1
    fi
    if ldapsearch -x -H "$url" -D "cn=admin,dc=example,dc=com" -w secret -b "dc=example,dc=com" -s base dn >/dev/null 2>&1; then
        ready=yes
        break
    fi
    sleep 0.1
done
if [ -z "$ready" ]; then
    cat "$workdir/slapd.log" >&2
    echo "OpenLDAP did not become ready" >&2
    exit 1
fi
LDERP_OPENLDAP_URL="$url" npm run test:openldap
