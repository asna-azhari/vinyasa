# Design format

A design is one folder:

```
my-board/
  project.json
  01-power.json        one file per sheet
  parts/C6186.json     pin data, one file per part
  out/                 written by the engine
```

The engine adds sheets for the bill of materials and, when needed, for notes and check results.

## project.json

```json
{
  "title": "Sensor Node",
  "revision": "A",
  "date": "2026-01-31",
  "author": "",
  "company": "",
  "status": "DRAFT",
  "pages": ["01-power.json", "02-controller.json"]
}
```

`title` and `pages` matter; the rest fills the title block. Leave `author` empty if you do not know it. The engine adds a `review` field when `reviewed` runs; do not write it by hand.

## Page files

```json
{
  "title": "Power",
  "components": [
    { "ref": "C1", "lcsc": "C19702", "value": "10uF/10V", "group": "REGULATOR 3V3", "pins": { "1": "+5V", "2": "GND" } },
    { "ref": "U1", "lcsc": "C6186", "group": "REGULATOR 3V3", "pins": { "1": "GND", "2": "+3V3", "3": "+5V", "4": "+3V3" } },
    { "ref": "Q1", "part": "AO3400A", "symbol": "NMOS", "group": "LOAD SWITCH", "pins": { "G": "LOAD_EN", "S": "GND", "D": "LOAD_N" } }
  ],
  "notes": [
    { "group": "REGULATOR 3V3", "text": "Headroom: 5.0 - 3.3 = 1.7 V, against a dropout of 1.3 V at most.", "source": "AMS1117 datasheet p.3" }
  ]
}
```

| Field | Meaning |
|---|---|
| `ref` | Required. Unique across all pages |
| `pins` | Pin number, or pin name, to net name. A name shared by several pins connects all of them |
| `lcsc` | LCSC number. Pin data is downloaded into `parts/` once |
| `part` | File name in `parts/`, without `.json`, for a part with no LCSC number |
| `value` | Printed value, such as `10uF/10V`. Without it the part number is printed |
| `group` | Title of the block. Name the function: `USB-C INPUT`, not `BLOCK 1` |
| `symbol` | See below |
| `dnp` | `true`: not fitted |
| `ports` | `{ "1": "IN" }`: direction (`IN`, `OUT`, `BI`) of a supply drawn as a port |
| `rotation` | 0, 90, 180, 270. Turns off the automatic patterns for that part |
| `mirror` | `true`: flip left to right |
| `newRow` | `true`: start a new row inside the group |

List every pin. Write `"NC"` for one that stays open on purpose; a pin you leave out is reported. Only `NC` and `N.C.` mean open: `NC1` is an ordinary net.

Resistors, capacitors, inductors, beads and fuses need no part data: their pins are `1` and `2`. Give them an `lcsc` number for the bill of materials if you have one; a failed download is then only a warning. Diodes without data use `A` and `K`, polarised capacitors `+` and `-`.

### Symbols

The `ref` prefix picks the symbol: `R C L FB D LED Y X F SW`, and `J P CN` for connectors; anything else is a box. Set `symbol` when that is not enough: `CP` (polarised capacitor), `ZENER`, `SCHOTTKY`, `TVS`, `LED`, `XTAL`, `FUSE`, `SW`, `CONN`, `IC`. An LED called `D1` needs `"symbol": "LED"`, or it is drawn as a plain diode. A `Q` always needs `NPN`, `PNP`, `NMOS`, `PMOS` or `IC`. Transistor and diode symbols need pins named `G D S`, `B C E` or `A K`; rename them in the part file to match the datasheet. A `TVS` with pins `A` and `K` is drawn as one-way; name them `1` and `2` for a two-way part. A part with more pins than its symbol, such as a three-pin TVS array, needs `"symbol": "IC"`. A jumper is a two-pin `J` header.

### Net names decide the symbol

| Name starts with | Drawn as |
|---|---|
| `GND` `VSS` `DGND` `PGND` | ground |
| `AGND` `GNDA` `AVSS` `VSSA` | analog ground |
| `PE` alone or `PE_…`, `EGND` `FGND` `CHASSIS` `SHIELD` | protective earth |
| `VDD` `VCC` `VBUS` `VBAT` `VIN` `AVDD`, or a voltage: `+3V3` `+3.3V` `5V` `-12V` `+24V_IN` | supply |
| anything else | signal, with the name on the wire |

Only the start counts, so `VIN_SENSE` is drawn as a supply. Call that signal `SENSE_VIN`. Name signals by function (`I2C_SDA`), not by pin (`IO4`). The same name on two pages is one net.

## Part files

```json
{
  "mpn": "AO3400A",
  "manufacturer": "Alpha & Omega Semiconductor",
  "package": "SOT-23",
  "source": "datasheet",
  "datasheet": { "title": "AO3400A datasheet rev 2", "page": "1" },
  "verified": true,
  "pins": [
    { "number": "1", "name": "G", "type": "input" },
    { "number": "2", "name": "S", "type": "passive" },
    { "number": "3", "name": "D", "type": "passive" }
  ]
}
```

- `number` and `type` are required for every pin; a file with an unknown type is refused.
- `source`: `easyeda` for downloaded data, `datasheet` for data you typed in.
- `verified: true` is refused without a `datasheet` page. If the datasheet shows the numbering only in a drawing, cite that page. Plain resistors, capacitors and inductors need no verifying.
- `type`: `input` (left), `output` (right), `power` (top), `ground` (bottom), `bidir`, `passive`, `nc`. Connectors ignore it, and a box with pins on one side only keeps its grounds there. Use `ground` for every pin tied to ground.
- Pins with the same `group`, such as `"group": "SPI"`, are drawn together.
- Optional: `value`, `lcsc`.

When the downloaded numbers differ from the datasheet, correct them here, cite the page, and mention it in the handover: the library footprint may have the same mistake.

When a download fails (HTTP 403, or no data) for a part with a real pinout, try once more, then write the file by hand from the datasheet. Keep the LCSC number in the component's `lcsc` field, and name the file after it.

## Messages

| Code | What to do |
|---|---|
| `UNKNOWN_PIN`, `UNKNOWN_PART` | The key is not in the part file, or the file is missing |
| `UNLISTED_PIN` | Give the pin a net or `"NC"` |
| `SINGLE_PIN_NET` | Usually a misspelt net name |
| `UNVERIFIED` | Check the pinout against the datasheet |
| `PIN_COUNT` | The package name and the pin list disagree: check the part number |
| `TEXT_OVERLAP`, `SYMBOL_OVERLAP` | Change the order, use `newRow`, or split the group |
| `SHORT`, `MERGE`, `SPLIT`, `FLOAT` | The drawing does not match the netlist. Change the order or grouping of the named parts |
| `OUTSIDE` | Too much for one sheet: move a group to a new page file |
| `EASYEDA_SPLIT` | Harmless for the PDF; matters only if the JSON is imported into EasyEDA |
