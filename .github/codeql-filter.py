# SPDX-License-Identifier: MIT
"""Drop CodeQL findings in code we didn't write, before they are uploaded.

The Android app is built for the scanner, and that build includes Capacitor
(the library the app is made with), which lives in android-app/node_modules.
Its findings belong to Capacitor's own project, not to mighty_feed, and would
bury ours. Usage: python3 codeql-filter.py results-folder
"""
import glob
import json
import os
import sys

SKIP = ("android-app/node_modules/", "node_modules/")

for path in glob.glob(os.path.join(sys.argv[1], "*.sarif")):
    with open(path, encoding="utf-8") as f:
        sarif = json.load(f)
    kept = dropped = 0
    for run in sarif.get("runs", []):
        results = []
        for r in run.get("results", []):
            locs = r.get("locations") or [{}]
            uri = locs[0].get("physicalLocation", {}).get("artifactLocation", {}).get("uri", "")
            if uri.startswith(SKIP):
                dropped += 1
            else:
                results.append(r)
        kept += len(results)
        run["results"] = results
    with open(path, "w", encoding="utf-8") as f:
        json.dump(sarif, f)
    print(f"{os.path.basename(path)}: kept {kept} findings, left out {dropped} in library code")
