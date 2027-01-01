import { type PinGeometry, type PortDirection } from '../types.ts';
import { CHAR_WIDTH, DIVIDER_LABEL, GRID, LABEL_CLEARANCE, SAME_POINT } from './constants.ts';

export function snap(value: number): number {
	return Math.round(value / GRID) * GRID;
}

/**
 * The rotation that points a port outward.
 *
 * At rotation 0 an IN port's body runs left of its anchor; an OUT or BI port's runs right. So no single formula holds for every type.
 */
export function portRotation(dx: number, direction: PortDirection): number {
	const bodyRightAtZero = direction !== 'IN';
	const wantRight = dx > 0;

	return wantRight === bodyRightAtZero ? 0 : 180;
}

export function dividerLabelLength(net: string): number {
	return Math.max(DIVIDER_LABEL, snapUp((CHAR_WIDTH * net.length) + (GRID * 2)));
}

export interface Box { minX: number; minY: number; maxX: number; maxY: number }

/**
 * How far a component reaches on each side once its stubs and their text are counted in.
 *
 * One length per side — the longest that side needs — so the labels line up in a column. Sizing
 * each stub on its own is what produced the ragged edge.
 */
export interface Reach { left: number; right: number; up: number; down: number }

export function reachTowards(outward: { dx: number; dy: number }, reach: Reach): number {
	if (outward.dx < 0)
		return reach.left;
	if (outward.dx > 0)
		return reach.right;
	if (outward.dy > 0)
		return reach.up;

	return reach.down;
}

export function shiftBox(box: Box, dx: number, dy: number): Box {
	return { minX: box.minX + dx, maxX: box.maxX + dx, minY: box.minY + dy, maxY: box.maxY + dy };
}

export function same(a: number, b: number): boolean {
	return Math.abs(a - b) < SAME_POINT;
}

/** Which side of the anchor, with the same position counting as 0. */
export function towards(value: number, anchor: number): number {
	return same(value, anchor) ? 0 : Math.sign(value - anchor);
}

export function outwardOf(pin: PinGeometry, box: Box, origin?: { x: number; y: number }): { dx: number; dy: number } {
	const x = pin.x;
	const y = pin.y;
	const anchor = origin ?? { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
	const flatX = same(box.minX, box.maxX);
	const flatY = same(box.minY, box.maxY);

	if (flatX || flatY) {
		const dx = towards(x, anchor.x);
		const dy = towards(y, anchor.y);

		// A column of pins asks X first — a header runs out sideways — and a row asks Y first
		if (flatX)
			return dx !== 0 ? { dx, dy: 0 } : { dx: 0, dy: dy || -1 };

		return dy !== 0 ? { dx: 0, dy } : { dx: dx || 1, dy: 0 };
	}

	// Left and right come first: nearly every symbol puts its pins on those two sides
	const atLeft = same(x, box.minX);
	const atRight = same(x, box.maxX);

	if (atLeft !== atRight)
		return { dx: atLeft ? -1 : 1, dy: 0 };

	const atBottom = same(y, box.minY);
	const atTop = same(y, box.maxY);

	if (atBottom !== atTop)
		return { dx: 0, dy: atBottom ? -1 : 1 };

	const dx = towards(x, anchor.x);
	const dy = towards(y, anchor.y);

	if (dx === 0 && dy === 0)
		return { dx: 0, dy: 0 };

	return Math.abs(x - anchor.x) >= Math.abs(y - anchor.y)
		? { dx, dy: 0 }
		: { dx: 0, dy };
}

export function stubLengthOf(pin: PinGeometry, purpose: 'flag' | 'port' | 'label', text = ''): number {
	const unit = Math.max(pin.length, 10);

	if (purpose === 'flag')
		return unit;

	if (purpose === 'label')
		return Math.max(unit * 2, labelStub(text, false));

	return unit * 3;
}

/**
 * How long a stub has to be when it carries a net name.
 *
 * Four labels of four different lengths all fit "start = pin − length / 2" to the unit.
 *
 * That is why only leftward (and downward) stubs go wrong: the text runs back from the midpoint
 * straight at the pin and buries the pin number. For it to stop short, the wire must be twice the
 * text. A rightward stub has no such problem — there the text runs away from the part. This is the
 * whole reason only the left side smears, not any difference in how the sides are drawn.
 */
export function labelStub(text: string, towardsPin: boolean): number {
	const width = (CHAR_WIDTH * text.length) + LABEL_CLEARANCE;

	return snap(towardsPin ? width * 2 : width);
}

/**
 * It is the step that gets snapped, not the endpoint — a pin may sit off-grid, and snapping
 * the endpoint itself would tilt the wire off its axis.
 */
export function stubEnd(pin: PinGeometry, outward: { dx: number; dy: number }, length: number): { x: number; y: number } {
	const step = Math.max(GRID, snap(length));

	return {
		x: pin.x + (outward.dx * step),
		y: pin.y + (outward.dy * step),
	};
}

export function boxOfPins(pins: Array<PinGeometry>, fallback: { x: number; y: number }): Box {
	if (pins.length === 0)
		return { minX: fallback.x, minY: fallback.y, maxX: fallback.x, maxY: fallback.y };

	const xs = pins.map(pin => pin.x);
	const ys = pins.map(pin => pin.y);

	return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/**
 * Match a spec key against pin number first, then pin name.
 */
export function findPin(pins: Array<PinGeometry>, key: string): PinGeometry | undefined {
	const wanted = key.trim().toUpperCase();

	return pins.find(pin => pin.number?.toUpperCase() === wanted)
		?? pins.find(pin => pin.name?.toUpperCase() === wanted);
}

/** Round up onto the grid. */
export function snapUp(value: number): number {
	return Math.ceil(value / GRID) * GRID;
}
