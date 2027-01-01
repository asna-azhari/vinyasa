import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { loadProject, resolvePins } from '../src/spec.ts';

const made: string[] = [];
function folder(files: Record<string, unknown>): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vinyasa '));
	made.push(dir);
	for (const [name, body] of Object.entries(files))
		fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
	return dir;
}
afterEach(() => made.splice(0).forEach(dir => fs.rmSync(dir, { recursive: true })));

const R = (ref: string, extra = {}) => ({ ref, lcsc: 'C25804', pins: { 1: 'A', 2: 'B' }, ...extra });
const project = (pages: string[]) => ({ title: 'T', pages });

test('fills in the defaults', () => {
	const { project: p, findings } = loadProject(folder({ 'project.json': project(['01-power.json']), '01-power.json': { components: [R('R1')] } }));
	expect(findings).toEqual([]);
	expect(p.status).toBe('DRAFT');
	expect(p.pages[0].title).toBe('01-power');
	expect(p.pages[0].entries[0].ref).toBe('R1');
});

test('a component without ref is INVALID', () => {
	const { findings } = loadProject(folder({ 'project.json': project(['a.json']), 'a.json': { components: [{ lcsc: 'C1', pins: {} }] } }));
	expect(findings[0]).toMatchObject({ level: 'error', code: 'INVALID', page: 'a.json' });
	expect(findings[0].message).toContain('components[0]');
});

test('a ref used on two pages is a DUPLICATE naming both files', () => {
	const { findings } = loadProject(folder({ 'project.json': project(['a.json', 'b.json']), 'a.json': { components: [R('R1')] }, 'b.json': { components: [R('R1')] } }));
	expect(findings.map(f => f.code)).toEqual(['DUPLICATE']);
	expect(findings[0].message).toMatch(/R1.*a\.json.*b\.json/);
});

test('an unknown port direction is INVALID', () => {
	const { findings } = loadProject(folder({ 'project.json': project(['a.json']), 'a.json': { components: [R('R1', { ports: { 1: 'INPUT' } })] } }));
	expect(findings[0]).toMatchObject({ level: 'error', code: 'INVALID' });
	expect(findings[0].message).toMatch(/R1.*IN, OUT or BI/);
});

test('"sheet" is ignored with a warning, underscore fields silently', () => {
	const { findings } = loadProject(folder({ 'project.json': project(['a.json']), 'a.json': { _comment: 'x', sheet: { left: 1 }, components: [R('R1', { _part: 'x' })] } }));
	expect(findings).toEqual([{ level: 'warning', code: 'INVALID', page: 'a.json', message: '"sheet" is ignored' }]);
});

test('an unknown field is a warning, so a typo does not pass unseen', () => {
	const { findings } = loadProject(folder({ 'project.json': project(['a.json']), 'a.json': { components: [R('R1', { roation: 90 })] } }));
	expect(findings[0]).toMatchObject({ level: 'warning', code: 'INVALID' });
	expect(findings[0].message).toContain('roation');
});

test('reads a file with a BOM, and names a broken or missing one', () => {
	const ok = loadProject(folder({ 'project.json': `\uFEFF${JSON.stringify(project(['a.json']))}`, 'a.json': `\uFEFF${JSON.stringify({ components: [R('R1')] })}` }));
	expect(ok.findings).toEqual([]);
	const bad = loadProject(folder({ 'project.json': project(['a.json', 'gone.json']), 'a.json': '{ oops' }));
	expect(bad.findings.map(f => [f.level, f.code, f.page])).toEqual([['error', 'INVALID', 'a.json'], ['error', 'INVALID', 'gone.json']]);
	expect(loadProject(folder({})).findings[0]).toMatchObject({ code: 'INVALID', page: 'project.json' });
});

test('two spellings that become one net name are INVALID', () => {
	const { findings } = loadProject(folder({ 'project.json': project(['a.json']), 'a.json': { components: [R('R1', { pins: { 1: 'D/P', 2: 'D_P' } })] } }));
	expect(findings[0]).toMatchObject({ level: 'error', code: 'INVALID' });
	expect(findings[0].message).toMatch(/D\/P.*D_P/);
});

const ic = [{ number: '1', name: 'GND' }, { number: '2', name: 'VIN' }, { number: '3', name: 'EN' }, { number: '4', name: 'GND' }, { number: '5', name: 'GND' }, { number: '6', name: '3' }];
const resolve = (pins: Record<string, string>) => resolvePins({ ref: 'U1', pins }, ic);

test('a key matches a pin number before a name', () => expect(resolve({ 3: 'X', 1: 'GND', 2: 'V', 4: 'GND', 5: 'GND', 6: 'NC' }).nets).toMatchObject({ 3: 'X' }));

test('a name shared by several pins connects all of them', () => {
	const { nets, findings } = resolve({ GND: 'GND', VIN: '+5V', en: 'EN', 6: 'NC' });
	expect(nets).toEqual({ 1: 'GND', 4: 'GND', 5: 'GND', 2: '+5V', 3: 'EN' });
	expect(findings).toEqual([]);
});

test('a number wins over a shared name for the same pin', () =>
	expect(resolve({ 4: 'PGND', GND: 'GND', 2: 'V', 3: 'E', 6: 'NC' }).nets).toMatchObject({ 1: 'GND', 4: 'PGND', 5: 'GND' }));

test('unknown keys are errors, unlisted pins are warnings, NC and empty count as listed', () => {
	const { nets, findings } = resolve({ GND: 'GND', FOO: 'X', 2: '', 3: 'NC' });
	expect(nets).toEqual({ 1: 'GND', 4: 'GND', 5: 'GND' });
	expect(findings.map(f => [f.level, f.code])).toEqual([['error', 'UNKNOWN_PIN'], ['warning', 'UNLISTED_PIN']]);
	expect(findings[0].message).toMatch(/U1.*FOO/);
	expect(findings[1].message).toMatch(/U1.*6/);
});
