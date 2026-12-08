// Menyuntikkan akun login otomatis ke config.js saat deploy.
//
//   AKUN_EMAIL=... AKUN_SANDI=... node tools/suntik-config.mjs
//
// Dipanggil dari .github/workflows/pages.yml sesudah checkout dan sebelum
// artefak Pages diunggah, sehingga nilai rahasianya hidup di GitHub Secret dan
// tidak pernah masuk repo maupun riwayat git.
//
// Sengaja GAGAL KERAS bila secret kosong atau pola di config.js tidak cocok:
// deploy yang diam-diam menghasilkan situs tanpa login otomatis jauh lebih
// membingungkan daripada deploy yang berhenti dengan pesan jelas.
//
// Catatan jujur: hasil deploy-nya memang membawa sandi itu secara terbuka.
// Itu konsekuensi yang dikehendaki dari "aplikasi tanpa login" pada situs
// statis - lihat komentar di config.js.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const AKAR = join(dirname(fileURLToPath(import.meta.url)), '..');
const BERKAS = join(AKAR, 'config.js');

const email = (process.env.AKUN_EMAIL || '').trim();
const sandi = process.env.AKUN_SANDI || '';

function mati(pesan) {
  console.error(`\n  GAGAL menyuntik config.js: ${pesan}\n`);
  process.exit(1);
}

if (!email) mati('secret CATAT_BALIK_EMAIL kosong atau belum dipasang.');
if (!sandi) mati('secret CATAT_BALIK_SANDI kosong atau belum dipasang.');

// Nilainya ditanam ke dalam literal berkutip tunggal; apostrof atau baris baru
// akan merusak berkasnya diam-diam.
for (const [nama, nilai] of [['email', email], ['sandi', sandi]]) {
  if (/['\\\r\n]/.test(nilai)) mati(`${nama} memuat kutip, backslash, atau baris baru - tidak bisa ditanam dengan aman.`);
}

const lama = readFileSync(BERKAS, 'utf8');
let baru = lama;
for (const [kunci, nilai] of [['akunEmail', email], ['akunSandi', sandi]]) {
  const pola = new RegExp(`${kunci}:\\s*'[^']*'`);
  if (!pola.test(baru)) mati(`pola ${kunci} tidak ditemukan di config.js.`);
  baru = baru.replace(pola, `${kunci}: '${nilai}'`);
}

if (baru === lama) mati('tidak ada yang berubah - periksa isi config.js.');
writeFileSync(BERKAS, baru);

// Jangan pernah mencetak sandinya ke log Actions.
console.log(`  config.js terisi akun otomatis: ${email} (sandi ${sandi.length} karakter, tidak dicetak)`);
