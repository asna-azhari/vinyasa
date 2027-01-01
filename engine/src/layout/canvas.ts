import type { Flag, GroupBox, PinGeometry, PortDirection, SymbolGeometry, FlagKind, Wire } from '../types.ts';

/** A placed symbol. Pins are handed out as snapshots: read them again after every move. */
export class CanvasPart {
	constructor(
		readonly ref: string,
		private readonly symbol: SymbolGeometry,
		public x: number,
		public y: number,
		public rotation: number,
		public mirror: boolean,
	) {}

	moveTo(x: number, y: number): void {
		this.x = x;
		this.y = y;
	}

	rotateTo(rotation: number): void { this.rotation = rotation; }
	mirrorX(): void { this.mirror = true; }

	/** Where the body and its lettering are now, for a symbol that tells. */
	readOutline(): { minX: number; minY: number; maxX: number; maxY: number } | undefined {
		const { outline, center } = this.symbol;
		if (!outline)
			return undefined;
		const a = toWorld({ x: outline.minX, y: outline.minY }, center, this);
		const b = toWorld({ x: outline.maxX, y: outline.maxY }, center, this);
		return { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
	}

	readPins(): PinGeometry[] {
		return this.symbol.pins.map(pin => ({
			...pin,
			...toWorld(pin, this.symbol.center, this),
		}));
	}
}

/** Symbol to sheet: mirror about the centre first, then rotate counter-clockwise, then move. */
export function toWorld(
	point: { x: number; y: number },
	center: { x: number; y: number },
	at: { x: number; y: number; rotation: number; mirror: boolean },
): { x: number; y: number } {
	const dx = (point.x - center.x) * (at.mirror ? -1 : 1);
	const dy = point.y - center.y;
	const angle = (at.rotation * Math.PI) / 180;
	const cos = Math.round(Math.cos(angle));
	const sin = Math.round(Math.sin(angle));

	return { x: at.x + (dx * cos) - (dy * sin), y: at.y + (dx * sin) + (dy * cos) };
}

/** The sheet being drawn. Everything the layout produces ends up here. */
export class Canvas {
	readonly parts: CanvasPart[] = [];
	readonly wires: Wire[] = [];
	readonly flags: Flag[] = [];
	readonly boxes: GroupBox[] = [];

	place(ref: string, symbol: SymbolGeometry, x: number, y: number, rotation: number, mirror: boolean): CanvasPart {
		const part = new CanvasPart(ref, symbol, x, y, rotation, mirror);
		this.parts.push(part);
		return part;
	}

	/** A named wire carries its name at its midpoint until `nameAt` moves it. */
	wire(line: number[], net?: string): Wire {
		const wire: Wire = { line: [...line] };
		if (net) {
			wire.net = net;
			wire.labelAt = { x: (line[0] + line[line.length - 2]) / 2, y: (line[1] + line[line.length - 1]) / 2 };
		}
		this.wires.push(wire);
		return wire;
	}

	/** Move a wire's name: the text starts at (x, y) and runs +X, or +Y on a vertical wire. */
	nameAt(wire: Wire, x: number, y: number): void {
		if (wire.net)
			wire.labelAt = { x, y };
	}

	port(direction: PortDirection, net: string, x: number, y: number, rotation: number): Flag {
		return this.flag(`Port-${direction}`, net, x, y, rotation);
	}

	flag(kind: FlagKind | `Port-${PortDirection}`, net: string, x: number, y: number, rotation = 0): Flag {
		const flag: Flag = { kind, net, x, y, rotation };
		this.flags.push(flag);
		return flag;
	}
}
