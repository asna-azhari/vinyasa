import { type FlagKind, type PortDirection, type SpecEntry } from '../types.ts';

/** Keep only characters an EDA net name accepts. */
/** `SDA [2,5]`: a net name followed by the other sheets it appears on, as it is drawn. */
const SHEET_REFS = / \[\d+(?:,\d+)*\]$/;
export const hasSheetRefs = (net: string): boolean => SHEET_REFS.test(net);
export const withoutSheetRefs = (net: string): string => net.replace(SHEET_REFS, '');

export function sanitiseNetName(raw: string): string {
	const refs = SHEET_REFS.exec(raw)?.[0] ?? '';
	return withoutSheetRefs(raw).trim().replace(/[^\w+.-]/g, '_') + refs;
}

/**
 * Decide which net flag a pin name deserves; `null` means "leave this pin alone".
 *
 * Prefix matching is deliberate so VDD33, VCCIO and friends are caught too.
 *
 * The wrong symbol was the lesser half: it also defeated the `classifyPin(net) && totals.get(net)
 * !== 2` guard in directNet, letting a many-pin power net pass as a two-pin direct pair. The gap
 * was narrowed, two labelled stubs met end to end, and that shorted a real board twice.
 *
 * The price is that a signal named 5V_SENSE or 3V3_PG now gets a power symbol too. That mistake is
 * visible on the sheet; the one it replaces was an invisible short.
 */
export function classifyPin(pinName: string): FlagKind | null {
	const name = pinName.trim().toUpperCase();

	if (!name)
		return null;
	if (/^(?:AGND|GNDA|AVSS|VSSA)/.test(name))
		return 'AnalogGround';
	if (/^(?:PE(?=$|[_-])|EGND|FGND|CHASSIS|SHIELD)/.test(name))
		return 'ProtectGround';
	if (/^(?:GND|VSS|DGND|PGND)/.test(name))
		return 'Ground';
	if (/^(?:VDD|VCC|VBUS|VBAT|VIN|AVDD)/.test(name))
		return 'Power';
	if (/^[+-]?\d+(?:V\d*|\.\d+V)(?:[_-].*)?$/.test(name))
		return 'Power'; // 5V, +5V, 3V3, +3.3V, -12V, +5V_CORE, +24V_IN

	return null;
}

/** The port direction from the spec; anything unknown is BI. */
export function portDirectionOf(entry: { ports?: Record<string, string> }, key: string): PortDirection {
	const raw = String(entry.ports?.[key] ?? '').trim().toUpperCase();
	return raw === 'IN' || raw === 'OUT' ? raw : 'BI';
}

/**
 * How "this pin is not connected" is spelled in the spec: `NC` or `N.C.`, and nothing else. `NC1` is
 * an ordinary net, the normally closed contact of a relay.
 *
 * It means no more than "leave this pin alone": no stub, no net name, no bearing on adjacency.
 *
 * So this marker lives in the spec file only and leaves no trace on the drawing.
 */
export function isNoConnect(text: string): boolean {
	return /^N\.?C\.?$/iu.test(text.trim());
}

export function netsOf(entry: SpecEntry): Array<string> {
	return Object.values(entry.pins ?? {})
		.map(net => sanitiseNetName(net ?? ''))
		.filter(net => net && !isNoConnect(net));
}

export const GROUND_KINDS = new Set<FlagKind>(['Ground', 'AnalogGround', 'ProtectGround']);

export function isGroundNet(net: string): boolean {
	const kind = classifyPin(net);
	return kind ? GROUND_KINDS.has(kind) : false;
}

export function isPowerNet(net: string): boolean {
	return classifyPin(net) === 'Power';
}

/** A two-pin connector or module counts as a chip: it is no capacitor just because it joins a rail and ground. */
export function pinCountOf(entry: SpecEntry): number {
	const count = Object.keys(entry.pins ?? {}).length;
	return entry.boxed ? Math.max(count, 3) : count;
}

/**
 * A two-pin part bridging a power rail and ground is a decoupling capacitor — drawn upright
 * beside its chip, as convention has it.
 */
export function isDecoupler(entry: SpecEntry): boolean {
	const nets = netsOf(entry);
	return pinCountOf(entry) === 2 && nets.length === 2 && nets.some(isPowerNet) && nets.some(isGroundNet);
}

/**
 * A two-pin part with one pin on ground is a shunt hanging off whatever the other pin touches.
 */
export function isGroundShunt(entry: SpecEntry): boolean {
	const nets = netsOf(entry);
	return pinCountOf(entry) === 2 && nets.length === 2 && nets.some(isGroundNet);
}

/**
 * Whether this two-pin part should be stood upright.
 *
 * Decoupling capacitors always stand. Any other part with a ground pin stands only when
 * something follows it in the row: lying flat, its ground pin faces right and the ground symbol
 * lands on the next component. That is how the capacitor on the EN row buried the reset button —
 * and their two stubs met at one point, which shorts EN straight to ground.
 */
export function wantsUpright(entry: SpecEntry, hasFollower: boolean): boolean {
	return isDecoupler(entry) || (hasFollower && isGroundShunt(entry));
}

/**
 * Whether two components belong side by side.
 *
 * A passive belongs next to the chip it serves; two chips are better left connected by name,
 * since forcing them together only tangles the drawing. Ground is excluded: it touches
 * everything and therefore says nothing about adjacency.
 */
export function linksTo(a: SpecEntry, b: SpecEntry): boolean {
	if (pinCountOf(a) > 2 && pinCountOf(b) > 2)
		return false;

	return sharedNets(a, b).size > 0;
}

/**
 * Count the pins on every net in the spec, so the layout knows up front which pairs will be
 * wired directly — the wiring pass only finds that out much later.
 */
export function netPinTotals(entries: Array<SpecEntry>): Map<string, number> {
	const totals = new Map<string, number>();

	for (const entry of entries) {
		for (const net of netsOf(entry))
			totals.set(net, (totals.get(net) ?? 0) + 1);
	}

	return totals;
}

/**
 * Will these two be joined by a single direct wire? If so they belong close together — the
 * space between them only has to hold that one wire, not two stubs and two symbols.
 */
export function directNet(a: SpecEntry, b: SpecEntry, totals: Map<string, number>): string | undefined {
	for (const net of sharedNets(a, b)) {
		// A power net is only wired when it has exactly two pins; with more it becomes one flag
		// per pin, and those need room. (sharedNets has already dropped ground.)
		if (classifyPin(net) && totals.get(net) !== 2)
			continue;

		return net;
	}

	return undefined;
}

/**
 * Make sure the direct wire can actually be drawn before tightening the gap.
 *
 * `directNet` looks only at net membership while `facingPair` demands two pins of equal height,
 * horizontal and pointing at each other — and nothing reconciles the two. Placement aligns on the
 * box's top edge, so a small passive always ends up level with its neighbour's *topmost* pin
 * rather than with the pin that happens to share its net. When that shared pin sits on the left
 * side, or in the bottom-right corner, the direct wire never happens: both parts grow their own
 * labelled stubs while the gap has already been narrowed for a single wire.
 *
 * Narrowing is therefore only safe when both parts have exactly two pins and neither was stood
 * upright: faceNeighbour has then put the link pins on opposing sides, both leave horizontally,
 * and top-edge alignment makes them level, so facingPair is bound to pass.
 */
export function directWireFits(a: SpecEntry, b: SpecEntry, aUpright: boolean, bUpright: boolean): boolean {
	// A rotation written into the spec stands a part up too, and it never goes through wantsUpright
	const flat = (entry: SpecEntry, upright: boolean): boolean =>
		!upright && (entry.rotation ?? 0) % 180 === 0;

	return pinCountOf(a) === 2 && pinCountOf(b) === 2 && flat(a, aUpright) && flat(b, bUpright);
}

/** The non-ground nets two components have in common. */
export function sharedNets(a: SpecEntry, b: SpecEntry): Set<string> {
	const other = new Set(netsOf(b).filter(net => !isGroundNet(net)));
	return new Set(netsOf(a).filter(net => !isGroundNet(net) && other.has(net)));
}

/** Which block a component belongs to; '' when unset. */
export function groupOf(entry: SpecEntry): string {
	return (entry.group ?? '').trim();
}

/**
 * Bucket by functional block first, then order within each block by shared nets.
 *
 * The boxes are drawn around whatever the placement produced, so one block's components have to
 * end up contiguous: let another block slip in between and the two boxes overlap. Blocks run in
 * the order they first appear in the spec, and anything without a group goes last, unboxed.
 */
export function orderByGroup(entries: Array<SpecEntry>): Array<SpecEntry> {
	const buckets = new Map<string, Array<SpecEntry>>();

	for (const entry of entries) {
		const name = groupOf(entry);
		buckets.set(name, [...(buckets.get(name) ?? []), entry]);
	}

	// the ungrouped bucket goes last
	const named = [...buckets.entries()].filter(([name]) => name !== '');
	const rest = buckets.get('') ?? [];

	return [...named.flatMap(([, group]) => orderBySharedNets(group)), ...orderBySharedNets(rest)];
}

/**
 * Greedy ordering so components sharing a two-pin net end up side by side — a prerequisite
 * for wiring them directly instead of labelling both ends.
 */
export function orderBySharedNets(entries: Array<SpecEntry>): Array<SpecEntry> {
	const remaining = [...entries];
	if (remaining.length === 0)
		return [];

	const ordered: Array<SpecEntry> = [remaining.shift()!];

	while (remaining.length) {
		const previous = ordered[ordered.length - 1];
		const index = remaining.findIndex(entry => linksTo(entry, previous));

		ordered.push(remaining.splice(index >= 0 ? index : 0, 1)[0]);
	}

	return ordered;
}

export function keysOnNet(entry: SpecEntry, net: string): Array<string> {
	return Object.entries(entry.pins ?? {})
		.filter(([, raw]) => sanitiseNetName(raw ?? '') === net)
		.map(([key]) => key);
}
