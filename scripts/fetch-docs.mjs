// Builds the versioned documentation (D8, V03, V07) from the docs/ folder of kasmin-org/kasmin:
// - every release (every vX.Y.Z tag) under its full version number, dots kept: docs/0.43.1/… and de/docs/0.43.1/…
//   (all patches of the newest minor versions; of older minor versions only the newest patch, see fullMinors below);
// - "latest" (the newest release, again) and "dev" (the develop branch).
// Starlight's slugger would turn the folder "0.43.1" into the address "0431", so every page gets its slug in the
// frontmatter (Astro's glob loader takes a frontmatter slug as it is). Older addresses (docs/0.43/…, docs/043/…) are
// redirects, see htaccessRules in src/doc-versions.mjs.
// Output: src/content/docs/docs/<slug>/…, German pages in src/content/docs/de/docs/<slug>/…, and src/versions.json for
// the version menu, the docs menu and the redirects (scripts/htaccess.mjs).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { exportPath, isImage, pageOf, rewriteLinks } from '../src/doc-links.mjs';
import { minorOf, releasesToExport, versionSlug } from '../src/doc-versions.mjs';

const repo = process.env.KASMIN_REPO ?? 'https://github.com/kasmin-org/kasmin.git';
const devBranch = process.env.KASMIN_DEV_BRANCH ?? 'develop';
// Every patch of the newest fullMinors minor versions gets its own docs; of older minor versions only the newest
// patch, an older patch redirects to it. Every exported version adds about 80 pages (English and German) and 4–9 MB
// to the site; the old patches of a minor version only fix bugs, so their docs hardly differ. See the README.
const fullMinors = Number(process.env.KASMIN_DOCS_FULL_MINORS ?? 10);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kasmin-docs-'));
const git = (...args) => execFileSync('git', args, { cwd: tmp, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();

// A full clone (a few MB): a clone without file contents would fetch every page one by one over the network.
execFileSync('git', ['clone', '--quiet', '--no-checkout', repo, tmp]);
const releases = releasesToExport(git('tag', '--list', 'v*.*.*').split('\n'), fullMinors);

const out = 'src/content/docs/docs';
// The German documentation (docs/de/… in the repository, from 0.27) goes to the German locale; where a page or a whole
// version has no German text, Starlight shows the English one there.
const outDe = 'src/content/docs/de/docs';
fs.rmSync(out, { recursive: true, force: true });
fs.rmSync(outDe, { recursive: true, force: true });
const versions = [];

function exportDocs(ref, slug, label, { current = false, alias = false, release = true } = {}) {
	fs.mkdirSync(path.join(out, slug), { recursive: true });
	const files = new Set(git('ls-tree', '-r', '--name-only', ref).split('\n'));
	// Links to files outside the docs (CHANGELOG.md) lead to GitHub, in the same version.
	const github = `https://github.com/kasmin-org/kasmin/{type}/${release ? ref : devBranch}`;
	const pages = [];
	for (const file of files) {
		if (!file.startsWith('docs/')) continue;
		const target = exportPath(file, slug);
		if (isImage(file)) {
			fs.mkdirSync(path.dirname(target), { recursive: true });
			fs.writeFileSync(target, execFileSync('git', ['show', `${ref}:${file}`], { cwd: tmp, maxBuffer: 64 << 20 }));
			continue;
		}
		const info = pageOf(file);
		if (!info) continue;
		const { german, page } = info;
		let text = git('show', `${ref}:${file}`);
		const h1 = text.match(/^# (.+)$/m);
		const title = h1 ? h1[1].trim() : path.basename(page);
		text = text.replace(/^# .+\n+/m, '');
		text = rewriteLinks(text, { file, slug, files, github, missing: (link) => console.warn(`${ref}: ${file} links to ${link}, which does not exist`) });
		fs.mkdirSync(path.dirname(target), { recursive: true });
		// The slug keeps the dots of the version number; the page names in the repository are already lower case.
		const pageSlug = `${german ? 'de/' : ''}docs/${slug}/${page}`;
		fs.writeFileSync(target, `---\ntitle: ${JSON.stringify(title)}\nslug: ${JSON.stringify(pageSlug)}\n---\n\n${text}`);
		if (!german) pages.push(page);
	}
	const version = release ? versionSlug(ref) : null;
	versions.push({ slug, label, version, minor: version && minorOf(ref), ref, current, alias, pages });
}

if (releases.length > 0) {
	const [newest] = releases;
	exportDocs(newest, 'latest', `${versionSlug(newest)} (latest)`, { current: true });
	// The newest release also under its own number: help links name the installed version (V04) and must still work
	// after the next release. Not listed in the version menu: there it is the "latest" entry.
	exportDocs(newest, versionSlug(newest), versionSlug(newest), { alias: true });
	for (const tag of releases.slice(1)) exportDocs(tag, versionSlug(tag), versionSlug(tag));
}
exportDocs(`origin/${devBranch}`, 'dev', 'development', { current: releases.length === 0, release: false });

fs.writeFileSync('src/versions.json', JSON.stringify(versions, null, 2) + '\n');
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`Docs exported: ${versions.map((v) => `${v.label} (${v.pages.length} pages)`).join(', ')}`);
