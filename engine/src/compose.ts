import * as layout from './layout/index.ts';
import { groupOf, isNoConnect, sanitiseNetName } from './layout/nets.ts';
import { schematicItems } from './scene/schematic.ts';
import { LAYOUT_AREA } from './scene/sheet.ts';
import { boundsOf, textWidth } from './scene/text.ts';
import { isBoxed } from './symbols/passive.ts';
import { findSymbolOverlaps, verifyDesign } from './verify.ts';
import type { Area, Drawing, Page, SymbolDef } from './types.ts';

const STEP = 5;
const PAD = 20;
const TITLE = 25;
const GAP = 20;
/** Between the boxes and the edge of the sheet. */
const EDGE = 20;
/** A sheet with room to spare is drawn larger. Below 1 the text would be too small to read. */
const SCALES = [1.6, 1.5, 1.4, 1.3, 1.2, 1.1, 1];

const down = (value: number): number => Math.floor(value / STEP) * STEP;
const up = (value: number): number => Math.ceil(value / STEP) * STEP;

export interface PageInput { page: Page; symbols: Map<string, SymbolDef>; values: Map<string, string>; labels: Set<string> }
export interface ComposedPage { drawing: Drawing; scale: number }

/** Highest free spot first, then leftmost: close to reading order. `y` is a box's top edge. */
export function packBoxes(boxes: { w: number; h: number }[], area: Area, gap: number): ({ x: number; y: number } | undefined)[] {
	const placed: { x: number; y: number; w: number; h: number }[] = [];

	return boxes.map(({ w, h }) => {
		const spots = [area.left, ...placed.map(box => box.x + box.w + gap)].flatMap((x) => {
			const above = placed.filter(box => box.x < x + w + gap && x < box.x + box.w + gap);
			const y = Math.min(area.bottom + area.height, ...above.map(box => box.y - box.h - gap));
			return x + w <= area.left + area.width && y - h >= area.bottom ? [{ x, y }] : [];
		});
		const [best] = spots.sort((a, b) => (b.y - a.y) || (a.x - b.x));
		if (best)
			placed.push({ ...best, w, h });
		return best;
	});
}

function shift(drawing: Drawing, dx: number, dy: number): Drawing {
	const move = <T extends { x: number; y: number }>(point: T): T => ({ ...point, x: point.x + dx, y: point.y + dy });
	return {
		...drawing,
		parts: drawing.parts.map(part => ({ ...move(part), pins: part.pins.map(move) })),
		wires: drawing.wires.map(wire => ({
			...wire, line: wire.line.map((value, i) => value + (i % 2 ? dy : dx)), ...(wire.labelAt ? { labelAt: move(wire.labelAt) } : {}),
		})),
		flags: drawing.flags.map(move),
	};
}

/** Wider than this, a row of parts drawn apart starts a new line. */
const APART_WIDTH = 700;

/** The safe way out when wiring a group fails: every part by itself, every net by name. */
function drawApart(entries: Page['entries'], symbols: Map<string, SymbolDef>, measure: (drawing: Drawing) => { minX: number; maxX: number; minY: number; maxY: number }): Drawing {
	const all: Drawing = { parts: [], wires: [], flags: [], boxes: [], problems: [], outside: [] };
	const nets = new Set(entries.flatMap(entry => Object.values(entry.pins)).filter(Boolean).map(sanitiseNetName));
	let x = 0;
	let top = 0;
	let floor = 0;
	for (const entry of entries) {
		const one = layout.layoutPage([{ ...entry, newRow: undefined }], symbols, { area: LAYOUT_AREA, crossPageNets: nets });
		const bounds = measure({ ...one, boxes: [] });
		if (x > 0 && x + (bounds.maxX - bounds.minX) > APART_WIDTH) {
			x = 0;
			top = floor - (GAP * 2);
		}
		const moved = shift({ ...one, boxes: [] }, up(x - bounds.minX), down(top - bounds.maxY));
		all.parts.push(...moved.parts);
		all.wires.push(...moved.wires);
		all.flags.push(...moved.flags);
		x = up(x - bounds.minX) + bounds.maxX + (GAP * 2);
		floor = Math.min(floor, down(top - bounds.maxY) + bounds.minY);
	}
	return all;
}

/** Every group is laid out by itself and measured as drawn, so its box fits and nothing can cross into another. */
function drawBlocks({ page, symbols, values, labels }: PageInput): { title: string; drawing: Drawing; refs: string[]; w: number; h: number }[] {
	const groups = new Map<string, Page['entries']>();
	for (const entry of page.entries)
		groups.set(groupOf(entry), [...(groups.get(groupOf(entry)) ?? []), entry]);

	const homes = new Map<string, Set<string>>();
	for (const entry of page.entries) {
		for (const raw of Object.values(entry.pins)) {
			const net = sanitiseNetName(raw);
			if (net && !isNoConnect(net))
				homes.set(net, (homes.get(net) ?? new Set<string>()).add(groupOf(entry)));
		}
	}
	const named = new Set([...labels, ...[...homes].filter(([, on]) => on.size > 1).map(([net]) => net)]);

	return [...groups].map(([title, entries]) => {
		// The layout leaves room for the text that will really be drawn. An open pin is no net to it.
		const labelled = entries.map(entry => ({ ...entry, value: `${values.get(entry.ref) ?? ''}${entry.dnp ? ' DNP' : ''}`, boxed: isBoxed(symbols.get(entry.ref)!.kind),
			pins: Object.fromEntries(Object.entries(entry.pins).map(([key, net]) => [key, isNoConnect(net) ? '' : net])) }));
		let drawing = layout.layoutPage(labelled, symbols, { area: LAYOUT_AREA, crossPageNets: named });
		const faults = [...verifyDesign([{ file: page.file, entries, drawing }]).filter(finding => finding.level === 'error' && finding.code !== 'OUTSIDE'),
			...findSymbolOverlaps(drawing, symbols)];
		if (faults.length && entries.length > 1) {
			const apart = drawApart(labelled, symbols, part => boundsOf(schematicItems({ ...page, entries }, part, symbols, values)));
			drawing = { ...apart, problems: [...drawing.problems, `${title || 'parts without a group'}: joined by names only, the wired version had a fault (${faults[0].code}: ${faults[0].message})`] };
		}
		const bounds = boundsOf(schematicItems({ ...page, entries }, { ...drawing, boxes: [] }, symbols, values));
		const pad = title ? PAD : 0;
		const left = down(bounds.minX - pad);
		const top = up(bounds.maxY + pad + (title ? TITLE : 0));
		return {
			title, refs: entries.map(entry => entry.ref), drawing: shift(drawing, -left, -top),
			w: Math.max(up(bounds.maxX + pad) - left, title ? up(textWidth(title, 12, true) + 24) : 0), h: top - down(bounds.minY - pad),
		};
	});
}

/** Lay out every page; all of them share the largest scale at which each one fits. */
export function composePages(pages: PageInput[]): ComposedPage[] {
	const sheets = pages.map(drawBlocks);
	const areaAt = (scale: number): Area => ({
		left: up((LAYOUT_AREA.left + EDGE) / scale), bottom: up((LAYOUT_AREA.bottom + EDGE) / scale),
		width: down((LAYOUT_AREA.width - (EDGE * 2)) / scale) - STEP, height: down((LAYOUT_AREA.height - (EDGE * 2)) / scale) - STEP,
	});
	const scale = SCALES.find(size => sheets.every(blocks => packBoxes(blocks, areaAt(size), GAP).every(Boolean))) ?? 1;

	return sheets.map((blocks) => {
		const drawing: Drawing = { parts: [], wires: [], flags: [], boxes: [], problems: [], outside: [] };
		packBoxes(blocks, areaAt(scale), GAP).forEach((spot, i) => {
			const { title, refs, w, h } = blocks[i];
			if (!spot)
				drawing.outside.push(...refs);
			// One without a spot goes to the corner; the finding stops the build.
			const { x, y } = spot ?? { x: areaAt(scale).left, y: areaAt(scale).bottom + areaAt(scale).height };
			const moved = shift(blocks[i].drawing, x, y);
			if (!spot)
				return;
			drawing.parts.push(...moved.parts);
			drawing.wires.push(...moved.wires);
			drawing.flags.push(...moved.flags);
			drawing.problems.push(...moved.problems);
			if (title)
				drawing.boxes.push({ title, x, y, w, h });
		});
		return { drawing, scale };
	});
}
