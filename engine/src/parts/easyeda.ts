/**
 * The only module that touches the network. It takes pin numbers, names and metadata from the
 * EasyEDA library; the library's symbol artwork is neither kept nor drawn.
 *
 * The endpoint is unofficial and may change, which is why nothing else depends on its format.
 */
import { classifyPin } from '../layout/nets.ts';
import type { PartData, PartPin, PinType } from '../types.ts';

const API = 'https://easyeda.com/api/products';
const TIMEOUT = 30_000;

interface Shape { head?: { c_para?: Record<string, string> }; shape?: string[] }
interface Reply { success?: boolean; result?: { title?: string; dataStr?: Shape; subparts?: { dataStr?: Shape }[] | null } }

function firstType(name: string): PinType {
	if (/^N\.?C\.?\d*$/i.test(name))
		return 'nc';
	if (/^V?IN$/i.test(name))
		return 'input';
	if (/^V?OUT$/i.test(name))
		return 'output';
	const kind = classifyPin(name);
	if (kind === null)
		return 'bidir';
	return kind === 'Power' ? 'power' : 'ground';
}

/** A pin record: `^^`-separated segments, segment 3 the name and segment 4 the number. */
function readPin(record: string): PartPin {
	const segments = record.split('^^');
	const name = segments[3]?.split('~')[4]?.trim() ?? '';
	const number = segments[4]?.split('~')[4]?.trim() || (record.split('~')[3] ?? '');

	return { number, name: name || number, type: firstType(name) };
}

/** `SAMSUNG(三星)` to `SAMSUNG`. */
const latinOnly = (text: string): string => text
	.replace(/&#x[0-9a-f]+;/gi, '')
	.replace(/[^\u0020-\u024F\u0370-\u03FF]+/g, '')
	.replace(/\([\s/]*\)/g, '')
	.trim();

export function parseEasyeda(json: unknown): PartData {
	const result = (json as Reply | null)?.result;
	const units = [result?.dataStr, ...(result?.subparts ?? []).map(unit => unit.dataStr)];
	const pins = new Map<string, PartPin>();

	for (const record of units.flatMap(unit => unit?.shape ?? [])) {
		if (typeof record !== 'string' || !record.startsWith('P~'))
			continue;
		const pin = readPin(record);
		if (!pins.has(pin.number))
			pins.set(pin.number, pin);
	}

	if (pins.size === 0)
		throw new Error('the library has no symbol for this part');

	const meta = result?.dataStr?.head?.c_para ?? {};
	const value = latinOnly(meta.Value ?? '');

	return {
		mpn: latinOnly(meta['Manufacturer Part'] || meta.name || result?.title || ''),
		manufacturer: latinOnly(meta.Manufacturer ?? ''),
		package: latinOnly(meta.package ?? ''),
		...(value ? { value } : {}),
		source: 'easyeda',
		verified: false,
		pins: [...pins.values()].sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true })),
	};
}

export async function fetchPart(lcsc: string): Promise<PartData> {
	try {
		const response = await fetch(`${API}/${encodeURIComponent(lcsc)}/components`, { signal: AbortSignal.timeout(TIMEOUT) });
		if (!response.ok)
			throw new Error(`HTTP ${response.status}`);
		return { ...parseEasyeda(await response.json()), lcsc };
	}
	catch (error) {
		throw new Error(`${lcsc}: could not get part data (${(error as Error).message}). `
			+ `Try again, or write parts/${lcsc}.json from the datasheet.`);
	}
}
