# JalanView — Preview Video Jalan Street View Otomatis

Aplikasi web untuk melihat preview perjalanan rute tercepat dari titik mana saja ke tujuan mana saja di seluruh dunia dalam bentuk **pemutaran Street View otomatis bergaya video player**, tanpa perlu klik maju manual satu per satu.

**Live Demo:** https://maulaibrahimsyahwi.github.io/maps-preview-jalan/

## Fitur Utama

- **100% Gratis Langsung Jalan (Tanpa API Key Wajib):**
  - **KartaView (GrabMaps, CC-BY-SA)** dengan optimasi WebP ringan (~60–75 KB/frame) + *pre-buffering* 20 frame berurutan dan *buffer-aware playback* agar halus seperti video.
  - **Auto-Fallback ke Satelit Nyata (Esri World Imagery + Label Jalan) & Peta 3D (OpenFreeMap):** Saat melewati ruas/gang tanpa foto jalan, kamera otomatis beralih mulus ke *Satellite Follow-Cam* (bisa diganti ke *Peta 3D* dalam 1 klik).
  - **Tambal Celah Mapillary (Opsional, Gratis):** Masukkan *Mapillary Client Token* gratis di menu Pengaturan untuk otomatis menambal ruas yang belum tercakup KartaView.
  - **Tombol Cepat `Google SV`:** 1 klik membuka Google Street View langsung di koordinat & arah kamera saat ini tanpa perlu API key.
- **Mode Google Street View Penuh (Opsional — Bring Your Own API Key):**
  - Masukkan **Google Maps API Key** kamu sendiri di menu Pengaturan (disimpan lokal di browser saja) untuk cakupan **~99% jalan & gang Indonesia**.
  - Menggunakan 1 objek `StreetViewPanorama` per sesi sehingga 1 perjalanan penuh hanya terhitung **1 sesi** dari kuota gratis Google (5.000 sesi/bulan).
- **Pencarian Global & Kontrol Video Player Lengkap:**
  - Cari alamat/POI di seluruh dunia, tempel koordinat atau tautan Google Maps, GPS (*Lokasi Saya*), atau klik pin langsung di peta.
  - Play/Pause (`Space`), mundur/maju frame (`←`/`→`), lompat belokan (`Shift+←`/`Shift+→`), kecepatan `0.5x–8x`, **Mode Belokan Saja**, **Minimap sinkron klik-untuk-loncat**, **Simpan Favorit**, dan **Share Link Rute**.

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
