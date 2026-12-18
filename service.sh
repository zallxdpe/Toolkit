#!/system/bin/sh
# Toolkit service (boot late_start):
# 1) re-apply overlay bloat dari log persisten (tahan update modul)
# 2) SATU helper daemon root: busybox httpd 127.0.0.1:8083 -h webroot
#    melayani kedua CGI: /cgi-bin/pd.cgi (pixel config) + /cgi-bin/bk (bloat ops)
MODDIR=${0%/*}
LOGDIR=/data/adb/bloatkiller
mkdir -p "$LOGDIR"
echo "$(date) Toolkit service started" >> "$LOGDIR/boot.log"

# 1. overlay bloat
sh "$MODDIR/scripts/bk_applier.sh" reapply_overlay >/dev/null 2>&1
chmod 644 "$MODDIR/config.prop" 2>/dev/null
chmod 755 "$MODDIR/webroot/cgi-bin/pd.cgi" "$MODDIR/webroot/cgi-bin/bk" 2>/dev/null

# 2. daemon tunggal; matikan helper lama (port sama, dari boot/update sebelumnya)
pkill -f "127.0.0.1:8083" 2>/dev/null
sleep 1

BB=""
for c in /data/adb/magisk/busybox /data/adb/ksu/bin/busybox \
         /data/adb/ap/bin/busybox /data/adb/busybox busybox; do
  if [ -x "$c" ] || command -v "$c" >/dev/null 2>&1; then BB="$c"; break; fi
done
if [ -z "$BB" ]; then
  echo "$(date) busybox tidak ditemukan, daemon WebUI tidak jalan" >> "$LOGDIR/boot.log"
  exit 0
fi

nohup "$BB" httpd -f -p 127.0.0.1:8083 -h "$MODDIR/webroot" >/dev/null 2>&1 &
echo "$(date) daemon WebUI start (busybox=$BB, root=$MODDIR/webroot)" >> "$LOGDIR/boot.log"
exit 0
