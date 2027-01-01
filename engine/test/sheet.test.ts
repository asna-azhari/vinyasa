import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { buildProject, markReviewed } from '../src/build.ts';
import * as layout from '../src/layout/index.ts';
import { bomPages, bomRows } from '../src/scene/bom.ts';
import { notesPages, placeNotes } from '../src/scene/notes.ts';
import { LAYOUT_AREA, sheetItems } from '../src/scene/sheet.ts';
import { textWidth } from '../src/scene/text.ts';
import type { Finding, Item, Note, Project } from '../src/types.ts';
import { cap, cleanUp, folder, LDO, ldoPage, ldoProject, pdfText } from './helpers.ts';

afterEach(() => { vi.restoreAllMocks(); cleanUp(); });
const words = (items: Item[]) => items.flatMap(i => (i.t === 'text' ? [i.text] : []));
const project: Project = { title: 'Sensor Node', revision: 'A', date: '2026-12-27', author: 'Tester', company: '', status: 'DRAFT', pages: [] };
const sheet = { title: 'Power', index: 1, total: 3 };
const warn = (code: Finding['code']): Finding => ({ level: 'warning', code, message: 'm' });

test('the title block carries what a reviewer needs', () => {
	const text = words(sheetItems(project, sheet, { findings: [warn('NO_VALUE'), warn('SINGLE_PIN_NET'), warn('UNVERIFIED'), warn('EASYEDA_SPLIT')], reviewed: false, usesEasyeda: false }));
	for (const wanted of ['Sensor Node', 'Power', 'Rev A', '2026-12-27', 'Tester', 'Sheet 1 of 3', 'DRAFT', '2 warnings, 1 unverified part', 'Not reviewed'])
		expect(text).toContain(wanted);
	expect(words(sheetItems(project, sheet, { findings: [], reviewed: true, usesEasyeda: false }))).toEqual(expect.arrayContaining(['Reviewed by AI', 'No warnings']));
});

test('the attribution appears with both links exactly when library data is used', () => {
	const items = sheetItems(project, sheet, { findings: [], reviewed: false, usesEasyeda: true });
	expect(words(items)).toContain('Part data: JLCEDA/EasyEDA Official Library');
	expect(items.flatMap(i => (i.t === 'text' && i.link ? [i.link] : []))).toEqual(['https://lceda.cn/', 'https://easyeda.com']);
	expect(words(sheetItems(project, sheet, { findings: [], reviewed: false, usesEasyeda: false })).join()).not.toContain('EasyEDA');
});

test('a long title is shortened to fit its cell', () => {
	const items = sheetItems({ ...project, title: 'Very long title '.repeat(20) }, sheet, { findings: [], reviewed: false, usesEasyeda: false });
	for (const i of items) {
		if (i.t === 'text' && i.anchor === 'start')
			expect(i.x + textWidth(i.text, i.size, i.bold)).toBeLessThanOrEqual(1645);
	}
});

test('nothing of the schematic reaches the title block', async () => {
	const spy = vi.spyOn(layout, 'layoutPage');
	await buildProject(folder(ldoProject()), { write: false });
	const drawing = spy.mock.results[0].value;
	expect(LAYOUT_AREA).toEqual({ left: 10, bottom: 120, width: 1635, height: 1040 });
	expect(Math.min(...drawing.parts.flatMap((p: { pins: { y: number }[] }) => p.pins.map(q => q.y)), ...drawing.boxes.map((b: { y: number; h: number }) => b.y - b.h))).toBeGreaterThan(120);
});

test('notes that do not fit move on, and no word is lost', () => {
	const notes: Note[] = Array.from({ length: 60 }, (_, i) => ({ group: 'LDO', text: `note${i} explains the choice of this value at some length`, source: `DS p.${i}` }));
	const { items, overflow } = placeNotes(notes);
	expect(overflow.length).toBeGreaterThan(0);
	expect(overflow.length).toBeLessThan(60);
	const pages = notesPages(overflow.map(note => ({ page: 'a.json', note })), []);
	const all = [...words(items), ...pages.flatMap(words)].join(' ');
	for (let i = 0; i < 60; i += 1)
		expect(all).toMatch(new RegExp(`note${i}\\b`));
	for (const i of items) {
		if (i.t === 'text')
			expect(i.y).toBeGreaterThan(10);
	}
});

test('a single word wider than the column is still broken, not run over the edge', () => {
	const { items } = placeNotes([{ text: 'x'.repeat(400) }]);
	for (const i of items) {
		if (i.t === 'text')
			expect(textWidth(i.text, i.size, i.bold)).toBeLessThanOrEqual(560);
	}
});

test('warnings and unverified parts are spelled out on a notes page; a clean design has none', () => {
	expect(notesPages([], [])).toEqual([]);
	const text = notesPages([], [{ level: 'warning', code: 'UNVERIFIED', message: 'C6186: pinout not checked' }]).flatMap(words).join(' ');
	expect(text).toContain('C6186: pinout not checked');
});

const entry = (ref: string, extra = {}) => ({ ref, lcsc: 'C1', pins: {}, ...extra });
const parts = new Map([['C1', { ...LDO, mpn: 'CAP', value: '10uF', source: 'easyeda' as const, pins: [] }]]);
const withParts = (...entries: ReturnType<typeof entry>[]): Project => ({ ...project, pages: [{ file: 'a', title: 'a', entries, notes: [] }] });

test('BOM: equal parts share a row in natural order, DNP stands apart', () => {
	const rows = bomRows(withParts(entry('C10'), entry('C1'), entry('C2', { dnp: true }), entry('C3', { value: '22uF' })), parts);
	expect(rows.map(r => [r.refs.join(', '), r.qty, r.value, r.dnp])).toEqual([['C1, C10', 2, '10uF', false], ['C2', 1, '10uF', true], ['C3', 1, '22uF', false]]);
	expect(rows[0]).toMatchObject({ mpn: 'CAP', manufacturer: 'AMS', lcsc: 'C1' });
});

test('BOM: 80 rows take several pages, each with its headings', () => {
	const pages = bomPages(bomRows(withParts(...Array.from({ length: 80 }, (_, i) => entry(`R${i + 1}`, { value: `${i}k` }))), parts));
	expect(pages.length).toBeGreaterThan(1);
	for (const page of pages)
		expect(words(page)).toContain('References');
	expect(pages.flatMap(words).filter(w => /^R\d+$/.test(w))).toHaveLength(80);
});

const r = (ref: string, a: string, b: string) => ({ ref, value: '1k', pins: { 1: a, 2: b } });
test('a signal names the other sheets it goes to; rails do not', async () => {
	const dir = folder({
		'project.json': { title: 'T', pages: ['a.json', 'b.json', 'c.json'] },
		'a.json': { components: [r('R1', '+3V3', 'SDA')] },
		'b.json': { components: [r('R2', '+3V3', 'GND')] },
		'c.json': { components: [r('R3', 'SDA', 'GND')] },
	});
	const { pdf, findings } = await buildProject(dir, { write: true });
	expect(findings.filter(f => f.level === 'error')).toEqual([]);
	const pages = await pdfText(pdf!);
	expect(pages[0]).toContain('SDA [3]');
	expect(pages[2]).toContain('SDA [1]');
	expect(pages.flat()).toContain('+3V3');
	expect(pages.flat().join()).not.toContain('+3V3 [');
	expect(pages.at(-1)!.join(' ')).toContain('Bill of materials');
	expect(pages[0]).toContain(`Sheet 1 of ${pages.length}`);
});

test('a page with 200 parts says which ones fell off and what to do', async () => {
	const { findings } = await buildProject(folder({ 'project.json': { title: 'T', pages: ['a.json'] },
		'a.json': { components: Array.from({ length: 200 }, (_, i) => ({ ...r(`R${i + 1}`, `N${i}`, `M${i}`), group: `BLOCK ${i}` })) } }), { write: false });
	const [outside] = findings.filter(f => f.code === 'OUTSIDE');
	expect(outside.message).toMatch(/R\d+.*split this page/);
});

test('a review counts only for the design that was reviewed', async () => {
	const dir = folder(ldoProject());
	const text = async () => (await pdfText((await buildProject(dir, { write: true })).pdf!))[0];
	expect(await text()).toContain('Not reviewed');
	await markReviewed(dir);
	expect(await text()).toContain('Reviewed by AI');

	const page = ldoPage();
	page.components.push(cap('C9', '+3V3', 'GND', '1uF'));
	fs.writeFileSync(path.join(dir, '01-reg.json'), JSON.stringify(page));
	expect(await text()).toContain('Not reviewed');
	expect((await buildProject(dir, { write: false })).findings.map(f => f.message).join()).toContain('review is outdated');
});

test('changing pin data also ends a review, and a broken design cannot be marked', async () => {
	const dir = folder(ldoProject());
	await markReviewed(dir);
	fs.writeFileSync(path.join(dir, 'parts', 'AMS1117.json'), JSON.stringify({ ...LDO, manufacturer: 'Other' }));
	expect((await buildProject(dir, { write: false })).findings.map(f => f.message).join()).toContain('review is outdated');
	const bad = folder(ldoProject({ '01-reg.json': { components: [{ ref: 'Q1', pins: {} }] } }));
	await expect(markReviewed(bad)).rejects.toThrow(/errors/);
});
