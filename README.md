# kasmin.org website

Source of [kasmin.org](https://kasmin.org), the website of [Kasmin](https://github.com/kasmin-org/kasmin) –
Kids' Summer camp Admin. Built with [Astro Starlight](https://starlight.astro.build), in English and German.

- `src/content/docs/` – pages (English at the root, German in `de/`)
- `scripts/fetch-docs.mjs` – exports the documentation from the `docs/` folder of the kasmin repository and writes
  `src/versions.json` for the version menu in the header, the docs menu and the redirects (see below)
- `src/doc-versions.mjs` – which releases are exported, the version menu, the docs menu and the redirects;
  `src/docs-moved.mjs` – former page → new page; `src/doc-links.mjs` – links in the Markdown files → addresses here.
  Unit tests in `tests/` (`npm test`); `npm run check:dist` checks the built site, `npm run check:links` reports links
  and anchors that lead nowhere
- `npm run build` – export docs and build the site into `dist/`
- Deployment: GitHub Actions builds every push and pull request and uploads via FTPS (one FTP user per target):
  `main` → https://www.kasmin.org (production), `develop` → https://www-dev.kasmin.org (development, not indexed).
  A daily build picks up new releases. Server configuration per target: `server/htaccess-*`. Details: see below.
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
    last, and keeps the page when switching;
  - a page that moved (0.66 sorted the docs into ten areas): in the versions that have it only under the new address, the
    former one is redirected, and the version menu finds the page on both sides of the move. **When a page of the docs is
    renamed, moved or merged into another one, add a line to `MOVED` in `src/docs-moved.mjs`;**
  - between a release and the next build of this site, the help links of the new version lead to `latest`, and a page that
    `latest` does not have yet to `dev`. Kasmin checks one such link when it updates the demos (`deploy-demo.yml`), so
    after a restructuring of the docs this site has to be deployed **before** the release;
  - the docs menu of a version lists its sections in a fixed order – *Getting started*, *Installation*, *People*, *Events*,
    *Money*, *Accounting*, *Communication*, *Administration*, *Portal*, *API*, *Development*; versions before 0.66 have
    *Data migration and import*, *Portal*, *Administration*, *Operations & technology* instead – and the pages in the
    order of reading (`DOC_SECTIONS` in `src/doc-versions.mjs`; pages not listed there follow alphabetically);
  - the search finds the pages of the version of the open page only (`src/components/Search.astro`).
- Trying a change of the documentation before it is on `develop`: export from a local repository with only the branch
  (and the tags) you need, e.g. `git init --bare /tmp/docs.git && git push /tmp/docs.git <branch>:refs/heads/develop v0.47.2`, then
  `KASMIN_REPO=/tmp/docs.git npm run build` (a few versions build in under a minute).
- `demo-menu/` – the small menu page of https://demo.kasmin.org (links to the German and English demo), deployed from `main`
- Branches: work on `feature/…` branches, pull requests to `develop`, then `develop` → `main`.

## Deployment

The version menu is in every page, so every release changes all ~6,200 files (~225 MB). Uploaded one by one over FTPS
that took 1–3.5 hours (about 1 to 1.6 seconds per file). So the workflow uploads the site as **one ZIP** and lets a
**one-time PHP script** unpack it on the server (`scripts/zip-deploy.sh`, `server/deploy.php`):

1. Pack `dist/` into one ZIP (about 60 MB) together with `.ftp-deploy-sync-state.json` (`scripts/ftp-state.mjs`).
2. Upload via FTPS into the document root: the working folder `.kasmin-deploy-<32 random characters>/` with a deny-all
   `.htaccess` and `credential.json`, then the script under a random name (`<48 random characters>.php`).
3. `probe`: the script checks PHP (class `ZipArchive`, write access, disk space). If something is missing it removes
   itself and the workflow uses the **fallback**, the hash-based upload of SamKirkland/FTP-Deploy-Action.
4. Upload the ZIP into the working folder, then call `step` until the script reports `done`. Each call does as much as
   fits into half the PHP time limit (at most 20 s), so the time limit of the host does not matter:
   verify every entry → unpack into `<working folder>/staging/` → swap → clean up.
5. **Swap**: for each top-level entry of the new build, `rename()` moves the current one into `<working folder>/trash/`
   and the new one into its place (the same file system: microseconds each; a file such as `.htaccess` is replaced in a
   single atomic `rename()`, so it is never missing). Top-level entries of the previous build that the new build does
   not have go to the trash too. The whole swap takes about 50 ms and always starts a call of its own. If anything
   fails, every step is undone in reverse order and the previous site stays. Every move is written to a journal before
   it is made, so even a PHP process killed in the middle of the swap is undone: the workflow then makes one more call,
   which puts the previous site back whatever its token. Then the trash, the staging folder, the ZIP, the working folder
   and the script are deleted.

Measured locally (php:8.3-apache, this site): ZIP 60 MiB in 10 s, verify 0.2 s, unpack 3 s, swap 35–80 ms, clean up
0.6–1 s; no failed request among about 4,200 requests made during a deployment.

**Security**

- Script and working folder have random names per deployment; the working folder is never served (its own
  `.htaccess`, and `server/htaccess-*` forbids every `.kasmin-deploy-*` path).
- The token (32 random bytes) never leaves the workflow; the server only gets its SHA-256 hash, compared in constant
  time (`hash_equals`). It expires after 30 minutes. POST only, the token in the body. Every token works once: each
  answer hands out the next one. 5 wrong tokens or an expired token remove the deployment.
- The script removes itself and the working folder at the end, on every error and on `abort`; a fatal PHP error is
  caught by a shutdown handler. If the script could not run at all (crash), the workflow deletes it via FTP, and the
  next deployment deletes working folders and scripts whose credential has expired.
- No path comes from the request. Every ZIP entry is checked before unpacking and again while unpacking: no `..`,
  no absolute paths, no backslashes or control characters, no symbolic links or other special files, no encrypted
  entries, no PHP or other server-side scripts (also not `x.php.txt`, which Apache may run with `AddHandler`), no
  `.user.ini`, `php.ini` or `.htpasswd`, no `.htaccess` except the site's own at the top level, no duplicates; size and
  CRC of every file are checked.
  Limits: ZIP 1 GiB, unpacked 2 GiB, 256 MiB per file, 100,000 entries, path length 400, depth 24.
- The script only renames top-level entries of the document root, and only deletes inside working folders
  (`.kasmin-deploy-*`), itself and the scripts of expired deployments.

**What a deployment may replace or remove:** the top-level entries of the new build, and the top-level entries of the
previous build as listed in its `.ftp-deploy-sync-state.json`. Everything else in the document root stays (e.g.
files someone uploaded by hand). A top-level folder of the site is replaced as a whole: unlike the hash-based upload,
files uploaded by hand into e.g. `docs/` are gone after a ZIP deployment. **Kept on the server, never touched** (and refused in the ZIP): `.well-known/`,
`.ftpquota`, `.user.ini`, `php.ini`, `.htpasswd`, `cgi-bin/`, `logs/`, `log/`, `error_log`, `php_errors.log`, `*.log`,
`.git*`, `node_modules/` (the default excludes of FTP-Deploy-Action), `.kasmin-deploy-*` and the running script. The
list is `is_kept()` in `server/deploy.php`. A build must not contain these names; to publish e.g. a `security.txt`,
change the list first.

**State file and fallback:** both methods leave `.ftp-deploy-sync-state.json` describing exactly the files on the
server. So the hash-based upload after a ZIP deployment only uploads what differs (tested: 0 uploads for the same build),
and a ZIP deployment after a hash-based upload knows which top-level entries belong to the site.

**Failures:**

| When | Result |
| --- | --- |
| script upload, probe (e.g. no `ZipArchive`) or ZIP upload fails | site unchanged; fallback to the hash-based upload |
| ZIP refused, unpacking fails, abort, network error before the swap | site unchanged; script cleans up; fallback |
| error during the swap, or the PHP process killed during the swap | every step undone, site unchanged; fallback |
| error while cleaning up after the swap | new site is live; leftovers are removed by the next deployment |
| the swap could not be undone (never seen) | job fails; run it again – a ZIP deployment replaces every entry |

A cancelled workflow (a newer push) stops the job, not the PHP request on the server: a swap that has begun finishes.

**Set up once:** nothing new – the same `FTP_*`/`FTP_DEV_*` secrets. The host must run PHP for the document root with the
extension zip (class `ZipArchive`, standard at all-inkl.com; the Kasmin updater on the demos needs it too); the probe
checks it. To skip the ZIP deployment set the variable `DEPLOY_METHOD` to `ftp` (repository or environment
`production`/`development`).

The website is public on purpose: corrections are welcome as issues or pull requests (German or English).
This website does not use cookies, tracking or external fonts.
