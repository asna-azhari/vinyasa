import PDFDocument from 'pdfkit';
import { FONTS } from '../assets.ts';
import { printable } from '../scene/text.ts';
import type { Scene } from '../types.ts';
import { pathOf } from './path.ts';

/** One canvas unit is 0.01 inch. */
const POINTS = 0.72;

export function toPdf(scenes: Scene[], info: { title: string; author: string }): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		// `font: null` keeps pdfkit from loading its built-in Helvetica, whose metrics file is not
		// in the bundle.
		const doc = new PDFDocument({
			autoFirstPage: false,
			font: null as unknown as string,
			info: { Title: info.title, Author: info.author, Creator: 'Vinyasa' },
		});
		const chunks: Buffer[] = [];
		doc.on('data', (chunk: Buffer) => chunks.push(chunk));
		doc.on('end', () => resolve(Buffer.concat(chunks)));
		doc.on('error', reject);
		doc.registerFont('regular', FONTS.regular);
		doc.registerFont('bold', FONTS.bold);

		for (const scene of scenes) {
			const flip = (y: number): number => scene.height - y;
			doc.addPage({ size: [scene.width * POINTS, scene.height * POINTS], margin: 0 });
			doc.scale(POINTS).lineCap('round').lineJoin('round');

			for (const item of scene.items) {
				if (item.t !== 'text') {
					doc.path(pathOf(item, flip)).lineWidth(item.width);
					if ('fill' in item && item.fill)
						doc.fillAndStroke(item.fill, item.color);
					else
						doc.stroke(item.color);
					continue;
				}

				const text = printable(item.text);
				if (!text)
					continue;
				doc.font(item.bold ? 'bold' : 'regular').fontSize(item.size).fillColor(item.color);
				const width = doc.widthOfString(text);
				const shift = { start: 0, middle: width / 2, end: width }[item.anchor];
				const y = flip(item.y);
				doc.save();
				if (item.rotate)
					doc.rotate(-90, { origin: [item.x, y] });
				doc.text(text, item.x - shift, y, { lineBreak: false, baseline: 'alphabetic', ...(item.link ? { link: item.link } : {}) });
				doc.restore();
			}
		}
		doc.end();
	});
}
