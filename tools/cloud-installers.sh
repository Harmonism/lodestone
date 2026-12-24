#!/usr/bin/env bash
# cloud-installers.sh: the Windows and Linux installers, built on a Linux machine
# from the tree the Mac release was built from. Three steps, run in order:
#
#   pack    in the working folder, after release.sh --desktop: refuses a tree that is not
#           the tagged one, then writes in-* (240 MB each) to desktop/dist/_cloud-build/<version>/
#   build   on the Linux machine: build <folder of in-*> <folder for out-*>
#           installs Wine if missing, builds the three installers, checks what they
#           carry, starts the Linux app, writes out-* (20 MB each) and SHA256SUMS
#   join    in the working folder, with out-* and SHA256SUMS beside in-*: checks each
#           installer and puts it in desktop/release/ only when its SHA-256 matches
#
# Allow about 15 minutes for build: run it in the background and read its log.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(dirname "$HERE")"
die() { printf '✘ %s\n' "$*" >&2; exit 1; }
version() { sed -nE 's/^ *"version": *"([^"]+)".*/\1/p' "$1" | head -1; }
sha() { sha256sum "$1" | cut -d' ' -f1; }

pack() {
  cd "$ROOT"
  V="$(version desktop/package.json)"; PUB=../lodestone-public; D="desktop/dist/_cloud-build/$V"
  git -C "$PUB" rev-parse -q --verify "refs/tags/desktop-v$V" >/dev/null || die "desktop-v$V is not tagged: run release.sh --desktop first."
  for f in app/js app/index.html app/sw.js app/styles.css desktop/src desktop/package.json desktop/package-lock.json; do
    diff -rq -x .DS_Store "$f" "$PUB/$f" >/dev/null || die "$f is not what was published: bump the version and release again."
  done
  git -C "$PUB" diff --quiet "desktop-v$V" -- app desktop ":!desktop/README.md" || die "the published copy has moved on from desktop-v$V."
  python3 - <<'PY' || die "desktop/build-res/ does not hold the latest English library: run the Mac build first."
import json, sys
sys.exit(json.load(open(".site-packs/index.json"))["packs"]["en"]["sha256"] != json.load(open("desktop/build-res/site-en.json"))["sha256"])
PY
  mkdir -p "$D"
  tar cf - --exclude=.DS_Store app desktop/{src,build,build-res,package.json,package-lock.json} \
    desktop/engines/{linux-x64-vulkan,win32-x64-vulkan}{,.sha256} tools/cloud-installers.sh | split -b 240M -d - "$D/in-"
  (cd "$D" && sha256sum in-?? > IN-SHA256SUMS && ls -l)
  echo "✔ packed $V in $D"
}

wine_ready() {
  if ! command -v wine >/dev/null || ! command -v xvfb-run >/dev/null; then
    # WineHQ's build, 64- and 32-bit: Ubuntu's own crashes at the NSIS step.
    . /etc/os-release
    dpkg --add-architecture i386; mkdir -pm755 /etc/apt/keyrings
    curl -fsSL https://dl.winehq.org/wine-builds/winehq.key -o /etc/apt/keyrings/winehq-archive.key
    curl -fsSL "https://dl.winehq.org/wine-builds/ubuntu/dists/$VERSION_CODENAME/winehq-$VERSION_CODENAME.sources" -o "/etc/apt/sources.list.d/winehq-$VERSION_CODENAME.sources"
    apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --install-recommends winehq-stable xvfb >/dev/null
  fi
  # Without the overrides Wine opens an "install Mono" dialog and waits for ever.
  export WINEDEBUG=-all WINEDLLOVERRIDES="mscoree=;mshtml=" WINEPREFIX="$WORK/wine"
  timeout 300 xvfb-run -a wineboot -i >/dev/null 2>&1 || die "Wine did not start within five minutes."
  [ -f "$WINEPREFIX/drive_c/windows/syswow64/cmd.exe" ] || die "Wine has no 32-bit side: install wine-stable-i386."
}

build() {
  IN="$(cd "${1:?folder of in-*}" && pwd)"; mkdir -p "${2:?folder for out-*}"; OUT="$(cd "$2" && pwd)"
  WORK="$(mktemp -d "${TMPDIR:-/tmp}/lodestone-installers-XXXX")"
  (cd "$IN" && sha256sum -c --quiet IN-SHA256SUMS) || die "the packed tree did not arrive whole."
  cat "$IN"/in-?? | tar xf - -C "$WORK"; cd "$WORK/desktop"; V="$(version package.json)"
  for p in linux-x64-vulkan win32-x64-vulkan; do (cd "engines/$p" && sha256sum -c --quiet "../$p.sha256") || die "engine $p is damaged."; done
  echo "· $V: npm ci"; npm ci --no-audit --no-fund >"$WORK/npm.log" 2>&1 || die "npm ci failed: $WORK/npm.log"
  echo "· Linux"; npx electron-builder --linux AppImage deb --x64 --publish never >"$WORK/linux.log" 2>&1 || die "Linux build failed: $WORK/linux.log"
  echo "· Wine"; wine_ready
  echo "· Windows"; timeout 1200 xvfb-run -a npx electron-builder --win nsis --x64 --publish never >"$WORK/win.log" 2>&1 || die "Windows build failed: $WORK/win.log"
  for r in dist/linux-unpacked/resources dist/win-unpacked/resources; do
    cmp "$r/web/sw.js" ../app/sw.js && cmp "$r/web/corpus/corpus.json" ../app/corpus/corpus.json && cmp "$r/site/site-en.tar.gz" build-res/site-en.tar.gz || die "$r does not carry the packed app, corpus and library."
  done
  # The unpacked Linux app must open Lodestone's page.
  HOME="$WORK/home" timeout 60 xvfb-run -a dist/linux-unpacked/lodestone --no-sandbox --remote-debugging-port=9377 >"$WORK/run.log" 2>&1 & 
  opened=0; for _ in $(seq 25); do sleep 2; curl -s localhost:9377/json 2>/dev/null | grep -q '127.0.0.1:[0-9]*/lodestone-app/\|launcher.html' && { opened=1; break; }; done
  [ "$opened" = 1 ] || die "the Linux app did not open: $WORK/run.log"
  rm -f "$OUT"/out-* "$OUT/SHA256SUMS"
  for s in linux-x86_64.AppImage linux-amd64.deb windows-setup.exe; do
    f="Lodestone-$V-$s"; [ "$(stat -c %s "dist/$f")" -gt 200000000 ] || die "$f is only a stub."
    (cd dist && sha256sum "$f") >> "$OUT/SHA256SUMS"; split -b 20M -d "dist/$f" "$OUT/out-${s##*.}-"
  done
  cat "$OUT/SHA256SUMS"; echo "✔ built $V: $(ls "$OUT"/out-* | wc -l) parts in $OUT"
}

join() {
  cd "$ROOT/desktop"; V="$(version package.json)"; D="dist/_cloud-build/$V"; n=0; mkdir -p release
  while read -r want f; do
    case "$f" in "Lodestone-$V-"*) ;; *) die "$f is not $V." ;; esac
    cat "$D/out-${f##*.}-"?? > "$D/$f"
    [ "$(sha "$D/$f")" = "$want" ] || die "$f did not arrive whole: copy its out-${f##*.}-* parts again."
    chmod +x "$D/$f"; mv "$D/$f" "release/$f"; echo "✔ release/$f"; n=$((n + 1))
  done < "$D/SHA256SUMS"
  [ "$n" = 3 ] || die "$n installers of 3."
}

case "${1:-}" in pack|build|join) c="$1"; shift; "$c" "$@" ;; *) sed -n '2,16p' "$0"; exit 1 ;; esac
