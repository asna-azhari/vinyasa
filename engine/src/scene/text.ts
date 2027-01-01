import * as fontkit from 'fontkit';
import { FONTS } from '../assets.ts';
import type { Item } from '../types.ts';

interface Font { unitsPerEm: number; hasGlyphForCodePoint: (code: number) => boolean; layout: (text: string) => { advanceWidth: number } }
const regular = fontkit.create(FONTS.regular) as unknown as Font;
const bold = fontkit.create(FONTS.bold) as unknown as Font;

/** Same symbol, different code point: the font has the ohm and micro signs, not the Greek letters. */
const TWINS: Record<string, string> = { '\u03A9': '\u2126', '\u03BC': '\u00B5' };
const swap = (text: string): string => [...text].map(char => TWINS[char] ?? char).join('');

export const missingGlyphs = (text: string): string[] =>
	[...new Set(swap(text))].filter(char => !/\s/.test(char) && !regular.hasGlyphForCodePoint(char.codePointAt(0)!));

/** What will actually be drawn. A character the font lacks becomes a visible question mark. */
export const printable = (text: string): string =>
	[...swap(text).replace(/\s+/g, ' ')].map(char => (char === ' ' || regular.hasGlyphForCodePoint(char.codePointAt(0)!) ? char : '?')).join('');

export function textWidth(text: string, size: number, isBold = false): number {
	const font = isBold ? bold : regular;
	return (font.layout(printable(text)).advanceWidth / font.unitsPerEm) * size;
}

/** Break text into lines no wider than `width`, splitting a word only when it has a line to itself. */
export function wrap(text: string, size: number, width: number): string[] {
	const lines: string[] = [];
	let current = '';

	for (let word of printable(text).split(' ').filter(Boolean)) {
		if (current && textWidth(`${current} ${word}`, size) <= width) {
			current = `${current} ${word}`;
			continue;
		}
		if (current)
			lines.push(current);
		while (textWidth(word, size) > width) {
			let fit = 1;
			while (textWidth(word.slice(0, fit + 1), size) <= width)
				fit += 1;
			lines.push(word.slice(0, fit));
			word = word.slice(fit);
		}
		current = word;
	}
	if (current)
		lines.push(current);
	return lines;
}

/** Shorten text to one line of at most `width`. */
export function clip(text: string, size: number, width: number, isBold = false): string {
	if (textWidth(text, size, isBold) <= width)
		return text;
	let cut = text;
	while (cut && textWidth(`${cut}...`, size, isBold) > width)
		cut = cut.slice(0, -1);
	return `${cut.trimEnd()}...`;
}

export interface Bounds { minX: number; minY: number; maxX: number; maxY: number }

/** The ink of one line of text: from just under the baseline to the top of a capital. */
export function textBounds(item: Extract<Item, { t: 'text' }>): Bounds {
	const width = textWidth(item.text, item.size, item.bold);
	const from = { start: 0, middle: -width / 2, end: -width }[item.anchor];
	const low = -item.size * 0.12;
	const high = item.size * 0.7;
	return item.rotate
		? { minX: item.x - high, maxX: item.x - low, minY: item.y + from, maxY: item.y + from + width }
		: { minX: item.x + from, maxX: item.x + from + width, minY: item.y + low, maxY: item.y + high };
}

export function boundsOf(items: Item[]): Bounds {
	const all = items.map((item): Bounds => {
		if (item.t === 'text')
			return textBounds(item);
		if (item.t === 'arc' || item.t === 'circle')
			return { minX: item.cx - item.r, maxX: item.cx + item.r, minY: item.cy - item.r, maxY: item.cy + item.r };
		const xs = item.points.filter((_, i) => i % 2 === 0);
		const ys = item.points.filter((_, i) => i % 2 === 1);
		return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
	});
	if (!all.length)
		return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
	return {
		minX: Math.min(...all.map(b => b.minX)), maxX: Math.max(...all.map(b => b.maxX)),
		minY: Math.min(...all.map(b => b.minY)), maxY: Math.max(...all.map(b => b.maxY)),
	};
}

/** Enlarge a drawing about the sheet's origin. */
export const scaleItems = (items: Item[], scale: number): Item[] => (scale === 1 ? items : items.map((item): Item => {
	if (item.t === 'text')
		return { ...item, x: item.x * scale, y: item.y * scale, size: item.size * scale };
	if (item.t === 'arc' || item.t === 'circle')
		return { ...item, cx: item.cx * scale, cy: item.cy * scale, r: item.r * scale, width: item.width * scale };
	return { ...item, points: item.points.map(value => value * scale), width: item.width * scale };
}));
