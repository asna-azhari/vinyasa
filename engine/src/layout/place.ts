import { type PinGeometry, type SpecEntry } from '../types.ts';
import { type CanvasPart } from './canvas.ts';
import { BODY_MARGIN, BUS_PITCH, CHAR_WIDTH, FLAG_EXTENT, LABEL_CLEARANCE, PORT_BODY, PORT_STUB, RAIL_OUT, SAME_POINT, TAIL_GAP, TAP_DROP, TEXT_BELOW } from './constants.ts';
import { type Box, type Reach, findPin, labelStub, outwardOf, shiftBox, snap, snapUp } from './geometry.ts';
import { classifyPin, groupOf, isGroundNet, isNoConnect, keysOnNet, pinCountOf, portDirectionOf, sanitiseNetName } from './nets.ts';
import { type LeadIn, type Tap, type TapPlan, tailNetOf, tapNetOf } from './patterns.ts';

export function collides(box: Box, reach: Reach, placements: Array<Placed>): boolean {
	const left = box.minX - reach.left;
	const right = box.maxX + reach.right;
	const bottom = box.minY - reach.down;
	const top = box.maxY + reach.up;

	return placements.some(placed =>
		left < placed.box.maxX + placed.reach.right
		&& placed.box.minX - placed.reach.left < right
		&& bottom < placed.box.maxY + placed.reach.up
		&& placed.box.minY - placed.reach.down < top);
}

export interface Placed {
	component: CanvasPart;
	designator: string;
	entry: SpecEntry;
	pins: Array<PinGeometry>;
	box: Box;
	origin: { x: number; y: number };
	reach: Reach;
	stubs: Reach;
}

/**
 * Measure how long a stub each side of this component needs.
 */
export function reachOf(
	entry: SpecEntry,
	pins: Array<PinGeometry>,
	box: Box,
	origin: { x: number; y: number },
): { reach: Reach; stubs: Reach } {
	const reach: Reach = { left: 0, right: 0, up: 0, down: 0 };
	const stubs: Reach = { left: 0, right: 0, up: 0, down: 0 };
	const faces = new Set<keyof Reach>();
	const labelOnly = pinCountOf(entry) > 2;

	for (const [key, rawNet] of Object.entries(entry.pins ?? {})) {
		const net = sanitiseNetName(rawNet ?? '');
		if (!net || isNoConnect(net))
			continue;

		const pin = findPin(pins, key);
		if (!pin)
			continue;

		const outward = outwardOf(pin, box, origin);
		const unit = Math.max(pin.length, 10);
		const kind = classifyPin(net);

		// A power or ground symbol is drawn at the far end of the stub and grows outwards, while
		// a name is drawn at the wire's own midpoint and needs the wire to make room. So a flag
		// needs only a short stub, even though it occupies stub plus symbol plus the name under
		// it. Folding the symbol's height into the stub is what left every decoupling capacitor
		// trailing two long green wires.
		const onSymbol = labelOnly && kind !== null && outward.dy === (kind === 'Power' ? 1 : -1);
		const flag = Boolean(kind) && (!labelOnly || onSymbol);
		// A sideways power pin gets a port (see PORT_STUB); port and name both run on outwards.
		const port = kind === 'Power' && !labelOnly && outward.dx !== 0;
		const stub = port
			? PORT_STUB
			: flag
				? unit
				: Math.max(unit * 2, labelStub(net, false));
		const space = port
			? stub + PORT_BODY + (CHAR_WIDTH * net.length) + LABEL_CLEARANCE
			: flag ? stub + FLAG_EXTENT : stub + (labelOnly ? RAIL_OUT : 0);
		// Tied supply or ground pins at the end of a side put their symbol above or below the chip.
		if (kind && labelOnly && outward.dx !== 0) {
			const end = kind === 'Power' ? 'up' : 'down';
			reach[end] = Math.max(reach[end], RAIL_OUT + FLAG_EXTENT);
		}

		let side: keyof Reach;
		if (outward.dx < 0)
			side = 'left';
		else if (outward.dx > 0)
			side = 'right';
		else if (outward.dy > 0)
			side = 'up';
		else
			side = 'down';

		reach[side] = Math.max(reach[side], space);
		stubs[side] = Math.max(stubs[side], stub);
		faces.add(side);
	}

	// When every pin sits on one line — a single-row header — the whole body hides on the side
	// with no pins, and the pin box measures none of it. Pin span is the only yardstick to hand:
	// a header's body runs to roughly half the length of its pin row, so 0.75 leaves margin.
	//
	// Without it the next component is placed hard against the pin line and its stub lands on the
	// body, which is how the EN pull-up came to sit on top of header J3.
	const spanX = box.maxX - box.minX;
	const spanY = box.maxY - box.minY;
	const body = Math.max(BODY_MARGIN, snap(Math.max(spanX, spanY) * 0.75));

	if (spanX === 0 && faces.has('left') && !faces.has('right'))
		reach.right = Math.max(reach.right, body);

	if (spanX === 0 && faces.has('right') && !faces.has('left'))
		reach.left = Math.max(reach.left, body);

	if (spanY === 0 && faces.has('up') && !faces.has('down'))
		reach.down = Math.max(reach.down, body);

	if (spanY === 0 && faces.has('down') && !faces.has('up'))
		reach.up = Math.max(reach.up, body);

	return {
		reach: {
			left: Math.max(reach.left, BODY_MARGIN),
			right: Math.max(reach.right, BODY_MARGIN),
			up: Math.max(reach.up, BODY_MARGIN),
			down: Math.max(reach.down, BODY_MARGIN) + TEXT_BELOW,
		},
		stubs,
	};
}

/** Move a component and read its pins back. */
export function moveBy(
	component: CanvasPart,
	pins: Array<PinGeometry>,
	dx: number,
	dy: number,
): Array<PinGeometry> {
	if (dx === 0 && dy === 0)
		return pins;

	component.moveTo(component.x + dx, component.y + dy);

	return component.readPins();
}

/**
 * Mirror a two-pin component when needed, so the pin meeting its neighbour faces that way.
 *
 * Mirroring moves the pins, so they have to be read back afterwards.
 */
export function faceNeighbour(
	component: CanvasPart,
	pins: Array<PinGeometry>,
	linkPin: PinGeometry,
	wantOnRight: boolean,
): Array<PinGeometry> {
	if (pins.length !== 2)
		return pins;

	const other = pins.find(pin => pin.number !== linkPin.number);
	if (!other)
		return pins;

	if (Math.abs(linkPin.x - other.x) < SAME_POINT) {
		const rightPin = wantOnRight ? linkPin : other;
		return turnUntilRight(component, pins, rightPin.number);
	}

	const alreadyRight = linkPin.x > other.x;
	if (alreadyRight === wantOnRight)
		return pins;

	component.mirrorX();

	return component.readPins();
}

/**
 * When decouplers follow the part that outputs their rail, gather them into a tail: the part's
 * power pin runs a horizontal wire to the right, the capacitors hang below it one by one, and past
 * the last one the wire runs on into a net port.
 *
 * Judged from the geometry read back, as planTap is: the left part's power pin must face right (a
 * diode, or a MOSFET turned on its side), and every capacitor's power pin must face up.
 */
export function closeTail(
	placements: Array<Placed>,
	rowStart: number,
	taps: Array<Tap>,
): number | undefined {
	let index = placements.length - 1;
	const net = index >= rowStart ? tailNetOf(placements[index].entry) : undefined;

	if (!net)
		return undefined;

	const shunts: Array<{ placed: Placed; key: string }> = [];

	while (index >= rowStart && tailNetOf(placements[index].entry) === net) {
		const placed = placements[index];
		const key = keysOnNet(placed.entry, net)[0];
		const pin = key ? findPin(placed.pins, key) : undefined;
		const outward = pin ? outwardOf(pin, placed.box, placed.origin) : undefined;

		if (!key || !outward || outward.dx !== 0 || outward.dy !== 1)
			return undefined;

		shunts.unshift({ placed, key });
		index -= 1;
	}

	if (index < rowStart)
		return undefined;

	const left = placements[index];
	const leftKey = keysOnNet(left.entry, net).find((key) => {
		const pin = findPin(left.pins, key);
		return pin !== undefined && outwardOf(pin, left.box, left.origin).dx === 1;
	});
	const anchor = leftKey ? findPin(left.pins, leftKey) : undefined;

	if (!leftKey || !anchor)
		return undefined;

	const wireY = anchor.y;
	const leftReach = reachWithout(left.entry, left.pins, left.box, left.origin, net).right;
	// With a stub there, clear it as before. The reach alone misleads: it never drops below
	// BODY_MARGIN, so it cannot tell "empty" from "a wire".
	const rightStubs = rightStubsWithout(left, net);
	let x = anchor.x + snapUp(rightStubs > 0 ? Math.max(BODY_MARGIN * 2, leftReach + BODY_MARGIN) : TAIL_GAP);

	for (const [position, shunt] of shunts.entries()) {
		if (position > 0)
			x += Math.max(BODY_MARGIN * 2, textReach(shunts[position - 1].placed.entry) + 12);

		const pin = findPin(shunt.placed.pins, shunt.key);
		if (pin)
			nudge(shunt.placed, x - pin.x, wireY - TAP_DROP - pin.y);
	}

	// Re-read after moving; register only on exact alignment, else fall back to a flag each.
	const aligned = shunts.every((shunt) => {
		const pin = findPin(shunt.placed.pins, shunt.key);
		return pin !== undefined && Math.abs(pin.y - (wireY - TAP_DROP)) < 0.001;
	});

	if (!aligned)
		return undefined;

	for (const shunt of shunts) {
		shunt.placed.reach.up = TAP_DROP;
		shunt.placed.stubs.up = 0;
	}

	// Past the last capacitor there must be room for its designator and value before the port.
	const endX = x + snapUp(Math.max(BODY_MARGIN * 2, textReach(shunts[shunts.length - 1].placed.entry)));

	taps.push({
		net,
		joints: [{ owner: left.designator, key: leftKey }, ...shunts.map(shunt => ({ owner: shunt.placed.designator, key: shunt.key }))],
		tail: { extend: endX - x, direction: portDirectionOf(left.entry, leftKey) },
	});

	const tailEnd = endX + PORT_BODY + (CHAR_WIDTH * net.length) + LABEL_CLEARANCE;

	// Count the tail's run and port in the last capacitor's right reach: boxes are drawn around
	// parts plus reach, and without it the port pokes out of the box's right edge (seen in the buck
	// block once its dividers moved to a second row — until then something else always stood there).
	const last = shunts[shunts.length - 1].placed;
	last.reach.right = Math.max(last.reach.right, tailEnd - last.box.maxX);

	return tailEnd;
}

/**
 * How long a stub remains on a part's right once one net is left out — the wire alone, without
 * the BODY_MARGIN floor.
 */
export function rightStubsWithout(placed: Placed, net: string): number {
	const kept = Object.fromEntries(Object.entries(placed.entry.pins ?? {}).map(
		([key, raw]) => [key, sanitiseNetName(raw ?? '') === net ? '' : raw],
	));

	return reachOf({ ...placed.entry, pins: kept }, placed.pins, placed.box, placed.origin).stubs.right;
}

/**
 * How far a component reaches once the pins of one net are left out.
 *
 * The net is blanked rather than its key deleted. pinCountOf counts keys, so deleting one turns
 * a three-pin transistor into a "two-pin part" and reachOf would size it for flags instead.
 */
export function reachWithout(
	entry: SpecEntry,
	pins: Array<PinGeometry>,
	box: Box,
	origin: { x: number; y: number },
	net: string,
): Reach {
	const kept = Object.fromEntries(Object.entries(entry.pins ?? {}).map(
		([key, raw]) => [key, sanitiseNetName(raw ?? '') === net ? '' : raw],
	));

	return reachOf({ ...entry, pins: kept }, pins, box, origin).reach;
}

/**
 * Decide whether this just-created, not yet positioned part closes a junction run with the
 * shunts placed before it.
 *
 * Everything is judged from the pin geometry actually read back, never guessed from the spec:
 * the left part's net pin must face right, every shunt's must face up, and this part's must face
 * left. If any of that fails there is no junction and each pin keeps its own stub as before —
 * BUG-01 taught that sharing a net is not the same as being able to draw the wire.
 */
export function planTap(
	placements: Array<Placed>,
	rowStart: number,
	entry: SpecEntry,
	pins: Array<PinGeometry>,
	box: Box,
	origin: { x: number; y: number },
): TapPlan | undefined {
	let index = placements.length - 1;
	const net = index >= rowStart ? tapNetOf(placements[index].entry) : undefined;

	if (!net)
		return undefined;

	const shunts: TapPlan['shunts'] = [];

	while (index >= rowStart && tapNetOf(placements[index].entry) === net) {
		const placed = placements[index];
		const key = keysOnNet(placed.entry, net)[0];
		const pin = key ? findPin(placed.pins, key) : undefined;
		const outward = pin ? outwardOf(pin, placed.box, placed.origin) : undefined;

		if (!key || !outward || outward.dx !== 0 || outward.dy !== 1)
			return undefined;

		shunts.unshift({ placed, key });
		index -= 1;
	}

	if (index < rowStart)
		return undefined;

	const left = placements[index];
	const leftKey = keysOnNet(left.entry, net).find((key) => {
		const pin = findPin(left.pins, key);
		return pin !== undefined && outwardOf(pin, left.box, left.origin).dx === 1;
	});
	const rightKey = keysOnNet(entry, net).find((key) => {
		const pin = findPin(pins, key);
		return pin !== undefined && outwardOf(pin, box, origin).dx === -1;
	});
	const rightPin = rightKey ? findPin(pins, rightKey) : undefined;

	if (!leftKey || !rightKey || !rightPin)
		return undefined;

	// The wire always carries its name (see wireTap), so the left span must hold that text. The
	// text runs rightwards from the midpoint, so the doubled "leftward" length is used and the text
	// stops short of the junction. The end parts' other pins may also send stubs towards the
	// junction side; both spans keep those clear of the shunts.
	const leftReach = reachWithout(left.entry, left.pins, left.box, left.origin, net).right;
	const rightReach = reachWithout(entry, pins, box, origin, net).left;

	return {
		net,
		left,
		leftKey,
		shunts,
		rightPin,
		rightKey,
		leftGap: snapUp(Math.max(BODY_MARGIN * 2, labelStub(net, true), leftReach + BODY_MARGIN)),
		rightGap: snapUp(Math.max(BODY_MARGIN * 2, rightReach + BODY_MARGIN)),
	};
}

/**
 * Move an already placed component again, positioning from placement.origin rather than from
 * component.x.
 *
 * The docs only say done() returns a component, not whether the original object is updated as
 * well, and every official example re-reads with get(). Were the object stale, a second move
 * would start from the old position and silently undo the first.
 */
export function nudge(placement: Placed, dx: number, dy: number): void {
	if (dx === 0 && dy === 0)
		return;

	placement.component.moveTo(placement.origin.x + dx, placement.origin.y + dy);

	placement.origin.x += dx;
	placement.origin.y += dy;
	placement.box = shiftBox(placement.box, dx, dy);
	placement.pins = placement.component.readPins();
}

/**
 * Line up a junction run: lower the whole row if needed, hang the shunts straight under the
 * wire, and return how far the right-hand part has to move.
 *
 * The wire runs at the height of the left part's net pin. The right part's joint pin is often not
 * its topmost — a 2N7002's gate sits 20 units below its drain — so aligning it pushes the part
 * upwards. If that would break through the top of the row, the whole row is lowered together:
 * direct pairs already laid out in the row move with it and stay straight.
 */
export function alignTap(
	plan: TapPlan,
	row: Array<Placed>,
	rowTop: number,
	rightTop: number,
): { dx: number; dy: number } | undefined {
	const before = findPin(plan.left.pins, plan.leftKey);
	if (!before)
		return undefined;

	const overshoot = before.y + (rightTop - plan.rightPin.y) - rowTop;

	if (overshoot > 0) {
		const drop = snapUp(overshoot);
		for (const member of row)
			nudge(member, 0, -drop);
	}

	const anchor = findPin(plan.left.pins, plan.leftKey);
	if (!anchor)
		return undefined;

	const wireY = anchor.y;
	let x = anchor.x + plan.leftGap;

	for (const [index, shunt] of plan.shunts.entries()) {
		// Two shunts need room between them for the first one's designator and value, which
		// are written to its right.
		if (index > 0)
			x += BODY_MARGIN * 2;

		// Hang it TAP_DROP below the wire; wireTap draws the vertical link.
		const pin = findPin(shunt.placed.pins, shunt.key);
		if (pin)
			nudge(shunt.placed, x - pin.x, wireY - TAP_DROP - pin.y);
	}

	return {
		dx: x + plan.rightGap - plan.rightPin.x,
		dy: wireY - plan.rightPin.y,
	};
}

/**
 * Re-read the real coordinates once everything has moved, and register the junction only if every
 * joint sits at one height and they run strictly left to right.
 *
 * If they do not line up, the old drawing is kept and the problem reported — never a junction that
 * looks joined but is not.
 */
export function commitTap(plan: TapPlan, right: Placed, taps: Array<Tap>, problems: Array<string>): boolean {
	const joints = [{ placed: plan.left, key: plan.leftKey }, ...plan.shunts, { placed: right, key: plan.rightKey }];
	const at = joints.map(joint => findPin(joint.placed.pins, joint.key));
	const first = at[0];

	const aligned = first !== undefined && at.every((pin, index) => {
		const previous = index > 0 ? at[index - 1] : undefined;
		// The shunts sit TAP_DROP below the wire (see alignTap); the end parts sit right on it.
		const expected = first.y - (index > 0 && index < at.length - 1 ? TAP_DROP : 0);
		return pin !== undefined
			&& Math.abs(pin.y - expected) < 0.001
			&& (previous === undefined || pin.x > previous.x);
	});

	if (!aligned) {
		problems.push(`${plan.net}: junction ${joints.map(joint => joint.placed.designator).join('-')} not aligned, labelled instead`);
		return false;
	}

	// The shunts' upper pins only take a TAP_DROP-long vertical wire up to the junction.
	for (const shunt of plan.shunts) {
		shunt.placed.reach.up = TAP_DROP;
		shunt.placed.stubs.up = 0;
	}

	taps.push({ net: plan.net, joints: joints.map(joint => ({ owner: joint.placed.designator, key: joint.key })) });
	return true;
}

/**
 * Turn a two-pin part until the pin under rightKey sits straight right of the other; every angle is
 * tried and read back, as in turnUntilBelow.
 */
export function turnUntilRight(
	component: CanvasPart,
	pins: Array<PinGeometry>,
	rightKey: string,
): Array<PinGeometry> {
	const flat = (candidate: Array<PinGeometry>): boolean => {
		const right = findPin(candidate, rightKey);
		const other = candidate.find(pin => pin !== right);
		return right !== undefined && other !== undefined
			&& Math.abs(right.y - other.y) < SAME_POINT
			&& right.x > other.x;
	};
	if (flat(pins))
		return pins;
	let current = pins;
	for (const rotation of [0, 180, 90, 270]) {
		component.rotateTo(rotation);
		current = component.readPins();
		if (flat(current))
			return current;
	}
	return current;
}

/**
 * Turn an upright two-pin part so the pin under downKey points down; judged from the geometry
 * read back, as standUpright is.
 */
export function orientDown(
	component: CanvasPart,
	pins: Array<PinGeometry>,
	downKey: string,
): Array<PinGeometry> {
	if (pins.length !== 2 || !findPin(pins, downKey))
		return pins;

	return turnUntilBelow(component, pins, downKey);
}

/**
 * Turn a two-pin part until the pin under downKey sits straight below the other. All four angles
 * are tried, each judged by reading the pins back, with no assumption about whether the library
 * symbol starts horizontal or upright.
 */
export function turnUntilBelow(
	component: CanvasPart,
	pins: Array<PinGeometry>,
	downKey: string,
): Array<PinGeometry> {
	const upright = (candidate: Array<PinGeometry>): boolean => {
		const down = findPin(candidate, downKey);
		const other = candidate.find(pin => pin !== down);
		return down !== undefined && other !== undefined
			&& Math.abs(down.x - other.x) < SAME_POINT
			&& down.y < other.y;
	};

	if (upright(pins))
		return pins;

	let current = pins;
	for (const rotation of [270, 90, 180, 0]) {
		component.rotateTo(rotation);
		current = component.readPins();
		if (upright(current))
			return current;
	}

	return current;
}

export function standUpright(
	component: CanvasPart,
	pins: Array<PinGeometry>,
	entry: SpecEntry,
): Array<PinGeometry> {
	if (pins.length !== 2)
		return pins;

	// Keyed on the ground pin rather than the power pin: the capacitor and the reset button on
	// an EN node each have one pin to ground and one to a signal, so looking for a power pin
	// finds nothing — yet they belong upright just the same.
	const groundKey = Object.entries(entry.pins ?? {}).find(
		([, net]) => isGroundNet(sanitiseNetName(net ?? '')),
	)?.[0];
	if (!groundKey || !findPin(pins, groundKey))
		return pins;

	return turnUntilBelow(component, pins, groundKey);
}

/** Ref and value stand right of an upright part; how far they reach from its pins. */
export const textReach = (entry: SpecEntry): number => (/^LED/i.test(entry.symbol ?? entry.ref) ? 20 : 13) + (CHAR_WIDTH * Math.max(entry.ref.length, (entry.value ?? '').length));

/** What a long value adds to the usual pitch between upright parts. */
export const textExtra = (entry: SpecEntry): number => Math.max(0, snapUp(textReach(entry) + 12 - BUS_PITCH));

/** See LeadIn. Levels the capacitors with the chip's pin; undefined when they are not a clean run. */
export function planLeadIn(placements: Placed[], rowStart: number, taps: Tap[]): LeadIn | undefined {
	const chip = placements[placements.length - 1];
	const caps = placements.slice(rowStart, -1);
	const net = caps.length ? tailNetOf(caps[0].entry) : undefined;
	if (!net || pinCountOf(chip.entry) <= 2 || caps.some(cap => tailNetOf(cap.entry) !== net || groupOf(cap.entry) !== groupOf(chip.entry)
		|| taps.some(tap => tap.joints.some(joint => joint.owner === cap.designator))))
		return undefined;

	const chipKey = keysOnNet(chip.entry, net).find((key) => {
		const pin = findPin(chip.pins, key);
		return pin !== undefined && outwardOf(pin, chip.box, chip.origin).dx === -1;
	});
	const target = chipKey ? findPin(chip.pins, chipKey) : undefined;
	const tops = caps.map((cap) => {
		const key = keysOnNet(cap.entry, net)[0];
		const pin = findPin(cap.pins, key);
		return pin && outwardOf(pin, cap.box, cap.origin).dy === 1 ? { cap, key, pin } : undefined;
	});
	if (!chipKey || !target || tops.some(top => !top))
		return undefined;

	for (const { cap, pin } of tops as { cap: Placed; pin: PinGeometry }[]) {
		nudge(cap, 0, target.y - TAP_DROP - pin.y);
		cap.reach.up = TAP_DROP;
		cap.stubs.up = 0;
	}
	return { net, chip: chip.designator, chipKey, caps: tops.map(top => ({ part: top!.cap.designator, key: top!.key })) };
}
