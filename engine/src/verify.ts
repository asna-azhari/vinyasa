/**
 * Checks the finished drawing against the netlist.
 *
 * This reads only coordinates and names, never the layout's own bookkeeping: a check that shares
 * the layout's assumptions would agree with its mistakes.
 */
import { isNoConnect, sanitiseNetName } from './layout/nets.ts';
import { type Bounds, textBounds } from './scene/text.ts';
import { bodyOf, leadsOf } from './symbols/index.ts';
import type { Drawing, Finding, Item, SpecEntry, SymbolDef } from './types.ts';

export interface VerifyPage { file: string; entries: SpecEntry[]; drawing: Drawing }

const EPS = 0.001;

type Point = { x: number; y: number };

function onSegment(p: Point, x1: number, y1: number, x2: number, y2: number): boolean {
	const length = Math.hypot(x2 - x1, y2 - y1);
	if (length < EPS)
		return Math.hypot(p.x - x1, p.y - y1) < EPS;

	const cross = ((x2 - x1) * (p.y - y1)) - ((y2 - y1) * (p.x - x1));

	return Math.abs(cross) / length <= EPS
		&& p.x >= Math.min(x1, x2) - EPS && p.x <= Math.max(x1, x2) + EPS
		&& p.y >= Math.min(y1, y2) - EPS && p.y <= Math.max(y1, y2) + EPS;
}

function onWire(p: Point, line: number[]): boolean {
	for (let i = 0; i + 3 < line.length; i += 2) {
		if (onSegment(p, line[i], line[i + 1], line[i + 2], line[i + 3]))
			return true;
	}
	return false;
}

const endsOf = (line: number[]): Point[] => [
	{ x: line[0], y: line[1] },
	{ x: line[line.length - 2], y: line[line.length - 1] },
];

/** Everything that touches, on one page. */
interface Island { page: string; pins: { id: string; net: string }[]; names: Set<string>; size: number }

function islandsOf({ file, entries, drawing }: VerifyPage): Island[] {
	const { wires, flags } = drawing;
	const nets = new Map(entries.map(entry => [entry.ref, entry.pins]));
	const pins = drawing.parts.flatMap(part => part.pins.map((pin) => {
		const raw = nets.get(part.ref)?.[pin.number] ?? '';
		return { id: `${part.ref}.${pin.number}`, net: isNoConnect(raw) ? '' : sanitiseNetName(raw), x: pin.x, y: pin.y };
	}));

	const points = [...pins, ...flags];
	const parent = Array.from({ length: wires.length + points.length }, (_, i) => i);
	const find = (i: number): number => {
		while (parent[i] !== i) {
			parent[i] = parent[parent[i]];
			i = parent[i];
		}
		return i;
	};
	const join = (a: number, b: number): void => { parent[find(a)] = find(b); };

	for (let a = 0; a < wires.length; a += 1) {
		for (let b = a + 1; b < wires.length; b += 1) {
			if (endsOf(wires[a].line).some(p => onWire(p, wires[b].line)) || endsOf(wires[b].line).some(p => onWire(p, wires[a].line)))
				join(a, b);
		}
	}

	points.forEach((p, i) => {
		wires.forEach((wire, w) => {
			if (onWire(p, wire.line))
				join(wires.length + i, w);
		});
		for (let j = i + 1; j < points.length; j += 1) {
			if (Math.hypot(p.x - points[j].x, p.y - points[j].y) < EPS)
				join(wires.length + i, wires.length + j);
		}
	});

	const islands = new Map<number, Island>();
	const at = (i: number): Island => {
		const root = find(i);
		const island = islands.get(root) ?? { page: file, pins: [], names: new Set<string>(), size: 0 };
		islands.set(root, island);
		island.size += 1;
		return island;
	};
	wires.forEach((wire, i) => {
		const island = at(i);
		if (wire.net)
			island.names.add(wire.net);
	});
	pins.forEach((pin, i) => at(wires.length + i).pins.push(pin));
	flags.forEach((flag, i) => at(wires.length + pins.length + i).names.add(flag.net));

	return [...islands.values()];
}

export function verifyDesign(pages: VerifyPage[]): Finding[] {
	const findings: Finding[] = [];
	const report = (level: Finding['level'], code: Finding['code'], message: string, page?: string): void => {
		findings.push({ level, code, message, ...(page ? { page } : {}) });
	};
	const byNet = new Map<string, { island: Island; ids: string[] }[]>();
	const pinCount = new Map<string, string[]>();

	for (const page of pages) {
		for (const island of islandsOf(page)) {
			const nets = new Set(island.pins.map(pin => pin.net).filter(Boolean));
			for (const pin of island.pins) {
				if (pin.net)
					pinCount.set(pin.net, [...(pinCount.get(pin.net) ?? []), pin.id]);
			}

			if (island.size === 1 && nets.size) {
				report('error', 'FLOAT', `${island.pins[0].id} (${island.pins[0].net}) touches nothing`, page.file);
				continue;
			}

			const ids = island.pins.map(pin => pin.id).join(' ');
			const all = new Set([...nets, ...island.names]);
			const stray = island.size > 1 ? island.pins.filter(pin => !pin.net) : [];

			if (island.names.size > 1)
				report('error', 'SHORT', `one connection carries ${[...island.names].sort().join(', ')} (${ids})`, page.file);
			else if (all.size > 1)
				report('error', 'MERGE', `${[...all].sort().join(' + ')} drawn as one net (${ids})`, page.file);
			else if (stray.length && all.size)
				report('error', 'MERGE', `${stray.map(pin => pin.id).join(' ')} should be open but is wired to ${[...all][0]}`, page.file);

			for (const net of nets) {
				byNet.set(net, [...(byNet.get(net) ?? []),
					{ island, ids: island.pins.filter(pin => pin.net === net).map(pin => pin.id) }]);
			}
		}

		if (page.drawing.outside.length)
			report('error', 'OUTSIDE', `${page.drawing.outside.join(', ')} did not fit on the sheet: split this page`, page.file);
	}

	for (const [net, places] of byNet) {
		// Names join islands, on one page or across pages; an island without the name stands alone.
		if (places.length > 1 && places.some(({ island }) => !island.names.has(net)))
			report('error', 'SPLIT', `${net} is broken: ${places.map(({ island, ids }) => `${island.page} [${ids.join(' ')}]`).join(' | ')}`);
	}

	for (const [net, ids] of pinCount) {
		if (ids.length === 1)
			report('warning', 'SINGLE_PIN_NET', `${net} has only one pin (${ids[0]})`);
	}

	return findings;
}

/** Whether a slanted line passes through a box shrunk by `slack`: clip it against each edge. */
function crosses(x1: number, y1: number, x2: number, y2: number, box: Bounds, slack: number): boolean {
	let [from, to] = [0, 1];
	for (const [start, step, low, high] of [[x1, x2 - x1, box.minX, box.maxX], [y1, y2 - y1, box.minY, box.maxY]]) {
		const a = (low + slack - start) / step;
		const b = (high - slack - start) / step;
		from = Math.max(from, Math.min(a, b));
		to = Math.min(to, Math.max(a, b));
	}
	return from < to;
}

/** Text on top of other text, or with a line running through it. */
export function findTextOverlaps(items: Item[]): Finding[] {
	const SLACK = 0.6;
	const findings: Finding[] = [];
	const report = (message: string): void => { findings.push({ level: 'warning', code: 'TEXT_OVERLAP', message }); };
	const texts = items.flatMap(item => (item.t === 'text' && item.text.trim() ? [{ text: item.text, box: textBounds(item) }] : []));
	const lines = items.flatMap((item) => {
		if (item.t !== 'line' && item.t !== 'poly')
			return [];
		const points = item.t === 'poly' ? [...item.points, item.points[0], item.points[1]] : item.points;
		return Array.from({ length: (points.length / 2) - 1 }, (_, i) => points.slice(i * 2, (i * 2) + 4));
	});

	texts.forEach(({ text, box }, i) => {
		for (const other of texts.slice(i + 1)) {
			if (Math.min(box.maxX, other.box.maxX) - Math.max(box.minX, other.box.minX) > SLACK
				&& Math.min(box.maxY, other.box.maxY) - Math.max(box.minY, other.box.minY) > SLACK)
				report(`"${text}" and "${other.text}" overlap`);
		}
		for (const [x1, y1, x2, y2] of lines) {
			if (x1 !== x2 && y1 !== y2) {
				if (crosses(x1, y1, x2, y2, box, SLACK)) {
					report(`a line runs through "${text}"`);
					break;
				}
				continue;
			}
			if ((x1 === x2 || y1 === y2)
				&& Math.min(box.maxX, Math.max(x1, x2)) - Math.max(box.minX, Math.min(x1, x2)) > (x1 === x2 ? -SLACK : SLACK)
				&& Math.min(box.maxY, Math.max(y1, y2)) - Math.max(box.minY, Math.min(y1, y2)) > (y1 === y2 ? -SLACK : SLACK)
				&& (x1 !== x2 || (x1 > box.minX + SLACK && x1 < box.maxX - SLACK))
				&& (y1 !== y2 || (y1 > box.minY + SLACK && y1 < box.maxY - SLACK))) {
				report(`a line runs through "${text}"`);
				break;
			}
		}
	});
	return findings;
}

/** Symbols on top of each other, or with a wire through them: right by netlist, unreadable on paper. */
export function findSymbolOverlaps(drawing: Drawing, symbols: Map<string, SymbolDef>): Finding[] {
	const SLACK = 1;
	const findings: Finding[] = [];
	const report = (message: string): void => { findings.push({ level: 'warning', code: 'SYMBOL_OVERLAP', message }); };
	const bodies = drawing.parts.map(part => ({ ref: part.ref, box: bodyOf(part, symbols.get(part.ref)!) }));
	const meet = (a: Bounds, b: Bounds): boolean => Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) > SLACK
		&& Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) > SLACK;

	bodies.forEach(({ ref, box }, i) => {
		for (const other of bodies.slice(i + 1)) {
			if (meet(box, other.box))
				report(`${ref} and ${other.ref} are drawn on top of each other: move one to another group or give it "newRow"`);
		}
		const through = drawing.wires.some(({ line }) => Array.from({ length: (line.length / 2) - 1 }, (_, n) => line.slice(n * 2, (n * 2) + 4))
			.some(([x1, y1, x2, y2]) => Math.min(box.maxX, Math.max(x1, x2)) - Math.max(box.minX, Math.min(x1, x2)) > (x1 === x2 ? -SLACK : SLACK)
				&& Math.min(box.maxY, Math.max(y1, y2)) - Math.max(box.minY, Math.min(y1, y2)) > (y1 === y2 ? -SLACK : SLACK)
				&& (x1 !== x2 || (x1 > box.minX + SLACK && x1 < box.maxX - SLACK))
				&& (y1 !== y2 || (y1 > box.minY + SLACK && y1 < box.maxY - SLACK))));
		if (through)
			report(`a wire runs through ${ref}`);
		// Only the tip may be touched: a wire over the rest of a lead looks connected and is not.
		const part = drawing.parts[i];
		const crossed = leadsOf(part, symbols.get(ref)!).some(({ tip, end }) => drawing.wires.some(({ line }) =>
			Array.from({ length: (line.length / 2) - 1 }, (_, n) => line.slice(n * 2, (n * 2) + 4)).some(([x1, y1, x2, y2]) => {
				const x = [Math.max(Math.min(x1, x2), Math.min(tip.x, end.x)), Math.min(Math.max(x1, x2), Math.max(tip.x, end.x))];
				const y = [Math.max(Math.min(y1, y2), Math.min(tip.y, end.y)), Math.min(Math.max(y1, y2), Math.max(tip.y, end.y))];
				return x[0] <= x[1] + EPS && y[0] <= y[1] + EPS
					&& [x[0], x[1]].some(px => [y[0], y[1]].some(py => Math.hypot(px - tip.x, py - tip.y) > 0.5));
			})));
		if (crossed && !through)
			report(`a wire runs across a pin of ${ref}`);
	});
	return findings;
}
