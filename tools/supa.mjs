// Pembantu bersama untuk skrip Supabase (setup, cek, uji live).
// Tanpa dependensi: cukup fetch bawaan Node 18+.
//
// ATURAN RAHASIA: token akun (sbp_…) dan service_role key hanya boleh hidup di
// variabel lingkungan / memori proses. Tidak satu pun fungsi di sini menulis
// nilai itu ke berkas, dan `sensor()` dipakai sebelum apa pun dicetak.

export const API = 'https://api.supabase.com';

/** Potong rahasia agar aman tampil di terminal: "sbp_1234…cdef" */
export function sensor(rahasia) {
  const s = String(rahasia || '');
  if (s.length <= 12) return '***';
  return `${s.slice(0, 6)}…${s.slice(-4)} (${s.length} karakter)`;
}

export class GalatApi extends Error {
  constructor(pesan, { status, body, url } = {}) {
    super(pesan);
    this.status = status;
    this.body = body;
    this.url = url;
  }
}

/**
 * fetch + penanganan galat yang menjelaskan, bukan sekadar "failed".
 * Mengembalikan {status, data, headers}.
 */
export async function panggil(url, {
  method = 'GET', headers = {}, body, token, apikey, auth, terima = [200, 201, 202, 204],
} = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (auth) h.Authorization = `Bearer ${auth}`;
  if (apikey) h.apikey = apikey;
  if (body !== undefined && !h['Content-Type']) h['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch(url, {
      method,
      headers: h,
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
  } catch (err) {
    throw new GalatApi(`Tidak bisa menghubungi ${url}: ${err.message}`, { url });
  }

  const teks = await res.text();
  let data = null;
  if (teks) {
    try { data = JSON.parse(teks); } catch { data = teks; }
  }

  if (!terima.includes(res.status)) {
    const ringkas = typeof data === 'string' ? data.slice(0, 400) : JSON.stringify(data)?.slice(0, 400);
    throw new GalatApi(`HTTP ${res.status} dari ${url}\n      ${ringkas}`, { status: res.status, body: data, url });
  }
  return { status: res.status, data, headers: res.headers };
}

/** Sandi/ID acak kuat tanpa karakter yang membingungkan saat dibaca manual. */
export function acak(panjang = 20) {
  const huruf = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint32Array(panjang);
  crypto.getRandomValues(buf);
  return [...buf].map((n) => huruf[n % huruf.length]).join('');
}

export const uuid = () => crypto.randomUUID();

/** Parser argumen sederhana: --kunci nilai | --kunci=nilai | --saklar */
export function argumen(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const [kunci, nilaiLangsung] = a.slice(2).split('=');
    if (nilaiLangsung !== undefined) out[kunci] = nilaiLangsung;
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[kunci] = argv[++i];
    else out[kunci] = true;
  }
  return out;
}

export const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- pelaporan ----------

export function buatLaporan(judul) {
  const baris = [];
  let lulus = 0;
  const gagal = [];

  const cek = (nama, benar, detail = '') => {
    if (benar) { lulus++; baris.push(`  ok    ${nama}`); }
    else { gagal.push(nama); baris.push(`  GAGAL ${nama}${detail ? ` — ${detail}` : ''}`); }
    console.log(baris[baris.length - 1]);
    return benar;
  };

  const sama = (nama, dapat, harap) => cek(
    nama,
    JSON.stringify(dapat) === JSON.stringify(harap),
    `dapat ${JSON.stringify(dapat)}, diharapkan ${JSON.stringify(harap)}`,
  );

  const info = (teks) => { console.log(`  ·     ${teks}`); };

  const tutup = () => {
    console.log(`\n  ${judul}: ${lulus} lulus${gagal.length ? `, ${gagal.length} GAGAL` : ''}\n`);
    return gagal.length === 0;
  };

  return { cek, sama, info, tutup, get gagal() { return gagal; } };
}

/** Header standar PostgREST untuk permintaan sebagai pengguna yang login. */
export function headerRest(anonKey, accessToken, tambahan = {}) {
  return {
    apikey: anonKey,
    Authorization: `Bearer ${accessToken || anonKey}`,
    'Content-Type': 'application/json',
    ...tambahan,
  };
}

/** Login email+sandi, mengembalikan {access_token, user}. */
export async function masukSebagai(url, anonKey, email, sandi) {
  const { data } = await panggil(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    apikey: anonKey,
    body: { email, password: sandi },
  });
  return data;
}
