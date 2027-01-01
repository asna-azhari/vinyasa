import fs from 'node:fs';

// Replaced by the build with the font files themselves, so the bundle needs nothing beside it.
declare const FONT_REGULAR: string | undefined;
declare const FONT_BOLD: string | undefined;

const fromDisk = (name: string): Buffer => fs.readFileSync(new URL(`../assets/${name}`, import.meta.url));

export const FONTS = {
	regular: typeof FONT_REGULAR === 'string' ? Buffer.from(FONT_REGULAR, 'base64') : fromDisk('IBMPlexSansCondensed-Regular.ttf'),
	bold: typeof FONT_BOLD === 'string' ? Buffer.from(FONT_BOLD, 'base64') : fromDisk('IBMPlexSansCondensed-Bold.ttf'),
};
