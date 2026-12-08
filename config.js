// Konfigurasi opsional. Biarkan kosong bila Anda mengisi URL + anon key dari
// halaman Pengaturan di dalam aplikasi (nilainya tersimpan di browser, jadi
// repo tetap bersih dari key).
//
// Isi di sini hanya bila ingin aplikasi langsung tersambung tanpa setup manual
// di setiap perangkat. Anon key memang aman dipublikasikan SELAMA Row Level
// Security aktif di Supabase (lihat supabase/schema.sql).
//
// akunEmail + akunSandi membuat aplikasi masuk sendiri, tanpa formulir login.
// KEDUANYA SENGAJA DIBIARKAN KOSONG DI REPO dan baru diisi saat deploy dari
// GitHub Secret (lihat .github/workflows/pages.yml). Alasannya: sandi di repo
// publik pasti ditemukan pemindai kredensial otomatis dan tersimpan selamanya
// di riwayat git.
//
// Sadari konsekuensinya di situs hasil deploy: sandi itu terlihat oleh siapa
// pun yang membuka source halaman, jadi datanya memang terbuka untuk umum.
// Untuk menutup akses, me-reset sandi dari Dashboard Supabase adalah keharusan
// - menghapus nilainya di sini saja tidak cukup.
window.CATAT_BALIK = {
  supabaseUrl: 'https://gpsdplzkrxjcqmntjgsy.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imdwc2RwbHprcnhqY3FtbnRqZ3N5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2ODU4OTYsImV4cCI6MjExMjI2MTg5Nn0.KKY9WMyYgPZiEvX420ZqWI4PCLsDuJFDss8EKWFiFZ4',
  akunEmail: '',
  akunSandi: '',
};
