# Deployment Kravent Bike ke Rumahweb

Dokumen ini menyiapkan aplikasi untuk dijalankan sebagai satu aplikasi Node.js: Express menyajikan frontend Vite dari `dist` dan meneruskan endpoint `/api/*` ke handler yang sama dengan deployment Vercel. Tidak ada perubahan pada alur bisnis aplikasi.

## Prasyarat yang perlu dikonfirmasi ke Rumahweb

- Paket Node.js App mendukung Node.js 24.x dan aplikasi Express yang berjalan melalui entry point `server.js`.
- Aplikasi dapat menerima port dari environment variable `PORT`.
- Server dapat membuat koneksi keluar ke endpoint TiDB Cloud pada port yang dikonfigurasi.
- Jika TiDB Cloud memakai IP Access List, Rumahweb menyediakan IP egress yang dapat diizinkan.
- Pastikan batas transfer data paket sesuai kebutuhan aplikasi; “Unlimited Storage” tidak dengan sendirinya memastikan transfer data tanpa batas.

## 1. Siapkan TiDB Cloud

1. Pastikan cluster, database, dan user aplikasi tersedia. Jangan memakai kredensial root untuk aplikasi.
2. Izinkan koneksi dari IP egress hosting di IP Access List TiDB Cloud.
3. Jalankan `database/tidb_schema.sql` secara manual pada cluster yang benar.
4. Catat host, port yang ditampilkan TiDB Cloud, username, dan nama database. Contoh konfigurasi proyek menggunakan port `3306`; jika endpoint TiDB Anda meminta port lain, gunakan port dari dashboard TiDB.
5. Tidak ada migrasi atau penghapusan data yang dijalankan otomatis oleh server.

## 2. Siapkan aplikasi Node.js di cPanel

1. Buat Node.js Application dan pilih Node.js 24.x.
2. Unggah source proyek dan `package-lock.json` ke application root. Jangan mengunggah `.env` atau kredensial.
3. Isi startup file dengan `server.js`.
4. Tambahkan environment variables pada pengaturan aplikasi (jangan memakai awalan `VITE_` untuk rahasia).
5. Instal dependencies dan build dari terminal cPanel:

   ```sh
   npm ci
   npm run build
   ```

   Jika paket memasang production dependencies saja dan build di server tidak tersedia, jalankan `npm ci` dan `npm run build` di lingkungan Node.js 24, lalu unggah folder `dist` bersama source.

6. Restart aplikasi melalui pengelola Node.js cPanel. Untuk menjalankan dari terminal, gunakan `npm start`; jangan gunakan `npm run dev` di production.
7. Hubungkan domain ke aplikasi melalui cPanel setelah domain aktif, lalu aktifkan SSL website. Server memakai `PORT` dari hosting dan hanya menggunakan port 3000 sebagai fallback lokal.

`npm start` memerlukan `dist/index.html`, sehingga build harus selesai sebelum server dijalankan. `GET /health` memeriksa bahwa proses Express hidup; endpoint ini tidak menguji koneksi database.

## 3. Environment variables

Isi di panel environment variables Node.js cPanel. Jangan commit nilai rahasia.

```dotenv
DB_HOST=
DB_PORT=3306
DB_USER=
DB_PASSWORD=
DB_NAME=kravent_bike
DB_SSL=true
DB_SSL_CA=
ADMIN_ACCESS_PIN=
STAFF_ACCESS_PIN=
KARYAWAN_ACCESS_PIN=
```

- Gunakan nilai host dan port yang persis diberikan oleh TiDB Cloud.
- `DB_SSL` harus `true`; koneksi TLS memverifikasi sertifikat server. Jika cluster membutuhkan CA khusus, isi `DB_SSL_CA` dengan PEM (baris baru dapat ditulis sebagai `\n`) atau path file CA yang memang tersedia di server.
- Setiap PIN harus berupa empat digit yang unik, hanya disimpan di environment server, dan tidak boleh dikirim ke frontend.
- `.env.example` hanya contoh. Untuk pengujian lokal, salin menjadi `.env` dan isi sendiri; `.env` diabaikan Git.
- Nama lama `TIDB_HOST`, `TIDB_PORT`, `TIDB_USER`, `TIDB_PASSWORD`, `TIDB_DATABASE`, dan `TIDB_SSL_CA` masih diterima agar deployment lama dan skrip migrasi tetap kompatibel. Variabel `DB_*` di atas menjadi konfigurasi utama.
- `FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON` dan `FIRESTORE_DATABASE_ID` hanya diperlukan untuk impor satu kali dari Firestore. Jangan isi pada server production kecuali memang menjalankan proses impor yang direncanakan.

## 4. Pemeriksaan sebelum dipakai

1. Buka URL aplikasi dan pastikan halaman utama serta rute frontend langsung (misalnya halaman katalog) dapat dimuat.
2. Buka `/health`; respons yang diharapkan adalah `{"status":"ok"}`.
3. Uji pembuatan sesi dan pembacaan data dari aplikasi. Keduanya memerlukan koneksi TiDB serta skema yang sudah tersedia.
4. Uji login PIN untuk admin, staf, dan karyawan; pastikan data finance ditolak untuk role yang tidak berwenang.
5. Uji buat/edit booking, perubahan status, pengelolaan sepeda, transaksi/pengeluaran, laporan, dan ekspor PDF/Excel.
6. Uji upload foto terkompresi dan pastikan data tersimpan sesudah refresh.
7. Periksa log cPanel dan pastikan tidak ada kredensial atau private key di log.

Koneksi TiDB tidak dapat divalidasi sebelum environment variables, IP Access List, dan schema cluster production tersedia. Jangan jalankan `npm run migrate:tidb` atau `npm run export:tidb-sql` kecuali impor Firestore memang diinginkan dan sudah disetujui.
