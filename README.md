# Toolkit — BloatKiller + PixelDown (modul Magisk all-in-one)

Satu modul, dua sub-modul:

1. **BloatKiller** — hapus bloatware/system APK Samsung **beneran hilang dari launcher** (bukan cuma `pm disable`), systemless, dengan backup/restore penuh.
2. **PixelDown** — pixelation visual game via hook GLES (Zygisk): PUBG, Free Fire, Mobile Legends + game custom, level 1–5, mode filter/texture. Bukan downscale layar.

> ⚠️ **DISCLAIMER**
> - Bloat: menghapus paket sistem yang salah bisa **bootloop**. Paket krusial diblokir otomatis, tapi tetap cek nama paket. Backup data dulu.
> - Pixel: modul **menyuntik proses game**. Ada risiko anti-cheat dan **banned**. Gunakan akun cadangan.
> - Gunakan dengan sadar. Semua /system asli **tidak pernah ditulis**; uninstall modul = semuanya kembali.

## Cara kerja (systemless)

### Bloat
| Metode | Efek | Restore |
|---|---|---|
| `pm uninstall -k --user 0` | instan, ikon hilang | `cmd package install-existing` |
| overlay `.replace` | folder APK di /system diganti folder kosong modul (magic mount) — hilang total setelah reboot | folder overlay dihapus otomatis saat restore/uninstall modul |

- Log permanen: `/data/adb/bloatkiller/removed.tsv` (di luar folder modul, tahan update).
- WebUI punya tombol **Pulihkan semua**.
- Blacklist 31 paket krusial (launcher, SystemUI, keyboard, dialer, GMS, WebView, provider, dll) + proteksi prefix.

### Pixel
- Zygisk module (`lib/<abi>/libpixel_down.so`, arm32 + arm64) membaca `/data/adb/modules/toolkit/config.prop` saat proses game jalan, lalu hook GLES.
- Config diatur lewat WebUI (tab **Pixel**), tersimpan & diverifikasi baca-ulang.

## WebUI

Buka dari Magisk app → Modules → Toolkit → WebUI.

- Jalur akses root berlapis: `ksu.exec` → `magisk.exec` (2 bentuk) → `WebUIX ($.exec / WebUIX.exec)` → helper daemon root (`busybox httpd 127.0.0.1:8083`, satu daemon untuk kedua CGI: `/cgi-bin/pd.cgi` + `/cgi-bin/bk`) → panel manual.
- Tab: **Pixel** (master switch, preset 3 game, custom game, level/mode), **Bloat** (daftar paket + hapus pm/overlay), **Preset** (55 preset Samsung OneUI + kategori + hapus massal aman), **Manual** (package name apa pun), **Pulihkan**, **Info**.
- Daemon bind **localhost saja**; CGI bloat pakai token acak 256-bit (`/data/adb/bloatkiller/token`, mode 600).

## Install

1. Flash `Toolkit-v1.0.0.zip` di Magisk app → Modules → Install from storage.
2. Reboot (wajib: overlay + daemon + Zygisk baru aktif).
3. Buka Magisk → Modules → Toolkit → WebUI.
4. Tes aman dulu: tab Bloat → hapus `Samsung Members` metode **pm** → pulihkan. Baru coba **overlay** + reboot.
5. Pixel: tab Pixel → pilih game → Simpan → **restart game** (bukan reboot HP).

## Kalau bootloop

Recovery (Volume Up + Power) → **Magisk → Modules → disable/uninstall Toolkit** → reboot. Paket overlay kembali otomatis (folder modul hilang); paket pm dipulihkan otomatis oleh `uninstall.sh`.

## Lisensi

GPL-3.0. Briefing teknis: `docs/DEVELOPER.md`.
