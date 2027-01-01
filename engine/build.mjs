import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const font = name => JSON.stringify(fs.readFileSync(new URL(`assets/IBMPlexSansCondensed-${name}.ttf`, import.meta.url)).toString('base64'));

/** One library reads a data table from beside its own file; put the table into the code instead. */
const inlineData = {
	name: 'inline-data',
	setup({ onLoad }) {
		onLoad({ filter: /unicode-properties[\\/]binaryTrie\.node\.js$/ }, ({ path: file }) => {
			const table = fs.readFileSync(path.join(path.dirname(file), 'data.trie')).toString('base64');
			const source = fs.readFileSync(file, 'utf8');
			const contents = source.replace("readFileSync(new URL('./data.trie', import.meta.url))", `Buffer.from("${table}", "base64")`);
			if (contents === source)
				throw new Error('unicode-properties changed how it loads data.trie: update build.mjs');
			return { contents, loader: 'js' };
		});
	},
};

const outfile = path.resolve(import.meta.dirname, process.argv[2] ?? 'dist/vinyasa.mjs');

const { metafile } = await build({
	metafile: true,
	absWorkingDir: import.meta.dirname,
	entryPoints: ['src/cli.ts'],
	outfile,
	bundle: true,
	minify: true,
	plugins: [inlineData],
	format: 'esm',
	platform: 'node',
	target: 'node20',
	legalComments: 'none',
	define: { FONT_REGULAR: font('Regular'), FONT_BOLD: font('Bold') },
	// The PDF library is CommonJS inside: give it the globals it expects.
	banner: { js: 'import { createRequire as __cr } from "node:module"; import { fileURLToPath as __fu } from "node:url"; import { dirname as __dn } from "node:path"; const require = __cr(import.meta.url); const __filename = __fu(import.meta.url); const __dirname = __dn(__filename);' },
});

/** A few packages name their licence but ship no text. */
const MIT = by => `Copyright (c) ${by}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
const withoutFile = (name, license, by) => {
	if (license !== 'MIT' || !by)
		throw new Error(`${name}: no licence text for ${license}`);
	return MIT(by);
};

// The licences of everything inside the bundle travel with it.
const used = new Set(Object.values(metafile.outputs)
	.flatMap(output => Object.entries(output.inputs))
	.flatMap(([file, { bytesInOutput }]) => (bytesInOutput ? /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1] ?? [] : [])));
const read = file => fs.readFileSync(path.join(import.meta.dirname, file), 'utf8').replace(/\r\n/g, '\n').trim();
const sections = [...used].sort().map((name) => {
	const folder = `node_modules/${name}`;
	const { version, license, author } = JSON.parse(read(`${folder}/package.json`));
	const file = fs.readdirSync(path.join(import.meta.dirname, folder)).find(entry => /^licen[cs]e/i.test(entry));
	const by = typeof author === 'string' ? author : author?.name;
	return `${name} ${version} (${license})\n\n${file ? read(`${folder}/${file}`) : withoutFile(name, license, by)}`;
});
sections.push(`IBM Plex Sans Condensed (OFL-1.1)\n\n${read('assets/OFL.txt')}`);
fs.writeFileSync(path.join(path.dirname(outfile), 'THIRD_PARTY_LICENSES.txt'), `Third-party work inside vinyasa.mjs\n\n${sections.join(`\n\n${'-'.repeat(72)}\n\n`)}\n`);
