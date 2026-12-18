#!/system/bin/sh
# Pixel Downgrader v2 - CGI helper WebUI.
# Dijalankan busybox httpd (root, bind 127.0.0.1:8083) sebagai gerbang
# simpan/baca config untuk WebView yang tidak punya API exec (Magisk murni).
# Endpoint (http://127.0.0.1:8083/pd.cgi?action=<get|set|ping>):
#   get  -> keluarkan config.prop sebagai teks
#   set  -> body POST = teks config baru (divalidasi, ditulis atomik, lalu dibaca ulang)
#   ping -> "pong"
# Respons JSON: {"errno":0,"stdout":"...","stderr":""}

MODDIR=${0%/*}/..
CONFIG="$MODDIR/config.prop"
DEFAULT="$MODDIR/config.prop.default"

emit() { # errno stdout stderr
  printf '{"errno":%s,"stdout":"%s","stderr":"%s"}\n' "$1" \
    "$(printf '%s' "$2" | json_escape)" "$(printf '%s' "$3" | json_escape)"
}
# escape ke string JSON: backslash, kutip, newline, kontrol lain
json_escape() {
  awk 'BEGIN{ORS=""}
  NR>1 { printf "\\n" }
  { gsub(/\\/,"\\\\"); gsub(/"/,"\\\""); gsub(/\r/,"\\r");
    gsub(/[\000-\010\011\013\014\016-\037]/," "); print }'
}

printf 'Access-Control-Allow-Origin: *\r\n'
printf 'Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n'
printf 'Access-Control-Allow-Headers: *\r\n'
printf 'Content-Type: application/json\r\n\r\n'

case "$QUERY_STRING" in
  *action=ping*) ACTION=ping ;;
  *action=set*) ACTION=set ;;
  *action=get*) ACTION=get ;;
  *) ACTION="${PD_ACTION:-get}" ;;
esac

case "$ACTION" in
  ping)
    emit 0 "pong" ""
    ;;

  get)
    if [ -r "$CONFIG" ]; then
      emit 0 "$(cat "$CONFIG" 2>/dev/null)" ""
    elif [ -r "$DEFAULT" ]; then
      emit 0 "$(cat "$DEFAULT" 2>/dev/null)" ""
    else
      emit 1 "" "config.prop tidak ada"
    fi
    ;;

  set)
    TMP="$CONFIG.tmp.$$"
    LEN="${CONTENT_LENGTH:-0}"
    [ "$LEN" -le 0 ] && { emit 1 "" "body kosong"; rm -f "$TMP"; exit 0; }
    [ "$LEN" -gt 16384 ] && { emit 1 "" "config terlalu besar"; exit 0; }

    ok=1; count=0; why=""
    : > "$TMP"
    while IFS= read -r line; do
      count=$((count + 1))
      [ "$count" -gt 200 ] && { ok=0; why="terlalu banyak baris (max 200)"; break; }
      case "$line" in
        ""|\#*) continue ;;
      esac
      case "$line" in
        *[!A-Za-z0-9._#=-]*) ok=0; why="karakter tidak diizinkan di baris: $line"; break ;;
      esac
      case "$line" in
        *=*) ;;
        *) ok=0; why="baris tanpa '=': $line"; break ;;
      esac
      key=${line%%=*}
      case "$key" in
        ""|*[!A-Za-z0-9._]*) ok=0; why="key tidak valid: $key"; break ;;
      esac
      printf '%s\n' "$line" >> "$TMP" || { ok=0; why="gagal tulis tmp"; break; }
    done

    if [ "$ok" = "1" ]; then
      chmod 644 "$TMP" 2>/dev/null
      if mv -f "$TMP" "$CONFIG" 2>/dev/null; then
        chmod 644 "$CONFIG" 2>/dev/null
        emit 0 "$(cat "$CONFIG" 2>/dev/null)" ""
      else
        rm -f "$TMP"
        emit 1 "" "gagal mv config.tmp ke config.prop"
      fi
    else
      rm -f "$TMP"
      emit 1 "" "config ditolak: $why"
    fi
    ;;

  *)
    emit 1 "" "action tidak dikenal"
    ;;
esac
exit 0
