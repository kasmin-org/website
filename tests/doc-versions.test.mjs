// Unit tests of the documentation versions (src/doc-versions.mjs): export rule, addresses, version menu, sidebar and
// redirects. Run with `npm test` (also in the CI before the build).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { equivalentPage, MOVED } from '../src/docs-moved.mjs';
import { docsSidebar, htaccessRules, parseDocsPath, releasesToExport, versionMenu, versionOfPath, versionSlug } from '../src/doc-versions.mjs';

const tags = ['v0.44.0', 'v0.43.1', 'v0.43.0', 'v0.42.0', 'v0.4.0', 'v0.44.1', 'v0.41.2', 'v0.41.1', 'v0.41.0', 'v1.0.0-rc1', 'latest'];

/** versions.json as scripts/fetch-docs.mjs writes it, for the given exported releases (newest first). */
function versionsFor(releases) {
	const entry = (tag, extra = {}) => ({
		slug: versionSlug(tag),
		label: versionSlug(tag),
		version: versionSlug(tag),
		minor: versionSlug(tag).replace(/\.\d+$/, ''),
		ref: tag,
		current: false,
		alias: false,
		pages: tag === 'v0.4.0' ? ['admin/installation'] : ['admin/accounting', 'admin/installation'],
		...extra,
	});
	const [newest, ...rest] = releases;
	return [
		entry(newest, { slug: 'latest', label: `${versionSlug(newest)} (latest)`, current: true }),
		entry(newest, { alias: true }),
		...rest.map((t) => entry(t)),
		{ slug: 'dev', label: 'development', version: null, minor: null, ref: 'origin/develop', current: false, alias: false, pages: ['admin/accounting', 'admin/installation'] },
	];
}

test('every release keeps its full version number with the dots', () => {
	assert.equal(versionSlug('v0.43.1'), '0.43.1');
	assert.deepEqual(releasesToExport(tags), ['v0.44.1', 'v0.44.0', 'v0.43.1', 'v0.43.0', 'v0.42.0', 'v0.41.2', 'v0.41.1', 'v0.41.0', 'v0.4.0']);
});

test('older minor versions keep only their newest patch', () => {
	assert.deepEqual(releasesToExport(tags, 2), ['v0.44.1', 'v0.44.0', 'v0.43.1', 'v0.43.0', 'v0.42.0', 'v0.41.2', 'v0.4.0']);
	assert.deepEqual(releasesToExport(tags, 0), ['v0.44.1', 'v0.43.1', 'v0.42.0', 'v0.41.2', 'v0.4.0']);
});

test('addresses', () => {
	assert.deepEqual(parseDocsPath('/de/docs/0.43.1/admin/accounting/'), { prefix: '/de', slug: '0.43.1', rest: 'admin/accounting/' });
	assert.equal(parseDocsPath('/about/'), null);
});

const versions = versionsFor(releasesToExport(tags));
const selected = (pathname) => versionMenu(versions, pathname).groups.flatMap((g) => g.options).filter((o) => o.selected);

test('the version menu selects exactly the version of the address', () => {
	assert.deepEqual(selected('/docs/0.43.1/admin/accounting/').map((o) => o.label), ['0.43.1']);
	assert.deepEqual(selected('/docs/0.43.0/admin/accounting/').map((o) => o.label), ['0.43.0']);
	assert.deepEqual(selected('/de/docs/0.4.0/admin/installation/').map((o) => o.label), ['0.4.0']);
	assert.deepEqual(selected('/docs/dev/admin/accounting/').map((o) => o.label), ['development']);
});

test('latest and the newest release under its own number select the latest entry', () => {
	assert.deepEqual(selected('/docs/latest/admin/accounting/').map((o) => o.label), ['0.44.1 (latest)']);
	assert.deepEqual(selected('/docs/0.44.1/admin/accounting/').map((o) => o.label), ['0.44.1 (latest)']);
});

test('from an old page every other entry navigates, including the newest', () => {
	const menu = versionMenu(versions, '/docs/0.43.1/admin/accounting/');
	const options = menu.groups.flatMap((g) => g.options);
	assert.equal(options[0].label, '0.44.1 (latest)');
	assert.equal(options[0].selected, false);
	assert.equal(options[0].value, '/docs/latest/admin/accounting/');
	assert.equal(options.at(-1).label, 'development');
	// Every release once (the newest only as "latest"), newest first, development last.
	assert.deepEqual(options.map((o) => o.label), ['0.44.1 (latest)', '0.44.0', '0.43.1', '0.43.0', '0.42.0', '0.41.2', '0.41.1', '0.41.0', '0.4.0', 'development']);
	// Same page where it exists, otherwise the installation page; German stays German.
	assert.equal(options.find((o) => o.label === '0.4.0').value, '/docs/0.4.0/admin/installation/');
	const de = versionMenu(versions, '/de/docs/0.43.1/admin/accounting/').groups.flatMap((g) => g.options);
	assert.equal(de[0].value, '/de/docs/latest/admin/accounting/');
});

test('an unknown version selects nothing (a placeholder is shown, so every entry navigates)', () => {
	assert.equal(versionMenu(versions, '/docs/0431/admin/accounting/').selected, false);
});

test('long lists are grouped by ten minor versions', () => {
	const many = versionsFor(Array.from({ length: 30 }, (_, i) => `v0.${46 - i}.0`));
	const groups = versionMenu(many, '/docs/0.30.0/admin/accounting/').groups;
	assert.deepEqual(groups.map((g) => g.label), ['0.40 – 0.46', '0.30 – 0.39', '0.20 – 0.29', '0.17 – 0.19', null]);
	assert.equal(versionMenu(versions, '/docs/0.30.0/').groups[0].label, null, 'short lists stay flat');
});

test('the sidebar shows the version of the address, else the newest release', () => {
	assert.equal(versionOfPath(versions, '/docs/0.43.1/admin/accounting/').slug, '0.43.1');
	assert.equal(versionOfPath(versions, '/de/docs/0.44.1/admin/accounting/').slug, '0.44.1');
	assert.equal(versionOfPath(versions, '/docs/latest/admin/accounting/').slug, 'latest');
	assert.equal(versionOfPath(versions, '/about/').slug, 'latest');
});

/** Apache in small: the target of the first rule that matches and whose conditions (-d, !-d) hold, for the given folders. */
function apache(rules, folders) {
	const fill = (text, match) => text.replace(/\$(\d)/g, (_, n) => match[Number(n)] ?? '');
	const isFolder = (path) => [...folders].some((f) => f === path || f.startsWith(`${path}/`));
	return (path) => {
		let conditions = [];
		for (const line of rules.split('\n')) {
			const cond = /^RewriteCond %\{DOCUMENT_ROOT\}\/(\S+) (!?)-d$/.exec(line);
			if (cond) conditions.push(cond);
			const rule = /^RewriteRule (\S+) (\S+) /.exec(line);
			if (!rule) continue;
			const match = new RegExp(rule[1]).exec(path);
			const holds = match && conditions.every(([, folder, not]) => isFolder(fill(folder, match)) !== (not === '!'));
			conditions = [];
			if (holds) return fill(rule[2], match);
		}
		return null;
	};
}
/** Every page folder of the given versions, in both languages. */
const foldersOf = (versions) => new Set(versions.flatMap((v) => v.pages.flatMap((p) => [`docs/${v.slug}/${p}`, `de/docs/${v.slug}/${p}`])));
/** Follows the redirects to the final address; null if there is no page. */
const follow = (redirect, folders, path) => {
	for (let i = 0; i < 6; i++) {
		if (folders.has(path.replace(/\/$/, ''))) return path;
		const next = redirect(path);
		if (next === null) return null;
		path = next.slice(1);
	}
	throw new Error(`too many redirects: ${path}`);
};

test('redirects: minor with and without the dot → newest exported patch; then patch → minor; then latest', () => {
	const exported = versionsFor(releasesToExport(tags, 2));
	const rules = htaccessRules(exported);
	assert.match(rules, /^RewriteRule \^\(\(\?:de\/\)\?docs\/\)0\\\.\?43\(\?:\/\(\.\*\)\)\?\$ \/\$10\.43\.1\/\$2 \[R=302,L\]$/m);
	assert.match(rules, /0\\\.\?41\(.*\/\$10\.41\.2\//);
	assert.match(rules, /0\\\.\?4\(.*\/\$10\.4\.0\//);
	assert.equal((rules.match(/^RewriteRule .*0\\\.\?44\(/gm) ?? []).length, 1, 'one rule per minor version');
	const redirect = apache(rules, foldersOf(exported));
	assert.equal(redirect('docs/0.43/admin/accounting/'), '/docs/0.43.1/admin/accounting/');
	assert.equal(redirect('docs/043/admin/accounting/'), '/docs/0.43.1/admin/accounting/');
	assert.equal(redirect('de/docs/0.43/admin/accounting/'), '/de/docs/0.43.1/admin/accounting/');
	assert.equal(redirect('de/docs/043'), '/de/docs/0.43.1/');
	assert.equal(redirect('docs/04/admin/events/'), '/docs/0.4.0/admin/events/');
	assert.equal(redirect('docs/0.43.1/admin/accounting/'), null, 'a published version is served');
	assert.equal(redirect('docs/0.41.1/admin/x/'), '/docs/0.41/admin/x/', 'a patch without docs of its own → its minor');
	assert.equal(redirect('docs/0.47.0/admin/x/'), '/docs/0.47/admin/x/');
	assert.equal(redirect('docs/0.47/admin/x/'), '/docs/latest/admin/x/', 'not published yet → latest');
	assert.equal(redirect('docs/latest/admin/x/'), null);
	assert.equal(redirect('docs/dev/admin/x/'), null);
});

// The docs before and after 0.66 sorted them anew.
const before = ['admin/accounting', 'admin/installation', 'admin/invoices', 'admin/mail', 'admin/event-memberships', 'admin/memberships', 'getting-started/overview', 'getting-started/docker', 'portal/overview'];
const after = [...new Set(Object.values(MOVED)), 'getting-started/overview', 'portal/overview', 'people/people'];
const entry = (slug, version, pages, extra = {}) => ({ slug, label: version ?? 'development', version, minor: version?.replace(/\.\d+$/, '') ?? null, current: false, alias: false, pages, ...extra });
const released = [
	entry('latest', '0.66.0', after, { label: '0.66.0 (latest)', current: true }),
	entry('0.66.0', '0.66.0', after, { alias: true }),
	entry('0.65.7', '0.65.7', before),
	entry('dev', null, after),
];

test('redirects: a moved page leads to its new address in the versions that have it there, older versions keep theirs', () => {
	const folders = foldersOf(released);
	const redirect = apache(htaccessRules(released), folders);
	for (const [from, to] of Object.entries(MOVED)) {
		assert.equal(redirect(`docs/latest/${from}/`), `/docs/latest/${to}/`);
		assert.equal(redirect(`de/docs/latest/${from}`), `/de/docs/latest/${to}/`);
		assert.equal(redirect(`docs/dev/${from}/`), `/docs/dev/${to}/`);
		assert.equal(redirect(`docs/0.66/${from}/`), `/docs/0.66.0/${from}/`);
		assert.equal(redirect(`docs/0.66.0/${from}/`), `/docs/0.66.0/${to}/`);
	}
	for (const page of before) assert.equal(redirect(`docs/0.65.7/${page}/`), null, 'served as before');
	for (const page of after) assert.equal(redirect(`docs/latest/${page}/`), null, 'served');
	assert.equal(redirect('docs/latest/admin/nothing/'), null);
});

test('redirects: help links of a release whose docs are not built yet reach its new pages in dev', () => {
	const site = [entry('latest', '0.65.7', before, { current: true }), entry('0.65.7', '0.65.7', before, { alias: true }), entry('dev', null, after)];
	const folders = foldersOf(site);
	const redirect = apache(htaccessRules(site), folders);
	assert.equal(follow(redirect, folders, 'docs/0.66.0/administration/system/'), 'docs/dev/administration/system/');
	assert.equal(follow(redirect, folders, 'de/docs/0.66.0/people/people/'), 'de/docs/dev/people/people/');
	assert.equal(follow(redirect, folders, 'docs/0.66.0/portal/overview/'), 'docs/latest/portal/overview/');
	assert.equal(redirect('docs/latest/admin/accounting/'), null, 'the old pages of latest stay');
	assert.equal(redirect('docs/dev/admin/accounting/'), '/docs/dev/accounting/do-i-need-it/');
});

test('redirects: an address without a page leads to the page to start with', () => {
	const site = [...released, entry('0.43.1', '0.43.1', ['admin/installation'])];
	const folders = foldersOf(site);
	const redirect = apache(htaccessRules(site), folders);
	assert.equal(follow(redirect, folders, 'docs'), 'docs/latest/getting-started/overview/');
	assert.equal(follow(redirect, folders, 'de/docs/'), 'de/docs/latest/getting-started/overview/');
	assert.equal(follow(redirect, folders, 'docs/dev/'), 'docs/dev/getting-started/overview/');
	assert.equal(follow(redirect, folders, 'docs/043'), 'docs/0.43.1/admin/installation/');
});

test('the version menu keeps the page across the move', () => {
	const target = (path, label) => versionMenu(released, path).groups.flatMap((g) => g.options).find((o) => o.label === label).value;
	assert.equal(target('/docs/0.65.7/admin/mail/', '0.66.0 (latest)'), '/docs/latest/communication/mail/');
	assert.equal(target('/de/docs/latest/people/memberships/', '0.65.7'), '/de/docs/0.65.7/admin/memberships/');
	assert.equal(target('/docs/latest/accounting/bookings/', '0.65.7'), '/docs/0.65.7/admin/accounting/', 'a new page → the page of its subject');
	assert.equal(target('/docs/latest/events/lists/', '0.65.7'), '/docs/0.65.7/admin/installation/', 'nothing similar → the page to start with');
	assert.equal(equivalentPage(after, 'nothing/at-all'), null);
});

test('the docs menu shows getting started first, then the portal, the administration and the development', () => {
	const version = {
		slug: '0.50.0',
		pages: ['admin/accounting', 'admin/installation', 'development/ci', 'getting-started/docker', 'getting-started/first-login',
			'getting-started/first-setup', 'getting-started/overview', 'getting-started/web-hosting', 'portal/children', 'portal/login',
			'portal/overview', 'portal/zz-new-page'],
	};
	const menu = docsSidebar(version);
	assert.deepEqual(menu.map((g) => g.label), ['Getting started', 'Portal', 'Administration', 'Development']);
	assert.deepEqual(menu.map((g) => g.translations.de), ['Erste Schritte', 'Portal', 'Administration', 'Entwicklung']);
	// Pages in the order of reading; a page the order does not know comes last, not never.
	assert.deepEqual(menu[0].items.map((i) => i.slug), ['overview', 'web-hosting', 'docker', 'first-login', 'first-setup'].map((p) => `docs/0.50.0/getting-started/${p}`));
	assert.deepEqual(menu[1].items.map((i) => i.slug), ['overview', 'login', 'children', 'zz-new-page'].map((p) => `docs/0.50.0/portal/${p}`));
	assert.deepEqual(menu[2].items.map((i) => i.slug), ['docs/0.50.0/admin/accounting', 'docs/0.50.0/admin/installation']);
});

test('an older version without getting started and portal keeps its administration, unknown folders come last', () => {
	const menu = docsSidebar({ slug: '0.43.1', pages: ['admin/installation', 'extra/notes', 'development/ci', 'readme'] });
	assert.deepEqual(menu.map((g) => g.label ?? g.slug), ['Administration', 'Development', 'extra', 'docs/0.43.1/readme']);
});

test('data migration and import comes after getting started, its pages in the order of reading', () => {
	const version = {
		slug: '0.65.0',
		pages: ['admin/import', 'data-migration/webling', 'data-migration/with-ai', 'data-migration/overview', 'getting-started/overview', 'portal/overview'],
	};
	const menu = docsSidebar(version);
	assert.deepEqual(menu.map((g) => g.label), ['Getting started', 'Data migration and import', 'Portal', 'Administration']);
	assert.equal(menu[1].translations.de, 'Datenmigration / Import');
	assert.deepEqual(menu[1].items.map((i) => i.slug), ['overview', 'with-ai', 'webling'].map((p) => `docs/0.65.0/data-migration/${p}`));
});

test('operations & technology comes after the administration, its pages in the order of reading', () => {
	const version = {
		slug: 'dev',
		pages: ['admin/installation', 'operations/cron', 'operations/hosting', 'operations/installation', 'operations/overview', 'development/setup'],
	};
	const menu = docsSidebar(version);
	assert.deepEqual(menu.map((g) => g.label), ['Administration', 'Operations & technology', 'Development']);
	assert.equal(menu[1].translations.de, 'Betrieb & Technik');
	assert.deepEqual(menu[1].items.map((i) => i.slug), ['overview', 'installation', 'hosting', 'cron'].map((p) => `docs/dev/operations/${p}`));
});

test('the ten areas since 0.66: in their order, closed, the pages for technicians as a group of the installation', () => {
	const menu = docsSidebar({
		slug: 'latest',
		pages: ['accounting/bookings', 'accounting/do-i-need-it', 'administration/roles', 'api/ai-assistants', 'api/rest', 'communication/mail', 'development/ci',
			'events/events', 'getting-started/first-setup', 'getting-started/overview', 'installation/backup', 'installation/overview',
			'installation/technical/overview', 'installation/technical/database', 'installation/technical/requirements', 'money/invoices', 'people/groups', 'people/people', 'portal/overview'],
	});
	assert.deepEqual(menu.map((g) => g.label), ['Getting started', 'Installation', 'People', 'Events', 'Money', 'Accounting', 'Communication', 'Administration', 'Portal', 'API', 'Development']);
	assert.ok(menu.every((g) => g.collapsed === true && g.translations.de));
	const [overview, backup, technical] = menu[1].items;
	assert.deepEqual([overview.slug, backup.slug], ['docs/latest/installation/overview', 'docs/latest/installation/backup']);
	assert.equal(technical.translations.de, 'Für Techniker:innen');
	assert.deepEqual(technical.items.map((i) => i.slug), ['overview', 'requirements', 'database'].map((p) => `docs/latest/installation/technical/${p}`));
	assert.deepEqual(menu[2].items.map((i) => i.slug), ['docs/latest/people/people', 'docs/latest/people/groups']);
});
