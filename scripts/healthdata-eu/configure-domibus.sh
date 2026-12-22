#!/usr/bin/env bash
# Configure one local Domibus of the HealthData@EU starter kit: upload its PMode
# and create its plugin user, what the kit's domibus/README.md does by hand.
#
#   KIT=../hdeu-starter-kit DOMIBUS_ADMIN_PASSWORD=... DOMIBUS_PLUGIN_PASSWORD=... \
#     scripts/healthdata-eu/configure-domibus.sh 18080 pmode-current-europe.xml eur_user
#
# The two passwords are the kit's published local defaults (domibus/README.md);
# they are not repeated here. See docs/knowledge/runbooks/healthdata-eu-starter-kit-local.md.
set -euo pipefail

port="${1:?port, e.g. 18080 (central) or 28080 (connected entity)}"
pmode="${2:?PMode file in \$KIT/domibus, e.g. pmode-current-europe.xml}"
plugin_user="${3:?plugin user, e.g. eur_user or gre_user}"
kit="${KIT:?set KIT to the starter kit checkout}"
admin_pass="${DOMIBUS_ADMIN_PASSWORD:?set DOMIBUS_ADMIN_PASSWORD (kit domibus/README.md)}"
plugin_pass="${DOMIBUS_PLUGIN_PASSWORD:?set DOMIBUS_PLUGIN_PASSWORD (kit domibus/README.md)}"

base="http://localhost:${port}/domibus/rest"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
jar="$work/cookies"

curl -s -c "$jar" -b "$jar" -o /dev/null "http://localhost:${port}/domibus/"
code=$(curl -s -c "$jar" -b "$jar" -o /dev/null -w "%{http_code}" \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"admin\",\"password\":\"${admin_pass}\"}" \
  "$base/security/authentication")
echo "login: $code"
[ "$code" = "200" ] || { echo "login failed; is Domibus up on :$port?" >&2; exit 1; }

xsrf=$(awk '$6=="XSRF-TOKEN"{print $7}' "$jar" | tail -1)

code=$(curl -s -c "$jar" -b "$jar" -o "$work/pmode" -w "%{http_code}" \
  -H "X-XSRF-TOKEN: $xsrf" \
  -F "file=@${kit}/domibus/${pmode}" -F "description=starter kit ${pmode}" \
  "$base/pmode")
echo "PMode upload: $code $(head -c 200 "$work/pmode")"

user_json="[{\"userName\":\"${plugin_user}\",\"password\":\"${plugin_pass}\",\"authRoles\":\"ROLE_ADMIN\",\"authenticationType\":\"BASIC\",\"status\":\"NEW\",\"active\":true}]"
code=$(curl -s -c "$jar" -b "$jar" -o "$work/user" -w "%{http_code}" -X PUT \
  -H "X-XSRF-TOKEN: $xsrf" -H "Content-Type: application/json" \
  -d "$user_json" "$base/plugin/users")
echo "plugin user: $code $(head -c 200 "$work/user")"

curl -s -c "$jar" -b "$jar" -o "$work/users" "$base/plugin/users?authType=BASIC"
echo "plugin users now: $(grep -o '"userName":"[^"]*"' "$work/users" | tr '\n' ' ')"
