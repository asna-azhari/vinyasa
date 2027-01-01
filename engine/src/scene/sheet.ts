import { ALERT, FRAME, MUTED, TEXT } from '../colors.ts';
import type { Area, Finding, Item, Project } from '../types.ts';
import { clip, textWidth } from './text.ts';

const LEFT = 10;
const RIGHT = 1645;
const BOTTOM = 10;
const TOP = 1160;
/** The strip along the bottom: notes on the left, the title block on the right. */
export const STRIP_TOP = 120;
export const BLOCK_LEFT = 1165;

export const LAYOUT_AREA: Area = { left: LEFT, bottom: STRIP_TOP, width: RIGHT - LEFT, height: TOP - STRIP_TOP };
export const ATTRIBUTION = 'Part data: JLCEDA/EasyEDA Official Library';
const LINKS = ['https://lceda.cn/', 'https://easyeda.com'];

const rule = (...points: number[]): Item => ({ t: 'line', points, width: 1, color: FRAME });
const say = (x: number, y: number, text: string, size: number, color = TEXT, bold = false): Item =>
	({ t: 'text', x, y, text, size, anchor: 'start', color, ...(bold ? { bold } : {}) });

export interface SheetStatus { findings: Finding[]; reviewed: boolean; usesEasyeda: boolean }

/** `EASYEDA_SPLIT` concerns the JSON, not this drawing, so it stays out of the PDF. */
export const shownWarnings = (findings: Finding[]): Finding[] =>
	findings.filter(finding => finding.level === 'warning' && finding.code !== 'EASYEDA_SPLIT');

function checks(findings: Finding[]): string {
	const shown = shownWarnings(findings);
	const unverified = shown.filter(finding => finding.code === 'UNVERIFIED').length;
	const others = shown.length - unverified;
	const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;
	const parts = [others ? count(others, 'warning') : '', unverified ? count(unverified, 'unverified part') : ''].filter(Boolean);
	return parts.join(', ') || 'No warnings';
}

/** Border and title block. */
export function sheetItems(project: Project, sheet: { title: string; index: number; total: number }, status: SheetStatus): Item[] {
	const x = BLOCK_LEFT;
	const mid = x + 240;
	const pad = 8;
	const items: Item[] = [
		{ t: 'poly', points: [LEFT, BOTTOM, RIGHT, BOTTOM, RIGHT, TOP, LEFT, TOP], width: 1.5, color: FRAME },
		rule(LEFT, STRIP_TOP, RIGHT, STRIP_TOP),
		rule(x, BOTTOM, x, STRIP_TOP),
		rule(x, 74, RIGHT, 74), rule(x, 50, RIGHT, 50), rule(x, 26, RIGHT, 26),
		rule(mid, 26, mid, 74), rule(mid + 120, 50, mid + 120, 74),
	];
	const cell = (cx: number, y: number, width: number, caption: string, text: string, color = TEXT, bold = false): void => {
		items.push(say(cx + pad, y + 15.5, caption, 6, MUTED), say(cx + pad, y + 5, clip(text, 10, width - (pad * 2), bold), 10, color, bold));
	};
	const width = RIGHT - x - (pad * 2);

	items.push(say(x + pad, 100, clip(project.title, 17, width, true), 17, TEXT, true), say(x + pad, 81, clip(sheet.title, 12, width), 12));
	cell(x, 50, 240, project.company ? 'COMPANY / DRAWN BY' : 'DRAWN BY', [project.company, project.author].filter(Boolean).join(' / ') || '-');
	cell(mid, 50, 120, 'DATE', project.date || '-');
	cell(mid + 120, 50, 120, 'REVISION', `Rev ${project.revision}`, TEXT, true);
	const clean = checks(status.findings);
	cell(x, 26, 240, 'AUTOMATIC CHECKS', clean, clean === 'No warnings' ? TEXT : ALERT);
	cell(mid, 26, 120, 'DESIGN REVIEW', status.reviewed ? 'Reviewed by AI' : 'Not reviewed', status.reviewed ? TEXT : ALERT);
	items.push(rule(mid + 120, 26, mid + 120, 50));
	cell(mid + 120, 26, 120, 'STATUS', project.status, TEXT, true);
	items.push({ t: 'text', x: RIGHT - pad, y: 14.5, text: `Sheet ${sheet.index} of ${sheet.total}`, size: 9, anchor: 'end', color: TEXT, bold: true });

	if (status.usesEasyeda) {
		items.push(say(x + pad, 15, ATTRIBUTION, 7, MUTED));
		let at = x + pad + textWidth(ATTRIBUTION, 7) + 8;
		for (const link of LINKS) {
			items.push({ t: 'text', x: at, y: 15, text: link, size: 7, anchor: 'start', color: '#17389c', link });
			at += textWidth(link, 7) + 8;
		}
	}

	return items;
}
