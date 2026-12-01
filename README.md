# kasmin.org website

Source of [kasmin.org](https://kasmin.org), the website of [Kasmin](https://github.com/kasmin-org/kasmin) –
Kids' Summer camp Admin. Built with [Astro Starlight](https://starlight.astro.build), in English and German.

- `src/content/docs/` – pages (English at the root, German in `de/`)
- `scripts/fetch-docs.mjs` – exports the documentation from the `docs/` folder of the kasmin repository and writes
  `src/versions.json` for the version menu in the header, the docs menu and the redirects (see below)
- `src/doc-versions.mjs` – which releases are exported, the version menu, the docs menu and the redirects; unit tests
  in `tests/` (`npm test`), and `npm run check:dist` checks the built site
- `npm run build` – export docs and build the site into `dist/`
- Deployment: GitHub Actions builds every push and pull request and uploads via FTPS (one FTP user per target):
  `main` → https://www.kasmin.org (production), `develop` → https://www-dev.kasmin.org (development, not indexed).
  A daily build picks up new releases. Server configuration per target: `server/htaccess-*`.
- Documentation addresses:
  - every release under its full version number, dots kept: `/docs/0.43.1/admin/accounting/`, German
    `/de/docs/0.43.1/admin/accounting/` (Starlight would drop the dots, so the export sets each page's `slug`);
  - `/docs/latest/…` (newest release) and `/docs/dev/…` (develop branch);
  - all patches of the newest 10 minor versions; of older minor versions only the newest patch, an older one redirects
    there (`KASMIN_DOCS_FULL_MINORS` changes the 10). Each exported version adds about 80 pages and 4–9 MB, and the
    patches of an old minor version hardly differ;
  - redirects (`scripts/htaccess.mjs` adds them to `server/htaccess-*` at build time): a minor version, with the dot
    (`/docs/0.43/…`, the help links of Kasmin installations so far) or without it (`/docs/043/…`, the former
    addresses) → its newest patch, same page; a release without docs of its own → its minor version; a version that is
    not published yet → `latest`;
  - the version menu selects exactly the version in the address (`latest` and the newest release under its number
    select "… (latest)"), lists every exported release newest first, grouped by ten minor versions, `development`
    last, and keeps the page when switching.
- `demo-menu/` – the small menu page of https://demo.kasmin.org (links to the German and English demo), deployed from `main`
- Branches: work on `feature/…` branches, pull requests to `develop`, then `develop` → `main`.

The website is public on purpose: corrections are welcome as issues or pull requests (German or English).
This website does not use cookies, tracking or external fonts.
