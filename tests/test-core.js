// Unit test logika WebUI (node test/test-core.js)
const C = require('../webroot/pd-core.js');
let pass = 0, fail = 0;
function t(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra) : ''); }
}

// --- normalizeExecArgs ---
let r = C.normalizeExecArgs([0, 'enabled=1', '']);
t('ksu posisi errno 0 -> sukses', r.errno === 0 && r.stdout === 'enabled=1', r);
r = C.normalizeExecArgs(['{"errno":0,"stdout":"abc"}']);
t('JSON string sukses', r.errno === 0 && r.stdout === 'abc', r);
r = C.normalizeExecArgs(['{"errno":13,"stderr":"denied"}']);
t('JSON string error', r.errno === 13 && r.stderr === 'denied', r);
r = C.normalizeExecArgs(['enabled=1']);
t('stdout saja (tanpa errno) -> sukses', r.errno === 0 && r.stdout === 'enabled=1', r);
r = C.normalizeExecArgs(['', 'su: permission denied']);
t('stderr saja (tanpa errno) -> error', r.errno === 1 && r.stderr === 'su: permission denied', r);
r = C.normalizeExecArgs([{ errno: 1, stderr: 'x' }]);
t('objek error', r.errno === 1 && r.stderr === 'x', r);
r = C.normalizeExecArgs([{ code: '0', output: 'data' }]);
t('objek code/output alias', r.errno === 0 && r.stdout === 'data', r);
r = C.normalizeExecArgs([]);
t('tanpa argumen -> error aman', r.errno === 1, r);

// --- parseConfigText ---
const SAMPLE = [
  '# komentar',
  'enabled=1',
  'com.tencent.igfit=1',
  'com.tencent.igfit.level=3',
  'com.tencent.igfit.mode=texture',
  'com.dts.freefireth=0',
  'com.mobile.legends=1',
  'com.mobile.legends.mode=filter',
  'com.mygame.android=1',
  'com.mygame.android.level=5',
  'com.mygame.android.mode=texture'
].join('\n');
let s = C.parseConfigText(SAMPLE);
t('enabled=1 terbaca', s.enabled === true, s);
t('4 paket terbaca', s.pkgs.length === 4, s.pkgs);
const ig = s.pkgs.find(x => x.pkg === 'com.tencent.igfit');
t('PUBG mode texture dari string', ig && ig.mode === 'texture' && ig.level === 3 && ig.on, ig);
t('PUBG dianggap preset', ig && ig.preset === true);
const ml = s.pkgs.find(x => x.pkg === 'com.mobile.legends');
t('Mobile Legends preset ada', ml && ml.preset === true && ml.on, ml);
const cus = s.pkgs.find(x => x.pkg === 'com.mygame.android');
t('custom pkg terbaca', cus && cus.preset === false && cus.level === 5 && cus.mode === 'texture', cus);

s = C.parseConfigText('enabled=0\ncom.foo.level=3\n');
t('key .level tidak membuat toggle', s.pkgs.length === 1 && s.pkgs[0].on === false, s.pkgs);
s = C.parseConfigText('enabled=1\ncom.tencent.igfit=1');
t('mode default filter', s.pkgs[0].mode === 'filter');
s = C.parseConfigText('');
t('config kosong tidak error', s.error === null && s.pkgs.length === 0, s);

// --- buildConfigLines roundtrip ---
const lines = C.buildConfigLines(s2state());
t('baris pertama enabled', lines[0] === 'enabled=1', lines);
function s2state() {
  return {
    enabled: true,
    pkgs: [
      { pkg: 'com.tencent.igfit', on: true, mode: 'texture', level: 3, preset: true },
      { pkg: 'com.dts.freefireth', on: false, mode: 'filter', level: 2, preset: true },
      { pkg: 'com.mobile.legends', on: true, mode: 'filter', level: 1, preset: true },
      { pkg: 'com.mygame.android', on: true, mode: 'texture', level: 5, preset: false }
    ]
  };
}
const rt = C.parseConfigText(lines.join('\n'));
const lines2 = C.buildConfigLines(rt);
t('roundtrip build->parse->build identik', lines.join('\n') === lines2.join('\n'), [lines, lines2]);
const idxPreset = lines.findIndex(l => l.indexOf('com.mygame.android=') === 0);
const idxEnabled = lines.findIndex(l => l.indexOf('com.mobile.legends=') === 0);
t('preset sebelum custom', idxPreset > idxEnabled, lines);

// --- validateConfigLines ---
t('valid: config normal', C.validateConfigLines(lines).ok === true);
let v = C.validateConfigLines(['com.x=1']);
t('invalid: tanpa enabled', v.ok === false, v);
v = C.validateConfigLines(['enabled=1', 'com.x=1', 'com.x=1']);
t('invalid: key pkg duplikat tetap lolos validasi struktur (duplikat diizinkan regex)', v.ok === true, v);
v = C.validateConfigLines(['enabled=1', 'com.x=1\nevil']);
t('invalid: newline tersembunyi ditolak', v.ok === false, v);
v = C.validateConfigLines(['enabled=1', 'com.x;rm -rf /=1']);
t('invalid: karakter berbahaya ditolak', v.ok === false, v);
v = C.validateConfigLines(['enabled=2']);
t('invalid: enabled=2 ditolak', v.ok === false, v);
v = C.validateConfigLines([]);
t('invalid: kosong', v.ok === false);

// --- saveCmdText ---
const cmd = C.saveCmdText(lines);
t('saveCmd memakai printf + chmod', cmd.indexOf("printf '%s\\n'") === 0 && cmd.indexOf('chmod 644') > 0, cmd);
t('saveCmd menulis ke path modul', cmd.indexOf('/data/adb/modules/toolkit/config.prop') > 0);

// --- isValidNewPkg ---
t('pkg valid diterima', C.isValidNewPkg('com.my.game2') === true);
t('preset ditolak saat tambah', C.isValidNewPkg('com.mobile.legends') === false);
t('enabled ditolak', C.isValidNewPkg('enabled') === false);
t('titik ganda ditolak', C.isValidNewPkg('com..x') === false);
t('spasi/slash ditolak', C.isValidNewPkg('com x') === false && C.isValidNewPkg('com/x') === false);
t('kosong ditolak', C.isValidNewPkg('') === false);

console.log(fail === 0 ? 'ALL ' + pass + ' TESTS PASSED' : fail + ' TESTS FAILED');
process.exit(fail === 0 ? 0 : 1);
