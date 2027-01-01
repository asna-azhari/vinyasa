import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const made: string[] = [];

/** A throwaway design folder. Its name has a space on purpose. */
export function folder(files: Record<string, unknown>): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vinyasa '));
	made.push(dir);
	for (const [name, body] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
		fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
	}
	return dir;
}
export const cleanUp = (): void => made.splice(0).forEach(dir => fs.rmSync(dir, { recursive: true, force: true }));

/** The text runs of every page. */
export async function pdfText(file: string | Uint8Array): Promise<string[][]> {
	const data = typeof file === 'string' ? new Uint8Array(fs.readFileSync(file)) : new Uint8Array(file);
	const task = getDocument({ data, verbosity: 0 });
	const doc = await task.promise;
	const pages: string[][] = [];
	for (let n = 1; n <= doc.numPages; n += 1) {
		const { items } = await (await doc.getPage(n)).getTextContent();
		pages.push(items.flatMap(item => ('str' in item && item.str.trim() ? [item.str] : [])));
	}
	await task.destroy();
	return pages;
}

const pin = (number: string, name: string, type: string) => ({ number, name, type });
export const LDO = {
	mpn: 'AMS1117-3.3', manufacturer: 'AMS', package: 'SOT-223-3', source: 'datasheet', verified: true, datasheet: { title: 'DS', page: '1' },
	pins: [pin('1', 'GND', 'ground'), pin('2', 'VOUT', 'output'), pin('3', 'VIN', 'input'), pin('4', 'VOUT', 'output')],
};
export const cap = (ref: string, a: string, b: string, value = '10uF') => ({ ref, value, group: 'REGULATOR', pins: { 1: a, 2: b } });
export const ldoPage = () => ({ title: 'Regulator', components: [
	cap('C1', '+5V', 'GND'),
	{ ref: 'U1', part: 'AMS1117', group: 'REGULATOR', pins: { VIN: '+5V', VOUT: '+3V3', GND: 'GND' } },
	cap('C2', '+3V3', 'GND'),
] as Record<string, unknown>[] });
export const ldoProject = (extra: Record<string, unknown> = {}) => ({
	'project.json': { title: 'LDO test', author: 'Tester', date: '2026-12-27', pages: ['01-reg.json'] },
	'01-reg.json': ldoPage(), 'parts/AMS1117.json': LDO, ...extra,
});
