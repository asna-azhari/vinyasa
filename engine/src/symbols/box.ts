import { BODY, BODY_FILL, PIN_NUMBER, TEXT } from '../colors.ts';
import { classifyPin, isNoConnect, sanitiseNetName } from '../layout/nets.ts';
import type { Item, PartPin, PinGeometry, SymbolGeometry } from '../types.ts';

const ROW = 10;
/** Room for a flag and its name beside the next one. */
const COLUMN = 40;
/** The width of one digit of a pin number. */
const DIGIT = 3.7;
/** Beyond this many, power or ground pins run down a side instead of along the top or bottom. */
const MAX_ACROSS = 4;
const CHAR = 5;
const NAME_SIZE = 8;
const NUMBER_SIZE = 6.5;
const W = 1.2;

type Block = PartPin[];
const up = (value: number, step: number): number => Math.ceil(value / step) * step;
const rowsOf = (blocks: Block[]): number => blocks.reduce((sum, block) => sum + block.length, 0) + Math.max(0, blocks.length - 1);
const widest = (pins: PartPin[]): number => Math.max(0, ...pins.map(pin => pin.name.length)) * CHAR;

/** Pins that share a `group` stay together, in order of first appearance. */
function blocksOf(pins: PartPin[]): Block[] {
	const blocks = new Map<string, Block>();
	for (const pin of pins)
		blocks.set(pin.group ?? '', [...(blocks.get(pin.group ?? '') ?? []), pin]);
	return [...blocks.values()];
}

function arrange(pins: PartPin[]): { left: Block[]; right: Block[]; top: Block; bottom: Block } {
	const of = (...types: string[]): PartPin[] => pins.filter(pin => types.includes(pin.type));
	let top = of('power');
	let bottom = of('ground');
	// Each side from top to bottom: supplies, signals, then grounds and unused pins.
	const sides = [{ head: [] as Block[], body: blocksOf(of('input')), tail: [] as Block[] },
		{ head: [] as Block[], body: blocksOf(of('output')), tail: [] as Block[] }];
	const size = (side: number): number => rowsOf([...sides[side].head, ...sides[side].body, ...sides[side].tail]);
	const shorter = (): number => (size(0) < size(1) ? 0 : 1);

	// The long runs go first, so the signals that follow can even out the two sides.
	if (bottom.length > MAX_ACROSS) {
		sides[shorter()].tail.push(bottom);
		bottom = [];
	}
	if (top.length > MAX_ACROSS) {
		sides[shorter()].head.push(top);
		top = [];
	}
	const nc = of('nc');
	if (nc.length)
		sides[shorter()].tail.unshift(nc);

	for (const block of blocksOf(of('bidir', 'passive'))) {
		if (block[0].group || block.length <= 4) {
			// Right by habit, left when the right side is already the longer one.
			sides[size(1) - size(0) > 2 ? 0 : 1].body.push(block);
			continue;
		}
		// A long ungrouped run, such as a microcontroller's ports, is shared between the sides.
		const onRight = Math.min(block.length, Math.max(0, Math.ceil((block.length + size(0) - size(1)) / 2)));
		if (block.length > onRight)
			sides[0].body.push(block.slice(0, block.length - onRight));
		if (onRight)
			sides[1].body.push(block.slice(block.length - onRight));
	}

	const [left, right] = sides.map(({ head, body, tail }) => [...head, ...body, ...tail]);

	// Both sides must carry a pin: the layout tells left from right by the outermost pins, so a
	// top pin of a one-sided box would be read as a side pin.
	for (const side of [left, right]) {
		if (!side.length && top.length) {
			side.push(top);
			top = [];
		}
		if (!side.length && bottom.length) {
			side.push(bottom);
			bottom = [];
		}
	}
	if (!left.length || !right.length) {
		// Still one-sided: everything in one column.
		const only = left.length ? left : right;
		if (top.length)
			only.unshift(top);
		if (bottom.length)
			only.push(bottom);
		[top, bottom] = [[], []];
	}

	return { left, right, top, bottom };
}

type Nets = Record<string, string>;

export interface BoxSymbol { pins: PinGeometry[]; center: { x: number; y: number }; art: Item[]; outline: NonNullable<SymbolGeometry['outline']> }

function draw(sides: ReturnType<typeof arrange>, labelWidth: number, nets: Nets): BoxSymbol {
	const { left, right, top, bottom } = sides;
	const all = [...left.flat(), ...right.flat(), ...top, ...bottom];
	// Room for the pin number, and past it for the cross of an unused pin.
	const LEAD = up((Math.max(...all.map(pin => pin.number.length)) * DIGIT) + 5, 5);
	// Above and below, the name of the net stands beside the next one's too.
	const across = (pins: PartPin[]): number =>
		Math.max(COLUMN, up(Math.max(widest(pins), ...pins.map(pin => (nets[pin.number] ?? nets[pin.name] ?? '').length * CHAR)) + 10, 10));
	// The ref and value stand above the top left corner, so top pins start to the right of them.
	const topStart = up(labelWidth + 15, 10);
	const inner = Math.max(
		widest(left.flat()) + widest(right.flat()) + 40,
		top.length ? topStart + ((top.length - 1) * across(top)) + 20 : 0,
		bottom.length * across(bottom),
		40,
	);
	const width = up(inner, 20);
	const headroom = top.length ? 15 : 0;
	const footroom = bottom.length ? 15 : 0;
	const rows = Math.max(rowsOf(left), rowsOf(right), 1);
	const height = up((rows * ROW) + 10 + headroom + footroom, 10);
	const x0 = -width / 2;
	const pins: PinGeometry[] = [];
	const art: Item[] = [{ t: 'poly', points: [x0, 0, -x0, 0, -x0, -height, x0, -height], width: 1.5, color: BODY, fill: BODY_FILL }];

	const text = (x: number, y: number, body: string, anchor: 'start' | 'middle' | 'end', size: number, color: string): Item =>
		({ t: 'text', x, y, text: body, size, anchor, color });

	for (const [blocks, sign] of [[left, -1], [right, 1]] as const) {
		let y = -headroom - ROW;
		for (const block of blocks) {
			for (const pin of block) {
				const edge = sign * (width / 2);
				const tip = edge + (sign * LEAD);
				pins.push({ number: pin.number, name: pin.name, x: tip, y, length: LEAD });
				art.push({ t: 'line', points: [edge, y, tip, y], width: W, color: BODY });
				if (pin.name !== pin.number)
					art.push(text(edge - (sign * 3), y - 2.8, pin.name, sign < 0 ? 'start' : 'end', NAME_SIZE, TEXT));
				art.push(text(edge + (sign * 1.5), y + 1.5, pin.number, sign < 0 ? 'end' : 'start', NUMBER_SIZE, PIN_NUMBER));
				y -= ROW;
			}
			y -= ROW;
		}
	}

	for (const [row, sign] of [[top, 1], [bottom, -1]] as const) {
		const step = across(row);
		const start = sign > 0 ? x0 + topStart : -up(((row.length - 1) * step) / 2, 5);
		row.forEach((pin, i) => {
			const x = start + (i * step);
			const edge = sign > 0 ? 0 : -height;
			pins.push({ number: pin.number, name: pin.name, x, y: edge + (sign * LEAD), length: LEAD });
			art.push({ t: 'line', points: [x, edge, x, edge + (sign * LEAD)], width: W, color: BODY });
			if (pin.name !== pin.number)
				art.push(text(x, sign > 0 ? edge - 9 : edge + 3.5, pin.name, 'middle', NAME_SIZE, TEXT));
			art.push(text(x + 1.5, sign > 0 ? edge + 2 : edge - 7, pin.number, 'start', NUMBER_SIZE, PIN_NUMBER));
		});
	}

	return { pins, center: { x: 0, y: -up(height / 2, 5) }, art, outline: { minX: x0, minY: -height, maxX: Math.max(-x0, x0 + labelWidth), maxY: 22 } };
}

export const chip = (pins: PartPin[], labelWidth: number, nets: Nets): BoxSymbol => draw(arrange(pins), labelWidth, nets);

/**
 * A plain header keeps its physical order. A connector whose pins have names (USB, a card slot) is
 * grouped by function instead: supplies, signals by net, unused pins, grounds.
 */
export function connector(pins: PartPin[], labelWidth: number, nets: Nets): BoxSymbol {
	if (!pins.some(pin => pin.name !== pin.number))
		return draw({ left: [], right: [pins], top: [], bottom: [] }, labelWidth, nets);

	const netOf = (pin: PartPin): string => sanitiseNetName(nets[pin.number] ?? nets[pin.name] ?? '');
	const rank = (pin: PartPin): number => {
		const kind = classifyPin(netOf(pin));
		if (kind)
			return kind === 'Power' ? 0 : 3;
		return isNoConnect(netOf(pin)) || !netOf(pin) ? 2 : 1;
	};
	const first = new Map<string, number>();
	pins.forEach((pin, i) => first.set(netOf(pin), first.get(netOf(pin)) ?? i));
	const sorted = [...pins].sort((a, b) => (rank(a) - rank(b)) || (first.get(netOf(a))! - first.get(netOf(b))!));
	const blocks = [0, 1, 2, 3].map(n => sorted.filter(pin => rank(pin) === n)).filter(block => block.length);
	return draw({ left: [], right: blocks, top: [], bottom: [] }, labelWidth, nets);
}
