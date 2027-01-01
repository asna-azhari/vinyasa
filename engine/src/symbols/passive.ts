import { BODY, BODY_FILL, PIN_NUMBER } from '../colors.ts';
import type { Item, PartPin, PinGeometry, SymbolKind } from '../types.ts';

const W = 1.2;
const line = (...points: number[]): Item => ({ t: 'line', points, width: W, color: BODY });
const solid = (...points: number[]): Item => ({ t: 'poly', points, width: W, color: BODY, fill: BODY });
const hollow = (...points: number[]): Item => ({ t: 'poly', points, width: W, color: BODY, fill: BODY_FILL });
const box = (x: number, y: number): Item => hollow(-x, -y, x, -y, x, y, -x, y);

/** Leads from the pin tips at x = ±20 to the body at x = ±inner. */
const leads = (inner: number): Item[] => [line(-20, 0, -inner, 0), line(inner, 0, 20, 0)];
const arrow = (x: number, y: number): Item[] => [line(x, y, x + 5, y + 5), solid(x + 6.5, y + 6.5, x + 2.8, y + 5, x + 5, y + 2.8)];

/** Anode left, cathode right. */
const diode = (...bar: number[]): Item[] => [...leads(6), hollow(-6, 6, -6, -6, 6, 0), line(...bar)];

const TWO_PIN: Partial<Record<SymbolKind, Item[]>> = {
	R: [...leads(10), box(10, 4)],
	FUSE: [...leads(10), box(10, 4), line(-10, 0, 10, 0)],
	FB: [...leads(10), { ...box(10, 4), fill: BODY } as Item],
	L: [...leads(12), ...[-9, -3, 3, 9].map((cx): Item => ({ t: 'arc', cx, cy: 0, r: 3, from: 0, to: 180, width: W, color: BODY }))],
	C: [...leads(2), line(-2, -8, -2, 8), line(2, -8, 2, 8)],
	CP: [...leads(3), hollow(-3, -8, -1, -8, -1, 8, -3, 8), solid(1, -8, 3, -8, 3, 8, 1, 8), line(-9, 5, -5, 5), line(-7, 3, -7, 7)],
	XTAL: [...leads(6), line(-6, -7, -6, 7), line(6, -7, 6, 7), hollow(-3, -8, 3, -8, 3, 8, -3, 8)],
	SW: [...leads(10), line(-10, 0, 8, 8), { t: 'circle', cx: -10, cy: 0, r: 1.5, width: W, color: BODY, fill: BODY }, { t: 'circle', cx: 10, cy: 0, r: 1.5, width: W, color: BODY, fill: BODY }],
	D: diode(6, -6, 6, 6),
	LED: [...diode(6, -6, 6, 6), ...arrow(-2, 8), ...arrow(4, 8)],
	ZENER: diode(3, -6, 6, -6, 6, 6, 9, 6),
	SCHOTTKY: diode(3, -4, 3, -6, 6, -6, 6, 6, 9, 6, 9, 4),
	TVS: [...leads(8), hollow(-8, 6, -8, -6, 0, 0), hollow(8, 6, 8, -6, 0, 0), line(-3, -6, 0, -6, 0, 6, 3, 6)],
};

/** Roles in drawing order: left then right. Parts without polarity take their pins as listed. */
const ROLES: Partial<Record<SymbolKind, [string, string]>> = {
	D: ['A', 'K'], LED: ['A', 'K'], ZENER: ['A', 'K'], SCHOTTKY: ['A', 'K'], CP: ['+', '-'],
};
const NAMES: Record<string, RegExp> = {
	'A': /^(?:A|ANODE|\+)$/i, 'K': /^(?:K|C|CATHODE|KATHODE|-)$/i,
	'+': /^(?:\+|P|POS|A|ANODE)$/i, '-': /^(?:-|N|NEG|K|C|CATHODE)$/i,
	'B': /^(?:B|BASE)$/i, 'C': /^(?:C|COLLECTOR)$/i, 'E': /^(?:E|EMITTER)$/i,
	'G': /^(?:G|GATE)$/i, 'D': /^(?:D|DRAIN)$/i, 'S': /^(?:S|SOURCE)$/i,
};

function pick(ref: string, kind: SymbolKind, pins: PartPin[], roles: string[]): PartPin[] {
	const found = roles.map(role => pins.filter(pin => NAMES[role].test(pin.name)));
	if (pins.length !== roles.length || found.some(hits => hits.length !== 1)) {
		const wanted = roles.length === 2 ? roles.join(' and ') : `${roles.slice(0, -1).join(', ')} and ${roles.at(-1)}`;
		throw new Error(`${ref}: a ${kind} symbol needs exactly the pins ${wanted}, found ${pins.map(pin => `${pin.number}=${pin.name}`).join(', ')}. `
			+ 'Fix the pin names in the part data, or use "symbol": "IC".');
	}
	return found.map(([pin]) => pin);
}

const tip = (pin: PartPin, x: number, y: number): PinGeometry => ({ number: pin.number, name: pin.name, x, y, length: 10 });

export const isTwoPin = (kind: SymbolKind): boolean => kind in TWO_PIN;

/** The pins a part has when nobody supplied data for it. */
export function defaultPins(kind: SymbolKind): PartPin[] | undefined {
	const names = ROLES[kind] ?? (['R', 'C', 'L', 'FB', 'FUSE'].includes(kind) ? ['1', '2'] : undefined);
	return names?.map(name => ({ number: name, name, type: 'passive' }));
}

export function twoPin(ref: string, kind: SymbolKind, pins: PartPin[]): { pins: PinGeometry[]; art: Item[] } {
	// A one-way TVS has an anode and a cathode; a two-way one does not.
	const oneWay = kind === 'TVS' && pins.every(pin => NAMES.A.test(pin.name) || NAMES.K.test(pin.name));
	const roles = oneWay ? ROLES.ZENER : ROLES[kind];
	const [left, right] = roles ? pick(ref, kind, pins, roles) : pins;
	return { pins: [tip(left, -20, 0), tip(right, 20, 0)], art: TWO_PIN[oneWay ? 'ZENER' : kind]! };
}

export const isTransistor = (kind: SymbolKind): boolean => ['NPN', 'PNP', 'NMOS', 'PMOS'].includes(kind);
export const isBoxed = (kind: SymbolKind): boolean => !isTwoPin(kind) && !isTransistor(kind);

/** Control pin left; the pin that sits at the higher potential in ordinary use on top. */
export function transistor(ref: string, kind: SymbolKind, pins: PartPin[]): { pins: PinGeometry[]; art: Item[] } {
	const fet = kind === 'NMOS' || kind === 'PMOS';
	const [control, main, other] = pick(ref, kind, pins, fet ? ['G', 'D', 'S'] : ['B', 'C', 'E']);
	const flipped = kind === 'PMOS' || kind === 'PNP';
	const [top, bottom] = flipped ? [other, main] : [main, other];
	const ring: Item = { t: 'circle', cx: 3, cy: 0, r: 13, width: W, color: BODY, fill: BODY_FILL };

	const art = fet
		? [
				ring, line(-20, 0, -5, 0), line(-5, -7, -5, 7),
				line(-2, -8, -2, -4), line(-2, -2, -2, 2), line(-2, 4, -2, 8),
				line(10, 20, 10, 6, -2, 6), line(10, -20, 10, -6, -2, -6),
				// The substrate runs to the source, which is on top in a PMOS.
				line(-2, 0, 5, 0, 5, flipped ? 6 : -6),
				kind === 'NMOS' ? solid(-1.5, 0, 3, 2.2, 3, -2.2) : solid(4, 0, -0.5, 2.2, -0.5, -2.2),
			]
		: [
				ring, line(-20, 0, -4, 0), line(-4, -8, -4, 8),
				line(10, 20, 10, 9, -4, 3), line(10, -20, 10, -9, -4, -3),
				kind === 'NPN' ? solid(8.5, -8.4, 3.2, -8.2, 5, -4.4) : solid(-2.5, 3.6, 1, 7.4, 2.8, 3.6),
			];
	const numbers: Item[] = [[control, -16, 2], [top, 12, 14], [bottom, 12, -18]].map(([pin, x, y]) => (
		{ t: 'text', x: x as number, y: y as number, text: (pin as PartPin).number, size: 6, anchor: 'start', color: PIN_NUMBER }));

	return { pins: [tip(control, -20, 0), tip(top, 10, 20), tip(bottom, 10, -20)], art: [...art, ...numbers] };
}
