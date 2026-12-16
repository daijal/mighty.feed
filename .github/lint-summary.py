# SPDX-License-Identifier: MIT
"""Turn Android Lint's XML report into a readable summary on GitHub.

Each finding also becomes an annotation, so it shows next to the line on
the pull request. Usage: python3 lint-summary.py path/to/lint.xml
"""
import os
import sys
import xml.etree.ElementTree as ET  # nosec B405 - our own build's report, not outside input

path = sys.argv[1]
root_dir = os.environ.get("GITHUB_WORKSPACE", os.getcwd())
summary_file = os.environ.get("GITHUB_STEP_SUMMARY")


def out(line):
    if summary_file:
        with open(summary_file, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    else:
        print(line)


if not os.path.exists(path):
    out("⚠️ **Android Lint did not produce a report.** See the step above for what went wrong.")
    sys.exit(0)

issues = ET.parse(path).getroot().findall("issue")  # nosec B314
errors = [i for i in issues if i.get("severity") in ("Error", "Fatal")]
warnings = [i for i in issues if i not in errors]

for i in issues:
    loc = i.find("location")
    file = os.path.relpath(loc.get("file"), root_dir) if loc is not None else ""
    line = loc.get("line", "1") if loc is not None else "1"
    kind = "error" if i in errors else "warning"
    msg = i.get("message", "").replace("\n", " ")
    print(f"::{kind} file={file},line={line},title=Android Lint: {i.get('id')}::{msg}")

if not issues:
    out("✅ **Android Lint:** no problems found.")
else:
    icon = "❌" if errors else "✅"
    out(f"{icon} **Android Lint:** {len(errors)} error(s), {len(warnings)} warning(s). "
        "Warnings don't stop the build. The full report is in the run's downloads (android-lint-report).")
    out("")
    out("| Level | Check | Where | What |")
    out("|---|---|---|---|")
    for i in errors + warnings:
        loc = i.find("location")
        where = ""
        if loc is not None:
            where = os.path.relpath(loc.get("file"), root_dir).replace("android-app/android/", "")
            if loc.get("line"):
                where += ":" + loc.get("line")
        what = i.get("message", "").replace("|", "\\|").replace("\n", " ")
        out(f"| {i.get('severity')} | {i.get('id')} | `{where}` | {what} |")
