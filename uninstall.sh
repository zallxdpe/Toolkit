#!/system/bin/sh
# BloatKiller uninstall: pulihkan semua paket yang di-uninstall per-user (best effort).
# Overlay dir hilang otomatis bersama direktori modul -> APK /system kembali setelah reboot.
command -v ui_print >/dev/null 2>&1 || ui_print() { echo "$1"; }
BKDIR=/data/adb/bloatkiller
LOG=$BKDIR/removed.tsv

if [ -f "$LOG" ]; then
  while IFS="$(printf '\t')" read -r pkg method rel date; do
    [ -n "$pkg" ] || continue
    cmd package install-existing "$pkg" >/dev/null 2>&1 || true
  done < "$LOG"
fi

rm -f /data/adb/bloatkiller/daemon.pid
ui_print "- BloatKiller dihapus. Paket yang di-uninstall"
ui_print "  per-user sudah dicoba dipulihkan."
ui_print "- Paket yang dihapus via overlay /system"
ui_print "  kembali otomatis setelah reboot (folder"
ui_print "  overlay ikut terhapus bersama modul)."
