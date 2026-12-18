# Toolkit — Briefing Developer

## Arsitektur

Satu modul Magisk `id=toolkit`, dua sub-modul logika yang tidak saling menimpa:

| Sub-modul | Penyimpanan | Boot path | WebUI |
|---|---|---|---|
| BloatKiller | `/data/adb/bloatkiller/` (log TSV + token, di luar folder modul → tahan update) | `service.sh` → `bk_applier.sh reapply_overlay` | tab Bloat/Preset/Manual/Pulihkan, CGI `/cgi-bin/bk` (auth token) |
| PixelDown | `$MODDIR/config.prop` (di folder modul; default dari `config.prop.default`) | Zygisk membaca config saat proses game start | tab Pixel, CGI `/cgi-bin/pd.cgi` (tanpa token, localhost only) |

`$MODDIR/config.prop` (pixel) dan `/data/adb/bloatkiller/*` (bloat) **tidak pernah sama** — tidak ada bentrok path.

## Alur boot (`service.sh`)

1. `bk_applier.sh reapply_overlay` — bangun ulang folder overlay `.replace` dari log persisten.
2. `pkill -f 127.0.0.1:8083` (bunuh helper lama dari boot/update sebelumnya).
3. Cari busybox (magisk/ksu/ap/busybox) → `busybox httpd -f -p 127.0.0.1:8083 -h $MODDIR/webroot`.
   Satu daemon melayani kedua CGI: `webroot/cgi-bin/pd.cgi` + `webroot/cgi-bin/bk`.

## Native (Zygisk)

- `jni/module.cpp`: `CONFIG_PATH = /data/adb/modules/toolkit/config.prop` — **path mengikuti id modul**; jika id diganti, path WAJIB ikut diganti dan `.so` di-rebuild.
- `jni/config.h`: parser header-only; dibagikan dengan test host (`tests/test_parse.cpp` via g++).
- Build: `scripts/build.sh` / CI `ndk-build` untuk `armeabi-v7a` + `arm64-v8a` → `lib/<abi>/libpixel_down.so`.
- Jika Zygisk tidak aktif: hanya fitur Pixel mati; Bloat tetap jalan.

## Jalur akses root WebUI (berlapis, urutan probe)

1. `window.ksu.exec(cmd, cb)`
2. `window.magisk.exec(cmd, cb)` dan bentuk terbalik `exec(cb, cmd)`
3. `window.WebUIX.exec(cmd, cb)` (callback) dan `window.$.exec(cmd, {})` (promise)
4. Helper daemon root `http://127.0.0.1:8083` — pixel via `/cgi-bin/pd.cgi?action=get|set|ping` (POST body utk set), bloat via `/cgi-bin/bk?action=...&t=<token>`
5. Panel manual (tab Info): `su -c "sh /data/adb/modules/toolkit/scripts/bk_applier.sh ..."` + paste token.

Normalisasi balikan callback: `PDCore.normalizeExecArgs` (errno posisi, JSON string, objek errno/code, promise resolve). Simpan config pixel **selalu diverifikasi baca-ulang** sebelum tampil "Tersimpan".

## Keamanan

- CGI bk: auth token (256-bit, chmod 600), regex paket `^[A-Za-z0-9._]{3,120}$` di CGI dan applier, CORS localhost.
- Applier: blacklist 31 paket + proteksi prefix (android, providers, inputmethod, webview, GMS, Knox, settings), tolak path overlay di luar `/system/app|priv-app` (exit 5), `BK_DRY_RUN=1` untuk uji.
- CGI pd: validasi baris config (charset, max 200 baris, key regex), tulis atomik `config.tmp.$$` → `mv`.

## Test & release

- `node tests/run.js` — 94 test: struktur, sintaks shell, statik WebUI, merger (path toolkit di pd-core/module.cpp), parser native (g++), applier dry-run, blacklist, preset, build zip, CI.
- `node tests/test-core.js` — logika pixel murni (`webroot/pd-core.js`, tanpa DOM).
- CI: NDK r27c → g++ parser test → node tests (build.sh dijalankan di dalam suite → ndk-build + zip) → verifikasi ELF dua ABI → artifact `Toolkit-v1.0.0.zip`.
- Release: zip di folder `release/` repo + mirror gofile + SHA256 (upload asset GitHub keblokir egress di lingkungan Today).

## Catatan eksekusi lingkungan Today

- Push via `gh api repos/.../contents` PUT (exec bit hilang → selalu panggil script dengan `sh`).
- `/tmp` sandbox bisa di-reset di tengah task → kerjakan di task dir, snapshot berkala.
- Folder kosong tidak ter-commit → `build.sh` buat `release/` sendiri (`mkdir -p`).
