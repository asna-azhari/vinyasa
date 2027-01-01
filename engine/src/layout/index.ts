import type { Area, Drawing, SpecEntry, SymbolGeometry } from '../types.ts';
import { BODY_MARGIN, BOOTSTRAP_DROP, BOOTSTRAP_INSET, BOOTSTRAP_RUN, BUS_DROP, BUS_DROP_COMPACT, BUS_GROUND_STUB, BUS_LEAD_EXTRA, BUS_PITCH, BUS_RISER, BUS_STUB, CHAR_WIDTH, DIVIDER_GAP, DIVIDER_LABEL, DIVIDER_RISE, FILTER_LABEL, FILTER_RUN, FLAG_EXTENT, GROUP_CLEAR, GROUP_PAD, GROUP_TITLE_GAP, LABEL_CLEARANCE, PORT_BODY, PORT_STUB, SAME_POINT, SHEET_MARGIN, TAP_DROP } from './constants.ts';
import { boxOfPins, dividerLabelLength, findPin, labelStub, outwardOf, shiftBox, snap, snapUp } from './geometry.ts';
import { Canvas } from './canvas.ts';
import { drawGroupBoxes } from './groups.ts';
import { classifyPin, directNet, directWireFits, groupOf, isGroundNet, isGroundShunt, keysOnNet, linksTo, netPinTotals, netsOf, orderByGroup, pinCountOf, sanitiseNetName, sharedNets, wantsUpright } from './nets.ts';
import { type Bootstrap, type Divider, type Filter, type LeadIn, type PullDown, type PullUp, type Tap, bootstrapOf, dividerPair, filterOf, isNodeShunt, pullUpOf, tailNetOf } from './patterns.ts';
import { type Placed, alignTap, closeTail, collides, commitTap, faceNeighbour, moveBy, nudge, orientDown, planLeadIn, planTap, reachOf, standUpright, textExtra, textReach, turnUntilRight } from './place.ts';
import { wireUp } from './wire.ts';

export function layoutPage(
	entries: SpecEntry[],
	symbols: Map<string, SymbolGeometry>,
	options: { area: Area; crossPageNets: Set<string> },
): Drawing {
	const { area } = options;
	const canvas = new Canvas();
	const problems: Array<string> = [];
	const baseGap = 0;

	const originX = snap(area.left + SHEET_MARGIN);
	// With groups the first row starts lower: a box's top edge clears its contents by the
	// height of a title, and without that headroom the first box pokes out above the sheet.
	const grouped = entries.some(component => groupOf(component) !== '');
	const headroom = grouped ? GROUP_PAD + GROUP_TITLE_GAP : 0;
	const originY = snap(area.bottom + area.height - SHEET_MARGIN - headroom);
	const floorLimit = area.bottom + SHEET_MARGIN;
	// The right edge of the sheet. Reaching it starts a new row. Reading the frame correctly buys
	// nothing if the layout will not wrap inside it.
	const rightLimit = area.left + area.width - SHEET_MARGIN - (grouped ? GROUP_PAD : 0);

	const order = orderByGroup(entries);
	const totals = netPinTotals(entries);
	// A signal that goes on to another page needs its name on the wire, and so the room for it.
	for (const [net, count] of totals) {
		if (options.crossPageNets.has(net) && !classifyPin(net))
			totals.set(net, Math.max(count, 3));
	}
	const placements: Array<Placed> = [];
	const taps: Array<Tap> = [];
	const dividers: Array<Divider> = [];
	const bootstraps: Array<Bootstrap> = [];
	const pullUps: Array<PullUp> = [];
	const filters: Array<Filter> = [];
	const pullDowns: Array<PullDown> = [];
	const leadIns: Array<LeadIn> = [];
	let columnRow = '';
	let pendingDivider: (Divider & { lowerEntry: SpecEntry }) | undefined;

	// cursorX tracks where the next component *including its labels* may start, not its body
	let columnLeft = originX;
	let columnRight = originX;
	let cursorX = originX;
	let rowTop = originY;
	// +Y points up on this canvas, so the next row sits at a *smaller* Y. That keeps what
	// was placed first at the top, which is the order a schematic is read in.
	let rowFloor = originY;
	let rowGap = baseGap;
	// Index in placements of this row's first component. Junction runs are sought within one
	// row only, and lowering a row moves just that row.
	let rowStart = 0;

	let lastBodyX = originX;
	let lastBottom = originY;
	let stacking = false;

	const startRow = (allowColumn = true): void => {
		let nextTop = snap(rowFloor - rowGap);

		if (allowColumn && nextTop < floorLimit) {
			// kolom berikutnya juga harus menyisakan sisi kiri-kanan kotak plus jaraknya
			// The next column must also clear both box edges and the gap between them.
			columnLeft = snap(columnRight + Math.max(rowGap, (GROUP_PAD * 2) + GROUP_CLEAR));
			nextTop = originY;
		}

		cursorX = columnLeft;
		rowTop = nextTop;
		rowFloor = nextTop;
		rowGap = baseGap;
		rowStart = placements.length;
		stacking = false;
	};

	// One block must never straddle two columns: its box is drawn around every member, so the
	// moment half of them jump to the next column the box spans the full height of the sheet and
	// swallows the other blocks.
	// A block's height is only known once its parts are placed, so the block is allowed to run
	// past the bottom edge first, and if it really did, every member is moved together to the top
	// of a fresh column. Place, measure, then correct — as everywhere else here.
	let groupName = '';
	let groupStart = 0;
	let groupTop = originY;
	let columnRightBefore = originX;

	const finishGroup = (): void => {
		const members = placements.slice(groupStart);

		if (!groupName || members.length === 0)
			return;

		const bottom = Math.min(...members.map(member => member.box.minY - member.reach.down)) - GROUP_PAD;

		if (bottom >= floorLimit || groupTop >= originY)
			return;

		const left = Math.min(...members.map(member => member.box.minX - member.reach.left));
		const top = Math.max(...members.map(member => member.box.maxY + member.reach.up));
		const dx = snap(columnRightBefore + Math.max(rowGap, (GROUP_PAD * 2) + GROUP_CLEAR) + GROUP_PAD - left);
		const dy = snap(originY - top);

		for (const member of members)
			nudge(member, dx, dy);

		columnLeft = snap(columnRightBefore + Math.max(rowGap, (GROUP_PAD * 2) + GROUP_CLEAR));
		columnRight = Math.max(...members.map(member => member.box.maxX + member.reach.right));
		rowFloor = Math.min(...members.map(member => member.box.minY - member.reach.down));
		rowTop = originY;
		cursorX = columnLeft;
	};

	for (const [index, entry] of order.entries()) {
		// Does this continue the previous chain? If not, drop to a new row so every chain
		// gets a line of its own.
		// A new block? Then the row must break, and this is not "continuing" the previous
		// component either, or its link pin would turn to face a different block.
		const newGroup = index > 0 && groupOf(entry) !== groupOf(order[index - 1]);
		const linked = index > 0
			&& !newGroup
			&& linksTo(entry, order[index - 1]);
		// Does another component follow it in this row? Whether it stands up depends on it.
		const follower = index + 1 < order.length ? order[index + 1] : undefined;
		// An upright divider: is this the upper resistor, or the lower one of the previous? See
		// Divider.
		const pair = follower !== undefined ? dividerPair(entry, follower) : undefined;
		const afterPair = index + 2 < order.length ? order[index + 2] : undefined;
		// A capacitor to ground on the same node does not count as carrying on: that is Divider.extras.
		const filterHead = filterOf(entry, follower);
		const dividerTop = pair && !filterHead && !(afterPair && netsOf(afterPair).includes(pair.node)
			&& !(isNodeShunt(afterPair, pair.node) && afterPair.group === entry.group))
			? pair
			: undefined;
		const lastColumn = dividers[dividers.length - 1];
		const lastColumnEnd = lastColumn ? (lastColumn.extras[lastColumn.extras.length - 1]?.part ?? lastColumn.bottom) : undefined;
		const dividerExtra = lastColumn !== undefined && !newGroup && index > 0
			&& placements[placements.length - 1]?.designator === lastColumnEnd
			&& isNodeShunt(entry, lastColumn.node)
			? lastColumn
			: undefined;
		const dividerSeries = lastColumn !== undefined && !newGroup && !dividerTop && !filterHead && index > 0
			&& entry.rotation === undefined && pinCountOf(entry) === 2 && !isGroundShunt(entry)
			&& placements[placements.length - 1]?.designator === lastColumnEnd
			&& netsOf(entry).includes(lastColumn.node)
			? lastColumn
			: undefined;
		const extraFollows = (node: string): boolean => isNodeShunt(follower, node) && follower?.group === entry.group;
		// A filter capacitor: right after the filter's series part or its previous capacitor. See Filter.
		const lastFilter = filters[filters.length - 1];
		const lastFilterEnd = lastFilter ? (lastFilter.caps[lastFilter.caps.length - 1]?.part ?? lastFilter.part) : undefined;
		const filterCap = lastFilter !== undefined && !newGroup && index > 0
			&& placements[placements.length - 1]?.designator === lastFilterEnd
			&& isNodeShunt(entry, lastFilter.node)
			? lastFilter
			: undefined;
		const dividerBottom = pendingDivider !== undefined && pendingDivider.lowerEntry === entry
			? pendingDivider
			: undefined;
		// An upright pull-up: right after a divider's lower resistor or another pull-up. See PullUp.
		const previousDesignator = placements[placements.length - 1]?.designator;
		const afterColumn = previousDesignator !== undefined && !newGroup && (
			dividers[dividers.length - 1]?.bottom === previousDesignator
			|| pullUps[pullUps.length - 1]?.part === previousDesignator);
		// A run of decouplers on one rail (a decoupling page) starts a bus of its own, no divider needed.
		const ownMember = pullUpOf(entry);
		const nextMember = follower && follower.group === entry.group ? pullUpOf(follower) : undefined;
		const previousEntry = placements[placements.length - 1]?.entry;
		const railFromPrevious = ownMember !== undefined && previousEntry !== undefined && !newGroup
			&& netsOf(previousEntry).includes(ownMember.rail);
		// The node touches neither neighbour (within the block): an isolated pull-up or pull-down.
		const previousInOrder = index > 0 && order[index - 1].group === entry.group ? order[index - 1] : undefined;
		const nextInOrder = follower && follower.group === entry.group ? follower : undefined;
		const isolated = (net: string): boolean => !(previousInOrder && netsOf(previousInOrder).includes(net))
			&& !(nextInOrder && netsOf(nextInOrder).includes(net));
		const startsBus = !railFromPrevious && ownMember !== undefined && (ownMember.kind === 'decap'
			? nextMember?.kind === 'decap' && nextMember.rail === ownMember.rail
			: isolated(ownMember.node) && pinCountOf(entry) === 2);
		const pullUp = !dividerTop && !dividerSeries && !dividerBottom && !dividerExtra && !filterCap && !filterHead
			&& (afterColumn || startsBus)
			? ownMember
			: undefined;
		const previousMember = pullUps[pullUps.length - 1];
		const busStart = !(previousMember !== undefined && previousMember.part === previousDesignator
			&& previousMember.rail === pullUp?.rail);
		const compact = pullUp !== undefined && (busStart ? startsBus && !afterColumn : previousMember?.compact === true);
		const pullDownNet = !dividerTop && !dividerBottom && !dividerExtra && !filterCap && !filterHead && !pullUp
			&& entry.rotation === undefined && pinCountOf(entry) === 2 && isGroundShunt(entry)
			? netsOf(entry).find(net => !isGroundNet(net) && !classifyPin(net))
			: undefined;
		// Two of a kind on one box, such as the CC resistors of a USB-C socket: only one could be wired
		// straight to its pin, and the pair would look like two different things. Both go by name.
		const twinNet = nextInOrder && nextInOrder.rotation === undefined && isGroundShunt(nextInOrder)
			? netsOf(nextInOrder).find(net => !isGroundNet(net) && !classifyPin(net))
			: undefined;
		const twin = previousInOrder?.boxed === true && twinNet !== undefined && twinNet !== pullDownNet
			&& netsOf(previousInOrder).includes(twinNet);
		const pullDown = pullDownNet !== undefined && (twin || isolated(pullDownNet)) ? pullDownNet : undefined;
		const upright = dividerTop !== undefined || dividerBottom !== undefined || pullUp !== undefined || dividerExtra !== undefined
			|| filterCap !== undefined || pullDown !== undefined
			|| wantsUpright(entry, Boolean(follower && linksTo(follower, entry)));
		// Two dividers written back to back (FB then EN) sit side by side in the row rather than
		// stacked: sharing no net with the previous part, the chain rule would start a new row
		// and leave the two dividers a long empty stretch apart.
		const lastDivider = dividers[dividers.length - 1];
		const followsDivider = (dividerTop !== undefined && !newGroup && lastDivider !== undefined
			&& lastDivider.bottom === placements[placements.length - 1]?.designator)
		|| (pullUp !== undefined && !newGroup) || (dividerTop !== undefined && afterColumn) || dividerExtra !== undefined
		|| filterCap !== undefined;
		const forceRow = entry.newRow === true && index > 0 && !newGroup;
		// A bootstrap part: the previous is the chip, the next carries on its SW net. See Bootstrap.
		const lastPlaced = placements[placements.length - 1];
		const bootstrap = index > 0 && follower !== undefined && lastPlaced !== undefined
			&& lastPlaced.entry === order[index - 1]
			? bootstrapOf(order[index - 1], entry, follower)
			: undefined;
		const cursorBefore = cursorX;
		const joinsColumns = columnRow !== '' && columnRow === entry.group && pinCountOf(entry) === 2
			&& previousDesignator !== undefined;
		const rowGoesOn = (linked || followsDivider || joinsColumns) && !forceRow;

		// A component that does not continue the previous chain gets a row of its own.
		if (index > 0 && !rowGoesOn) {
			// Between two boxes there has to be room for the lower frame, the upper frame,
			// and the title on top of it.
			if (newGroup) {
				finishGroup();
				rowGap = Math.max(rowGap, (GROUP_PAD * 2) + GROUP_TITLE_GAP + GROUP_CLEAR);
			}

			if (!newGroup && !forceRow && groupOf(entry) !== '' && placements.length > 0) {
				// The row stays; cursorX already sits after the last part.
			}
			else if (forceRow) {
				// A requested row inside a block: both rows belong to one block, so no extra row gap — the
				// upper row's reach.down and this row's reach.up already carry their own clearance. In the
				// reference buck drawing the bootstrap sits 55 above the second row's ports; BODY_MARGIN made
				// it 85, the usual row gap 115.
				rowGap = 0;
				startRow(false);
			}
			else {
				startRow(newGroup || groupOf(entry) === '');
			}
		}

		if (index === 0 || newGroup) {
			groupName = groupOf(entry);
			groupStart = placements.length;
			groupTop = rowTop;
			columnRightBefore = columnRight;
		}

		const symbol = symbols.get(entry.ref);

		if (!symbol) {
			problems.push(`${entry.ref}: no symbol`);
			continue;
		}

		// The origin has to land on the grid. Library pins sit on whole grid steps relative
		// to it, so an off-grid origin puts every pin on the part off-grid too.
		const component = canvas.place(
			entry.ref,
			symbol,
			snap(cursorX),
			snap(rowTop),
			entry.rotation ?? (upright ? 90 : 0),
			entry.mirror === true,
		);
		const designator = entry.ref;

		let pins = component.readPins();

		// A component continuing the previous one wants its link pin on the left; one that
		// starts a fresh chain wants it on the right, ready for whatever follows.
		const neighbour = linked
			? sharedNets(entry, order[index - 1])
			: sharedNets(entry, order[index + 1] ?? entry);
		const linkKey = Object.entries(entry.pins ?? {}).find(
			([, net]) => neighbour.has(sanitiseNetName(net ?? '')),
		)?.[0];
		const linkPin = linkKey && !entry.boxed ? findPin(pins, linkKey) : undefined;

		if (bootstrap) {
			const sPin = findPin(pins, bootstrap.partKey);
			if (sPin)
				pins = faceNeighbour(component, pins, sPin, true);
		}
		else if (dividerTop) {
			pins = orientDown(component, pins, dividerTop.topNodeKey);
		}
		else if (filterHead) {
			pins = turnUntilRight(component, pins, filterHead.nodeKey);
		}
		else if (pullUp) {
			pins = orientDown(component, pins, pullUp.nodeKey);
		}
		else if (upright) {
			pins = standUpright(component, pins, entry);
		}
		else if (pins.length === 2 && isGroundShunt(entry) && entry.rotation === undefined
			&& Math.abs(pins[0].x - pins[1].x) < SAME_POINT) {
			pins = standUpright(component, pins, entry);
		}
		else if (linkPin) {
			pins = faceNeighbour(component, pins, linkPin, !linked);
		}

		let box = boxOfPins(pins, { x: cursorX, y: rowTop });
		const origin = { x: component.x, y: component.y };
		const { reach, stubs } = reachOf(entry, pins, box, origin);
		// A header's pins all sit on one side and say nothing about the body behind them.
		const outline = component.readOutline();
		if (outline) {
			reach.left = Math.max(reach.left, snapUp(box.minX - outline.minX + LABEL_CLEARANCE));
			reach.right = Math.max(reach.right, snapUp(outline.maxX - box.maxX + LABEL_CLEARANCE));
			reach.up = Math.max(reach.up, snapUp(outline.maxY - box.maxY));
			reach.down = Math.max(reach.down, snapUp(box.minY - outline.minY));
		}

		// The divider's left side must hold the node's name stub and the rail's port; above it,
		// the short rise.
		if (dividerTop) {
			const railNet = sanitiseNetName(entry.pins?.[dividerTop.topRailKey] ?? '');
			reach.left = Math.max(reach.left, PORT_STUB + PORT_BODY + (CHAR_WIDTH * railNet.length) + LABEL_CLEARANCE);
			// With capacitors still to hang on the node, the name is not here: the node wire runs on.
			const extrasAhead = isNodeShunt(order[index + 2], dividerTop.node) && order[index + 2].group === entry.group;
			reach.right = extrasAhead
				? Math.max(reach.right, (BUS_PITCH / 2) - (LABEL_CLEARANCE * 0.5))
				: Math.max(reach.right, dividerLabelLength(dividerTop.node) + LABEL_CLEARANCE);
			// Above it sits only the short rise and the port body (10 tall), not the tall power
			// flag reachOf sized for — sized that way, a second row hung far below the first.
			reach.up = DIVIDER_RISE + LABEL_CLEARANCE;
		}
		if (pullUp) {
			// The bus: the first makes room for the port, the rest take BUS_PITCH; above sits the
			// bus, below the standing name or the ground flag. Placement adds 2 × LABEL_CLEARANCE
			// between parts; BUS_PITCH already counts it.
			reach.left = busStart && !compact
				? BUS_STUB + PORT_BODY + snap(CHAR_WIDTH * pullUp.rail.length * 0.8)
				: (BUS_PITCH / 2) - (LABEL_CLEARANCE * 1.5);
			reach.right = (BUS_PITCH / 2) - (LABEL_CLEARANCE * 0.5);
			reach.up = BUS_DROP + LABEL_CLEARANCE;
			reach.down = pullUp.kind === 'pull'
				? labelStub(pullUp.node, false) + BUS_LEAD_EXTRA + LABEL_CLEARANCE
				: BUS_GROUND_STUB + FLAG_EXTENT;
			if (compact) {
				// Above: the bus, the port riser and half the port; below: the flag (a shorter capacitor's
				// flag lands at the longer one's height, already inside that one's reach).
				reach.up = BUS_DROP_COMPACT + BUS_RISER + (LABEL_CLEARANCE * 2);
				if (pullUp.kind === 'decap')
					reach.down = FLAG_EXTENT;
				if (busStart && !(nextMember && nextMember.rail === pullUp.rail))
					reach.right = Math.max(reach.right, BUS_STUB + PORT_BODY + (CHAR_WIDTH * pullUp.rail.length) + LABEL_CLEARANCE);
			}
		}
		if (pullDown) {
			reach.left = (BUS_PITCH / 2) - (LABEL_CLEARANCE * 1.5);
			reach.right = (BUS_PITCH / 2) - (LABEL_CLEARANCE * 0.5);
			reach.up = labelStub(pullDown, false) + BUS_LEAD_EXTRA + LABEL_CLEARANCE;
			reach.down = FLAG_EXTENT;
		}
		if (filterHead) {
			reach.left = Math.max(DIVIDER_LABEL, snapUp(CHAR_WIDTH * filterHead.rail.length)) + LABEL_CLEARANCE;
			reach.right = FILTER_RUN;
			reach.up = LABEL_CLEARANCE * 2;
			reach.down = LABEL_CLEARANCE;
		}
		if (filterCap) {
			reach.left = 0;
			reach.right = extraFollows(filterCap.node) ? 0 : FILTER_LABEL + LABEL_CLEARANCE;
			reach.up = TAP_DROP + (LABEL_CLEARANCE * 2);
			reach.down = FLAG_EXTENT;
		}
		if (dividerExtra) {
			reach.left = (BUS_PITCH / 2) - (LABEL_CLEARANCE * 1.5);
			reach.right = extraFollows(dividerExtra.node)
				? (BUS_PITCH / 2) - (LABEL_CLEARANCE * 0.5)
				: dividerLabelLength(dividerExtra.node) + LABEL_CLEARANCE;
			reach.up = TAP_DROP + LABEL_CLEARANCE;
			reach.down = FLAG_EXTENT;
		}
		if (dividerBottom) {
			reach.right = extraFollows(dividerBottom.node)
				? Math.max(reach.right, (BUS_PITCH / 2) - (LABEL_CLEARANCE * 0.5))
				: Math.max(reach.right, dividerLabelLength(dividerBottom.node) + LABEL_CLEARANCE);
			reach.up = DIVIDER_GAP / 2;
			// The ground flag hangs right on the pin (see wireDividers): below, only the flag itself.
			reach.down = FLAG_EXTENT;
		}

		// Ref and value, where a part's own pattern has not already left room for them.
		if (!entry.boxed && pins.length === 2 && Math.abs(pins[0].x - pins[1].x) < SAME_POINT) {
			if (pullUp || pullDown || dividerExtra || dividerTop || dividerBottom)
				reach.right += textExtra(entry);
			else
				reach.right = Math.max(reach.right, textReach(entry));
		}
		else if (!entry.boxed && pins.length === 2) {
			const beyond = snapUp(((textReach(entry) - (box.maxX - box.minX)) / 2) + LABEL_CLEARANCE);
			reach.left = Math.max(reach.left, beyond);
			reach.right = Math.max(reach.right, beyond);
		}

		// Position by the outer edge including labels, not by the component origin. Aligning
		// origins lets a tall part grow upwards — U2 has 53 pins and reaches 135 units above
		// its origin, straight into the row above, which is how it swallowed the +5V
		// decoupling capacitor.
		// Only now is its full width, labels included, a known quantity. If placing it here
		// would cross the sheet's right edge, wrap first and work out the position after.
		// The test has to come after the measurement: cursorX alone can sit inside the edge
		// while the component's own width still reaches past it — five sheets overflowed
		// exactly that way.
		const span = (box.maxX - box.minX) + reach.left + reach.right;

		// A divider's lower resistor goes wherever the upper one went; it never wraps on its own.
		// Wrapping inside a block may not open a column (half the block would jump away and its box
		// span the page), and in a column so narrow that a new row
		// would not fit it either, it does not wrap at all: one row running on to the right beats one
		// part per row, and leaving the sheet is reported as usual.
		const inBlock = groupOf(entry) !== '';
		const wrapHelps = !inBlock || columnLeft + (span * 3) <= rightLimit;
		if (!dividerBottom && !bootstrap && placements.length > rowStart && cursorX + span > rightLimit && wrapHelps)
			startRow(!inBlock);

		let dx = snap(cursorX + reach.left - box.minX);
		let dy = snap(rowTop - (box.maxY + reach.up));

		if (stacking) {
			// sejajar badan komponen terakhir, tepat di bawah kolongnya
			// Aligned to the last component's body, just beneath its underside.
			dx = snap(lastBodyX - box.minX);
			dy = snap(lastBottom - BODY_MARGIN - (box.maxY + reach.up));

			const calon = shiftBox(box, dx, dy);

			if (collides(calon, reach, placements) || calon.minY - reach.down < floorLimit) {
				startRow(false);
				dx = snap(cursorX + reach.left - box.minX);
				dy = snap(rowTop - (box.maxY + reach.up));
			}
			else {
				// This chain now owns its own line; whatever follows aligns to its height.
				cursorX = calon.minX - reach.left;
				rowTop = calon.maxY + reach.up;
			}

			stacking = false;
		}

		// If what precedes is a part followed by upright shunts on a signal net this part also
		// carries, draw a junction run — see planTap. An upright part is itself a shunt and waits
		// for whatever follows to close the run. Only when it carries on along this row. A filter
		// capacitor: the first FILTER_RUN right of the series part, then BUS_PITCH each; its top
		// pin TAP_DROP below the wire.
		if (filterCap) {
			const head = placements.find(placed => placed.designator === filterCap.part);
			const out = head ? findPin(head.pins, filterCap.nodeKey) : undefined;
			const previousCap = filterCap.caps[filterCap.caps.length - 1];
			const before = previousCap ? placements.find(placed => placed.designator === previousCap.part) : undefined;
			const beforePin = before && previousCap ? findPin(before.pins, previousCap.nodeKey) : undefined;
			const ownKey = keysOnNet(entry, filterCap.node)[0];
			const own = ownKey ? findPin(pins, ownKey) : undefined;
			if (out && own) {
				const targetX = beforePin ? beforePin.x + BUS_PITCH + textExtra(before!.entry)
					: out.x + FILTER_RUN + Math.max(0, snapUp((textReach(head!.entry) / 2) - 25));
				dx = snap(targetX - own.x);
				dy = snap(out.y - TAP_DROP - own.y);
			}
		}

		// A capacitor on the node: its top pin lands TAP_DROP below the node wire.
		if (dividerExtra) {
			const top = placements.find(placed => placed.designator === dividerExtra.top);
			const bottom = placements.find(placed => placed.designator === dividerExtra.bottom);
			const upper = top ? findPin(top.pins, dividerExtra.topNodeKey) : undefined;
			const lower = bottom ? findPin(bottom.pins, dividerExtra.bottomNodeKey) : undefined;
			const ownKey = keysOnNet(entry, dividerExtra.node)[0];
			const own = ownKey ? findPin(pins, ownKey) : undefined;
			if (upper && lower && own)
				dy = snap(snap((upper.y + lower.y) / 2) - TAP_DROP - own.y);
		}

		if (dividerSeries) {
			const top = placements.find(placed => placed.designator === dividerSeries.top);
			const bottom = placements.find(placed => placed.designator === dividerSeries.bottom);
			const upper = top ? findPin(top.pins, dividerSeries.topNodeKey) : undefined;
			const lower = bottom ? findPin(bottom.pins, dividerSeries.bottomNodeKey) : undefined;
			if (upper && lower && linkPin)
				dy = snap(snap((upper.y + lower.y) / 2) - (pins.find(pin => pin.number === linkPin.number) ?? linkPin).y);
		}

		if (dividerTop && rowGoesOn) {
			const lastTap = taps[taps.length - 1];
			const head = lastTap ? placements.find(placed => placed.designator === lastTap.joints[0].owner) : undefined;
			const headPin = head && placements.indexOf(head) >= rowStart ? findPin(head.pins, lastTap.joints[0].key) : undefined;
			const railPin = findPin(pins, dividerTop.topRailKey);

			if (headPin && railPin)
				dy = snap(headPin.y - DIVIDER_RISE - railPin.y);
		}

		// A bootstrap part goes right under the chip, its SW pin facing right, BOOTSTRAP_INSET left
		// of the chip's right-hand pins.
		if (bootstrap && lastPlaced) {
			const own = findPin(pins, bootstrap.partKey);

			if (own) {
				dx = snap(lastPlaced.box.maxX - BOOTSTRAP_INSET - own.x);
				dy = snap(lastPlaced.box.minY - BOOTSTRAP_DROP - own.y);
			}
		}

		// A two-pin part hanging off the previous chip's rightward pin drops to that pin's height,
		// so the two join with one straight wire. It only moves down, never up (up would break
		// through the row's top).
		if (linked && !upright && !bootstrap && !dividerTop && !dividerBottom && pinCountOf(entry) === 2 && lastPlaced
			&& pinCountOf(lastPlaced.entry) > 2) {
			const shared = [...sharedNets(entry, lastPlaced.entry)].find(net => !isGroundNet(net));
			const theirKey = shared ? keysOnNet(lastPlaced.entry, shared)[0] : undefined;
			const ownKey = shared ? keysOnNet(entry, shared)[0] : undefined;
			const theirPin = theirKey ? findPin(lastPlaced.pins, theirKey) : undefined;
			const ownPin = ownKey ? findPin(pins, ownKey) : undefined;

			if (theirPin && ownPin && outwardOf(theirPin, lastPlaced.box, lastPlaced.origin).dx === 1) {
				const level = snap(theirPin.y - ownPin.y);
				if (level < dy)
					dy = level;
			}
		}

		// The part after a bootstrap (L1) keeps at least BOOTSTRAP_RUN from the SW node. The reference
		// drew 60.
		const strap = bootstraps[bootstraps.length - 1];
		if (strap && strap.next === '' && lastPlaced && lastPlaced.designator === strap.part) {
			const chip = placements.find(placed => placed.designator === strap.ic);
			const chipPin = chip ? findPin(chip.pins, strap.icKey) : undefined;
			const ownPin = findPin(pins, strap.nextKey);

			if (chipPin && ownPin) {
				const minX = snap(chipPin.x + labelStub(strap.net, true) + BOOTSTRAP_RUN);
				const atX = ownPin.x + dx;
				if (atX < minX)
					dx += snap(minX - atX);
			}
		}

		// A divider's lower resistor hangs exactly DIVIDER_GAP below the upper one, node pins aligned.
		if (dividerBottom) {
			const above = placements.find(placed => placed.designator === dividerBottom.top);
			const aboveNode = above ? findPin(above.pins, dividerBottom.topNodeKey) : undefined;
			const ownNode = findPin(pins, dividerBottom.bottomNodeKey);

			if (aboveNode && ownNode) {
				dx = snap(aboveNode.x - ownNode.x);
				dy = snap(aboveNode.y - DIVIDER_GAP - ownNode.y);
			}
		}

		const plan = upright || dividerSeries ? undefined : planTap(placements, rowStart, entry, pins, box, origin);
		const target = plan
			? alignTap(plan, placements.slice(rowStart), rowTop, box.maxY + reach.up)
			: undefined;

		if (target) {
			dx = target.dx;
			dy = target.dy;
		}

		pins = moveBy(component, pins, dx, dy);
		box = shiftBox(box, dx, dy);
		origin.x += dx;
		origin.y += dy;

		placements.push({ component, designator, entry, pins, box, origin, reach, stubs });

		const leadIn = planLeadIn(placements, rowStart, taps);
		if (leadIn) {
			leadIns.push(leadIn);
			// They may have been taken for a decoupling bus of their own.
			for (const { part } of leadIn.caps) {
				const at = pullUps.findIndex(member => member.part === part);
				if (at >= 0)
					pullUps.splice(at, 1);
			}
			for (const member of placements.slice(rowStart))
				rowFloor = Math.min(rowFloor, member.box.minY - member.reach.down);
		}

		if (bootstrap && lastPlaced && follower) {
			bootstraps.push({ ic: lastPlaced.designator, icKey: bootstrap.icKey, part: designator, partKey: bootstrap.partKey, next: '', nextKey: bootstrap.nextKey, net: bootstrap.net });
		}
		else if (bootstraps.length > 0 && bootstraps[bootstraps.length - 1].next === '' && placements.length >= 2
			&& placements[placements.length - 2].designator === bootstraps[bootstraps.length - 1].part) {
			bootstraps[bootstraps.length - 1].next = designator;
		}

		if (pullUp)
			pullUps.push({ part: designator, ...pullUp, busStart, compact });
		if (dividerExtra) {
			const nodeKey = keysOnNet(entry, dividerExtra.node)[0];
			if (nodeKey)
				dividerExtra.extras.push({ part: designator, nodeKey });
		}
		if (dividerSeries) {
			const nodeKey = keysOnNet(entry, dividerSeries.node)[0];
			if (nodeKey)
				dividerSeries.series = { part: designator, nodeKey };
		}
		if (filterHead)
			filters.push({ part: designator, ...filterHead, caps: [] });
		if (filterCap) {
			const nodeKey = keysOnNet(entry, filterCap.node)[0];
			if (nodeKey)
				filterCap.caps.push({ part: designator, nodeKey });
		}
		if (pullDown) {
			const nodeKey = keysOnNet(entry, pullDown)[0];
			const groundKey = Object.entries(entry.pins ?? {}).find(([, raw]) => isGroundNet(sanitiseNetName(raw ?? '')))?.[0];
			if (nodeKey && groundKey)
				pullDowns.push({ part: designator, nodeKey, groundKey, node: pullDown });
		}
		columnRow = dividerTop || dividerBottom || pullUp || pullDown || (joinsColumns && rowGoesOn) ? (entry.group ?? '') : '';

		if (dividerTop && follower) {
			pendingDivider = { top: designator, bottom: '', ...dividerTop, lowerEntry: follower, extras: [] };
		}
		else if (dividerBottom) {
			const ownNode = findPin(pins, dividerBottom.bottomNodeKey);
			const above = placements.find(placed => placed.designator === dividerBottom.top);
			const aboveNode = above ? findPin(above.pins, dividerBottom.topNodeKey) : undefined;
			// Alignment must be exact, or each keeps its own drawing.
			if (ownNode && aboveNode && Math.abs(ownNode.x - aboveNode.x) < 0.001
				&& Math.abs(aboveNode.y - DIVIDER_GAP - ownNode.y) < 0.001) {
				const { lowerEntry: _unused, ...divider } = dividerBottom;
				dividers.push({ ...divider, bottom: designator, extras: [] });
			}
			else {
				problems.push(`${dividerBottom.node}: divider ${dividerBottom.top}-${designator} not aligned, labelled instead`);
			}
			pendingDivider = undefined;
		}
		else {
			pendingDivider = undefined;
		}

		// When the run of decouplers ends — the next part is not another on this rail — close
		// the tail; see closeTail.
		const railNet = tailNetOf(entry);
		const railGoesOn = railNet !== undefined && follower !== undefined
			&& groupOf(follower) === groupOf(entry) && tailNetOf(follower) === railNet;
		const tailEnd = railNet !== undefined && !railGoesOn
			? closeTail(placements, rowStart, taps)
			: undefined;

		if (tailEnd !== undefined) {
			for (const member of placements.slice(rowStart)) {
				rowFloor = Math.min(rowFloor, member.box.minY - member.reach.down);
				columnRight = Math.max(columnRight, member.box.maxX + member.reach.right);
			}
			columnRight = Math.max(columnRight, tailEnd);
		}

		if (plan && target && commitTap(plan, placements[placements.length - 1], taps, problems)) {
			// The row may have been lowered and the shunts now hang below the wire, so the row
			// floor and column width are recomputed over the whole row.
			for (const member of placements.slice(rowStart)) {
				rowFloor = Math.min(rowFloor, member.box.minY - member.reach.down);
				columnRight = Math.max(columnRight, member.box.maxX + member.reach.right);
			}
		}

		// Is the next component wired straight to this one? A direct pair has no stubs
		// between them, so no room has to be left for labels there.
		// If a bootstrap part follows, the real neighbour on the main row is the one after it (L1).
		const skipBootstrap = follower !== undefined && order[index + 2] !== undefined
			&& bootstrapOf(entry, follower, order[index + 2]) !== undefined;
		const rowFollower = skipBootstrap ? order[index + 2] : follower;
		const shared = rowFollower !== undefined ? directNet(entry, rowFollower, totals) : undefined;
		// Sharing a net is not the same as being wired straight together — see directWireFits.
		const followerUpright = rowFollower !== undefined
			&& wantsUpright(rowFollower, Boolean(order[index + (skipBootstrap ? 3 : 2)] && linksTo(order[index + (skipBootstrap ? 3 : 2)], rowFollower)));
		const joint = shared !== undefined && rowFollower !== undefined
			&& directWireFits(entry, rowFollower, upright, followerUpright)
			? shared
			: undefined;
		const jointGap = joint !== undefined && (totals.get(joint) ?? 0) > 2
			? labelStub(joint, false) * 2
			: BODY_MARGIN * 2;
		// A pair that shares a net but cannot be wired is the dangerous one, and reach.right
		// alone does not cover it: an upright two-pin part has no pins on its right at all, so
		// reach.right is 0 and the ordinary gap shrinks to twice LABEL_CLEARANCE — tighter than
		// the very jointGap that was just rejected. Take the larger of the two so this change
		// can only ever widen a gap, never narrow one.
		// Capacitors hanging on a divider's node wire go at BUS_PITCH, not under the 2 × BODY_MARGIN
		// floor: they share the node and ground, and the floor stretched the pitch to 85.
		const onNodeWire = dividerExtra !== undefined || (dividerBottom !== undefined && extraFollows(dividerBottom.node));
		const openGap = shared !== undefined && !onNodeWire
			? Math.max(reach.right + (LABEL_CLEARANCE * 2), BODY_MARGIN * 2)
			: reach.right + (LABEL_CLEARANCE * 2);

		rowGap = Math.max(rowGap, BODY_MARGIN * 2);
		rowFloor = Math.min(rowFloor, box.minY - reach.down);
		lastBodyX = box.minX;
		lastBottom = box.minY - reach.down;
		columnRight = Math.max(columnRight, box.maxX + reach.right);
		// A direct pair has no stubs between them, so reach does not apply on that side:
		// only the joining wire itself has to fit.
		// Both reaches already carry their own allowance for body and text; adding a whole
		// BODY_MARGIN on top counts it a third time, which is what left nearly an inch of
		// blank between two decoupling capacitors.
		cursorX = joint === undefined
			? snap(box.maxX + openGap)
			: snap(box.maxX + jointGap);

		// The tail moved the capacitors and ends in a port: the next part goes after the port.
		if (tailEnd !== undefined)
			cursorX = snap(tailEnd + (LABEL_CLEARANCE * 2));

		// The bootstrap part sits under the chip, not on the main row: the next part goes after the chip.
		if (bootstrap)
			cursorX = cursorBefore;
	}

	// The last block never reached a boundary check inside the loop.
	finishGroup();

	wireUp(canvas, placements, taps, dividers, bootstraps, pullUps, filters, pullDowns, leadIns, problems, options.crossPageNets);

	// The boxes come last: the coordinates settle once the wiring is done, and a box is
	// artwork — it takes no part in any net.
	drawGroupBoxes(canvas, placements);

	// Only a component whose own pins leave the sheet counts, not the room it reserves for
	// labels: counting that cries wolf on pages that sit squarely inside the paper.
	const outside = placements
		.filter(({ box }) => box.minX < area.left
			|| box.maxX > area.left + area.width
			|| box.minY < area.bottom
			|| box.maxY > area.bottom + area.height)
		.map(placement => placement.designator);

	return {
		parts: canvas.parts.map(part => ({
			ref: part.ref, x: part.x, y: part.y, rotation: part.rotation, mirror: part.mirror, pins: part.readPins(),
		})),
		wires: canvas.wires,
		flags: canvas.flags,
		boxes: canvas.boxes,
		problems,
		outside,
	};
}
