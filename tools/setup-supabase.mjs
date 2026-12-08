// Menyiapkan database Supabase untuk Catat Balik, sejauh mungkin otomatis.
//
// JALUR A - saya kerjakan semuanya (butuh Personal Access Token Supabase):
//   SUPABASE_TOKEN=sbp_xxx node tools/setup-supabase.mjs --email anda@contoh.com --tulis-config
//
// JALUR B - project sudah Anda buat sendiri:
//   node tools/setup-supabase.mjs --url https://xxx.supabase.co --anon-key ey... \
//        [--service-key ey...] --email anda@contoh.com --tulis-config
//
// Aman dijalankan ulang: project dengan nama sama dipakai lagi, skema idempoten,
// dan akun yang sudah ada hanya di-set ulang sandinya.
//
// Token dan service_role key TIDAK PERNAH ditulis ke berkas. Yang boleh masuk
// config.js hanya Project URL dan anon key - keduanya memang nilai publik dan
// dijaga oleh Row Level Security.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, panggil, acak, argumen, tunggu, sensor, GalatApi } from './supa.mjs';

const AKAR = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = argumen();
const TOKEN = process.env.SUPABASE_TOKEN || arg.token || '';
const NAMA = arg.nama || 'catat-balik';
const REGION = arg.region || 'ap-southeast-1'; // Singapura: paling dekat dari Indonesia

const langkah = (n, teks) => console.log(`\n[${n}] ${teks}`);
const info = (teks) => console.log(`    ${teks}`);

function pakai(pesan) {
  console.error(`\n  ${pesan}\n
  Jalur A (otomatis penuh):
    SUPABASE_TOKEN=sbp_xxx node tools/setup-supabase.mjs --email anda@contoh.com --tulis-config

  Jalur B (project sudah ada):
    node tools/setup-supabase.mjs --url https://xxx.supabase.co --anon-key ey... --email anda@contoh.com --tulis-config
`);
  process.exit(1);
}

if (!arg.email || arg.email === true) pakai('Wajib: --email untuk akun login aplikasi.');
if (!TOKEN && !(arg.url && arg['anon-key'])) pakai('Wajib: SUPABASE_TOKEN, atau --url + --anon-key.');

const hasil = {
  ref: null,
  url: arg.url ? String(arg.url).replace(/\/+$/, '') : null,
  anonKey: arg['anon-key'] || null,
  serviceKey: arg['service-key'] || null,
  dbPass: null,
  email: arg.email,
  sandi: null,
  skemaDijalankan: false,
  pendaftaranDimatikan: false,
};

// ---------------------------------------------------------------- jalur A ---

async function sediakanProject() {
  langkah(1, 'Mencari organisasi Supabase');
  const { data: orgs } = await panggil(`${API}/v1/organizations`, { token: TOKEN });
  if (!Array.isArray(orgs) || !orgs.length) throw new Error('Akun ini belum punya organisasi Supabase.');
  const org = arg.org ? orgs.find((o) => o.id === arg.org || o.name === arg.org) : orgs[0];
  if (!org) throw new Error(`Organisasi "${arg.org}" tidak ditemukan. Tersedia: ${orgs.map((o) => `${o.name} (${o.id})`).join(', ')}`);
  info(`organisasi: ${org.name} (${org.id})${orgs.length > 1 ? ` — dari ${orgs.length} pilihan, pakai --org untuk memilih lain` : ''}`);

  langkah(2, `Menyiapkan project "${NAMA}" di region ${REGION}`);
  const { data: daftar } = await panggil(`${API}/v1/projects`, { token: TOKEN });
  const ada = (daftar || []).find((p) => p.name === NAMA && p.status !== 'INACTIVE' && p.status !== 'REMOVED');

  if (ada) {
    hasil.ref = ada.id || ada.ref;
    info(`project sudah ada, dipakai ulang: ${hasil.ref} (status ${ada.status})`);
  } else {
    hasil.dbPass = acak(24);
    const { data: baru } = await panggil(`${API}/v1/projects`, {
      method: 'POST',
      token: TOKEN,
      body: { name: NAMA, organization_id: org.id, region: REGION, db_pass: hasil.dbPass },
    });
    hasil.ref = baru.id || baru.ref;
    info(`project dibuat: ${hasil.ref}`);
    info('password database digenerate (ditampilkan di ringkasan akhir — simpan baik-baik)');
  }
  hasil.url = `https://${hasil.ref}.supabase.co`;

  langkah(3, 'Menunggu project siap (bisa 2-5 menit)');
  const batas = Date.now() + 10 * 60 * 1000;
  let status = '';
  while (Date.now() < batas) {
    const { data } = await panggil(`${API}/v1/projects/${hasil.ref}`, { token: TOKEN })
      .catch(async () => {
        const { data: list } = await panggil(`${API}/v1/projects`, { token: TOKEN });
        return { data: (list || []).find((p) => (p.id || p.ref) === hasil.ref) || {} };
      });
    status = data.status || 'TIDAK DIKETAHUI';
    if (status === 'ACTIVE_HEALTHY') { info('project ACTIVE_HEALTHY'); return; }
    info(`status: ${status} — menunggu…`);
    await tunggu(10000);
  }
  throw new Error(`Project belum aktif setelah 10 menit (status terakhir: ${status}). Coba jalankan ulang skrip ini nanti.`);
}

async function ambilKunci() {
  langkah(4, 'Mengambil API key project');
  let kunci;
  try {
    ({ data: kunci } = await panggil(`${API}/v1/projects/${hasil.ref}/api-keys?reveal=true`, { token: TOKEN }));
  } catch {
    ({ data: kunci } = await panggil(`${API}/v1/projects/${hasil.ref}/api-keys`, { token: TOKEN }));
  }
  const cari = (nama) => (kunci || []).find((k) => k.name === nama)?.api_key;
  hasil.anonKey = cari('anon') || hasil.anonKey;
  hasil.serviceKey = cari('service_role') || hasil.serviceKey;
  if (!hasil.anonKey) throw new Error('Anon key tidak terbaca dari Management API.');
  info(`anon key: ${hasil.anonKey.slice(0, 12)}… (publik, akan masuk config.js)`);
  info(`service_role: ${hasil.serviceKey ? sensor(hasil.serviceKey) : 'tidak terbaca'} — hanya dipakai di memori`);
}

async function jalankanSkema() {
  langkah(5, 'Memasang skema (tabel, indeks, trigger, RLS)');
  const sql = readFileSync(join(AKAR, 'supabase', 'schema.sql'), 'utf8');
  try {
    await panggil(`${API}/v1/projects/${hasil.ref}/database/query`, {
      method: 'POST',
      token: TOKEN,
      body: { query: sql },
    });
    hasil.skemaDijalankan = true;
    info('schema.sql dijalankan di database');
  } catch (err) {
    info(`tidak bisa menjalankan SQL otomatis: ${err.message}`);
    info('LANGKAH MANUAL: buka Dashboard → SQL Editor → tempel isi supabase/schema.sql → Run.');
  }
}

async function matikanPendaftaran() {
  langkah(7, 'Mematikan pendaftaran akun baru');
  try {
    await panggil(`${API}/v1/projects/${hasil.ref}/config/auth`, {
      method: 'PATCH',
      token: TOKEN,
      body: { disable_signup: true },
    });
    hasil.pendaftaranDimatikan = true;
    info('pendaftaran publik dimatikan — orang lain tidak bisa menumpang project Anda');
  } catch (err) {
    info(`gagal mematikan pendaftaran: ${err.message}`);
    info('LANGKAH MANUAL: Dashboard → Authentication → Sign In / Providers → matikan "Allow new users to sign up".');
  }
}

// ---------------------------------------------------------------- akun app --

async function siapkanAkun() {
  langkah(6, `Menyiapkan akun aplikasi untuk ${hasil.email}`);
  if (!hasil.serviceKey) {
    info('service_role key tidak tersedia — akun harus didaftarkan sendiri lewat halaman Pengaturan aplikasi.');
    return;
  }
  hasil.sandi = acak(20);
  const kepala = { apikey: hasil.serviceKey, Authorization: `Bearer ${hasil.serviceKey}` };

  try {
    const { data } = await panggil(`${hasil.url}/auth/v1/admin/users`, {
      method: 'POST',
      headers: kepala,
      body: { email: hasil.email, password: hasil.sandi, email_confirm: true },
    });
    info(`akun dibuat (id ${data.id}), email langsung terkonfirmasi`);
  } catch (err) {
    const sudahAda = err.status === 422 || /already been registered|already exists/i.test(JSON.stringify(err.body || ''));
    if (!sudahAda) throw err;

    const { data: cari } = await panggil(
      `${hasil.url}/auth/v1/admin/users?filter=${encodeURIComponent(hasil.email)}`,
      { headers: kepala },
    );
    const pengguna = (cari.users || cari || []).find?.((u) => u.email === hasil.email);
    if (!pengguna) throw new Error('Akun sudah ada tapi tidak bisa ditemukan untuk disetel ulang.');
    await panggil(`${hasil.url}/auth/v1/admin/users/${pengguna.id}`, {
      method: 'PUT',
      headers: kepala,
      body: { password: hasil.sandi, email_confirm: true },
    });
    info('akun sudah ada — sandinya disetel ulang ke sandi baru di bawah');
  }
}

// ---------------------------------------------------------------- config ----

function tulisConfig() {
  langkah(8, 'Menulis config.js');
  const berkas = join(AKAR, 'config.js');
  const lama = readFileSync(berkas, 'utf8');
  const baru = lama
    .replace(/supabaseUrl:\s*'[^']*'/, `supabaseUrl: '${hasil.url}'`)
    .replace(/anonKey:\s*'[^']*'/, `anonKey: '${hasil.anonKey}'`);
  if (baru === lama) throw new Error('Pola di config.js tidak cocok — periksa berkasnya.');
  if (hasil.serviceKey && baru.includes(hasil.serviceKey)) throw new Error('BATAL: service_role key hampir masuk config.js.');
  if (TOKEN && baru.includes(TOKEN)) throw new Error('BATAL: token akun hampir masuk config.js.');
  writeFileSync(berkas, baru);
  info(`config.js terisi: ${hasil.url}`);
}

// ------------------------------------------------------------------ jalan ---

try {
  if (TOKEN) {
    info(`token: ${sensor(TOKEN)} (hanya di memori proses ini)`);
    await sediakanProject();
    await ambilKunci();
    await jalankanSkema();
    await siapkanAkun();
    await matikanPendaftaran();
  } else {
    info('Mode tanpa token: memakai URL + anon key yang Anda berikan.');
    hasil.ref = (hasil.url.match(/https:\/\/([^.]+)\./) || [])[1] || null;
    await siapkanAkun();
    info('Skema dan pengaturan pendaftaran perlu Anda urus dari Dashboard (lihat README).');
  }

  if (arg['tulis-config']) tulisConfig();

  console.log(`
${'='.repeat(64)}
  RINGKASAN — simpan yang bertanda (simpan!), lalu hapus pesan ini dari layar
${'='.repeat(64)}
  Project ref     : ${hasil.ref}
  Project URL     : ${hasil.url}                      (publik, masuk config.js)
  Anon key        : ${hasil.anonKey}
  Dashboard       : https://supabase.com/dashboard/project/${hasil.ref}

  Akun aplikasi   : ${hasil.email}
  Sandi aplikasi  : ${hasil.sandi || '(dibuat sendiri lewat halaman Pengaturan)'}   (simpan!)
  Password DB     : ${hasil.dbPass || '(project sudah ada sebelumnya / dibuat manual)'}   (simpan!)

  Skema terpasang : ${hasil.skemaDijalankan ? 'ya' : 'BELUM — tempel supabase/schema.sql di SQL Editor'}
  Pendaftaran baru: ${hasil.pendaftaranDimatikan ? 'dimatikan' : 'masih terbuka — matikan dari Dashboard'}
${'='.repeat(64)}

  Berikutnya: node tools/cek-supabase.mjs --email ${hasil.email} --sandi '<sandi di atas>'
  ${TOKEN ? 'Lalu CABUT Personal Access Token di https://supabase.com/dashboard/account/tokens' : ''}
`);
} catch (err) {
  console.error(`\n  GAGAL: ${err.message}`);
  if (err instanceof GalatApi && err.status === 401) {
    console.error('  Token ditolak (401). Pastikan token masih berlaku dan disalin utuh.');
  }
  process.exit(1);
}
