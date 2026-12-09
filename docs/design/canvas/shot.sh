#!/usr/bin/env bash
# Screenshot a screen: shot.sh <screen-id> <out.png> [theme] [extra hash params]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
id="$1"; out="$2"; theme="${3:-default}"; extra="${4:-}"
w=396; h=800
[[ "$theme" == compare ]] && w=1620
[[ "$extra" == *tall* ]] && h=${TALL_H:-1900}
[[ "$extra" == *board* ]] && { w=1060; h=${BOARD_H:-1600}; }
google-chrome --headless=new --disable-gpu --hide-scrollbars --window-size=$w,$h --virtual-time-budget=4000 \
  --screenshot="$out" "file://${CANVAS:-$here/../flashfits-design-canvas.html}#s=$id&theme=$theme&shot=1&$extra" >/dev/null 2>&1
echo "$out"
