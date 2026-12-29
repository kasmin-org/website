// Follows every internal link of the built site (dist/), also the anchors, and counts per version and language what
// leads nowhere. Run after the build: npm run check:links (all versions), or with the versions to list in detail:
// node scripts/check-links.mjs latest dev site
// It only reports (as warnings in GitHub Actions): a broken link in the docs of Kasmin must not keep a release from
// being published here; it is corrected there. The docs of old releases keep the mistakes they were released with.
import fs from 'node:fs';
import path from 'node:path';

const details = process.argv.slice(2);
const files = new Set(fs.readdirSync('dist', { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => `/${path.relative('dist', path.join(e.parentPath, e.name))}`));
const decode = (s) => s.replace(/&(amp|#38);/g, '&').replace(/&(quot|#34);/g, '"').replace(/&#39;/g, "'");
const pages = [...files].filter((f) => f.endsWith('.html') && f !== '/404.html');
const read = (f) => fs.readFileSync(`dist${f}`, 'utf8');
const ids = new Map(pages.map((f) => [f, new Set([...read(f).matchAll(/\sid="([^"]*)"/g)].map((m) => decode(m[1])))]));
/** The file an address is served from. */
const fileOf = (pathname) => [`${pathname}index.html`, pathname, `${pathname}/index.html`].find((f) => files.has(f));

const counts = {};
const broken = [];
for (const file of pages) {
	const url = file.replace(/index\.html$/, '');
	const [, german, version] = /^\/(de\/)?(?:docs\/([^/]+)\/)?/.exec(url);
	const count = (counts[`${version ?? 'site'} ${german ? 'de' : 'en'}`] ??= { pages: 0, links: 0, 'no page': 0, 'no anchor': 0 });
	count.pages++;
	// The entries of the version menu are <option value="/docs/…">.
	const links = [...read(file).matchAll(/<(?:a|img|link|script|source)\b[^>]*?\s(?:href|src)="([^"]+)"|<option value="(\/[^"]+)"/g)].map((m) => decode(m[1] ?? m[2]));
	for (const link of new Set(links)) {
		if (!URL.canParse(link, `https://www.kasmin.org${url}`)) continue; // an example such as https://…/portal
		const to = new URL(link, `https://www.kasmin.org${url}`);
		if (to.hostname !== 'www.kasmin.org') continue;
		count.links++;
		const target = fileOf(decodeURIComponent(to.pathname));
		const anchor = decodeURIComponent(to.hash.slice(1));
		const problem = !target ? 'no page' : anchor && ids.has(target) && !ids.get(target).has(anchor) ? 'no anchor' : null;
		if (!problem) continue;
		count[problem]++;
		broken.push({ version: version ?? 'site', text: `${url} → ${link}: ${problem}` });
	}
}
console.table(counts);
for (const b of broken.filter((b) => details.includes(b.version))) console.log(process.env.GITHUB_ACTIONS ? `::warning::${b.text}` : b.text);
