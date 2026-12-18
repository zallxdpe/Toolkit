/* Pixel Downgrader v2 - logika murni WebUI (testable via Node).
 * Semua fungsi di sini bebas DOM: dipakai index.html dan test/test-core.js.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.PDCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CFG_PATH = '/data/adb/modules/toolkit/config.prop';
  var PRESETS = [
    { pkg: 'com.tencent.igfit', name: 'PUBG Mobile' },
    { pkg: 'com.dts.freefireth', name: 'Free Fire' },
    { pkg: 'com.mobile.legends', name: 'Mobile Legends: Bang Bang' }
  ];
  var PKG_RE = /^[A-Za-z0-9._]+$/;         // bentuk package name yang diterima
  var LINE_RE = /^[A-Za-z0-9._#=-]*$/;     // karakter yang diizinkan di config
  var MAX_LINES = 200;

  function presetPkgs() {
    return PRESETS.map(function (p) { return p.pkg; });
  }

  /* Normalisasi balikan callback exec dari berbagai bentuk host:
   * - KernelSU: cb(errno, stdout, stderr)                [3 arg posisi]
   * - sebagian host: cb(JSON string)
   * - sebagian host: cb(stdout, stderr)                  [2 arg posisi, tanpa errno]
   * - WebUIX/promise: resolve({errno, stdout, stderr})
   * Return {errno:number, stdout:string, stderr:string}.
   * Heuristik: kalau tidak ada errno numerik, errno=0 kalau ada stdout
   * atau stderr kosong; errno=1 kalau hanya stderr berisi.
   */
  function normalizeExecArgs(args) {
    var errno = null, stdout = '', stderr = '', raws = [];
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (a === null || a === undefined) continue;
      if (typeof a === 'number') { if (errno === null) errno = a; continue; }
      if (typeof a === 'string') {
        raws.push(a);
        var obj = null, parsed = false;
        var t = a.trim();
        if (t.charAt(0) === '{') {
          try { obj = JSON.parse(t); parsed = true; } catch (e) { obj = null; }
        }
        if (parsed && obj && typeof obj === 'object') {
          if (obj.errno !== undefined && obj.errno !== null) errno = Number(obj.errno);
          else if (obj.code !== undefined && obj.code !== null) errno = Number(obj.code);
          if (obj.stdout !== undefined && obj.stdout !== null) stdout += String(obj.stdout);
          else if (obj.output !== undefined && obj.output !== null) stdout += String(obj.output);
          if (obj.stderr !== undefined && obj.stderr !== null) stderr += String(obj.stderr);
          else if (obj.err !== undefined && obj.err !== null) stderr += String(obj.err);
          else if (obj.error !== undefined && obj.error !== null) stderr += String(obj.error);
        } else if (!parsed) {
          // posisi: arg string ke-1 = stdout, ke-2 dst = stderr
          if (raws.length === 1) stdout += a;
          else stderr += (stderr ? ' ' : '') + a;
        }
        continue;
      }
      if (typeof a === 'object') {
        if (a.errno !== undefined && a.errno !== null) errno = Number(a.errno);
        else if (a.code !== undefined && a.code !== null) errno = Number(a.code);
        if (a.stdout !== undefined && a.stdout !== null) stdout += String(a.stdout);
        else if (a.output !== undefined && a.output !== null) stdout += String(a.output);
        if (a.stderr !== undefined && a.stderr !== null) stderr += String(a.stderr);
        else if (a.err !== undefined && a.err !== null) stderr += String(a.err);
        else if (a.error !== undefined && a.error !== null) stderr += String(a.error);
      }
    }
    if (errno === null) {
      // tidak ada errno numerik: sukses hanya jika ada output yang jelas
      if (!raws.length && !stdout && !stderr) errno = 1;          // host tidak mengirim apa pun
      else if (stderr && !stdout) errno = 1;                      // hanya pesan error
      else if (stdout) errno = 0;
      else errno = 0;                                             // sukses dengan output kosong
    }
    return { errno: errno, stdout: stdout, stderr: stderr };
  }

  /* Parse teks config.prop menjadi state UI.
   * Return { enabled:bool, pkgs:[{pkg,on,mode,level,preset}], error:null|string }
   * Key <pkg>= yang bukan preset -> paket custom.
   */
  function parseConfigText(text) {
    var state = { enabled: false, pkgs: [], error: null };
    if (typeof text !== 'string') { state.error = 'config kosong'; return state; }
    var byPkg = {};
    var order = [];
    var lines = text.split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var h = line.indexOf('#');
      if (h === 0) continue;
      var eq = line.indexOf('=');
      if (eq <= 0) continue;
      var key = line.slice(0, eq).trim();
      var val = line.slice(eq + 1).trim();
      if (!key) continue;
      if (key === 'enabled') {
        state.enabled = (val === '1');
        continue;
      }
      var m;
      if ((m = key.match(/^(.+)\.level$/))) {
        getPkg(m[1]).level = clampLevel(parseInt(val, 10));
        continue;
      }
      if ((m = key.match(/^(.+)\.mode$/))) {
        getPkg(m[1]).mode = (val === 'texture') ? 'texture' : 'filter';
        continue;
      }
      if (PKG_RE.test(key)) {
        getPkg(key).on = (val === '1');
        continue;
      }
      state.error = 'key tidak dikenal: ' + key;
    }
    function getPkg(pkg) {
      if (!byPkg[pkg]) {
        byPkg[pkg] = { pkg: pkg, on: false, mode: 'filter', level: 2,
                       preset: presetPkgs().indexOf(pkg) >= 0 };
        order.push(byPkg[pkg]);
      }
      return byPkg[pkg];
    }
    state.pkgs = order;
    return state;
  }

  function clampLevel(n) {
    if (isNaN(n)) return 2;
    if (n < 1) return 1;
    if (n > 5) return 5;
    return n;
  }

  /* State UI -> baris config. Urut: enabled, preset, custom. */
  function buildConfigLines(state) {
    var lines = ['enabled=' + (state.enabled ? 1 : 0)];
    var pkgs = state.pkgs || [];
    var presets = presetPkgs();
    var i, p;
    for (i = 0; i < pkgs.length; i++) {
      p = pkgs[i];
      if (presets.indexOf(p.pkg) >= 0) pushPkg(p);
    }
    for (i = 0; i < pkgs.length; i++) {
      p = pkgs[i];
      if (presets.indexOf(p.pkg) < 0) pushPkg(p);
    }
    function pushPkg(p) {
      lines.push(p.pkg + '=' + (p.on ? 1 : 0));
      lines.push(p.pkg + '.mode=' + (p.mode === 'texture' ? 'texture' : 'filter'));
      lines.push(p.pkg + '.level=' + clampLevel(p.level));
    }
    return lines;
  }

  /* Validasi sebelum ditulis: kunci injection via config.prop. */
  function validateConfigLines(lines) {
    if (!Array.isArray(lines) || lines.length === 0) return { ok: false, error: 'config kosong' };
    if (lines.length > MAX_LINES) return { ok: false, error: 'terlalu banyak baris (max ' + MAX_LINES + ')' };
    var seenEnabled = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (typeof line !== 'string' || !LINE_RE.test(line))
        return { ok: false, error: 'karakter tidak diizinkan di baris ' + (i + 1) };
      if (line.length > 300) return { ok: false, error: 'baris ' + (i + 1) + ' terlalu panjang' };
      if (line === '' || line.charAt(0) === '#') continue;
      var eq = line.indexOf('=');
      if (eq <= 0) return { ok: false, error: 'baris ' + (i + 1) + ' tidak mengandung =' };
      var key = line.slice(0, eq);
      if (!/^[A-Za-z0-9._]+$/.test(key))
        return { ok: false, error: 'key tidak valid: ' + key };
      if (key === 'enabled') {
        if (seenEnabled) return { ok: false, error: 'enabled duplikat' };
        seenEnabled = true;
        if (line !== 'enabled=0' && line !== 'enabled=1')
          return { ok: false, error: 'enabled harus 0 atau 1' };
      }
    }
    if (!seenEnabled) return { ok: false, error: 'baris enabled tidak ada' };
    return { ok: true, error: null };
  }

  /* Perintah shell untuk simpan via exec (dipakai ksu/magisk/webuix). */
  function saveCmdText(lines) {
    return "printf '%s\\n' " + lines.map(function (l) { return "'" + l + "'"; }).join(' ') +
           ' > ' + CFG_PATH + ' && chmod 644 ' + CFG_PATH;
  }

  /* Paket baru yang valid untuk ditambahkan sebagai custom. */
  function isValidNewPkg(pkg) {
    return typeof pkg === 'string' && PKG_RE.test(pkg) &&
           pkg.indexOf('..') < 0 &&
           presetPkgs().indexOf(pkg) < 0 &&
           pkg !== 'enabled' &&
           !/^(enabled|.*\.level|.*\.mode)$/.test(pkg);
  }

  return {
    CFG_PATH: CFG_PATH,
    PRESETS: PRESETS,
    PKG_RE: PKG_RE,
    normalizeExecArgs: normalizeExecArgs,
    parseConfigText: parseConfigText,
    buildConfigLines: buildConfigLines,
    validateConfigLines: validateConfigLines,
    saveCmdText: saveCmdText,
    isValidNewPkg: isValidNewPkg,
    clampLevel: clampLevel
  };
});
