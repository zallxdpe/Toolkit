/* Toolkit WebUI - modul gabungan BloatKiller + PixelDown.
   Jalur akses root berlapis (pola terbukti):
   ksu.exec -> magisk.exec (2 bentuk) -> WebUIX $.exec -> helper daemon root
   (busybox httpd 127.0.0.1:8083: /cgi-bin/pd.cgi + /cgi-bin/bk) -> panel manual */
(function () {
  'use strict';

  var C = window.PDCore;                      // logika pixel murni (testable)
  var MODDIR = '/data/adb/modules/toolkit';
  var BKDIR = '/data/adb/bloatkiller';
  var BK_API = 'http://127.0.0.1:8083/cgi-bin/bk';
  var PD_API = 'http://127.0.0.1:8083/cgi-bin/pd.cgi';

  var STATE = {
    layer: null,          // {name, call} layer exec aktif
    daemonOk: false,      // helper daemon hidup
    token: null,          // token CGI bloat
    busy: false,
    // bloat
    packages: [], removed: [], blacklist: [],
    query: '', presetQuery: '', presetCat: '',
    // pixel
    pdState: { enabled: true, pkgs: [] }
  };

  // ---------- util ----------
  function $(id) { return document.getElementById(id); }
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toast._to);
    toast._to = setTimeout(function () { t.classList.add('hidden'); }, 3500);
  }
  function row(parent, className) {
    var d = document.createElement('div');
    d.className = className;
    parent.appendChild(d);
    return d;
  }
  function confirmModal(title, text, cb) {
    $('modal-title').textContent = title;
    $('modal-text').textContent = text;
    $('modal').classList.remove('hidden');
    $('modal-ok').onclick = function () { $('modal').classList.add('hidden'); cb(true); };
    $('modal-cancel').onclick = function () { $('modal').classList.add('hidden'); cb(false); };
  }

  // ---------- exec layers (bersama dua sub-modul) ----------
  function probeLayer(name, call) {
    return new Promise(function (resolve) {
      var done = false;
      var to = setTimeout(function () { if (!done) { done = true; resolve(false); } }, 6000);
      try {
        call('echo __BK_OK__ && id -u', function () {
          if (done) return;
          done = true;
          clearTimeout(to);
          var res = C.normalizeExecArgs(Array.prototype.slice.call(arguments));
          resolve(res.errno === 0 && res.stdout.indexOf('__BK_OK__') !== -1);
        });
      } catch (e) {
        if (!done) { done = true; clearTimeout(to); resolve(false); }
      }
    });
  }
  var LAYERS = [];
  (function () {
    if (window.ksu && typeof window.ksu.exec === 'function')
      LAYERS.push({ name: 'ksu.exec', call: function (c, cb) { window.ksu.exec(c, cb); } });
    if (window.magisk && typeof window.magisk.exec === 'function') {
      LAYERS.push({ name: 'magisk.exec', call: function (c, cb) { window.magisk.exec(c, cb); } });
      LAYERS.push({ name: 'magisk.exec(rev)', call: function (c, cb) { window.magisk.exec(cb, c); } });
    }
    if (window.WebUIX && typeof window.WebUIX.exec === 'function')
      LAYERS.push({ name: 'WebUIX.exec', call: function (c, cb) { window.WebUIX.exec(c, cb); } });
    if (window.$ && typeof window.$.exec === 'function')
      LAYERS.push({ name: 'WebUIX', call: function (c, cb) {
        window.$.exec(c, {}).then(function (r) { cb(r); }, function (e) { cb({ errno: 1, stderr: String(e) }); });
      } });
  })();

  function rawExec(cmd) {
    return new Promise(function (resolve) {
      var done = false;
      var to = setTimeout(function () { if (!done) { done = true; resolve({ errno: 1, stdout: '', stderr: 'timeout' }); } }, 30000);
      try {
        STATE.layer.call(cmd, function () {
          if (done) return;
          done = true;
          clearTimeout(to);
          resolve(C.normalizeExecArgs(Array.prototype.slice.call(arguments)));
        });
      } catch (e) {
        if (!done) { done = true; clearTimeout(to); resolve({ errno: 1, stdout: '', stderr: String(e) }); }
      }
    });
  }
  async function exec(cmd) {
    if (!STATE.layer) return { errno: 1, stdout: '', stderr: 'tidak ada layer exec' };
    var r = await rawExec(cmd);
    if (r.errno !== 0 && STATE.layer.name.indexOf('su') !== 0) {
      var r2 = await rawExec("su -c '" + cmd.replace(/'/g, "'\\''") + "'");
      if (r2.errno === 0) return r2;
    }
    return r;
  }

  // ---------- daemon helpers ----------
  async function pdFetch(action, body) {
    var ctl = new AbortController();
    var to = setTimeout(function () { ctl.abort(); }, 5000);
    try {
      var opt = { method: body ? 'POST' : 'GET', cache: 'no-store', signal: ctl.signal,
                  headers: { 'Content-Type': 'text/plain' } };
      if (body) opt.body = body;
      var res = await fetch(PD_API + '?action=' + action, opt);
      var txt = await res.text();
      var j = null;
      try { j = JSON.parse(txt); } catch (e) { j = null; }
      if (j && typeof j.errno === 'number') return j;
      return { errno: 1, stdout: '', stderr: 'respons daemon tidak dipahami' };
    } catch (e) {
      return { errno: 1, stdout: '', stderr: 'daemon tidak terjangkau' };
    } finally { clearTimeout(to); }
  }
  async function pingDaemon() {
    var r = await pdFetch('ping');
    return r.errno === 0 && (r.stdout || '').indexOf('pong') >= 0;
  }
  async function bkApi(params) {
    params.t = STATE.token;
    var qs = Object.keys(params).map(function (k) {
      return k + '=' + encodeURIComponent(params[k]);
    }).join('&');
    var r = await fetch(BK_API + '?' + qs, { cache: 'no-store' });
    return r.json();
  }

  // ---------- init root akses ----------
  async function initRoot() {
    for (var i = 0; i < LAYERS.length; i++) {
      STATE.layer = { name: LAYERS[i].name, call: LAYERS[i].call };
      var ok = await probeLayer(LAYERS[i].name, LAYERS[i].call);
      if (ok) return true;
    }
    STATE.layer = null;
    return false;
  }

  // ============================================================
  // SUB-MODUL PIXEL (PixelDown)
  // ============================================================
  function cardFor(p, isCustom) {
    var safe = p.pkg.replace(/[^A-Za-z0-9._]/g, '');
    var card = document.createElement('div');
    card.className = 'pcard';
    card.id = 'pd-card-' + safe;
    card.innerHTML =
      '<h2></h2> <button class="del">Hapus</button> <div class="pkg"></div><div class="prow"><label>Aktif</label><label class="switch"><input type="checkbox"><span class="sl"></span></label></div><div class="prow"><label>Mode</label><select class="psel"><option value="filter">Filter (aman, efisien)</option><option value="texture">Texture (agresif, pixel kuat)</option></select></div><div class="prow"><label>Level burik</label><input type="range" min="1" max="5" value="2"><span class="lvl">2</span></div>';
    card.querySelector('h2').textContent = p.name || p.pkg;
    card.querySelector('.pkg').textContent = p.pkg;
    var del = card.querySelector('.del');
    del.style.display = isCustom ? '' : 'none';
    del.onclick = function () {
      STATE.pdState.pkgs = STATE.pdState.pkgs.filter(function (x) { return x.pkg !== p.pkg; });
      renderPD();
    };
    card.querySelector('input[type=checkbox]').onchange = function (e) { p.on = e.target.checked; };
    var sel = card.querySelector('select');
    sel.onchange = function (e) { p.mode = e.target.value; };
    var rng = card.querySelector('input[type=range]');
    rng.oninput = function (e) {
      p.level = C.clampLevel(parseInt(e.target.value, 10));
      card.querySelector('.lvl').textContent = e.target.value;
    };
    card._sync = function () {
      card.querySelector('input[type=checkbox]').checked = !!p.on;
      sel.value = p.mode === 'texture' ? 'texture' : 'filter';
      rng.value = p.level;
      card.querySelector('.lvl').textContent = String(p.level);
    };
    card._sync();
    return card;
  }
  function renderPD() {
    var pre = $('preset-cards'), cus = $('custom-cards');
    pre.innerHTML = ''; cus.innerHTML = '';
    for (var i = 0; i < STATE.pdState.pkgs.length; i++) {
      var p = STATE.pdState.pkgs[i];
      var el = cardFor(p, !p.preset);
      (p.preset ? pre : cus).appendChild(el);
    }
  }
  function applyParsed(parsed) {
    STATE.pdState.enabled = parsed.enabled;
    STATE.pdState.pkgs = [];
    for (var i = 0; i < C.PRESETS.length; i++) {
      var pr = C.PRESETS[i];
      var found = null;
      for (var j = 0; j < parsed.pkgs.length; j++) if (parsed.pkgs[j].pkg === pr.pkg) found = parsed.pkgs[j];
      STATE.pdState.pkgs.push({ pkg: pr.pkg, name: pr.name, on: found ? found.on : false,
        mode: found ? found.mode : 'filter', level: found ? found.level : 2, preset: true });
    }
    for (var k = 0; k < parsed.pkgs.length; k++) {
      var p2 = parsed.pkgs[k];
      if (!p2.preset) STATE.pdState.pkgs.push({ pkg: p2.pkg, on: p2.on, mode: p2.mode, level: p2.level, preset: false });
    }
    renderPD();
  }
  function showPdManual(msg) {
    $('pd-manual').style.display = 'block';
    $('pd-manualmsg').textContent = msg || '';
  }
  async function pdReadConfig() {
    if (STATE.daemonOk) {
      var r = await pdFetch('get');
      if (r.errno === 0) return { errno: 0, stdout: r.stdout };
    }
    var r2 = await exec('cat ' + C.CFG_PATH);
    return { errno: r2.errno, stdout: r2.stdout, stderr: r2.stderr };
  }
  async function pdSaveConfig(lines) {
    var errs = [];
    if (STATE.daemonOk) {
      var r = await pdFetch('set', lines.join('\n') + '\n');
      if (r.errno === 0) return { ok: true, via: 'daemon' };
      errs.push('daemon: ' + (r.stderr || '?'));
    }
    var cmd = C.saveCmdText(lines);
    var r2 = await exec(cmd);
    if (r2.errno === 0) return { ok: true, via: 'shell' };
    errs.push('shell: ' + (r2.stderr || '?'));
    return { ok: false, stderr: errs.join(' | ') };
  }
  async function pdLoad() {
    var st = $('pd-status');
    st.className = '';
    st.textContent = 'Membaca config...';
    var r = await pdReadConfig();
    if (r.errno !== 0) {
      st.textContent = 'Gagal baca config: ' + (r.stderr || JSON.stringify(r));
      st.className = 'err';
      showPdManual('Jalankan manual lewat terminal root (adb shell / Termux).');
      $('pd-cfgtext').value = C.buildConfigLines(STATE.pdState).join('\n');
      return;
    }
    var parsed = C.parseConfigText(r.stdout || '');
    if (parsed.error) showPdManual('Peringatan parse: ' + parsed.error);
    applyParsed(parsed);
    $('pd-enabled').checked = STATE.pdState.enabled;
    st.textContent = 'Config Pixel dimuat. Perubahan berlaku setelah game di-restart.';
    st.className = 'ok';
  }
  async function pdSave() {
    var st = $('pd-status');
    st.className = '';
    st.textContent = 'Menyimpan...';
    var lines = C.buildConfigLines(STATE.pdState);
    var v = C.validateConfigLines(lines);
    if (!v.ok) {
      st.textContent = 'Config tidak valid: ' + v.error;
      st.className = 'err';
      return;
    }
    $('pd-cfgtext').value = lines.join('\n');
    var r = await pdSaveConfig(lines);
    if (!r.ok) {
      st.textContent = 'Gagal simpan: ' + r.stderr;
      st.className = 'err';
      showPdManual('Jalankan manual lewat terminal root (adb shell / Termux).');
      return;
    }
    // verifikasi baca-ulang
    var cek = await pdReadConfig();
    var parsed = cek.errno === 0 ? C.parseConfigText(cek.stdout || '') : null;
    var lines2 = parsed ? C.buildConfigLines(parsed) : null;
    if (!parsed || !lines2 || lines2.join('\n') !== lines.join('\n')) {
      st.textContent = 'Tersimpan, tapi verifikasi baca-ulang tidak cocok. Cek muat ulang.';
      st.className = 'err';
      return;
    }
    $('pd-manual').style.display = 'none';
    st.textContent = 'Tersimpan & terverifikasi (via ' + r.via + '). Restart game untuk menerapkan.';
    st.className = 'ok';
  }
  function initPixel() {
    $('btn-pd-save').onclick = pdSave;
    $('btn-pd-reload').onclick = pdLoad;
    $('pd-enabled').onchange = function (e) { STATE.pdState.enabled = e.target.checked; };
    $('btn-addpkg').onclick = function () {
      var inp = $('pd-newpkg');
      var pkg = (inp.value || '').trim().toLowerCase();
      if (!C.isValidNewPkg(pkg)) {
        $('pd-status').textContent = 'Nama paket tidak valid atau sudah ada.';
        $('pd-status').className = 'err';
        return;
      }
      if (STATE.pdState.pkgs.some(function (x) { return x.pkg === pkg; })) {
        $('pd-status').textContent = pkg + ' sudah ada di daftar.';
        $('pd-status').className = 'err';
        return;
      }
      STATE.pdState.pkgs.push({ pkg: pkg, on: true, mode: 'filter', level: 2, preset: false });
      inp.value = '';
      $('pd-status').textContent = pkg + ' ditambahkan. Tekan Simpan.';
      $('pd-status').className = '';
      renderPD();
    };
    $('btn-copy-cfg').onclick = function () { $('pd-cfgtext').select(); document.execCommand('copy'); };
    setInterval(function () {
      var dim = $('pd-enabled').checked ? '1' : '.45';
      document.querySelectorAll('#preset-cards .pcard, #custom-cards .pcard')
        .forEach(function (c) { c.style.opacity = dim; });
    }, 400);
  }

  // ============================================================
  // SUB-MODUL BLOAT (BloatKiller)
  // ============================================================
  async function opViaExec(p) {
    var A = MODDIR + '/scripts/bk_applier.sh';
    if (p.action === 'list') {
      var r = await exec('pm list packages -s -f');
      var pkgs = [];
      r.stdout.split('\n').forEach(function (line) {
        var m = line.match(/^package:([^=]*)=(.*)$/);
        if (m) pkgs.push({ path: m[1], p: m[2].trim() });
      });
      return { ok: r.errno === 0, packages: pkgs };
    }
    if (p.action === 'removed') {
      var r2 = await exec('cat ' + BKDIR + '/removed.tsv 2>/dev/null');
      var rows = [];
      r2.stdout.split('\n').forEach(function (line) {
        var f = line.split('\t');
        if (f.length >= 4 && f[0]) rows.push({ p: f[0], method: f[1], rel: f[2], ts: Number(f[3]) || 0 });
      });
      return { ok: r2.errno === 0, removed: rows };
    }
    if (p.action === 'info') {
      var r3 = await exec('cat ' + MODDIR + '/scripts/bk_blacklist.txt 2>/dev/null');
      var bl = r3.stdout.split('\n').filter(function (s) { return s && s[0] !== '#'; });
      return { ok: r3.errno === 0, blacklist: bl };
    }
    if (p.action === 'delete') {
      var rd = await exec(A + ' delete ' + p.method + ' ' + p.pkg);
      return { ok: rd.errno === 0, out: rd.stdout + rd.stderr, reboot: p.method === 'overlay' };
    }
    if (p.action === 'restore') {
      var rr = await exec(A + ' restore ' + p.pkg);
      return { ok: rr.errno === 0, out: rr.stdout + rr.stderr };
    }
    if (p.action === 'restore_all') {
      var ra = await exec(A + ' restore_all');
      return { ok: ra.errno === 0, out: ra.stdout + ra.stderr };
    }
    if (p.action === 'status') {
      var rs = await exec('getprop ro.product.model; getprop ro.build.version.release; grep -c . ' + BKDIR + '/removed.tsv 2>/dev/null');
      var lines = rs.stdout.split('\n');
      return { ok: rs.errno === 0, model: lines[0] || '', android: lines[1] || '', removed: Number(lines[2]) || 0 };
    }
    return { ok: false, error: 'aksi tidak dikenal' };
  }
  async function op(params) {
    if (STATE.token) {
      try { return await bkApi(params); } catch (e) { /* jatuh ke exec */ }
    }
    return opViaExec(params);
  }

  var PROTECTED_PREFIXES = [
    'android', 'com.android.providers.', 'com.samsung.android.providers.',
    'com.android.inputmethod.', 'com.android.webview', 'com.google.android.gms',
    'com.samsung.android.knox.', 'com.android.settings.'
  ];
  function isProtected(pkg) {
    if (STATE.blacklist.indexOf(pkg) !== -1) return true;
    for (var i = 0; i < PROTECTED_PREFIXES.length; i++) {
      var pre = PROTECTED_PREFIXES[i];
      if (pkg === pre || pkg.indexOf(pre) === 0) return true;
    }
    return false;
  }
  function overlayable(path) {
    return /^\/system\/(app|priv-app)\/[^\/]+\/.+\.apk$/.test(path);
  }
  function renderApps() {
    var box = $('apps-list');
    box.textContent = '';
    var n = 0;
    STATE.packages.filter(function (it) {
      return !STATE.query || it.p.indexOf(STATE.query) !== -1;
    }).forEach(function (it) {
      var prot = isProtected(it.p);
      var r = row(box, 'row');
      var name = document.createElement('div');
      name.className = 'pkg';
      name.textContent = it.p;
      r.appendChild(name);
      var b = document.createElement('span');
      b.className = 'badge' + (prot ? ' protected' : '');
      b.textContent = prot ? '🔒 KRUSIAL' : (it.path.indexOf('/system/') === 0 ? 'system' : 'lain');
      r.appendChild(b);
      var act = document.createElement('div');
      act.className = 'actions';
      var bPm = document.createElement('button');
      bPm.className = 'btn small danger';
      bPm.textContent = 'Hapus pm';
      bPm.disabled = prot || STATE.busy;
      bPm.onclick = function () { askDelete('pm', it.p); };
      act.appendChild(bPm);
      var bOv = document.createElement('button');
      bOv.className = 'btn small danger';
      bOv.textContent = 'Hapus /system';
      bOv.disabled = prot || STATE.busy || !overlayable(it.path);
      bOv.onclick = function () { askDelete('overlay', it.p); };
      act.appendChild(bOv);
      r.appendChild(act);
      n++;
    });
    $('apps-count').textContent = n + ' paket sistem';
  }
  function renderPresets() {
    var box = $('preset-list');
    box.textContent = '';
    var installed = {};
    STATE.packages.forEach(function (it) { installed[it.p] = it; });
    var n = 0, shown = 0;
    window.BK_PRESETS.forEach(function (ps) {
      var it = installed[ps.p];
      var matchQ = !STATE.presetQuery || ps.p.indexOf(STATE.presetQuery) !== -1 || ps.l.toLowerCase().indexOf(STATE.presetQuery) !== -1;
      var matchC = !STATE.presetCat || ps.c === STATE.presetCat;
      if (ps.r !== 'safe' && !it) { n++; return; }
      n++;
      if (!matchQ || !matchC) return;
      var r = row(box, 'row');
      var name = document.createElement('div');
      name.className = 'pkg';
      name.textContent = ps.l + ' (' + ps.p + ')';
      r.appendChild(name);
      var bRisk = document.createElement('span');
      bRisk.className = 'badge' + (ps.r === 'risky' ? ' risky' : '');
      bRisk.textContent = ps.r === 'risky' ? 'risky' : 'safe';
      r.appendChild(bRisk);
      if (!it) {
        var bNa = document.createElement('span');
        bNa.className = 'badge';
        bNa.textContent = 'tidak terpasang';
        r.appendChild(bNa);
      }
      var act = document.createElement('div');
      act.className = 'actions';
      var btn = document.createElement('button');
      btn.className = 'btn small danger';
      btn.textContent = 'Hapus pm';
      btn.disabled = !it || isProtected(ps.p) || STATE.busy;
      btn.onclick = function () { askDelete('pm', ps.p); };
      act.appendChild(btn);
      r.appendChild(act);
      shown++;
    });
    $('preset-count').textContent = shown + ' dari ' + n + ' preset';
  }
  async function batchDeleteSafe() {
    var installed = {};
    STATE.packages.forEach(function (it) { installed[it.p] = it; });
    var targets = window.BK_PRESETS.filter(function (ps) {
      return ps.r === 'safe' && installed[ps.p] && !isProtected(ps.p);
    }).map(function (ps) { return ps.p; });
    if (!targets.length) { toast('Tidak ada preset aman yang terpasang'); return; }
    confirmModal('Hapus ' + targets.length + ' preset aman?',
      'Semua dihapus dengan metode pm (restore mudah). Lanjut?',
      async function (yes) {
        if (!yes) return;
        var ok = 0, fail = 0;
        for (var i = 0; i < targets.length; i++) {
          var r = await op({ action: 'delete', method: 'pm', pkg: targets[i] });
          if (r.ok) ok++; else fail++;
          if (i % 5 === 0) toast('Progres: ' + (i + 1) + '/' + targets.length);
        }
        toast('Selesai: ' + ok + ' terhapus' + (fail ? ', ' + fail + ' gagal' : ''));
        await refreshRemoved();
        await refreshApps();
        renderPresets();
      });
  }
  function renderRemoved() {
    var box = $('removed-list');
    box.textContent = '';
    if (!STATE.removed.length) {
      var m = document.createElement('p');
      m.className = 'muted';
      m.textContent = 'Belum ada paket yang dihapus.';
      box.appendChild(m);
      return;
    }
    STATE.removed.forEach(function (it) {
      var r = row(box, 'row');
      var name = document.createElement('div');
      name.className = 'pkg';
      name.textContent = it.p;
      r.appendChild(name);
      var b = document.createElement('span');
      b.className = 'badge';
      b.textContent = it.method === 'overlay' ? 'overlay' : 'pm';
      r.appendChild(b);
      var act = document.createElement('div');
      act.className = 'actions';
      var btn = document.createElement('button');
      btn.className = 'btn small';
      btn.textContent = 'Pulihkan';
      btn.onclick = function () { doRestore(it.p); };
      act.appendChild(btn);
      r.appendChild(act);
    });
  }
  async function askDelete(method, pkg) {
    var viaOverlay = method === 'overlay';
    confirmModal(
      'Hapus ' + pkg + '?',
      viaOverlay
        ? 'Metode overlay: folder APK di /system diganti folder kosong modul. Perlu REBOOT untuk hilang total.'
        : 'Metode pm: paket di-uninstall untuk user 0 (instan). Restore mudah via install-existing.',
      async function (yes) {
        if (!yes) return;
        STATE.busy = true;
        toast('Menghapus ' + pkg + '…');
        var r = await op({ action: 'delete', method: method, pkg: pkg });
        STATE.busy = false;
        if (r.ok) {
          toast((viaOverlay ? 'Berhasil, REBOOT diperlukan' : 'Terhapus') + ': ' + pkg);
          if (r.out) $('manual-result').textContent = r.out;
        } else {
          toast('Gagal: ' + (r.error || r.out || 'unknown'));
        }
        await refreshRemoved();
        await refreshApps();
      }
    );
  }
  async function doRestore(pkg) {
    STATE.busy = true;
    toast('Memulihkan ' + pkg + '…');
    var r = await op({ action: 'restore', pkg: pkg });
    STATE.busy = false;
    toast(r.ok ? 'Dipulihkan: ' + pkg : 'Gagal: ' + (r.error || r.out || 'unknown'));
    await refreshRemoved();
    await refreshApps();
  }
  async function refreshApps() {
    var r = await op({ action: 'list' });
    if (r.ok) { STATE.packages = r.packages || []; renderApps(); if (window.BK_PRESETS) renderPresets(); }
    else toast('Gagal memuat daftar paket');
  }
  async function refreshRemoved() {
    var r = await op({ action: 'removed' });
    if (r.ok) { STATE.removed = r.removed || []; renderRemoved(); }
  }
  function buildManualPanel() {
    var box = $('manual-panel');
    box.textContent = '';
    function cmd(text) {
      var p = document.createElement('p');
      var c = document.createElement('code');
      c.textContent = text;
      p.appendChild(c);
      box.appendChild(p);
    }
    cmd('su -c "cat /data/adb/bloatkiller/token"');
    cmd('su -c "sh ' + MODDIR + '/scripts/bk_applier.sh delete pm NAMA.PAKET"');
    cmd('su -c "sh ' + MODDIR + '/scripts/bk_applier.sh delete overlay NAMA.PAKET"');
    cmd('su -c "sh ' + MODDIR + '/scripts/bk_applier.sh restore NAMA.PAKET"');
    cmd('su -c "sh ' + MODDIR + '/scripts/bk_applier.sh restore_all"');
    var inp = document.createElement('input');
    inp.type = 'text';
    inp.placeholder = 'Tempel token di sini untuk pakai daemon';
    inp.autocomplete = 'off';
    inp.spellcheck = false;
    box.appendChild(inp);
    var btn = document.createElement('button');
    btn.className = 'btn';
    btn.textContent = 'Pakai daemon dgn token ini';
    btn.onclick = function () {
      var t = inp.value.trim().replace(/[^a-f0-9]/gi, '');
      if (t.length < 16) { toast('Token tidak valid'); return; }
      STATE.token = t;
      toast('Token disimpan, coba muat ulang daftar');
      bloatBoot();
    };
    box.appendChild(btn);
  }

  // ---------- tab ----------
  (function initTabs() {
    var tabs = document.querySelectorAll('.tab');
    tabs.forEach(function (t) {
      t.addEventListener('click', function () {
        tabs.forEach(function (x) { x.classList.remove('active'); });
        document.querySelectorAll('.tabpane').forEach(function (p) { p.classList.remove('active'); });
        t.classList.add('active');
        $('tab-' + t.dataset.tab).classList.add('active');
        if (t.dataset.tab === 'restore') refreshRemoved();
      });
    });
  })();

  $('btn-refresh').onclick = refreshApps;
  $('btn-removed-refresh').onclick = refreshRemoved;
  $('btn-restore-all').onclick = function () {
    confirmModal('Pulihkan semua?',
      'Semua paket di log dicoba dipulihkan (install-existing). Paket overlay: folder overlay otomatis dihapus, perlu reboot.',
      async function (yes) {
        if (!yes) return;
        var r = await op({ action: 'restore_all' });
        toast(r.ok ? 'Semua dicoba dipulihkan. Paket overlay: reboot diperlukan.' : 'Gagal: ' + (r.error || 'unknown'));
        await refreshRemoved();
        await refreshApps();
      });
  };
  $('btn-manual-delete').onclick = function () {
    var pkg = $('manual-pkg').value.trim();
    if (!/^[A-Za-z0-9._]{3,120}$/.test(pkg)) { toast('Nama paket tidak valid'); return; }
    askDelete($('manual-method').value, pkg);
  };
  $('app-search').addEventListener('input', function () {
    STATE.query = this.value.trim();
    renderApps();
  });
  $('preset-search').addEventListener('input', function () {
    STATE.presetQuery = this.value.trim().toLowerCase();
    renderPresets();
  });
  $('preset-cat').addEventListener('change', function () {
    STATE.presetCat = this.value;
    renderPresets();
  });
  $('btn-preset-safe').onclick = batchDeleteSafe;

  async function bloatBoot() {
    if (STATE.token) {
      try {
        var s = await bkApi({ action: 'status' });
        if (s && s.ok) {
          $('status').textContent = 'daemon 127.0.0.1:8083 · ' + (s.model || '') + ' · Android ' + (s.android || '?') +
            ' · dihapus: ' + (s.removed || 0);
        }
      } catch (e) { /* daemon mati, pakai exec */ }
    }
    var info = await op({ action: 'info' });
    if (info.ok) STATE.blacklist = info.blacklist || [];
    await Promise.all([refreshApps(), refreshRemoved()]);
  }

  // ---------- boot gabungan ----------
  async function boot() {
    buildManualPanel();
    initPixel();
    var hasExec = await initRoot();
    STATE.daemonOk = await pingDaemon();
    var envNames = { 'ksu.exec': 'KernelSU API', 'magisk.exec': 'Magisk API', 'magisk.exec(rev)': 'Magisk API', 'WebUIX': 'WebUIX API' };
    var paths = [];
    if (STATE.layer) paths.push(envNames[STATE.layer.name] || STATE.layer.name);
    if (STATE.daemonOk) paths.push('helper daemon root');
    $('envinfo').textContent = paths.length ? 'Akses root: ' + paths.join(', ') : 'Tidak ada API exec & daemon tidak jalan (reboot setelah install?).';
    var cached = window.__BK_TOKEN__;
    if (cached) STATE.token = cached;
    if (!hasExec && !STATE.daemonOk && !STATE.token) {
      $('status').textContent = 'Tidak ada akses root — panel manual di tab Info; config Pixel manual di tab Pixel.';
      toast('WebUI tidak dapat akses root. Lihat tab Info.');
    }
    await Promise.all([pdLoad(), bloatBoot()]);
  }
  boot();
})();
