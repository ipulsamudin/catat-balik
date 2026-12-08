// Uji kontrak database Supabase untuk Catat Balik.
//
//   node tools/cek-supabase.mjs --email anda@contoh.com --sandi 'xxx'
//   (URL + anon key dibaca dari config.js bila tidak diberikan lewat argumen)
//
// Yang diuji bukan "apakah Supabase hidup", melainkan asumsi yang dipegang
// assets/js/sync.js: RLS benar-benar mengunci data, updated_at diisi server,
// upsert idempoten, FK balasan boleh dalam satu batch, dan soft delete ikut
// terbawa cursor. Memakai fetch langsung ke PostgREST/GoTrue supaya yang diuji
// persis protokol yang dipakai aplikasi.
//
// Semua baris uji diberi nama berawalan "ZZ-UJI" dan dihapus lagi di akhir.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { panggil, argumen, acak, uuid, buatLaporan, headerRest, masukSebagai } from './supa.mjs';

const AKAR = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = argumen();
const lap = buatLaporan('Cek Supabase');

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
const SERVICE = process.env.SUPABASE_SERVICE_KEY || arg['service-key'] || '';
const EMAIL = arg.email;
const SANDI = arg.sandi;

if (!URL_PROJ || !ANON) {
  console.error('\n  Belum ada URL/anon key. Isi config.js atau beri --url dan --anon-key.\n');
  process.exit(1);
}
if (!EMAIL || !SANDI) {
  console.error('\n  Wajib: --email dan --sandi akun aplikasi.\n');
  process.exit(1);
}

const TANDA = `ZZ-UJI-${acak(6)}`;
const rest = (jalur, opsi = {}) => panggil(`${URL_PROJ}/rest/v1/${jalur}`, opsi);
let token = '';
const dibuat = { people: [], entries: [] };
let penggunaUji = null;

console.log(`\n  Project : ${URL_PROJ}`);
console.log(`  Akun    : ${EMAIL}`);
console.log(`  Penanda : ${TANDA}\n`);

try {
  // 1 — RLS menolak akses tanpa login
  const { data: anonBaca } = await rest('entries?select=id&limit=5', { apikey: ANON });
  lap.cek('tanpa login tidak melihat baris apa pun', Array.isArray(anonBaca) && anonBaca.length === 0,
    `dapat ${JSON.stringify(anonBaca).slice(0, 120)}`);

  let tulisAnonDitolak = false;
  try {
    await rest('people', {
      method: 'POST', apikey: ANON,
      headers: { 'Content-Type': 'application/json' },
      body: [{ id: uuid(), nama: `${TANDA} anon` }],
    });
  } catch (err) {
    tulisAnonDitolak = [401, 403].includes(err.status);
  }
  lap.cek('tanpa login tidak bisa menulis', tulisAnonDitolak);

  // 2 — login
  const sesi = await masukSebagai(URL_PROJ, ANON, EMAIL, SANDI);
  token = sesi.access_token;
  lap.cek('login akun aplikasi berhasil', !!token && !!sesi.user?.id);
  const kepala = headerRest(ANON, token);
  const kepalaTulis = { ...kepala, Prefer: 'resolution=merge-duplicates,return=representation' };

  // Bentuk baris persis seperti bersihkan() di sync.js: SELALU seluruh kolom,
  // null bila kosong. PostgREST menolak array yang set kuncinya bergerigi
  // (PGRST102 "All object keys must match"), dan keseragaman inilah yang membuat
  // aplikasi aman mengirim satu batch campuran. created_at boleh null — trigger
  // di schema.sql yang mengisinya saat INSERT.
  const KOLOM_ENTRI = ['id', 'owner_id', 'arah', 'person_id', 'event_id', 'tanggal', 'jenis',
    'nominal', 'barang_nama', 'barang_jumlah', 'barang_satuan', 'nilai_taksir', 'balas_untuk_id',
    'catatan', 'created_at', 'deleted_at'];
  // nominal & nilai_taksir NOT NULL di skema, dan normalkanEntri() di db.js
  // memang selalu mengisinya dengan angka (0 bila tak relevan) — jadi baris uji
  // harus memegang jaminan yang sama, bukan menguruk semuanya dengan null.
  const BAWAAN_ENTRI = { nominal: 0, nilai_taksir: 0 };
  const barisEntri = (isi) => Object.fromEntries(KOLOM_ENTRI.map(
    (k) => [k, k === 'owner_id' ? sesi.user.id : (isi[k] ?? BAWAAN_ENTRI[k] ?? null)]));

  // 3 — struktur tabel.
  //     Sengaja TIDAK lewat introspeksi OpenAPI di /rest/v1/: Supabase kini
  //     membatasi endpoint itu ke service_role, sementara aplikasi hanya pernah
  //     memegang anon key + sesi pengguna. Meminta daftar kolomnya secara
  //     eksplisit menguji hal yang sama dengan lebih setia pada protokol yang
  //     dipakai sync.js — kolom yang tidak ada ditolak PostgREST dengan 400.
  for (const tabel of ['people', 'events', 'entries']) {
    let ada = true;
    let sebab = '';
    try {
      await rest(`${tabel}?select=id&limit=1`, { headers: kepala });
    } catch (err) {
      ada = false;
      sebab = err.body?.message || err.message;
    }
    lap.cek(`tabel ${tabel} ada`, ada, sebab);
  }

  const wajib = ['id', 'owner_id', 'arah', 'person_id', 'event_id', 'tanggal', 'jenis', 'nominal',
    'barang_nama', 'barang_jumlah', 'barang_satuan', 'nilai_taksir', 'balas_untuk_id', 'catatan',
    'created_at', 'updated_at', 'deleted_at'];
  let kolomLengkap = true;
  let kolomSebab = '';
  try {
    await rest(`entries?select=${wajib.join(',')}&limit=1`, { headers: kepala });
  } catch (err) {
    kolomLengkap = false;
    kolomSebab = err.body?.message || err.message;
  }
  lap.cek(`kolom entries lengkap sesuai klien (${wajib.length} kolom)`, kolomLengkap, kolomSebab);

  // 4 — tulis lalu baca kembali
  const orangId = uuid();
  const { data: orang } = await rest('people', {
    method: 'POST', headers: kepalaTulis,
    body: [{ id: orangId, nama: `${TANDA} Tamu`, hubungan: 'tetangga' }],
  });
  dibuat.people.push(orangId);
  lap.cek('insert orang berhasil', orang?.[0]?.id === orangId);
  lap.cek('owner_id terisi otomatis dari sesi', orang?.[0]?.owner_id === sesi.user.id);

  const masukId = uuid();
  const { data: entri } = await rest('entries', {
    method: 'POST', headers: kepalaTulis,
    body: [{
      id: masukId, arah: 'masuk', person_id: orangId, tanggal: '2026-01-01',
      jenis: 'uang', nominal: 200000, catatan: TANDA,
      updated_at: '2000-01-01T00:00:00Z', // sengaja ngawur: server harus menimpanya
    }],
  });
  dibuat.entries.push(masukId);
  lap.cek('insert entri berhasil', entri?.[0]?.id === masukId);

  // 5 — updated_at diisi server, bukan dipercaya dari klien
  const selisihDetik = Math.abs(Date.now() - new Date(entri?.[0]?.updated_at).getTime()) / 1000;
  lap.cek('updated_at diisi jam server (bukan nilai kiriman klien)',
    !String(entri?.[0]?.updated_at).startsWith('2000') && selisihDetik < 300,
    `updated_at=${entri?.[0]?.updated_at}, selisih ${Math.round(selisihDetik)} detik dari jam lokal`);

  // 6 — upsert idempoten (replay outbox tidak menggandakan)
  for (let i = 0; i < 2; i++) {
    await rest('entries', {
      method: 'POST', headers: kepalaTulis,
      body: [{ id: masukId, arah: 'masuk', person_id: orangId, tanggal: '2026-01-01', jenis: 'uang', nominal: 200000, catatan: TANDA }],
    });
  }
  const { data: ulang } = await rest(`entries?id=eq.${masukId}&select=id`, { headers: kepala });
  lap.sama('upsert id sama tiga kali tetap satu baris', ulang.length, 1);

  // 7 — FK balas_untuk_id boleh satu batch (deferrable initially deferred).
  //     Entri keluar sengaja ditaruh LEBIH DULU daripada entri yang ditunjuknya.
  const masuk2 = uuid();
  const keluar2 = uuid();
  let batchOk = true;
  let pesanBatch = '';
  try {
    await rest('entries', {
      method: 'POST', headers: kepalaTulis,
      body: [
        barisEntri({ id: keluar2, arah: 'keluar', person_id: orangId, tanggal: '2026-02-01', jenis: 'uang', nominal: 150000, balas_untuk_id: masuk2, catatan: TANDA }),
        barisEntri({ id: masuk2, arah: 'masuk', person_id: orangId, tanggal: '2026-01-15', jenis: 'uang', nominal: 150000, catatan: TANDA }),
      ],
    });
    dibuat.entries.push(keluar2, masuk2);
  } catch (err) {
    batchOk = false;
    pesanBatch = err.message.slice(0, 200);
  }
  lap.cek('entri balasan + entri asalnya boleh dalam satu batch', batchOk, pesanBatch);

  // 8 — soft delete ikut terbawa cursor sinkron
  const cursor = new Date(Date.now() - 5000).toISOString();
  await rest(`entries?id=eq.${masukId}`, {
    method: 'PATCH', headers: { ...kepala, Prefer: 'return=representation' },
    body: { deleted_at: new Date().toISOString() },
  });
  const { data: sejakCursor } = await rest(
    `entries?updated_at=gt.${encodeURIComponent(cursor)}&select=id,deleted_at`, { headers: kepala });
  const terbawa = sejakCursor.find((r) => r.id === masukId);
  lap.cek('baris ber-deleted_at tetap terbawa pull cursor', !!terbawa && !!terbawa.deleted_at,
    `terbawa=${!!terbawa}`);

  // 8b — DELETE sungguhan harus DITOLAK. Kredensial aplikasi tertanam di situs
  //      publik, jadi siapa pun bisa memanggil REST-nya; tanpa policy DELETE,
  //      yang terburuk hanya menandai terhapus, bukan memusnahkan.
  let hapusDitolak = false;
  let pesanHapus = '';
  try {
    await rest(`entries?id=eq.${masukId}`, { method: 'DELETE', headers: kepala });
    const { data: sisa } = await rest(`entries?id=eq.${masukId}&select=id`, { headers: kepala });
    // PostgREST membalas 204 walau tak ada baris yang kena policy; yang
    // menentukan adalah barisnya masih ada atau tidak.
    hapusDitolak = Array.isArray(sisa) && sisa.length === 1;
    pesanHapus = hapusDitolak ? '' : 'baris benar-benar terhapus dari server';
  } catch (err) {
    hapusDitolak = [401, 403, 404].includes(err.status);
    pesanHapus = hapusDitolak ? '' : err.message.slice(0, 160);
  }
  lap.cek('DELETE permanen ditolak (hanya soft delete yang diizinkan)', hapusDitolak, pesanHapus);

  // 9 — isolasi antar pengguna (perlu service_role untuk membuat akun uji)
  if (SERVICE) {
    const kepalaAdmin = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` };
    const emailUji = `uji-${acak(8).toLowerCase()}@catat-balik.test`;
    const sandiUji = acak(20);
    const { data: baru } = await panggil(`${URL_PROJ}/auth/v1/admin/users`, {
      method: 'POST', headers: kepalaAdmin,
      body: { email: emailUji, password: sandiUji, email_confirm: true },
    });
    penggunaUji = baru.id;
    const sesi2 = await masukSebagai(URL_PROJ, ANON, emailUji, sandiUji);
    const { data: lihat } = await rest('people?select=id', { headers: headerRest(ANON, sesi2.access_token) });
    lap.sama('pengguna lain tidak melihat data Anda', lihat.length, 0);

    let tulisAtasNamaOrangLain = false;
    try {
      await rest('people', {
        method: 'POST', headers: headerRest(ANON, sesi2.access_token),
        body: [{ id: uuid(), nama: `${TANDA} nyelonong`, owner_id: sesi.user.id }],
      });
      tulisAtasNamaOrangLain = true;
    } catch { /* ditolak, sesuai harapan */ }
    lap.cek('pengguna lain tidak bisa menulis atas nama Anda', !tulisAtasNamaOrangLain);
  } else {
    lap.info('uji isolasi antar pengguna dilewati (tidak ada service_role key)');
  }

  // 10 — pastikan hitungan akhir waras
  const { data: sisa } = await rest(`entries?catatan=eq.${TANDA}&select=id`, { headers: kepala });
  lap.sama('semua entri uji tercatat di server', sisa.length, dibuat.entries.length);
} catch (err) {
  lap.cek('jalannya pengujian tanpa galat tak terduga', false, err.message);
} finally {
  // bersih-bersih: baris uji dan akun uji tidak boleh tertinggal
  try {
    if (token) {
      const kepala = headerRest(ANON, token);
      // Policy DELETE sudah dicabut, jadi pengguna biasa TIDAK bisa memusnahkan
      // baris - itu memang yang diuji di atas. Untuk bersih-bersih dipakai
      // service_role (menembus RLS) bila tersedia; tanpa itu baris uji hanya
      // bisa ditandai terhapus, dan itu dilaporkan apa adanya.
      if (SERVICE) {
        const kepalaSvc = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
        for (const id of dibuat.entries) await rest(`entries?id=eq.${id}`, { method: 'DELETE', headers: kepalaSvc }).catch(() => {});
        for (const id of dibuat.people) await rest(`people?id=eq.${id}`, { method: 'DELETE', headers: kepalaSvc }).catch(() => {});
        const { data: sisa } = await rest(`entries?catatan=eq.${TANDA}&select=id`, { headers: kepala }).catch(() => ({ data: [] }));
        lap.sama('baris uji terhapus bersih', (sisa || []).length, 0);
      } else {
        const stempel = new Date().toISOString();
        for (const id of dibuat.entries) {
          await rest(`entries?id=eq.${id}`, { method: 'PATCH', headers: kepala, body: { deleted_at: stempel } }).catch(() => {});
        }
        for (const id of dibuat.people) {
          await rest(`people?id=eq.${id}`, { method: 'PATCH', headers: kepala, body: { deleted_at: stempel } }).catch(() => {});
        }
        lap.info(`baris uji ditandai terhapus, bukan dimusnahkan (tidak ada service_role key). Cari "${TANDA}" bila ingin membersihkan manual.`);
      }
    }
    if (penggunaUji && SERVICE) {
      await panggil(`${URL_PROJ}/auth/v1/admin/users/${penggunaUji}`, {
        method: 'DELETE', headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` },
      }).catch(() => {});
      lap.info('akun uji dihapus');
    }
  } catch (err) {
    console.error(`  (bersih-bersih tidak sempurna: ${err.message} — cari baris bernama ${TANDA})`);
  }
}

process.exit(lap.tutup() ? 0 : 1);
