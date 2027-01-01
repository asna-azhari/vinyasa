import { expect, test } from 'vitest';
import type { Drawing, Flag, SpecEntry, Wire } from '../src/types.ts';
import { verifyDesign } from '../src/verify.ts';

/** One-pin parts at given points are enough to test connectivity. */
function page(file: string, pins: [ref: string, net: string, x: number, y: number][], wires: Wire[], flags: Flag[] = []) {
	const entries: SpecEntry[] = pins.map(([ref, net]) => ({ ref, pins: { 1: net } }));
	const drawing: Drawing = {
		parts: pins.map(([ref, , x, y]) => ({ ref, x, y, rotation: 0, mirror: false, pins: [{ number: '1', name: '1', x, y, length: 10 }] })),
		wires, flags, boxes: [], problems: [], outside: [],
	};
	return { file, entries, drawing };
}
const errors = (...pages: ReturnType<typeof page>[]) => verifyDesign(pages).filter(f => f.level === 'error');

test('a wire end touching the middle of another net is a SHORT naming both', () => {
	const found = errors(page('a.json', [['R1', 'A', 0, 0], ['R2', 'A', 100, 0], ['R3', 'B', 50, 50]], [
		{ line: [0, 0, 100, 0], net: 'A' }, { line: [50, 50, 50, 0], net: 'B' }]));
	const shorts = found.filter(f => f.code === 'SHORT');
	expect(shorts).toHaveLength(1);
	expect(shorts[0].message).toMatch(/A.*B/);
});

test('wires that merely cross are not connected', () => {
	expect(errors(page('a.json', [['R1', 'A', 0, 0], ['R2', 'A', 100, 0], ['R3', 'B', 50, 50], ['R4', 'B', 50, -50]], [
		{ line: [0, 0, 100, 0], net: 'A' }, { line: [50, 50, 50, -50], net: 'B' }]))).toEqual([]);
});

test('two nets joined by an unnamed wire are a MERGE', () => {
	expect(errors(page('a.json', [['R1', 'A', 0, 0], ['R2', 'B', 100, 0]], [{ line: [0, 0, 100, 0] }])).map(f => f.code)).toEqual(['MERGE']);
});

test('one net on two separate unnamed wires is a SPLIT', () => {
	expect(errors(page('a.json', [['R1', 'A', 0, 0], ['R2', 'A', 100, 0]], [{ line: [0, 0, 20, 0] }, { line: [100, 0, 80, 0] }])).map(f => f.code)).toEqual(['SPLIT']);
});

test('one net on two separate wires of the same name is connected', () => {
	expect(errors(page('a.json', [['R1', 'A', 0, 0], ['R2', 'A', 100, 0]], [{ line: [0, 0, 20, 0], net: 'A' }, { line: [100, 0, 80, 0], net: 'A' }]))).toEqual([]);
});

test('a wire carrying the wrong name is reported even when nothing else touches it', () => {
	expect(errors(page('a.json', [['R1', 'A', 0, 0]], [{ line: [0, 0, 20, 0], net: 'B' }])).map(f => f.code)).toEqual(['MERGE']);
});

test('a flag at the pin names the net', () => {
	expect(errors(page('a.json', [['C1', 'GND', 0, 0], ['C2', 'GND', 100, 0]], [], [
		{ kind: 'Ground', net: 'GND', x: 0, y: 0, rotation: 0 }, { kind: 'Ground', net: 'GND', x: 100, y: 0, rotation: 0 }]))).toEqual([]);
});

test('a pin with a net but no wire is FLOAT', () => {
	const found = errors(page('a.json', [['R1', 'A', 0, 0]], []));
	expect(found.map(f => f.code)).toEqual(['FLOAT']);
	expect(found[0].message).toContain('R1');
});

test('a net whose second page is unnamed is a SPLIT naming both files', () => {
	const found = errors(
		page('a.json', [['U1', 'SDA', 0, 0]], [{ line: [0, 0, 20, 0], net: 'SDA' }]),
		page('b.json', [['U2', 'SDA', 0, 0], ['R1', 'SDA', 20, 0]], [{ line: [0, 0, 20, 0] }]));
	expect(found.map(f => f.code)).toEqual(['SPLIT']);
	expect(found[0].message).toMatch(/a\.json.*b\.json/);
});

test('same coordinates on different pages do not touch', () => {
	expect(errors(page('a.json', [['R1', 'A', 0, 0]], [{ line: [0, 0, 20, 0], net: 'A' }]),
		page('b.json', [['R2', 'B', 0, 0]], [{ line: [0, 0, 20, 0], net: 'B' }]))).toEqual([]);
});

test('an NC pin without a wire is fine, but a wire on it is not', () => {
	expect(errors(page('a.json', [['U1', 'NC', 0, 0]], []))).toEqual([]);
	expect(errors(page('a.json', [['U1', 'NC', 0, 0], ['R1', 'A', 20, 0]], [{ line: [0, 0, 20, 0], net: 'A' }])).map(f => f.code)).toEqual(['MERGE']);
});

test('a net with a single pin in the whole design is a warning', () => {
	const found = verifyDesign([page('a.json', [['R1', 'A', 0, 0]], [{ line: [0, 0, 20, 0], net: 'A' }])]);
	expect(found.map(f => [f.level, f.code])).toEqual([['warning', 'SINGLE_PIN_NET']]);
});

test('parts that left the sheet are OUTSIDE errors, naming them', () => {
	const p = page('a.json', [], []);
	p.drawing.outside = ['C7', 'C8'];
	const [f] = errors(p);
	expect(f.code).toBe('OUTSIDE');
	expect(f.message).toMatch(/C7, C8.*split this page/);
});
