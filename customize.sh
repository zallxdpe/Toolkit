#!/system/bin/sh
SKIPUNZIP=0

ui_print "==================================="
ui_print "  Toolkit: BloatKiller + PixelDown"
ui_print "  hapus bloatware systemless +"
ui_print "  pixelation game (Zygisk GLES)"
ui_print "==================================="
ui_print "- Device: $(getprop ro.product.model) (Android $(getprop ro.build.version.release))"

# ---------- Zygisk (sub-modul Pixel) ----------
if [ "$ZYGISK_ENABLED" != "1" ]; then
  ui_print "  "
  ui_print "  ! PERINGATAN: Zygisk tidak aktif!"
  ui_print "  ! Fitur Pixel (pixelation game)"
  ui_print "  ! tidak akan jalan. Aktifkan Zygisk"
  ui_print "  ! di Magisk/KernelSU lalu reboot."
else
  ui_print "- Zygisk terdeteksi, fitur Pixel OK"
fi

# ---------- Bloat: data persisten ----------
ui_print "- Menyiapkan direktori data persisten..."
mkdir -p /data/adb/bloatkiller
[ -f /data/adb/bloatkiller/removed.tsv ] || touch /data/adb/bloatkiller/removed.tsv
[ -f /data/adb/bloatkiller/token ] || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > /data/adb/bloatkiller/token
chmod 600 /data/adb/bloatkiller/token
chmod 644 /data/adb/bloatkiller/removed.tsv

# ---------- Pixel: config default (jangan timpa config lama) ----------
if [ ! -f "$MODPATH/config.prop" ]; then
  cp -f "$MODPATH/config.prop.default" "$MODPATH/config.prop" 2>/dev/null
  ui_print "- Config Pixel default dibuat"
else
  ui_print "- Config Pixel lama dipertahankan"
  rm -f "$MODPATH/config.prop.default" 2>/dev/null
fi
chmod 644 "$MODPATH/config.prop" 2>/dev/null

# ---------- struktur overlay & izin ----------
mkdir -p "$MODPATH/system"
chmod -R 755 "$MODPATH/scripts" "$MODPATH/webroot/cgi-bin" 2>/dev/null
chmod 755 "$MODPATH/service.sh" 2>/dev/null
chmod 644 "$MODPATH/module.prop" "$MODPATH/presets/presets.tsv" "$MODPATH/scripts/bk_blacklist.txt" 2>/dev/null

ui_print ""
ui_print "  DISCLAIMER 1 (Bloat): menghapus paket"
ui_print "  sistem yang salah bisa bootloop."
ui_print "  Paket krusial diblokir otomatis."
ui_print "  Bootloop? Recovery -> Magisk ->"
ui_print "  Modules -> disable/uninstall Toolkit."
ui_print "  /system asli TIDAK disentuh;"
ui_print "  uninstall modul = semua kembali."
ui_print ""
ui_print "  DISCLAIMER 2 (Pixel): modul menyuntik"
ui_print "  proses game. Ada risiko anti-cheat"
ui_print "  dan BANNED. Gunakan akun cadangan."
ui_print ""
ui_print "- Selesai! Reboot, lalu buka WebUI:"
ui_print "  Magisk app -> Modules -> Toolkit"
ui_print "  -> WebUI. Tab Pixel & Bloat di sana."
