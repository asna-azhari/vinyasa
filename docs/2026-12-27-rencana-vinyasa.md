# Vinyasa v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plugin Claude Code yang mengubah netlist JSON menjadi PDF skematik profesional.

**Architecture:** Logika tata letak HolyLogic dipindah ke TypeScript murni di atas kanvas memori, dan dibuktikan identik dengan aslinya. Data pin menghasilkan simbol sendiri. `layout` menghasilkan `Drawing`, `verify` memeriksanya secara terpisah, lalu `scene` menjadi SVG dan PDF.

**Tech Stack:** TypeScript, Node ≥ 20, esbuild, vitest, pdfkit 0.21.

**Spec:** `docs/2026-12-27-desain-vinyasa.md`

## Global Constraints

- Semua path di bawah relatif terhadap akar repo ini.
- **Tidak ada `git commit` atau `git push`.** Langkah penutup tiap tugas adalah menjalankan seluruh uji dan melaporkan hasilnya. Commit hanya atas perintah Asna.
- Repo HolyLogic (disebut `$HL`) hanya dibaca. Berkas sementara regresi ditaruh di `engine/.regression/` yang masuk `.gitignore`.
- Tidak boleh ada nama, path, atau data proyek kerja di repo, termasuk di komentar yang ikut terpindah dari HolyLogic.
- Komentar kode, pesan CLI, README, dan teks bawaan PDF berbahasa Inggris.
- Grid 5 unit, 1 unit = 0,72 pt, halaman A3 landscape 1655 × 1170 unit. Y ke atas di `Drawing`, dibalik hanya di `render`.
- PDF tidak dibuat kalau ada error. `status` default `DRAFT`.
- Hanya `parts/easyeda.ts` yang boleh mengakses jaringan.
- Teks atribusi persis: `Part data: JLCEDA/EasyEDA Official Library` dengan tautan `https://lceda.cn/` dan `https://easyeda.com`.
- Gambar simbol dari EasyEDA tidak boleh disimpan atau digambar, hanya datanya.

## Review Focus

1. **IC dengan beberapa pin bernama sama** (`GND` tiga kali) dan JSON memakai nama: semua pin senama ikut net itu, bukan hanya yang pertama. Diuji di Tugas 3.
2. **PDF lama masih terbuka di viewer Windows** (EBUSY/EPERM): pesan jelas yang meminta menutup berkasnya, berkas lama tidak rusak. Diuji di Tugas 6.
3. **Part belum ada di cache dan jaringan mati:** error menyebut nomor LCSC dan berkas `parts/` yang dibutuhkan. Diuji di Tugas 4.
4. **Halaman terlalu padat:** error menyebut komponen yang keluar dan menyarankan memecah halaman. Diuji di Tugas 7.
5. **JSON dengan BOM atau path folder berspasi:** tetap berjalan. Diuji di Tugas 3 dan 6.

## Struktur berkas

```
engine/
├── package.json, tsconfig.json, build.mjs
├── assets/                 font OFL + teks lisensinya
├── src/
│   ├── types.ts            tipe bersama
│   ├── cli.ts, build.ts    perintah dan urutan kerja
│   ├── spec.ts             baca + validasi
│   ├── parts/              easyeda.ts (jaringan), store.ts (berkas parts/)
│   ├── symbols/            passive.ts, box.ts, index.ts
│   ├── layout/             constants, geometry, nets, canvas, patterns, place, wire, groups, index
│   ├── verify.ts
│   ├── scene/              sheet.ts, schematic.ts, notes.ts, bom.ts, text.ts
│   └── render/             svg.ts, pdf.ts
├── test/                   uji + fixtures buatan sendiri
└── dist/vinyasa.mjs
```

---

### Task 1: Pindahkan tata letak, buktikan identik

**Files:**
- Create: `engine/package.json`, `engine/tsconfig.json`, `.gitignore`, `engine/src/types.ts`, `engine/src/layout/*.ts`
- Create: `engine/scripts/regression.mjs`
- Test: `engine/test/layout.test.ts`

**Interfaces:**
- Consumes: `$HL/Extention/pro-api-sdk/src/index.ts` baris 33–333, 561–606, 669–731, 867–915, 1531–1750, 1844–4026, dan `applyDesign` 4028–5012; `$HL/Test Designs/sch/harness.ts`; `$HL/Test Designs/sch/lib.json`.
- Produces (`types.ts`, dipakai semua tugas):

```ts
export type PortDirection = 'IN' | 'OUT' | 'BI';
export type FlagKind = 'Power' | 'Ground' | 'AnalogGround' | 'ProtectGround';
export interface PinGeometry { number: string; name: string; x: number; y: number; length: number }
export interface SymbolGeometry { pins: PinGeometry[]; center: { x: number; y: number } }
export interface Area { left: number; bottom: number; width: number; height: number }
export interface SpecEntry {
  ref: string; lcsc?: string; part?: string; symbol?: string; value?: string; dnp?: boolean;
  group?: string; rotation?: number; mirror?: boolean; newRow?: boolean;
  pins: Record<string, string>; ports?: Record<string, PortDirection>;
}
export interface PlacedPart { ref: string; x: number; y: number; rotation: number; mirror: boolean; pins: PinGeometry[] }
export interface Wire { line: number[]; net?: string; labelAt?: { x: number; y: number } }
export interface Flag { kind: FlagKind | `Port-${PortDirection}`; net: string; x: number; y: number; rotation: number }
export interface Drawing {
  parts: PlacedPart[]; wires: Wire[]; flags: Flag[];
  boxes: { title: string; x: number; y: number; w: number; h: number }[];
  problems: string[]; outside: string[];
}
```

- Produces (`layout/index.ts`): `layoutPage(entries: SpecEntry[], symbols: Map<string, SymbolGeometry>, options: { area: Area; crossPageNets: Set<string> }): Drawing`. Kunci `symbols` adalah `ref`. Fungsi ini sinkron dan tanpa state modul.
- Produces (`layout/nets.ts`): `classifyPin(name: string): FlagKind | null`, `sanitiseNetName(raw: string): string`, `isNoConnect(text: string): boolean`.

- [ ] **Step 1: Buat proyek.** `package.json` bertipe `module`, skrip `test` = `vitest run`, `typecheck` = `tsc --noEmit`, `build` = `node build.mjs`. `tsconfig` memakai `strict`. `.gitignore`: `node_modules/`, `engine/.regression/`.

- [ ] **Step 2: Tulis uji yang gagal** di `layout.test.ts` dengan geometri buatan sendiri (resistor: pin di x = ±20, panjang 10):

```ts
const R = { center: { x: 0, y: 0 }, pins: [
  { number: '1', name: '1', x: -20, y: 0, length: 10 },
  { number: '2', name: '2', x: 20, y: 0, length: 10 }] };
const area = { left: 10, bottom: 10, width: 1635, height: 1150 };
const divider = [
  { ref: 'R1', pins: { 1: '+5V', 2: 'MID' } },
  { ref: 'R2', pins: { 1: 'MID', 2: 'GND' } }];
const run = () => layoutPage(divider, new Map([['R1', R], ['R2', R]]), { area, crossPageNets: new Set() });

test('voltage divider stands upright in one column', () => {
  const [r1, r2] = run().parts;
  expect(r1.x).toBe(r2.x);
  expect(r1.y).toBeGreaterThan(r2.y);
});
test('layout is deterministic and keeps no module state', () => expect(run()).toEqual(run()));
test('everything lands on the 5-unit grid', () => {
  for (const p of run().parts) { expect(p.x % 5).toBe(0); expect(p.y % 5).toBe(0); }
});
test.each([['+24V_IN', 'Power'], ['AGND', 'AnalogGround'], ['VSS_PD', 'Ground'], ['SENSE_IN', null]])(
  'classifyPin %s', (name, kind) => expect(classifyPin(name)).toBe(kind));
```

- [ ] **Step 3: Jalankan**, `npm test`. Harapan: gagal karena `layoutPage` belum ada.

- [ ] **Step 4: Pindahkan kodenya.** Aturan pemindahan:
  - `canvas.ts` menggantikan `eda.*` dengan kelas `Canvas`: `createPart`, `createWire`, `createFlag`, `createPort`, `createBox`. Transformasi pin mengikuti `MockComponent.world()` di harness: cermin X dulu, baru rotasi.
  - Pin tetap berupa potret: setelah komponen bergerak, pin dibaca ulang seperti aslinya.
  - `getState_X()` dan sejenisnya menjadi properti biasa, dan `async` dihapus.
  - `SHEET` menjadi `options.area`.
  - Cabang untuk kanvas yang sudah berisi komponen dihapus: `blank` selalu benar, `baseGap` = 0.
  - Dialog, toast, dan i18n dihapus. Pesannya masuk `problems`, komponen yang keluar area masuk `outside`.
  - Nilai konstanta dan urutan operasi tidak diubah. Alasan penting di komentar dipertahankan dalam bahasa Inggris, tanpa nama proyek.

- [ ] **Step 5: Jalankan** `npm test && npm run typecheck`. Harapan: lolos.

- [ ] **Step 6: Tulis `regression.mjs`.** Skrip menyalin `$HL/Test Designs/sch` ke `engine/.regression/`, menyesuaikan path SDK di salinan `run.py`, menjalankan harness asli, lalu menjalankan `layoutPage` dengan geometri `lib.json` yang sama. Titik pusat: dua pin = tengah garis pin, selain itu pusat bbox yang di-snap. `crossPageNets` kosong. Yang dibandingkan: posisi dan seluruh pin tiap komponen, garis dan nama kabel, posisi label, flag, serta kotak grup.

- [ ] **Step 7: Jalankan** `node scripts/regression.mjs`. Harapan: `5/5 identical` untuk `esp32c3-sensor-node`, `esp32c3-usbc-board`, `ldo-5v-to-3v3`, `page2-i2c-lis2dw12`, `test-divider`. Kalau berbeda, perbaiki pemindahannya, bukan pembandingnya.

- [ ] **Step 8: Checkpoint.** Laporkan hasil uji dan regresi. Setelah lolos, regresi ini tidak dipakai lagi sebagai gerbang.

---

### Task 2: Pemeriksa koneksi

**Files:**
- Create: `engine/src/verify.ts`
- Test: `engine/test/verify.test.ts`

**Interfaces:**
- Consumes: `Drawing`, `SpecEntry`, `sanitiseNetName`, `isNoConnect`.
- Produces: `verifyDesign(pages: { file: string; entries: SpecEntry[]; drawing: Drawing }[]): Finding[]` dan di `types.ts`:

```ts
export interface Finding {
  level: 'error' | 'warning';
  code: 'SHORT' | 'MERGE' | 'SPLIT' | 'FLOAT' | 'UNKNOWN_PIN' | 'UNKNOWN_PART' | 'DUPLICATE' | 'OUTSIDE' | 'INVALID'
    | 'UNLISTED_PIN' | 'SINGLE_PIN_NET' | 'TEXT_OVERLAP' | 'NO_VALUE' | 'UNVERIFIED' | 'PIN_COUNT' | 'EASYEDA_SPLIT';
  page?: string; message: string;
}
```

`verify.ts` tidak boleh meng-import apa pun dari `layout/` selain `nets.ts`.

- [ ] **Step 1: Tulis uji yang gagal.** `Drawing` ditulis tangan, bukan dihasilkan `layoutPage`:
  - kabel `A` yang ujungnya menyentuh tengah kabel `B` → satu `SHORT` yang memuat kedua nama;
  - dua kabel yang hanya bersilangan tanpa ujung bertemu → tidak ada temuan;
  - pin net `A` dan `B` tersambung lewat kabel tanpa nama → `MERGE`;
  - dua pin net `A` di dua kabel tanpa nama yang terpisah → `SPLIT`;
  - dua pin net `A` di dua kabel terpisah yang sama-sama bernama `A` → bersih;
  - pin bernet tanpa kabel → `FLOAT`;
  - net `SDA` di dua halaman, kabel di halaman kedua tanpa nama → `SPLIT` yang menyebut kedua berkas;
  - pin `NC` tanpa kabel → tidak ada temuan.

- [ ] **Step 2: Jalankan**, harapan gagal. **Step 3: Implementasikan** dengan union-find seperti `harness.ts`, tetapi pengelompokan lewat nama berlaku untuk seluruh halaman. **Step 4: Jalankan**, harapan lolos. **Step 5: Checkpoint.**

---

### Task 3: Membaca dan memvalidasi input

**Files:**
- Create: `engine/src/spec.ts`
- Test: `engine/test/spec.test.ts`

**Interfaces:**
- Produces:

```ts
export interface Note { group?: string; text: string; source?: string }
export interface Page { file: string; title: string; entries: SpecEntry[]; notes: Note[] }
export interface Project { title: string; revision: string; date: string; author: string; company: string; status: string; review?: { by: string; date: string; hash: string }; pages: Page[] }
export function loadProject(folder: string): { project: Project; findings: Finding[] };
export function resolvePins(entry: SpecEntry, pins: { number: string; name: string }[]): { nets: Record<string, string>; findings: Finding[] };
```

`nets` berkunci nomor pin. `loadProject` tidak melempar exception untuk isi yang salah, melainkan mengembalikan `Finding` ber-level error.

- [ ] **Step 1: Tulis uji yang gagal:**
  - `status` kosong → `DRAFT`; `title` halaman kosong → nama berkas tanpa ekstensi;
  - `ref` hilang → `INVALID`; `ref` sama di dua halaman → `DUPLICATE` yang menyebut kedua berkas;
  - `ports` berisi selain `IN`/`OUT`/`BI` → `INVALID`;
  - field `sheet` → peringatan `INVALID` berisi `"sheet" is ignored`;
  - field berawalan `_` diabaikan; berkas ber-BOM terbaca; JSON rusak → `INVALID` dengan nama berkas;
  - `resolvePins`: kunci `"3"` cocok ke nomor lebih dulu, baru nama; kunci `GND` pada IC dengan tiga pin `GND` mengisi **ketiganya**; kunci tak dikenal → `UNKNOWN_PIN`; pin tak disebut → peringatan `UNLISTED_PIN`; `"NC"` dan `""` tidak menghasilkan net, tetapi pin dianggap disebut.

- [ ] **Step 2: Jalankan**, harapan gagal. **Step 3: Implementasikan.** **Step 4: Jalankan**, harapan lolos. **Step 5: Checkpoint.**

---

### Task 4: Data part

**Files:**
- Create: `engine/src/parts/easyeda.ts`, `engine/src/parts/store.ts`
- Test: `engine/test/parts.test.ts`, `engine/test/fixtures/easyeda-synthetic.json`

**Interfaces:**
- Produces:

```ts
export type PinType = 'input' | 'output' | 'power' | 'ground' | 'bidir' | 'passive' | 'nc';
export interface PartPin { number: string; name: string; type: PinType; group?: string }
export interface PartData {
  mpn: string; manufacturer: string; package: string; value?: string; lcsc?: string;
  source: 'easyeda' | 'datasheet';
  datasheet?: { title: string; page: string };
  verified: boolean; pins: PartPin[];
}
export function parseEasyeda(json: unknown): PartData;
export function fetchPart(lcsc: string): Promise<PartData>;
export function loadPart(folder: string, key: string): PartData | undefined;
export function savePart(folder: string, key: string, part: PartData): void;
export function checkPart(key: string, part: PartData): Finding[];
```

Format API, sudah dicek 27 Desember 2026: `GET https://easyeda.com/api/products/<LCSC>/components`. Pin adalah entri `result.dataStr.shape[]` berawalan `P~`, dipisah `^^`: segmen 3 kolom 4 = nama, segmen 4 kolom 4 = nomor. Metadata di `result.dataStr.head.c_para` (`Manufacturer`, `Manufacturer Part`, `package`, `Value`). `result.subparts` bisa berisi unit tambahan, dan pin semua unit digabung menjadi satu part.

- [ ] **Step 1: Tulis uji yang gagal** memakai fixture buatan sendiri dengan struktur di atas:
  - nama dan nomor pin terbaca; pin dari dua `subparts` tergabung tanpa nomor ganda;
  - `Manufacturer` `SAMSUNG(三星)` menjadi `SAMSUNG`;
  - tipe awal: `classifyPin` Power → `power`, ground → `ground`, `NC` → `nc`, selain itu `bidir`; `verified` selalu `false`;
  - `checkPart`: `verified: true` tanpa `datasheet.page` → `INVALID`; nomor pin ganda → `DUPLICATE`; belum verified → `UNVERIFIED`, kecuali R, C, L dua kaki;
  - `checkPart`: package `SOT-23-6` dengan 5 pin → `PIN_COUNT`; `LQFP-48` dengan 49 pin (exposed pad) → tidak ada; package tanpa angka pin yang jelas → tidak ada;
  - `fetch` yang gagal → pesan memuat `C6186` dan `parts/C6186.json`.

- [ ] **Step 2: Jalankan**, harapan gagal. **Step 3: Implementasikan.** Pakai `fetch` Node dengan batas 30 detik dan tanpa data pribadi di header. **Step 4: Jalankan**, harapan lolos.

- [ ] **Step 5: Uji langsung sekali** dengan `C6186`. Harapan: 4 pin, `1 GND`, `2 VOUT`, `3 VIN`, `4 VOUT`. **Step 6: Checkpoint.**

---

### Task 5: Simbol sendiri

**Files:**
- Create: `engine/src/symbols/passive.ts`, `engine/src/symbols/box.ts`, `engine/src/symbols/index.ts`
- Test: `engine/test/symbols.test.ts`

**Interfaces:**
- Produces di `types.ts`, dipakai Tugas 6 sampai 8:

```ts
export type Item =
  | { t: 'line'; points: number[]; width: number; color: string }
  | { t: 'poly'; points: number[]; width: number; color: string; fill?: string }
  | { t: 'arc'; cx: number; cy: number; r: number; from: number; to: number; width: number; color: string }
  | { t: 'circle'; cx: number; cy: number; r: number; width: number; color: string; fill?: string }
  | { t: 'text'; x: number; y: number; text: string; size: number; anchor: 'start' | 'middle' | 'end'; color: string;
      bold?: boolean; rotate?: 0 | 90; link?: string };
export interface SymbolDef extends SymbolGeometry { art: Item[]; labelAt: { x: number; y: number } }
```

- Produces: `makeSymbol(entry: SpecEntry, part: PartData | undefined): SymbolDef` dan `transformArt(art: Item[], placed: PlacedPart, center: { x: number; y: number }): Item[]`.

Ketentuan:
- Jenis: `R C CP L FB D ZENER SCHOTTKY TVS LED NPN PNP NMOS PMOS XTAL FUSE SW IC`. Default dari awalan `ref`: `R C L D Q Y F SW FB`, selain itu `IC`. `Q` tanpa `symbol` → error `INVALID`, karena jenisnya tidak bisa ditebak.
- Komponen dua kaki: pin di x = ±20, panjang 10, gaya IEC (resistor berupa kotak).
- Pin dipetakan lewat nama: dioda `A`/`K`, transistor `B C E` atau `G D S`. Nama lain → `INVALID`.
- `IC`: `input` kiri, `output` dan `bidir` kanan, `power` atas, `ground` bawah, `nc` di sisi yang lebih pendek. Selisih kiri dan kanan yang lebih dari dua diseimbangkan dengan memindahkan grup `bidir` utuh. Jarak pin 10 di kiri dan kanan, 40 di atas dan bawah. Antargrup diberi satu jarak kosong.
- Lebar kotak = nama terpanjang kiri + kanan (5 unit per huruf) + 40, dibulatkan ke 10. Semua ujung pin di grid 5.

- [ ] **Step 1: Tulis uji yang gagal:**
  - AMS1117 (`VIN` input, `VOUT` output dua kali, `GND` ground): `VIN` di x terkecil, kedua `VOUT` di x terbesar, `GND` di y terkecil;
  - IC 53 pin: tidak ada dua pin di titik yang sama, semua di grid 5, jumlah pin 53;
  - resistor: pin persis di (−20, 0) dan (20, 0);
  - `D` dengan pin `1=K, 2=A`: segitiga menunjuk ke pin 1;
  - `Q1` tanpa `symbol` → `INVALID`;
  - `transformArt` dengan rotasi 90 dan mirror: ujung garis pin di `art` sama dengan koordinat pin di `PlacedPart`.

- [ ] **Step 2: Jalankan**, harapan gagal. **Step 3: Implementasikan.** **Step 4: Jalankan**, harapan lolos. **Step 5: Checkpoint.**

---

### Task 6: Dari JSON sampai PDF pertama

**Files:**
- Create: `engine/src/scene/text.ts`, `engine/src/scene/schematic.ts`, `engine/src/render/svg.ts`, `engine/src/render/pdf.ts`, `engine/src/build.ts`, `engine/src/cli.ts`, `engine/build.mjs`, `engine/assets/`
- Create: `examples/ldo-3v3/` (`project.json`, `01-regulator.json`, `parts/`)
- Test: `engine/test/build.test.ts`

**Interfaces:**
- Produces:

```ts
export interface Scene { width: 1655; height: 1170; items: Item[] }
export function textWidth(text: string, size: number, bold?: boolean): number;            // scene/text.ts
export function schematicItems(page: Page, drawing: Drawing, symbols: Map<string, SymbolDef>): Item[];
export function toSvg(scene: Scene): string;
export function toPdf(scenes: Scene[], info: { title: string; author: string }): Promise<Buffer>;
export function buildProject(folder: string, options: { write: boolean }): Promise<{ findings: Finding[]; pdf?: string }>;
```

CLI: `vinyasa build <folder>`, `vinyasa check <folder>`, `vinyasa part <LCSC> <folder>`, dan `vinyasa reviewed <folder>` (dibuat di Tugas 7). Perintah `part` adalah tambahan dari spec: Claude perlu melihat daftar pin sebelum menulis JSON. Kode keluar 1 kalau ada error. Hasil di `<folder>/out/`: `<nama-folder>.pdf`, `<halaman>.svg`, `report.txt`.

- [ ] **Step 1: Pilih font OFL.** Syaratnya: punya glyph `Ω µ ± ° ≤ ≥ →`, dan lebar rata-rata pada ukuran 10 unit tidak lebih dari 5 unit per huruf, supaya sesuai dengan `CHAR_WIDTH` di `layout`. Simpan regular dan bold beserta teks lisensinya di `assets/`.

- [ ] **Step 2: Tulis uji yang gagal** dengan proyek sementara di folder yang namanya berspasi:
  - `buildProject` menghasilkan berkas berawalan `%PDF-`, dan teks PDF memuat `U1`, `AMS1117-3.3`, `10uF`, `+3V3`;
  - semua karakter wajib di atas punya glyph;
  - netlist yang korslet: `out/*.pdf` tidak dibuat, `report.txt` memuat `SHORT`;
  - PDF tujuan terkunci (simulasi `EBUSY` saat rename): pesan memuat `close it and run again`, berkas lama utuh;
  - PDF dan SVG dari `Scene` yang sama memuat daftar teks yang sama.

- [ ] **Step 3: Jalankan**, harapan gagal.

- [ ] **Step 4: Implementasikan.**
  - Urutan `buildProject`: `loadProject` → `loadPart`/`fetchPart` → `resolvePins` → `makeSymbol` → `layoutPage` → `verifyDesign` → `Scene` → tulis. PDF ditulis ke berkas sementara lalu di-rename.
  - `crossPageNets` diisi net yang muncul di lebih dari satu halaman, dan `wire.ts` selalu memberi nama pada net tersebut. Tambahkan ujinya di `layout.test.ts`.
  - Net sinyal lintas halaman yang hanya punya dua pin di satu halaman → peringatan `EASYEDA_SPLIT`.
  - `schematicItems` menggambar simbol, `ref`, nilai, kabel, nama net, flag, port, kotak grup, junction (tiga ujung atau lebih bertemu), silang NC, dan tulisan `DNP`. Bentuk flag dan port mengikuti `render.py`.
  - Nilai diambil dari `value` komponen, lalu `PartData.value`, lalu MPN. Kalau semuanya kosong → `NO_VALUE`.
  - `pdfkit` hanya memakai font tertanam. Font bawaan Helvetica tidak boleh dimuat, karena berkas AFM-nya tidak ikut ter-bundle.
  - `build.mjs`: esbuild, format ESM, target `node20`, font sebagai `binary`, satu berkas keluaran.

- [ ] **Step 5: Jalankan** `npm test && npm run build`, lalu salin `dist/vinyasa.mjs` ke folder kosong di luar repo dan jalankan dari sana terhadap `examples/ldo-3v3`. Harapan: PDF terbentuk tanpa `node_modules`.

- [ ] **Step 6: Lihat sendiri PDF-nya**, perbaiki teks yang menabrak, lalu **checkpoint**: sebut path PDF-nya supaya Asna bisa memeriksa.

---

### Task 7: Bingkai, title block, catatan, BOM

**Files:**
- Create: `engine/src/scene/sheet.ts`, `engine/src/scene/notes.ts`, `engine/src/scene/bom.ts`
- Modify: `engine/src/build.ts`, `engine/src/scene/schematic.ts`
- Test: `engine/test/sheet.test.ts`

**Interfaces:**
- Produces:

```ts
export const LAYOUT_AREA: Area;   // { left: 10, bottom: 120, width: 1635, height: 1040 }
export function sheetItems(project: Project, sheet: { title: string; index: number; total: number }, findings: Finding[], usesEasyeda: boolean): Item[];
export function placeNotes(notes: Note[]): { items: Item[]; overflow: Note[] };
export function notesPages(overflow: { page: string; note: Note }[], findings: Finding[]): Item[][];
export function bomPages(rows: BomRow[]): Item[][];
export interface BomRow { refs: string[]; qty: number; value: string; package: string; mpn: string; manufacturer: string; lcsc: string; dnp: boolean }
export function bomRows(project: Project, parts: Map<string, PartData>): BomRow[];
```

Jalur setinggi 110 unit di bawah halaman dibagi dua: catatan di kiri, title block 480 unit di kanan. Dengan begitu tata letak cukup memakai satu persegi dan tidak mungkin menimpa title block. Halaman catatan hanya ada kalau ada catatan yang tidak muat, peringatan, atau pin `UNVERIFIED`.

- [ ] **Step 1: Tulis uji yang gagal:**
  - title block memuat judul, `Rev A`, tanggal, pembuat, `Sheet 1 of 3`, `DRAFT`, dan `2 warnings, 1 unverified part`;
  - tanpa `review` → `Not reviewed`; `review.hash` cocok → `Reviewed by AI`; hash tidak cocok karena halaman atau `parts/` berubah → `Not reviewed` disertai peringatan `INVALID` berisi `review is outdated`;
  - `usesEasyeda` benar → teks atribusi persis dengan kedua `link`; salah → tidak ada;
  - tidak ada pin, kabel, atau kotak dengan y < 120 di halaman skematik;
  - catatan 60 baris → sisanya di `overflow` dan muncul di halaman catatan, tidak ada kata yang hilang;
  - `bomRows`: `C1` dan `C10` yang sama digabung dan terurut `C1, C10`; part `dnp` menjadi baris terpisah;
  - BOM 80 baris → lebih dari satu halaman, judul kolom berulang;
  - net `SDA` di halaman 1 dan 3 → label `SDA [3]` di halaman 1; net daya dan ground tidak diberi rujukan;
  - halaman dengan 80 komponen → error `OUTSIDE` yang menyebut `ref` dan `split this page`.

- [ ] **Step 2: Jalankan**, harapan gagal. **Step 3: Implementasikan.** Lebar label di `layout` harus sudah menghitung teks rujukan halaman. **Step 4: Jalankan**, harapan lolos. **Step 5: Checkpoint** dengan PDF terbaru.

---

### Task 8: Rapikan tata letak

**Files:**
- Modify: `engine/src/layout/*.ts`, `engine/src/verify.ts`
- Create: `examples/esp32c3-sensor-node/` (dua halaman: power, MCU dan sensor)
- Test: `engine/test/quality.test.ts`

**Interfaces:**
- Produces: `findTextOverlaps(items: Item[]): Finding[]` di `verify.ts`, memakai `textWidth`.

- [ ] **Step 1: Tulis contoh ESP32-C3** dari `$HL/Designs/esp32c3-sensor-node.json`. Setiap `parts/*.json` dicocokkan dengan datasheet dan diberi judul serta halamannya. Yang datasheet-nya tidak terbaca tetap `verified: false`.

- [ ] **Step 2: Tulis uji yang gagal:**
  - pin IC yang menghadap atas ber-net daya mendapat flag Power, dan yang menghadap bawah ber-net ground mendapat flag Ground;
  - kedua contoh: nol temuan `TEXT_OVERLAP`;
  - kedua contoh: nol error;
  - teks yang sengaja ditumpuk → `TEXT_OVERLAP` yang menyebut kedua teks.

- [ ] **Step 3: Implementasikan** sampai lolos, dengan `verify` dijalankan setelah setiap perubahan aturan tata letak.

- [ ] **Step 4: Periksa kerapian dengan mata** pada semua halaman contoh. Yang dicari: ruang kosong besar di antara baris, komponen yang mestinya tersambung kabel tetapi hanya berlabel, dan kotak grup yang banyak kosongnya. Setiap perbaikan disertai uji yang mengunci perilakunya.

- [ ] **Step 5: Checkpoint: berhenti dan tunggu penilaian Asna atas PDF-nya** sebelum Tugas 9.

---

### Task 9: Skill, plugin, dan README

**Files:**
- Create: `skills/vinyasa/SKILL.md`, `skills/vinyasa/references/format.md`, `skills/vinyasa/references/layout-patterns.md`
- Create: `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `README.md`, `LICENSE`, `NOTICE`
- Test: `engine/test/repo.test.ts`

**Interfaces:**
- Consumes: CLI Tugas 6, pola urutan komponen dari `$HL/Docs/skills/easyeda-schematic-json/SKILL.md`.

- [ ] **Step 1: Tulis `SKILL.md`** (Inggris, di bawah 200 baris). Alur wajibnya:
  1. Pastikan kebutuhan listriknya: tegangan, arus, antarmuka.
  2. Jalankan `node "${CLAUDE_PLUGIN_ROOT}/engine/dist/vinyasa.mjs" part <LCSC> <folder>` untuk tiap part.
  3. Cocokkan pin dengan datasheet, isi `type` dan `datasheet`, baru set `verified: true`. Tanpa datasheet, biarkan `false`.
  4. Tulis JSON mengikuti `layout-patterns.md`, dengan hitungan dan sumbernya di `notes`.
  5. Jalankan `build`, buka PDF-nya, perbaiki, ulangi.
  6. Mode `thorough` (default): minta agent baru memeriksa JSON, `parts/`, dan PDF tanpa diberi kesimpulan sebelumnya. Perbaiki temuannya, lalu jalankan `vinyasa reviewed <folder>` yang menulis `review` beserta hash isi desain. Mode `quick` melewati langkah ini, dan langkah 3 hanya dikerjakan kalau diminta.
  7. Serahkan path PDF, lalu sebutkan semua peringatan dan pin `UNVERIFIED`.

  Larangan: menulis SVG sendiri, mengubah `status` dari `DRAFT`, menandai `verified` dari ingatan, dan menjalankan `reviewed` tanpa agent pemeriksa.

- [ ] **Step 2: Tulis dua rujukan.** `format.md` memuat semua field dengan contoh. `layout-patterns.md` memuat tabel pola HolyLogic (pembagi tegak, rel decoupling, filter, pull-up, pull-down, junction) tanpa rujukan proyek.

- [ ] **Step 3: Tulis README** (Inggris): gambar contoh hasil, cara pasang, cara pakai, batas v1, serta bagian lisensi yang memuat atribusi dan risiko izin komersial data EasyEDA. `NOTICE` menyebut HolyLogic, font, dan pustaka yang ter-bundle.

- [ ] **Step 4: Tulis `repo.test.ts`:** versi di `plugin.json` dan `package.json` sama; semua tautan relatif di README dan SKILL ada berkasnya; `dist/vinyasa.mjs` sama dengan hasil build baru; tidak ada path lokal Windows atau alamat email di berkas mana pun.

- [ ] **Step 5: Periksa kata terlarang** dengan daftar nama proyek kerja yang diminta ke Asna. Daftarnya tidak disimpan di repo. `docs/` ikut diperiksa.

- [ ] **Step 6: Uji pasang.** Jalankan `claude plugin validate .`, pasang dari folder lokal, lalu di sesi baru minta satu rangkaian yang tidak ada di contoh. Harapan: PDF terbentuk tanpa bantuan tambahan.

- [ ] **Step 7: Checkpoint akhir.** Jalankan `npm test`, `npm run typecheck`, `npm run build`. Laporkan hasilnya dan tunggu perintah Asna untuk commit dan push.

---

## Cakupan spec

| Spec | Tugas |
|---|---|
| §4 alur, §7 engine | 1–6 |
| §5 format, data pin, lisensi | 3, 4, 5, 7, 9 |
| §6 isi PDF | 6, 7 |
| §8 pemeriksaan | 2, 3, 4, 7, 8 |
| §9 pengujian | 1 (regresi), 2 (korslet), 6–7 (PDF), 8 (mata) |
| §10 isi repo | 9 |
