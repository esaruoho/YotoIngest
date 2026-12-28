#!/bin/bash
# REPORT-CARD >> features/shippable-app.feature
# Fetches and builds what the shipped app carries inside: ffmpeg + ffprobe (LGPL build, with LAME) and Node. Result: ship/tools.
set -euo pipefail
cd "$(dirname "$0")"; HERE="$PWD"; W="$HERE/work"; OUT="$HERE/tools"
FF=9.1;   FF_SUM=1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
LAME=4.1; LAME_SUM=9e429838b6f7d222c1c8b13aba22adf51a3dbb5e85ef835a1a9dc3d17967bb11
NODE="${NODE_VERSION:-$(curl -fsS https://nodejs.org/dist/index.json | python3 -c "import json,sys; print(next(r['version'] for r in json.load(sys.stdin) if r['lts'] and r['version'].startswith('v24.')))")}"
export MACOSX_DEPLOYMENT_TARGET=15.0; unset LDFLAGS CPPFLAGS CFLAGS PKG_CONFIG_PATH
mkdir -p "$W/ffmpeg" "$W/lame" "$W/node" "$OUT/licenses"
get() { [ -f "$2" ] || curl -fsSL -o "$2" "$1"; echo "$3  $2" | shasum -a 256 -c -; }
get "https://ffmpeg.org/releases/ffmpeg-$FF.tar.xz" "$W/ffmpeg.tar.xz" $FF_SUM
get "https://downloads.sourceforge.net/project/lame/lame/$LAME/lame-$LAME.tar.gz" "$W/lame.tar.gz" $LAME_SUM
N="node-$NODE-darwin-arm64"
NODE_SUM="$(curl -fsS "https://nodejs.org/dist/$NODE/SHASUMS256.txt" | awk -v f="$N.tar.gz" '$2==f{print $1}')"
get "https://nodejs.org/dist/$NODE/$N.tar.gz" "$W/$N.tar.gz" "$NODE_SUM"
tar xf "$W/ffmpeg.tar.xz" -C "$W/ffmpeg" --strip-components 1; tar xf "$W/lame.tar.gz" -C "$W/lame" --strip-components 1
tar xf "$W/$N.tar.gz" -C "$W/node" --strip-components 1
( cd "$W/lame"; ./configure --prefix="$W/lib" --disable-shared --enable-static --disable-frontend --disable-decoder >/dev/null; make -j6 >/dev/null; make install >/dev/null )
( cd "$W/ffmpeg"; ./configure --prefix="$W/out" --disable-autodetect --disable-doc --disable-debug --disable-network --disable-ffplay --disable-devices --disable-hwaccels \
    --disable-encoders --enable-encoder=libmp3lame,pcm_s16le,pcm_f32le,pcm_s24le --enable-libmp3lame --extra-cflags="-I$W/lib/include" --extra-ldflags="-L$W/lib/lib" >"$W/configure.log"
  sed -i '' "s#$W#.#g" config.h config_components.h; rm -f fftools/*.o libavutil/utils.o lib*/version.o # no folder of this Mac in the result
  make -j6 >"$W/make.log" 2>&1 )
command cp "$W/ffmpeg/ffmpeg" "$W/ffmpeg/ffprobe" "$W/node/bin/node" "$OUT/"; strip -x "$OUT/ffmpeg" "$OUT/ffprobe"
command cp "$W/ffmpeg/COPYING.LGPLv2.1" "$OUT/licenses/ffmpeg-LGPL-2.1.txt"; command cp "$W/lame/COPYING" "$OUT/licenses/lame-LGPL.txt"; command cp "$W/node/LICENSE" "$OUT/licenses/node.txt"
"$OUT/ffmpeg" -hide_banner -buildconf > "$OUT/licenses/ffmpeg-build.txt" 2>&1
printf 'Source code:\nhttps://ffmpeg.org/releases/ffmpeg-%s.tar.xz\nhttps://downloads.sourceforge.net/project/lame/lame/%s/lame-%s.tar.gz\nBuilt unchanged, with the options in ffmpeg-build.txt.\n' $FF $LAME $LAME > "$OUT/licenses/sources.txt"
bash "$HERE/ytdlp.sh"
for f in ffmpeg ffprobe node; do echo "$f"; otool -L "$OUT/$f" | tail -n +2 | awk '{print "  "$1}'; done; "$OUT/node" --version; du -sh "$OUT"
