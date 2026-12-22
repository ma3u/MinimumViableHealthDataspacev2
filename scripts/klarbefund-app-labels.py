#!/usr/bin/env python3
# Copyright (c) 2026 Sopra Steria SE and others
#
# This program and the accompanying materials are made available under the
# terms of the Apache License, Version 2.0 which is available at
# https://www.apache.org/licenses/LICENSE-2.0.
#
# SPDX-License-Identifier: Apache-2.0

"""The labels of the Klarbefund app that this repository's guide may name.

The app lives in ma3u/relate-hackathon-team (apps/ios); its user guide lives
here. ui/__tests__/unit/docs/klarbefund-wallet-guide.test.ts checks that the
guide names only labels the app has, against the list this script writes:
every English string literal in the Swift sources that has a German
translation. Run it when the guide names a new label:

    scripts/klarbefund-app-labels.py <checkout of relate-hackathon-team>
"""
import json
import re
import subprocess
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "ui/__tests__/fixtures/klarbefund-app-labels.json"

if len(sys.argv) != 2:
    sys.exit(__doc__)
checkout = Path(sys.argv[1])
sources = checkout / "apps/ios/Sources"
swift = "\n".join(
    re.sub(r"(^|[^:\"'`\\])//.*$", r"\1", re.sub(r"/\*[\s\S]*?\*/", " ", f.read_text(encoding="utf-8")), flags=re.M)
    for f in sorted(sources.rglob("*.swift")))
german = (sources / "MeinBefund/de.lproj/Localizable.strings").read_text(encoding="utf-8")
labels = sorted({k for k in re.findall(r'^"((?:[^"\\]|\\.)*)"\s*=', german, re.M) if f'"{k}"' in swift})
if not labels:
    sys.exit(f"no label found under {sources}")
commit = subprocess.check_output(["git", "-C", str(checkout), "rev-parse", "HEAD"], text=True).strip()
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(
    {"source": "ma3u/relate-hackathon-team apps/ios", "commit": commit,
     "labels": [json.loads(f'"{k}"') for k in labels]}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
print(f"{len(labels)} labels from {commit[:8]}")
