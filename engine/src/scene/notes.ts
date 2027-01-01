import { ALERT, FRAME, MUTED, TEXT } from '../colors.ts';
import type { Finding, Item, Note } from '../types.ts';
import { BLOCK_LEFT, shownWarnings, STRIP_TOP } from './sheet.ts';
import { wrap } from './text.ts';

const SIZE = 8.5;
const LINE = 11;

interface Line { text: string; color: string; bold?: boolean }
interface Columns { xs: number[]; width: number; top: number; rows: number; size: number; line: number }

const textOf = (note: Note): string => `${note.group ? `${note.group}: ` : ''}${note.text}${note.source ? ` [${note.source}]` : ''}`;
const linesOf = (text: string, color: string, { size, width }: Columns): Line[] =>
	wrap(text, size, width - 10).map((line, i) => ({ text: `${i ? '' : '• '}${line}`, color }));

function place(lines: Line[], start: number, { xs, top, rows, size, line }: Columns): Item[] {
	return lines.map((entry, i): Item => {
		const at = start + i;
		return { t: 'text', x: xs[Math.floor(at / rows)] + (entry.text.startsWith('• ') || entry.bold ? 0 : 5), y: top - ((at % rows) * line), text: entry.text, size,
			anchor: 'start', color: entry.color, ...(entry.bold ? { bold: true } : {}) };
	});
}

/** Notes in the strip beside the title block. A note goes in whole or moves on whole. */
export function placeNotes(notes: Note[]): { items: Item[]; overflow: Note[] } {
	if (!notes.length)
		return { items: [], overflow: [] };

	const columns: Columns = { xs: [20, 595], width: 560, top: STRIP_TOP - 24, rows: 7, size: SIZE, line: LINE };
	const room = columns.rows * columns.xs.length;
	const items: Item[] = [{ t: 'text', x: 20, y: STRIP_TOP - 12, text: 'DESIGN NOTES', size: 8, anchor: 'start', color: MUTED, bold: true }];
	let used = 0;

	for (const [index, note] of notes.entries()) {
		const lines = linesOf(textOf(note), TEXT, columns);
		if (used + lines.length > room) {
			items.push({ t: 'text', x: BLOCK_LEFT - 10, y: STRIP_TOP - 12, text: 'More on the notes sheet', size: 8, anchor: 'end', color: ALERT });
			return { items, overflow: notes.slice(index) };
		}
		items.push(...place(lines, used, columns));
		used += lines.length;
	}
	return { items, overflow: [] };
}

/** The sheets after the schematic: notes that did not fit, then everything the checks found. */
export function notesPages(overflow: { page: string; note: Note }[], findings: Finding[]): Item[][] {
	const columns: Columns = { xs: [40, 850], width: 760, top: 1090, rows: 62, size: 10.5, line: 15 };
	const shown = shownWarnings(findings);
	const lines: Line[] = [];
	const section = (title: string, texts: string[]): void => {
		if (!texts.length)
			return;
		if (lines.length)
			lines.push({ text: '', color: TEXT });
		lines.push({ text: title, color: FRAME, bold: true }, ...texts.flatMap(text => linesOf(text, TEXT, columns)));
	};
	const place_ = (finding: Finding): string => `${finding.page ? `${finding.page}: ` : ''}${finding.message}`;

	section('Design notes', overflow.map(({ page, note }) => `${page}: ${textOf(note)}`));
	section('Pin data not checked against a datasheet', shown.filter(f => f.code === 'UNVERIFIED').map(place_));
	section('Warnings', shown.filter(f => f.code !== 'UNVERIFIED').map(place_));

	const perPage = columns.rows * columns.xs.length;
	const pages: Item[][] = [];
	for (let at = 0; at < lines.length; at += perPage) {
		pages.push([
			{ t: 'text', x: 40, y: 1120, text: 'Notes and checks', size: 20, anchor: 'start', color: TEXT, bold: true },
			...place(lines.slice(at, at + perPage), 0, columns).filter(item => item.t !== 'text' || item.text),
		]);
	}
	return pages;
}
