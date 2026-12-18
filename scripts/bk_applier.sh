#!/system/bin/sh
# ============================================================
# BloatKiller applier - mesin hapus/restore bloatware systemless
#
# Metode:
#   pm      : pm uninstall -k --user 0 <pkg>  (instan, restore: cmd package install-existing)
#   overlay : folder APK di /system diganti folder kosong modul via file .replace
#             (efektif setelah reboot; /system asli tidak pernah ditulis)
#
# Log: TSV  pkg \t method \t overlay_rel \t epoch
# Mode uji: BK_DRY_RUN=1 (cetak perintah saja), BK_MOCK_PM_PATH (mock hasil "pm path")
# ============================================================

BKDIR="${BK_BKDIR:-/data/adb/bloatkiller}"
MODDIR="${BK_MODDIR:-/data/adb/modules/bloatkiller}"
LOG="${BK_LOG:-$BKDIR/removed.tsv}"
BLACKLIST="${BK_BLACKLIST:-$MODDIR/scripts/bk_blacklist.txt}"

log() { echo "bk: $*" >&2; }

# ---------- validasi ----------
valid_pkg() {
  echo "$1" | grep -qE '^[A-Za-z0-9._]{3,120}$'
}

# prefix wajib-dilindungi (tidak bisa dinyalahkan lewat blacklist file)
is_protected() {
  pkg="$1"
  case "$pkg" in
    android|com.android.providers.*|com.samsung.android.providers.*|\
    com.android.inputmethod.*|com.google.android.gms*|com.android.webview*|\
    com.samsung.android.knox.*|com.android.settings.*)
      return 0 ;;
  esac
  [ -f "$BLACKLIST" ] && grep -qxF "$pkg" "$BLACKLIST"
}

# ---------- overlay path ----------
# dari /system/app/Foo/Foo.apk -> rel dir "app/Foo"; hanya partisi /system
overlay_rel_of() {
  p="$1"
  case "$p" in
    /system/*) rel="${p#/system/}" ;;
    *) return 1 ;;
  esac
  dir=$(dirname "$rel")
  case "$dir" in
    app/*|priv-app/*) echo "$dir" ;;
    *) return 1 ;;
  esac
}

pm_path_of() {
  if [ -n "$BK_MOCK_PM_PATH" ]; then printf '%s' "$BK_MOCK_PM_PATH"; return 0; fi
  pm path "$1" 2>/dev/null | sed -n 's/^package://p' | head -n 1
}

# ---------- log ----------
log_add() { # pkg method overlay_rel
  touch "$LOG" 2>/dev/null || { mkdir -p "$BKDIR"; touch "$LOG"; }
  grep -q "^$1$(printf '\t')" "$LOG" 2>/dev/null && return 0
  printf '%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$(date +%s)" >> "$LOG"
}

log_remove() {
  [ -f "$LOG" ] || return 0
  tmp="$LOG.tmp.$$"
  grep -v "^$1$(printf '\t')" "$LOG" > "$tmp" 2>/dev/null || true
  mv "$tmp" "$LOG"
}

log_field_for() { # pkg -> "method<TAB>rel"
  [ -f "$LOG" ] || return 1
  line=$(grep "^$1$(printf '\t')" "$LOG" | head -n 1)
  [ -n "$line" ] || return 1
  echo "$line" | cut -f2,3
}

# ---------- eksekusi ----------
run() { # jalankan perintah, atau cetak saat dry-run
  if [ "$BK_DRY_RUN" = "1" ]; then
    echo "DRY-RUN: $*"
  else
    eval "$@"
  fi
}

cmd_delete_pm() { # $1 pkg
  run "pm uninstall -k --user 0 '$1'"
}

cmd_delete_overlay() { # $1 rel
  run "mkdir -p '$MODDIR/system/$1' && touch '$MODDIR/system/$1/.replace'"
}

cmd_restore_overlay() { # $1 rel
  run "rm -rf '$MODDIR/system/$1'"
}

cmd_restore_pm() { # $1 pkg
  run "cmd package install-existing '$1'"
}

# ---------- aksi ----------
do_delete() { # $1 method, $2 pkg
  method="$1"; pkg="$2"
  valid_pkg "$pkg" || { log "pkg tidak valid: $pkg"; return 2; }
  if is_protected "$pkg"; then
    log "DITOLAK: '$pkg' ada di daftar paket krusial."
    return 3
  fi
  case "$method" in
    pm)
      cmd_delete_pm "$pkg" || return 1
      log_add "$pkg" pm "" "$(date +%s)"
      ;;
    overlay)
      p=$(pm_path_of "$pkg")
      [ -n "$p" ] || { log "path paket tidak ketemu: $pkg"; return 4; }
      rel=$(overlay_rel_of "$p") || {
        log "overlay hanya mendukung APK di /system/app atau /system/priv-app (path: $p). Pakai metode pm."
        return 5
      }
      cmd_delete_overlay "$rel" || return 1
      # pm uninstall juga langsung, biarkan hilang instan dari launcher
      cmd_delete_pm "$pkg" || true
      log_add "$pkg" overlay "$rel" "$(date +%s)"
      ;;
    *)
      log "metode tidak dikenal: $method"; return 2 ;;
  esac
  return 0
}

do_restore() { # $1 pkg
  pkg="$1"
  valid_pkg "$pkg" || { log "pkg tidak valid: $pkg"; return 2; }
  fields=$(log_field_for "$pkg") || {
    # tidak ada di log: coba restore pm best-effort
    cmd_restore_pm "$pkg" || true
    return 0
  }
  method=$(echo "$fields" | cut -f1)
  rel=$(echo "$fields" | cut -f2)
  if [ "$method" = "overlay" ] && [ -n "$rel" ]; then
    cmd_restore_overlay "$rel" || return 1
  fi
  cmd_restore_pm "$pkg" || true
  log_remove "$pkg"
  return 0
}

do_restore_all() {
  [ -f "$LOG" ] || return 0
  failed=0
  while IFS="$(printf '\t')" read -r pkg method rel ts; do
    [ -n "$pkg" ] || continue
    do_restore "$pkg" || failed=$((failed+1))
  done < "$LOG"
  return $failed
}

do_reapply_overlay() {
  [ -f "$LOG" ] || return 0
  while IFS="$(printf '\t')" read -r pkg method rel ts; do
    [ "$method" = "overlay" ] || continue
    [ -n "$rel" ] || continue
    cmd_delete_overlay "$rel" 2>/dev/null || true
  done < "$LOG"
}

# ---------- CLI ----------
cmd="${1:-help}"
case "$cmd" in
  delete)    shift; do_delete "$@" ;;
  restore)   shift; do_restore "$1" ;;
  restore_all) do_restore_all ;;
  reapply_overlay) do_reapply_overlay ;;
  protected) shift; if is_protected "$1"; then exit 0; else exit 1; fi ;;
  check)     shift; valid_pkg "$1" && exit 0 || exit 1 ;;
  help|*)
    cat <<USAGE
Usage: bk_applier.sh <command>
  delete <pm|overlay> <pkg>   hapus paket
  restore <pkg>               pulihkan paket
  restore_all                 pulihkan semua (dari log)
  reapply_overlay             buat ulang overlay dir dari log
  protected <pkg>             exit 0 jika paket krusial
  check <pkg>                 validasi nama paket
USAGE
    ;;
esac
