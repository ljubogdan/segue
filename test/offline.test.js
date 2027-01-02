const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), root = path.join(__dirname, '..');
test('every file the page needs is kept for offline use, and exists', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), list = new Function('self', 'location', 'caches', sw + ';return APP')({ addEventListener() {} }, {}, {}), page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const [, f] of page.matchAll(/(?:src|href)="([\w./-]+\.(?:js|css))"/g)) assert.ok(list.includes(f), f); for (const f of list) assert.ok(fs.existsSync(path.join(root, f)), f);
  for (const [, f] of fs.readFileSync(path.join(root, 'listen.js'), 'utf8').matchAll(/'(\w+net\.js)'/g)) assert.ok(list.includes(f), f);
});
