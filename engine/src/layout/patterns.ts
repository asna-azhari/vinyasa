import { type PinGeometry, type PortDirection, type SpecEntry } from '../types.ts';
import { classifyPin, groupOf, isDecoupler, isGroundNet, isGroundShunt, keysOnNet, netsOf, pinCountOf, sanitiseNetName } from './nets.ts';
import { type Placed } from './place.ts';

/** Horizontal filter: series part's right pin to the first capacitor. */
/**
 * With isolated pull-ups it lines up in one row at BUS_PITCH each instead of taking a whole row
 * apiece.
 */
export interface PullDown {
	part: string;
	nodeKey: string;
	groundKey: string;
	node: string;
}

/**
 * A junction run: one horizontal wire from a part on the left to a part on the right, with one or
 * more upright shunts hanging from it.
 *
 * Drawn as one wire with a junction, the name is written once.
 */
export interface Tap {
	net: string;
	/** The joints from left to right. */
	joints: Array<{ owner: string; key: string }>;
	/**
	 * A power rail "tail": no right-hand part; past the last decoupler the wire runs on by
	 * `extend` and ends in a net port.
	 *
	 * An extension, not an end coordinate: after registration the whole block may still be moved
	 * by finishGroup, and an absolute coordinate goes stale: the wire then runs back to the old
	 * spot, across whatever now sits there, and shorts it.
	 */
	tail?: { extend: number; direction: PortDirection };
}

export interface TapPlan {
	net: string;
	left: Placed;
	leftKey: string;
	shunts: Array<{ placed: Placed; key: string }>;
	/** The right-hand part's joint pin, before it has moved. */
	rightPin: PinGeometry;
	rightKey: string;
	leftGap: number;
	rightGap: number;
}

/**
 * A part that can hang from a junction: two pins, one on ground, the other on a signal net, and
 * no rotation fixed by the spec. Returns that signal net.
 *
 * Power nets do not qualify. Decoupling capacitors keep their own power flags, which is the
 * conventional drawing, and a rail has far too many members to run as a single wire.
 */
export function tapNetOf(entry: SpecEntry): string | undefined {
	if (entry.rotation !== undefined || pinCountOf(entry) !== 2 || !isGroundShunt(entry))
		return undefined;

	const net = netsOf(entry).find(candidate => !isGroundNet(candidate));

	return net && !classifyPin(net) ? net : undefined;
}

/**
 * A decoupler that can hang on a power rail tail: two pins, one on a power rail and one on
 * ground, no rotation fixed by the spec. Returns that power net.
 */
export function tailNetOf(entry: SpecEntry): string | undefined {
	if (entry.rotation !== undefined || pinCountOf(entry) !== 2 || !isDecoupler(entry))
		return undefined;

	return netsOf(entry).find(candidate => classifyPin(candidate) === 'Power');
}

/**
 * An upright divider: the upper resistor bridges a rail and the node, the lower one the node and
 * ground, stacked in one column with the node's name led out to the left from between them.
 *
 * One node pulled up to the rail and down to ground reads as a divider at a glance; laid flat in a
 * row, the two resistors left the reader to assemble it.
 */
export interface Divider {
	top: string;
	bottom: string;
	node: string;
	topNodeKey: string;
	topRailKey: string;
	bottomNodeKey: string;
	/**
	 * The first acts as the lower resistor, the rest hang upright under the node wire, and the
	 * name moves past the last one.
	 */
	extras: Array<{ part: string; nodeKey: string }>;
	/** A part in series after the divider: the node wire runs straight into it. */
	series?: { part: string; nodeKey: string };
}

/**
 * It differs from an upright divider only in whether the lower part is a capacitor (designator
 * starting with C): a resistor divider like R6/R7 still stands.
 */
export interface Filter {
	part: string;
	railKey: string;
	nodeKey: string;
	rail: string;
	node: string;
	caps: Array<{ part: string; nodeKey: string }>;
}

/** What may hang from a pull-up's node: a capacitor, or a button. */
export function hangsFromNode(entry: SpecEntry | undefined): boolean {
	return /^(?:C|SW)\d/i.test(entry?.ref ?? '');
}

/** A two-pin series part: rail in, signal out. */
export function filterOf(entry: SpecEntry, follower: SpecEntry | undefined): Omit<Filter, 'part' | 'caps'> | undefined {
	if (entry.rotation !== undefined || pinCountOf(entry) !== 2 || !hangsFromNode(follower))
		return undefined;
	const pins = Object.entries(entry.pins ?? {}).map(([key, raw]) => ({ key, net: sanitiseNetName(raw ?? '') }));
	const rail = pins.find(pin => classifyPin(pin.net) === 'Power');
	const node = pins.find(pin => pin !== rail && pin.net !== '' && !classifyPin(pin.net) && !isGroundNet(pin.net));
	if (!rail || !node || !isNodeShunt(follower, node.net) || follower?.group !== entry.group)
		return undefined;
	return { railKey: rail.key, nodeKey: node.key, rail: rail.net, node: node.net };
}

/** Two pins, one on node and one on ground, no fixed rotation. */
export function isNodeShunt(entry: SpecEntry | undefined, node: string): boolean {
	return entry !== undefined && entry.rotation === undefined && pinCountOf(entry) === 2
		&& isGroundShunt(entry) && netsOf(entry).includes(node);
}

/**
 * The bootstrap-capacitor kind: a two-pin part whose two nets both sit on the chip before it (CB
 * and SW), one of which (SW) also carries on into the next part (L1).
 */
export interface Bootstrap {
	ic: string;
	icKey: string;
	part: string;
	partKey: string;
	next: string;
	nextKey: string;
	net: string;
}

export function bootstrapOf(
	ic: SpecEntry,
	part: SpecEntry,
	next: SpecEntry,
): { net: string; icKey: string; partKey: string; nextKey: string } | undefined {
	if (pinCountOf(ic) <= 2 || pinCountOf(part) !== 2 || groupOf(ic) !== groupOf(part) || groupOf(part) !== groupOf(next))
		return undefined;

	const partNets = netsOf(part);
	const icNets = netsOf(ic);
	if (partNets.length !== 2 || partNets.some(net => isGroundNet(net) || classifyPin(net) || !icNets.includes(net)))
		return undefined;

	const shared = partNets.filter(net => netsOf(next).includes(net));
	if (shared.length !== 1)
		return undefined;

	const net = shared[0];
	const icKey = keysOnNet(ic, net)[0];
	const partKey = keysOnNet(part, net)[0];
	const nextKey = keysOnNet(next, net)[0];

	return icKey && partKey && nextKey ? { net, icKey, partKey, nextKey } : undefined;
}

/**
 * Whether two neighbours can be drawn as an upright divider; returns the node net and the keys.
 */
export function dividerPair(
	upper: SpecEntry,
	lower: SpecEntry,
): { node: string; topNodeKey: string; topRailKey: string; bottomNodeKey: string } | undefined {
	if (upper.rotation !== undefined || lower.rotation !== undefined)
		return undefined;
	if (pinCountOf(upper) !== 2 || pinCountOf(lower) !== 2 || groupOf(upper) !== groupOf(lower))
		return undefined;

	const upperPins = Object.entries(upper.pins ?? {}).map(([key, raw]) => ({ key, net: sanitiseNetName(raw ?? '') }));
	const rail = upperPins.find(pin => classifyPin(pin.net) === 'Power');
	const node = upperPins.find(pin => pin !== rail && pin.net !== '' && !classifyPin(pin.net));

	if (!rail || !node || !isGroundShunt(lower))
		return undefined;

	const bottomNodeKey = keysOnNet(lower, node.net)[0];
	if (!bottomNodeKey)
		return undefined;

	return { node: node.net, topNodeKey: node.key, topRailKey: rail.key, bottomNodeKey };
}

/**
 * An upright pull-up: a divider with only its top half — a rail into a signal node, no resistor to
 * ground (the EN and PG pull-ups).
 */
export interface PullUp {
	part: string;
	railKey: string;
	/** Lower pin: the signal node of a pull-up, ground of a decoupler. */
	nodeKey: string;
	node: string;
	rail: string;
	kind: 'pull' | 'decap';
	/** The first on this rail bus. */
	busStart: boolean;
	compact: boolean;
}

export function pullUpOf(entry: SpecEntry): Omit<PullUp, 'part' | 'busStart' | 'compact'> | undefined {
	if (entry.rotation !== undefined || pinCountOf(entry) !== 2)
		return undefined;

	const pins = Object.entries(entry.pins ?? {}).map(([key, raw]) => ({ key, net: sanitiseNetName(raw ?? '') }));
	const rail = pins.find(pin => classifyPin(pin.net) === 'Power');
	const node = pins.find(pin => pin !== rail && pin.net !== '' && !classifyPin(pin.net) && !isGroundNet(pin.net));
	const ground = pins.find(pin => pin !== rail && isGroundNet(pin.net));
	const lower = node ?? ground;

	return rail && lower
		? { railKey: rail.key, nodeKey: lower.key, node: lower.net, rail: rail.net, kind: node ? 'pull' : 'decap' }
		: undefined;
}

/**
 * Input capacitors written before a chip: they hang from one wire that starts in a port and ends in
 * the chip's supply pin, the mirror image of a rail tail.
 */
export interface LeadIn {
	net: string;
	caps: Array<{ part: string; key: string }>;
	chip: string;
	chipKey: string;
}
