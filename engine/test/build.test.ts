import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { buildProject } from '../src/build.ts';
import * as layout from '../src/layout/index.ts';
import { toPdf } from '../src/render/pdf.ts';
import { toSvg } from '../src/render/svg.ts';
import { missingGlyphs, printable, textWidth } from '../src/scene/text.ts';
import type { Scene } from '../src/types.ts';
import { cap, cleanUp, folder, ldoPage, ldoProject, pdfText } from './helpers.ts';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); cleanUp(); });
const errors = (r: { findings: { level: string }[] }) => r.findings.filter(f => f.level === 'error');

test('builds a searchable PDF from a folder whose name has a space', async () => {
	const dir = folder(ldoProject());
	const result = await buildProject(dir, { write: true });
	expect(errors(result)).toEqual([]);
	expect(result.pdf).toBe(path.join(dir, 'out', `${path.basename(dir)}.pdf`));
	expect(fs.readFileSync(result.pdf!).subarray(0, 5).toString()).toBe('%PDF-');
	const text = (await pdfText(result.pdf!)).flat();
	for (const wanted of ['U1', 'AMS1117-3.3', '10uF', '+3V3', 'GND', 'REGULATOR'])
		expect(text).toContain(wanted);
	expect(fs.existsSync(path.join(dir, 'out', '01-reg.svg'))).toBe(true);
	expect(fs.existsSync(path.join(dir, 'out', 'report.txt'))).toBe(true);
});

test('check writes no PDF', async () => {
	const dir = folder(ldoProject());
	await buildProject(dir, { write: false });
	expect(fs.existsSync(path.join(dir, 'out'))).toBe(false);
});

test('the font has every symbol a schematic needs, and unknown characters are visible', () => {
	expect(missingGlyphs('Ω Ω µ μ ± ° ≤ ≥ → × é')).toEqual([]);
	expect(missingGlyphs('三')).toEqual(['三']);
	expect(printable('10kΩ 三')).toMatch(/^10k. \?$/);
	// The layout reserves 5 units per character for a net name.
	for (const net of ['I2C_SDA', 'RS485_TXD', 'VCC5V0_SYS', 'USB_CC1'])
		expect(textWidth(net, 9)).toBeLessThanOrEqual(net.length * 5);
});

test('a shorted drawing gives no PDF, and the report says SHORT', async () => {
	const real = layout.layoutPage;
	vi.spyOn(layout, 'layoutPage').mockImplementation((...args) => {
		const drawing = real(...args);
		const [a, b] = drawing.flags;
		drawing.wires.push({ line: [a.x, a.y, b.x, b.y] });
		return drawing;
	});
	const dir = folder(ldoProject());
	const result = await buildProject(dir, { write: true });
	expect(errors(result).length).toBeGreaterThan(0);
	expect(result.pdf).toBeUndefined();
	expect(fs.readdirSync(path.join(dir, 'out'))).toEqual(['report.txt']);
	expect(fs.readFileSync(path.join(dir, 'out', 'report.txt'), 'utf8')).toContain('SHORT');
});

test('a PDF that is open elsewhere is reported and left intact', async () => {
	const dir = folder(ldoProject());
	const { pdf } = await buildProject(dir, { write: true });
	const before = fs.readFileSync(pdf!);
	vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); });
	await expect(buildProject(dir, { write: true })).rejects.toThrow(/close it and run again/);
	expect(fs.readFileSync(pdf!).equals(before)).toBe(true);
	expect(fs.readdirSync(path.join(dir, 'out')).filter(f => f.endsWith('.tmp'))).toEqual([]);
});

test('PDF and SVG show the same text', async () => {
	const texts = ['R1', '10kΩ', 'I2C_SDA', 'A & <B>'];
	const scene: Scene = { width: 1655, height: 1170, items: texts.map((text, i) => ({ t: 'text' as const, x: 100, y: 100 + (i * 40), text, size: 10, anchor: 'middle' as const, color: '#000000', ...(i === 2 ? { rotate: 90 as const } : {}) })) };
	const svg = [...toSvg(scene).matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1].replace('&lt;', '<').replace('&gt;', '>').replace('&amp;', '&'));
	const [pdf] = await pdfText(await toPdf([scene], { title: 'T', author: '' }));
	// The ohm sign and the Greek capital are one character to a search.
	const plain = (list: string[]) => list.map(t => t.normalize('NFKC')).sort();
	expect(plain(pdf)).toEqual(plain(svg));
	expect(svg).toHaveLength(4);
});

test('an unknown part offline names what is missing', async () => {
	vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
	const page = ldoPage();
	page.components.push({ ref: 'U2', lcsc: 'C6186', pins: {} });
	const found = errors(await buildProject(folder(ldoProject({ '01-reg.json': page })), { write: false }));
	expect(JSON.stringify(found)).toMatch(/UNKNOWN_PART.*C6186.*parts\/C6186\.json/);
});

test('a missing value is a warning, and DNP is printed', async () => {
	const page = ldoPage();
	page.components.push({ ref: 'R9', pins: { 1: '+3V3', 2: 'GND' }, dnp: true });
	const result = await buildProject(folder(ldoProject({ '01-reg.json': page })), { write: true });
	expect(result.findings.filter(f => f.code === 'NO_VALUE').map(f => f.message).join()).toContain('R9');
	expect((await pdfText(result.pdf!)).flat().join(' ')).toContain('DNP');
});

test('ports given by pin name reach the drawing', async () => {
	const page = { components: [{ ref: 'D1', value: 'SS14', pins: { A: '+24V_IN', K: '+24V' }, ports: { A: 'IN', K: 'OUT' } }] };
	const spy = vi.spyOn(layout, 'layoutPage');
	await buildProject(folder({ 'project.json': { title: 'T', pages: ['a.json'] }, 'a.json': page }), { write: false });
	expect(spy.mock.results[0].value.flags.map((f: { kind: string; net: string }) => `${f.kind} ${f.net}`).sort()).toEqual(['Port-IN +24V_IN', 'Port-OUT +24V']);
});

test('a signal joining two pages by a two-pin wire is fine here but risky in EasyEDA', async () => {
	const r = (ref: string, a: string, b: string) => ({ ref, value: '1k', lcsc: '', pins: { 1: a, 2: b } });
	const result = await buildProject(folder({
		'project.json': { title: 'T', pages: ['a.json', 'b.json'] },
		'a.json': { components: [r('R1', 'X', 'LINK'), r('R2', 'LINK', 'Y')] },
		'b.json': { components: [r('R3', 'LINK', 'X'), cap('C1', 'Y', 'GND')] },
	}), { write: false });
	expect(errors(result)).toEqual([]);
	expect(result.findings.filter(f => f.code === 'EASYEDA_SPLIT').map(f => f.message).join()).toContain('LINK');
});

test('a resistor or capacitor does not need its download; anything with a real pinout does', async () => {
	vi.stubGlobal('fetch', async () => { throw new Error('HTTP 403'); });
	const page = (extra: object) => ({ title: 'x', components: [
		{ ref: 'R1', lcsc: 'C17909', value: '120R', pins: { 1: 'A', 2: 'GND' } }, { ref: 'R2', value: '1k', pins: { 1: 'A', 2: 'GND' } }, extra] });
	const run = async (extra: object) => buildProject(folder({ 'project.json': { title: 't', pages: ['a.json'] }, 'a.json': page(extra) }), { write: true });

	const plain = await run({ ref: 'C1', lcsc: 'C1', value: '1uF', pins: { 1: 'A', 2: 'GND' } });
	expect(errors(plain)).toEqual([]);
	expect(plain.pdf).toBeDefined();
	expect(plain.findings.filter(f => f.code === 'UNKNOWN_PART').map(f => [f.level, f.message.split(':')[0]])).toEqual([['warning', 'R1'], ['warning', 'C1']]);

	for (const extra of [
		{ ref: 'D1', lcsc: 'C2', value: 'LED', pins: { A: 'A', K: 'GND' } },
		{ ref: 'C1', lcsc: 'C1', symbol: 'CP', value: '1uF', pins: { '+': 'A', '-': 'GND' } },
	])
		expect(errors(await run(extra)).map(f => (f as { code?: string }).code)).toContain('UNKNOWN_PART');
});
