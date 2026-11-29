#!/usr/bin/env bash
# SuperSearch store pictures: made-up screens (screens.py) rendered by headless Chromium at the Manta's
# 1920 x 2560, then composed into the hero and previews (compose.py).   bash build.sh OUTDIR
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:?usage: build.sh OUTDIR}"
work="$(mktemp -d)"
python3 -I "$here/screens.py" "$work"
for n in home words day pdf when; do
  chromium --headless=new --disable-gpu --user-data-dir="$work/profile" --allow-file-access-from-files --hide-scrollbars \
    --force-device-scale-factor=2 --window-size=960,1280 --screenshot="$work/$n.png" "file://$work/$n.html" >/dev/null 2>&1
done
uv run -q --with pillow==11.3.0 python -I "$here/compose.py" "$work" "$out"
echo "pictures in $out (screens kept in $work)"
