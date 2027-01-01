# Layout patterns

The engine draws a real wire between parts that follow each other in the list and share a net. Everything else is joined by name. So write components in the order the signal or current flows, not sorted by type.

## Patterns

Order inside one `group`:

| To get | Write in this order |
|---|---|
| Input capacitor wired to a regulator's supply pin | capacitor, **then** the chip. The supply pin must be on the left: type `input` |
| Output capacitors hanging on the output wire | the chip, **then** the capacitors. The output pin must be on the right: type `output` |
| Capacitor on a connector's supply | the connector, then the capacitor |
| Connector wired to a protection part or series resistor | the connector, then that part: a connector's pins face right |
| Voltage divider, upright | upper resistor (supply to node), lower resistor (node to ground) |
| Divider with filter capacitor and series resistor | upper, lower, capacitor (node to ground), series resistor |
| RC filter, or pull-up with button | resistor or bead (supply to node), then `C…` or `SW…` (node to ground); more of them on the same node may follow |
| Series resistor with its capacitor, damping an input | as the RC filter, in a group of its own |
| Pull-down or clamp hanging on a signal | source, part to ground, destination |
| Pull-ups side by side on one supply | the pull-ups one after another, none next to a part using their signal |
| Row of decoupling capacitors with one supply symbol | two or more in a row, not directly after the part that makes that supply |
| Series chain: fuse, diode, switch | in the order the current flows |
| LED | supply side first: `D1` then `R1`, or `R1` then `D1` |

A chip with its supply on top (`power`) gets a supply symbol, and its decoupling capacitors stand beside it. That is the usual choice for microcontrollers and sensors. For a regulator or charger, `input` and `output` give wires from input to output.

## Groups

- One function per group, up to about eight parts.
- Parts that connect to a chip only by a signal name read better in their own small group: straps, status LEDs, a current-setting resistor.
- Write the largest group first.
- About 25 to 30 parts fill a sheet. Split by function: power, controller, interfaces.

## Example: linear charger

The CC resistors and the current-setting resistor are joined by name. That is normal: two pull-downs on neighbouring pins of one part are always drawn as a matching pair with names.

```json
"components": [
  { "ref": "J1", "group": "USB INPUT", "...": "VBUS, GND, CC1, CC2" },
  { "ref": "C1", "group": "USB INPUT", "...": "VBUS to GND: hangs on J1's supply wire" },
  { "ref": "R1", "group": "USB INPUT", "...": "CC1 to GND" },
  { "ref": "R2", "group": "USB INPUT", "...": "CC2 to GND" },
  { "ref": "U1", "group": "CHARGER", "...": "BAT is type output" },
  { "ref": "C2", "group": "CHARGER", "...": "VBAT to GND: hangs on the output wire" },
  { "ref": "R3", "group": "CHARGE CURRENT", "...": "PROG to GND" },
  { "ref": "D1", "group": "STATUS LED", "...": "VBUS to LED_K" },
  { "ref": "R4", "group": "STATUS LED", "...": "LED_K to CHRG_N" },
  { "ref": "J2", "group": "BATTERY", "...": "VBAT, GND" }
]
```

The same parts sorted as U, J, C, R, D are electrically identical and come out as a page of labels.

## If a part refuses to wire

Look under `Layout remarks` in `out/report.txt` first. When wiring a group would short something, the engine draws that whole group with names only and says so there. Another order or a smaller group usually brings the wires back.

1. Is it directly next to its partner in the list, in the same `group`?
2. Does the chip's pin face it? Outputs on the right meet parts written after; inputs on the left meet parts written before. Correct the pin `type`.
3. Does it have a `rotation`? Remove it.
4. Is the net a supply? Supplies are wired only in the patterns above; elsewhere each pin gets its symbol.
