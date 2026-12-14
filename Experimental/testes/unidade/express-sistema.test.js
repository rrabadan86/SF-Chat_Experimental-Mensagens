// FIT-06: o Cadastro Express diz o sistema certo da loja — "Agendar no Fitily" na loja que
// virou (o botão ainda dizia "Agendar no EVO", 14/12/2026); a parte de configuração do EVO
// some e o Circuito fica liberado (a grade dele vem do Fitily).
const test = require('node:test');
const assert = require('node:assert');
const { ambienteIsolado } = require('../ajuda');

test('FIT-06 Cadastro Express na loja do Fitily: botão e textos dizem Fitily; no EVO continuam EVO', () => {
  const amb = ambienteIsolado();
  try {
    const E = amb.req('painel-estado'); E._navSess = { admin: true, telas: [] };
    const pw = amb.req('painel-whatsapp');
    const evo = pw.paginaExpress();
    assert.match(evo, /📅 Agendar no EVO</);
    assert.match(evo, /Aula experimental no EVO — atividade e serviço/);
    amb.gravarData('fonte-gestao.json', { sistema: 'fitily', origens: { sofia: 'a', formulario: 'b', express: 'c' }, desde: '2026-12-13' });
    const fit = pw.paginaExpress();
    assert.match(fit, /📅 Agendar no Fitily</);
    assert.match(fit, /Agendar no Fitily':'Agendando…'/);
    assert.match(fit, /Agendada no Fitily/);
    assert.ok(!/Agendar no EVO/.test(fit), 'nenhum botão fala em EVO');
    assert.ok(!/Aula experimental no EVO — atividade e serviço/.test(fit), 'a configuração do EVO some');
    assert.ok(!/value="circuito" disabled/.test(fit), 'Circuito liberado no Fitily');
  } finally { amb.limpar(); }
});

test('FIT-06 SoFIA: a data de nascimento que a lead já deu (prompt da loja pede junto com nome e e-mail) vai no agendamento', () => {
  const ts = require('fs').readFileSync(require('path').resolve(__dirname, '..', '..', '..', 'ChatBot', 'sofia.ts'), 'utf8');
  assert.match(ts, /se a lead já informou \(o prompt da loja pode pedir junto com nome e e-mail\), passe em/);
  assert.match(ts, /nascimento: z\.string\(\)\.optional\(\)\.describe\("Data de nascimento AAAA-MM-DD — passe sempre que a lead tiver informado/);
  assert.ok(!/só pergunte quando o retorno vier com faltando=nascimento/.test(ts), 'a ferramenta não manda mais esperar o Fitily pedir');
  assert.match(ts, /if \(extra\.nascimento && \/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(extra\.nascimento\)\) corpo\.nascimento = extra\.nascimento;/);
});
