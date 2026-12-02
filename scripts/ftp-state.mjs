// Writes the state file of SamKirkland/FTP-Deploy-Action (.ftp-deploy-sync-state.json) for a built site, exactly as the
// action would after uploading it: every folder and file of dist/ with size and SHA-256, without the action's default
// excludes (**/.git*, **/node_modules/**). The ZIP deployment puts it on the server with the site, so that the
// hash-based upload (the fallback) afterwards only uploads what really changed, and so that the next ZIP deployment
// knows which top-level entries belong to the site.
// Usage: node scripts/ftp-state.mjs dist > state.json
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
if (!root || !fs.statSync(root).isDirectory()) {
	console.error('Usage: node scripts/ftp-state.mjs <dist folder>');
	process.exit(1);
}
const excluded = (name) => name.startsWith('.git') || name === 'node_modules';
const records = [];
function walk(rel) {
	for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
		if (excluded(entry.name) || (!rel && entry.name === '.ftp-deploy-sync-state.json')) continue;
		const name = rel ? `${rel}/${entry.name}` : entry.name;
		if (entry.isDirectory()) {
			records.push({ type: 'folder', name, size: undefined });
			walk(name);
		} else if (entry.isFile()) {
			const data = fs.readFileSync(path.join(root, name));
			records.push({ type: 'file', name, size: data.length, hash: crypto.createHash('sha256').update(data).digest('hex') });
		} else {
			throw new Error(`not a file or folder: ${name}`);
		}
	}
}
walk('');
process.stdout.write(JSON.stringify({
	description: 'DO NOT DELETE THIS FILE. This file is used to keep track of which files have been synced in the most recent deployment. If you delete this file a resync will need to be done (which can take a while) - read more: https://github.com/SamKirkland/FTP-Deploy-Action',
	version: '1.0.0',
	generatedTime: Date.now(),
	data: records,
}, undefined, 4));
