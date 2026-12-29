import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(process.argv[2] || '.');
const ignored = new Set(['sw.js', 'offline-manifest.json', '_headers', '_redirects']);

async function collect(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const path = `${prefix}${entry.name}`;
    if (entry.isDirectory()) files.push(...await collect(join(directory, entry.name), `${path}/`));
    else if (entry.isFile() && !ignored.has(path)) files.push(path);
  }
  return files;
}

const [previous, worker] = await Promise.all([
  readFile(join(root, 'offline-manifest.json'), 'utf8').then(JSON.parse),
  readFile(join(root, 'sw.js'), 'utf8'),
]);
if (typeof previous.version !== 'string' || !previous.version || !worker.includes(previous.version)) {
  throw new Error('The offline worker and manifest must belong to the same site build.');
}

const files = (await collect(root)).sort();
const bank = await readFile(join(root, 'data/library.json'));
const bankSha256 = createHash('sha256').update(bank).digest('hex');
const library = JSON.parse(bank);
for (const asset of library.assets) {
  if (!files.includes(`data/${asset.path}`)) throw new Error(`Missing published image: ${asset.path}`);
}
const hash = createHash('sha256');
for (const file of files) {
  hash.update(file);
  hash.update(file === 'data/library.json' ? bank : await readFile(join(root, file)));
}
const version = hash.digest('hex').slice(0, 20);
await writeFile(join(root, 'sw.js'), worker.replaceAll(previous.version, version));
await writeFile(join(root, 'offline-manifest.json'), JSON.stringify({ version, bankSha256, files: ['./', ...files] }));
console.log(`last Q: prepared ${files.length} files for offline use (${version}).`);
