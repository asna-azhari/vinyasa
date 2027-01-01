import { expect, test } from 'vitest';
import { layoutPage } from '../src/layout/index.ts';
import { classifyPin } from '../src/layout/nets.ts';
import type { SpecEntry, SymbolGeometry } from '../src/types.ts';

const R: SymbolGeometry = { center: { x: 0, y: 0 }, pins: [
	{ number: '1', name: '1', x: -20, y: 0, length: 10 },
	{ number: '2', name: '2', x: 20, y: 0, length: 10 }] };
const area = { left: 10, bottom: 10, width: 1635, height: 1150 };
const divider: SpecEntry[] = [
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
	for (const p of run().parts) {
		expect(Math.abs(p.x % 5)).toBe(0);
		expect(Math.abs(p.y % 5)).toBe(0);
	}
});

test.each([['+24V_IN', 'Power'], ['AGND', 'AnalogGround'], ['VSS_PD', 'Ground'], ['SENSE_IN', null]])(
	'classifyPin %s', (name, kind) => expect(classifyPin(name)).toBe(kind));

test('a two-pin net is an unnamed wire, unless it goes on to another page', () => {
	const pair: SpecEntry[] = [{ ref: 'R1', pins: { 1: 'IN', 2: 'LINK' } }, { ref: 'R2', pins: { 1: 'LINK', 2: 'OUT' } }];
	const names = (cross: string[]) => layoutPage(pair, new Map([['R1', R], ['R2', R]]), { area, crossPageNets: new Set(cross) }).wires.map(w => w.net ?? '');
	expect(names([])).not.toContain('LINK');
	expect(names(['LINK'])).toContain('LINK');
});
