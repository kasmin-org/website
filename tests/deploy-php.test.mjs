// server/deploy.php: the checks of ZIP entries, and putting the previous site back from the journal of the swap – also
// after the PHP process was killed in the middle of it. Needs the PHP command line (skipped without it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const script = new URL('../server/deploy.php', import.meta.url).pathname;
const php = spawnSync('php', ['-v']).status === 0;

// Runs PHP code with the functions of deploy.php loaded (it returns before the request part on the command line).
function run(code, docroot = os.tmpdir()) {
	const prelude = `require ${JSON.stringify(script)};
		$docroot = ${JSON.stringify(docroot)}; $work = $docroot . '/.kasmin-deploy-${'A'.repeat(32)}';`;
	return execFileSync('php', ['-d', 'display_errors=stderr', '-r', prelude + code], { encoding: 'utf8' });
}

test('ZIP entries: no server-side scripts or server configuration, also not in disguise', { skip: !php && 'no php' }, () => {
	const names = {
		ok: ['index.html', '.htaccess', 'docs/php-guide.html', 'a.phpx', 'd.php/', '_astro/x.js', 'de/docs/0.46.3/index.html',
			'.ftp-deploy-sync-state.json'],
		refused: ['x.php', 'x.PHP7', 'x.php.', 'x.php.txt', 'a.PHTML.jpg', 'z.shtml', 'a/b.cgi', 'docs/.htaccess', 'a/.HTACCESS',
			'.user.ini', 'a/.USER.INI', 'a/php.ini', '.htpasswd', '../x', 'a/../../x', '/x', 'a\\b', 'a//b', './x', 'a\u0000b',
			'.well-known/x', '.git/config', '.kasmin-deploy-x/y', 'logs/', 'x.log', '.ftp-deploy-sync-state.json/x'],
	};
	const out = JSON.parse(run(`$r = [];
		foreach (json_decode(${JSON.stringify(JSON.stringify([...names.ok, ...names.refused]))}, true) as $n) {
			try { check_path($n); $r[$n] = 'ok'; } catch (DeployError $e) { $r[$n] = 'refused'; }
		}
		echo json_encode($r);`));
	for (const n of names.ok) assert.equal(out[n], 'ok', n);
	for (const n of names.refused) assert.equal(out[n], 'refused', n);
});

test('swap journal: a swap killed at any point is undone, also twice', { skip: !php && 'no php' }, () => {
	// The journal of a full swap of index.html (file → file), _astro (folder → folder), new-page (new) and old-page
	// (removed). A killed process leaves the first k entries, the last one possibly recorded but not done.
	const journal = [['replaced', 'index.html'], ['out', '_astro'], ['in', '_astro'], ['in', 'new-page'], ['out', 'old-page']];
	for (let k = 0; k <= journal.length; k++) {
		for (const lastDone of k === 0 ? [true] : [true, false]) {
			const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-php-'));
			const work = path.join(root, `.kasmin-deploy-${'A'.repeat(32)}`);
			const write = (name, text) => {
				fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
				fs.writeFileSync(path.join(root, name), text);
			};
			write('index.html', 'old index');
			write('_astro/a.css', 'old css');
			write('old-page/index.html', 'old page');
			write('manual/readme.txt', 'by hand');
			const stage = (name, text) => write(path.relative(root, path.join(work, 'staging', name)), text);
			stage('index.html', 'new index');
			stage('_astro/b.css', 'new css');
			stage('new-page/index.html', 'new page');
			fs.mkdirSync(path.join(work, 'trash'));
			const before = snapshot(root, work);
			// Make the moves of the first k entries (the k-th only if lastDone).
			const live = (e) => path.join(root, e);
			const trash = (e) => path.join(work, 'trash', e);
			const staged = (e) => path.join(work, 'staging', e);
			journal.slice(0, k).forEach(([what, e], i) => {
				if (i === k - 1 && !lastDone) return;
				if (what === 'replaced') { fs.copyFileSync(live(e), trash(e)); fs.renameSync(staged(e), live(e)); }
				if (what === 'out') fs.renameSync(live(e), trash(e));
				if (what === 'in') fs.renameSync(staged(e), live(e));
			});
			if (!lastDone && journal[k - 1][0] === 'replaced') fs.copyFileSync(live('index.html'), trash('index.html'));
			const code = `$GLOBALS['zd']['state'] = ['journal' => json_decode(${JSON.stringify(JSON.stringify(journal.slice(0, k)))}, true)];
				$a = undo_swap($docroot, $work);
				$GLOBALS['zd']['state'] = ['journal' => json_decode(${JSON.stringify(JSON.stringify(journal.slice(0, k)))}, true)];
				$b = undo_swap($docroot, $work);
				echo json_encode([$a, $b]);`;
			assert.deepEqual(JSON.parse(run(code, root)), [true, true], `k=${k} lastDone=${lastDone}`);
			assert.deepEqual(snapshot(root, work), before, `k=${k} lastDone=${lastDone}`);
			fs.rmSync(root, { recursive: true });
		}
	}
});

// Every file of the document root outside the working folder, with its content.
function snapshot(root, work) {
	const files = {};
	const walk = (dir, prefix) => {
		for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, d.name);
			if (p === work) continue;
			if (d.isDirectory()) walk(p, `${prefix}${d.name}/`);
			else files[prefix + d.name] = fs.readFileSync(p, 'utf8');
		}
	};
	walk(root, '');
	return files;
}
