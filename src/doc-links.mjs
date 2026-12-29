// Links in the Markdown files of the documentation → addresses on this website. The files link each other as GitHub
// does, relative to the file in the repository (../money/invoices.md, ../../api/rest.md from docs/de/…). Every link is
// resolved to the file it means and then written as the address of that page. Tested in tests/doc-links.test.mjs.
import path from 'node:path';

const posix = path.posix;
export const isImage = (file) => /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(file);

/** "docs/de/people/groups.md" → { german: true, page: "people/groups" }. */
export function pageOf(file) {
	const m = /^docs\/(de\/)?(.+)\.md$/.exec(file);
	return m ? { german: m[1] !== undefined, page: m[2] } : null;
}

/** Folder of the exported files of a version in this repository. */
export const exportDir = (slug, german) => `src/content/docs/${german ? 'de/' : ''}docs/${slug}`;

/** Where a file below docs/ is exported to. */
export function exportPath(file, slug) {
	const german = file.startsWith('docs/de/');
	return posix.join(exportDir(slug, german), file.replace(/^docs\/(de\/)?/, ''));
}

/**
 * The text of a documentation page with its relative links rewritten.
 * - A page: its address relative to this page, so the reader stays in the version and the language. A page that exists
 *   only in English is shown by Starlight in German as well (with a notice), so this also works for German pages.
 * - A page whose link needs the other language (the English original from the German page; a section of a translated
 *   page from a page that exists only in English, whose headings are the English ones): the full address.
 * - An image: the exported file. Any other file or folder of the repository: the file on GitHub, in the same version.
 * - What does not exist stays as it is and is reported through `missing`.
 *
 * @param {string} text
 * @param {{ file: string, slug: string, files: Set<string>, github: string, missing?: (link: string) => void }} options
 *   file: path of the page in the repository; files: every file of the repository in this version;
 *   github: base address without type, e.g. https://github.com/kasmin-org/kasmin/{type}/v0.66.0
 */
export function rewriteLinks(text, { file, slug, files, github, missing = () => {} }) {
	const here = pageOf(file);
	const onlyEnglish = !here.german && !files.has(`docs/de/${here.page}.md`);

	const rewrite = (whole, target, hash = '') => {
		const full = posix.normalize(posix.join(posix.dirname(file), target)).replace(/\/$/, '');
		let to = pageOf(full);
		// The German docs may name a page that is not translated by its German path.
		if (to?.german && !files.has(full) && files.has(`docs/${to.page}.md`)) to = { german: false, page: to.page };
		if (to && files.has(`docs/${to.german ? 'de/' : ''}${to.page}.md`)) {
			const translated = files.has(`docs/de/${to.page}.md`);
			const otherLanguage = to.german ? !here.german : translated && (here.german || (onlyEnglish && hash !== ''));
			if (otherLanguage) return `](${to.german ? '/de' : ''}/docs/${slug}/${to.page}/${hash})`;
			return `](${posix.relative(here.page, to.page) || '.'}/${hash})`;
		}
		if (files.has(full)) {
			if (isImage(full) && full.startsWith('docs/')) {
				const image = posix.relative(posix.dirname(exportPath(file, slug)), exportPath(full, slug));
				return `](${image.startsWith('.') ? image : `./${image}`})`;
			}
			return `](${github.replace('{type}', 'blob')}/${full}${hash})`;
		}
		if ([...files].some((f) => f.startsWith(`${full}/`))) return `](${github.replace('{type}', 'tree')}/${full})`;
		missing(`${target}${hash}`);
		return whole;
	};

	// Not in fenced code blocks: a link there is an example.
	let fence = null;
	return text
		.split('\n')
		.map((line) => {
			const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
			if (mark && fence === null) fence = mark;
			else if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
			if (mark || fence !== null) return line;
			// Relative targets only: no scheme (https:, mailto:), no address from the root, no anchor of the same page.
			return line.replace(/\]\((?![a-z][a-z0-9+.-]*:|\/|#)([^)\s#]+)(#[^)\s]*)?\)/gi, rewrite);
		})
		.join('\n');
}
