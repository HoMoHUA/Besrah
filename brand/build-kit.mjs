// Build a private, offline design review from the same fonts, service registry, glyph map and motion as the app.
// No network, dependencies, system fonts, or generated assets in the production app.
import { readFileSync, writeFileSync } from 'node:fs';
import { SERVICES } from '../apps/miniapp/services.js';

const base = new URL('./', import.meta.url);
const read = path => readFileSync(new URL(path, base), 'utf8');
const app = path => '../apps/miniapp/' + path;
const data = (mime, bytes) => 'data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64');
const uri = (mime, path) => data(mime, readFileSync(new URL(path, base)));
const hm7 = app('vendor/hm7/');
const bundle = read(hm7 + 'components/bundle.css');
const symbols = [...bundle.matchAll(/\.hms-(\w+)::before\s*\{\s*content:\s*"\\([a-f\d]+)"/gi)].map(m => m[1]);
if (!symbols.length || SERVICES.some(s => !symbols.includes(s.symbol))) throw Error('HM7 symbol map changed');
const tokens = read(hm7 + 'tokens.css').replace(/@font-face.+/g, line =>
  line.includes('"HMSymbol"') ? line.replace('fonts/HMSymbol.woff2', uri('font/woff2', hm7 + 'fonts/HMSymbol.woff2')) : '');
const skin = read(app('skin.css')).replace(/assets\/fonts\/[a-z0-9-]+\.woff2/g, path => uri('font/woff2', app(path)));
const tabs = [...read(app('index.html')).matchAll(/hms-(\w+) nav-outline".*?hms-(\w+) nav-filled".*?<\/i>([^<]+)<\/button>/g)]
  .map(([, outline, filled, title]) => ({ outline, filled, title }));
if (tabs.length !== 5 || tabs.some(t => !symbols.includes(t.outline) || !symbols.includes(t.filled))) {
  throw Error('HM7 tab pairs missing');
}
const styles = [tokens, bundle, skin, read(app('loading.css')), read('kit.css')];
const dom = data('text/javascript', read(app('ui/dom.js')));
const markModule = data('text/javascript', read(app('ui/service-marks.js')));
const loader = data('text/javascript', read(app('ui/loading.js'))
  .replace("'./dom.js'", "'" + dom + "'")
  .replace("'./service-marks.js'", "'" + markModule + "'"));
const kit = read('kit.template.html').replaceAll('{{CSS}}', () => styles.join('\n'))
  .replaceAll('{{LOGO}}', uri('image/svg+xml', app('assets/logo.svg')))
  .replaceAll('{{MARK}}', uri('image/svg+xml', 'mark.svg'))
  .replaceAll('{{REVERSE}}', uri('image/svg+xml', 'reverse.svg'))
  .replaceAll('{{MONO}}', uri('image/svg+xml', 'mono.svg'))
  .replaceAll('{{LANDSCAPE}}', uri('image/svg+xml', app('assets/hero-brand.svg')))
  .replaceAll('{{SERVICES}}', () => JSON.stringify(SERVICES.map(({ id, title, mark, symbol, hint }) => ({ id, title, mark, symbol, hint }))))
  .replaceAll('{{TABS}}', () => JSON.stringify(tabs))
  .replaceAll('{{SYMBOLS}}', () => JSON.stringify(symbols))
  .replaceAll('{{PALETTE}}', () => read('palette.json'))
  .replaceAll('{{MARK_MODULE}}', markModule)
  .replaceAll('{{LOADER}}', loader)
  .replaceAll('{{SCRIPT}}', () => read('kit.js'))
  .replaceAll('{{LICENSES}}', () => ['estedad', 'nunito'].map(n => read(app('assets/fonts/' + n + '-OFL.txt'))).join('\n'));
if (/\{\{[A-Z]+\}\}/.test(kit)) throw Error('Unresolved kit placeholder');
writeFileSync(process.argv[2] || 'Jorin-Brand-Kit.html', kit);
console.log(symbols.length + ' HM7 symbols, ' + SERVICES.length + ' services');
