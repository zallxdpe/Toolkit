#!/usr/bin/env bash
# Build Toolkit (BloatKiller + PixelDown): optional ndk-build, lalu paket zip.
# Tanpa NDK & tanpa prebuilt/lib: zip tetap dibuat (untuk tes CI/lokal), tanpa lib/.
set -eu
ROOT="$(cd "$(dirname "$0")" && pwd)"
STAGE="$ROOT/build/module"
ZIP="$ROOT/release"
VER="v1.0.0"

rm -rf "$ROOT/build/obj" "$STAGE"
mkdir -p "$STAGE" "$ZIP"

# lib .so: build via NDK kalau ada, atau pakai prebuilt/lib
if [ -n "${NDK_DIR:-}" ] && [ -x "${NDK_DIR}/ndk-build" ]; then
  echo "==> ndk-build (armeabi-v7a + arm64-v8a)"
  (cd "$ROOT/jni" && "$NDK_DIR/ndk-build" NDK_PROJECT_PATH="$ROOT/build" \
    APP_BUILD_SCRIPT="$ROOT/jni/Android.mk" NDK_APPLICATION_MK="$ROOT/jni/Application.mk")
  mkdir -p "$STAGE/lib"
  for abi in armeabi-v7a arm64-v8a; do
    mkdir -p "$STAGE/lib/$abi"
    cp "$ROOT/build/libs/$abi/libpixel_down.so" "$STAGE/lib/$abi/"
  done
elif [ -d "$ROOT/prebuilt/lib" ]; then
  echo "==> pakai prebuilt lib"
  cp -r "$ROOT/prebuilt/lib" "$STAGE/lib"
else
  echo "==> TANPA lib .so (NDK/prebuilt tidak ada) - zip untuk tes saja"
fi

cp "$ROOT/module.prop" "$ROOT/customize.sh" "$ROOT/service.sh" \
   "$ROOT/uninstall.sh" "$ROOT/config.prop.default" "$STAGE/"
cp -r "$ROOT/scripts" "$ROOT/webroot" "$ROOT/presets" "$STAGE/"

chmod -R u+rwX,go+rX "$STAGE"
rm -f "$ZIP"/Toolkit-*.zip
(cd "$STAGE" && zip -q -r -X "$ZIP/Toolkit-$VER.zip" .)
echo "OK: release/Toolkit-$VER.zip"
ls -la "$ZIP"
