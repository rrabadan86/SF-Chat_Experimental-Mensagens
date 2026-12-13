// DEP-09: cache do navegador do WhatsApp (robô e SoFIA) limitado e apagado quando incha,
// sem nunca tocar no login (Setor Bueno, 13/12/2026: 607 MB de cache e CPU limitada).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const SRC = path.resolve(__dirname, '..', '..', 'src');
const cache = require(path.join(SRC, 'wa-cache-navegador.js'));

test('DEP-09 cache do navegador: apaga Cache e Code Cache grandes e deixa o login', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
  try {
    const perfil = path.join(tmp, 'session', 'Default');
    for (const d of ['Cache/Cache_Data', 'Code Cache/js', 'IndexedDB/https_web.whatsapp.com_0.indexeddb.leveldb', 'Local Storage', 'Service Worker']) fs.mkdirSync(path.join(perfil, d), { recursive: true });
    fs.writeFileSync(path.join(perfil, 'Cache/Cache_Data', 'a'), Buffer.alloc(3 * 1024 * 1024));
    fs.writeFileSync(path.join(perfil, 'Code Cache/js', 'b'), Buffer.alloc(1024 * 1024));
    fs.writeFileSync(path.join(perfil, 'IndexedDB/https_web.whatsapp.com_0.indexeddb.leveldb', 'login'), 'x');
    fs.writeFileSync(path.join(perfil, 'Local Storage', 'ls'), 'x');

    const pequeno = cache.limparSeGrande(tmp, { limiteMB: 10 });
    assert.strictEqual(pequeno.limpou, false, 'abaixo do limite não apaga');
    assert.ok(fs.existsSync(path.join(perfil, 'Cache')));

    const r = cache.limparSeGrande(tmp, { limiteMB: 2 });
    assert.strictEqual(r.limpou, true);
    assert.ok(!fs.existsSync(path.join(perfil, 'Cache')) && !fs.existsSync(path.join(perfil, 'Code Cache')));
    for (const fica of ['IndexedDB/https_web.whatsapp.com_0.indexeddb.leveldb/login', 'Local Storage/ls', 'Service Worker']) {
      assert.ok(fs.existsSync(path.join(perfil, fica)), `o login (${fica}) fica`);
    }
    assert.deepStrictEqual(cache.limparSeGrande(path.join(tmp, 'nao-existe')), { limpou: false, mb: 0 });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('DEP-09 cache do navegador: robô e SoFIA sobem com o limite e limpam antes de abrir o navegador', () => {
  assert.ok(cache.ARGS.some(a => /^--disk-cache-size=\d+$/.test(a)));
  const robo = fs.readFileSync(path.join(SRC, 'wa-client.js'), 'utf8');
  assert.match(robo, /wa-cache-navegador'\)\.ARGS/);
  assert.match(robo, /limparSeGrande\(AUTH_DIR[\s\S]*?client = criarClient\(\)/);
  const sofia = fs.readFileSync(path.join(SRC, '..', '..', 'ChatBot', 'sofia-listener.ts'), 'utf8');
  assert.match(sofia, /\.\.\.cacheNavegador\.ARGS/);
  const iLimpa = sofia.indexOf('cacheNavegador.limparSeGrande(AUTH_DIR'), iInit = sofia.indexOf('await client.initialize()');
  assert.ok(iLimpa > 0 && iLimpa < iInit, 'a SoFIA limpa antes de abrir o navegador');
});
