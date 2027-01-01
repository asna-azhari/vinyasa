import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { composePages } from './compose.ts';
import { classifyPin, sanitiseNetName, withoutSheetRefs } from './layout/nets.ts';
import { fetchPart } from './parts/easyeda.ts';
import { hasPart, checkPart, loadPart, savePart } from './parts/store.ts';
import { toPdf } from './render/pdf.ts';
import { toSvg } from './render/svg.ts';
import { bomPages, bomRows, partKey, valueOf } from './scene/bom.ts';
import { notesPages, placeNotes } from './scene/notes.ts';
import { schematicItems } from './scene/schematic.ts';
import { sheetItems } from './scene/sheet.ts';
import { scaleItems } from './scene/text.ts';
import { loadProject, resolvePins } from './spec.ts';
import { makeSymbol } from './symbols/index.ts';
import type { Drawing, Finding, Item, Note, Page, PartData, Project, Scene, SpecEntry, SymbolDef } from './types.ts';
import { findSymbolOverlaps, findTextOverlaps, verifyDesign } from './verify.ts';

export interface BuildResult { findings: Finding[]; pdf?: string }

/** Pins 1 and 2, either way round: such a part can be drawn when its data cannot be had. */
const needsNoData = (entry: SpecEntry): boolean => !entry.part && !entry.symbol && /^(?:R|C|L|FB|F)\d/i.test(entry.ref);

/** Part data for every key in the design: from `parts/`, or downloaded once and kept there. */
async function gatherParts(folder: string, project: Project, findings: Finding[]): Promise<Map<string, PartData>> {
	const users = new Map<string, string[]>();
	const entries = project.pages.flatMap(page => page.entries);
	for (const entry of entries) {
		const key = partKey(entry);
		if (key)
			users.set(key, [...(users.get(key) ?? []), entry.ref]);
	}

	const parts = new Map<string, PartData>();
	for (const [key, refs] of users) {
		try {
			let part = loadPart(folder, key);
			if (!part) {
				if (!/^C\d+$/.test(key))
					throw new Error(`parts/${key}.json not found`);
				part = await fetchPart(key);
				savePart(folder, key, part);
			}
			parts.set(key, part);
			findings.push(...checkPart(key, part, refs));
		}
		catch (error) {
			const plain = entries.filter(entry => partKey(entry) === key).every(needsNoData) && !hasPart(folder, key);
			findings.push({ level: plain ? 'warning' : 'error', code: 'UNKNOWN_PART',
				message: `${refs.join(', ')}: ${(error as Error).message}${plain ? `. Drawn without it: check that ${key} is the right part` : ''}` });
		}
	}
	return parts;
}

/** Give every part its symbol, and every pin its net (or `NC`, or nothing) keyed by pin number. */
function prepare(page: Page, parts: Map<string, PartData>, findings: Finding[]): { page: Page; symbols: Map<string, SymbolDef>; values: Map<string, string> } {
	const symbols = new Map<string, SymbolDef>();
	const values = new Map<string, string>();
	const entries: SpecEntry[] = [];

	for (const entry of page.entries) {
		const key = partKey(entry);
		const part = key ? parts.get(key) : undefined;
		if (key && !part && findings.some(f => f.level === 'error' && f.code === 'UNKNOWN_PART' && f.message.split(':')[0].split(', ').includes(entry.ref)))
			continue; // already reported by gatherParts

		const value = valueOf(entry, part);
		if (!value)
			findings.push({ level: 'warning', code: 'NO_VALUE', page: page.file, message: `${entry.ref} has no value` });

		let symbol: SymbolDef;
		try {
			symbol = makeSymbol(entry, part, value + (entry.dnp ? ' DNP' : ''));
		}
		catch (error) {
			findings.push({ level: 'error', code: 'INVALID', page: page.file, message: (error as Error).message });
			continue;
		}

		const resolved = resolvePins(entry, symbol.pins);
		findings.push(...resolved.findings.map(finding => ({ ...finding, page: page.file })));
		const silent = new Set(resolved.unlisted);
		const pins = Object.fromEntries(symbol.pins.map(({ number }) => [number, resolved.nets[number] ?? (silent.has(number) ? '' : 'NC')]));
		const ports = Object.fromEntries(Object.entries(entry.ports ?? {}).flatMap(([name, direction]) =>
			resolvePins({ ref: entry.ref, pins: { [name]: 'x' } }, symbol.pins).matched.map(number => [number, direction])));

		symbols.set(entry.ref, symbol);
		values.set(entry.ref, value);
		entries.push({ ...entry, pins, ports });
	}

	return { page: { ...page, entries }, symbols, values };
}

/** Pages each net appears on, and how many pins it has there. */
function netUse(pages: Page[]): Map<string, Map<string, number>> {
	const use = new Map<string, Map<string, number>>();
	for (const page of pages) {
		for (const raw of page.entries.flatMap(entry => Object.values(entry.pins))) {
			const net = sanitiseNetName(raw);
			if (!raw || raw === 'NC')
				continue;
			const on = use.get(net) ?? new Map<string, number>();
			on.set(page.file, (on.get(page.file) ?? 0) + 1);
			use.set(net, on);
		}
	}
	return use;
}

/** The page as it is drawn: a signal that goes on elsewhere carries the sheet numbers in its label. */
function withSheetRefs(page: Page, pages: Page[], use: Map<string, Map<string, number>>): { entries: SpecEntry[]; labels: Set<string> } {
	const labels = new Set<string>();
	const label = (raw: string): string => {
		const net = sanitiseNetName(raw);
		const elsewhere = pages.flatMap((other, i) => (other.file !== page.file && use.get(net)?.has(other.file) ? [i + 1] : []));
		if (!raw || raw === 'NC' || classifyPin(net) || !elsewhere.length)
			return raw;
		labels.add(`${net} [${elsewhere.join(',')}]`);
		return `${net} [${elsewhere.join(',')}]`;
	};
	const entries = page.entries.map(entry => ({
		...entry, pins: Object.fromEntries(Object.entries(entry.pins).map(([number, net]) => [number, label(net)])),
	}));
	return { entries, labels };
}

/** The checks compare against the netlist, which knows nothing of sheet numbers. */
const plainNames = (drawing: Drawing): Drawing => ({
	...drawing,
	wires: drawing.wires.map(wire => (wire.net ? { ...wire, net: withoutSheetRefs(wire.net) } : wire)),
	flags: drawing.flags.map(flag => ({ ...flag, net: withoutSheetRefs(flag.net) })),
});

/** Everything that decides the drawing, whatever the formatting of the files. */
function designHash(folder: string, project: Project, parts: Map<string, PartData>): string {
	const read = (file: string): unknown => JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8').replace(/^\uFEFF/, ''));
	const { review: _, ...head } = read('project.json') as Record<string, unknown>;
	const content = [head, ...project.pages.map(page => read(page.file)), [...parts].sort(([a], [b]) => (a < b ? -1 : 1))];
	return crypto.createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16);
}

/** A design that cannot be read has no hash; its errors are reported elsewhere. */
function hashOf(folder: string, project: Project, parts: Map<string, PartData>, findings: Finding[]): string {
	return findings.some(finding => finding.level === 'error') ? '' : designHash(folder, project, parts);
}

const describe = (finding: Finding): string => `${finding.code}${finding.page ? ` [${finding.page}]` : ''} ${finding.message}`;

export function reportText(project: Project, findings: Finding[], remarks: string[]): string {
	const list = (title: string, lines: string[]): string => `${title}: ${lines.length}\n${lines.map(text => `  - ${text}\n`).join('')}`;
	const errors = findings.filter(finding => finding.level === 'error').map(describe);
	const warnings = findings.filter(finding => finding.level === 'warning').map(describe);
	return `${project.title}, revision ${project.revision}\n\n${list('Errors', errors)}\n${list('Warnings', warnings)}`
		+ (remarks.length ? `\n${list('Layout remarks', remarks)}` : '');
}

/** Write through a temporary file, so a failure never leaves half a PDF or harms the old one. */
function replaceFile(file: string, data: Buffer): void {
	const temporary = `${file}.tmp`;
	fs.writeFileSync(temporary, data);
	try {
		fs.renameSync(temporary, file);
	}
	catch (error) {
		fs.rmSync(temporary, { force: true });
		if (['EBUSY', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? ''))
			throw new Error(`${file} is open in another program: close it and run again`);
		throw error;
	}
}

/** Everything but the files: the finished sheets and what the checks found. */
export async function drawDesign(folder: string): Promise<{ project: Project; findings: Finding[]; sheets: Scene[]; remarks: string[] }> {
	const root = path.resolve(folder);
	const { project, findings } = loadProject(root);
	const parts = await gatherParts(root, project, findings);
	const prepared = project.pages.map(page => prepare(page, parts, findings));
	const use = netUse(prepared.map(({ page }) => page));

	for (const [net, on] of use) {
		if (on.size > 1 && !classifyPin(net) && [...on.values()].includes(2)) {
			findings.push({ level: 'warning', code: 'EASYEDA_SPLIT', message: `${net} crosses pages; if this JSON is imported into EasyEDA, `
				+ 'check that its wire carries the name there' });
		}
	}

	const composed = composePages(prepared.map(({ page, symbols, values }) => {
		const { entries, labels } = withSheetRefs(page, project.pages, use);
		return { page: { ...page, entries }, symbols, values, labels };
	}));
	const drawn = prepared.map((item, i) => ({ ...item, ...composed[i] }));
	findings.push(...verifyDesign(drawn.map(({ page, drawing }) => ({ file: page.file, entries: page.entries, drawing: plainNames(drawing) }))));

	const reviewed = project.review !== undefined && project.review.hash === hashOf(root, project, parts, findings);
	if (project.review && !reviewed)
		findings.push({ level: 'warning', code: 'INVALID', page: 'project.json', message: 'the design changed after its review: review is outdated' });

	const overflow: { page: string; note: Note }[] = [];
	const sheets: { title: string; items: Item[] }[] = drawn.map(({ page, drawing, scale, symbols, values }) => {
		const notes = placeNotes(page.notes);
		overflow.push(...notes.overflow.map(note => ({ page: page.title, note })));
		const items = [...scaleItems(schematicItems(page, drawing, symbols, values), scale), ...notes.items];
		findings.push(...[...findSymbolOverlaps(drawing, symbols), ...findTextOverlaps(items)].map(finding => ({ ...finding, page: page.file })));
		return { title: page.title, items };
	});
	sheets.push(...notesPages(overflow, findings).map(items => ({ title: 'Notes and checks', items })));
	sheets.push(...bomPages(bomRows(project, parts)).map(items => ({ title: 'Bill of materials', items })));

	const status = { findings, reviewed, usesEasyeda: [...parts.values()].some(part => part.source === 'easyeda') };
	const scenes: Scene[] = sheets.map(({ title, items }, i) => ({
		width: 1655, height: 1170, items: [...sheetItems(project, { title, index: i + 1, total: sheets.length }, status), ...items],
	}));
	return { project, findings, sheets: scenes, remarks: drawn.flatMap(({ page, drawing }) => drawing.problems.map(problem => `[${page.file}] ${problem}`)) };
}

export async function buildProject(folder: string, options: { write: boolean }): Promise<BuildResult> {
	const root = path.resolve(folder);
	const { project, findings, sheets, remarks } = await drawDesign(root);
	const failed = findings.some(finding => finding.level === 'error');
	if (!options.write || !fs.existsSync(path.join(root, 'project.json')))
		return { findings };

	const out = path.join(root, 'out');
	const pdf = path.join(out, `${path.basename(root)}.pdf`);
	fs.mkdirSync(out, { recursive: true });
	const stale = failed && fs.existsSync(pdf) ? `\nNo PDF was made. ${path.basename(pdf)} in this folder is from an earlier run.\n` : '';
	fs.writeFileSync(path.join(out, 'report.txt'), reportText(project, findings, remarks) + stale);
	if (failed)
		return { findings };

	const pdfData = await toPdf(sheets, { title: project.title, author: project.author });
	try {
		replaceFile(pdf, pdfData);
	}
	catch (error) {
		fs.appendFileSync(path.join(out, 'report.txt'), `\nThe PDF was not written: ${(error as Error).message}\n`);
		throw error;
	}
	project.pages.forEach((page, i) => fs.writeFileSync(path.join(out, `${page.file.slice(0, page.file.length - path.extname(page.file).length).replace(/^\.[\\/]/, '').replace(/[\\/]+/g, '-')}.svg`), toSvg(sheets[i])));

	return { findings, pdf };
}

/** Record that a second reader has checked the design as it is now. */
export async function markReviewed(folder: string): Promise<void> {
	const root = path.resolve(folder);
	const { findings } = await buildProject(root, { write: false });
	if (findings.some(finding => finding.level === 'error'))
		throw new Error('the design still has errors: fix them before marking it reviewed');

	const { project } = loadProject(root);
	const parts = await gatherParts(root, project, []);
	const file = path.join(root, 'project.json');
	const head = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>;
	head.review = { by: 'AI', date: new Date().toISOString().slice(0, 10), hash: designHash(root, project, parts) };
	fs.writeFileSync(file, `${JSON.stringify(head, null, 2)}\n`);
}
