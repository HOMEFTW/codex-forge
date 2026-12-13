import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
const root = path.resolve(import.meta.dirname, '..');
await import('./build-information-detector.mjs');
const destination = path.join(root, 'dist', 'fast-extension');
if (!destination.startsWith(root + path.sep)) throw new Error('Invalid build path');
fs.rmSync(destination, { recursive: true, force: true });
fs.mkdirSync(path.join(destination, 'ui'), { recursive: true });
for (const name of fs.readdirSync(path.join(root, 'runtime'))) fs.copyFileSync(path.join(root, 'runtime', name), path.join(destination, name));
fs.cpSync(path.join(root, 'plugins'), path.join(destination,'plugins'), {recursive:true});
// Both sandboxed room views load the same self-contained document.
const roomPanel = path.join(destination, 'plugins/forge.agent-room/panel.html');
const roomMarkdown = await build({
  stdin: { contents: "import MarkdownIt from 'markdown-it'; window.roomMarkdown = new MarkdownIt({html:false, linkify:true, breaks:true}).disable('image');", resolveDir: root },
  bundle: true, platform: 'browser', format: 'iife', minify: true, write: false, metafile: true, legalComments: 'inline',
});
const parser = roomMarkdown.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
fs.writeFileSync(roomPanel, fs.readFileSync(roomPanel, 'utf8').replace('</head>', () => '<script>' + parser + '</script></head>'));
fs.copyFileSync(path.join(root,'assets','codex-forge.ico'),path.join(destination,'codex-forge.ico'));
fs.copyFileSync(path.join(root,'forge.config.json'),path.join(destination,'forge.config.json'));
fs.cpSync(path.join(root,'marketplace'),path.join(destination,'marketplace'),{recursive:true});
fs.cpSync(path.join(root, 'vendor/7zip'), path.join(destination, 'vendor/7zip'), { recursive: true });
const nexusResult = await build({ entryPoints: [path.join(root, 'runtime', 'nexus.cjs')], bundle: true, metafile: true, outfile: path.join(destination, 'nexus.cjs'), platform: 'node', format: 'cjs', target: ['node22'], legalComments: 'linked' });
const result = await build({ entryPoints: [path.join(root, 'ui', 'app.jsx')], bundle: true, minify: true, metafile: true, outfile: path.join(destination, 'ui', 'app.js'), format: 'iife', target: ['chrome140'], define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'linked' });
const dshResult = await build({ entryPoints: [path.join(root, 'ui', 'dsh-client.jsx')], bundle: true, minify: true, metafile: true, outfile: path.join(destination, 'ui', 'dsh-client.js'), format: 'iife', target: ['chrome140'], jsx: 'automatic', alias: { clsx: path.join(root, 'ui', 'dsh-classnames.js') }, define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'linked' });
fs.copyFileSync(path.join(root, 'ui', 'index.html'), path.join(destination, 'ui', 'index.html'));
const dependencies = new Set();
for (const input of new Set([...Object.keys(result.metafile.inputs), ...Object.keys(dshResult.metafile.inputs), ...Object.keys(nexusResult.metafile.inputs), ...Object.keys(roomMarkdown.metafile.inputs)])) {
  const absolute = path.resolve(input), marker = path.sep + 'node_modules' + path.sep, at = absolute.lastIndexOf(marker);
  if (at < 0) continue;
  const parts = absolute.slice(at + marker.length).split(path.sep), count = parts[0].startsWith('@') ? 2 : 1;
  dependencies.add(path.join(absolute.slice(0, at + marker.length), ...parts.slice(0, count)));
}
let licenses = 'FAST canvas extension third-party dependencies\n\n';
for (const moduleRoot of dependencies) {
  const pkg = JSON.parse(fs.readFileSync(path.join(moduleRoot, 'package.json'), 'utf8'));
  licenses += `${pkg.name} ${pkg.version} (${pkg.license})\n`;
  const license = fs.readdirSync(moduleRoot).find(file => /^licen[cs]e/i.test(file));
  if (license) licenses += fs.readFileSync(path.join(moduleRoot, license), 'utf8') + '\n\n';
}
licenses += '\nDSH UI primitives (MIT)\n' + fs.readFileSync(path.join(root, 'vendor', 'dsh-ui-primitives', 'LICENSE'), 'utf8');
licenses += '\n7-Zip Extra 26.05 (LGPL 2.1 / BSD; corresponding source included in vendor/7zip)\n' + fs.readFileSync(path.join(root, 'vendor/7zip/License.txt'), 'utf8');
fs.writeFileSync(path.join(destination, 'THIRD-PARTY-NOTICES.txt'), licenses);
console.log('Built ' + destination);
