import { type FlagKind, type PinGeometry, type PortDirection } from '../types.ts';
import { type Canvas } from './canvas.ts';
import { BUS_DROP, BUS_DROP_COMPACT, BUS_GROUND_STUB, BUS_LEAD_EXTRA, BUS_RISER, BUS_STUB, CHAR_WIDTH, DIVIDER_LABEL, DIVIDER_RISE, FILTER_LABEL, FLAG_EXTENT, GRID, PORT_STUB, RAIL_OUT, SAME_POINT, TAP_DROP } from './constants.ts';
import { type Box, dividerLabelLength, findPin, labelStub, outwardOf, portRotation, reachTowards, snap, snapUp, stubEnd } from './geometry.ts';
import { classifyPin, isGroundNet, isNoConnect, pinCountOf, portDirectionOf, sanitiseNetName } from './nets.ts';
import { type Bootstrap, type Divider, type Filter, type LeadIn, type PullDown, type PullUp, type Tap } from './patterns.ts';
import { type Placed } from './place.ts';

/**
 * Attach a net to a pin: power and ground get a flag at the end of a short stub, everything else
 * carries the net name on the stub itself.
 *
 * Signal pins no longer get a net port. The port symbol is wide and reserves yet more room for its
 * own name, and it buys nothing: the connection is made by name either way, and the name on the
 * wire makes it for the cost of no symbol at all.
 *
 * `labelOnly` is for multi-pin chips, where even power and ground become names. A two-pin part is
 * different: it has a single ground pin, and there the flag is exactly the drawing that belongs.
 */
export function attachNet(canvas: Canvas, 
	pin: PinGeometry,
	net: string,
	outward: { dx: number; dy: number },
	labelOnly: boolean,
	stub: number,
	direction: PortDirection = 'BI',
): boolean {
	const kind = classifyPin(net);
	const end = stubEnd(pin, outward, stub);

	// A two-pin part's sideways power pin: a horizontal stub plus a net port (see PORT_STUB).
	if (kind === 'Power' && !labelOnly && outward.dx !== 0) {
		const wire = canvas.wire([pin.x, pin.y, end.x, end.y]);
		const port = canvas.port(direction, net, end.x, end.y, portRotation(outward.dx, direction));

		return Boolean(wire) && Boolean(port);
	}

	if (!kind || labelOnly) {
		const wire = canvas.wire(
			[pin.x, pin.y, end.x, end.y],
			net,
		);

		// Leftward and downward stubs are only one text long (see reachOf); the name has to move to
		// the far end to stay off the pin (see nameAtStart).
		if (wire && (outward.dx < 0 || outward.dy < 0))
			canvas.nameAt(wire, end.x, end.y);
		// One grid out from the pin, the text ends inside the wire.
		else if (wire)
			canvas.nameAt(wire, pin.x + (outward.dx * GRID), pin.y + (outward.dy * GRID));

		return Boolean(wire);
	}

	if (end.x !== pin.x || end.y !== pin.y)
		// No net name on the wire — the flag at its end already names the net, and repeating it
		// only adds a redundant red label.
		canvas.wire([pin.x, pin.y, end.x, end.y]);

	// Rotation 0 keeps each symbol in its natural orientation — ground down, power up.
	return Boolean(canvas.flag(kind, net, end.x, end.y, 0));
}

export interface NetPin {
	pin: PinGeometry;
	/** The pin's key in the spec. */
	key: string;
	box: Box;
	origin: { x: number; y: number };
	owner: string;
	labelOnly: boolean;
	stub: number;
	/** Direction if drawn as a net port. */
	direction?: PortDirection;
}

/**
 * Decide whether two pins can be joined by one straight wire: same height, both facing
 * horizontally, and pointing at each other.
 */
export function facingPair(a: NetPin, b: NetPin): boolean {
	if (Math.abs(a.pin.y - b.pin.y) > 1)
		return false;

	const outA = outwardOf(a.pin, a.box, a.origin);
	const outB = outwardOf(b.pin, b.box, b.origin);

	if (outA.dy !== 0 || outB.dy !== 0 || outA.dx === 0 || outA.dx !== -outB.dx)
		return false;

	// Each outward direction must point at the other pin, else the two face away.
	return Math.sign(b.pin.x - a.pin.x) === outA.dx;
}

/**
 * Pairs of pins on one net that face each other horizontally with no other component between.
 *
 * Only X-adjacent members of the same row are paired, so a wire never jumps over a third pin
 * of its own net. The extra sweep over the other components' boxes is there because whatever
 * sits in between need not belong to this net at all — looking only at members would miss it.
 */
export function adjacentFacingPairs(members: Array<NetPin>, placements: Array<Placed>): Array<[NetPin, NetPin]> {
	// Sort by row (Y from the top down) and then by X, so members of one row end up adjacent.
	// The old Math.round(Y) bucketing demanded exact equality while facingPair tolerates one
	// unit; a pair half a step apart therefore never reached the same bucket and never paired.
	const sorted = [...members].sort((a, b) =>
		(b.pin.y - a.pin.y) || (a.pin.x - b.pin.x));

	const pairs: Array<[NetPin, NetPin]> = [];

	for (let index = 0; index + 1 < sorted.length; index += 1) {
		const a = sorted[index];
		const b = sorted[index + 1];

		if (!facingPair(a, b) || blocked(a, b, placements))
			continue;

		pairs.push([a, b]);
		index += 1; // both are spoken for
	}

	return pairs;
}

/** Is another component standing between these two pins? */
export function blocked(a: NetPin, b: NetPin, placements: Array<Placed>): boolean {
	const y = a.pin.y;
	const left = Math.min(a.pin.x, b.pin.x);
	const right = Math.max(a.pin.x, b.pin.x);

	return placements.some(({ box, designator }) => {
		// The two pins' own components of course lie between them; they are not obstacles.
		if (designator === a.owner || designator === b.owner)
			return false;

		// A component whose pins could not be read collapses to a point, and a point that lands
		// in between would veto a perfectly good pair for no reason.
		if (box.minX === box.maxX && box.minY === box.maxY)
			return false;

		return box.minX > left && box.maxX < right && box.minY <= y && box.maxY >= y;
	});
}

/**
 * Draw one junction run: a segment between each pair of neighbouring joints, with the name on the
 * first segment that is actually created.
 *
 * The name is always written once, even when every pin of the net sits on this junction. Net names
 * are global across pages and a spec file cannot see the other pages: under a "no pins elsewhere
 * on this page, no name" rule, a net whose pins all hang on one junction becomes an unnamed wire,
 * gets an automatic $1N… name, and is silently cut off from same-named pins on other pages. If the
 * first segment is refused, the name moves on to the next for the same reason.
 */
export function wireTap(canvas: Canvas, 
	tap: Tap,
	members: Array<NetPin>,
	placements: Array<Placed>,
	wired: Set<NetPin>,
	problems: Array<string>,
): number {
	const found = tap.joints.map(joint => members.find(member => member.owner === joint.owner && member.key === joint.key));
	const points = found.filter((member): member is NetPin => member !== undefined);

	if (points.length !== found.length)
		return 0;

	// The block may have been shifted since the junction was registered, so check once more.
	const y = points[0].pin.y;
	// A tail has no right-hand part: everything after the first joint is a capacitor.
	const isShunt = (index: number): boolean => index > 0 && (tap.tail !== undefined || index < points.length - 1);

	for (const [index, point] of points.entries()) {
		if (Math.abs(point.pin.y - (y - (isShunt(index) ? TAP_DROP : 0))) >= 0.001)
			return 0;
		if (index > 0 && (point.pin.x <= points[index - 1].pin.x || blocked(points[index - 1], point, placements)))
			return 0;
	}

	// A power rail tail carries no name on the wire: the port at its end names it.
	let nameOwed = tap.tail === undefined;
	const drawn: Array<boolean> = [];

	for (let index = 0; index + 1 < points.length; index += 1) {
		const wire = canvas.wire(
			[points[index].pin.x, y, points[index + 1].pin.x, y],
			nameOwed ? tap.net : undefined,
		);

		drawn.push(Boolean(wire));

		if (wire)
			nameOwed = false;
		else
			problems.push(`${tap.net}: junction wire ${points[index].owner}-${points[index + 1].owner} refused`);
	}

	const dropped: Array<boolean> = points.map(() => true);

	for (const [index, point] of points.entries()) {
		if (!isShunt(index))
			continue;

		const x = point.pin.x;
		const wire = canvas.wire([x, y, x, point.pin.y]);
		dropped[index] = Boolean(wire);

		if (!wire)
			problems.push(`${tap.net}: junction drop to ${point.owner} refused`);
	}

	// The tail runs on past the last capacitor and ends in a port, so the last node is a three-way
	// meeting too and gets its dot.
	if (tap.tail) {
		const lastX = points[points.length - 1].pin.x;
		const endX = lastX + tap.tail.extend;
		const run = canvas.wire([lastX, y, endX, y]);
		const port = run
			? canvas.port(tap.tail.direction, tap.net, endX, y, portRotation(1, tap.tail.direction))
			: undefined;

		drawn.push(Boolean(run));

		if (!run || !port)
			problems.push(`${tap.net}: rail tail port refused`);
	}

	let joined = 0;

	for (const [index, point] of points.entries()) {
		if ((drawn[index - 1] || drawn[index]) && dropped[index]) {
			wired.add(point);
			joined += 1;
		}
	}

	return joined;
}

/**
 * The wiring pass: group by net, join adjacent facing pins with a wire, and let the rest
 * connect by name.
 *
 * Power and ground keep one flag per pin: that is the conventional drawing, and ground touches
 * nearly everything, so pairing it would only string long wires between unrelated parts.
 */
/**
 * Line up the ground symbols of every shunt hanging from one wire height: all at the lowest.
 *
 * Shunts differ in height — an electrolytic is taller than a chip capacitor — so equal stubs
 * leave the ground symbols staggered. The reference drawing put the grounds of D1 and
 * all three capacitors on one line.
 */
export function alignShuntGrounds(placements: Array<Placed>, taps: Array<Tap>): void {
	const lines = new Map<number, Array<{ placed: Placed; pin: PinGeometry }>>();

	for (const tap of taps) {
		const joints = tap.joints.map(joint => placements.find(p => p.designator === joint.owner));
		const head = joints[0] ? findPin(joints[0].pins, tap.joints[0].key) : undefined;
		if (!head)
			continue;

		const line = Math.round(head.y);
		const shunts = tap.tail ? joints.slice(1) : joints.slice(1, -1);

		for (const placed of shunts) {
			if (!placed)
				continue;

			const ground = Object.entries(placed.entry.pins ?? {})
				.filter(([, raw]) => isGroundNet(sanitiseNetName(raw ?? '')))
				.map(([key]) => findPin(placed.pins, key))
				.find(pin => pin !== undefined && outwardOf(pin, placed.box, placed.origin).dy === -1);

			if (ground)
				lines.set(line, [...(lines.get(line) ?? []), { placed, pin: ground }]);
		}
	}

	for (const members of lines.values()) {
		const lowest = Math.min(...members.map(member => member.pin.y));
		// Pin lengths differ (D1's is longer than a capacitor's), so one shared base length is used.
		const unit = snapUp(Math.max(10, ...members.map(member => member.pin.length)));

		for (const { placed, pin } of members) {
			const stub = snap(pin.y - lowest) + unit;
			placed.stubs.down = stub;
			placed.reach.down = Math.max(placed.reach.down, stub + FLAG_EXTENT);
		}
	}
}

/**
 * Draw an upright divider (see Divider): upper resistor's lower pin → node → lower resistor's
 * upper pin, a named stub from the node to the left; the rail pin rises DIVIDER_RISE and turns
 * left into a port. Returns the "designator:key" pairs it connected.
 */
export function wireDividers(canvas: Canvas, 
	placements: Array<Placed>,
	dividers: Array<Divider>,
	problems: Array<string>,
): Set<string> {
	const done = new Set<string>();

	for (const divider of dividers) {
		const top = placements.find(placed => placed.designator === divider.top);
		const bottom = placements.find(placed => placed.designator === divider.bottom);
		const upper = top ? findPin(top.pins, divider.topNodeKey) : undefined;
		const lower = bottom ? findPin(bottom.pins, divider.bottomNodeKey) : undefined;
		const rail = top ? findPin(top.pins, divider.topRailKey) : undefined;

		if (!top || !bottom || !upper || !lower || !rail) {
			problems.push(`${divider.node}: divider ${divider.top}-${divider.bottom} lost its pins`);
			continue;
		}

		// The block may have moved since registration, so work from the pins as read now.
		const x = upper.x;
		const nodeY = snap((upper.y + lower.y) / 2);

		if (Math.abs(lower.x - x) >= 0.001) {
			problems.push(`${divider.node}: divider ${divider.top}-${divider.bottom} not aligned, labelled instead`);
			continue;
		}

		const down = canvas.wire([x, upper.y, x, nodeY]);
		const up = canvas.wire([x, lower.y, x, nodeY]);
		// The node name is always written: net names cross pages, and this is how it reaches the gate.
		// Capacitors hanging on the node: the wire runs on in segments (three ends per joint for the
		// dot), and the name goes past the last one.
		let labelX = x;
		let hung = true;
		for (const extra of divider.extras) {
			const part = placements.find(placed => placed.designator === extra.part);
			const pin = part ? findPin(part.pins, extra.nodeKey) : undefined;
			if (!pin) {
				hung = false;
				continue;
			}
			const ex = pin.x;
			const run = canvas.wire([labelX, nodeY, ex, nodeY]);
			const drop = canvas.wire([ex, pin.y, ex, nodeY]);
			if (run && drop)
				done.add(`${extra.part}:${extra.nodeKey}`);
			else
				hung = false;
			labelX = ex;
		}
		if (!hung)
			problems.push(`${divider.node}: capacitor on divider node refused`);
		const next = divider.series ? placements.find(placed => placed.designator === divider.series!.part) : undefined;
		const nextPin = next ? findPin(next.pins, divider.series!.nodeKey) : undefined;
		const joins = nextPin !== undefined && Math.abs(nextPin.y - nodeY) < 0.001 && nextPin.x > labelX
			&& outwardOf(nextPin, next!.box, next!.origin).dx === -1;
		const named = canvas.wire([labelX, nodeY, joins ? nextPin.x : labelX + dividerLabelLength(divider.node), nodeY], divider.node);
		canvas.nameAt(named, labelX + GRID, nodeY);
		if (joins)
			done.add(`${divider.series!.part}:${divider.series!.nodeKey}`);

		if (down && up && named) {
			done.add(`${divider.top}:${divider.topNodeKey}`);
			done.add(`${divider.bottom}:${divider.bottomNodeKey}`);
		}
		else {
			problems.push(`${divider.node}: divider wire refused`);
		}

		const railNet = sanitiseNetName(top.entry.pins?.[divider.topRailKey] ?? '');
		const direction = portDirectionOf(top.entry, divider.topRailKey);
		const riseY = rail.y + DIVIDER_RISE;
		const portX = rail.x - PORT_STUB;
		const riseUp = canvas.wire([rail.x, rail.y, rail.x, riseY]);
		const rise = riseUp && canvas.wire([rail.x, riseY, portX, riseY]);
		const port = rise
			? canvas.port(direction, railNet, portX, riseY, portRotation(-1, direction))
			: undefined;

		if (rise && port)
			done.add(`${divider.top}:${divider.topRailKey}`);
		else
			problems.push(`${railNet}: divider port refused`);

		const groundKey = Object.entries(bottom.entry.pins ?? {})
			.find(([, raw]) => isGroundNet(sanitiseNetName(raw ?? '')))?.[0];
		const groundPin = groundKey ? findPin(bottom.pins, groundKey) : undefined;
		const groundNet = groundKey ? sanitiseNetName(bottom.entry.pins?.[groundKey] ?? '') : '';
		const groundKind = classifyPin(groundNet);

		// Ground flags in one row: the lowest ground pin among the lower part and the node capacitors.
		const grounds: Array<{ part: Placed; key: string }> = [];
		if (groundKey && groundPin && groundKind)
			grounds.push({ part: bottom, key: groundKey });
		for (const extra of divider.extras) {
			const part = placements.find(placed => placed.designator === extra.part);
			const key = part ? Object.entries(part.entry.pins ?? {}).find(([, raw]) => isGroundNet(sanitiseNetName(raw ?? '')))?.[0] : undefined;
			if (part && key)
				grounds.push({ part, key });
		}
		const groundPins = grounds.map(ground => findPin(ground.part.pins, ground.key));
		const groundYs = groundPins.filter((pin): pin is PinGeometry => pin !== undefined).map(pin => pin.y);
		const groundY = groundYs.length > 0 ? Math.min(...groundYs) : 0;

		for (let i = 0; i < grounds.length; i++) {
			const pin = groundPins[i];
			const net = sanitiseNetName(grounds[i].part.entry.pins?.[grounds[i].key] ?? '');
			const kind = classifyPin(net);
			if (!pin || !kind)
				continue;
			const gx = pin.x;
			const lead = pin.y - groundY > SAME_POINT
				? canvas.wire([gx, pin.y, gx, groundY])
				: true;
			if (lead && canvas.flag(kind, net, gx, groundY, 0))
				done.add(`${grounds[i].part.designator}:${grounds[i].key}`);
		}
	}

	return done;
}

/**
 * Draw a bootstrap part (see Bootstrap): chip SW pin → node → next part in one straight line; from
 * the node, down and left to the capacitor. The node sits midway between the two pins. Returns the
 * "designator:key" pairs it connected.
 */
export function wireBootstraps(canvas: Canvas, 
	placements: Array<Placed>,
	bootstraps: Array<Bootstrap>,
	problems: Array<string>,
): Set<string> {
	const done = new Set<string>();

	for (const strap of bootstraps) {
		const ic = placements.find(placed => placed.designator === strap.ic);
		const part = placements.find(placed => placed.designator === strap.part);
		const next = placements.find(placed => placed.designator === strap.next);
		const a = ic ? findPin(ic.pins, strap.icKey) : undefined;
		const b = next ? findPin(next.pins, strap.nextKey) : undefined;
		const c = part ? findPin(part.pins, strap.partKey) : undefined;

		// Work from the pins as read now (the block may have moved). Both ends must be level and the
		// node right of the capacitor; otherwise fall back to joining by name.
		if (!a || !b || !c || Math.abs(a.y - b.y) >= 0.001 || b.x <= a.x) {
			problems.push(`${strap.net}: bootstrap ${strap.part} not aligned, labelled instead`);
			continue;
		}

		const y = a.y;
		const nodeX = Math.min(
			snap(a.x + labelStub(strap.net, true)),
			snap(b.x - (GRID * 2)),
		);

		if (nodeX <= c.x) {
			problems.push(`${strap.net}: bootstrap ${strap.part} not aligned, labelled instead`);
			continue;
		}

		// The name goes on the chip-side segment: nets cross pages, and it tells the reader this is SW.
		const left = canvas.wire([a.x, y, nodeX, y], strap.net);
		const right = canvas.wire([nodeX, y, b.x, y]);
		const down = canvas.wire([nodeX, y, nodeX, c.y]);
		const across = down && canvas.wire([nodeX, c.y, c.x, c.y]);

		if (left && right && down && across) {
			done.add(`${strap.ic}:${strap.icKey}`);
			done.add(`${strap.next}:${strap.nextKey}`);
			done.add(`${strap.part}:${strap.partKey}`);
		}
		else {
			problems.push(`${strap.net}: bootstrap wire refused`);
		}
	}

	return done;
}

/**
 * Draw a rail bus (see PullUp and BUS_DROP): one port, one horizontal wire, a drop into each part;
 * a pull-up's node name stands at its lower stub's far end, a decoupler's lower pin takes ground.
 */
export function wirePullUps(canvas: Canvas, 
	placements: Array<Placed>,
	pullUps: Array<PullUp>,
	problems: Array<string>,
): Set<string> {
	const done = new Set<string>();
	// A bus breaks where its members wrap: one bus means one height, left to right. Drawn across a
	// wrap, the drops run straight up through the row above — on the decoupling page the 3V3 group
	// folded onto a second row and shorted four rails together.
	const buses: Array<Array<PullUp>> = [];
	let previous: { y: number; x: number } | undefined;
	for (const member of pullUps) {
		const part = placements.find(placed => placed.designator === member.part);
		const pin = part ? findPin(part.pins, member.railKey) : undefined;
		const here = pin ? { y: pin.y, x: pin.x } : undefined;
		const wrapped = !here || !previous || Math.abs(here.y - previous.y) > SAME_POINT || here.x <= previous.x;
		if (member.busStart || buses.length === 0 || wrapped)
			buses.push([member]);
		else
			buses[buses.length - 1].push(member);
		previous = here;
	}

	for (const bus of buses) {
		const parts = bus.map(member => placements.find(placed => placed.designator === member.part));
		const rails = bus.map((member, i) => {
			const part = parts[i];
			return part ? findPin(part.pins, member.railKey) : undefined;
		});
		if (rails.some(pin => !pin)) {
			problems.push(`${bus[0].rail}: rail bus lost its pins`);
			continue;
		}
		const pins = rails as Array<PinGeometry>;
		const compact = bus[0].compact;
		const busY = Math.max(...pins.map(pin => pin.y)) + (compact ? BUS_DROP_COMPACT : BUS_DROP);
		const head = bus.find((member, i) => parts[i]?.entry.ports?.[member.railKey] !== undefined) ?? bus[0];
		const headPart = parts[bus.indexOf(head)];
		const direction = headPart ? portDirectionOf(headPart.entry, head.railKey) : 'BI';
		const portX = pins[0].x - BUS_STUB;

		let ok: boolean;
		if (compact) {
			// The port rises above the bus and steps one grid right, body to the right: no room taken on the left.
			const x0 = pins[0].x;
			const riseY = busY + BUS_RISER;
			ok = Boolean(canvas.wire([x0, busY, x0, riseY]))
				&& Boolean(canvas.wire([x0, riseY, x0 + BUS_STUB, riseY]))
				&& Boolean(canvas.port(direction, bus[0].rail, x0 + BUS_STUB, riseY, portRotation(1, direction)));
		}
		else {
			ok = Boolean(canvas.wire([portX, busY, pins[0].x, busY]))
				&& Boolean(canvas.port(direction, bus[0].rail, portX, busY, portRotation(-1, direction)));
		}
		for (let i = 0; i < pins.length; i++) {
			const x = pins[i].x;
			if (i > 0)
				ok = Boolean(canvas.wire([pins[i - 1].x, busY, x, busY])) && ok;
			const dropped = Boolean(canvas.wire([x, pins[i].y, x, busY]));
			if (dropped && ok)
				done.add(`${bus[i].part}:${bus[i].railKey}`);
			ok = dropped && ok;
		}
		if (!ok)
			problems.push(`${bus[0].rail}: rail bus wire refused`);

		// Ground flags in one row, taken from the lowest decoupler pin on this bus (a 10µF is longer than a 100nF).
		const lowerPins = bus.map((member, i) => (parts[i] ? findPin(parts[i]!.pins, member.nodeKey) : undefined));
		const decapYs = lowerPins.filter((pin, i) => pin && bus[i].kind === 'decap').map(pin => pin!.y);
		const groundY = decapYs.length > 0 ? Math.min(...decapYs) - (compact ? 0 : BUS_GROUND_STUB) : 0;

		for (let i = 0; i < bus.length; i++) {
			const member = bus[i];
			const lower = lowerPins[i];
			if (!lower)
				continue;
			const x = lower.x;
			const y = lower.y;
			if (member.kind === 'pull') {
				const endY = y - snap(labelStub(member.node, false) + BUS_LEAD_EXTRA);
				const wire = canvas.wire([x, y, x, endY], member.node);
				if (wire) {
					done.add(`${member.part}:${member.nodeKey}`);
					canvas.nameAt(wire, x, endY);
				}
				else {
					problems.push(`${member.node}: pull-up wire refused`);
				}
			}
			else {
				const kind = classifyPin(member.node);
				const endY = groundY;
				const lead = y - endY > SAME_POINT ? canvas.wire([x, y, x, endY]) : true;
				if (kind && lead
					&& canvas.flag(kind, member.node, x, endY, 0)) {
					done.add(`${member.part}:${member.nodeKey}`);
				}
				else {
					problems.push(`${member.node}: decoupler ground refused`);
				}
			}
		}
	}

	return done;
}

/**
 * Draw an upright pull-down (see PullDown): the ground flag on the lower pin, the upper pin leads
 * upwards with the name standing on it, starting by the pin.
 */
export function wirePullDowns(canvas: Canvas, 
	placements: Array<Placed>,
	pullDowns: Array<PullDown>,
	problems: Array<string>,
): Set<string> {
	const done = new Set<string>();
	for (const pull of pullDowns) {
		const part = placements.find(placed => placed.designator === pull.part);
		const node = part ? findPin(part.pins, pull.nodeKey) : undefined;
		const ground = part ? findPin(part.pins, pull.groundKey) : undefined;
		if (!part || !node || !ground) {
			problems.push(`${pull.node}: pull-down ${pull.part} lost its pins`);
			continue;
		}
		const groundNet = sanitiseNetName(part.entry.pins?.[pull.groundKey] ?? '');
		const kind = classifyPin(groundNet);
		if (kind && canvas.flag(kind, groundNet, ground.x, ground.y, 0))
			done.add(`${pull.part}:${pull.groundKey}`);

		const x = node.x;
		const y = node.y;
		const topY = y + snap(labelStub(pull.node, false) + BUS_LEAD_EXTRA);
		const wire = canvas.wire([x, y, x, topY], pull.node);
		if (wire) {
			done.add(`${pull.part}:${pull.nodeKey}`);
			canvas.nameAt(wire, x, y + GRID);
		}
		else {
			problems.push(`${pull.node}: pull-down wire refused`);
		}
	}
	return done;
}

/**
 * Draw a horizontal supply filter (see Filter).
 */
export function wireFilters(canvas: Canvas, 
	placements: Array<Placed>,
	filters: Array<Filter>,
	problems: Array<string>,
	crossPageNets: Set<string>,
): Set<string> {
	const done = new Set<string>();

	for (const filter of filters) {
		const head = placements.find(placed => placed.designator === filter.part);
		const inPin = head ? findPin(head.pins, filter.railKey) : undefined;
		const outPin = head ? findPin(head.pins, filter.nodeKey) : undefined;
		if (!head || !inPin || !outPin) {
			problems.push(`${filter.node}: filter ${filter.part} lost its pins`);
			continue;
		}
		const y = outPin.y;

		const lead = Math.max(DIVIDER_LABEL, snapUp(CHAR_WIDTH * filter.rail.length));
		const inX = inPin.x;
		const railWire = canvas.wire([inX - lead, inPin.y, inX, inPin.y], filter.rail);
		if (railWire) {
			done.add(`${filter.part}:${filter.railKey}`);
			canvas.nameAt(railWire, inX - lead, inPin.y);
		}
		else {
			problems.push(`${filter.rail}: filter lead refused`);
		}

		// Right pin: in segments to each capacitor (three ends per joint for the dot), the name past the last.
		let x = outPin.x;
		let hung = true;
		const grounds: Array<{ part: Placed; key: string; pin: PinGeometry }> = [];
		for (const cap of filter.caps) {
			const part = placements.find(placed => placed.designator === cap.part);
			const top = part ? findPin(part.pins, cap.nodeKey) : undefined;
			const groundKey = part ? Object.entries(part.entry.pins ?? {}).find(([, raw]) => isGroundNet(sanitiseNetName(raw ?? '')))?.[0] : undefined;
			const ground = part && groundKey ? findPin(part.pins, groundKey) : undefined;
			if (!part || !top) {
				hung = false;
				continue;
			}
			const cx = top.x;
			const run = canvas.wire([x, y, cx, y]);
			const drop = canvas.wire([cx, top.y, cx, y]);
			if (run && drop)
				done.add(`${cap.part}:${cap.nodeKey}`);
			else
				hung = false;
			if (groundKey && ground)
				grounds.push({ part, key: groundKey, pin: ground });
			x = cx;
		}
		if (!hung)
			problems.push(`${filter.node}: filter capacitor refused`);

		// A node nobody else uses, such as a damped capacitor's, needs no name and no wire leading on.
		const members = placements.flatMap(({ entry }) => Object.values(entry.pins ?? {})).filter(raw => sanitiseNetName(raw ?? '') === filter.node).length;
		const closed = hung && members === filter.caps.length + 1 && !crossPageNets.has(filter.node);
		const named = closed ? undefined : canvas.wire([x, y, x + FILTER_LABEL, y], filter.node);
		if (closed) {
			done.add(`${filter.part}:${filter.nodeKey}`);
		}
		else if (named) {
			done.add(`${filter.part}:${filter.nodeKey}`);
			canvas.nameAt(named, x + GRID, y);
		}
		else {
			problems.push(`${filter.node}: filter label refused`);
		}

		// Ground flags right on the lowest pin; a shorter capacitor gets a short lead.
		const groundY = grounds.length > 0 ? Math.min(...grounds.map(g => g.pin.y)) : 0;
		for (const g of grounds) {
			const net = sanitiseNetName(g.part.entry.pins?.[g.key] ?? '');
			const kind = classifyPin(net);
			if (!kind)
				continue;
			const gx = g.pin.x;
			const leadOk = g.pin.y - groundY > SAME_POINT
				? canvas.wire([gx, g.pin.y, gx, groundY])
				: true;
			if (leadOk && canvas.flag(kind, net, gx, groundY, 0))
				done.add(`${g.part.designator}:${g.key}`);
		}
	}

	return done;
}

/** Whether a chip's pin faces the way its rail's symbol points: power up, ground down. */
export const facesItsSymbol = (kind: FlagKind | null, outward: { dy: number }): boolean =>
	kind !== null && outward.dy === (kind === 'Power' ? 1 : -1);

/**
 * Chip pins on power or ground that point up or down get the symbol itself; neighbouring pins on
 * one net are tied together beside the chip and named once. A module with 22 ground pins would
 * otherwise repeat the word 22 times.
 */
const same = (a: number, b: number): boolean => Math.abs(a - b) < 0.001;

function tieChipPins(canvas: Canvas, members: NetPin[], net: string, placements: Placed[], wired: Set<NetPin>): number {
	const kind = classifyPin(net);
	const before = wired.size;
	const sides = new Map<string, NetPin[]>();
	for (const member of members) {
		const { dx, dy } = outwardOf(member.pin, member.box, member.origin);
		const id = `${member.owner} ${dx} ${dy}`;
		sides.set(id, [...(sides.get(id) ?? []), member]);
	}

	for (const side of sides.values()) {
		const { owner, box, origin } = side[0];
		const outward = outwardOf(side[0].pin, box, origin);
		const along = (pin: PinGeometry): number => (outward.dx ? -pin.y : pin.x);
		const all = (placements.find(placed => placed.designator === owner)?.pins ?? []).filter((pin) => {
			const other = outwardOf(pin, box, origin);
			return other.dx === outward.dx && other.dy === outward.dy;
		}).sort((a, b) => along(a) - along(b));
		const place = (member: NetPin): number => all.findIndex(pin => pin.number === member.pin.number);

		// A pin that is wired already can only be joined where its wire runs straight out past the rail.
		const canJoin = (member: NetPin): boolean => !wired.has(member) || (outward.dx !== 0 && canvas.wires.some(({ line }) => {
			const [x1, y1, x2, y2] = line;
			const far = same(x1, member.pin.x) && same(y1, member.pin.y) ? x2 : same(x2, member.pin.x) && same(y2, member.pin.y) ? x1 : undefined;
			return line.length === 4 && y1 === y2 && far !== undefined && (far - member.pin.x) * outward.dx >= RAIL_OUT;
		}));
		const runs: NetPin[][] = [];
		for (const member of side.sort((a, b) => along(a.pin) - along(b.pin))) {
			const last = runs[runs.length - 1];
			if (last && place(member) === place(last[last.length - 1]) + 1 && canJoin(member) && canJoin(last[last.length - 1]))
				last.push(member);
			else
				runs.push([member]);
		}

		for (const run of runs) {
			const symbol = facesItsSymbol(kind, outward);
			if (run.every(member => wired.has(member)) || (run.length < 2 && !symbol))
				continue;

			const ends = run.map(({ pin }) => stubEnd(pin, outward, RAIL_OUT));
			const joined = run.some(member => wired.has(member));
			run.forEach((member, i) => {
				if (!wired.has(member))
					canvas.wire([member.pin.x, member.pin.y, ends[i].x, ends[i].y]);
			});
			const first = ends[0];
			const last = ends[ends.length - 1];
			// A rail along the top or bottom is split where its symbol stands, so the join gets a dot.
			const middle = { x: snap((first.x + last.x) / 2), y: first.y };
			const stops = symbol && !ends.some(end => end.x === middle.x)
				? [...ends, middle].sort((a, b) => a.x - b.x)
				: ends;
			for (let i = 0; i + 1 < stops.length; i += 1)
				canvas.wire([stops[i].x, stops[i].y, stops[i + 1].x, stops[i + 1].y]);

			if (joined) {
				// The wire that already leaves one of these pins names them all.
			}
			else if (symbol) {
				canvas.flag(kind!, net, middle.x, middle.y);
			}
			else if (kind && kind !== 'Power' && place(run[run.length - 1]) === all.length - 1) {
				canvas.wire([last.x, last.y, last.x, last.y - RAIL_OUT]);
				canvas.flag(kind, net, last.x, last.y - RAIL_OUT);
			}
			else if (kind === 'Power' && place(run[0]) === 0) {
				canvas.wire([first.x, first.y, first.x, first.y + RAIL_OUT]);
				canvas.flag(kind, net, first.x, first.y + RAIL_OUT);
			}
			else {
				const end = stubEnd({ ...run[0].pin, ...first }, outward, run[0].stub);
				const wire = canvas.wire([first.x, first.y, end.x, end.y], net);
				if (outward.dx < 0 || outward.dy < 0)
					canvas.nameAt(wire, end.x, end.y);
				else
					canvas.nameAt(wire, first.x + (outward.dx * GRID), first.y + (outward.dy * GRID));
			}
			run.forEach(member => wired.add(member));
		}
	}

	return wired.size - before;
}

/** Draw a lead-in (see LeadIn): port, wire, a drop into each capacitor, and on into the chip. */
function wireLeadIns(canvas: Canvas, placements: Placed[], leadIns: LeadIn[]): string[] {
	const pinOf = (part: string, key: string): PinGeometry => findPin(placements.find(placed => placed.designator === part)!.pins, key)!;

	return leadIns.flatMap(({ net, caps, chip, chipKey }) => {
		const target = pinOf(chip, chipKey);
		const tops = caps.map(cap => pinOf(cap.part, cap.key));
		const y = target.y;
		const direction = portDirectionOf(placements.find(placed => placed.designator === chip)!.entry, chipKey);
		const stops = [tops[0].x - PORT_STUB, ...tops.map(top => top.x), target.x];

		canvas.port(direction, net, stops[0], y, portRotation(-1, direction));
		for (let i = 0; i + 1 < stops.length; i += 1)
			canvas.wire([stops[i], y, stops[i + 1], y]);
		for (const top of tops)
			canvas.wire([top.x, y, top.x, top.y]);
		return [`${chip}:${chipKey}`, ...caps.map(cap => `${cap.part}:${cap.key}`)];
	});
}

export function wireUp(canvas: Canvas, 
	placements: Array<Placed>,
	taps: Array<Tap>,
	dividers: Array<Divider>,
	bootstraps: Array<Bootstrap>,
	pullUps: Array<PullUp>,
	filters: Array<Filter>,
	pullDowns: Array<PullDown>,
	leadIns: Array<LeadIn>,
	problems: Array<string>,
	crossPageNets: Set<string>,
): number {
	const byNet = new Map<string, Array<NetPin>>();

	alignShuntGrounds(placements, taps);
	const dividerDone = wireDividers(canvas, placements, dividers, problems);
	for (const key of wireFilters(canvas, placements, filters, problems, crossPageNets))
		dividerDone.add(key);
	for (const key of wirePullDowns(canvas, placements, pullDowns, problems))
		dividerDone.add(key);
	for (const key of wirePullUps(canvas, placements, pullUps, problems))
		dividerDone.add(key);
	for (const key of wireBootstraps(canvas, placements, bootstraps, problems))
		dividerDone.add(key);
	for (const key of wireLeadIns(canvas, placements, leadIns))
		dividerDone.add(key);
	let connected = dividerDone.size;

	for (const placement of placements) {
		for (const [key, rawNet] of Object.entries(placement.entry.pins ?? {})) {
			const net = sanitiseNetName(rawNet ?? '');
			if (!net || isNoConnect(net))
				continue;

			const pin = findPin(placement.pins, key);

			if (!pin) {
				problems.push(`${placement.designator}: no pin "${key}"`);
				continue;
			}

			byNet.set(net, [...(byNet.get(net) ?? []), {
				pin,
				key,
				box: placement.box,
				origin: placement.origin,
				owner: placement.designator,
				labelOnly: pinCountOf(placement.entry) > 2,
				stub: reachTowards(outwardOf(pin, placement.box, placement.origin), placement.stubs),
				direction: portDirectionOf(placement.entry, key),
			}]);
		}
	}

	for (const [net, members] of byNet) {
		const kind = classifyPin(net);
		const wired = new Set<NetPin>();

		// Junction runs go first; the pins they use take no further part in pairing.
		for (const tap of taps) {
			if (tap.net === net)
				connected += wireTap(canvas, tap, members, placements, wired, problems);
		}

		// A power or ground net with exactly two pins becomes one wire with a flag at its
		// midpoint; an LDO's +5V rail is the usual case.
		const pairs = kind && members.length !== 2
			? []
			: adjacentFacingPairs(members.filter(member => !wired.has(member) && !dividerDone.has(`${member.owner}:${member.key}`)), placements);

		for (const [a, b] of pairs) {
			const y = a.pin.y;
			const ax = a.pin.x;
			const bx = b.pin.x;

			// With only these two pins on the net, leave the wire unnamed: the wire *is* the
			// whole connection and a name would be read by nobody. If the net reaches further,
			// the name has to be there — it is how those other pins join in, on this page or another.
			canvas.wire(
				[ax, y, bx, y],
				kind || (members.length === 2 && !crossPageNets.has(net)) ? undefined : net,
			);

			if (kind)
				canvas.flag(kind, net, snap((ax + bx) / 2), y, 0);

			wired.add(a);
			wired.add(b);
			connected += 2;
		}

		for (const member of members) {
			if (dividerDone.has(`${member.owner}:${member.key}`))
				wired.add(member);
		}
		connected += tieChipPins(canvas, members.filter(member => member.labelOnly), net, placements, wired);

		for (const member of members) {
			if (wired.has(member) || dividerDone.has(`${member.owner}:${member.key}`))
				continue;

			const outward = outwardOf(member.pin, member.box, member.origin);

			if (attachNet(canvas, member.pin, net, outward, member.labelOnly, member.stub, member.direction))
				connected += 1;
		}
	}

	return connected;
}
