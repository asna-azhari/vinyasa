import fs from 'node:fs';
import path from 'node:path';
import type { Finding, PartData, PartPin, PinType } from '../types.ts';

/** Leaded and leadless packages whose name states the pin count: SOT-23-6, LQFP-48, QFN-32-EP. */
const COUNTED = /^(?:SOT-?\d{2,3}|SC-?70|TSOT-?23|H?T?S?SOP|SOIC|SOP|V?SSOP|MSOP|[UVWX]*[DQ]FN|WSON|VSON|[LTH]*QFP|DIP|PDIP)-(\d{1,3})(?=$|[-_( ])/i;

export const isPartKey = (key: string): boolean => /^[\w.+-]+$/.test(key) && !key.startsWith('.');

function fileOf(folder: string, key: string): string {
	if (!isPartKey(key))
		throw new Error(`"${key}" is not a valid part file name`);
	return path.join(folder, 'parts', `${key}.json`);
}

export const hasPart = (folder: string, key: string): boolean => fs.existsSync(fileOf(folder, key));

const TYPES: PinType[] = ['input', 'output', 'power', 'ground', 'bidir', 'passive', 'nc'];
const asText = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');

/** A pin the symbol cannot place would vanish from the drawing, so anything unclear stops here. */
function readPart(key: string, raw: unknown): PartData {
	const data = (raw ?? {}) as Record<string, unknown>;
	if (!Array.isArray(data.pins) || !data.pins.length)
		throw new Error(`parts/${key}.json has no "pins" list`);
	const pins = data.pins.map((item: unknown, i): PartPin => {
		const pin = (item ?? {}) as Record<string, unknown>;
		const number = asText(pin.number);
		if (!number)
			throw new Error(`parts/${key}.json: pins[${i}] has no "number"`);
		if (!TYPES.includes(pin.type as PinType))
			throw new Error(`parts/${key}.json: pin ${number} has type ${JSON.stringify(pin.type) ?? 'missing'}, "type" must be one of ${TYPES.join(', ')}`);
		const group = asText(pin.group);
		return { number, name: asText(pin.name) || number, type: pin.type as PinType, ...(group ? { group } : {}) };
	});
	const sheet = data.datasheet as Record<string, unknown> | undefined;
	return {
		mpn: asText(data.mpn), manufacturer: asText(data.manufacturer), package: asText(data.package),
		...(asText(data.value) ? { value: asText(data.value) } : {}), ...(asText(data.lcsc) ? { lcsc: asText(data.lcsc) } : {}),
		source: data.source === 'easyeda' ? 'easyeda' : 'datasheet',
		...(sheet ? { datasheet: { title: asText(sheet.title), page: asText(sheet.page) } } : {}),
		verified: data.verified === true, pins,
	};
}

export function loadPart(folder: string, key: string): PartData | undefined {
	const file = fileOf(folder, key);
	if (!fs.existsSync(file))
		return undefined;
	let raw: unknown;
	try {
		raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
	}
	catch (error) {
		throw new Error(`parts/${key}.json cannot be read: ${(error as Error).message}`);
	}
	return readPart(key, raw);
}

export function savePart(folder: string, key: string, part: PartData): void {
	const file = fileOf(folder, key);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `${JSON.stringify(part, null, 2)}\n`);
}

/** Two-pin parts without polarity: swapping their pins changes nothing. */
const isPlain = (part: PartData, refs: string[]): boolean =>
	part.pins.length === 2 && refs.length > 0 && refs.every(ref => /^(?:R|C|L|FB|F)\d/i.test(ref));

export function checkPart(key: string, part: PartData, refs: string[] = []): Finding[] {
	const findings: Finding[] = [];
	const add = (level: Finding['level'], code: Finding['code'], message: string): void => {
		findings.push({ level, code, message: `${key}: ${message}` });
	};
	const numbers = part.pins.map(pin => pin.number);
	const repeated = [...new Set(numbers.filter((n, i) => numbers.indexOf(n) !== i))];

	if (repeated.length)
		add('error', 'DUPLICATE', `pin number ${repeated.join(', ')} is listed twice`);
	if (part.verified && !part.datasheet?.page)
		add('error', 'INVALID', '"verified" needs the datasheet title and page it was checked against');
	if (!part.verified && !isPlain(part, refs))
		add('warning', 'UNVERIFIED', `pinout of ${part.mpn || key} not checked against its datasheet`);

	// One more than the name says is an exposed pad or a tab.
	const stated = Number(COUNTED.exec(part.package)?.[1]);
	if (stated > 1 && part.pins.length !== stated && part.pins.length !== stated + 1)
		add('warning', 'PIN_COUNT', `${part.package} should have ${stated} pins, the part data has ${part.pins.length}`);

	return findings;
}
