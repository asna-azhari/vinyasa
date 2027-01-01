export type PortDirection = 'IN' | 'OUT' | 'BI';
export type FlagKind = 'Power' | 'Ground' | 'AnalogGround' | 'ProtectGround';

/** A pin's connection point (its tip), in canvas units with +Y up. */
export interface PinGeometry { number: string; name: string; x: number; y: number; length: number }
export interface SymbolGeometry {
	pins: PinGeometry[];
	center: { x: number; y: number };
	/** Body plus the ref and value above it, for symbols whose pins do not show how large they are. */
	outline?: { minX: number; minY: number; maxX: number; maxY: number };
}
export interface Area { left: number; bottom: number; width: number; height: number }

export interface SpecEntry {
	ref: string;
	lcsc?: string;
	/** Name of the file in `parts/` when there is no LCSC number. */
	part?: string;
	symbol?: string;
	value?: string;
	dnp?: boolean;
	/** Functional block; components sharing a name get one titled box. */
	group?: string;
	rotation?: number;
	mirror?: boolean;
	/** Start a new row within the block. */
	newRow?: boolean;
	/** Set by the engine: drawn as a box, so never one of the two-pin patterns, whatever its pin count. */
	boxed?: boolean;
	/** Pin number (or name) to net name. */
	pins: Record<string, string>;
	/** Direction of the port drawn on a power pin, keyed like `pins`. */
	ports?: Record<string, PortDirection>;
}

export interface PlacedPart { ref: string; x: number; y: number; rotation: number; mirror: boolean; pins: PinGeometry[] }
export interface Wire { line: number[]; net?: string; labelAt?: { x: number; y: number } }
export interface Flag { kind: FlagKind | `Port-${PortDirection}`; net: string; x: number; y: number; rotation: number }
/** `y` is the top edge; the height runs down. */
export interface GroupBox { title: string; x: number; y: number; w: number; h: number }

export interface Drawing {
	parts: PlacedPart[];
	wires: Wire[];
	flags: Flag[];
	boxes: GroupBox[];
	/** Layout remarks: a preferred drawing that had to fall back to a label. */
	problems: string[];
	/** Refs whose body left the drawing area. */
	outside: string[];
}

export interface Finding {
	level: 'error' | 'warning';
	code: 'SHORT' | 'MERGE' | 'SPLIT' | 'FLOAT' | 'UNKNOWN_PIN' | 'UNKNOWN_PART' | 'DUPLICATE' | 'OUTSIDE' | 'INVALID'
		| 'UNLISTED_PIN' | 'SINGLE_PIN_NET' | 'TEXT_OVERLAP' | 'SYMBOL_OVERLAP' | 'NO_VALUE' | 'UNVERIFIED' | 'PIN_COUNT' | 'EASYEDA_SPLIT';
	page?: string;
	message: string;
}

export type PinType = 'input' | 'output' | 'power' | 'ground' | 'bidir' | 'passive' | 'nc';
export interface PartPin { number: string; name: string; type: PinType; /** Pins sharing a group are drawn together. */ group?: string }
export interface PartData {
	mpn: string;
	manufacturer: string;
	package: string;
	value?: string;
	lcsc?: string;
	source: 'easyeda' | 'datasheet';
	datasheet?: { title: string; page: string };
	/** True only after the pin table was compared with the datasheet page named above. */
	verified: boolean;
	pins: PartPin[];
}

export interface Note { group?: string; text: string; source?: string }
export interface Page { file: string; title: string; entries: SpecEntry[]; notes: Note[] }
export interface Review { by: string; date: string; hash: string }
export interface Project {
	title: string; revision: string; date: string; author: string; company: string; status: string;
	review?: Review;
	pages: Page[];
}

/** Drawing primitives, in canvas units with +Y up. Text `y` is the baseline; `size` is the em height. */
export type Item =
	| { t: 'line'; points: number[]; width: number; color: string }
	| { t: 'poly'; points: number[]; width: number; color: string; fill?: string }
	| { t: 'arc'; cx: number; cy: number; r: number; from: number; to: number; width: number; color: string }
	| { t: 'circle'; cx: number; cy: number; r: number; width: number; color: string; fill?: string }
	| { t: 'text'; x: number; y: number; text: string; size: number; anchor: 'start' | 'middle' | 'end'; color: string;
		bold?: boolean; rotate?: 0 | 90; link?: string };

export type SymbolKind = 'R' | 'C' | 'CP' | 'L' | 'FB' | 'D' | 'ZENER' | 'SCHOTTKY' | 'TVS' | 'LED' | 'NPN' | 'PNP' | 'NMOS' | 'PMOS'
	| 'XTAL' | 'FUSE' | 'SW' | 'CONN' | 'IC';

export interface SymbolDef extends SymbolGeometry {
	kind: SymbolKind;
	art: Item[];
}

export interface Scene { width: 1655; height: 1170; items: Item[] }
