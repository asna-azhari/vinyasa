import { toWorld } from '../layout/canvas.ts';
import { type Bounds, boundsOf } from '../scene/text.ts';
import type { Item, PartData, PlacedPart, SpecEntry, SymbolDef, SymbolKind } from '../types.ts';
import { chip, connector } from './box.ts';
import { defaultPins, isTransistor, isTwoPin, transistor, twoPin } from './passive.ts';

const KINDS: SymbolKind[] = ['R', 'C', 'CP', 'L', 'FB', 'D', 'ZENER', 'SCHOTTKY', 'TVS', 'LED', 'NPN', 'PNP', 'NMOS', 'PMOS', 'XTAL', 'FUSE', 'SW', 'CONN', 'IC'];
const BY_PREFIX: Record<string, SymbolKind> = {
	R: 'R', C: 'C', L: 'L', FB: 'FB', D: 'D', LED: 'LED', Y: 'XTAL', X: 'XTAL', F: 'FUSE', SW: 'SW', J: 'CONN', P: 'CONN', CN: 'CONN',
};

export function kindOf(entry: SpecEntry, pinCount: number | undefined): SymbolKind {
	if (entry.symbol) {
		const kind = KINDS.find(name => name === entry.symbol!.toUpperCase());
		if (!kind)
			throw new Error(`${entry.ref}: unknown symbol "${entry.symbol}". Use one of ${KINDS.join(', ')}`);
		return kind;
	}

	const prefix = /^[A-Z]+/i.exec(entry.ref)?.[0].toUpperCase() ?? '';
	if (prefix === 'Q')
		throw new Error(`${entry.ref}: a transistor needs "symbol": NPN, PNP, NMOS, PMOS or IC`);

	const kind = BY_PREFIX[prefix] ?? 'IC';
	// A resistor array or a four-pin crystal is drawn as a box.
	return isTwoPin(kind) && pinCount !== undefined && pinCount !== 2 ? 'IC' : kind;
}

/** Throws with a message for the user when the symbol cannot be drawn without guessing. */
export function makeSymbol(entry: SpecEntry, part: PartData | undefined, label = ''): SymbolDef {
	const kind = kindOf(entry, part?.pins.length);
	const pins = part?.pins ?? defaultPins(kind);
	if (!pins?.length)
		throw new Error(`${entry.ref}: no part data. Give it an "lcsc" number, or a "part" file with its pins`);

	if (isTwoPin(kind)) {
		if (pins.length !== 2)
			throw new Error(`${entry.ref}: a ${kind} symbol has two pins, the part has ${pins.length}. Use "symbol": "IC"`);
		return { kind, ...twoPin(entry.ref, kind, pins), center: { x: 0, y: 0 } };
	}
	if (isTransistor(kind))
		return { kind, ...transistor(entry.ref, kind, pins), center: { x: 0, y: 0 } };

	const labelWidth = Math.max(entry.ref.length, label.length) * 5;
	const box = kind === 'CONN' ? connector(pins, labelWidth, entry.pins) : chip(pins, labelWidth, entry.pins);
	if (box.pins.length !== pins.length)
		throw new Error(`${entry.ref}: ${pins.length} pins in the part data, ${box.pins.length} on the symbol`);
	return { kind, ...box };
}

const FLIP = { start: 'end', end: 'start', middle: 'middle' } as const;

/** Move a symbol's artwork to where the part was placed. Text stays readable from below or the right. */
export function transformArt(art: Item[], placed: PlacedPart, center: { x: number; y: number }): Item[] {
	const move = (x: number, y: number): [number, number] => {
		const p = toWorld({ x, y }, center, placed);
		return [p.x, p.y];
	};
	const turn = ((placed.rotation % 360) + 360) % 360;

	return art.map((item): Item => {
		if (item.t === 'line' || item.t === 'poly') {
			const points: number[] = [];
			for (let i = 0; i < item.points.length; i += 2)
				points.push(...move(item.points[i], item.points[i + 1]));
			return { ...item, points };
		}
		if (item.t === 'circle') {
			const [cx, cy] = move(item.cx, item.cy);
			return { ...item, cx, cy };
		}
		if (item.t === 'arc') {
			const [cx, cy] = move(item.cx, item.cy);
			const [from, to] = placed.mirror ? [180 - item.to, 180 - item.from] : [item.from, item.to];
			return { ...item, cx, cy, from: from + turn, to: to + turn };
		}

		// Text is moved by its optical middle: turned by 180° it must not jump a line.
		const half = item.size * 0.35;
		const [x, y] = move(item.x, item.y + half);
		const upright = turn === 90 || turn === 270;
		const backwards = (turn === 180 || turn === 270) !== placed.mirror;
		const anchor = backwards ? FLIP[item.anchor] : item.anchor;
		return upright ? { ...item, x: x + half, y, anchor, rotate: 90 } : { ...item, x, y: y - half, anchor };
	});
}

/** The leads of a placed symbol, each from its pin's tip to the body. */
export function leadsOf(placed: PlacedPart, symbol: SymbolDef): { tip: { x: number; y: number }; end: { x: number; y: number } }[] {
	const near = (x: number, y: number, p: { x: number; y: number }): boolean => Math.abs(x - p.x) < 0.01 && Math.abs(y - p.y) < 0.01;
	return transformArt(symbol.art, placed, symbol.center).flatMap((item) => {
		if (item.t !== 'line')
			return [];
		const [x1, y1, x2, y2] = item.points;
		return placed.pins.flatMap(({ x, y }) => (near(x1, y1, { x, y }) ? [{ tip: { x, y }, end: { x: x2, y: y2 } }]
			: item.points.length === 4 && near(x2, y2, { x, y }) ? [{ tip: { x, y }, end: { x: x1, y: y1 } }] : []));
	});
}

/** The space a symbol's body takes on the sheet, without its leads and lettering. */
export function bodyOf(placed: PlacedPart, symbol: SymbolDef): Bounds {
	const tips = placed.pins;
	const isLead = (item: Item): boolean => item.t === 'line' && tips.some(({ x, y }) =>
		item.points.some((value, i) => i % 2 === 0 && Math.abs(value - x) < 0.01 && Math.abs(item.points[i + 1] - y) < 0.01));
	return boundsOf(transformArt(symbol.art, placed, symbol.center).filter(item => item.t !== 'text' && !isLead(item)));
}
