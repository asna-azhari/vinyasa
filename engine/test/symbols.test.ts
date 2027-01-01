import { expect, test } from 'vitest';
import { toWorld } from '../src/layout/canvas.ts';
import { boxOfPins, outwardOf } from '../src/layout/geometry.ts';
import { makeSymbol, transformArt } from '../src/symbols/index.ts';
import type { Item, PartData, PartPin, PinType, SymbolDef } from '../src/types.ts';

const part = (...pins: [string, string, PinType][]): PartData => ({ mpn: 'X', manufacturer: '', package: '', source: 'datasheet', verified: false,
	pins: pins.map(([number, name, type]): PartPin => ({ number, name, type })) });
const at = (s: SymbolDef, number: string) => s.pins.find(p => p.number === number)!;
const xs = (s: SymbolDef) => s.pins.map(p => p.x);
const ys = (s: SymbolDef) => s.pins.map(p => p.y);
const facing = (s: SymbolDef, number: string) => outwardOf(at(s, number), boxOfPins(s.pins, s.center), s.center);

const ams = part(['1', 'GND', 'ground'], ['2', 'VOUT', 'output'], ['3', 'VIN', 'input'], ['4', 'VOUT', 'output']);

test('AMS1117: VIN left, both VOUT right, GND at the bottom', () => {
	const s = makeSymbol({ ref: 'U1', pins: {} }, ams);
	expect(at(s, '3').x).toBe(Math.min(...xs(s)));
	expect(at(s, '2').x).toBe(Math.max(...xs(s)));
	expect(at(s, '4').x).toBe(Math.max(...xs(s)));
	expect(at(s, '1').y).toBe(Math.min(...ys(s)));
	expect(facing(s, '1')).toEqual({ dx: 0, dy: -1 });
});

test('raw library types still give every pin a usable direction', () => {
	const s = makeSymbol({ ref: 'U1', pins: {} }, part(['1', 'GND', 'ground'], ['2', 'VOUT', 'bidir'], ['3', 'VIN', 'power']));
	expect(facing(s, '3')).toEqual({ dx: -1, dy: 0 });
	expect(facing(s, '2')).toEqual({ dx: 1, dy: 0 });
	expect(facing(s, '1')).toEqual({ dx: 0, dy: -1 });
});

test('a few power pins point up and a few grounds point down', () => {
	const s = makeSymbol({ ref: 'U1', pins: {} }, part(['1', 'IN', 'input'], ['2', 'OUT', 'output'], ['3', 'VDD', 'power'], ['4', 'VDDIO', 'power'], ['5', 'GND', 'ground']));
	expect(facing(s, '3')).toEqual({ dx: 0, dy: 1 });
	expect(facing(s, '4')).toEqual({ dx: 0, dy: 1 });
	expect(facing(s, '5')).toEqual({ dx: 0, dy: -1 });
});

test('53 pins: none lost, none stacked, all on the grid, all facing out', () => {
	const pins = Array.from({ length: 53 }, (_, i): [string, string, PinType] => [String(i + 1), i < 22 ? 'GND' : `IO${i}`, i < 22 ? 'ground' : i < 24 ? 'power' : i < 28 ? 'input' : i < 34 ? 'nc' : 'bidir']);
	const s = makeSymbol({ ref: 'U1', pins: {} }, part(...pins));
	expect(s.pins).toHaveLength(53);
	expect(new Set(s.pins.map(p => `${p.x},${p.y}`)).size).toBe(53);
	for (const p of s.pins) {
		expect(Math.abs((p.x - s.center.x) % 5)).toBe(0);
		expect(Math.abs((p.y - s.center.y) % 5)).toBe(0);
		expect(facing(s, p.number)).not.toEqual({ dx: 0, dy: 0 });
	}
	const rows = (side: number) => s.pins.filter(p => p.x === side).length;
	expect(Math.abs(rows(Math.min(...xs(s))) - rows(Math.max(...xs(s))))).toBeLessThanOrEqual(8);
});

test('a connector is one column in pin order, facing right', () => {
	const s = makeSymbol({ ref: 'J1', pins: {} }, part(['1', 'VBUS', 'power'], ['2', 'D-', 'bidir'], ['3', 'D+', 'bidir'], ['4', 'GND', 'ground']));
	expect(new Set(xs(s)).size).toBe(1);
	expect(ys(s)).toEqual([...ys(s)].sort((a, b) => b - a));
	expect(facing(s, '2')).toEqual({ dx: 1, dy: 0 });
});

test('a resistor needs no part data and has its pins at x = -20 and 20', () =>
	expect(makeSymbol({ ref: 'R1', pins: {} }, undefined).pins.map(p => [p.number, p.x, p.y])).toEqual([['1', -20, 0], ['2', 20, 0]]));

test('a diode follows its pin names: with 1=K, 2=A it points at pin 1', () => {
	const s = makeSymbol({ ref: 'D1', pins: {} }, part(['1', 'K', 'passive'], ['2', 'A', 'passive']));
	expect(at(s, '1').x).toBe(20);
	const triangle = s.art.find(i => i.t === 'poly') as Extract<Item, { t: 'poly' }>;
	const tip = [0, 2, 4].map(i => [triangle.points[i], triangle.points[i + 1]]).filter(([, y]) => y === 0);
	expect(tip).toHaveLength(1);
	expect(tip[0][0]).toBeGreaterThan(0);
});

test('a diode without part data is wired by A and K', () =>
	expect(makeSymbol({ ref: 'D1', pins: {} }, undefined).pins.map(p => p.number).sort()).toEqual(['A', 'K']));

test('polarity that cannot be read is refused, not guessed', () => {
	expect(() => makeSymbol({ ref: 'D1', pins: {} }, part(['1', '1', 'passive'], ['2', '2', 'passive']))).toThrow(/D1.*A and K/);
	expect(() => makeSymbol({ ref: 'Q1', pins: {} }, part(['1', 'G', 'input'], ['2', 'S', 'passive'], ['3', 'D', 'passive']))).toThrow(/Q1.*symbol/);
	expect(() => makeSymbol({ ref: 'Q1', symbol: 'NMOS', pins: {} }, part(['1', 'B', 'input'], ['2', 'C', 'passive'], ['3', 'E', 'passive']))).toThrow(/Q1.*G, D and S/);
	expect(() => makeSymbol({ ref: 'U1', symbol: 'WHAT', pins: {} }, ams)).toThrow(/WHAT/);
	expect(() => makeSymbol({ ref: 'U1', pins: {} }, undefined)).toThrow(/U1.*part data/);
});

test('NMOS has drain on top, PMOS source on top', () => {
	const fet = part(['1', 'G', 'input'], ['2', 'S', 'passive'], ['3', 'D', 'passive']);
	const n = makeSymbol({ ref: 'Q1', symbol: 'NMOS', pins: {} }, fet);
	const p = makeSymbol({ ref: 'Q1', symbol: 'PMOS', pins: {} }, fet);
	expect(at(n, '3').y).toBeGreaterThan(at(n, '2').y);
	expect(at(p, '2').y).toBeGreaterThan(at(p, '3').y);
});

test.each(['R', 'C', 'CP', 'L', 'FB', 'D', 'ZENER', 'SCHOTTKY', 'TVS', 'LED', 'NPN', 'PNP', 'NMOS', 'PMOS', 'XTAL', 'FUSE', 'SW', 'CONN', 'IC'])(
	'%s: turned and mirrored, a drawn line still ends on every pin', (symbol) => {
		const names: Record<string, string[]> = { CP: ['+', '-'], NPN: ['B', 'C', 'E'], PNP: ['B', 'C', 'E'], NMOS: ['G', 'D', 'S'], PMOS: ['G', 'D', 'S'] };
		const pins = (names[symbol] ?? ['A', 'K']).map((name, i): [string, string, PinType] => [String(i + 1), name, 'passive']);
		const s = makeSymbol({ ref: 'X1', symbol, pins: {} }, part(...pins));
		for (const rotation of [0, 90, 180, 270]) {
			for (const mirror of [false, true]) {
				const placed = { ref: 'X1', x: 100, y: 200, rotation, mirror, pins: [] };
				const ends = transformArt(s.art, placed, s.center).flatMap(i => (i.t === 'line' ? [i.points.slice(0, 2), i.points.slice(-2)] : []));
				for (const pin of s.pins) {
					const tip = toWorld(pin, s.center, placed);
					expect(ends.some(([x, y]) => Math.hypot(x - tip.x, y - tip.y) < 0.01)).toBe(true);
				}
			}
		}
	});

test('text never turns upside down or backwards, and keeps to its side', () => {
	const art: Item[] = [{ t: 'text', x: 10, y: 0, text: 'EN', size: 8, anchor: 'start', color: '#000' }];
	const turn = (rotation: number, mirror: boolean) => {
		const [i] = transformArt(art, { ref: 'U1', x: 0, y: 0, rotation, mirror, pins: [] }, { x: 0, y: 0 });
		return i.t === 'text' ? [i.anchor, i.rotate ?? 0] : [];
	};
	expect(turn(0, false)).toEqual(['start', 0]);
	expect(turn(180, false)).toEqual(['end', 0]);
	expect(turn(0, true)).toEqual(['end', 0]);
	expect(turn(90, false)).toEqual(['start', 90]);
	expect(turn(270, false)).toEqual(['end', 90]);
});
