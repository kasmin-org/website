// scripts/ftp-state.mjs must write the state file exactly as SamKirkland/FTP-Deploy-Action (v4.4.0) does, or the
// hash-based upload after a ZIP deployment would skip or repeat files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('state file: folders and files with size and SHA-256, without the default excludes of the action', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ftp-state-'));
	const write = (name, text) => {
		fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
		fs.writeFileSync(path.join(dir, name), text);
	};
	write('index.html', 'home');
	write('.htaccess', 'RewriteEngine On');
	write('de/docs/0.46.3/index.html', 'Doku');
	write('.gitignore', 'x');
	write('docs/.github/x', 'x');
	write('node_modules/a/b.js', 'x');
	write('.ftp-deploy-sync-state.json', '{}');
	const state = JSON.parse(execFileSync('node', ['scripts/ftp-state.mjs', dir], { encoding: 'utf8' }));
	fs.rmSync(dir, { recursive: true, force: true });
	assert.equal(state.version, '1.0.0');
	assert.match(state.description, /^DO NOT DELETE THIS FILE/);
	assert.equal(typeof state.generatedTime, 'number');
	const byName = Object.fromEntries(state.data.map((r) => [r.name, r]));
	assert.deepEqual(Object.keys(byName).sort(), ['.htaccess', 'de', 'de/docs', 'de/docs/0.46.3', 'de/docs/0.46.3/index.html', 'docs', 'index.html']);
	assert.deepEqual(byName.de, { type: 'folder', name: 'de' });
	assert.deepEqual(byName['index.html'], {
		type: 'file', name: 'index.html', size: 4, hash: crypto.createHash('sha256').update('home').digest('hex'),
	});
});
