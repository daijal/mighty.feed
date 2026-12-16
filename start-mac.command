#!/bin/bash
# mighty_feed for Mac: double-click this file to start.
# The first time, macOS may refuse to open it: right-click it, choose Open, then Open again.
cd "$(dirname "$0")"
if command -v python3 >/dev/null 2>&1 && python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' 2>/dev/null; then
  python3 reader.py
else
  echo "mighty_feed needs Python 3. A box may ask to install developer tools: click Install,"
  echo "wait for it to finish, then double-click start-mac.command again."
  echo "Or install Python from https://www.python.org/downloads/"
  xcode-select --install 2>/dev/null || open "https://www.python.org/downloads/"
fi
read -n 1 -s -r -p "Press any key to close."
