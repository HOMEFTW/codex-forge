'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const hash = data => createHash('sha256').update(data).digest('hex');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-atomic-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const target = path.join(root, 'delivery');
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target, 'app.keep'), 'old app');
  fs.writeFileSync(path.join(target, 'forge-install.json'), '{"forgeVersion":"old"}');
  return { root, target, assertOld(directory = target) {
    assert.deepEqual(fs.readdirSync(directory).sort(), ['app.keep', 'forge-install.json']);
    assert.equal(fs.readFileSync(path.join(directory, 'app.keep'), 'utf8'), 'old app');
    assert.equal(fs.readFileSync(path.join(directory, 'forge-install.json'), 'utf8'), '{"forgeVersion":"old"}');
  } };
}

test('late EXE anchor failure preserves the existing delivery and removes staging', t => {
  const { root, target, assertOld } = fixture(t);
  const project = path.join(root, 'forge'), source = path.join(root, 'official');
  function put(base, file, value) {
    const dest = path.join(base, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, value);
  }
  const payload = Buffer.from('fixture');
  const header = Buffer.from(JSON.stringify({ files: { 'file.txt': { size: payload.length, offset: '0', integrity: {
    algorithm: 'SHA256', hash: hash(payload), blockSize: 16, blocks: [hash(payload)],
  } } } }));
  const padded = Math.ceil(header.length / 4) * 4, prefix = Buffer.alloc(16 + padded);
  prefix.writeUInt32LE(4, 0); prefix.writeUInt32LE(8 + padded, 4); prefix.writeUInt32LE(4 + padded, 8); prefix.writeUInt32LE(header.length, 12);
  header.copy(prefix, 16);
  const asar = Buffer.concat([prefix, payload]), exe = Buffer.from('pinned EXE with no ASAR anchor');
  const webview = Buffer.from(asar);
  const webviewHeader = Buffer.from(header.toString().replace('file.txt', 'view.txt'));
  webviewHeader.copy(webview, 16);
  put(source, 'resources/app.asar', asar);
  put(source, 'resources/webview.asar', webview);
  put(source, 'ChatGPT.exe', exe);
  const codexVersion = '26.1209.2770.0';
  put(project, 'forge.config.json', JSON.stringify({ codexVersion, version: 'fixture', apiVersion: 8 }));
  const adapter = {
    patchSet: 'dec09', members: { network: 'network.js', metadataGeneration: 'titles.js' },
    rspackModules: [], webviewArchive: 'webview.asar', baseASARSHA256: hash(asar), baseWebviewASARSHA256: hash(webview), baseExecutableSHA256: hash(exe),
    degradedCapabilities: [{ feature: 'fixture', reason: 'intentional' }],
  };
  const adapterPath = `adapters/${codexVersion}.json`;
  put(project, adapterPath, JSON.stringify(adapter));
  put(project, 'forge-payload.json', '{"files":[]}');
  const script = require.resolve('../scripts/build-client.mjs');
  const run = () => spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {buildClient} from ${JSON.stringify(require('node:url').pathToFileURL(script).href)}; buildClient(...process.argv.slice(1));`,
    source, target, project], { encoding: 'utf8', env: { ...process.env, FAST_NO_PATCH: '1' } });
  const failed = run();
  assert.equal(failed.status, 1, failed.stderr || failed.error?.message);
  assert.match(failed.stderr, /\[Codex 26\.1209\.2770\.0\] \[core\.exeIntegrity\] \[ChatGPT\.exe\] ASAR EXE integrity anchor changed/);
  assertOld();
  assert.deepEqual(fs.readdirSync(root).sort(), ['delivery', 'forge', 'official']);

  const validExe = hash(header) + ' ' + hash(webviewHeader);
  put(source, 'ChatGPT.exe', validExe);
  put(project, adapterPath, JSON.stringify({ ...adapter, baseExecutableSHA256: hash(validExe) }));
  for (const file of ['dist/fast-extension/main.cjs', 'dist/CodexForge.exe', 'dist/CodexForge.exe.config', 'assets/codex-forge.ico', 'scripts/Launch-Codex-Forge.ps1']) {
    put(project, file, 'fixture');
  }
  const success = run();
  assert.equal(success.status, 0, success.stderr || success.error?.message);
  const manifest = JSON.parse(fs.readFileSync(path.join(target, 'forge-install.json')));
  assert.deepEqual(manifest.degradedCapabilities, [...adapter.degradedCapabilities, { feature: 'nativePatches', reason: 'FAST_NO_PATCH' }]);
  assert.equal(manifest.integrityChecksEnabled, true);
  assert.equal(manifest.webviewAsarSHA256, hash(webview));
  assert(!fs.existsSync(path.join(target, 'app.keep')));
  assert.deepEqual(fs.readdirSync(root).sort(), ['delivery', 'forge', 'official']);
});

test('failed directory publication rolls back the original delivery', async t => {
  const { stageDelivery } = await import('../scripts/build-client.mjs');
  const { root, target, assertOld } = fixture(t);
  const failure = new Error('injected publish error');
  assert.throws(() => stageDelivery(target, staging => {
    assertOld();
    fs.writeFileSync(path.join(staging, 'new'), 'new');
  }, (from, to) => {
    if (path.basename(from) === 'delivery' && path.basename(path.dirname(from)).startsWith('.delivery.build-')) {
      assertOld(path.join(path.dirname(from), 'previous'));
      throw failure;
    }
    fs.renameSync(from, to);
  }), error => error === failure);
  assertOld();
  assert.deepEqual(fs.readdirSync(root), ['delivery']);
});

test('rollback error retains the original directory and reports both failures', async t => {
  const { stageDelivery } = await import('../scripts/build-client.mjs');
  const { root, target, assertOld } = fixture(t);
  const publish = Error('publish failed'), rollback = Error('rollback failed');
  let renames = 0, backup;
  assert.throws(() => stageDelivery(target, staging => {
    fs.writeFileSync(path.join(staging, 'new'), 'new');
  }, (from, to) => {
    if (++renames === 2) throw publish;
    if (renames === 3) throw rollback;
    backup = to;
    fs.renameSync(from, to);
  }), error => {
    assert.deepEqual(error.errors, [publish, rollback]);
    assert(error.message.includes(backup));
    return true;
  });
  assert(!fs.existsSync(target));
  assertOld(backup);
  assert.deepEqual(fs.readdirSync(path.dirname(backup)), ['previous']);
  assert.deepEqual(fs.readdirSync(root), [path.basename(path.dirname(backup))]);
});
