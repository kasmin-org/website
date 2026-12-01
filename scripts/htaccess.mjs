// Server configuration of a target: server/htaccess-<target> with the redirects for older documentation links
// (generated from src/versions.json, see htaccessRules in src/doc-versions.mjs) in place of the marker line.
// Usage: node scripts/htaccess.mjs production|dev > dist/.htaccess
import fs from 'node:fs';
import { htaccessRules } from '../src/doc-versions.mjs';

const target = process.argv[2];
if (!['production', 'dev'].includes(target)) {
	console.error('Usage: node scripts/htaccess.mjs production|dev');
	process.exit(1);
}
const marker = '# @docs-version-redirects';
const template = fs.readFileSync(new URL(`../server/htaccess-${target}`, import.meta.url), 'utf8');
if (!template.includes(marker)) throw new Error(`server/htaccess-${target}: marker "${marker}" missing`);
const versions = JSON.parse(fs.readFileSync(new URL('../src/versions.json', import.meta.url), 'utf8'));
process.stdout.write(template.replace(marker, htaccessRules(versions)));
