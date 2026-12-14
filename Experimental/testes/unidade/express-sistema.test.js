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
