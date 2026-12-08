// Membuktikan login otomatis bekerja terhadap Supabase sungguhan.
//
//   AKUN_EMAIL=... AKUN_SANDI=... node tools/cek-otomatis.mjs
//
// Kenapa terpisah dari smoke-live.mjs: yang diuji di sini justru KETIADAAN
// sesi. smoke-live sengaja menanam sesi login ke browser lebih dulu, jadi ia
// tidak akan pernah menangkap kalau login otomatis rusak.
//
// config.js disuntik sementara dengan kredensial sungguhan lalu DIKEMBALIKAN
// apa adanya di akhir, termasuk bila prosesnya mati di tengah - repo tidak
// boleh tertinggal memuat sandi.

import { spawn, execFile } from 'node:child_process';
import { writeFileSync, readFileSync, copyFileSync, rmSync, existsSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { argumen, buatLaporan, tunggu } from './supa.mjs';

const jalankan = promisify(execFile);
const AKAR = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = argumen();
const lap = buatLaporan('Uji login otomatis');

const PORT = Number(process.env.PORT_OTO) || 8793;
const ALAMAT = `http://localhost:${PORT}`;
const UJI_HTML = join(AKAR, '__smoke-oto.html');
const CONFIG = join(AKAR, 'config.js');
const CONFIG_CADANGAN = join(AKAR, '__config-cadangan.js');

const email = (process.env.AKUN_EMAIL || arg.email || '').trim();
const sandi = process.env.AKUN_SANDI || arg.sandi || '';
if (!email || !sandi) {
  console.error('\n  Wajib: AKUN_EMAIL + AKUN_SANDI (atau --email dan --sandi).\n');
  process.exit(1);
}

const KANDIDAT = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const browser = KANDIDAT.find((p) => existsSync(p));
if (!browser) { console.log('  Lewat: tidak ada Edge/Chrome di mesin ini.'); process.exit(0); }

// Cadangan yang masih ada berarti uji sebelumnya mati sebelum sempat memulihkan
// config.js — dan config.js saat ini bisa memuat sandi sungguhan. Menimpanya
// sekarang justru akan mengabadikan keadaan itu, jadi berhenti dengan keras.
if (existsSync(CONFIG_CADANGAN)) {
  console.error(`
  BERHENTI: ${CONFIG_CADANGAN} masih ada.

  Uji sebelumnya mati sebelum memulihkan config.js, jadi config.js sekarang bisa
  memuat sandi sungguhan. Periksa config.js, pulihkan dari berkas cadangan itu,
  hapus cadangannya, lalu jalankan ulang. JANGAN commit sebelum itu beres.
`);
  process.exit(1);
}

const profil = mkdtempSync(join(tmpdir(), 'catat-balik-oto-'));
copyFileSync(CONFIG, CONFIG_CADANGAN);
const server = spawn(process.execPath, [join(AKAR, 'tools', 'serve.mjs'), String(PORT)], { stdio: 'ignore' });

const bersihkan = () => {
  try { server.kill(); } catch { /* sudah mati */ }
  // Kembalikan config.js SEBELUM apa pun yang lain: ini yang paling penting.
  try {
    if (existsSync(CONFIG_CADANGAN)) {
      copyFileSync(CONFIG_CADANGAN, CONFIG);
      rmSync(CONFIG_CADANGAN, { force: true });
    }
  } catch (err) {
    console.error(`  PERINGATAN: gagal memulihkan config.js — pulihkan dari ${CONFIG_CADANGAN}`, err.message);
  }
  try { rmSync(UJI_HTML, { force: true }); } catch { /* */ }
  try { rmSync(profil, { recursive: true, force: true }); } catch { /* */ }
};
process.on('exit', bersihkan);
process.on('SIGINT', () => { bersihkan(); process.exit(1); });

async function tungguServer(batasMs = 10000) {
  const sampai = Date.now() + batasMs;
  while (Date.now() < sampai) {
    try { await fetch(`${ALAMAT}/config.js`); return; } catch { await tunggu(200); }
  }
  throw new Error('server lokal tidak kunjung siap');
}

try {
  // Suntik kredensial sungguhan, persis seperti yang dilakukan deploy.
  await jalankan(process.execPath, [join(AKAR, 'tools', 'suntik-config.mjs')], {
    env: { ...process.env, AKUN_EMAIL: email, AKUN_SANDI: sandi },
  });
  const isi = readFileSync(CONFIG, 'utf8');
  lap.cek('config.js tersuntik akun otomatis', isi.includes(`akunEmail: '${email}'`));

  await tungguServer();
  copyFileSync(join(AKAR, 'tools', 'smoke-oto.html'), UJI_HTML);

  const { stdout } = await jalankan(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', `--user-data-dir=${profil}`,
    '--virtual-time-budget=25000', '--dump-dom', `${ALAMAT}/__smoke-oto.html`,
  ], { timeout: 90000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }).catch((err) => ({ stdout: err?.stdout || '' }));

  const hasil = (stdout.match(/<pre id="h">([\s\S]*?)<\/pre>/) || [, ''])[1].trim();
  for (const baris of hasil.split('\n')) {
    if (baris.startsWith('ok   ')) lap.cek(baris.slice(5).trim(), true);
    else if (baris.startsWith('GAGAL')) lap.cek(baris.slice(5).trim(), false);
  }
  if (!hasil) lap.cek('halaman uji sempat melapor', false, 'DOM ter-dump sebelum skrip selesai');
} catch (err) {
  lap.cek('jalannya uji otomatis', false, err.message);
} finally {
  bersihkan();
}

process.exit(lap.tutup() ? 0 : 1);
