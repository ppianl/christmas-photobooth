# Christmas Photo Booth System (Navy Blue Edition)

Sistem Photo Booth Natal lengkap dengan **Dashboard Operator**, **Layar Kiosk Tablet Fullscreen**, **Auto-Tethering DSLR**, **Auto-Compositing Frame PNG Resolusi Tinggi**, dan **Skema Privasi `1 QR = 1 Client`** (mendukung Cloud Storage Google Drive / Cloudflare R2 maupun Offline Local Hotspot).

---

## 1. Menjalankan Server di Laptop

1. Masuk ke folder project `C:\laragon\www\christmas-photobooth`
2. Salin `.env.example` menjadi `.env` (opsional — bisa juga diatur langsung dari menu **⚙️ Pengaturan** di Dashboard).
3. Jalankan server:
   - Klik dua kali `start-photobooth.bat`, **atau**
   - Jalankan di terminal: `npm start`
4. Buka di browser Laptop:
   - **Dashboard Operator:** `http://localhost:3000/`
   - **Layar Kiosk Tablet:** `http://<IP-Laptop>:3000/kiosk` (atau klik tombol *Buka Layar Tablet* / salin *URL Tablet* di Dashboard).

---

## 2. Pengaturan Kamera DSLR (USB Tethering)

1. Hubungkan kamera DSLR ke Laptop menggunakan kabel **USB Tethering**.
2. Buka software tethering di Laptop (misal **digiCamControl**, **Canon EOS Utility**, atau **Nikon Camera Control Pro**).
3. Arahkan folder penyimpanan foto tethering ke:
   `C:\laragon\www\christmas-photobooth\tether-inbox`
   *(atau ubah path folder watch di menu **⚙️ Pengaturan** Dashboard).*
4. Pastikan kamera menyimpan format **JPG** (atau RAW+JPG — sistem otomatis hanya memproses file `.jpg`/`.jpeg`/`.png`).

---

## 3. Pengaturan Tablet / Tab (Fullscreen Kiosk)

1. Sambungkan Tablet ke jaringan Wi-Fi / Mobile Hotspot yang sama dengan Laptop.
2. Buka browser Chrome/Safari di Tablet ke alamat yang tampil di Dashboard (misal `http://192.168.137.1:3000/kiosk`).
3. Tekan tombol **⛶ Fullscreen** di pojok kanan atas Tablet (atau pilih *Add to Home Screen* agar tampil penuh tanpa address bar).
4. **Tombol Rahasia Operator di Tablet:** Ketuk logo **★** di pojok kiri atas Tablet **5 kali** berturut-turut (PIN default: `2512`) untuk membuka tombol *Buat Sesi Baru*, *Simulasi Jepret*, atau *Reset Kiosk*.

---

## 4. Memilih Skema Distribusi QR ("1 QR = 1 Client")

Setiap sesi menghasilkan token kriptografis acak (contoh: `PB-8F3A9C`) dan folder terisolasi sehingga klien tidak bisa menebak atau mengakses foto klien lain.

### Opsi A — Cloud Storage Otomatis (Jika Venue Ada Internet)
1. **Google Drive API:**
   - Buat Project & **Service Account** di Google Cloud Console, aktifkan **Google Drive API**.
   - Unduh file JSON key Service Account ke `config/gdrive-service-account.json`.
   - Buat satu folder induk di Google Drive Anda, lalu **Share** folder tersebut ke alamat email Service Account (`...@...gserviceaccount.com`) dengan akses **Editor**.
   - Masukkan **Folder ID** ke menu **⚙️ Pengaturan → Opsi A: Google Drive API** dan klik **Tes Koneksi**.
2. **Cloudflare R2 (Dengan Domain Sendiri — Disarankan):**
   - Masuk ke **Cloudflare Dashboard → R2 Object Storage → Create bucket** (misal `christmas-photobooth`).
   - Buka tab **Settings → Public Access → Custom Domains → Connect Domain**, lalu masukkan subdomain dari domain Anda (misal `foto.domainanda.com`). Cloudflare otomatis membuat DNS record & SSL HTTPS-nya.
   - Buka **R2 Overview → Manage R2 API Tokens → Create API Token**:
     - Permissions: **Object Read & Write**
     - Scope: Apply to specific bucket (`christmas-photobooth`)
     - Simpan **Account ID**, **Access Key ID**, dan **Secret Access Key**.
   - Di Dashboard Operator Photo Booth, buka **⚙️ Pengaturan → Opsi A: Cloudflare R2**, isi kredensial + `R2 Public Base URL` (`https://foto.domainanda.com`), lalu klik **🔍 Tes Koneksi Distribusi** dan **💾 Simpan Pengaturan**.
   - Setiap sesi selesai, sistem otomatis meng-upload strip HD, preview ringan, 3 foto mentah DSLR, arsip `.zip`, dan halaman galeri privat ke `https://foto.domainanda.com/Session_PB-XXXXXX/index.html` lalu mengubahnya menjadi QR Code.

---

## 5. Menyimpan Kode ke GitHub Secara Aman

Project sudah dilengkapi `.gitignore` sehingga folder `node_modules/`, `.env`, `storage/` (foto klien & secret R2 di `settings.json`), dan `tether-inbox/` **tidak ikut ter-upload**.

```bash
git init
git add .
git commit -m "Initial commit: Christmas Photo Booth"
git branch -M main
git remote add origin https://github.com/USERNAME/christmas-photobooth.git
git push -u origin main
```

> **Perlindungan Anti-Macet:** Jika internet venue tiba-tiba terputus saat upload Cloud, sistem otomatis melakukan fallback ke QR Server Lokal agar antrean photo booth tidak macet, dan Operator bisa menekan **Retry Upload Cloud** saat sinyal kembali.

### Opsi B — Offline Local Hotspot (Jika Venue Susah Sinyal)
1. Nyalakan **Mobile Hotspot** di Windows Laptop (`192.168.137.1`).
2. Di **⚙️ Pengaturan**, pilih **Opsi B: Offline Local Hotspot**, pilih IP Hotspot Laptop, dan isi Nama Wi-Fi (SSID) & Password.
3. Klien cukup menyambungkan HP ke Wi-Fi Hotspot tersebut sebentar, memindai QR di Tablet, dan langsung mengunduh Photo Strip (HD), foto satuan DSLR, atau **Download Semua (ZIP)**.

---

## 5. Kustomisasi Template Frame Strip PNG

3 template frame Natal resolusi tinggi (`1200x3600` px) sudah tersedia di `public/frames/`:
- `frame-1-navy-gold.png` (*Royal Navy & Gold*)
- `frame-2-winter-frost.png` (*Winter Frost & Silver*)
- `frame-3-festive-holly.png` (*Midnight Holly & Lights*)

Anda dapat mengganti gambar PNG tersebut dengan desain Canva/Photoshop Anda sendiri (ukuran `1200x3600` px dengan 3 kotak transparan di posisi slot pada `config/frames.json`).
