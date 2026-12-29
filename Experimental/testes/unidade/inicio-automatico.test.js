// DEP-10: servidor que reinicia traz painel, robô, SoFIA e formulário de volta sozinho.
// Asa Norte, 29/12/2026: o "pm2 startup" era só um lembrete na tela do instalador. PM2 e systemd de mentira.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const RAIZ = path.resolve(__dirname, '..', '..', '..');
const { ligar, texto } = require(path.join(RAIZ, 'scripts', 'inicio-automatico.js'));

function servidor({ ligado = false, lista = [{ name: 'loja-painel', pm2_env: {} }], startupLiga = true } = {}) {
  const s = { ligado, feitos: [] };
  s.sh = (cmd, args) => {
    const c = [cmd, ...args].join(' '); s.feitos.push(c);
    if (c === 'systemctl is-enabled pm2-root') { if (!s.ligado) throw new Error('disabled'); return 'enabled'; }
    if (c === 'pm2 jlist') return '[PM2] aviso qualquer\n' + JSON.stringify(lista);
    if (c.startsWith('pm2 startup')) { s.ligado = startupLiga; return ''; }
    return '';
  };
  return s;
}
const op = (s, mais = {}) => ({ sh: s.sh, systemd: true, uid: 0, ...mais });

test('DEP-10 início automático: liga onde falta, não mexe onde já está e nunca salva a lista vazia', () => {
  let s = servidor();
  assert.strictEqual(ligar(op(s)).estado, 'ligado');
  assert.ok(s.feitos.indexOf('pm2 save') > s.feitos.findIndex((c) => c.startsWith('pm2 startup')), 'liga e depois guarda a lista');
  s = servidor({ ligado: true });
  assert.strictEqual(ligar(op(s)).estado, 'ja');
  assert.deepStrictEqual(s.feitos, ['systemctl is-enabled pm2-root'], 'já ligado: não mexe em nada');
  // logo depois de um reinício a lista vem vazia (só o módulo de logs): salvar apagaria a lista boa
  for (const lista of [[], [{ name: 'pm2-logrotate', pm2_env: { pmx_module: true } }]]) {
    s = servidor({ lista });
    assert.strictEqual(ligar(op(s)).estado, 'falhou');
    assert.ok(!s.feitos.includes('pm2 save'), 'lista vazia nunca é salva');
  }
  s = servidor({ startupLiga: false });
  const r = ligar(op(s));
  assert.strictEqual(r.estado, 'falhou'); assert.match(texto(r), /NÃO voltam sozinhos/);
  s = servidor();
  assert.strictEqual(ligar(op(s, { uid: 1000 })).estado, 'nao-se-aplica');
  assert.strictEqual(ligar(op(s, { systemd: false })).estado, 'nao-se-aplica');
  assert.deepStrictEqual(s.feitos, []);
});

test('DEP-10 início automático: o instalador liga e o slimfit-atualizar confere', () => {
  const setup = fs.readFileSync(path.join(RAIZ, 'Experimental', 'setup-novo-studio.sh'), 'utf8');
  assert.match(setup, /\n  pm2 save\n[^\n]*\n  node "\$REPO_DIR\/scripts\/inicio-automatico\.js"/);
  const at = fs.readFileSync(path.join(RAIZ, 'scripts', 'atualizar.js'), 'utf8');
  assert.strictEqual((at.match(/^\s*conferirInicio\(\);/gm) || []).length, 2, 'com e sem novidade para instalar');
  assert.match(at, /function conferirInicio\(\) \{\n\s*if \(SIMULAR\) return;/);
});
