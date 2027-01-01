import { ALERT, FRAME, MUTED, TEXT } from '../colors.ts';
import type { Item, PartData, Project, SpecEntry } from '../types.ts';
import { clip, wrap } from './text.ts';

export interface BomRow { refs: string[]; qty: number; value: string; package: string; mpn: string; manufacturer: string; lcsc: string; dnp: boolean }

export const partKey = (entry: SpecEntry): string | undefined => entry.part ?? entry.lcsc;
/** For a chip the library's "value" is some property such as 2.4GHz; its name is the part number. */
export const valueOf = (entry: SpecEntry, part: PartData | undefined): string =>
	entry.value ?? (/^(?:R|C|L|FB|F|Y|X)\d/i.test(entry.ref) ? part?.value : undefined) ?? part?.mpn ?? part?.value ?? '';

const natural = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

export function bomRows(project: Project, parts: Map<string, PartData>): BomRow[] {
	const rows = new Map<string, BomRow>();

	for (const entry of project.pages.flatMap(page => page.entries)) {
		const key = partKey(entry);
		const part = key ? parts.get(key) : undefined;
		const value = valueOf(entry, part);
		const dnp = entry.dnp === true;
		// Without part data two parts are only alike if they are the same kind of thing.
		const kind = key ?? /^[A-Z]+/i.exec(entry.ref)?.[0] ?? '';
		const id = JSON.stringify([kind, value, dnp]);
		const row = rows.get(id) ?? { refs: [], qty: 0, value, package: (part?.package ?? '').split('_')[0], mpn: part?.mpn ?? '',
			manufacturer: part?.manufacturer ?? '', lcsc: entry.lcsc ?? part?.lcsc ?? '', dnp };
		row.refs.push(entry.ref);
		row.qty += 1;
		rows.set(id, row);
	}

	return [...rows.values()]
		.map(row => ({ ...row, refs: row.refs.sort(natural) }))
		.sort((a, b) => natural(a.refs[0], b.refs[0]));
}

const COLUMNS: { title: string; width: number; of: (row: BomRow) => string }[] = [
	{ title: 'Qty', width: 50, of: row => String(row.qty) },
	{ title: 'References', width: 400, of: row => row.refs.join(', ') },
	{ title: 'Value', width: 210, of: row => row.value },
	{ title: 'Package', width: 220, of: row => row.package },
	{ title: 'MPN', width: 250, of: row => row.mpn },
	{ title: 'Manufacturer', width: 230, of: row => row.manufacturer },
	{ title: 'LCSC', width: 110, of: row => row.lcsc },
	{ title: 'Fit', width: 90, of: row => (row.dnp ? 'DNP' : 'Yes') },
];
const LEFT = 40;
const SIZE = 10.5;
const LINE = 13;
const TOP = 1085;
const FLOOR = 140;

export function bomPages(rows: BomRow[]): Item[][] {
	const pages: Item[][] = [];
	const right = LEFT + COLUMNS.reduce((sum, column) => sum + column.width, 0);
	let items: Item[] = [];
	let y = 0;

	const say = (x: number, at: number, text: string, color: string, bold = false, size = SIZE): void => {
		if (text)
			items.push({ t: 'text', x, y: at, text, size, anchor: 'start', color, ...(bold ? { bold } : {}) });
	};
	const open = (): void => {
		items = [];
		pages.push(items);
		say(LEFT, 1120, 'Bill of materials', TEXT, true, 20);
		let x = LEFT;
		for (const column of COLUMNS) {
			say(x + 5, TOP, column.title, MUTED, true);
			x += column.width;
		}
		items.push({ t: 'line', points: [LEFT, TOP - 6, right, TOP - 6], width: 1.2, color: FRAME });
		y = TOP - 6;
	};

	for (const row of rows) {
		const refs = wrap(row.refs.join(', '), SIZE, COLUMNS[1].width - 12);
		const height = (Math.max(1, refs.length) * LINE) + 6;
		if (!pages.length || y - height < FLOOR)
			open();

		let x = LEFT;
		for (const column of COLUMNS) {
			const lines = column.title === 'References' ? refs : [clip(column.of(row), SIZE, column.width - 10)];
			lines.forEach((text, i) => say(x + 5, y - LINE - (i * LINE), text, row.dnp ? ALERT : TEXT));
			x += column.width;
		}
		y -= height;
		items.push({ t: 'line', points: [LEFT, y, right, y], width: 0.4, color: '#b5b5b5' });
	}
	return pages;
}
