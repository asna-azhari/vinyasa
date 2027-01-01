# Vinyasa

Vinyasa is a Claude Code plugin that turns a request such as "draw me a 3.3 V regulator" into a schematic PDF that another engineer can review: grouped blocks, wired the way people draw them, with a title block, design notes and a bill of materials.

A language model is good at deciding *what connects to what* and bad at guessing coordinates, so Claude writes only the netlist, as JSON. Vinyasa works out positions and wiring, then checks the finished drawing against the netlist.

![Controller sheet of the ESP32-C3 example](docs/images/esp32c3-controller.png)

> **Status: early.** Expect rough edges, and have an engineer review every drawing.

## Install

You need [Node.js](https://nodejs.org) 20 or newer. Clone or download this repository, then in Claude Code:

```
/plugin marketplace add <path to the vinyasa folder>
/plugin install vinyasa@vinyasa
```

Then ask for a circuit in your own words, or type `/vinyasa:vinyasa` followed by the request.

| Mode | What happens |
|---|---|
| thorough (default) | Claude compares pinouts with the datasheets, and a second agent checks the finished design |
| quick (say "quick mode") | Neither happens. It uses fewer tokens, and the drawing says "Not reviewed" |

Expect a real token cost, most of it for finding parts and reading datasheets. In one test each, a small RS-485 board took about 100,000 tokens in quick mode and a USB charger about 150,000 in thorough mode, possibly without counting the checking agent.

### In claude.ai chat

1. Turn on **Code execution and file creation** under **Settings > Capabilities**.
2. Make a ZIP with `.claude-plugin`, `skills`, `engine/dist`, `LICENSE` and `NOTICE` at its top level, keeping the folder structure.
3. Open **Plugins**, choose **Add > Upload plugin**, and pick the ZIP.

Two things differ from Claude Code:

- **Part downloads may be blocked.** Chat could not reach `easyeda.com` when we tested it. Allow that domain in the network settings for code execution; in an organization, an admin may have to do it. Without it, Claude writes the pin data from the datasheet, which is slower and easier to get wrong on parts with many pins.
- **No second agent checks the design.** Chat cannot start one, so thorough mode skips that step. Check the values and design notes yourself, or use Claude Code.

## Use the engine alone

The engine is a single file and works without Claude Code.

```sh
node engine/dist/vinyasa.mjs build examples/ldo-3v3
```

This writes the drawing to `examples/ldo-3v3/out/ldo-3v3.pdf`, along with one SVG per schematic page and `report.txt`.

![3.3 V regulator example](docs/images/ldo-3v3.png)

| Command | What it does |
|---|---|
| `build <folder>` | Checks the design and draws the PDF |
| `check <folder>` | Reports problems without drawing |
| `part <LCSC> <folder>` | Downloads pin data for one part into `<folder>/parts` and lists it |
| `reviewed <folder>` | Records that a second reader checked the design as it is now |

`build` and `check` also download pin data for any LCSC part missing from `parts/`. After that the design builds offline.

## Write a design

A design is a folder with a `project.json` and one JSON file per page.

`project.json`:

```json
{
  "title": "Status LED",
  "revision": "A",
  "date": "2026-12-27",
  "author": "Your name",
  "pages": ["01-led.json"]
}
```

`01-led.json`:

```json
{
  "title": "Indicator",
  "components": [
    { "ref": "R1", "value": "1k", "group": "STATUS LED", "pins": { "1": "+3V3", "2": "LED_A" } },
    { "ref": "D1", "symbol": "LED", "value": "RED", "group": "STATUS LED", "pins": { "A": "LED_A", "K": "GND" } }
  ],
  "notes": [
    { "group": "STATUS LED", "text": "(3.3 - 2.0) V / 1k = 1.3 mA, assuming a 2.0 V forward drop." }
  ]
}
```

Pins with the same net name are connected, on one page or across pages. Write `"NC"` for a pin that is meant to stay open.

| Component field | Meaning |
|---|---|
| `ref` | Required, and unique in the whole design |
| `pins` | Pin number or pin name, then the net it belongs to |
| `lcsc` | LCSC part number; its pin data is downloaded once |
| `part` | Name of a file in `parts/`, for a part without an LCSC number |
| `value` | Printed value; replaces the one from the library |
| `group` | Title of the block the part is drawn in |
| `symbol` | Symbol to use when the `ref` prefix is not enough, such as `NMOS` or `ZENER` |
| `dnp` | `true` for a part that is not fitted |
| `ports` | `IN`, `OUT` or `BI` for a pin whose supply is drawn as a port |
| `rotation`, `mirror`, `newRow` | Placement hints, rarely needed |

Order matters: parts that belong together should follow each other. See the [layout patterns](skills/vinyasa/references/layout-patterns.md), the [full format](skills/vinyasa/references/format.md) with part files, and the two [examples](examples).

## What the checks cover

After drawing, Vinyasa reads the wires, names and symbols back from the drawing and compares them with the netlist.

| Result | Examples |
|---|---|
| Error, no PDF is made | Nets shorted together, a net broken in two, a pin that touches nothing, an unknown pin or part, a page that is too full |
| Warning, printed on the drawing | Pin data not checked against a datasheet, a net with only one pin, overlapping text or symbols, a missing value |

The checks prove that the drawing matches the netlist. **They do not prove that the circuit is right.** Have an engineer review every design before it is built. Every drawing is marked `DRAFT` unless you change `status` in `project.json`.

Pin data from the library counts as unverified until you compare it with the datasheet, then set `"verified": true` and fill in `datasheet` in the file under `parts/`.

## Limits

- Schematics only: no PCB layout and no simulation.
- Output is PDF and SVG, not an editable KiCad or EasyEDA project.
- Every sheet is A3 landscape.
- Pin data comes from an unofficial EasyEDA endpoint that may change or stop working. Files already saved in `parts/` keep working.

## Development

Working on the engine needs Node.js 22.13 or newer, because of the test tools.

```sh
cd engine
npm install
npm test
npm run typecheck
npm run build
```

`npm run build` writes `engine/dist/vinyasa.mjs`.

## Licences and part data

Vinyasa is released under the [Apache License 2.0](LICENSE). The bundle contains [PDFKit](https://pdfkit.org), fontkit and a few smaller libraries (MIT), and the IBM Plex Sans Condensed font ([SIL Open Font License](engine/assets/OFL.txt)). Their full texts are in [THIRD_PARTY_LICENSES.txt](engine/dist/THIRD_PARTY_LICENSES.txt).

Part data: JLCEDA/EasyEDA Official Library, <https://lceda.cn/> and <https://easyeda.com>. Vinyasa uses pin numbers, pin names and part details from that library and draws its own symbols. Drawings that use this data carry the same credit in the title block; please keep it there.

The library's terms do not clearly say whether its data may be used commercially outside EasyEDA. If that matters to you, read the terms, or write the files in `parts/` from the manufacturer's datasheet with `"source": "datasheet"`.
