// Uji ujung-ke-ujung dengan database Supabase sungguhan.
//
//   node tools/smoke-live.mjs --email anda@contoh.com --sandi 'xxx'
//
// Yang dibuktikan:
//   1. TARIK  — baris yang ditulis "perangkat lain" (lewat REST langsung)
//               muncul di aplikasi pada browser dengan localStorage kosong.
//   2. DORONG — entri yang dicatat di dalam aplikasi benar-benar mendarat di
//               Postgres (diperiksa dari Node lewat REST, bukan dari DOM).
//   3. Situs live di GitHub Pages memang membawa URL + anon key yang sama.
//
// Aplikasi diuji dari server lokal yang menyajikan berkas repo ini, memakai
// config.js yang sama dengan yang di-deploy - jadi yang diuji perilaku kode +
// database nyata. Semua baris uji diberi penanda dan dihapus kembali.

import { spawn, execFile } from 'node:child_process';
import { writeFileSync, rmSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { panggil, argumen, acak, uuid, buatLaporan, headerRest, masukSebagai, tunggu } from './supa.mjs';

const jalankan = promisify(execFile);
const AKAR = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = argumen();
const lap = buatLaporan('Uji live');

const PORT = Number(process.env.PORT_LIVE) || 8791;
const ALAMAT = `http://localhost:${PORT}`;
const SESI_HTML = join(AKAR, '__live-sesi.html');
const TARIK_HTML = join(AKAR, '__live-tarik.html');
const AKSI_HTML = join(AKAR, '__live-aksi.html');
const SITUS = arg.situs || 'https://ipulsamudin.github.io/catat-balik';

const KANDIDAT = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

function dariConfig() {
  const isi = readFileSync(join(AKAR, 'config.js'), 'utf8');
  return {
    url: (isi.match(/supabaseUrl:\s*'([^']*)'/) || [])[1] || '',
    anonKey: (isi.match(/anonKey:\s*'([^']*)'/) || [])[1] || '',
  };
}

const cfg = dariConfig();
const URL_PROJ = String(arg.url || cfg.url || '').replace(/\/+$/, '');
const ANON = String(arg['anon-key'] || cfg.anonKey || '');
if (!URL_PROJ || !ANON) { console.error('\n  config.js belum berisi URL/anon key.\n'); process.exit(1); }
if (!arg.email || !arg.sandi) { console.error('\n  Wajib: --email dan --sandi.\n'); process.exit(1); }

const browser = KANDIDAT.find((p) => existsSync(p));
if (!browser) { console.log('  Lewat: tidak ada Edge/Chrome di mesin ini.'); process.exit(0); }

const TANDA = `ZZ-LIVE-${acak(6)}`;
const profil = mkdtempSync(join(tmpdir(), 'catat-balik-live-'));
const server = spawn(process.execPath, [join(AKAR, 'tools', 'serve.mjs'), String(PORT)], { stdio: 'ignore' });
const rest = (jalur, opsi = {}) => panggil(`${URL_PROJ}/rest/v1/${jalur}`, opsi);

const bersihkan = () => {
  try { server.kill(); } catch { /* sudah mati */ }
  for (const f of [SESI_HTML, TARIK_HTML, AKSI_HTML]) { try { rmSync(f, { force: true }); } catch { /* */ } }
  try { rmSync(profil, { recursive: true, force: true }); } catch { /* */ }
};
process.on('exit', bersihkan);

async function dom(url, budget = 8000) {
  const argv = [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', `--user-data-dir=${profil}`,
    `--virtual-time-budget=${budget}`, '--dump-dom', url,
  ];
  const opsi = { timeout: 90000, maxBuffer: 32 * 1024 * 1024, windowsHide: true };
  try {
    const { stdout } = await jalankan(browser, argv, opsi);
    return stdout;
  } catch (err) {
    // Edge kadang keluar dengan kode bukan 0 saat menutup diri, terutama bila
    // profil yang sama baru saja dipakai proses sebelumnya. Selama DOM sudah
    // tercetak, hasilnya tetap sah; kalau benar-benar kosong, beri jeda agar
    // kunci profil lepas lalu coba sekali lagi sebelum menyerah.
    if (typeof err?.stdout === 'string' && err.stdout.trim()) return err.stdout;
    await tunggu(2000);
    const { stdout } = await jalankan(browser, argv, opsi);
    return stdout;
  }
}

/**
 * Jalankan halaman uji lalu ambil isi <pre id="hasil">.
 * Browser headless kadang mencetak DOM sebelum skrip halaman selesai: virtual
 * time berjalan jauh lebih cepat daripada jaringan sungguhan ke Supabase. Itu
 * keterbatasan harness, bukan aplikasi — jadi selama penanda awal belum
 * berubah, halaman dijalankan lagi. Aman diulang: id entri uji tetap sama
 * (upsert) dan pastikanOrang() tidak menggandakan nama yang sama.
 */
async function hasilHalaman(url, budget, percobaan = 3) {
  let isi = '';
  for (let i = 0; i < percobaan; i++) {
    const html = await dom(url, budget);
    isi = (html.match(/<pre id="hasil">([\s\S]*?)<\/pre>/) || [, ''])[1].trim();
    if (isi && isi !== 'menjalankan…') return isi;
    await tunggu(1500);
  }
  return isi;
}

const belumSelesai = (isi) => !isi || isi === 'menjalankan…';

const dibuat = { people: [], entries: [] };
let token = '';

try {
  console.log(`\n  Project : ${URL_PROJ}`);
  console.log(`  Penanda : ${TANDA}\n`);

  // --- login & tulis data dari "perangkat lain" ---
  const sesi = await masukSebagai(URL_PROJ, ANON, arg.email, arg.sandi);
  token = sesi.access_token;
  lap.cek('login ke Supabase berhasil', !!token);

  const kepala = headerRest(ANON, token);
  const kepalaTulis = { ...kepala, Prefer: 'resolution=merge-duplicates,return=representation' };
  const orangId = uuid();
  const entriId = uuid();
  await rest('people', { method: 'POST', headers: kepalaTulis, body: [{ id: orangId, nama: `${TANDA} Tamu`, hubungan: 'tetangga' }] });
  dibuat.people.push(orangId);
  await rest('entries', {
    method: 'POST', headers: kepalaTulis,
    body: [{ id: entriId, arah: 'masuk', person_id: orangId, tanggal: '2026-03-03', jenis: 'uang', nominal: 275000, catatan: TANDA }],
  });
  dibuat.entries.push(entriId);
  lap.info('data "perangkat lain" ditulis langsung ke Postgres');

  await tungguServer();

  // --- seed sesi login ke browser, dengan data lokal KOSONG ---
  const sesiLocal = {
    access_token: sesi.access_token,
    token_type: sesi.token_type || 'bearer',
    expires_in: sesi.expires_in,
    expires_at: sesi.expires_at,
    refresh_token: sesi.refresh_token,
    user: sesi.user,
  };
  const kosong = { versi: 1, people: [], events: [], entries: [], settings: {}, outbox: [], cursors: {}, lastSyncAt: null };
  writeFileSync(SESI_HTML, `<!doctype html><meta charset="utf-8"><title>sesi</title>
<script>
localStorage.setItem('catat-balik-auth', ${JSON.stringify(JSON.stringify(sesiLocal))});
localStorage.setItem('catat-balik:v1', ${JSON.stringify(JSON.stringify(kosong))});
document.title = 'SESI OK';
</script>`);
  const semai = await dom(`${ALAMAT}/__live-sesi.html`);
  lap.cek('sesi login tertanam di browser', semai.includes('SESI OK'));

  // --- 1. TARIK: aplikasi harus mengambil data dari server ---
  // Memuat aplikasi apa adanya TIDAK bisa dipakai di sini: --virtual-time-budget
  // memajukan timer secepat kilat sementara permintaan ke Supabase tetap nyata,
  // jadi DOM ter-dump sebelum balasan tiba dan tiap percobaan ulang kembali dari
  // nol karena fetch-nya ikut mati. Maka pull dijalankan dari halaman yang
  // menahan event load (gambar /__lambat) dan MENUNGGU sinkron() selesai --
  // teknik yang sama dengan uji DORONG di bawah. Setelah ini localStorage sudah
  // terisi, sehingga pemeriksaan render berikutnya murni lokal dan deterministik.
  writeFileSync(TARIK_HTML, `<!doctype html><meta charset="utf-8"><title>tarik</title>
<pre id="hasil">menjalankan…</pre>
<img src="/__lambat?ms=12000" alt="" width="1" height="1">
<script src="./config.js"></script>
<script type="module">
import { data } from './assets/js/store.js';
import { sinkron } from './assets/js/sync.js';
import { ringkasan } from './assets/js/model.js';
const el = document.getElementById('hasil');
try {
  const s = await sinkron();
  const d = data();
  el.textContent = JSON.stringify({
    state: s.state,
    orang: d.people.some((p) => p.nama === ${JSON.stringify(`${TANDA} Tamu`)}),
    nominal: d.entries.find((e) => e.id === ${JSON.stringify(entriId)})?.nominal ?? null,
    totalMasuk: ringkasan(d).totalMasuk,
  });
} catch (err) {
  el.textContent = 'GAGAL ' + (err && err.message ? err.message : err);
}
</script>`);
  const isiTarik = await hasilHalaman(`${ALAMAT}/__live-tarik.html`, 20000);
  lap.info(`hasil tarik di aplikasi: ${isiTarik || '(kosong)'}`);
  let tarik = {};
  try { tarik = JSON.parse(isiTarik); } catch { /* biarkan kosong, cek di bawah yang melaporkan */ }
  lap.cek('aplikasi menarik data dari Supabase (localStorage awalnya kosong)',
    tarik.orang === true && tarik.nominal === 275000, isiTarik);
  lap.sama('neraca dihitung dari data hasil tarikan', tarik.totalMasuk, 275000);

  // Data kini ada di localStorage profil yang sama, jadi render tidak lagi
  // bergantung pada jaringan.
  const halamanOrang = await dom(`${ALAMAT}/#/orang`, 9000);
  lap.cek('orang hasil tarikan tampil di halaman Orang', halamanOrang.includes(`${TANDA} Tamu`));

  const lokal = await dom(`${ALAMAT}/#/`, 9000);
  lap.cek('beranda menampilkan nominal hasil tarikan', lokal.includes('Rp 275.000'),
    'nominal 275.000 dari baris uji tidak muncul di ringkasan');

  // --- 2. DORONG: entri yang dibuat di aplikasi harus sampai ke Postgres ---
  const dorongId = uuid();
  writeFileSync(AKSI_HTML, `<!doctype html><meta charset="utf-8"><title>aksi</title>
<pre id="hasil">menjalankan…</pre>
<img src="/__lambat?ms=12000" alt="" width="1" height="1">
<!-- config.js wajib dimuat: dari sinilah sync.js tahu URL + anon key project. -->
<script src="./config.js"></script>
<script type="module">
import * as db from './assets/js/db.js';
import { sinkron, statusSekarang } from './assets/js/sync.js';
const el = document.getElementById('hasil');
try {
  const orang = db.pastikanOrang(${JSON.stringify(`${TANDA} Dari App`)});
  db.simpanEntri({
    id: ${JSON.stringify(dorongId)}, arah: 'keluar', person_id: orang.id,
    tanggal: '2026-04-04', jenis: 'uang', nominal: 125000, catatan: ${JSON.stringify(TANDA)},
  });
  const s = await sinkron();
  el.textContent = 'status=' + s.state + ' tertunda=' + s.tertunda + (s.pesan ? ' pesan=' + s.pesan : '');
} catch (err) {
  el.textContent = 'GAGAL ' + (err && err.message ? err.message : err);
}
</script>`);
  const isi = await hasilHalaman(`${ALAMAT}/__live-aksi.html`, 20000);
  lap.info(`hasil sinkron di aplikasi: ${isi || '(kosong)'}`);
  // Kalau halaman tak sempat melapor, itu soal harness — dan bukti yang
  // sesungguhnya ada di tiga pemeriksaan berikutnya, yang membaca Postgres
  // langsung dari Node dan karena itu deterministik. Laporan status yang
  // ADA tapi salah tetap dihitung gagal.
  if (belumSelesai(isi)) lap.info('lewat: halaman aksi tidak sempat melaporkan status (DOM ter-dump lebih dulu)');
  else lap.cek('mesin sinkron melaporkan status tersinkron', /status=tersinkron/.test(isi), isi);

  let mendarat = null;
  for (let i = 0; i < 10 && !mendarat; i++) {
    const { data } = await rest(`entries?id=eq.${dorongId}&select=id,nominal,arah,owner_id`, { headers: kepala });
    mendarat = data?.[0] || null;
    if (!mendarat) await tunggu(1000);
  }
  if (mendarat) dibuat.entries.push(dorongId);
  lap.cek('entri yang dicatat di aplikasi benar-benar ada di Postgres', !!mendarat);
  lap.sama('nominalnya utuh di server', mendarat?.nominal, 125000);

  const { data: orangBaru } = await rest(`people?nama=eq.${encodeURIComponent(`${TANDA} Dari App`)}&select=id`, { headers: kepala });
  for (const o of orangBaru || []) dibuat.people.push(o.id);
  lap.cek('orang baru dari aplikasi ikut terdorong', (orangBaru || []).length === 1);

  // --- 3. Situs live membawa konfigurasi yang sama ---
  try {
    const res = await fetch(`${SITUS}/config.js`, { cache: 'no-store' });
    const teks = await res.text();
    lap.cek('config.js di situs live memuat URL project', teks.includes(URL_PROJ), `HTTP ${res.status}`);
    lap.cek('config.js di situs live memuat anon key', teks.includes(ANON.slice(0, 24)));
    // Penyuntikan saat deploy benar-benar jalan: tanpa ini aplikasi akan
    // meminta login lagi di perangkat baru, dan itu diam-diam.
    const akunLive = (teks.match(/akunEmail:\s*'([^']*)'/) || [])[1] || '';
    const sandiLive = (teks.match(/akunSandi:\s*'([^']*)'/) || [])[1] || '';
    lap.cek('config.js di situs live membawa email akun otomatis', !!akunLive, 'akunEmail kosong — secret belum tersuntik');
    lap.cek('config.js di situs live membawa sandi akun otomatis', sandiLive.length >= 8,
      `panjang sandi ${sandiLive.length}`);
  } catch (err) {
    lap.cek('situs live bisa dihubungi', false, err.message);
  }
} catch (err) {
  lap.cek('jalannya pengujian tanpa galat tak terduga', false, err.message);
} finally {
  try {
    if (token) {
      const kepala = headerRest(ANON, token);
      // Skema sengaja tidak punya policy DELETE (lihat supabase/schema.sql),
      // jadi pengguna biasa tidak bisa memusnahkan baris. Pembersihan memakai
      // service_role bila ada; tanpa itu baris uji hanya bisa ditandai terhapus
      // dan itu dilaporkan apa adanya, bukan dibiarkan terlihat lulus.
      const SERVICE = process.env.SUPABASE_SERVICE_KEY || '';
      if (SERVICE) {
        const svc = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
        for (const id of dibuat.entries) await rest(`entries?id=eq.${id}`, { method: 'DELETE', headers: svc }).catch(() => {});
        for (const id of dibuat.people) await rest(`people?id=eq.${id}`, { method: 'DELETE', headers: svc }).catch(() => {});
        const { data: sisa } = await rest(`entries?catatan=eq.${TANDA}&select=id`, { headers: kepala }).catch(() => ({ data: [] }));
        lap.sama('baris uji terhapus bersih dari server', (sisa || []).length, 0);
      } else {
        const stempel = new Date().toISOString();
        for (const id of dibuat.entries) {
          await rest(`entries?id=eq.${id}`, { method: 'PATCH', headers: kepala, body: { deleted_at: stempel } }).catch(() => {});
        }
        for (const id of dibuat.people) {
          await rest(`people?id=eq.${id}`, { method: 'PATCH', headers: kepala, body: { deleted_at: stempel } }).catch(() => {});
        }
        const { data: hidup } = await rest(`entries?catatan=eq.${TANDA}&deleted_at=is.null&select=id`, { headers: kepala })
          .catch(() => ({ data: [] }));
        lap.sama('baris uji tidak ada lagi yang aktif', (hidup || []).length, 0);
        lap.info(`baris uji ditandai terhapus, bukan dimusnahkan (tidak ada SUPABASE_SERVICE_KEY). Cari "${TANDA}" bila ingin membersihkan tuntas.`);
      }
    }
  } catch (err) {
    console.error(`  (bersih-bersih tidak sempurna: ${err.message} — cari baris bernama ${TANDA})`);
  }
  bersihkan();
}

async function tungguServer(batasMs = 10000) {
  const sampai = Date.now() + batasMs;
  while (Date.now() < sampai) {
    try { if ((await fetch(`${ALAMAT}/index.html`)).ok) return true; } catch { /* belum siap */ }
    await tunggu(200);
  }
  throw new Error('server lokal tidak menyala');
}

process.exit(lap.tutup() ? 0 : 1);
