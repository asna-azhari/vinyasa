import { FONTS } from '../assets.ts';
import { printable } from '../scene/text.ts';
import type { Scene } from '../types.ts';
import { pathOf } from './path.ts';

const escape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function toSvg(scene: Scene): string {
	const flip = (y: number): number => Math.round((scene.height - y) * 100) / 100;
	const face = (weight: number, font: Buffer): string =>
		`@font-face{font-family:"Vinyasa";font-weight:${weight};src:url(data:font/ttf;base64,${font.toString('base64')})}`;

	const body = scene.items.map((item) => {
		if (item.t !== 'text') {
			const fill = 'fill' in item && item.fill ? item.fill : 'none';
			return `<path d="${pathOf(item, flip)}" fill="${fill}" stroke="${item.color}" stroke-width="${item.width}"/>`;
		}
		const x = Math.round(item.x * 100) / 100;
		const y = flip(item.y);
		const text = `<text x="${x}" y="${y}" font-size="${item.size}" text-anchor="${item.anchor}" fill="${item.color}"`
			+ `${item.bold ? ' font-weight="700"' : ''}${item.rotate ? ` transform="rotate(-90 ${x} ${y})"` : ''}>${escape(printable(item.text))}</text>`;
		return item.link ? `<a href="${escape(item.link)}">${text}</a>` : text;
	});

	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${scene.width} ${scene.height}" font-family="Vinyasa, 'IBM Plex Sans Condensed', sans-serif" stroke-linecap="round" stroke-linejoin="round">\n`
		+ `<style>${face(400, FONTS.regular)}${face(700, FONTS.bold)}</style>\n<rect width="100%" height="100%" fill="#fff"/>\n${body.join('\n')}\n</svg>\n`;
}
