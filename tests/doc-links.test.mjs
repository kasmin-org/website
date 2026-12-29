// Unit tests of the links in the documentation (src/doc-links.mjs). Run with `npm test` (also in the CI before the build).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportPath, pageOf, rewriteLinks } from '../src/doc-links.mjs';

const files = new Set([
	'CHANGELOG.md', 'config/kasmin.php',
	'docs/images/menu.png', 'docs/people/groups.md', 'docs/people/people.md', 'docs/money/invoices.md', 'docs/installation/overview.md',
	'docs/installation/technical/signature.md', 'docs/api/rest.md', 'docs/development/signing.md', 'docs/development/guidelines.md',
	'docs/de/people/groups.md', 'docs/de/people/people.md', 'docs/de/money/invoices.md', 'docs/de/installation/overview.md',
	'docs/de/installation/technical/signature.md', 'docs/de/development/guidelines.md',
]);
const convert = (file, text, missing) => rewriteLinks(text, { file, slug: '0.66.0', files, github: 'https://github.com/kasmin-org/kasmin/{type}/v0.66.0', missing });

test('pages and where they are exported to', () => {
	assert.deepEqual(pageOf('docs/de/installation/technical/signature.md'), { german: true, page: 'installation/technical/signature' });
	assert.deepEqual(pageOf('docs/people/groups.md'), { german: false, page: 'people/groups' });
	assert.equal(pageOf('CHANGELOG.md'), null);
	assert.equal(exportPath('docs/de/people/groups.md', '0.66.0'), 'src/content/docs/de/docs/0.66.0/people/groups.md');
});

test('links between pages: same area, another area, a folder deeper and back', () => {
	assert.equal(convert('docs/people/groups.md', '[a](people.md#merge) [b](../money/invoices.md)'), '[a](../people/#merge) [b](../../money/invoices/)');
	assert.equal(convert('docs/installation/overview.md', '[a](technical/signature.md)'), '[a](../technical/signature/)');
	assert.equal(convert('docs/installation/technical/signature.md', '[a](../overview.md) [b](../../people/people.md#x)'), '[a](../../overview/) [b](../../../people/people/#x)');
	assert.equal(convert('docs/people/groups.md', '[a](groups.md#x)'), '[a](./#x)');
});

test('German pages stay in German, also for a page that exists only in English', () => {
	assert.equal(convert('docs/de/people/groups.md', '[a](../money/invoices.md) [b](../../api/rest.md#account)'), '[a](../../money/invoices/) [b](../../api/rest/#account)');
	assert.equal(convert('docs/de/installation/technical/signature.md', '[a](../../../development/signing.md)'), '[a](../../../development/signing/)');
	assert.equal(convert('docs/de/people/groups.md', '[a](../api/rest.md)'), '[a](../../api/rest/)');
});

test('the other language by its full address', () => {
	assert.equal(convert('docs/de/development/guidelines.md', '[en](../../development/guidelines.md)'), '[en](/docs/0.66.0/development/guidelines/)');
	assert.equal(convert('docs/development/guidelines.md', '[de](../de/development/guidelines.md)'), '[de](/de/docs/0.66.0/development/guidelines/)');
	// A page without a translation is shown in German as well; the section it names has an English heading.
	assert.equal(convert('docs/development/signing.md', '[a](../installation/technical/signature.md#verify) [b](../installation/overview.md)'), '[a](/docs/0.66.0/installation/technical/signature/#verify) [b](../../installation/overview/)');
});

test('files outside the docs lead to GitHub, images to the exported file', () => {
	assert.equal(convert('docs/development/signing.md', '[a](../../CHANGELOG.md) [b](../../config/kasmin.php) [c](../people/)'),
		'[a](https://github.com/kasmin-org/kasmin/blob/v0.66.0/CHANGELOG.md) [b](https://github.com/kasmin-org/kasmin/blob/v0.66.0/config/kasmin.php) [c](https://github.com/kasmin-org/kasmin/tree/v0.66.0/docs/people)');
	assert.equal(convert('docs/people/groups.md', '![m](../images/menu.png)'), '![m](../images/menu.png)');
	assert.equal(convert('docs/de/people/groups.md', '![m](../../images/menu.png)'), '![m](../../../../docs/0.66.0/images/menu.png)');
});

test('what is no relative link stays: addresses, anchors, examples in code; a missing file is reported', () => {
	const text = '[a](https://example.org/x.md) [b](#here) [c](mailto:x@example.org) [d](/about/)\n```md\n[e](people.md)\n```';
	assert.equal(convert('docs/people/groups.md', text), text);
	const missing = [];
	assert.equal(convert('docs/people/groups.md', '[a](gone.md#x)', (link) => missing.push(link)), '[a](gone.md#x)');
	assert.deepEqual(missing, ['gone.md#x']);
});
