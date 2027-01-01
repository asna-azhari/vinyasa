import path from 'node:path';
import { buildProject, markReviewed } from './build.ts';
import { fetchPart } from './parts/easyeda.ts';
import { loadPart, savePart } from './parts/store.ts';

const USAGE = `Usage:
  vinyasa build <folder>        draw the design: <folder>/out/<name>.pdf
  vinyasa check <folder>        report problems without drawing
  vinyasa part <LCSC> <folder>  fetch pin data into <folder>/parts and list it
  vinyasa reviewed <folder>     record that a second reader checked the design as it is now`;

async function draw(folder: string, write: boolean): Promise<number> {
	const { findings, pdf } = await buildProject(folder, { write });
	for (const level of ['error', 'warning'] as const) {
		for (const finding of findings.filter(item => item.level === level))
			console.log(`${level.toUpperCase()} ${finding.code}${finding.page ? ` [${finding.page}]` : ''} ${finding.message}`);
	}
	const errors = findings.filter(finding => finding.level === 'error').length;
	console.log(`${errors} errors, ${findings.length - errors} warnings`);
	if (pdf)
		console.log(`PDF: ${pdf}`);
	else if (write)
		console.log('No PDF was made: fix the errors first.');
	return errors ? 1 : 0;
}

async function part(raw: string, folder: string): Promise<number> {
	const lcsc = raw.toUpperCase();
	if (!/^C\d+$/.test(lcsc))
		throw new Error(`"${raw}" is not an LCSC number such as C6186`);
	const known = loadPart(folder, lcsc);
	const data = known ?? await fetchPart(lcsc);
	if (!known)
		savePart(folder, lcsc, data);
	console.log(`${data.mpn} | ${data.manufacturer} | ${data.package} | ${data.verified ? 'verified' : 'UNVERIFIED'}`);
	for (const pin of data.pins)
		console.log(`${pin.number}\t${pin.name}\t${pin.type}`);
	console.log(`Saved: ${path.join(path.resolve(folder), 'parts', `${lcsc}.json`)}`);
	return 0;
}

async function main([command, ...args]: string[]): Promise<number> {
	if ((command === 'build' || command === 'check') && args.length === 1)
		return draw(args[0], command === 'build');
	if (command === 'part' && args.length === 2)
		return part(args[0], args[1]);
	if (command === 'reviewed' && args.length === 1) {
		await markReviewed(args[0]);
		console.log('Recorded. Build again to print it on the drawing.');
		return 0;
	}
	console.log(USAGE);
	return command === undefined || command === 'help' || command === '--help' ? 0 : 1;
}

main(process.argv.slice(2)).then(
	(code) => { process.exitCode = code; },
	(error: Error) => {
		console.error(error.message);
		process.exitCode = 1;
	},
);
