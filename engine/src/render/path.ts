import type { Item } from '../types.ts';

const n = (value: number): string => String(Math.round(value * 100) / 100);

/** SVG path data for everything but text; PDF and SVG both draw from this. `flip` turns Y down. */
export function pathOf(item: Exclude<Item, { t: 'text' }>, flip: (y: number) => number): string {
	if (item.t === 'line' || item.t === 'poly') {
		const steps: string[] = [];
		for (let i = 0; i < item.points.length; i += 2)
			steps.push(`${i ? 'L' : 'M'}${n(item.points[i])} ${n(flip(item.points[i + 1]))}`);
		return steps.join('') + (item.t === 'poly' ? 'Z' : '');
	}

	const at = (angle: number): string => {
		const a = (angle * Math.PI) / 180;
		return `${n(item.cx + (item.r * Math.cos(a)))} ${n(flip(item.cy + (item.r * Math.sin(a))))}`;
	};
	const r = n(item.r);
	if (item.t === 'circle')
		return `M${at(0)}A${r} ${r} 0 1 0 ${at(180)}A${r} ${r} 0 1 0 ${at(360)}Z`;

	// Counter-clockwise from `from` to `to`; with Y turned down that is sweep 0.
	return `M${at(item.from)}A${r} ${r} 0 ${item.to - item.from > 180 ? 1 : 0} 0 ${at(item.to)}`;
}
