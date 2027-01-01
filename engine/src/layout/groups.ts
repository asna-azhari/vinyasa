import { type Canvas } from './canvas.ts';
import { GROUP_PAD, GROUP_TITLE_GAP } from './constants.ts';
import { snap } from './geometry.ts';
import { groupOf } from './nets.ts';
import { type Placed } from './place.ts';

export function drawGroupBoxes(canvas: Canvas, placements: Array<Placed>): void {
	const groups = new Map<string, Array<Placed>>();

	for (const placement of placements) {
		const name = groupOf(placement.entry);

		if (name)
			groups.set(name, [...(groups.get(name) ?? []), placement]);
	}

	for (const [name, members] of groups) {
		// The frame encloses the outer edge including labels, not the component bodies: otherwise
		// the net names hang outside it.
		const left = snap(Math.min(...members.map(m => m.box.minX - m.reach.left)) - GROUP_PAD);
		const right = snap(Math.max(...members.map(m => m.box.maxX + m.reach.right)) + GROUP_PAD);
		const bottom = snap(Math.min(...members.map(m => m.box.minY - m.reach.down)) - GROUP_PAD);
		const top = snap(Math.max(...members.map(m => m.box.maxY + m.reach.up)) + GROUP_PAD + GROUP_TITLE_GAP);

		canvas.boxes.push({ title: name, x: left, y: top, w: right - left, h: top - bottom });
	}

}
