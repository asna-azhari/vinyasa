import path from 'node:path';
import { expect, test } from 'vitest';
import { drawDesign } from '../src/build.ts';
import { composePages, packBoxes } from '../src/compose.ts';
import { schematicItems } from '../src/scene/schematic.ts';
import { makeSymbol } from '../src/symbols/index.ts';
import { textWidth } from '../src/scene/text.ts';
import type { Item, PartPin, PinType, SpecEntry } from '../src/types.ts';
import { findSymbolOverlaps, findTextOverlaps, verifyDesign } from '../src/verify.ts';

const EXAMPLES = ['ldo-3v3', 'esp32c3-sensor-node'];
const pin = (number: string, name: string, type: PinType): PartPin => ({ number, name, type });
const data = (pins: PartPin[]) => ({ mpn: 'X', manufacturer: '', package: '', source: 'datasheet' as const, verified: true, pins });

function compose(entries: SpecEntry[], pins: Record<string, PartPin[]> = {}) {
	const symbols = new Map(entries.map(e => [e.ref, makeSymbol(e, pins[e.ref] && data(pins[e.ref]), e.value)]));
	const [page] = composePages([{ page: { file: 'a', title: 'a', entries, notes: [] }, symbols, values: new Map(entries.map(e => [e.ref, e.value ?? ''])), labels: new Set<string>() }]);
	const errors = verifyDesign([{ file: 'a', entries, drawing: page.drawing }]).filter(f => f.level === 'error');
	const items = schematicItems({ file: 'a', title: 'a', entries, notes: [] }, page.drawing, symbols, new Map(entries.map(e => [e.ref, e.value ?? ''])));
	return { ...page, errors, items, stacked: findSymbolOverlaps(page.drawing, symbols) };
}
const flags = (d: { flags: { kind: string; net: string }[] }) => d.flags.map(f => `${f.kind} ${f.net}`).sort();

test('power pins on top and ground pins below a chip get their symbols', () => {
	const { drawing, errors } = compose([{ ref: 'U1', pins: { 1: 'A', 2: '+3V3', 3: 'GND', 4: 'B' } }],
		{ U1: [pin('1', 'IN', 'input'), pin('2', 'VDD', 'power'), pin('3', 'GND', 'ground'), pin('4', 'OUT', 'output')] });
	expect(errors).toEqual([]);
	expect(flags(drawing)).toEqual(['Ground GND', 'Power +3V3']);
	expect(drawing.wires.map(w => w.net).filter(Boolean).sort()).toEqual(['A', 'B']);
});

test('neighbouring pins on one net are tied together and named once', () => {
	const grounds = Array.from({ length: 12 }, (_, i) => pin(String(i + 10), 'GND', 'ground'));
	const { drawing, errors } = compose([{ ref: 'U1', pins: { 1: 'A', 2: 'SIG', 3: 'SIG', ...Object.fromEntries(grounds.map(g => [g.number, 'GND'])) } }],
		{ U1: [pin('1', 'IN', 'input'), pin('2', 'O1', 'output'), pin('3', 'O2', 'output'), ...grounds] });
	expect(errors).toEqual([]);
	expect(flags(drawing)).toEqual(['Ground GND']);
	expect(drawing.wires.filter(w => w.net === 'SIG')).toHaveLength(1);
});

test('an open pin between two pins of one net is not swallowed by the tie', () => {
	const { errors } = compose([{ ref: 'J1', pins: { 1: 'GND', 2: 'NC', 3: 'GND', 4: 'X' } }],
		{ J1: ['1', '2', '3', '4'].map(n => pin(n, n, 'passive')) });
	expect(errors).toEqual([]);
});

test('a header keeps its physical order, a connector with named pins is grouped by function', () => {
	const order = (pins: PartPin[], nets: Record<string, string>) =>
		makeSymbol({ ref: 'J1', pins: nets }, data(pins)).pins.sort((a, b) => b.y - a.y).map(p => p.number);
	expect(order(['1', '2', '3'].map(n => pin(n, n, 'passive')), { 1: 'GND', 2: 'A', 3: '+5V' })).toEqual(['1', '2', '3']);
	expect(order([pin('1', 'GND', 'ground'), pin('2', 'DP1', 'bidir'), pin('3', 'CC', 'bidir'), pin('4', 'DP2', 'bidir'), pin('5', 'VBUS', 'power'), pin('6', 'SBU', 'bidir')],
		{ 1: 'GND', 2: 'DP', 3: 'CC', 4: 'DP', 5: 'VBUS', 6: 'NC' })).toEqual(['5', '2', '4', '3', '6', '1']);
});

test('the part in series after a divider is wired to the node', () => {
	const r = (ref: string, a: string, b: string): SpecEntry => ({ ref, value: '10k', group: 'SENSE', pins: { 1: a, 2: b } });
	const { drawing, errors } = compose([r('R1', '+5V', 'MID'), r('R2', 'MID', 'GND'), r('C1', 'MID', 'GND'), r('R3', 'MID', 'ADC')]);
	expect(errors).toEqual([]);
	expect(drawing.wires.filter(w => w.net === 'MID')).toHaveLength(1);
});

test('a pull-up with a button is one circuit, like one with a capacitor', () => {
	const { drawing } = compose([{ ref: 'R1', value: '10k', group: 'B', pins: { 1: '+3V3', 2: 'BOOT' } }, { ref: 'SW1', group: 'B', pins: { 1: 'BOOT', 2: 'GND' } },
		{ ref: 'R2', value: '1k', group: 'ELSEWHERE', pins: { 1: 'BOOT', 2: 'OUT' } }],
		{ SW1: [pin('1', '1', 'passive'), pin('2', '2', 'passive')] });
	// Once on the circuit, once where the other group uses it.
	expect(drawing.wires.filter(w => w.net === 'BOOT')).toHaveLength(2);
});

test('boxes never overlap, keep to the sheet, and what does not fit is named', () => {
	const area = { left: 0, bottom: 0, width: 100, height: 100 };
	const boxes = [[60, 40], [30, 90], [50, 30], [90, 90]].map(([w, h]) => ({ w, h }));
	const spots = packBoxes(boxes, area, 5);
	expect(spots[3]).toBeUndefined();
	const placed = spots.flatMap((s, i) => (s ? [{ ...s, ...boxes[i] }] : []));
	expect(placed).toHaveLength(3);
	for (const [i, a] of placed.entries()) {
		expect(a.x >= 0 && a.x + a.w <= 100 && a.y <= 100 && a.y - a.h >= 0).toBe(true);
		for (const b of placed.slice(i + 1))
			expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y - a.h >= b.y || b.y - b.h >= a.y).toBe(true);
	}
});

const text = (x: number, y: number, body: string): Item => ({ t: 'text', x, y, text: body, size: 10, anchor: 'start', color: '#000' });
test('stacked text is reported with both texts, and so is a line through text', () => {
	expect(findTextOverlaps([text(0, 0, 'FIRST'), text(10, 3, 'SECOND')])[0].message).toMatch(/FIRST.*SECOND/);
	expect(findTextOverlaps([text(0, 0, 'FIRST'), text(0, 12, 'SECOND')])).toEqual([]);
	expect(findTextOverlaps([text(0, 0, 'FIRST'), { t: 'line', points: [8, -20, 8, 20], width: 1, color: '#000' }])[0].message).toContain('FIRST');
});

test.each(EXAMPLES)('%s is clean', async (name) => {
	const { findings, sheets } = await drawDesign(path.resolve(import.meta.dirname, '../../examples', name));
	expect(findings.filter(f => f.level === 'error' || /OVERLAP/.test(f.code))).toEqual([]);
	expect(sheets.length).toBeGreaterThan(1);
});

const c = (ref: string, a: string, b = 'GND', value = '10uF/10V'): SpecEntry => ({ ref, value, group: 'G', pins: { 1: a, 2: b } });
const LDO = [pin('1', 'VIN', 'input'), pin('2', 'GND', 'ground'), pin('3', 'VOUT', 'output'), pin('4', 'VOUT', 'output'), pin('5', 'PG', 'output')];
const ldo = (pg = 'PGOOD'): SpecEntry => ({ ref: 'U1', value: 'LDO', group: 'G', pins: { 1: '+5V', 2: 'GND', 3: '+3V3', 4: '+3V3', 5: pg } });

test('input capacitors before a regulator hang from the wire into its supply pin', () => {
	const { drawing, errors } = compose([c('C1', '+5V'), c('C2', '+5V'), ldo(), c('C3', '+3V3')], { U1: LDO });
	expect(errors).toEqual([]);
	expect(flags(drawing).filter(f => f.includes('+5V'))).toEqual(['Port-BI +5V']);
	expect(drawing.wires.filter(w => w.net === '+5V')).toEqual([]);
});

test('a second output pin joins the first one instead of being labelled', () => {
	const { drawing, errors } = compose([c('C1', '+5V'), ldo(), c('C3', '+3V3')], { U1: LDO });
	expect(errors).toEqual([]);
	expect(drawing.wires.filter(w => w.net === '+3V3')).toEqual([]);
	expect(flags(drawing).filter(f => f.includes('+3V3'))).toEqual(['Port-BI +3V3']);
});

const LONG = '22uF/25V X5R 1206';
test.each<[string, SpecEntry[]]>([
	['a rail tail', [c('C1', '+5V', 'GND', LONG), ldo('A_LONG_POWER_GOOD_NAME'), c('C3', '+3V3', 'GND', LONG), c('C4', '+3V3', 'GND', LONG)]],
	['a decoupling bus', [c('C1', '+3V3', 'GND', LONG), c('C2', '+3V3', 'GND', LONG), c('C3', '+3V3', 'GND', LONG)]],
	['a filter', [c('R1', '+3V3', 'EN', LONG), c('C1', 'EN', 'GND', LONG), c('C2', 'EN', 'GND', LONG)]],
	['a divider', [c('R1', '+3V3', 'MID', LONG), c('R2', 'MID', 'GND', LONG), c('C1', 'MID', 'GND', LONG), c('C2', 'MID', 'GND', LONG), c('R3', 'MID', 'ADC', LONG)]],
	['pull-ups', [c('R1', 'SCL', '+3V3', LONG), c('R2', 'SDA', '+3V3', LONG)]],
	['pull-downs', [c('R1', 'CC1', 'GND', LONG), c('R2', 'CC2', 'GND', LONG)]],
])('long values keep clear of the next part: %s', (_name, entries) => {
	const { items, errors } = compose(entries, { U1: LDO });
	expect(errors).toEqual([]);
	expect(findTextOverlaps(items)).toEqual([]);
});

test('the arrows of an upright LED stay clear of its value, and a slanted line through text is seen', () => {
	const { items } = compose([c('R1', '+3V3', 'LED_A', '1k'), { ref: 'D1', symbol: 'LED', value: 'RED', group: 'G', pins: { A: 'LED_A', K: 'GND' } }]);
	expect(findTextOverlaps(items)).toEqual([]);
	expect(findTextOverlaps([text(0, 0, 'FIRST'), { t: 'line', points: [2, -5, 14, 12], width: 1, color: '#000' }])).toHaveLength(1);
});

const TWO = ['1', '2'].map(n => pin(n, n, 'passive'));
const j = (a = '+5V'): SpecEntry => ({ ref: 'J1', value: 'BATTERY 1S', group: 'G', pins: { 1: a, 2: 'GND' } });
test.each<[string, SpecEntry[]]>([
	['after a capacitor', [ldo(), c('C3', '+3V3'), j('+3V3')]],
	['after a chip', [ldo(), j('+3V3')]],
	['after a capacitor that stands alone', [c('C1', '+5V'), c('R3', 'PROG', 'GND', '2.2k'), ldo(), c('C3', 'VBAT'), j('VBAT')]],
	['after a capacitor on its own', [c('C3', 'VBAT'), j('VBAT')]],
	['after a resistor', [c('R1', 'A', 'B', '10k'), j('B')]],
	['before a chip', [j(), c('C1', '+5V'), ldo()]],
	['below another row', [ldo(), { ...j(), newRow: true }]],
])('a connector keeps clear of its neighbours: %s', (_name, entries) => {
	const { items, errors, stacked } = compose(entries, { U1: LDO, J1: TWO });
	expect(errors).toEqual([]);
	expect(stacked).toEqual([]);
	expect(findTextOverlaps(items)).toEqual([]);
});

test('stacked symbols, and a wire through a symbol, are reported by name', () => {
	const entries = [c('C1', '+5V'), c('C2', '+3V3')];
	const symbols = new Map(entries.map(e => [e.ref, makeSymbol(e, undefined)]));
	const at = (ref: string, x: number) => ({ ref, x, y: 0, rotation: 0, mirror: false, pins: symbols.get(ref)!.pins.map(p => ({ ...p, x: p.x + x })) });
	const drawing = { parts: [at('C1', 0), at('C2', 1)], wires: [], flags: [], boxes: [], problems: [], outside: [] };
	expect(findSymbolOverlaps(drawing, symbols)[0].message).toMatch(/C1.*C2/);
	expect(findSymbolOverlaps({ ...drawing, parts: [at('C1', 0)] }, symbols)).toEqual([]);
	expect(findSymbolOverlaps({ ...drawing, parts: [at('C1', 0)], wires: [{ line: [0, -40, 0, 40] }] }, symbols)[0].message).toContain('C1');
});

test('a series resistor and its capacitor end at the capacitor when nothing else uses the node', () => {
	const pair = [c('R3', 'VBUS', 'C_IN', '1.5R'), c('C1', 'C_IN')];
	const alone = compose(pair);
	expect(alone.errors).toEqual([]);
	expect(alone.items.some(item => item.t === 'text' && item.text === 'C_IN')).toBe(false);
	expect(compose([...pair, c('R9', 'C_IN', 'OUT', '1k')]).errors).toEqual([]);
	const used = compose([...pair, { ...c('R9', 'C_IN', 'OUT', '1k'), group: 'ELSEWHERE' }]);
	expect(used.errors).toEqual([]);
	expect(used.items.filter(item => item.t === 'text' && item.text === 'C_IN')).toHaveLength(2);
});

test('a pair of pull-downs on one connector is drawn alike: both upright, both named', () => {
	const usb: SpecEntry = { ref: 'J1', value: 'USB-C', group: 'G', pins: { 1: 'VBUS', 2: 'CC1', 3: 'CC2', 4: 'GND' } };
	const { drawing, errors, items } = compose([usb, c('R1', 'CC1', 'GND', '5.1k'), c('R2', 'CC2', 'GND', '5.1k')],
		{ J1: ['VBUS', 'CC1', 'CC2', 'GND'].map((name, i) => pin(String(i + 1), name, 'passive')) });
	expect(errors).toEqual([]);
	for (const net of ['CC1', 'CC2'])
		expect(drawing.wires.filter(w => w.net === net), net).toHaveLength(2);
	const [r1, r2] = ['R1', 'R2'].map(ref => drawing.parts.find(p => p.ref === ref)!);
	expect(r1.pins[0].x).toBe(r1.pins[1].x);
	expect(r1.y).toBe(r2.y);
	expect(findTextOverlaps(items)).toEqual([]);
});

test('a box is wide enough for its title', () => {
	const symbols = new Map([['R3', makeSymbol(c('R3', 'PROG', 'GND', '2.2k'), undefined)]]);
	const entries = [{ ...c('R3', 'PROG', 'GND', '2.2k'), group: 'CHARGE CURRENT SETTING' }];
	const [page] = composePages([{ page: { file: 'a', title: 'a', entries, notes: [] }, symbols, values: new Map([['R3', '2.2k']]), labels: new Set<string>() }]);
	expect(page.drawing.boxes[0].w).toBeGreaterThan(textWidth('CHARGE CURRENT SETTING', 12, true) + 20);
});

test('no two symbols land on each other in 400 random groups', () => {
	let seed = 7;
	const roll = (n: number): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
	const nets = ['+5V', '+3V3', 'GND', 'GND', 'SIG_A', 'SIG_B', 'OUT', 'EN', 'FB'];
	for (let run = 0; run < 400; run++) {
		const parts: Record<string, PartPin[]> = {};
		const entries = Array.from({ length: 2 + roll(6) }, (_, i): SpecEntry => {
			const kind = ['R', 'C', 'C', 'L', 'U', 'J'][roll(6)];
			const ref = `${kind}${i + 1}`;
			const size = kind === 'U' ? 3 + roll(8) : kind === 'J' ? 2 + roll(5) : 2;
			if (size > 2 || kind === 'J')
				parts[ref] = Array.from({ length: size }, (_, k) => pin(String(k + 1), `P${k + 1}`, (['input', 'output', 'bidir'] as const)[roll(3)]));
			return { ref, value: '10uF/10V', group: 'G', pins: Object.fromEntries(Array.from({ length: size }, (_, k) => [k + 1, nets[roll(nets.length)]])) };
		});
		const { stacked } = compose(entries, parts);
		expect(stacked.filter(f => f.message.includes('on top of')), JSON.stringify(entries)).toEqual([]);
	}
}, 30_000);
