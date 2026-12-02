// Checks the built site (dist/) after `astro build`: every exported version has its pages under its own address, with
// the dots of the version number (Starlight's slugger would drop them), in English and German, and the version menu of
// each page selects exactly the version of its address. Run by the CI after the build: node scripts/check-dist.mjs
import fs from 'node:fs';
import versions from '../src/versions.json' with { type: 'json' };

const errors = [];
const selectedLabels = (html) =>
	[...(html.match(/<select class="version-select"[\s\S]*?<\/select>/)?.[0] ?? '').matchAll(/<option[^>]*\bselected\b[^>]*>([^<]*)<\/option>/g)].map((m) => m[1].trim());
const newest = versions.find((v) => v.current);
for (const v of versions) {
	const page = v.pages.includes('admin/installation') ? 'admin/installation' : v.pages[0];
	if (!page) continue;
	// The menu entry of a version: the newest release under its own number is the "latest" entry.
	const expected = v.alias ? newest.label : v.label;
	for (const prefix of ['', 'de/']) {
		const file = `dist/${prefix}docs/${v.slug}/${page}/index.html`;
		if (!fs.existsSync(file)) {
			errors.push(`missing: ${file}`);
			continue;
		}
		const selected = selectedLabels(fs.readFileSync(file, 'utf8'));
		if (selected.length !== 1 || selected[0] !== expected) errors.push(`${file}: menu selects ${JSON.stringify(selected)}, expected "${expected}"`);
	}
}
if (errors.length) {
	console.error(errors.join('\n'));
	process.exit(1);
}
console.log(`dist/ ok: ${versions.length} versions, each under its own address with the version selected in the menu`);
