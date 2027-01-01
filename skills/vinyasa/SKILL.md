---
name: vinyasa
description: Use when the user asks for a circuit, schematic, wiring diagram or netlist to be drawn, or wants a schematic PDF for review - a regulator, charger, sensor board, microcontroller minimum system, amplifier - or wants an existing Vinyasa design folder changed. Not for PCB layout, simulation, or editing KiCad, Altium or EasyEDA projects.
---

# Vinyasa

You write a netlist. The engine places the parts, wires them, checks the drawing against the netlist and makes the PDF. The engine cannot tell whether the circuit is right: that part is yours, and every electrical claim needs a source.

Engine: `node "${CLAUDE_PLUGIN_ROOT}/engine/dist/vinyasa.mjs" <command>`. If that variable is not filled in, the file is at `../../engine/dist/vinyasa.mjs` from this skill's folder.

## Mode

- **thorough**: the default. A fresh agent checks the design before you hand it over.
- **quick**: only when the user asks for quick, cheap or token-saving *mode*. Skips steps 3 and 7: open a datasheet only for a number the circuit depends on, and leave parts `verified: false` unless you compared the whole pin table on the way. A deadline ("I need it this afternoon") is not a request for quick mode.

## Steps

1. **Settle the electrical need.** Supply range, load current, interfaces, and parts the user already chose. Ask one question only if the answer changes the circuit and has no sensible default; otherwise choose, and list the choice as an assumption at the end. A part the user names is never swapped silently.

2. **Get the part data.** Make a design folder where the user keeps their work, then for each LCSC number:
   `... part C6186 <folder>`
   Check that the printed part number is the one you meant; a number from memory is often another part. Without a number for a part, search the web for the part number plus "LCSC". For a part without an LCSC number, or when the download fails, write `parts/<name>.json` from the datasheet: see [format](references/format.md#part-files).

3. **Check pins against the datasheet.** For every IC, transistor, diode, LED and connector, open the manufacturer's datasheet (the manufacturer's site first; LCSC links often return a web page instead of the PDF), compare each pin number and name, and correct the file where they differ. The datasheet wins over the library. Then set `datasheet` (title and page) and `verified: true`. No datasheet, or a page you have not opened: leave `verified: false`. Memory is not a source.

4. **Set each pin's `type`.** It decides the side of the symbol the pin lands on, and so whether the drawing gets wires or only labels. The library often says `bidir` for everything. Use `input` for inputs, enables and set pins (left), `output` for outputs, including a regulator's or charger's output and status pins (right), `power` for supply pins (top), `ground` for grounds and exposed pads tied to ground (bottom). Connectors ignore `type`: all their pins are on the right.

5. **Write the pages.** Read [layout patterns](references/layout-patterns.md) first: the order of components decides what gets wired. Fields are in [format](references/format.md). Put each calculation in `notes` with its numbers and `source`, such as `"<part> datasheet rev 2.1 p.6"`.

6. **Build and look.** Run `... build <folder>`, fix every error, then open the PDF and look at each sheet. If you cannot open a PDF, render it to PNG with whatever is installed (`pdftoppm`, PyMuPDF, a headless browser). Fix by changing order, groups, pin types or net names:
   - a pair that belongs together but is joined only by labels
   - text or symbols on top of each other
   - a block that sprawls: split it into two groups

7. **Have it checked (thorough only).** Start a fresh agent with the prompt below. Fix what it finds, build, and send the changes back to the same agent until it has no open finding about the circuit, a pinout or a value. A purely visual one that you tried and could not improve may stay: name it in the handover. Do not change the design while the agent is checking. Then run `... reviewed <folder>` and `... build <folder>` again, so the drawing says "Reviewed by AI". If you have no way to start an agent, skip this and say so. Do not run `reviewed` on your own reading.

8. **Hand over.** In the user's language, in this order: the full path of the PDF; what the circuit is, in a sentence or two; assumptions you made; every `UNVERIFIED` part and remaining warning; in quick mode, that nobody checked it. The drawing stays a `DRAFT` that an engineer must review.

## Prompt for the checking agent

Give it facts and paths, not your opinion of the design:

> Check this circuit before it is built. Request: "<the user's words>". Design folder: <path> (`project.json`, page files, `parts/`, `out/*.pdf`). Datasheets: <paths or links>. Do not edit anything.
> 1. For each IC, transistor, diode, LED and connector: compare every pin in `parts/` with the datasheet yourself.
> 2. For each IC: compare the circuit with the datasheet's typical application. Look for missing or wrong capacitors, pull-ups, enable and strap pins, exposed pads, and pins left open.
> 3. Recalculate every value in `notes`. Check voltage, current, polarity and power ratings at the worst case.
> 4. Look at each sheet of the PDF. Can it be read without guessing?
> Report each problem with the ref, what is wrong, the source (document and page), and the fix. Say what you could not check.

## Never

- Draw or edit SVG or PDF yourself. The output comes from the engine only.
- Change `status` from `DRAFT`. Only the user may.
- Set `verified: true` from memory, from the library, or because the pinout "is standard".
- Run `reviewed` when no separate agent checked the current design.
- Remove the EasyEDA credit from a drawing.
