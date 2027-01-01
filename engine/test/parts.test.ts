import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { fetchPart, parseEasyeda } from '../src/parts/easyeda.ts';
import { checkPart, loadPart, savePart } from '../src/parts/store.ts';
import type { PartData } from '../src/types.ts';
import synthetic from './fixtures/easyeda-synthetic.json' with { type: 'json' };

afterEach(() => vi.unstubAllGlobals());

test('reads pins and metadata, merging units without repeating a shared pin', () => {
	const part = parseEasyeda(synthetic);
	expect(part.pins).toEqual([
		{ number: '1', name: 'OUT1', type: 'bidir' },
		{ number: '4', name: 'GND', type: 'ground' },
		{ number: '5', name: 'NC', type: 'nc' },
		{ number: '8', name: 'VCC', type: 'power' }]);
	expect(part).toMatchObject({ mpn: 'TESTAMP2DR', manufacturer: 'ACME', package: 'SOIC-8_L4.9-W3.9-P1.27', source: 'easyeda', verified: false });
	expect(part.value).toBeUndefined();
});

test('a reply without a symbol says so', () => expect(() => parseEasyeda({ success: false, code: 404 })).toThrow(/no symbol/i));

const part = (extra: Partial<PartData>): PartData => ({ mpn: 'X', manufacturer: 'Y', package: '', source: 'datasheet', verified: false, pins: [], ...extra });
const pins = (n: number) => Array.from({ length: n }, (_, i) => ({ number: String(i + 1), name: `P${i + 1}`, type: 'bidir' as const }));
const codes = (p: PartData, key = 'U') => checkPart(key, p).map(f => f.code);
const sheet = { title: 'DS', page: '3' };

test('verified needs a datasheet page', () => {
	expect(checkPart('X', part({ verified: true, pins: pins(3) }))[0]).toMatchObject({ level: 'error', code: 'INVALID' });
	expect(codes(part({ verified: true, datasheet: sheet, pins: pins(3) }))).toEqual([]);
});
test('a repeated pin number is an error', () =>
	expect(checkPart('X', part({ verified: true, datasheet: sheet, pins: [...pins(3), pins(1)[0]] }))[0]).toMatchObject({ level: 'error', code: 'DUPLICATE' }));
test('unverified is a warning, except for plain two-pin parts', () => {
	expect(checkPart('X', part({ pins: pins(3) }))[0]).toMatchObject({ level: 'warning', code: 'UNVERIFIED' });
	expect(checkPart('X', part({ pins: pins(2) }), ['R1', 'C2', 'L3', 'FB1'])).toEqual([]);
	expect(checkPart('X', part({ pins: pins(2) }), ['D1']).map(f => f.code)).toEqual(['UNVERIFIED']);
});
test.each([
	['SOT-23-6_L2.9-W1.6', 5, true], ['SOT-23-6_L2.9-W1.6', 6, false], ['LQFP-48_L7.0-W7.0', 49, false], ['LQFP-48_L7.0-W7.0', 47, true],
	['QFN-32-EP(5x5)', 33, false], ['SOT-223-3_L6.5-W3.4', 4, false], ['SOT-23-3', 3, false], ['WIFI-SMD_ESP32-C3-MINI-1', 53, false], ['C0603', 2, false], ['', 7, false],
])('package %s with %i pins mismatches: %s', (name, n, wrong) =>
	expect(codes(part({ verified: true, datasheet: sheet, package: name, pins: pins(n) })).includes('PIN_COUNT')).toBe(wrong));

test('a failed download names the part and the file that would replace it', async () => {
	vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
	await expect(fetchPart('C6186')).rejects.toThrow(/C6186.*parts\/C6186\.json/s);
	vi.stubGlobal('fetch', async () => new Response('no', { status: 503 }));
	await expect(fetchPart('C6186')).rejects.toThrow(/503/);
});

test('saves and loads by key, and refuses a key that leaves the folder', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vinyasa '));
	const data = part({ pins: pins(2) });
	savePart(dir, 'C1', data);
	expect(loadPart(dir, 'C1')).toEqual(data);
	expect(loadPart(dir, 'C2')).toBeUndefined();
	expect(() => loadPart(dir, '../x')).toThrow(/name/);
	fs.rmSync(dir, { recursive: true });
});
