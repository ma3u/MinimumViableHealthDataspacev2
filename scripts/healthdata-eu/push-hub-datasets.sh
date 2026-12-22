#!/usr/bin/env bash
# Send the hub's HealthDCAT-AP datasets through the starter kit's Connected
# Entity Dispatcher (our national contact point) to the central catalogue.
# Prints one line per dataset: id, the dispatcher's database id, its status.
#
#   NATIONAL_API_KEY=... scripts/healthdata-eu/push-hub-datasets.sh \
#     dataset:omop-cdm-v54-analytics dataset:synthea-fhir-r4-mvd
#
# NATIONAL_API_KEY is the kit's local X-API-Key of the Connected Entity
# Dispatcher (crossborder_gateway/docker-compose.yml). The central store sends
# every dataset to the Commission's validator on the acceptance environment,
# whatever disableValidation says here: send fictional data only.
set -euo pipefail

proxy="${NEO4J_PROXY_URL:-http://localhost:9090}"
national="${NATIONAL_DISPATCHER_URL:-http://localhost:6100/national-dispatcher}"
key="${NATIONAL_API_KEY:?set NATIONAL_API_KEY (kit crossborder_gateway/docker-compose.yml)}"
[ "$#" -gt 0 ] || { echo "usage: $0 <dataset id>..." >&2; exit 2; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

for id in "$@"; do
  enc=$(python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1], safe=""))' "$id")
  code=$(curl -s --max-time 30 -o "$work/ds.jsonld" -w "%{http_code}" \
    -H "Accept: application/ld+json" "$proxy/catalog/datasets/$enc")
  if [ "$code" != "200" ]; then
    printf "%s\tproxy answered %s\n" "$id" "$code"
    continue
  fi
  curl -s --max-time 60 -X POST -H "X-API-Key: $key" \
    -H "Content-Type: application/ld+json" --data-binary @"$work/ds.jsonld" \
    "$national/datasets?disableValidation=true" > "$work/answer.json"
  python3 -c '
import json, sys
d = json.load(open(sys.argv[2]))
print("%s\t%s\t%s" % (sys.argv[1], d.get("databaseId"), d.get("validationStatus")))
' "$id" "$work/answer.json"
done
