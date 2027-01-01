import fs from 'node:fs';
import path from 'node:path';
import { hasSheetRefs, sanitiseNetName, isNoConnect } from './layout/nets.ts';
import { isPartKey } from './parts/store.ts';
import type { Finding, Note, Page, Project, Review, SpecEntry } from './types.ts';

const PAGE_FIELDS = new Set(['title', 'notes', 'components', 'sheet']);
const PART_FIELDS = new Set(['ref', 'lcsc', 'part', 'symbol', 'value', 'dnp', 'group', 'rotation', 'mirror', 'newRow', 'pins', 'ports']);

const WORDS = { value: 1, group: 1, symbol: 1, lcsc: 1, part: 1 };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, fallback = ''): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : fallback);

/** JSON.parse keeps the last of two equal keys and says nothing, so a net could vanish. Expects valid JSON. */
function repeatedKey(source: string): { key: string; line: number } | undefined {
	const open: Set<string>[] = [];
	for (const match of source.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}]/g)) {
		if (match[0] === '{') {
			open.push(new Set());
		}
		else if (match[0] === '}') {
			open.pop();
		}
		else if (match[1]) {
			const key = JSON.parse(match[0].slice(0, -match[1].length)) as string;
			const keys = open[open.length - 1];
			if (keys.has(key))
				return { key, line: source.slice(0, match.index).split('\n').length };
			keys.add(key);
		}
	}
	return undefined;
}

function readJson(file: string): Record<string, unknown> {
	const source = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
	const data: unknown = JSON.parse(source);
	if (!isObject(data))
		throw new Error('expected a JSON object');
	const twice = repeatedKey(source);
	if (twice)
		throw new Error(`"${twice.key}" is written twice in the same object, line ${twice.line}`);
	return data;
}

/** Read a design folder. Bad content comes back as findings, so one run reports every problem. */
export function loadProject(folder: string): { project: Project; findings: Finding[] } {
	const findings: Finding[] = [];
	const add = (level: Finding['level'], code: Finding['code'], page: string, message: string): void => {
		findings.push({ level, code, page, message });
	};
	const read = (name: string): Record<string, unknown> | undefined => {
		try {
			return readJson(path.join(folder, name));
		}
		catch (error) {
			const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
			add('error', 'INVALID', name, missing ? 'file not found' : `cannot be read: ${(error as Error).message}`);
			return undefined;
		}
	};

	const head = read('project.json') ?? {};
	const names = Array.isArray(head.pages) ? head.pages.map(String) : [];
	if (Object.keys(head).length && !names.length)
		add('error', 'INVALID', 'project.json', '"pages" must list at least one page file');

	const seen = new Map<string, string>();
	const spelling = new Map<string, string>();
	const pages: Page[] = [];

	for (const file of names) {
		if (path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) {
			add('error', 'INVALID', 'project.json', `page "${file}" is outside the design folder`);
			continue;
		}
		const data = read(file);
		if (!data)
			continue;
		if (!Array.isArray(data.components)) {
			add('error', 'INVALID', file, '"components" list is missing');
			continue;
		}
		if ('sheet' in data)
			add('warning', 'INVALID', file, '"sheet" is ignored');
		for (const key of Object.keys(data)) {
			if (!key.startsWith('_') && !PAGE_FIELDS.has(key))
				add('warning', 'INVALID', file, `unknown field "${key}"`);
		}

		const entries: SpecEntry[] = [];
		for (const [index, raw] of data.components.entries()) {
			const ref = isObject(raw) ? text(raw.ref).trim() : '';
			if (!isObject(raw) || !ref) {
				add('error', 'INVALID', file, `components[${index}] has no "ref"`);
				continue;
			}
			const before = seen.get(ref.toUpperCase());
			if (before) {
				add('error', 'DUPLICATE', file, `${ref} is used twice: in ${before} and ${file}`);
				continue;
			}
			seen.set(ref.toUpperCase(), file);

			for (const key of Object.keys(raw)) {
				if (!key.startsWith('_') && !PART_FIELDS.has(key))
					add('warning', 'INVALID', file, `${ref}: unknown field "${key}"`);
			}
			const bad = (key: string, need: string): void => add('error', 'INVALID', file, `${ref}: "${key}" must be ${need}, not ${JSON.stringify(raw[key])}`);
			const words: Record<string, string> = {};
			for (const key of ['value', 'group', 'symbol', 'lcsc', 'part']) {
				if (raw[key] === undefined || raw[key] === null)
					continue;
				if (typeof raw[key] !== 'string' && typeof raw[key] !== 'number')
					bad(key, 'text');
				else if (text(raw[key]).trim())
					words[key] = text(raw[key]).trim();
			}
			if (words.lcsc) {
				words.lcsc = words.lcsc.toUpperCase();
				if (!/^C\d+$/.test(words.lcsc)) {
					bad('lcsc', 'an LCSC number such as C6186');
					delete words.lcsc;
				}
			}
			if (words.part && !isPartKey(words.part)) {
				bad('part', 'the name of a file in parts/');
				delete words.part;
			}
			for (const key of ['dnp', 'mirror', 'newRow']) {
				if (raw[key] !== undefined && typeof raw[key] !== 'boolean')
					bad(key, 'true or false');
			}
			if (raw.pins !== undefined && !isObject(raw.pins))
				bad('pins', 'an object of pin and net');
			const pins = isObject(raw.pins) ? raw.pins : {};
			for (const [key, net] of Object.entries(pins)) {
				if (!text(net).trim())
					add('error', 'INVALID', file, `${ref}: pin "${key}" has no net name (${JSON.stringify(net)}). Write "NC" if it stays open`);
				else if (hasSheetRefs(text(net).trim()))
					add('error', 'INVALID', file, `${ref}: net "${text(net)}" ends like a sheet reference. Write it without the space or brackets`);
			}
			const ports = isObject(raw.ports) ? raw.ports : {};
			if (Object.values(ports).some(value => !['IN', 'OUT', 'BI'].includes(String(value))))
				add('error', 'INVALID', file, `${ref}: "ports" values must be IN, OUT or BI`);
			if (raw.rotation !== undefined && ![0, 90, 180, 270].includes(raw.rotation as number))
				add('error', 'INVALID', file, `${ref}: "rotation" must be 0, 90, 180 or 270`);

			const nets = Object.fromEntries(Object.entries(pins).map(([key, net]) => [key, text(net).trim()]));
			for (const net of Object.values(nets)) {
				const clean = sanitiseNetName(net);
				const other = spelling.get(clean);
				if (net && other !== undefined && other !== net)
					add('error', 'INVALID', file, `${ref}: nets "${other}" and "${net}" both become "${clean}"`);
				else if (net)
					spelling.set(clean, net);
			}

			const known = Object.fromEntries(Object.entries(raw).filter(([key]) => PART_FIELDS.has(key) && !(key in WORDS)));
			entries.push({
				...known,
				...words,
				ref,
				pins: nets,
			} as SpecEntry);
		}

		pages.push({
			file,
			title: text(data.title) || path.basename(file, path.extname(file)),
			entries,
			notes: (Array.isArray(data.notes) ? data.notes : []).map((note): Note => (isObject(note)
				? { text: text(note.text), ...(note.group ? { group: text(note.group) } : {}), ...(note.source ? { source: text(note.source) } : {}) }
				: { text: text(note) })).filter(note => note.text),
		});
	}

	return {
		project: {
			title: text(head.title) || path.basename(path.resolve(folder)),
			revision: text(head.revision, 'A'),
			date: text(head.date),
			author: text(head.author),
			company: text(head.company),
			status: text(head.status) || 'DRAFT',
			...(isObject(head.review) ? { review: head.review as unknown as Review } : {}),
			pages,
		},
		findings,
	};
}

/** Turn the spec's pin keys (number or name) into a net per pin number. */
export function resolvePins(entry: SpecEntry, pins: { number: string; name: string }[]): {
	nets: Record<string, string>; matched: string[]; unlisted: string[]; findings: Finding[];
} {
	const findings: Finding[] = [];
	const chosen = new Map<string, { net: string; byNumber: boolean; key: string }>();
	const named: { key: string; net: string; hits: string[] }[] = [];
	const same = (a: string, b: string): boolean => a.trim().toUpperCase() === b.trim().toUpperCase();

	for (const [key, net] of Object.entries(entry.pins)) {
		const numbered = pins.find(pin => same(pin.number, key));
		// A chip with three GND pins and one "GND" key means all three, not just the first.
		const hits = numbered ? [numbered] : pins.filter(pin => same(pin.name, key));

		if (!hits.length)
			findings.push({ level: 'error', code: 'UNKNOWN_PIN', message: `${entry.ref} has no pin "${key}"` });
		if (!numbered)
			named.push({ key, net, hits: hits.map(pin => pin.number) });
		for (const pin of hits) {
			const before = chosen.get(pin.number);
			if (before && before.byNumber === Boolean(numbered) && before.net !== net)
				findings.push({ level: 'error', code: 'INVALID', message: `${entry.ref}: pin ${pin.number} gets "${before.net}" from "${before.key}" and "${net}" from "${key}"` });
			if (numbered || !before?.byNumber)
				chosen.set(pin.number, { net, byNumber: Boolean(numbered), key });
		}
	}
	// A number overrides a name for one pin of several; a name left with no pin at all was a mistake.
	for (const { key, net, hits } of named) {
		if (hits.length && hits.every(number => chosen.get(number)!.byNumber && chosen.get(number)!.net !== net))
			findings.push({ level: 'error', code: 'INVALID', message: `${entry.ref}: "${key}": "${net}" is not used, every such pin is also given by number` });
	}

	const unlisted = pins.filter(pin => !chosen.has(pin.number));
	if (unlisted.length)
		findings.push({ level: 'warning', code: 'UNLISTED_PIN', message: `${entry.ref}: pin ${unlisted.map(pin => (pin.name === pin.number ? pin.number : `${pin.number} (${pin.name})`)).join(', ')} not mentioned, left open` });

	return {
		nets: Object.fromEntries([...chosen].filter(([, { net }]) => net && !isNoConnect(net)).map(([number, { net }]) => [number, net])),
		matched: [...chosen.keys()],
		unlisted: unlisted.map(pin => pin.number),
		findings,
	};
}
