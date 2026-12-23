// Backup diário (backup-dados.js): arquivo que muda durante a cópia não é falha; falha de verdade não
// deixa cópia pela metade no lugar de uma boa.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ambienteIsolado } = require('../ajuda');

test('backup: arquivo mudando durante a cópia vale como backup bom; falha de verdade apaga a cópia pela metade', () => {
  const amb = ambienteIsolado();
  try {
    amb.gravarData('contatos.json', { a: 1 }); amb.gravarSofia('sofia-conversas.json', { b: 1 });
    const bin = path.join(amb.raiz, 'bin'), bkp = path.join(amb.exp, 'backups'), real = execFileSync('which', ['tar']).toString().trim();
    fs.mkdirSync(bin);
    const rodar = (sai) => { // o tar de verdade, mas terminando com o código pedido
      fs.writeFileSync(path.join(bin, 'tar'), `#!/bin/sh\n${real} "$@"\nexit ${sai}\n`, { mode: 0o755 });
      const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, SOFIA_DIR: amb.sofia, NTFY_TOPIC: '', NTFY_URL: '' }; // sem tópico: nada sai para a rede
      execFileSync(process.execPath, ['src/backup-dados.js'], { cwd: amb.exp, env, stdio: 'pipe' });
      return fs.existsSync(bkp) ? fs.readdirSync(bkp).map((f) => f.split('-')[0]).sort() : [];
    };
    assert.deepStrictEqual(rodar(2), [], 'falhou: não sobra arquivo');
    assert.deepStrictEqual(rodar(1), ['data', 'sofia'], 'arquivo mudou durante a leitura: as duas cópias valem');
    const arq = path.join(bkp, fs.readdirSync(bkp).find((f) => f.startsWith('data-')));
    assert.match(execFileSync(real, ['-tzf', arq]).toString(), /data\/contatos\.json/);
  } finally { amb.limpar(); }
});
