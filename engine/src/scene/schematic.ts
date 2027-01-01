import { ALERT, BODY, FRAME, NET, TEXT, WIRE } from '../colors.ts';
import { PORT_BODY } from '../layout/constants.ts';
import { isNoConnect } from '../layout/nets.ts';
import { transformArt } from '../symbols/index.ts';
import type { Drawing, Flag, Item, Page, PlacedPart, SymbolDef } from '../types.ts';

const NET_SIZE = 9;
const LABEL_SIZE = 9;
/** From a pin or wire to its power or ground symbol. */
const STEM = 5;

const line = (points: number[], color: string, width = 1.2): Item => ({ t: 'line', points, color, width });
const text = (x: number, y: number, body: string, anchor: 'start' | 'middle' | 'end', color: string, size = NET_SIZE, bold = false): Item =>
	({ t: 'text', x, y, text: body, size, anchor, color, ...(bold ? { bold } : {}) });

function flagItems(flag: Flag): Item[] {
	const { x, net } = flag;
	let { y } = flag;

	if (flag.kind === 'Power')
		return [line([x, y, x, y + STEM], BODY), line([x - 8, y + STEM, x + 8, y + STEM], BODY, 1.6), text(x, y + STEM + 4, net, 'middle', NET)];

	if (!flag.kind.startsWith('Port-')) {
		const stem = line([x, y, x, y - STEM], BODY);
		y -= STEM;
		const art = flag.kind === 'AnalogGround'
			? [{ t: 'poly', points: [x - 8, y, x + 8, y, x, y - 9], color: BODY, width: 1.2 } as Item]
			: [line([x - 9, y, x + 9, y], BODY, 1.4), line([x - 6, y - 3.5, x + 6, y - 3.5], BODY, 1.4), line([x - 3, y - 7, x + 3, y - 7], BODY, 1.4)];
		if (flag.kind === 'ProtectGround')
			art.push({ t: 'circle', cx: x, cy: y - 3.5, r: 11.5, color: BODY, width: 1 });
		return [stem, ...art, text(x, y - (flag.kind === 'ProtectGround' ? 23 : 17), net, 'middle', NET)];
	}

	// The body of an IN port runs left of its anchor at rotation 0, the others right.
	const away = (flag.rotation === 180 ? -1 : 1) * (flag.kind === 'Port-IN' ? -1 : 1);
	const near = x + (away * 10);
	const far = x + (away * (PORT_BODY - 5));
	const nib = away * 6;
	// An input points into the circuit, an output away from it, a two-way port both ways.
	const body = flag.kind === 'Port-IN'
		? [near, y, near + nib, y + 5, far, y + 5, far, y - 5, near + nib, y - 5]
		: flag.kind === 'Port-OUT'
			? [near, y + 5, far - nib, y + 5, far, y, far - nib, y - 5, near, y - 5]
			: [near, y, near + nib, y + 5, far - nib, y + 5, far, y, far - nib, y - 5, near + nib, y - 5];

	return [line([x, y, near, y], BODY), { t: 'poly', points: body, color: BODY, width: 1.2 },
		text(x + (away * PORT_BODY), y - 3, net, away > 0 ? 'start' : 'end', NET)];
}

/** Ref and value beside a small part, above the top left corner of a box. */
function labelItems(part: PlacedPart, symbol: SymbolDef, art: Item[], value: string, dnp: boolean): Item[] {
	const second = [value, dnp ? 'DNP' : ''].filter(Boolean).join(' ');
	const color = dnp ? ALERT : TEXT;
	const pair = (x: number, high: number, low: number, anchor: 'start' | 'middle'): Item[] => [
		text(x, high, part.ref, anchor, TEXT, LABEL_SIZE, true),
		...(second ? [text(x, low, second, anchor, color, LABEL_SIZE)] : []),
	];

	if (symbol.kind === 'IC' || symbol.kind === 'CONN') {
		const outline = art.find(item => item.t === 'poly') as Extract<Item, { t: 'poly' }>;
		const left = Math.min(...outline.points.filter((_, i) => i % 2 === 0));
		const top = Math.max(...outline.points.filter((_, i) => i % 2 === 1));
		return second ? pair(left, top + 13, top + 3.5, 'start') : [text(left, top + 3.5, part.ref, 'start', TEXT, LABEL_SIZE, true)];
	}
	if (part.pins.length === 2 && part.pins[0].y === part.pins[1].y)
		return pair(part.x, part.y + (symbol.kind === 'LED' ? 19 : 11), part.y - 18, 'middle');

	return pair(part.x + (part.pins.length === 2 && symbol.kind !== 'LED' ? 13 : 20), part.y + 2, part.y - 8.5, 'start');
}

/** Points where three or more wire ends and pins meet get a dot. */
function junctions(drawing: Drawing): Item[] {
	const meet = new Map<string, number>();
	const count = (x: number, y: number): void => {
		const key = `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`;
		meet.set(key, (meet.get(key) ?? 0) + 1);
	};
	for (const { line: p } of drawing.wires) {
		if (p[0] === p[p.length - 2] && p[1] === p[p.length - 1])
			continue;
		count(p[0], p[1]);
		count(p[p.length - 2], p[p.length - 1]);
	}
	for (const { x, y } of [...drawing.parts.flatMap(part => part.pins), ...drawing.flags])
		count(x, y);

	// An end that lands on the middle of another wire meets it from both sides.
	for (const key of meet.keys()) {
		const [x, y] = key.split(',').map(Number);
		for (const { line: p } of drawing.wires) {
			for (let i = 0; i + 3 < p.length; i += 2) {
				const [x1, y1, x2, y2] = p.slice(i, i + 4);
				if ((x1 === x2 && x === x1 && (y - y1) * (y - y2) < 0) || (y1 === y2 && y === y1 && (x - x1) * (x - x2) < 0))
					meet.set(key, meet.get(key)! + 2);
			}
		}
	}

	return [...meet].filter(([, n]) => n >= 3).map(([key]) => {
		const [cx, cy] = key.split(',').map(Number);
		return { t: 'circle', cx, cy, r: 2.4, color: WIRE, width: 0.5, fill: WIRE };
	});
}

export function schematicItems(page: Page, drawing: Drawing, symbols: Map<string, SymbolDef>, values: Map<string, string>): Item[] {
	const items: Item[] = [];
	const entries = new Map(page.entries.map(entry => [entry.ref, entry]));

	for (const box of drawing.boxes) {
		items.push({ t: 'poly', points: [box.x, box.y, box.x + box.w, box.y, box.x + box.w, box.y - box.h, box.x, box.y - box.h], color: '#9aa3ad', width: 1 });
		items.push(text(box.x + 12, box.y - 20, box.title, 'start', FRAME, 12, true));
	}

	for (const wire of drawing.wires) {
		items.push(line(wire.line, WIRE));
		if (wire.net && wire.labelAt) {
			const upright = wire.line[0] === wire.line[wire.line.length - 2];
			const { x, y } = wire.labelAt;
			items.push(upright ? { ...text(x - 3.5, y, wire.net, 'start', NET), rotate: 90 } as Item : text(x, y + 2.5, wire.net, 'start', NET));
		}
	}

	for (const part of drawing.parts) {
		const symbol = symbols.get(part.ref)!;
		const entry = entries.get(part.ref)!;
		const art = transformArt(symbol.art, part, symbol.center);
		items.push(...art, ...labelItems(part, symbol, art, values.get(part.ref) ?? '', entry.dnp === true));

		for (const { number, x, y } of part.pins) {
			if (isNoConnect(entry.pins[number] ?? ''))
				items.push(line([x - 3, y - 3, x + 3, y + 3], ALERT), line([x - 3, y + 3, x + 3, y - 3], ALERT));
		}
	}

	items.push(...junctions(drawing), ...drawing.flags.flatMap(flagItems));
	return items;
}
