export const GRID = 5;

export const SHEET_MARGIN = 40;

/**
 * The width of one character of a net name, in canvas units.
 *
 * Read out of the exported PDF exactly, not estimated: the type is set at 7.2 pt and the font is
 * a CID font whose `/W [1 95 500]` gives every glyph a flat 500/1000 em. So 7.2 × 0.5 = 3.6 pt,
 * and at 0.72 pt per unit that is exactly 5 units.
 */
export const CHAR_WIDTH = 5;

/** The least gap left between a net name and its pin. */
export const LABEL_CLEARANCE = 5;

/**
 * How much the symbol body and its designator and value text take beyond the pin extent.
 *
 * The pin box measures none of this: an upright capacitor's plates are wider than the vertical
 * line its pins make, a flat resistor's body is taller than the horizontal one, and a value
 * like "TS-1088-AR02016" is longer than the part it belongs to. No API reports a symbol's
 * bounds, so this is a generous flat allowance — too much space costs nothing next to two
 * components sitting on top of each other.
 */
export const BODY_MARGIN = 30;

/** Designator and value sit below the body. */
export const TEXT_BELOW = 20;

/** The group box: how far the frame sits from its contents, and how much room the title gets. */
export const GROUP_PAD = 25;

export const GROUP_TITLE_GAP = 25;

/** How far below the box's top edge the title's baseline sits. */
export const GROUP_TITLE_DROP = 35;

/**
 * The clearance between boxes. Without it two neighbouring frames meet exactly on one line.
 */
export const GROUP_CLEAR = 25;

export const GROUP_TITLE_SIZE = 15.748;

export const GROUP_LINE_WIDTH = 2;

/**
 * The length taken by a power or ground symbol plus the name written under it.
 */
export const FLAG_EXTENT = 35;

/**
 * A two-pin part's sideways power pin: a horizontal stub this long, ending in a net port rather
 * than a power flag.
 *
 * A power flag points up by nature (ground down), so at the end of a horizontal stub it sits right
 * against the part's designator and value — +24V_IN next to F1 crowded the "F1". A port runs on
 * along the wire, away from them.
 */
export const PORT_STUB = 20;

/**
 * From a port's anchor to where its name starts: pin 10 + body 30 + gap 5. The name itself is
 * counted separately, by its length.
 *
 * The earlier guess of 25 was 20 short, so two facing +24V ports had their names on top of each
 * other (both spanning 650–670).
 */
export const PORT_BODY = 45;

/**
 * How far below the junction wire a hanging shunt sits, joined by a short vertical wire.
 *
 * Without it the shunt's pin lands right on the wire and its body crowds the wire and the net
 * name on it.
 */
export const TAP_DROP = 10;

export const FILTER_RUN = 15;

export const FILTER_LABEL = 65;

/**
 * A pull-up's node name stands at the far end of its lower stub; a decoupler's lower pin takes a
 * ground flag.
 */
export const BUS_DROP = 25;

export const BUS_STUB = 10;

export const BUS_PITCH = 65;

export const BUS_LEAD_EXTRA = 20;

export const BUS_GROUND_STUB = 30;

export const BUS_DROP_COMPACT = 15;

/** How far the compact bus's port riser climbs. */
export const BUS_RISER = 20;

/** From a rail tail's left part to its first capacitor. */
export const TAIL_GAP = 25;

/** The gap between the divider's two resistors. */
export const DIVIDER_GAP = 20;

/** How far the rail pin rises before turning towards its port. */
export const DIVIDER_RISE = 5;

/**
 * The stub led out to the right of a divider's node. The name is written from the wire's midpoint
 * running right, so on a rightward wire it moves away from the node and the wire can stay short.
 *
 * To the right lies the gap between the two resistors' designator/value text: the upper's sits
 * more than 20 above the node, the lower's below it.
 */
export const DIVIDER_LABEL = 20;

export const SAME_POINT = 0.5;

/** How far left of the chip's right pins the bootstrap part sits. */
export const BOOTSTRAP_INSET = 35;

/** How far below the chip's lowest pin it sits. */
export const BOOTSTRAP_DROP = 55;

/** Minimum run from the SW node to the next part (L1). */
export const BOOTSTRAP_RUN = 60;

/** How far beside a chip the wire runs that ties neighbouring pins of one net together. */
export const RAIL_OUT = 10;
