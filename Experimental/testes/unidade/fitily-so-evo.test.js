// FIT-07: na loja que virou para o Fitily, o que só existe no EVO some e não roda —
// FREE antecedência, grade de fixas, bloqueio do app, chave do autenticador e a linha
// "EVO — login / 2FA" da Saúde; a cobrança fica desligada até ser migrada; a comparação
// EVO × Fitily diária para. Voltando para o EVO, tudo vale de novo. (decisão do dono, 14/12/2026)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ambienteIsolado } = require('../ajuda');

const FITILY = { sistema: 'fitily', origens: { sofia: 'a', formulario: 'b', express: 'c' }, desde: '2026-12-13' };

test('FIT-07 loja no Fitily: envios só do EVO e cobrança desligados; no EVO continuam ligados', () => {
  const amb = ambienteIsolado();
  try {
    const ja = amb.req('jobs-ativos');
    for (const k of ['freeAntecedencia', 'gradeFixas', 'inadimplentes', 'inadimplentesHoje', 'morning', 'ausentes10'])
      assert.strictEqual(ja.ativo(k), true, `${k} ligado no EVO`);
    amb.gravarData('fonte-gestao.json', FITILY);
    for (const k of ['freeAntecedencia', 'gradeFixas', 'inadimplentes', 'inadimplentesHoje'])
      assert.strictEqual(ja.ativo(k), false, `${k} desligado na loja Fitily`);
    ja.setAtivo('freeAntecedencia', true);
    assert.strictEqual(ja.ativo('freeAntecedencia'), false, 'ligar no painel não religa na loja Fitily');
    for (const k of ['morning', 'ausentes10', 'aniversariantes'])
      assert.strictEqual(ja.ativo(k), true, `${k} continua ligado`);
    amb.gravarData('fonte-gestao.json', { ...FITILY, sistema: 'evo' });
    assert.strictEqual(ja.ativo('gradeFixas'), true, 'voltou para o EVO: liga de novo');
  } finally { amb.limpar(); }
});

test('FIT-07 loja no Fitily: telas sem FREE, bloqueio do app e chave do autenticador; cobrança avisa que está desligada', () => {
  const amb = ambienteIsolado();
  try {
    const E = amb.req('painel-estado'); E._navSess = { admin: true, telas: [] };
    const pw = amb.req('painel-whatsapp');
    const evoMsg = pw.paginaMensagens(), evoCob = pw.paginaCobranca();
    assert.match(evoMsg, /id="sec-free"/);
    assert.match(evoCob, /id="sec-app"/);
    assert.ok(!/Cobrança desligada nesta loja/.test(evoCob));
    amb.gravarData('fonte-gestao.json', FITILY);
    const fiMsg = pw.paginaMensagens(), fiCob = pw.paginaCobranca();
    assert.ok(!/id="sec-free"|#sec-free/.test(fiMsg), 'FREE antecedência some');
    assert.ok(!/id="sec-app"/.test(fiCob), 'bloqueio do app some');
    assert.match(fiCob, /Cobrança desligada nesta loja/);
    assert.strictEqual(pw.card2FA(), '', 'chave do autenticador do EVO some');
  } finally { amb.limpar(); }
});

test('FIT-07 loja no Fitily: Saúde sem a linha do EVO e comparação EVO × Fitily diária parada', () => {
  const src = (f) => fs.readFileSync(path.resolve(__dirname, '..', '..', 'src', f), 'utf8');
  assert.match(src('painel-indicadores.js'), /const sdDaTela = \[cardExp, cardSof, lojaFitily \? null : cardEvo,/);
  const sch = src('scheduler.js');
  const i = sch.indexOf("cron.schedule('20 6 * * *'");
  assert.ok(i > 0);
  assert.match(sch.slice(i, i + 700), /if \(require\('\.\/fonte-robo'\)\.ehFitily\(\)\) \{ log\('🔄 Fitily × EVO: loja já virou/);
});

test('FIT-07 loja no Fitily: na Saúde a leitura das alunas ativas diz Fitily', () => {
  const { envioProblemas } = require(path.resolve(__dirname, '..', '..', 'src', 'envios-auto.js'));
  const sit = { desde: 0, boot: 0, itens: [{ chave: 'ativasFoto', estado: 'ok', previsto: 1, disparo: 1, falha: null }] };
  assert.match(envioProblemas({ sit, titulos: {}, ativo: () => true, noFitily: true }).todos, /Alunas ativas \(leitura do Fitily\)/);
  assert.match(envioProblemas({ sit, titulos: {}, ativo: () => true, noFitily: false }).todos, /Alunas ativas \(leitura do EVO\)/);
});
