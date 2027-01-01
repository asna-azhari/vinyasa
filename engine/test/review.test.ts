import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { buildProject } from '../src/build.ts';
import { classifyPin } from '../src/layout/nets.ts';
import { loadPart } from '../src/parts/store.ts';
import { makeSymbol } from '../src/symbols/index.ts';
import type { PartData } from '../src/types.ts';
import { findSymbolOverlaps } from '../src/verify.ts';
import { cleanUp, folder } from './helpers.ts';

afterEach(cleanUp);

type Part = Record<string, unknown>;
const PART = { mpn: 'X', manufacturer: 'M', package: 'P', source: 'datasheet', verified: false };
const files = (components: Part[], parts: Record<string, unknown> = {}, page = 'a.json') => folder({
	'project.json': { title: 'T', pages: [page] }, [page]: { components },
	...Object.fromEntries(Object.entries(parts).map(([name, pins]) => [`parts/${name}.json`, Array.isArray(pins) ? { ...PART, pins } : pins])),
});
const run = async (components: Part[], parts: Record<string, unknown> = {}) => (await buildProject(files(components, parts), { write: false })).findings;
const errorsOf = async (components: Part[], parts: Record<string, unknown> = {}) =>
	(await run(components, parts)).filter(f => f.level === 'error').map(f => `${f.code} ${f.message}`).join('\n');
const r = (ref: string, a: unknown, b: unknown = 'GND', extra: Part = {}): Part => ({ ref, value: '1k', group: 'G', pins: { 1: a, 2: b }, ...extra });
const p = (number: unknown, name: string, type?: string): Part => ({ number, name, ...(type ? { type } : {}) });

test('a part file with an unknown or missing pin type is refused, naming the pin', async () => {
	const good = [p('1', 'GND', 'ground'), p('2', 'OUT', 'output')];
	const u1 = { ref: 'U1', part: 'X', pins: { 1: 'GND', 2: 'A' } };
	expect(await errorsOf([u1, r('R1', 'A')], { X: [...good, p('3', 'VDD', 'supply')] })).toMatch(/U1.*pin 3.*supply/);
	expect(await errorsOf([u1, r('R1', 'A')], { X: [...good, p('4', 'EN')] })).toMatch(/U1.*pin 4.*type/);
	expect(await errorsOf([u1, r('R1', 'A')], { X: good })).toBe('');
});

test('a part file is read tolerantly where nothing can go wrong, and never becomes verified by accident', () => {
	const dir = files([], { X: { mpn: 5, verified: 'false', pins: [p(1, 'A', 'passive')] } });
	expect(loadPart(dir, 'X')).toMatchObject({ mpn: '5', package: '', verified: false, pins: [{ number: '1', name: 'A' }] });
});

test('NC1 is a net like any other; NC and N.C. mean open', async () => {
	const found = await run([r('R1', 'NC1', 'A'), r('R2', 'NC1', 'A')]);
	expect(found).toEqual([]);
	expect(await run([r('R1', 'NC', 'A'), r('R2', 'N.C.', 'A')])).toEqual([]);
	const dir = files([r('R1', 'NC1', 'A'), r('R2', 'A', 'NC1', { group: 'H' })]);
	await buildProject(dir, { write: true });
	expect(fs.readFileSync(path.join(dir, 'out', 'a.svg'), 'utf8')).toMatch(/>NC1</);
});

test.each([[null], [['SIG']], [''], ['  '], [{}], [true]])('a net that is %j is an error, not an open pin', async (net) => {
	expect(await errorsOf([r('R1', net, 'A'), r('R2', 'A')])).toMatch(/R1.*"1"/);
});

test('two keys that disagree about a pin are an error', async () => {
	const X = [p('1', 'GND', 'ground'), p('2', 'OUT', 'output')];
	const u1 = (pins: Part) => [{ ref: 'U1', part: 'X', pins }, r('R1', 'A')];
	expect(await errorsOf(u1({ 1: 'GND', GND: 'AGND', 2: 'A' }), { X })).toMatch(/U1.*AGND/);
	expect(await errorsOf(u1({ gnd: 'AGND', GND: 'GND', 2: 'A' }), { X })).toMatch(/U1.*AGND/);
	expect(await errorsOf(u1({ 1: 'GND', GND: 'GND', 2: 'A' }), { X })).toBe('');
});

test('a TVS with an anode and a cathode shows which is which', () => {
	const tvs = (names: string[], pins: Record<string, string>) => makeSymbol({ ref: 'D1', symbol: 'TVS', pins },
		{ ...PART, pins: names.map((name, i) => ({ number: String(i + 1), name, type: 'passive' })) } as PartData);
	const oneWay = tvs(['K', 'A'], { 1: '+5V', 2: 'GND' });
	expect(oneWay.pins.map(pin => pin.name)).toEqual(['A', 'K']);
	expect(oneWay.art).toEqual(makeSymbol({ ref: 'D1', symbol: 'ZENER', pins: {} }, undefined).art);
	expect(tvs(['1', '2'], {}).art).not.toEqual(oneWay.art);
});

test('net names that only look like earth or supply', () => {
	for (const name of ['PERIPH_EN', 'PEDAL_ADC', 'PE0', 'PE15'])
		expect(classifyPin(name), name).toBeNull();
	for (const name of ['PE', 'PE_IN'])
		expect(classifyPin(name), name).toBe('ProtectGround');
	for (const name of ['+3.3V', '-12V', '3.3V', '+1.8V_CORE', '+3V3'])
		expect(classifyPin(name), name).toBe('Power');
	for (const name of ['1.5K', '3.3', 'D-'])
		expect(classifyPin(name), name).toBeNull();
});

const Q = [p('1', 'G', 'input'), p('2', 'S', 'passive'), p('3', 'D', 'passive')];
const PNP = [p('1', 'B', 'input'), p('2', 'E', 'passive'), p('3', 'C', 'passive')];
test.each<[string, Part[]]>([
	['PNP and resistor', [{ ref: 'Q5', part: 'PNP', symbol: 'PNP', value: 'BC857', group: 'G', pins: { 1: 'GND', 2: 'VIN_LONG_SUPPLY', 3: '+5V' } }, r('R7', 'GND', 'VIN_LONG_SUPPLY')]],
	['NMOS and capacitor', [{ ref: 'Q9', part: 'Q', symbol: 'NMOS', value: 'AO3400', group: 'G', pins: { G: 'FB', S: 'SIG_A', D: 'VIN_LONG_SUPPLY' } }, r('C11', 'VIN_LONG_SUPPLY', 'PGND')]],
])('no wire runs across the lead of another part: %s', async (_name, components) => {
	const found = await run(components, { Q, PNP });
	expect(found.filter(f => f.level === 'error' || f.code === 'SYMBOL_OVERLAP')).toEqual([]);
});

test('a wire across a lead is seen, one that ends on the tip is not', () => {
	const symbols = new Map([['R1', makeSymbol({ ref: 'R1', pins: {} }, undefined)]]);
	const part = { ref: 'R1', x: 0, y: 0, rotation: 0, mirror: false, pins: symbols.get('R1')!.pins };
	const seen = (line: number[]) => findSymbolOverlaps({ parts: [part], wires: [{ line }], flags: [], boxes: [], problems: [], outside: [] }, symbols).length;
	expect(seen([-15, -20, -15, 20])).toBe(1);
	expect(seen([-20, -20, -20, 20])).toBe(0);
	expect(seen([-60, 0, -20, 0])).toBe(0);
});

test('a group the patterns cannot draw is drawn with names instead of failing', async () => {
	const J = Array.from({ length: 7 }, (_, i) => p(String(i + 1), String(i + 1), 'passive'));
	const nets = ['A', 'B', 'GND', 'C', 'VIN_LONG_SUPPLY', 'OUT', 'D'];
	expect(await errorsOf([{ ref: 'J1', part: 'J', group: 'G', pins: Object.fromEntries(nets.map((net, i) => [i + 1, net])) }, r('C1', 'VIN_LONG_SUPPLY')], { J })).toBe('');
	expect(await errorsOf([r('C3', '+5V', 'VERY_LONG_SIGNAL_NAME_7'), r('R6', 'VERY_LONG_SIGNAL_NAME_7', 'FB', { mirror: true })])).toBe('');
});

test('an open pin on a two-pin part draws', async () => {
	expect(await errorsOf([r('R1', 'A', 'NC'), { ref: 'D2', symbol: 'LED', value: 'RED', group: 'H', pins: { A: 'NC', K: '+3V3' } }])).toBe('');
});

test('wrong JSON types are converted or refused with the part named', async () => {
	expect(await errorsOf([r('R1', 'A', 'GND', { value: 100, group: 5 }), r('R2', 'A')])).toBe('');
	expect(await errorsOf([r('R1', 'A', 'GND', { dnp: 'true' })])).toMatch(/R1.*"dnp"/);
	expect(await errorsOf([r('R1', 'A', 'GND', { mirror: 1 })])).toMatch(/R1.*"mirror"/);
	expect(await errorsOf([r('R1', 'A', 'GND', { lcsc: 'C 12' })])).toMatch(/R1.*C 12/);
	expect(await errorsOf([r('R1', 'A', 'GND', { part: '../x' })])).toMatch(/R1.*\.\.\/x/);
	expect(await errorsOf([r('R1', 'A', 'GND', { value: {} })])).toMatch(/R1.*"value"/);
	expect(await errorsOf([{ ref: 'R1', value: '1k', pins: ['A', 'B'] }])).toMatch(/R1.*"pins"/);
});

test('names that would be taken for something else are refused', async () => {
	expect(await errorsOf([r('R1', 'D [0]', 'D [1]')])).toMatch(/R1.*D \[0\]/);
	expect(await errorsOf([r('R1', 'A'), r('r1', 'A')])).toMatch(/DUPLICATE/);
});

test('a mistyped folder is not created', async () => {
	const dir = path.join(folder({}), 'nope');
	const { findings } = await buildProject(dir, { write: true });
	expect(findings.map(f => f.message).join()).toContain('not found');
	expect(fs.existsSync(dir)).toBe(false);
});

test('pages with the same file name in two folders both get an SVG; pages outside are refused', async () => {
	const page = (ref: string) => ({ components: [r(ref, 'A'), r(`${ref}0`, 'A')] });
	const dir = folder({ 'project.json': { title: 'T', pages: ['x/p.json', 'y/p.json'] }, 'x/p.json': page('R1'), 'y/p.json': page('R2') });
	await buildProject(dir, { write: true });
	expect(fs.readdirSync(path.join(dir, 'out')).filter(name => name.endsWith('.svg'))).toEqual(['x-p.svg', 'y-p.svg']);
	const outside = folder({ 'project.json': { title: 'T', pages: ['../p.json'] } });
	expect((await buildProject(outside, { write: false })).findings[0].message).toContain('../p.json');
});

test('a key written twice in one JSON object is an error, since JSON would keep only the last', async () => {
	const load = async (pins: string, more = '') => (await buildProject(folder({ 'project.json': { title: 'T', pages: ['a.json'] },
		'a.json': `{"components":[{"ref":"R1","value":"1k","pins":${pins}},{"ref":"R2","value":"1, \\"1\\": {","pins":{"1":"A","2":"GND"}}${more}]}` }), { write: false })).findings;
	expect((await load('{"1":"A","1":"B","2":"GND"}')).map(f => `${f.level} ${f.message}`).join()).toMatch(/error.*"1".*twice/);
	expect(await load('{"1":"A","2":"GND"}')).toEqual([]);
	expect((await load('{"1":"A","2":"GND"}', ',{"ref":"R3","ref":"R4","value":"1k","pins":{"1":"A","2":"GND"}}')).map(f => f.message).join()).toMatch(/"ref".*twice/);
});
