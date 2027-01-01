# Desain Vinyasa v1

Tanggal: 27 Desember 2026. Status: **disetujui Asna, 27 Desember 2026**. Belum ada kode.

## 1. Tujuan

Vinyasa adalah plugin Claude Code (skill + engine). Pengguna meminta rangkaian dengan bahasa
biasa, hasilnya PDF skematik yang layak dibaca engineer profesional.

Kenapa dibuat: skematik yang digambar langsung oleh AI biasanya buruk karena koordinatnya ditebak.
Di sini Claude hanya menulis netlist, dan engine yang menghitung posisi, wiring, serta gambarnya.

**Berhasil kalau** engineer lain bisa mereview desainnya dari PDF saja, tanpa membuka EDA dan tanpa
bertanya ke pembuatnya.

**Gagal kalau** gambarnya rapi tetapi tidak sesuai netlist, atau PDF memberi kesan sudah
terverifikasi padahal belum.

## 2. Batas v1

| Termasuk | Tidak termasuk |
|---|---|
| Skematik satu atau banyak halaman | PCB |
| Part apa pun, nomor LCSC opsional | Pustaka simbol siap pakai |
| PDF, SVG per halaman, laporan cek | Berkas KiCad atau `.epro2` |
| JSON yang bisa di-import ke EasyEDA lewat HolyLogic, asal semua part punya nomor LCSC | Simulasi |

## 3. Pendekatan

| Pendekatan | Untung | Rugi | Putusan |
|---|---|---|---|
| Engine mandiri, tata letak dipindah dari HolyLogic | Tanpa EasyEDA, bersih, mudah dirawat | Pemindahan jadi pekerjaan terbesar | **Dipilih Asna** |
| Membungkus HolyLogic dengan EasyEDA tiruan | Paling cepat | Kode PCB dan UI ikut terbawa | Ditolak |
| Membuat berkas KiCad, dicetak oleh KiCad | Hasil bisa diedit | Pengguna wajib memasang KiCad, tata letak tetap dihitung sendiri | Ditolak |

## 4. Alur

```
permintaan
   │  Claude + SKILL.md: pilih topologi, cek datasheet, tulis JSON
   ▼
folder desain (project.json + satu JSON per halaman)
   │  engine
   ▼
data pin ─► buat simbol ─► tata letak ─► cek koneksi ─► gambar ─► PDF + SVG + laporan
                                                │
                                                └─ ada error: PDF tidak dibuat
   │
   ▼
Claude membuka PDF, memperbaiki JSON bila kurang rapi, lalu menyerahkan
```

## 5. Format input

Satu desain adalah satu folder:

```
desain/
├── project.json
├── 01-power.json
├── 02-mcu.json
└── parts/              data pin tiap IC, konektor, dan transistor
```

`project.json`:

```json
{
  "title": "ESP32-C3 Sensor Node",
  "revision": "A",
  "date": "2026-12-27",
  "author": "...",
  "company": "",
  "status": "DRAFT",
  "pages": ["01-power.json", "02-mcu.json"]
}
```

Berkas halaman memakai format HolyLogic yang sekarang (`components`, `ref`, `lcsc`, `pins`, `group`,
`ports`, `rotation`, `mirror`, `newRow`, `sheet`), dengan tambahan opsional:

| Field | Letak | Isi |
|---|---|---|
| `title` | halaman | Judul halaman |
| `notes` | halaman | Daftar `{ "group", "text", "source" }`. `source` berisi rujukan datasheet |
| `value` | komponen | Menimpa nilai dari library, misalnya `10uF/16V` |
| `part` | komponen | Nama berkas di `parts/`. Wajib kalau `lcsc` kosong, kecuali R, C, L, dan dioda biasa |
| `symbol` | komponen | Menimpa jenis simbol, misalnya `ZENER` atau `NMOS`. Default-nya dari awalan `ref` |
| `dnp` | komponen | `true` untuk part yang tidak dipasang |

HolyLogic hanya membaca field yang ia kenal, jadi tambahan ini tidak merusak import ke EasyEDA.
Di Vinyasa `ref` **wajib** dan harus unik di seluruh desain, supaya BOM dan catatan tidak rancu.
Net bernama sama tersambung antarhalaman. Pin yang sengaja kosong ditulis `"NC"`.

Batasan import ke EasyEDA: HolyLogic menggambar kabel tanpa nama kalau sebuah net sinyal hanya punya
dua pin di satu halaman, sehingga net itu bisa putus dari halaman lain. Vinyasa selalu memberi nama
pada net lintas halaman, dan laporannya memperingatkan net mana yang berisiko kalau JSON-nya
di-import ke EasyEDA.

### Data pin dan simbol

Simbol digambar sendiri oleh Vinyasa. Yang diambil dari LCSC/EasyEDA hanya datanya, bukan gambarnya:

1. Engine mengambil nomor pin, nama pin, package, MPN, dan pabrikan berdasarkan nomor LCSC.
2. Claude mencocokkannya dengan tabel pinout di datasheet, lalu mengisi fungsi tiap pin
   (`input`, `output`, `power`, `ground`, `bidir`, `nc`) dan halaman datasheet-nya.
3. Hasilnya disimpan di `parts/`. Kalau keduanya berbeda, datasheet yang dipakai dan perbedaannya
   dilaporkan.
4. Engine menggambar simbolnya: input di kiri, output di kanan, power di atas, ground di bawah. IC
   berkaki banyak dikelompokkan menurut fungsi.

Part tanpa nomor LCSC langsung mulai dari datasheet. R, C, L, dioda, dan transistor memakai simbol
standar bergaya IEC. Data pin yang belum dicocokkan ditandai `UNVERIFIED`, juga di PDF.

**Lisensi.** Library EasyEDA mewajibkan sumbernya dicantumkan, termasuk untuk data komponen. Karena
itu setiap PDF yang memakai datanya, beserta README, memuat "Part data: JLCEDA/EasyEDA Official
Library" dengan tautan https://lceda.cn/ dan https://easyeda.com. Menggambar ulang mengurangi risiko
hak cipta, tetapi izin komersial di luar EasyEDA tetap tidak dinyatakan jelas. Risiko sisa ini
dicatat di README.

## 6. Isi PDF

Ukuran A3 landscape (1655 × 1170 unit, 1 unit = 0,72 pt). Vektor, teks bisa dicari.

- **Halaman skematik:** simbol dengan nama dan nomor pin, designator, nilai, kotak per blok
  fungsi, titik junction, tanda silang pada pin NC.
- **Rujukan halaman:** net yang dipakai di halaman lain diberi nomor halaman tujuannya, misalnya
  `I2C_SDA [2]`.
- **Catatan desain:** hitungan dan rujukan datasheet, dicetak di halaman skematiknya. Kalau tidak
  muat, pindah ke halaman catatan sebelum BOM.
- **Title block:** judul, halaman, revisi, tanggal, pembuat, status. Area ini tidak boleh ditimpa
  tata letak.
- **BOM di akhir:** ref, jumlah, nilai, package, MPN, pabrikan, LCSC, DNP.

- **Hasil pemeriksaan:** jumlah peringatan dan pin `UNVERIFIED` tercetak di title block, rinciannya
  di halaman catatan. Reviewer yang hanya memegang PDF tetap mengetahuinya.

`status` default-nya `DRAFT` dan tercetak jelas. Claude tidak boleh mengubahnya sendiri.
README dan teks bawaan PDF berbahasa Inggris. Isi catatan mengikuti bahasa pengguna.

## 7. Engine

TypeScript, dijalankan dengan Node 20 ke atas. Hasil build satu berkas `.mjs` ikut disimpan di repo,
jadi pemasang plugin tidak perlu `npm install`.

```
node engine/dist/vinyasa.mjs build <folder>   → <folder>/out/
node engine/dist/vinyasa.mjs check <folder>   → laporan saja
```

| Modul | Tugas |
|---|---|
| `spec` | Membaca dan memvalidasi JSON |
| `parts` | Mengambil data pin dan metadata dari API EasyEDA, menyimpannya di `parts/` |
| `symbols` | Membuat simbol dari data pin |
| `layout` | Penempatan dan wiring, dipindah dari `src/index.ts` HolyLogic |
| `verify` | Cek koneksi, terpisah dari `layout` |
| `scene` | Daftar garis, bentuk, dan teks per halaman |
| `render` | `scene` menjadi SVG dan PDF |

Keputusan teknis:

- **PDF dibuat dengan `pdfkit`, bukan lewat browser.** Pengguna tidak perlu Chrome atau Edge. SVG dan
  PDF berasal dari `scene` yang sama, jadi isinya tidak bisa berbeda.
- **Font berlisensi OFL ditanam** supaya Ω dan µ tampil sama di semua komputer.
- **`layout` tidak lagi memanggil `eda.*`.** Sisi skematik HolyLogic hanya memakai sekitar selusin
  fungsi EasyEDA, sehingga digantikan kanvas di memori.
- **API EasyEDA tidak resmi dan bisa berubah**, jadi semua aksesnya hanya lewat `parts`. Desain yang
  datanya sudah tersimpan tetap bisa dibangun offline.
- **Nama pabrikan** dibersihkan dari aksara Mandarin dalam kurung.

## 8. Pemeriksaan

| Error, PDF tidak dibuat | Peringatan, PDF tetap dibuat |
|---|---|
| Dua net menyatu (SHORT, MERGE) | Pin tidak disebut di JSON |
| Satu net terputus (SPLIT, FLOAT) | Net hanya punya satu pin |
| Pin atau part tidak ditemukan | Teks bertumpuk |
| `ref` atau nomor pin ganda | Nilai komponen kosong |
| Komponen keluar dari area gambar | Pin `UNVERIFIED` |
| | Jumlah pin tidak cocok dengan package |

Engine hanya menjamin gambar sesuai netlist. Kebenaran desain menjadi tugas skill: Claude wajib
mengecek pinout dan nilai ke datasheet, mencantumkan sumbernya di `notes`, dan menandai
`UNVERIFIED` kalau datasheet-nya tidak terbaca. Peringatan disampaikan ke pengguna, tidak
disembunyikan.

### Dua mode skill

| | `thorough` (default) | `quick` |
|---|---|---|
| Pemeriksaan engine | Ya | Ya |
| Pinout dicocokkan ke datasheet | Semua part | Hanya kalau diminta, selebihnya `UNVERIFIED` |
| Agent kedua memeriksa desain dan PDF | Ya | Tidak |
| Tercetak di title block | `Reviewed by AI` | `Not reviewed` |

Pengguna memilih lewat permintaannya, misalnya "mode hemat". Hasil review disimpan di field `review`
pada `project.json`. Isinya hanya boleh ditulis setelah agent kedua benar-benar selesai memeriksa,
dan tidak berlaku lagi kalau desainnya berubah sesudah itu.

## 9. Pengujian

1. **Regresi terhadap HolyLogic, sekali di awal dan hanya lokal.** Lima spec di `Designs/` dijalankan
   di kedua engine dengan geometri simbol dan ukuran area yang sama. Posisi komponen dan kabelnya
   harus identik. Setelah lolos, tata letak Vinyasa boleh berkembang sendiri, jadi gambar di PDF dan
   di EasyEDA tidak dijamin sama.
2. **Uji korslet.** Geometri yang sengaja dirusak, buatan sendiri, diberikan langsung ke `verify` dan
   harus tertangkap: SHORT, MERGE, SPLIT, FLOAT, dan net putus antarhalaman.
3. **Uji PDF.** Jumlah halaman benar, dan semua ref, nilai, serta nama net ditemukan di teksnya.
4. **Pemeriksaan mata** oleh Asna untuk kerapian.

Uji otomatis memakai data pin buatan sendiri supaya tidak bergantung pada jaringan.

## 10. Isi repo

```
vinyasa/
├── .claude-plugin/        plugin.json, marketplace.json
├── skills/vinyasa/        SKILL.md dan rujukannya
├── engine/                src, test, dist
├── examples/              ldo-3v3, esp32c3-sensor-node (JSON + PDF)
├── docs/
├── README.md
└── LICENSE                Apache-2.0
```

- Lisensi Apache-2.0, sama dengan SDK yang menjadi dasar HolyLogic.
- Repo HolyLogic hanya dibaca, tidak diubah.
- Tidak boleh ada nama, path, atau data proyek kerja di repo ini, termasuk di komentar kode dan
  contoh. Dicek dengan pencarian kata sebelum push pertama.
- Commit dan push hanya atas perintah Asna.

## 11. Urutan pengerjaan

1. Pindahkan tata letak dan `verify`, sampai regresi identik.
2. `parts`, `symbols`, `scene`, dan `render`, sampai LDO menjadi PDF satu halaman.
3. Title block, catatan, rujukan halaman, dan BOM.
4. Rapikan tata letak: ruang kosong dan tabrakan teks.
5. SKILL.md, contoh, README, dan uji pasang plugin.

## 12. Diserahkan ke pembuat

Struktur internal modul, pustaka uji, pilihan font OFL, format cache, dan detail visual title block.
