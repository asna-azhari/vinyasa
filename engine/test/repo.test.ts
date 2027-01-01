import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8');
const SKIP = new Set(['node_modules', '.regression', '.work', '.git']);

function files(folder = ''): string[] {
	return fs.readdirSync(path.join(root, folder), { withFileTypes: true }).filter(entry => !SKIP.has(entry.name)).flatMap((entry) => {
		const name = path.posix.join(folder, entry.name);
		return entry.isDirectory() ? files(name) : [name];
	});
}

test('plugin, engine and lock file carry one version', () => {
	const { version } = JSON.parse(read('engine/package.json'));
	expect(JSON.parse(read('.claude-plugin/plugin.json')).version).toBe(version);
	expect(JSON.parse(read('engine/package-lock.json')).version).toBe(version);
});

test('every relative link in the documents leads somewhere', () => {
	const documents = files().filter(file => file.endsWith('.md') && !file.startsWith('docs/'));
	expect(documents).toEqual(expect.arrayContaining(['README.md', 'skills/vinyasa/SKILL.md']));
	for (const file of documents) {
		for (const [, target] of read(file).matchAll(/\]\((?!https?:|#)([^)#]+)[^)]*\)/g))
			expect(fs.existsSync(path.join(root, path.dirname(file), target)), `${file} -> ${target}`).toBe(true);
	}
});

test('the bundle in the repository is what the source builds', () => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'vinyasa-build-'));
	try {
		execFileSync(process.execPath, [path.join(root, 'engine/build.mjs'), path.join(folder, 'vinyasa.mjs')]);
		for (const name of ['vinyasa.mjs', 'THIRD_PARTY_LICENSES.txt'])
			expect(fs.readFileSync(path.join(folder, name), 'utf8') === read(`engine/dist/${name}`).replace(/\r\n/g, '\n'), `${name}: run npm run build`).toBe(true);
	}
	finally {
		fs.rmSync(folder, { recursive: true, force: true });
	}
}, 30_000);

test('no local paths or addresses are published', () => {
	const own = files().filter(file => /\.(?:md|json|ts|mjs|txt|svg)$/.test(file) && !/^engine\/dist\/|package-lock|OFL|repo\.test/.test(file));
	for (const file of own)
		expect(read(file).replace(/base64,[^)]*/g, ''), file).not.toMatch(/\b[CD]:[\\/]|[\w.]+@[\w-]+\.[a-z]{2,}/i);
});
