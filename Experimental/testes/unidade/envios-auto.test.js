// PAI-13: o Log de envios de hoje mostra os mesmos envios automáticos com problema que o
// cartão da Saúde (Bueno, 09/12/2026: a Saúde tinha 18 "não rodou" e o Log só uma linha).
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');

const { envioProblemas } = require(path.resolve(__dirname, '..', '..', 'src', 'envios-auto.js'));

const T = Date.parse('2026-12-09T12:00:00-03:00');
const sit = {
  desde: T - 86400000, boot: T,
  itens: [
    { chave: 'saidaGrupos', estado: 'falhou', previsto: T - 3600000, disparo: T - 3600000, falha: { em: T - 3500000, msg: 'leitura das ativas não renovou' } },
    { chave: 'aniversarioEx', estado: 'perdeu', previsto: T - 4 * 3600000, disparo: T - 28 * 3600000, falha: null },
    { chave: 'morning', estado: 'ok', previsto: T - 3 * 3600000, disparo: T - 3 * 3600000, falha: null },
    { chave: 'circuito', estado: 'perdeu', previsto: T - 3600000, disparo: 0, falha: null },
  ],
};
const titulos = { saidaGrupos: 'Saída — não renovou', aniversarioEx: 'Aniversário — ex-alunas', morning: 'Confirmação — hoje', circuito: 'Circuito' };

test('PAI-13 envios automáticos com problema: a mesma lista na Saúde e no Log de envios', () => {
  const r = envioProblemas({ sit, titulos, ativo: (k) => k !== 'circuito' });
  assert.strictEqual(r.falhas.length, 1);
  assert.strictEqual(r.perdidos.length, 1, 'envio desligado fica de fora');
  assert.strictEqual(r.problemas.length, 2);
  assert.match(r.problemas[0], /Saída — não renovou<\/b> — falhou em/);
  assert.match(r.problemas[1], /Aniversário — ex-alunas<\/b> — deveria ter rodado/);
  assert.match(r.problemas[1], /Rodar agora/);
  assert.match(r.nota, /function sdRodar/);
  assert.strictEqual(r.cor, 'erro');
  // as duas telas usam a mesma função
  const src = (f) => fs.readFileSync(path.resolve(__dirname, '..', '..', 'src', f), 'utf8');
  assert.match(src('painel-indicadores.js'), /require\('\.\/envios-auto'\)\.envioProblemas/);
  assert.match(src('painel-whatsapp.js'), /require\('\.\/envios-auto'\)\.envioProblemas/);
  // tudo em dia: nada a mostrar no Log
  const ok = envioProblemas({ sit: { ...sit, itens: [sit.itens[2]] }, titulos, ativo: () => true });
  assert.strictEqual(ok.problemas.length, 0);
  assert.strictEqual(ok.nota, '');
  // tabela "Ver todos os horários": ▶️ Rodar agora em toda linha, mesmo sem problema
  // (Lago Sul 1, 14/12/2026: Ausentes rodou na versão antiga e não havia como forçar)
  assert.match(ok.todos, /Confirmação — hoje.*▶️ Rodar/s);
  assert.match(ok.todos, /function sdRodar/, 'o script do botão vem junto quando não há problema');
  assert.doesNotMatch(r.todos, /function sdRodar/, 'com problema o script já vem na nota (uma vez só)');
  assert.match(r.todos, /Aniversário — ex-alunas.*▶️ Rodar/s);
});

test('PAI-13 todo ▶️ Rodar agora da Saúde e do Log aponta para um job que o painel aceita e o robô sabe rodar (Circuito incluído)', () => {
  const { RODAR } = require(path.resolve(__dirname, '..', '..', 'src', 'envios-auto.js'));
  const { JOBS_DO_LOG } = require(path.resolve(__dirname, '..', '..', 'src', 'painel-whatsapp.js'));
  const aceitos = new Set(JOBS_DO_LOG.map(j => j[1]));
  const sched = fs.readFileSync(path.resolve(__dirname, '..', '..', 'src', 'scheduler.js'), 'utf8');
  const ini = sched.indexOf('const EXEC = {', sched.indexOf('function iniciarRodarJobWatcher'));
  const exec = sched.slice(ini, sched.indexOf('\n  };', ini));
  for (const [chave, [job]] of Object.entries(RODAR)) {
    assert.ok(aceitos.has(job), `${chave} → ${job}: o painel aceita`);
    assert.match(exec, new RegExp('\\b' + job + ':'), `${chave} → ${job}: o robô sabe rodar`);
  }
  assert.ok(RODAR.circuitoConvoca && RODAR.circuitoLembrete, 'Circuito tem o botão');
  assert.ok(RODAR.ausentes10, 'Ausentes há mais de 10 dias tem o botão');
});
