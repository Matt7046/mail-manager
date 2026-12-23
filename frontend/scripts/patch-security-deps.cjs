// Expo SDK 54 still uses two older dependency APIs. Keep the upstream consumers
// working with security-patched image-size and decode-uri-component releases.
// This script is deterministic and refuses to patch an unfamiliar source.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../node_modules');
const counts = { metro: 0, 'query-string': 0 };
const seen = new Set();
function packageVersion(name, from) {
  let dir = path.dirname(require.resolve(name, { paths: [from] }));
  while (dir !== path.dirname(dir)) {
    const manifest = path.join(dir, 'package.json');
    if (fs.existsSync(manifest)) {
      const p = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      if (p.name === name) return p.version;
    }
    dir = path.dirname(dir);
  }
  throw new Error(`Cannot identify installed ${name}`);
}
function replaceOnce(file, before, after) {
  const source = fs.readFileSync(file, 'utf8');
  if (source.includes(after)) return;
  if (source.split(before).length !== 2) throw new Error(`Unexpected dependency source: ${file}`);
  fs.writeFileSync(file, source.replace(before, after));
}
function visitPackage(dir) {
  const manifest = path.join(dir, 'package.json');
  if (!fs.existsSync(manifest)) return;
  const real = fs.realpathSync(dir);
  if (seen.has(real)) return;
  seen.add(real);
  const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  if (pkg.name === 'metro' && /^0\.83\./.test(pkg.version)) {
    if (!packageVersion('image-size', dir).startsWith('2.')) throw new Error('Metro must resolve patched image-size 2.x');
    replaceOnce(path.join(dir, 'src/Assets.js'),
      'const isImageInput = assetInfo.files[0].includes(".zip/")\n    ? _fs.default.readFileSync(assetInfo.files[0])\n    : assetInfo.files[0];',
      'const isImageInput = isImage ? _fs.default.readFileSync(assetInfo.files[0]) : null;');
    counts.metro++;
  }
  if (pkg.name === 'query-string' && pkg.version === '7.1.3') {
    if (packageVersion('decode-uri-component', dir) !== '0.5.1') throw new Error('query-string must resolve patched decode-uri-component 0.5.1');
    replaceOnce(path.join(dir, 'index.js'),
      "const decodeComponent = require('decode-uri-component');",
      "const decodeComponent = require('decode-uri-component').default;");
    counts['query-string']++;
  }
  visitModules(path.join(dir, 'node_modules'));
}
function visitModules(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const child = path.join(dir, entry.name);
    if (entry.name.startsWith('@') && entry.isDirectory()) {
      for (const scoped of fs.readdirSync(child)) visitPackage(path.join(child, scoped));
    } else if (entry.isDirectory()) visitPackage(child);
  }
}
visitModules(root);
if (!counts.metro || !counts['query-string']) throw new Error(`Expected Expo SDK 54 dependencies not found: ${JSON.stringify(counts)}`);
console.log('Expo security-dependency compatibility:', counts);
