// Documentation versions (D8, V03, V04, V06, V07): which releases are exported, under which address, how the version
// menu and the docs menu pick the version of a page, and the redirects for older links. Used by scripts/fetch-docs.mjs
// (export), scripts/htaccess.mjs (server configuration), the header and the sidebar; tested in tests/.
//
// Address scheme: every exported release has its own folder with the full version number, dots kept:
// docs/0.43.1/…, de/docs/0.43.1/…. Next to them docs/latest/… (newest release) and docs/dev/… (develop branch).
// Starlight's slugger would turn "0.43.1" into "0431", so the export sets the slug of every page in its frontmatter.
// Older links go through redirects: docs/0.43/… (the help links of Kasmin installations so far) and docs/043/…
// (the addresses this site used before) lead to the newest patch of that minor version, see htaccessRules().

import { equivalentPage, MOVED } from './docs-moved.mjs';

/** "v0.43.1" → [0, 43, 1]; null for anything that is not a release tag. */
export function parseTag(tag) {
	const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
	return m ? m.slice(1).map(Number) : null;
}

/** Sort order of release tags: newest first. */
export const newestFirst = (a, b) => {
	const [x, y] = [parseTag(a), parseTag(b)];
	return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
};

/** "v0.43.1" → "0.43.1": the folder and address of a release. */
export const versionSlug = (tag) => tag.slice(1);

/** "v0.43.1" → "0.43". */
export const minorOf = (tag) => versionSlug(tag).replace(/\.\d+$/, '');

/**
 * The releases to export, newest first. Every patch of the newest `fullMinors` minor versions has its own docs; of the
 * older minor versions only the newest patch (an older patch of those redirects to it, see htaccessRules()). Infinity
 * exports every release.
 */
export function releasesToExport(tags, fullMinors = Infinity) {
	const releases = tags.filter((t) => parseTag(t)).sort(newestFirst);
	const minors = [...new Set(releases.map(minorOf))];
	const full = new Set(minors.slice(0, fullMinors));
	const seen = new Set();
	return releases.filter((t) => {
		const minor = minorOf(t);
		const keep = full.has(minor) || !seen.has(minor);
		seen.add(minor);
		return keep;
	});
}

/** The newest exported patch of every minor version: [["0.46", "0.46.0"], ["0.45", "0.45.1"], …], newest first. */
export function newestPatchPerMinor(versions) {
	const map = new Map();
	for (const v of versions) if (v.version && !map.has(v.minor)) map.set(v.minor, v.version);
	return [...map];
}

/**
 * The sections of the documentation in the order of the menu. Since 0.66 the docs have ten areas in the order in which an
 * organisation needs them, then the API and the development; "admin", "data-migration" and "operations" are the sections of
 * older versions. `order` puts the pages of a section in the order of reading; pages it does not name follow in
 * alphabetical order, so a new page never goes missing. `groups` are folders inside a section, shown as a group at its
 * end. A folder of the docs that is not listed here comes after the sections, under its own name.
 */
export const DOC_SECTIONS = [
	{ dir: 'getting-started', label: 'Getting started', de: 'Erste Schritte', order: ['overview', 'web-hosting', 'docker', 'first-login', 'first-setup', 'terms', 'example-clubs'] },
	{ dir: 'data-migration', label: 'Data migration and import', de: 'Datenmigration / Import', order: ['overview', 'with-ai', 'webling'] },
	{
		dir: 'installation', label: 'Installation', de: 'Installation',
		order: ['overview', 'web-hosting', 'docker', 'mail-server', 'cron', 'backup', 'upgrading', 'troubleshooting'],
		groups: [{ dir: 'technical', label: 'For technicians', de: 'Für Techniker:innen', order: ['overview', 'requirements', 'installer', 'database', 'proxies', 'signature'] }],
	},
	{ dir: 'people', label: 'People', de: 'Personen', order: ['people', 'families', 'groups', 'memberships', 'person-fields', 'import', 'webling'] },
	{ dir: 'events', label: 'Events', de: 'Veranstaltungen', order: ['events', 'registration', 'forms', 'lists', 'calendar', 'templates'] },
	{ dir: 'money', label: 'Money', de: 'Geld', order: ['invoices', 'payments', 'expenses', 'organisations', 'correcting-mistakes'] },
	{ dir: 'accounting', label: 'Accounting', de: 'Buchhaltung', order: ['do-i-need-it', 'example-year', 'chart-of-accounts', 'bookings', 'closing', 'reports', 'advanced'] },
	{ dir: 'communication', label: 'Communication', de: 'Kommunikation', order: ['mail', 'mailings', 'newsletter', 'letters', 'templates'] },
	{ dir: 'administration', label: 'Administration', de: 'Verwaltung', order: ['dashboard', 'roles', 'login', 'privacy', 'automations', 'system'] },
	{ dir: 'portal', label: 'Portal', de: 'Portal', order: ['overview', 'login', 'my-data', 'children', 'registrations', 'forms', 'emergency-contacts', 'invoices', 'expenses', 'team', 'messages', 'privacy', 'public-forms'] },
	{ dir: 'admin', label: 'Administration', de: 'Administration', order: [] },
	{ dir: 'operations', label: 'Operations & technology', de: 'Betrieb & Technik', order: ['overview', 'installation', 'hosting', 'cron'] },
	{ dir: 'api', label: 'API', de: 'API (englisch)', order: ['rest', 'tokens', 'examples', 'webhooks', 'ai-assistants', 'missing'] },
	{ dir: 'development', label: 'Development', de: 'Entwicklung', order: [] },
];

/** With more sections than this they start closed (the one of the open page is open): 80 pages are too long a menu. */
const OPEN_SECTIONS = 7;

/**
 * The sidebar entries of one exported version (an entry of versions.json): one group per section that has pages in this
 * version, in the order of DOC_SECTIONS, with the pages as Starlight slugs (the German page of a slug is found by
 * Starlight). Older versions simply have other and fewer groups.
 */
export function docsSidebar(version) {
	const slug = (page) => ({ slug: `docs/${version.slug}/${page}` });
	const known = DOC_SECTIONS.map((s) => s.dir);
	const present = new Set(version.pages.filter((p) => p.includes('/')).map((p) => p.slice(0, p.indexOf('/'))));
	const sections = [
		...DOC_SECTIONS.filter((s) => present.has(s.dir)),
		...[...present].filter((d) => !known.includes(d)).sort().map((dir) => ({ dir, label: dir, de: dir, order: [] })),
	];
	const collapsed = sections.length > OPEN_SECTIONS;
	const group = ({ dir, label, de, order, groups = [] }, parent = '') => {
		const base = `${parent}${dir}/`;
		const inner = groups.filter((g) => version.pages.some((p) => p.startsWith(`${base}${g.dir}/`)));
		const names = version.pages
			.filter((p) => p.startsWith(base) && !inner.some((g) => p.startsWith(`${base}${g.dir}/`)))
			.map((p) => p.slice(base.length));
		const rank = (name) => (order.includes(name) ? order.indexOf(name) : order.length);
		return {
			label,
			translations: { de },
			...(collapsed ? { collapsed } : {}),
			items: [
				...names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((name) => slug(base + name)),
				...inner.map((g) => group(g, base)),
			],
		};
	};
	return [...sections.map((s) => group(s)), ...version.pages.filter((p) => !p.includes('/')).sort().map(slug)];
}

/** The page of a version to start with, where a link names no page or one it does not have. */
export function landingPage(version) {
	return ['admin/installation', 'getting-started/overview'].find((p) => version.pages.includes(p)) ?? version.pages[0];
}

const docsPath = /^(\/de)?\/docs\/([^/]+)\/(.*)$/;

/** The version of an address: { prefix: "/de" or "", slug: "0.43.1", rest: "admin/accounting/" }, or null. */
export function parseDocsPath(pathname) {
	const m = docsPath.exec(pathname);
	return m ? { prefix: m[1] ?? '', slug: m[2], rest: m[3] } : null;
}

/** The version a docs page belongs to (exact slug, so "latest" is the latest entry); the newest release elsewhere. */
export function versionOfPath(versions, pathname) {
	const slug = parseDocsPath(pathname)?.slug;
	return versions.find((v) => v.slug === slug) ?? versions.find((v) => v.current) ?? versions[0];
}

/**
 * The entries of the version menu for a docs address: every listed version (newest release first, as "latest",
 * development last) with the address of the same page in that version (also if it moved, see docs-moved.mjs; the page to
 * start with if it has no such page), and
 * exactly one selected: the version of the address. The newest release under its own number (docs/0.46.0/…) selects
 * the "latest" entry. Long lists are grouped by ten minor versions, e.g. "0.40 – 0.46".
 * Returns { groups: [{ label | null, options: [{ label, value, selected }] }], selected: boolean }.
 */
export function versionMenu(versions, pathname, groupAbove = 12) {
	const here = parseDocsPath(pathname);
	if (!here) return null;
	const page = here.rest.replace(/\/$/, '');
	const own = versions.find((v) => v.slug === here.slug);
	const listed = versions.filter((v) => !v.alias);
	const isSelected = (v) => v.slug === here.slug || (own?.alias === true && !v.alias && v.version === own.version);
	const target = (v) => {
		const landing = equivalentPage(v.pages, page) ?? landingPage(v);
		return `${here.prefix}/docs/${v.slug}/${landing ? `${landing}/` : ''}`;
	};
	const option = (v) => ({ label: v.label, value: target(v), selected: isSelected(v) });
	const releases = listed.filter((v) => v.version);
	const others = listed.filter((v) => !v.version);
	let groups;
	if (releases.length <= groupAbove) {
		groups = [{ label: null, options: releases.map(option) }];
	} else {
		const byTen = new Map();
		for (const v of releases) {
			const [maj, min] = v.minor.split('.').map(Number);
			const key = `${maj}.${Math.floor(min / 10)}`;
			if (!byTen.has(key)) byTen.set(key, []);
			byTen.get(key).push(v);
		}
		groups = [...byTen.values()].map((vs) => {
			const [newest, oldest] = [vs[0].minor, vs.at(-1).minor];
			return { label: newest === oldest ? newest : `${oldest} – ${newest}`, options: vs.map(option) };
		});
	}
	if (others.length > 0) groups.push({ label: null, options: others.map(option) });
	return { groups, selected: groups.some((g) => g.options.some((o) => o.selected)) };
}

const escapeRe = (s) => s.replace(/\./g, '\\.');

/**
 * Apache rewrite rules for older documentation links, in this order:
 * 1. a minor version, with the dot (docs/0.43/…, the help links of Kasmin installations so far) or, for 0.x, without it
 *    (docs/043/…, the addresses this site used before) → the newest exported patch of that minor, same page;
 * 2. a release without docs of its own (an older patch, see releasesToExport(), or one published minutes ago and not
 *    built yet) → its minor version, then rule 1;
 * 3. a version that is not published at all (yet) → latest, instead of "not found";
 * 4. a page that moved (docs-moved.mjs), in the versions that have it only under the new address → the new address;
 * 5. a page that latest does not have, but dev → dev. After a release the site needs some minutes to publish its docs;
 *    until then the help links of the new version come here through rule 3, also those to its new pages;
 * 6. an address without a page (docs/, docs/latest/, docs/0.43.1/) → the page to start with.
 * Temporary redirects (302): the newest patch of a minor version can change.
 */
export function htaccessRules(versions) {
	const lines = [
		'# Generated by scripts/htaccess.mjs from src/versions.json (see src/doc-versions.mjs, htaccessRules).',
		'# 1. A minor version (docs/0.43/…, also without the dot for 0.x: docs/043/…) → its newest patch, same page.',
	];
	for (const [minor, version] of newestPatchPerMinor(versions)) {
		const [maj, min] = minor.split('.');
		const pattern = maj === '0' ? `0\\.?${min}` : escapeRe(minor);
		lines.push(`RewriteRule ^((?:de/)?docs/)${pattern}(?:/(.*))?$ /$1${version}/$2 [R=302,L]`);
	}
	lines.push(
		'# 2. A release without docs of its own (an older patch, or one not built yet) → its minor version (rule 1).',
		'RewriteCond %{DOCUMENT_ROOT}/$1$2 !-d',
		'RewriteRule ^((?:de/)?docs/)((\\d+\\.\\d+)\\.\\d+)(?:/(.*))?$ /$1$3/$4 [R=302,L]',
		'# 3. A version that is not published (yet): the latest one instead of "not found". This covers the minutes',
		'#    between a release of Kasmin and the next build of this site.',
		'RewriteCond %{DOCUMENT_ROOT}/$1$2 !-d',
		'RewriteRule ^((?:de/)?docs/)(\\d+(?:\\.\\d+)?)(?:/(.*))?$ /$1latest/$3 [R=302,L]',
		'# 4. Pages that moved (src/docs-moved.mjs), in the versions that have them only under the new address.',
	);
	for (const [from, to] of Object.entries(MOVED)) {
		const slugs = versions.filter((v) => v.pages.includes(to) && !v.pages.includes(from)).map((v) => escapeRe(v.slug));
		if (slugs.length) lines.push(`RewriteRule ^((?:de/)?docs/(?:${slugs.join('|')})/)${from}(?:/.*)?$ /$1${to}/ [R=302,L]`);
	}
	lines.push(
		'# 5. A page that latest does not have, but the development docs: a page of a release not built yet.',
		'RewriteCond %{DOCUMENT_ROOT}/$1latest/$2 !-d',
		'RewriteCond %{DOCUMENT_ROOT}/$1dev/$2 -d',
		'RewriteRule ^((?:de/)?docs/)latest/(.+?)/?$ /$1dev/$2/ [R=302,L]',
		'# 6. No page named: the page to start with.',
		'RewriteRule ^((?:de/)?docs)/?$ /$1/latest/ [R=302,L]',
		'RewriteCond %{DOCUMENT_ROOT}/$1/getting-started/overview -d',
		'RewriteRule ^((?:de/)?docs/[^/]+)/?$ /$1/getting-started/overview/ [R=302,L]',
		'RewriteCond %{DOCUMENT_ROOT}/$1/admin/installation -d',
		'RewriteRule ^((?:de/)?docs/[^/]+)/?$ /$1/admin/installation/ [R=302,L]',
	);
	return lines.join('\n');
}
