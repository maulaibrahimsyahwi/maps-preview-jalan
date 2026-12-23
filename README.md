# JalanView — Preview Video Jalan Street View Otomatis

Aplikasi web **100% gratis (Rp 0, tanpa kartu kredit, tanpa API key wajib)** untuk melihat preview perjalanan rute tercepat dari titik mana saja ke tujuan mana saja di seluruh dunia dalam bentuk **pemutaran Street View otomatis bergaya video player**, tanpa perlu klik maju manual satu per satu.

## Fitur Utama

- **Pencarian Bebas di Seluruh Dunia:** Ketik nama tempat/alamat apa saja, tempel koordinat (`-6.1574, 106.9085`) atau tautan Google Maps, gunakan GPS (*Lokasi Saya*), atau klik langsung titik asal & tujuan di peta.
- **Rute Tercepat + Alternatif Multi-Moda:** Didukung OSRM gratis untuk moda **Mobil**, **Sepeda / Jalur Pintas**, dan **Jalan Kaki**, lengkap dengan instruksi belokan Bahasa Indonesia.
- **Auto-Playback Street View Rasa Video:**
  - Mengambil rangkaian foto jalan berurutan dari **KartaView (GrabMaps, CC-BY-SA)** — cakupan kuat di Indonesia & Asia Tenggara, termasuk panorama **360°** (bisa di-drag untuk lihat kiri/kanan saat *pause*) dan **Dashcam** dengan transisi *crossfade* halus.
  - **Auto-Fallback ke 3D Follow-Cam (MapLibre GL + OpenFreeMap 3D):** Jika ada ruas/gang tanpa foto jalan atau CDN bermasalah, player otomatis beralih mulus ke kamera terbang 3D sehingga video tidak pernah putus atau gelap.
  - **Opsional Mapillary Fallback:** Bisa tambahkan *Client Token* gratis Mapillary di menu Pengaturan untuk memperluas cakupan foto.
- **Kontrol Video Player Lengkap:**
  - Play / Pause (`Space`), Mundur/Maju 1 frame (`←` / `→`), Lompat ke Belokan Sebelumnya/Berikutnya (`Shift+←` / `Shift+→`).
  - Timeline Scrubber dengan indikator cakupan foto & penanda setiap belokan penting.
  - Atur kecepatan `0.5x`, `1x`, `2x`, `4x`, `8x`.
  - **Mode Belokan Saja:** Melewati jalan lurus panjang secara otomatis dan hanya memutar area persimpangan/belokan.
  - **Minimap Sinkron Interaktif:** Klik titik mana saja di garis rute pada minimap untuk langsung melompat ke lokasi tersebut.
  - **Simpan Rute Favorit** (`localStorage`) & **Share Link Rute** (parameter URL).

## Menjalankan Secara Lokal

```bash
npm install
npm run dev
```

Build produksi:

```bash
npm run build
npm run preview
```

Tidak memerlukan `.env` atau API key apa pun untuk langsung berjalan.
