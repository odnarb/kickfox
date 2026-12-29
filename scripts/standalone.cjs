// Run after "npx expo export --platform web --output-dir dist".
// Converts this app's single Metro bundle and media into a portable browser demo.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(process.argv[2] || 'dist');
const output = path.resolve(process.argv[3] || 'Kickfox.html');
const read = (file) => fs.readFileSync(path.join(root, file));
const types = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};

let html = read('index.html').toString();
const scripts = [
  ...html.matchAll(/<script\s+src="(\/_expo\/static\/js\/web\/[\w.-]+\.js)"[^>]*><\/script>/g),
];
if (scripts.length !== 1) throw new Error('Expected a single Expo web bundle.');
const [tag, bundlePath] = scripts[0];
let bundle = read(bundlePath).toString();
const assets = [];
for (const file of fs.readdirSync(path.join(root, 'assets'), { recursive: true, withFileTypes: true })) {
  if (!file.isFile()) continue;
  const src = path.relative(root, path.join(file.parentPath, file.name)).split(path.sep).join('/');
  const type = types[path.extname(src).toLowerCase()];
  const literal = JSON.stringify('/' + src);
  if (!type || !bundle.includes(literal)) throw new Error('Cannot embed ' + src);
  bundle = bundle.replaceAll(literal, 'globalThis.kickfoxAssets[' + assets.length + ']');
  assets.push([type, read(src).toString('base64')]);
}

// A short object URL per asset keeps React's source comparisons inexpensive.
const init = `globalThis.kickfoxAssets = ${JSON.stringify(assets)}.map(([type, encoded]) => {
  const raw = atob(encoded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], {type}));
});`;
html = html
  .replace('"/favicon.ico"', '"data:image/x-icon;base64,' + read('favicon.ico').toString('base64') + '"')
  .replace(
    tag,
    () =>
      '<script>' +
      init +
      '</script>\n<script>\n' +
      bundle.replace(/<\/script/gi, '<\\/script') +
      '\n</script>',
  );
fs.writeFileSync(output, html);
console.log(`Saved ${output} with ${assets.length} assets`);
