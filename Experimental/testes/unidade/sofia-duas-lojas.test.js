// SOF-21 / NOV-04: uma SoFIA para duas lojas — cada painel trata só o que é da loja dele,
// a etiqueta da unidade entra ao agendar e ao virar aluna, a aluna da outra loja não vira
// ex-aluna aqui, a recepção certa é achada e a 2ª loja é ligada à SoFIA da 1ª na instalação.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ambienteIsolado } = require('../ajuda');

const UNIDADES = { unidades: [
  { id: 'an1', nome: 'Asa Norte 1', principal: true, tag: 'AN1', recepcao: '5561999990001' },
  { id: 'an2', nome: 'Asa Norte 2', pasta: '/root/slimfit-an2', tag: 'AN2', recepcao: '5561999990002' },
] };
function comAmb(fn, { unidade = '', unidades = UNIDADES } = {}) {
  const amb = ambienteIsolado();
  const antes = process.env.SOFIA_UNIDADE;
  if (unidade) process.env.SOFIA_UNIDADE = unidade; else delete process.env.SOFIA_UNIDADE;
  if (unidades) fs.writeFileSync(path.join(amb.sofia, 'sofia-unidades.json'), JSON.stringify(unidades));
  try { return fn(amb); } finally { if (antes === undefined) delete process.env.SOFIA_UNIDADE; else process.env.SOFIA_UNIDADE = antes; amb.limpar(); }
}

test('SOF-21 modo do painel: sem o arquivo nada muda; com ele, cada loja sabe quem é e o que é dela', () => {
  comAmb((amb) => {
    const su = amb.req('sofia-unidades');
    const m = su.modoPainel();
    assert.deepStrictEqual([m.compartilhada, m.principal], [false, true], 'loja de hoje: tudo como sempre');
    assert.strictEqual(su.daLoja(['AN2'], m), true);
    assert.strictEqual(su.eventoDaLoja('an2', m), true);
  }, { unidades: null });
  comAmb((amb) => {
    const su = amb.req('sofia-unidades');
    const m = su.modoPainel();
    assert.deepStrictEqual([m.compartilhada, m.principal, m.minha], [true, true, 'an1'], 'sem SOFIA_UNIDADE = a principal');
    assert.strictEqual(su.eventoDaLoja('', m), true, 'evento sem loja fica com a principal');
    assert.strictEqual(su.eventoDaLoja('an2', m), false);
    assert.strictEqual(su.daLoja([], m), true, 'contato sem etiqueta de loja fica com a principal');
    assert.strictEqual(su.daLoja(['AN2'], m), false);
  });
  comAmb((amb) => {
    const su = amb.req('sofia-unidades');
    const m = su.modoPainel();
    assert.deepStrictEqual([m.compartilhada, m.principal, m.minha], [true, false, 'an2']);
    assert.strictEqual(su.eventoDaLoja('an2', m), true);
    assert.strictEqual(su.eventoDaLoja('', m), false);
    assert.strictEqual(su.daLoja([], m), false, 'contato sem etiqueta não é da loja 2');
    assert.strictEqual(su.daLoja(['an2'], m), true, 'etiqueta sem ligar para maiúscula');
    assert.strictEqual(su.daLoja(['AN1', 'AN2'], m), true, 'nas duas lojas: é desta também');
  }, { unidade: 'an2' });
});

test('SOF-21 agendamentos e pedidos da fila: cada painel pega os da loja dele, os outros voltam para a fila', () => {
  comAmb((amb) => {
    const sofia = amb.req('sofia-editor');
    const ag = path.join(amb.sofia, 'sofia-agendou.jsonl');
    fs.writeFileSync(ag, [{ telefone: '5561911110001', unidade: 'an1' }, { telefone: '5561911110002', unidade: 'an2' }, { telefone: '5561911110003' }].map(JSON.stringify).join('\n') + '\n');
    const meus = sofia.consumirAgendamentos();
    assert.deepStrictEqual(meus.map(e => e.telefone), ['5561911110002'], 'o painel da loja 2 pega só o da loja 2');
    const ficaram = fs.readFileSync(ag, 'utf8').trim().split('\n').map(l => JSON.parse(l).telefone);
    assert.deepStrictEqual(ficaram, ['5561911110001', '5561911110003'], 'os da principal voltam para a fila');
    sofia.enfileirarAgendamento({ chave: '5561922220001', nome: 'Lead Teste', email: 'a@exemplo.com', when: '2026-12-20 08:00' });
    const fila = fs.readFileSync(path.join(amb.sofia, 'sofia-agendar-inbox.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.strictEqual(fila[0].unidade, 'an2', 'o pedido do painel diz a loja dele');
    fs.appendFileSync(path.join(amb.sofia, 'sofia-agendar-inbox.jsonl'), JSON.stringify({ id: 'x1', unidade: 'an1' }) + '\n');
    assert.deepStrictEqual(sofia.consumirAgendarInbox().map(o => o.unidade), ['an2']);
    assert.deepStrictEqual(fs.readFileSync(path.join(amb.sofia, 'sofia-agendar-inbox.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l).id), ['x1']);
    sofia.registrarAgendou({ telefone: '5561933330001', nome: 'Form', canal: 'formulario' });
    assert.strictEqual(JSON.parse(fs.readFileSync(ag, 'utf8').trim().split('\n').pop()).unidade, 'an2', 'o formulário desta loja grava a loja');
  }, { unidade: 'an2' });
});

test('SOF-21 indicadores: com duas lojas, cada uma conta só os agendamentos dela', () => {
  comAmb((amb) => {
    const reg = amb.req('agendou-registro');
    const agora = Date.now();
    reg.registrar([{ telefone: '5561944440001', canal: 'sofia', em: agora, unidade: 'an1' }, { telefone: '5561944440002', canal: 'sofia', em: agora, unidade: 'an2' }, { telefone: '5561944440003', canal: 'formulario', em: agora }]);
    assert.deepStrictEqual(Object.keys(reg.porPessoa()).sort(), ['44440002']);
  }, { unidade: 'an2' });
});

test('SOF-21 auto-tag: a aluna desta loja ganha a etiqueta da unidade; a da outra loja não vira ex-aluna; nas duas, perde só a etiqueta daqui (a de lá que só agendou aqui fica com ela); quem só agendou na outra loja vira ex-aluna', () => {
  comAmb((amb) => {
    const contatos = amb.req('contatos');
    amb.gravarData('auto-tag-alunas.json', { on: true, tagAluna: '0. Aluna', tagExAluna: '0. Ex Aluna' });
    contatos.adicionarTag('5561955550001', 'Ativa Aqui', '0. Aluna');
    contatos.adicionarTag('5561955550002', 'Aluna da Outra', '0. Aluna', { unidadeAluna: 'an1' }); contatos.adicionarTag('5561955550002', 'Aluna da Outra', 'AN1');
    contatos.adicionarTag('5561955550003', 'Nas Duas', '0. Aluna', { unidadeAluna: 'an1' }); contatos.adicionarTag('5561955550003', 'Nas Duas', '0. Aluna', { unidadeAluna: 'an2' }); contatos.adicionarTag('5561955550003', 'Nas Duas', 'AN1'); contatos.adicionarTag('5561955550003', 'Nas Duas', 'AN2');
    contatos.adicionarTag('5561955550004', 'Saiu Daqui', '0. Aluna', { unidadeAluna: 'an2' }); contatos.adicionarTag('5561955550004', 'Saiu Daqui', 'AN2');
    // aluna daqui que um dia só AGENDOU uma experimental na outra loja (etiqueta AN1, sem ser aluna lá)
    contatos.adicionarTag('5561955550005', 'Só Agendou Lá', '0. Aluna', { unidadeAluna: 'an2' }); contatos.adicionarTag('5561955550005', 'Só Agendou Lá', 'AN2'); contatos.adicionarTag('5561955550005', 'Só Agendou Lá', 'AN1');
    // aluna da outra loja que só agendou uma experimental AQUI (etiqueta AN2, sem ser aluna daqui): a etiqueta daqui fica
    contatos.adicionarTag('5561955550006', 'Agendou Aqui', '0. Aluna', { unidadeAluna: 'an1' }); contatos.adicionarTag('5561955550006', 'Agendou Aqui', 'AN1'); contatos.adicionarTag('5561955550006', 'Agendou Aqui', 'AN2');
    const r = amb.req('auto-tag-alunas').sincronizarTags([{ id: '1', nome: 'Ativa Aqui', telefone: '5561955550001' }]);
    const tags = (t) => (contatos.acharPorTel(t).contato.tags || []).slice().sort();
    assert.deepStrictEqual(tags('5561955550001'), ['0. Aluna', 'AN2'], 'a etiqueta da unidade entra');
    assert.deepStrictEqual(tags('5561955550002'), ['0. Aluna', 'AN1'], 'a aluna da outra loja fica como está');
    assert.deepStrictEqual(tags('5561955550003'), ['0. Aluna', 'AN1'], 'segue aluna na outra loja: só sai a etiqueta daqui');
    assert.deepStrictEqual(tags('5561955550004'), ['0. Ex Aluna', 'AN2'], 'só desta loja: vira ex-aluna');
    assert.deepStrictEqual(tags('5561955550005'), ['0. Ex Aluna', 'AN1', 'AN2'], 'só agendou na outra loja (não é aluna lá): vira ex-aluna aqui');
    assert.deepStrictEqual(contatos.acharPorTel('5561955550003').contato.alunaUn && Object.keys(contatos.acharPorTel('5561955550003').contato.alunaUn), ['an1'], 'nas duas: sai só a marca daqui');
    assert.deepStrictEqual(Object.keys(contatos.acharPorTel('5561955550001').contato.alunaUn || {}), ['an2'], 'a ativa daqui ganha a marca desta loja');
    assert.deepStrictEqual(tags('5561955550006'), ['0. Aluna', 'AN1', 'AN2'], 'aluna de lá que só agendou aqui: não perde a etiqueta daqui (Funil, retomada)');
    assert.strictEqual(r.exAlunas, 2);
  }, { unidade: 'an2' });
});
test('SOF-21 auto-tag sem saber qual é esta loja (arquivo de unidades sumido, SOFIA_UNIDADE errado): não mexe em nenhuma etiqueta', () => {
  comAmb((amb) => {
    const contatos = amb.req('contatos');
    amb.gravarData('auto-tag-alunas.json', { on: true, tagAluna: '0. Aluna', tagExAluna: '0. Ex Aluna' });
    contatos.adicionarTag('5561988880001', 'Aluna da Outra', '0. Aluna'); contatos.adicionarTag('5561988880001', 'Aluna da Outra', 'AN1');
    const r = amb.req('auto-tag-alunas').sincronizarTags([{ id: '1', nome: 'Outra', telefone: '5561988880002' }]);
    assert.match(r.erro, /não sei qual é esta loja/);
    assert.deepStrictEqual(contatos.acharPorTel('5561988880001').contato.tags.slice().sort(), ['0. Aluna', 'AN1'], 'a aluna da outra loja fica como está');
    assert.strictEqual(contatos.acharPorTel('5561988880002'), null, 'e ninguém é cadastrado');
    const m = amb.req('sofia-unidades').modoPainel({ contatosDir: '/root/outra/Experimental/data', minha: 'an9', dir: path.join(amb.raiz, 'nao-existe') });
    assert.deepStrictEqual([m.compartilhada, m.principal, m.unidade], [true, false, null], 'a 2ª loja sem o arquivo de unidades não vira a principal');
    // a PRINCIPAL sem o arquivo (sumiu/estragou depois de ligar): não pega o pedido do painel da outra loja
    const su = amb.req('sofia-unidades');
    const mp = su.modoPainel({ minha: 'an1', dir: path.join(amb.raiz, 'nao-existe') });
    assert.strictEqual(mp.compartilhada, false);
    process.env.SOFIA_UNIDADE = 'an1';
    assert.deepStrictEqual([su.eventoDaLoja('an2', mp, { estrito: true }), su.eventoDaLoja('an1', mp), su.eventoDaLoja('', mp)], [false, true, true]);
    const ts = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'ChatBot', 'sofia.ts'), 'utf8');
    assert.match(ts, /if \(!idP\) idP = \(UNIDADES_INICIO\.find\(\(x\) => x\.principal\) \|\| \{ id: "" \}\)\.id;/, 'a SoFIA sem o arquivo usa a principal do início e não marca o pedido da outra loja');
    assert.match(ts, /if \(!idP\) \{ try \{ const m = \/\^\\s\*SOFIA_UNIDADE[^\n]*"Experimental", "\.env"\)/, 'e, se reiniciou sem o arquivo, a loja do Experimental/.env dela');
  }, { unidade: 'xyz' });
});

test('SOF-21 auto-tag com a outra loja ainda sem marcar alunas (sincronização desligada ou ainda não rodou): vale a etiqueta de lá, e a aluna das duas não vira ex-aluna', () => {
  comAmb((amb) => {
    const contatos = amb.req('contatos');
    amb.gravarData('auto-tag-alunas.json', { on: true, tagAluna: '0. Aluna', tagExAluna: '0. Ex Aluna' });
    contatos.adicionarTag('5561944440001', 'Nas Duas', '0. Aluna'); contatos.adicionarTag('5561944440001', 'Nas Duas', 'AN1'); contatos.adicionarTag('5561944440001', 'Nas Duas', 'AN2');
    const r = amb.req('auto-tag-alunas').sincronizarTags([{ id: '1', nome: 'Outra', telefone: '5561944440009' }]);
    assert.deepStrictEqual(contatos.acharPorTel('5561944440001').contato.tags.slice().sort(), ['0. Aluna', 'AN1'], 'segue aluna na outra loja: só sai a etiqueta daqui');
    assert.strictEqual(r.exAlunas, 0);
  }, { unidade: 'an2' });
});

test('SOF-21 aluna pede a recepção: a SoFIA acha a loja dela pela marca de aluna (a etiqueta da loja entra também em quem só agendou lá)', () => {
  const ts = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'ChatBot', 'sofia.ts'), 'utf8');
  const f = ts.slice(ts.indexOf('async function lojasDaAluna('), ts.indexOf('// ══ SOF-21: UMA SoFIA'));
  assert.match(f, /const marca = contatoDoTelefone\(telefone\)\?\.alunaUn/);
  assert.ok(f.indexOf('marca[u.id]') < f.indexOf('tagsDoContato(telefone)'), 'a marca vem antes da etiqueta');
});

test('SOF-21 Funil depois das duas lojas: a etiqueta de "agendou" posta à mão conta na loja do contato', () => {
  comAmb((amb) => {
    amb.gravarSofia('sofia-unidades.json', { ...UNIDADES, desde: Date.now() - 86400e3 });
    const contatos = amb.req('contatos');
    contatos.criarTag('Agendou Aula Exp'); contatos.definirTagConfig('Agendou Aula Exp', { gatilho: 'agendou' });
    contatos.adicionarTag('5561933330001', 'Lead Daqui', 'AN2');
    contatos.adicionarTag('5561933330002', 'Lead de Lá', 'AN1');
    const em = Date.now();
    fs.appendFileSync(path.join(amb.sofia, 'sofia-tag-log.jsonl'), [
      { chave: '5561933330001', tag: 'Agendou Aula Exp', motivo: 'manual', por: 'ana', acao: 'add', em },
      { chave: '5561933330002', tag: 'Agendou Aula Exp', motivo: 'manual', por: 'ana', acao: 'add', em },
    ].map(JSON.stringify).join('\n') + '\n');
    // posta à mão no painel DESTA loja numa lead sem etiqueta de loja (agendou por telefone): conta aqui
    contatos.adicionarTag('5561933330003', 'Por Telefone', 'Contato inicial');
    amb.req('sofia-editor').registrarTagLog('5561933330003', 'Agendou Aula Exp', 'manual', 'bia', 'add');
    const reg = amb.req('agendou-registro');
    assert.strictEqual(reg.de('5561933330001').length, 1, 'a etiqueta à mão na lead desta loja conta');
    assert.strictEqual(reg.de('5561933330001')[0].manual, true);
    assert.deepStrictEqual(reg.de('5561933330002'), [], 'a da outra loja não');
    assert.strictEqual(reg.de('5561933330003').length, 1, 'sem etiqueta de loja: vale a loja do painel que pôs a etiqueta');
  }, { unidade: 'an2' });
});

test('SOF-21 retomada da lead com as etiquetas das duas lojas: só UMA loja manda (a do agendamento mais recente; sem registro, a principal)', () => {
  comAmb((amb) => {
    const r = amb.req('retomada-sofia'), su = amb.req('sofia-unidades');
    const mA = su.modoPainel({ minha: 'an1' }), mB = su.modoPainel({ minha: 'an2' });
    assert.deepStrictEqual([r.donoDaRetomada(['AN1', 'AN2'], '77770001', mA), r.donoDaRetomada(['AN1', 'AN2'], '77770001', mB)], [true, false], 'sem registro: só a principal');
    amb.req('agendou-registro').registrar([{ telefone: '5561977770001', canal: 'sofia', em: Date.now(), unidade: 'an2' }]);
    assert.deepStrictEqual([r.donoDaRetomada(['AN1', 'AN2'], '77770001', mA), r.donoDaRetomada(['AN1', 'AN2'], '77770001', mB)], [false, true], 'o último agendamento foi na loja 2: só ela');
    assert.deepStrictEqual([r.donoDaRetomada(['AN2'], '77770009', mA), r.donoDaRetomada(['AN2'], '77770009', mB)], [false, true], 'uma etiqueta só: como antes');
    // depois, um agendamento na principal sem a unidade no registro (Express/formulário) — vale a principal
    amb.req('agendou-registro').registrar([{ telefone: '5561977770001', canal: 'express', em: Date.now() + 1000 }]);
    assert.deepStrictEqual([r.donoDaRetomada(['AN1', 'AN2'], '77770001', mA), r.donoDaRetomada(['AN1', 'AN2'], '77770001', mB)], [true, false], 'registro sem unidade = a principal');
  });
});

test('SOF-21 arquivo de unidades feito à mão sem "desde": a principal não perde o histórico (vale a data do arquivo) e salvar grava o "desde"', () => {
  comAmb((amb) => {
    const su = amb.req('sofia-unidades');
    const m = su.modoPainel();
    assert.ok(m.desde > 0, 'desde = a data do arquivo');
    assert.strictEqual(su.salvarEdicao({ an2: { nome: 'Asa Norte 2', recepcao: '61999990002' } }).ok, true);
    const gravado = JSON.parse(fs.readFileSync(path.join(amb.sofia, 'sofia-unidades.json'), 'utf8'));
    assert.ok(gravado.desde > 0, 'salvar grava o desde');
    assert.strictEqual(su.modoPainel().desde, gravado.desde, 'e ele não anda a cada salvamento');
  });
});

test('SOF-21 lead escolhe a loja logo após a apresentação: entra a etiqueta da loja e sai a da outra (menos se ela é aluna de lá); o Funil conta a conversa na loja dela', () => {
  comAmb((amb) => {
    const contatos = amb.req('contatos'), auto = amb.req('painel-automacao');
    contatos.adicionarTag('5561955550101', 'Lead', 'AN1');
    auto.etiquetaDaUnidade('5561955550101', 'AN2', 'an2');
    assert.deepStrictEqual(contatos.acharPorTel('5561955550101').contato.tags, ['AN2'], 'trocou de loja: fica só a nova');
    contatos.adicionarTag('5561955550102', 'Aluna de Lá', '0. Aluna', { unidadeAluna: 'an1' }); contatos.adicionarTag('5561955550102', 'Aluna de Lá', 'AN1');
    auto.etiquetaDaUnidade('5561955550102', 'AN2', 'an2');
    assert.deepStrictEqual(contatos.acharPorTel('5561955550102').contato.tags.slice().sort(), ['0. Aluna', 'AN1', 'AN2'], 'aluna da outra loja continua com a etiqueta de lá');
    auto.etiquetaDaUnidade('5561955550103', 'AN1', 'an1');
    assert.deepStrictEqual(contatos.acharPorTel('5561955550103').contato.tags, ['AN1'], 'lead nova: cadastra com a etiqueta');
  });
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'painel-automacao.js'), 'utf8');
  assert.match(src, /if \(ev\.motivo === 'unidade'\) \{ try \{ etiquetaDaUnidade\(tel, ev\.tag, String\(ev\.extra \|\| ''\)\); \} catch \(_\) \{\} continue; \}/, 'o evento da SoFIA vira a etiqueta');
  const ind = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'painel-indicadores.js'), 'utf8');
  assert.match(ind, /if \(modo\.compartilhada\) for \(const l8 of \[\.\.\.escreveu\]\) \{[^\n]*if \(!su\.daLoja\(tags, modo\)\) escreveu\.delete\(l8\); \}/, 'Conversaram: só as conversas desta loja');
  assert.ok(ind.indexOf('if (modo.compartilhada) for (const l8 of [...escreveu])') < ind.indexOf('for (const l8 of [...Object.keys(agPessoas), ...semDataAg.map(x => x.l8)])'), 'o filtro da loja vem antes dos agendamentos: quem agendou aqui pela SoFIA conta em Conversaram (Agendaram nunca passa de Conversaram)');
  assert.match(ind, /if \(soDaqui && !soDaqui\(tagsC\)\) continue; \/\/ conversa da outra loja/, '"Por que não agendaram": só as conversas desta loja');
});

test('SOF-21 cobrança das duas lojas (R23): a SoFIA envia a fila de cobrança de CADA loja e marca "já cobrada" e o Log na pasta daquela loja', () => {
  const li = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ChatBot', 'sofia-listener.ts'), 'utf8');
  const f = li.slice(li.indexOf('function filasDeCobranca()'), li.indexOf('function registrarAtividadeSofia('));
  assert.match(f, /for \(const u of sofiaUnidades\.pastasDasOutras\(\)\) \{/, 'uma fila por loja que não é a principal — pela pasta, mesmo com o agendamento dela fora do ar');
  assert.match(f, /outbox = path\.join\(d, "cobranca-outbox\.jsonl"\)/);
  assert.match(f, /enviados: path\.join\(d, "inadimplentes-enviados\.json"\), atividade: path\.join\(d, "atividade-sofia\.jsonl"\)/, 'o "já cobrada" e o Log ficam na pasta da loja (o robô e o painel dela leem de lá)');
  assert.match(li, /setInterval\(\(\) => \{ for \(const f of filasDeCobranca\(\)\) processarCobranca\(f\)\.catch\(\(\) => \{\}\); \}, 5000\);/, 'todas as filas são lidas');
  const p = li.slice(li.indexOf('async function processarCobranca('), li.indexOf('setInterval(() => { for (const f of filasDeCobranca())'));
  assert.ok(!/COBRANCA_OUTBOX/.test(p), 'o envio usa a fila da loja, nunca a da principal fixa');
  assert.match(p, /marcarCobrancaEnviada\([^\n]*fila\.enviados\)/);
  assert.match(p, /fs\.appendFileSync\(fila\.outbox, JSON\.stringify\(\{ \.\.\.ent, tentativas: tentativas \+ 1 \}\)/, 'a nova tentativa volta para a fila da mesma loja');
  const a = li.slice(li.indexOf('function descartarCobrancasEmAquecimento('), li.indexOf('// ── Agendamento MANUAL pelo painel'));
  assert.ok(!/COBRANCA_OUTBOX/.test(a) && /fila\.outbox/.test(a), 'aquecimento: por fila também');
});

// (mesmo teste, loja principal) a aluna antiga da principal, de antes das duas lojas, não tem etiqueta de loja
test('SOF-06 cobrança velha: item com mais de 24 h na fila (SoFIA fora do ar) não é enviado e fica no Log; o aviso de app reativado não vence', () => {
  const li = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ChatBot', 'sofia-listener.ts'), 'utf8');
  const p = li.slice(li.indexOf('async function processarCobranca('), li.indexOf('setInterval(() => { for (const f of filasDeCobranca())'));
  assert.match(p, /if \(emMs && String\(ent\?\.tipo \|\| ""\) !== "app" && Date\.now\(\) - emMs > COBRANCA_VALIDADE_MS\) \{[\s\S]{0,300}registrarAtividadeCobranca\(ent, telefone, texto, false, [^\n]*fila\.atividade\);\n\s*concluir\(linha\); continue;/, 'ENV-02: cobrança mais velha que 24 h na fila não sai (fica no Log)');
  assert.match(li, /const COBRANCA_VALIDADE_MS = 24 \* 3600e3;/);
  assert.match(p, /if \(emMs && String\(ent\?\.tipo \|\| ""\) !== "app" && Date\.now\(\) - emMs > COBRANCA_VALIDADE_MS\)/, 'o aviso de app reativado guardado no aquecimento (SOF-12) não vence');
});

test('SOF-21 cobrança da outra loja: a pasta dela vem do arquivo de unidades mesmo sem o .env de agendamento (a fila não acumula calada)', () => {
  comAmb((amb) => {
    const su = amb.req('sofia-unidades');
    const arq = path.join(amb.sofia, 'sofia-unidades.json');
    fs.writeFileSync(arq, JSON.stringify({ unidades: [
      { id: 'an1', nome: 'Asa Norte 1', principal: true },
      { id: 'an2', nome: 'Asa Norte 2', pasta: path.join(amb.raiz, 'loja2') },
      { id: 'x', nome: 'Sem pasta' }, { id: 'y', nome: 'Pasta relativa', pasta: 'loja3' }, { id: 'an2', nome: 'Repetida', pasta: '/outra' },
    ] }));
    assert.strictEqual(su.lerUnidades({ arq }).length, 0, 'sem o .env de agendamento da 2ª loja, ela não conta como unidade');
    assert.deepStrictEqual(su.pastasDasOutras({ arq }).map((u) => [u.id, u.expDir]), [['an2', path.join(amb.raiz, 'loja2', 'Experimental')]], 'mas a fila de cobrança dela continua sendo lida');
    assert.deepStrictEqual(su.pastasDasOutras({ arq: path.join(amb.sofia, 'nao-existe.json') }), [], 'sem o arquivo: só a fila de sempre');
  });
});

test('SOF-21 auto-tag na principal: a aluna antiga sem etiqueta de loja que saiu vira ex-aluna; a da outra loja não', () => {
  comAmb((amb) => {
    const contatos = amb.req('contatos');
    amb.gravarData('auto-tag-alunas.json', { on: true, tagAluna: '0. Aluna', tagExAluna: '0. Ex Aluna' });
    contatos.adicionarTag('5561966660001', 'Antiga Saiu', '0. Aluna');
    contatos.adicionarTag('5561966660002', 'Da Outra', '0. Aluna'); contatos.adicionarTag('5561966660002', 'Da Outra', 'AN2');
    contatos.adicionarTag('5561966660003', 'Ativa', '0. Aluna');
    const r = amb.req('auto-tag-alunas').sincronizarTags([{ id: '9', nome: 'Ativa', telefone: '5561966660003' }]);
    const tags = (t) => (contatos.acharPorTel(t).contato.tags || []).slice().sort();
    assert.deepStrictEqual(tags('5561966660001'), ['0. Ex Aluna'], 'sem etiqueta de loja = da principal: vira ex-aluna');
    assert.deepStrictEqual(tags('5561966660002'), ['0. Aluna', 'AN2'], 'a da outra loja fica');
    assert.deepStrictEqual(tags('5561966660003'), ['0. Aluna', 'AN1']);
    assert.strictEqual(r.exAlunas, 1);
  });
});

test('SOF-21 aluna: a loja dela pelo Fitily de cada loja (só leitura); erro numa loja não derruba a outra', async () => {
  const amb = ambienteIsolado();
  try {
    const su = amb.req('sofia-unidades');
    const lista = [{ id: 'an1', expDir: '/x/a/Experimental' }, { id: 'an2', expDir: '/x/b/Experimental' }];
    const pedidos = [];
    const fn = async (tel, opc) => { pedidos.push(opc.arq); if (opc.arq.includes('/a/')) throw new Error('fora do ar'); return { kind: 'aluna' }; };
    assert.deepStrictEqual((await su.lojasDaAlunaNoFitily('(61) 99999-0000', lista, fn)).map(u => u.id), ['an2']);
    assert.deepStrictEqual(pedidos, ['/x/a/Experimental/.env', '/x/b/Experimental/.env'], 'a chave do Fitily de cada loja');
    assert.deepStrictEqual(await su.lojasDaAlunaNoFitily('', lista, fn), []);
    assert.deepStrictEqual((await su.lojasDaAlunaNoFitily('61999990000', lista, async () => ({ kind: 'ex_aluna' }))), []);
  } finally { amb.limpar(); }
  const ts = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'ChatBot', 'sofia.ts'), 'utf8');
  const ch = ts.slice(ts.indexOf('const chamarRecepcao = tool('), ts.indexOf('const desmarcarExperimental = tool('));
  assert.match(ch, /const lojas = guardadas\.length \? guardadas : await lojasDaAluna\(_telefoneDaVez \|\| ""\);/);
  assert.match(ch, /lojas\.map\(\(u\) => avisarRecepcao\(_telefoneDaVez \|\| "", assunto, false, "", u\)\)/, 'avisa a recepção de cada loja dela');
  assert.match(ts, /return us\.length \? us : lista;/, 'sem saber a loja: as recepções das duas');
});

test('SOF-21 unidades no painel: edição só de nome, etiqueta, recepção e mídias (a pasta e a principal ficam)', () => {
  comAmb((amb) => {
    const su = amb.req('sofia-unidades');
    assert.strictEqual(su.salvarEdicao({ an2: { nome: '', tag: 'x' } }).campo, 'un_an2_nome');
    assert.strictEqual(su.salvarEdicao({ an2: { nome: 'Asa Norte 2', recepcao: '123' } }).campo, 'un_an2_recepcao');
    assert.strictEqual(su.salvarEdicao({ an2: { nome: 'Asa Norte 2', recepcao: '' } }).campo, 'un_an2_recepcao', 'a loja que não é a principal precisa da recepção (o aviso nunca vai para a outra loja)');
    assert.deepStrictEqual(su.salvarEdicao({ an1: { nome: 'Asa Norte Um', tag: 'Asa Norte 1', recepcao: '(61) 99999-0011', grade_link: 'nao-entra' }, an2: { nome: 'Asa Norte 2', tag: '', recepcao: '61999990022', grade_link: 'https://exemplo/grade', principal: true, pasta: '/outra' } }), { ok: true });
    const l = su.paraEdicao();
    assert.deepStrictEqual(l.map(u => [u.id, u.nome, u.tag, u.recepcao, u.principal, u.pasta]), [['an1', 'Asa Norte Um', 'Asa Norte 1', '61999990011', true, ''], ['an2', 'Asa Norte 2', 'Asa Norte 2', '61999990022', false, '/root/slimfit-an2']]);
    assert.deepStrictEqual(l[0].midias, {}, 'a principal usa as Mídias de sempre');
    assert.strictEqual(l[1].midias.grade_link, 'https://exemplo/grade');
  });
});

test('NOV-04 instalação: a 2ª loja é ligada à SoFIA da 1ª (unidades, .env das duas, sem copiar segredo) e o comando reinicia o que precisa', () => {
  const amb = ambienteIsolado();
  try {
    const A = path.join(amb.raiz, 'lojaA'), B = path.join(amb.raiz, 'lojaB'), sofiaA = path.join(amb.raiz, 'sofia-a');
    for (const d of [A, B]) { fs.mkdirSync(path.join(d, 'Experimental'), { recursive: true }); fs.mkdirSync(path.join(d, 'ChatBot'), { recursive: true }); }
    fs.writeFileSync(path.join(A, 'Experimental', '.env'), `PM2_SLUG=asanorte1\nSTUDIO_NOME=Studio SlimFit Asa Norte 1\nSOFIA_DIR=${sofiaA}\n`);
    fs.writeFileSync(path.join(B, 'Experimental', '.env'), `PM2_SLUG=asanorte2\nSTUDIO_NOME=Studio SlimFit Asa Norte 2\nSOFIA_DIR=/root/sofia-data-asanorte2\nWATCHDOG_PROCS=asanorte2-exp,asanorte2-painel,asanorte2-sofia,asanorte2-form\n`);
    fs.writeFileSync(path.join(B, 'ChatBot', '.env'), 'SOFIA_DIR=/root/sofia-data-asanorte2\nSOFIA_TOKEN=token-de-exemplo-b\nSOFIA_BOOK_URL=http://127.0.0.1:8091/api/book-sofia\n');
    const { juntar } = amb.req('sofia-juntar-loja');
    assert.strictEqual(juntar({ principal: A, nova: A }).ok, false);
    assert.match(juntar({ principal: A, nova: B }).erro, /principal não tem SOFIA_BOOK_URL/, 'sem o formulário da principal, não liga');
    fs.writeFileSync(path.join(A, 'ChatBot', '.env'), 'SOFIA_BOOK_URL=http://127.0.0.1:8090/api/book-sofia\n');
    const r = juntar({ principal: A, nova: B, recepcao: '(61) 99999-0002', pm2Sofia: 'asanorte1-sofia' });
    assert.strictEqual(r.ok, true, r.erro);
    const un = JSON.parse(fs.readFileSync(path.join(sofiaA, 'sofia-unidades.json'), 'utf8')).unidades;
    assert.deepStrictEqual(un.map(u => [u.id, u.nome, u.tag, !!u.principal]), [['asanorte1', 'Asa Norte 1', 'Asa Norte 1', true], ['asanorte2', 'Asa Norte 2', 'Asa Norte 2', false]]);
    assert.deepStrictEqual([un[1].pasta, un[1].recepcao], [B, '61999990002']);
    assert.ok(!JSON.stringify(un).includes('token-de-exemplo'), 'o token do formulário não é copiado');
    const envB = require('dotenv').parse(fs.readFileSync(path.join(B, 'Experimental', '.env')));
    assert.deepStrictEqual([envB.SOFIA_DIR, envB.CONTATOS_DIR, envB.SOFIA_UNIDADE, envB.PM2_APP_SOFIA], [sofiaA, path.join(A, 'Experimental', 'data'), 'asanorte2', 'asanorte1-sofia']);
    assert.strictEqual(envB.WATCHDOG_PROCS, 'asanorte2-exp,asanorte2-painel,asanorte2-form', 'o vigia da loja nova não procura a SoFIA dela (que não sobe) — sem alerta falso');
    const cbB = require('dotenv').parse(fs.readFileSync(path.join(B, 'ChatBot', '.env')));
    assert.deepStrictEqual([cbB.SOFIA_DIR, cbB.SOFIA_COMPARTILHADA], [sofiaA, '1'], 'a SoFIA da pasta nova fica marcada para nunca subir');
    const txtJ = fs.readFileSync(path.join(amb.exp, 'src', 'sofia-juntar-loja.js'), 'utf8');
    assert.ok(txtJ.indexOf("g('SOFIA_UNIDADE', idN, expN)") < txtJ.indexOf("g('CONTATOS_DIR'") && txtJ.indexOf("g('CONTATOS_DIR'") < txtJ.indexOf("g('SOFIA_DIR', sofiaDir, expN)"), 'a loja nova sabe quem é antes de apontar para a SoFIA e os contatos da principal');
    assert.ok(txtJ.indexOf("g('SOFIA_COMPARTILHADA', '1', cbN)") < txtJ.indexOf("g('SOFIA_DIR', sofiaDir, cbN)"), 'a trava é gravada antes de apontar para a sessão da outra loja');
    assert.strictEqual(require('dotenv').parse(fs.readFileSync(path.join(A, 'Experimental', '.env'))).SOFIA_UNIDADE, 'asanorte1');
    const d1 = JSON.parse(fs.readFileSync(path.join(sofiaA, 'sofia-unidades.json'), 'utf8')).desde;
    assert.ok(d1 > 0, 'guarda quando a SoFIA passou a ser das duas');
    assert.strictEqual(juntar({ principal: A, nova: B }).unidades.length, 2, 'rodar de novo não duplica');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(sofiaA, 'sofia-unidades.json'), 'utf8')).desde, d1, 'e não muda a data');
    // a SoFIA lê as duas lojas: a 2ª com o formulário e o token do ChatBot/.env DELA
    const l = amb.req('sofia-unidades').lerUnidades({ arq: path.join(sofiaA, 'sofia-unidades.json'), env: { SOFIA_BOOK_URL: 'http://127.0.0.1:8090/api/book-sofia', SOFIA_TOKEN: 't' }, raizPrincipal: A });
    assert.deepStrictEqual(l.map(u => [u.id, u.bookUrl, u.token]), [['asanorte1', 'http://127.0.0.1:8090/api/book-sofia', 't'], ['asanorte2', 'http://127.0.0.1:8091/api/book-sofia', 'token-de-exemplo-b']]);

    const rem = amb.req('nova-loja-remoto');
    const d = { host: '203.0.113.10', usuario: 'root', slug: 'asanorte2', studio: 'Studio SlimFit Asa Norte 2', dominio: 'painel-an2.duckdns.org', segundaLoja: true, sofiaCompartilhada: true, recepcaoSofia: '5561999990002' };
    const cmd = rem.comandoInstalacao(d);
    assert.ok(cmd.indexOf('setup-novo-studio.sh') < cmd.indexOf('sofia-juntar-loja.js'), 'liga a SoFIA depois de instalar');
    assert.match(cmd, /--principal '\/root\/SF-Chat_Experimental-Mensagens' --pm2-sofia "\$PSOFIA" --recepcao '5561999990002'/);
    assert.match(cmd, /pm2 delete 'asanorte2-sofia'/, 'a SoFIA da pasta nova não roda');
    assert.match(cmd, /pm2 restart "\$PSOFIA" --update-env/);
    assert.match(cmd, /\| tail -n 1\)"/, 'só a última linha vira o nome da SoFIA');
    assert.match(cmd, /case "\$PSOFIA" in ''\|/, 'sem o nome da SoFIA principal, para antes de ligar');
    assert.strictEqual(require('child_process').spawnSync('bash', ['-n'], { input: cmd }).status, 0, 'o comando é bash válido');
    assert.ok(!rem.comandoInstalacao({ ...d, sofiaCompartilhada: false }).includes('sofia-juntar-loja'), 'sem a opção, nada muda');
    assert.ok(rem.validar({ ...d, segundaLoja: false }).some(e => e.campo === 'sofiaCompartilhada'), 'só na 2ª loja do servidor');
    assert.ok(rem.validar({ ...d, recepcaoSofia: '12a' }).some(e => e.campo === 'recepcaoSofia'));
    assert.ok(rem.validar({ ...d, recepcaoSofia: '' }).some(e => e.campo === 'recepcaoSofia'), 'com a SoFIA da outra loja, a recepção é obrigatória');
  } finally { amb.limpar(); }
});

test('SOF-21 indicadores da loja principal: o histórico de antes da SoFIA virar das duas continua contando; o de depois, só pelo registro', () => {
  const desde = Date.now() - 86400e3;
  comAmb((amb) => {
    const reg = amb.req('agendou-registro');
    const sofia = amb.req('sofia-editor');
    sofia.registrarTagLog('5561966660001', 'Agendou', 'agendou', '', 'add', desde - 3600e3, 'sofia'); // antes: da principal
    sofia.registrarTagLog('5561966660002', 'Agendou', 'agendou', '', 'add', desde + 3600e3, 'sofia'); // depois: pode ser da outra loja
    const p = Object.keys(reg.porPessoa()).sort();
    assert.ok(p.includes('66660001'), 'o passado da principal continua');
    assert.ok(!p.includes('66660002'), 'depois de virar das duas, a etiqueta não diz a loja: não conta');
  }, { unidades: { ...UNIDADES, desde } });
  comAmb((amb) => {
    const reg = amb.req('agendou-registro');
    amb.req('sofia-editor').registrarTagLog('5561966660001', 'Agendou', 'agendou', '', 'add', desde - 3600e3, 'sofia');
    assert.deepStrictEqual(Object.keys(reg.porPessoa()), [], 'a loja nova não herda o passado da principal');
  }, { unidade: 'an2', unidades: { ...UNIDADES, desde } });
});

test('NOV-04 conferência da loja com a SoFIA da outra: não liga o aquecimento da SoFIA em uso nem cobra SoFIA própria', () => {
  const amb = ambienteIsolado();
  try {
    const rem = amb.req('nova-loja-remoto');
    const sc = rem.scriptConferencia({ slug: 'asanorte2', segundaLoja: true }, { ligarAquecimento: true });
    assert.match(sc, /if\(process\.env\.SOFIA_UNIDADE&&require\('\.\/src\/sofia-unidades'\)\.modoPainel\(\)\.compartilhada\)\{console\.log\('AQ=compartilhada'\)\}/, 'o aquecimento não é ligado');
    assert.ok(sc.indexOf("AQ=compartilhada") < sc.indexOf('a.gravar(d,7)'));
    const itens = rem.lerConferencia(['@@COMP', 'COMP=1', '@@CHECK', '✅ Tudo certo!', '@@PM2', 'PM2 asanorte2-painel online', 'PM2 asanorte2-exp online', 'PM2 asanorte2-form online', '@@IA', 'IA=vazia', '@@SEG', 'SEG=fitily', '@@AQ', 'AQ=compartilhada', '@@FIM@@']);
    const por = Object.fromEntries(itens.map(i => [i.id, i]));
    assert.strictEqual(por.pm2.ok, true, 'três processos bastam (sem SoFIA própria)');
    assert.strictEqual(por.ia.ok, true); assert.match(por.ia.detalhe, /SoFIA da outra loja/);
    assert.strictEqual(por.aquecimento.ok, true); assert.match(por.aquecimento.detalhe, /Não mexi/);
    const normal = Object.fromEntries(rem.lerConferencia(['@@COMP', 'COMP=0', '@@PM2', 'PM2 x-painel online', 'PM2 x-exp online', 'PM2 x-form online', '@@IA', 'IA=vazia']).map(i => [i.id, i]));
    assert.strictEqual(normal.pm2.ok, false, 'loja comum continua pedindo a SoFIA');
    assert.strictEqual(normal.ia.ok, false);
  } finally { amb.limpar(); }
});

test('SOF-21 simulador do painel: as ferramentas não leem nem gravam a unidade na conversa de uma lead de verdade', () => {
  const ts = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'ChatBot', 'sofia.ts'), 'utf8');
  assert.match(ts, /function unidadeDaConversa\(nome\?: string, sim = false, porEtiqueta = false, fixar = true\)/);
  assert.match(ts, /const conv = sim \? null : _conversaDaVez;/);
  assert.match(ts, /return t\.handler\(\{ \.\.\.\(a \|\| \{\}\), __sim: true \}, x\)/, 'simReal marca a simulação');
  assert.match(ts, /unidadeDaConversa\(unidade, !!__sim\)/);
  assert.match(ts, /sofia-unidades\.json existe, mas sem 2 unidades válidas/, 'arquivo incompleto avisa no log');
});

test('SOF-21 aviso automático de etiqueta: vai para a recepção da loja do agendamento (ou da etiqueta do contato) — nunca para a outra loja', () => {
  comAmb((amb) => {
    const su = amb.req('sofia-unidades');
    const m = su.modoPainel();
    const num = '5561988887777'; // o número configurado na etiqueta (um só, dividido)
    assert.strictEqual(su.destinoAviso({ numero: num, unidadeId: 'an2' }, m), '5561999990002', 'agendou na loja 2 → recepção da loja 2');
    assert.strictEqual(su.destinoAviso({ numero: num, unidadeId: 'an1' }, m), num, 'agendou na principal → o número escolhido na etiqueta (ex.: o gerente), não a recepção');
    assert.strictEqual(su.destinoAviso({ numero: num, tags: ['AN2'] }, m), '5561999990002', 'sem evento: pela etiqueta do contato');
    assert.strictEqual(su.destinoAviso({ numero: num, tags: [] }, m), num, 'sem loja: o número configurado (principal)');
    assert.strictEqual(su.destinoAviso({ numero: num, tags: ['AN1', 'AN2'] }, m), num, 'nas duas: o configurado');
    const semRec = { ...m, lista: m.lista.map(u => ({ ...u, recepcao: '' })) };
    assert.strictEqual(su.destinoAviso({ numero: num, unidadeId: 'an2' }, semRec), '', 'loja 2 sem recepção: não avisa a loja 1');
    assert.strictEqual(su.destinoAviso({ numero: num, unidadeId: 'an1' }, semRec), num, 'principal sem recepção: o configurado');
    assert.strictEqual(su.destinoAviso({ numero: num, unidadeId: 'an2' }, { compartilhada: false }), num, 'loja de hoje: nada muda');
  });
  const auto = fs.readFileSync(path.resolve(__dirname, '..', '..', 'src', 'painel-automacao.js'), 'utf8');
  assert.match(auto, /avisarWpp = require\('\.\/sofia-unidades'\)\.destinoAviso\(\{ numero: avisarWpp, tags: tagsCt, unidadeId: unidade \}\);/);
  assert.match(auto, /unidade: ev\.unidade \|\| minhaUnidade \}\);/);
});

test('SOF-21 mídias de uma loja: só link https ou imagem dentro da pasta da SoFIA (a SoFIA envia o arquivo para a lead)', () => {
  comAmb((amb) => {
    const su = amb.req('sofia-unidades');
    const img = path.join(amb.sofia, 'midias', 'grade-an2.png');
    assert.strictEqual(su.midiaSegura('grade_imagem', 'https://exemplo.com.br/g.png', amb.sofia), 'https://exemplo.com.br/g.png');
    assert.strictEqual(su.midiaSegura('grade_imagem', img, amb.sofia), img);
    assert.strictEqual(su.midiaSegura('grade_imagem', path.join(amb.exp, '.env'), amb.sofia), '', 'arquivo do servidor: não');
    assert.strictEqual(su.midiaSegura('grade_imagem', path.join(amb.sofia, '..', 'x.png'), amb.sofia), '', 'fora da pasta: não');
    assert.strictEqual(su.midiaSegura('grade_imagem', path.join(amb.sofia, 'prompt.txt'), amb.sofia), '', 'não é imagem: não');
    assert.strictEqual(su.midiaSegura('grade_link', '/root/qualquer', amb.sofia), '', 'link só https');
    const r = su.salvarEdicao({ an2: { nome: 'Asa Norte 2', recepcao: '61999990022', grade_imagem: '/root/SF-Chat_Experimental-Mensagens/Experimental/.env' } });
    assert.strictEqual(r.ok, false); assert.strictEqual(r.campo, 'un_an2_grade_imagem');
  });
});

test('NOV-04 a SoFIA da pasta da 2ª loja nunca sobe (duas conexões desfariam o WhatsApp da outra loja); avisos de atendimento vão para a loja certa', () => {
  const raiz = path.resolve(__dirname, '..', '..', '..');
  const li = fs.readFileSync(path.join(raiz, 'ChatBot', 'sofia-listener.ts'), 'utf8');
  const guarda = li.indexOf('if (String(process.env.SOFIA_COMPARTILHADA || "").trim() === "1")');
  assert.ok(guarda > 0, 'a SoFIA confere a marca');
  assert.ok(guarda < li.indexOf('const client = new Client('), 'antes de criar o WhatsApp');
  assert.ok(guarda < li.indexOf('setInterval('), 'antes de qualquer fila');
  assert.match(li.slice(guarda, guarda + 900), /\["delete", String\(process\.env\.pm_id\)\]/, 'e se tira do pm2 (sem laço de reinício)');
  // os módulos importados rodam ANTES da guarda (import sobe): ao sair, nada grava no SOFIA_DIR da outra loja
  const so = fs.readFileSync(path.join(raiz, 'ChatBot', 'sofia.ts'), 'utf8');
  assert.match(so, /process\.on\("exit", \(\) => \{ if \(String\(process\.env\.SOFIA_COMPARTILHADA \|\| ""\)\.trim\(\) === "1"\) return;/, 'não grava as conversas da outra loja ao sair');
  assert.ok(li.indexOf('process.on("exit"') > guarda, 'o gravador de saída do listener fica depois da guarda');
  const sh = fs.readFileSync(path.join(raiz, 'Experimental', 'setup-novo-studio.sh'), 'utf8');
  assert.match(sh, /if \[ "\$\(envget SOFIA_COMPARTILHADA "\$CHATBOT_DIR\/\.env"\)" = "1" \]; then\n\s*echo "[^"]*não subo a SoFIA desta pasta\."\n\s*else\n\s*\( cd "\$CHATBOT_DIR" && pm2 start npm --name "\$P_SOFIA"/, 'o setup (inclusive no "Continuar") não sobe a SoFIA marcada');
  const ts = fs.readFileSync(path.join(raiz, 'ChatBot', 'sofia.ts'), 'utf8');
  assert.match(ts, /const u = unidadeDoContato\(telefone, conversa\);\n[^\n]*\n\s*const numero = u && u\.principal \? cfg\.numero : recepcaoDaLoja\(u, cfg\.numero\);/, '"precisa de humano" para a recepção da loja da conversa (a principal segue com o número do aviso)');
  // loja sem recepção cadastrada: nunca o aviso nem o link da outra loja (decisão do dono)
  assert.match(ts, /if \(u && !u\.principal\) \{ console\.log\([^\n]*return ""; \}/, 'aviso: loja sem recepção não cai na da outra');
  assert.match(ts, /if \(u && !u\.principal\) return ""; \/\/ loja sem recepção cadastrada/, 'link: idem');
  assert.match(ts, /atenda pelo painel\.`, unidadeDoContato\(telefone\)\);/, 'limite diário: idem');
  assert.match(ts, /if \(!url && !link && \(un\.u \|\| unica\)\) return json\(\{ enviada: false/, 'loja sem imagem cadastrada: não diz que mandou');
});

test('SOF-21 uma loja principal só, nomes e etiquetas diferentes, e loja desconhecida não vira a principal', () => {
  // arquivo editado à mão com duas "principal": vale a primeira
  comAmb((amb) => {
    const su = amb.req('sofia-unidades');
    const m = su.modoPainel();
    assert.deepStrictEqual(m.lista.map(u => u.principal), [true, false], 'só a primeira principal');
    assert.deepStrictEqual(su.paraEdicao().map(u => u.principal), [true, false]);
  }, { unidades: { unidades: UNIDADES.unidades.map(u => ({ ...u, principal: true })) } });
  comAmb((amb) => {
    const su = amb.req('sofia-unidades');
    assert.strictEqual(su.salvarEdicao({ an2: { nome: 'asa norte 1', tag: 'X', recepcao: '61999990002' } }).campo, 'un_an2_nome', 'nome repetido');
    assert.strictEqual(su.salvarEdicao({ an2: { nome: 'Asa Norte 2', tag: 'an1', recepcao: '61999990002' } }).campo, 'un_an2_tag', 'etiqueta repetida (sem ligar para maiúscula)');
    assert.strictEqual(su.salvarEdicao({ an2: { nome: 'Asa Norte 2', tag: '!!!', recepcao: '61999990002' } }).campo, 'un_an2_tag', 'etiqueta sem letras');
    // pedido de agendamento com loja que não existe: nenhum painel pega como se fosse dele
    const m = su.modoPainel();
    assert.strictEqual(su.eventoDaLoja('xyz', m, { estrito: true }), false);
    assert.strictEqual(su.eventoDaLoja('', m, { estrito: true }), true, 'sem loja segue com a principal');
  });
  comAmb((amb) => {
    const m = amb.req('sofia-unidades').modoPainel();
    assert.deepStrictEqual([m.compartilhada, m.principal, m.unidade], [true, false, null], 'SOFIA_UNIDADE errado: não trata nada de nenhuma loja');
    const pm = fs.readFileSync(path.join(amb.raiz, 'Experimental', 'src', 'painel-mensagens.js'), 'utf8');
    assert.match(pm, /não está nas unidades da SoFIA/, 'o painel avisa no log');
  }, { unidade: 'xyz' });
});

test('NOV-04 instalação: lojas com o mesmo nome ganham nomes diferentes e o arquivo de unidades é gravado por último', () => {
  const amb = ambienteIsolado();
  try {
    const A = path.join(amb.raiz, 'lojaA'), B = path.join(amb.raiz, 'lojaB'), sofiaA = path.join(amb.raiz, 'sofia-a');
    for (const d of [A, B]) { fs.mkdirSync(path.join(d, 'Experimental'), { recursive: true }); fs.mkdirSync(path.join(d, 'ChatBot'), { recursive: true }); }
    fs.writeFileSync(path.join(A, 'Experimental', '.env'), `PM2_SLUG=lojaa\nSTUDIO_NOME=Studio SlimFit Centro\nSOFIA_DIR=${sofiaA}\n`);
    fs.writeFileSync(path.join(B, 'Experimental', '.env'), 'PM2_SLUG=lojab\nSTUDIO_NOME=Studio SlimFit Centro\n');
    fs.writeFileSync(path.join(A, 'ChatBot', '.env'), 'SOFIA_BOOK_URL=http://127.0.0.1:8090/api/book-sofia\n');
    const { juntar } = amb.req('sofia-juntar-loja');
    assert.match(juntar({ principal: A, nova: B }).erro, /loja nova não tem SOFIA_BOOK_URL/, 'sem o formulário da loja nova, não liga');
    assert.ok(!fs.existsSync(path.join(sofiaA, 'sofia-unidades.json')), 'e nada fica ligado pela metade');
    fs.writeFileSync(path.join(B, 'ChatBot', '.env'), 'SOFIA_BOOK_URL=http://127.0.0.1:8091/api/book-sofia\n');
    const r = juntar({ principal: A, nova: B });
    assert.strictEqual(r.ok, true, r.erro);
    assert.deepStrictEqual(r.unidades.map(u => u.nome), ['Centro', 'Centro (lojab)']);
    const src = fs.readFileSync(path.join(amb.raiz, 'Experimental', 'src', 'sofia-juntar-loja.js'), 'utf8');
    assert.ok(src.indexOf("g('SOFIA_UNIDADE', idP") < src.indexOf('fs.renameSync(arq + \'.tmp\', arq)'), '.env antes; o arquivo que liga a SoFIA das duas por último');
  } finally { amb.limpar(); }
});

test('SOF-21 código da aluna por loja: com os contatos divididos, cada loja acha a aluna pelo código do sistema DELA (o robô nunca acha o telefone de outra pessoa)', () => {
  const B = ambienteIsolado();
  const antes = process.env.SOFIA_UNIDADE;
  try {
    const dirA = path.join(B.raiz, 'dataA'); fs.mkdirSync(dirA, { recursive: true });
    const arq = path.join(dirA, 'contatos.json');
    fs.writeFileSync(arq, JSON.stringify({ '5561911110001': { tel: '5561911110001', nome: 'Aluna da A', tags: ['0. Aluna', 'AN1'], idEvo: '123' }, '5561911110009': { tel: '5561911110009', nome: 'Só da A', tags: ['0. Aluna', 'AN1'], idEvo: '456' } }));
    fs.writeFileSync(path.join(B.exp, '.env'), `CONTATOS_DIR=${dirA}\nSOFIA_UNIDADE=an2\n`);
    delete process.env.SOFIA_UNIDADE;
    const cB = B.req('contatos');
    assert.strictEqual(cB.carregar()['5561911110001'].idEvo, undefined, 'o 123 é da loja A: na B ela ainda não tem código');
    cB.adicionarTag('5561911110001', 'Aluna da A', '0. Aluna', { idEvo: '777' });
    cB.removerTag('5561911110001', 'X');
    cB.adicionarTag('5561922220002', 'Só da B', '0. Aluna', { idEvo: '555' });
    assert.strictEqual(cB.carregar()['5561911110001'].idEvo, '777', 'a loja B vê o código dela');
    const gravado = JSON.parse(fs.readFileSync(arq, 'utf8'));
    assert.strictEqual(gravado['5561911110001'].idEvo, '123', 'no arquivo, o código da principal não muda');
    assert.deepStrictEqual(gravado['5561911110001'].idEvoUn, { an2: '777' });
    assert.strictEqual(gravado['5561922220002'].idEvo, undefined, 'o código da B nunca vira o da principal');
    assert.strictEqual(gravado['5561911110009'].idEvo, '456', 'a aluna só da principal (sem código da B) não perde o código ao a B gravar os contatos');
    assert.strictEqual(cB.carregar()['5561911110009'].idEvo, undefined, 'e na B ela segue sem código');
    // a principal (sem CONTATOS_DIR) continua lendo o código dela
    const A = ambienteIsolado();
    try {
      fs.mkdirSync(A.data, { recursive: true }); fs.copyFileSync(arq, path.join(A.data, 'contatos.json'));
      fs.writeFileSync(path.join(A.exp, '.env'), 'SOFIA_UNIDADE=an1\n');
      const cA = A.req('contatos');
      assert.deepStrictEqual([cA.carregar()['5561911110001'].idEvo, cA.carregar()['5561922220002'].idEvo], ['123', undefined]);
    } finally { A.limpar(); }
  } finally { if (antes === undefined) delete process.env.SOFIA_UNIDADE; else process.env.SOFIA_UNIDADE = antes; B.limpar(); }
});

test('SOF-21 conferência da etiqueta de aluna e relatório da presença: cada loja olha só as alunas e leads dela', () => {
  comAmb((amb) => {
    const conf = amb.req('conferencia-tag-aluna').conferir({
      hist: { ultimo: { ids: ['1'] }, pessoas: { 1: { n: 'Ana Silva', nc: true } } },
      mapa: {
        '5561911110001': { nome: 'Ana Silva', tags: ['0. Aluna', 'AN1'], idEvo: '1' },
        '5561911110002': { nome: 'Bia Souza', tags: ['0. Aluna', 'AN2'] },
        '5561911110003': { nome: 'Cris Lima', tags: ['0. Aluna'] },
      },
    });
    const nomes = conf.soTag.map(x => x.nome);
    assert.ok(!nomes.includes('Bia Souza'), 'a aluna da outra loja não aparece como "etiqueta sem contrato"');
    assert.ok(nomes.includes('Cris Lima'), 'sem etiqueta de loja: conta na principal, como antes');
    const src = fs.readFileSync(path.join(amb.exp, 'src', 'comparecimento.js'), 'utf8');
    assert.match(src, /mapa\[k\]\.daqui !== false/, 'o "ainda sem veredito" lista só as leads desta loja');
  });
});

test('SOF-21 etiqueta da unidade renomeada no painel: os contatos passam para a nova', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'painel-mensagens.js'), 'utf8');
  const ini = src.indexOf("url === '/sofia/unidades') {"), trecho = src.slice(ini, ini + 1500);
  assert.match(trecho, /a\.tag !== d\.tag\) trocas\.push/);
  assert.ok(trecho.indexOf('contatos.renomearTag(x.de, x.tmp)') > 0 && trecho.indexOf('contatos.renomearTag(x.de, x.tmp)') < trecho.indexOf('contatos.renomearTag(x.tmp, x.para)'), 'em duas etapas: trocar as etiquetas das duas lojas entre si não junta os contatos numa só');
});

test('SOF-21 filas divididas (dois painéis e a SoFIA pegam da mesma fila): o arquivo temporário de cada um tem o número do processo', () => {
  const ed = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'sofia-editor.js'), 'utf8');
  const au = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'painel-automacao.js'), 'utf8');
  assert.match(au, /function fuSalvarJson\(f, o\) \{\n[^\n]*\n\s*try \{ const tmp = f \+ '\.' \+ process\.pid \+ '\.tmp';/, 'lista de quem agendou (follow-up): temporário por processo');
  const li = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ChatBot', 'sofia-listener.ts'), 'utf8');
  assert.ok(!/\+ Date\.now\(\) \+ '\.proc'/.test(ed.replace(/process\.pid \+ '\.' \+ Date\.now\(\) \+ '\.proc'/g, '')), 'painel: nenhum temporário só com a hora');
  assert.ok(!/\+ Date\.now\(\) \+ "\.proc"/.test(li.replace(/process\.pid \+ "\." \+ Date\.now\(\) \+ "\.proc"/g, '')), 'SoFIA: nenhum temporário só com a hora');
});

test('SOF-21 resultados dos agendamentos (os painéis das lojas e a SoFIA gravam no mesmo arquivo): gravação atômica e a SoFIA não apaga o que um painel gravou enquanto ela agendava', () => {
  comAmb((amb) => {
    const ed = amb.req('sofia-editor');
    ed.gravarAgendarResultId('a1', { ok: true });
    ed.gravarAgendarResultId('b2', { lotada: true });
    const r = JSON.parse(fs.readFileSync(path.join(amb.sofia, 'sofia-agendar-result.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(r).sort(), ['a1', 'b2']);
    assert.deepStrictEqual(fs.readdirSync(amb.sofia).filter(f => /agendar-result.*\.tmp$/.test(f)), [], 'sem temporário sobrando');
  });
  const li = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ChatBot', 'sofia-listener.ts'), 'utf8');
  const g = li.slice(li.indexOf('function gravarAgendarResult('), li.indexOf('async function processarAgendarInbox'));
  assert.match(g, /const mapa = lerAgendarResult\(\);/, 'relê o arquivo na hora de gravar');
  assert.match(g, /fs\.renameSync\(tmp, AGENDAR_RESULT\)/, 'gravação atômica');
});

test('SOF-21 "agendou de novo" do encerramento e da retomada: vale o agendamento em qualquer uma das lojas', () => {
  comAmb((amb) => {
    const reg = amb.req('agendou-registro');
    const agora = Date.now();
    reg.registrar([{ telefone: '5561977770001', canal: 'sofia', em: agora, unidade: 'an2' }]);
    assert.deepStrictEqual(reg.de('5561977770001'), [], 'nos indicadores da principal o agendamento da outra loja não entra');
    assert.strictEqual(reg.agendouDesde('5561977770001', agora - 1000), true, 'mas ela agendou: a principal não manda encerramento nem retomada');
    assert.strictEqual(reg.agendouDesde('5561977770002', agora - 1000), false);
    assert.strictEqual(amb.req('followup-encerramento').agendouDepois('5561977770001', agora - 1000), true);
  });
});

test('SOF-21 trava entre processos: os painéis das duas lojas e a SoFIA gravam os mesmos arquivos sem um apagar a mudança do outro', async () => {
  const amb = ambienteIsolado();
  try {
    const arq = path.join(amb.sofia, 'contador.json');
    fs.writeFileSync(arq, '{"n":0}');
    const trava = path.join(amb.exp, 'src', 'trava-arquivo.js');
    const prog = `const fs=require('fs');const {comTrava}=require(${JSON.stringify(trava)});const a=${JSON.stringify(arq)};
for(let i=0;i<150;i++)comTrava(a,()=>{const o=JSON.parse(fs.readFileSync(a,'utf8'));o.n++;const t=a+'.'+process.pid+'.tmp';fs.writeFileSync(t,JSON.stringify(o));fs.renameSync(t,a);});`;
    const { spawn } = require('child_process');
    const rodar = () => new Promise((ok) => spawn(process.execPath, ['-e', prog], { stdio: 'ignore' }).on('exit', ok));
    await Promise.all([rodar(), rodar(), rodar()]);
    assert.strictEqual(JSON.parse(fs.readFileSync(arq, 'utf8')).n, 450, 'nenhuma gravação perdida');
    assert.ok(!fs.existsSync(arq + '.lock'), 'a trava é desfeita no fim');
    const ed = fs.readFileSync(path.join(amb.exp, 'src', 'sofia-editor.js'), 'utf8');
    const au = fs.readFileSync(path.join(amb.exp, 'src', 'painel-automacao.js'), 'utf8');
    const li = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ChatBot', 'sofia-listener.ts'), 'utf8');
    assert.match(ed, /function setControleHumano\(chave, ativo, por\) \{ return require\('\.\/trava-arquivo'\)\.comTrava\(F\.humano,/, 'a recepção assumir a conversa não se perde (SOF-01)');
    assert.match(ed, /function gravarAgendarResultId\(id, res\) \{ return require\('\.\/trava-arquivo'\)\.comTrava\(F\.agendarResult,/);
    for (const [f, a] of [['setEncerrada', 'F\\.encerradas'], ['setAtencao', 'F\\.atencao'], ['setBloqueio', 'F\\.bloqueios']]) assert.match(ed, new RegExp(`function ${f}\\([a-z, ]+\\) \\{ return require\\('\\./trava-arquivo'\\)\\.comTrava\\(${a},`), f);
    for (const [f, a] of [['fuMarcarAgendou', 'FU_AGENDOU_FILE'], ['fuMarcarCanal', 'FU_AGENDOU_CANAL_FILE'], ['fuMarcarAula', 'FU_AGENDOU_AULA_FILE']]) assert.match(au, new RegExp(`function ${f}\\([a-z]+\\) \\{ return require\\('\\./trava-arquivo'\\)\\.comTrava\\(${a},`), f);
    assert.match(li, /function gravarAgendarResult\(novos: Record<string, any>\) \{ travaArquivo\.comTrava\(AGENDAR_RESULT,/);
  } finally { amb.limpar(); }
});

test('SOF-21 painel da 2ª loja: chave da IA, conexão, aquecimento e reinício ficam no painel da principal (não derruba a SoFIA das duas)', { timeout: 60000 }, async () => {
  const http = require('http');
  const { spawn } = require('child_process');
  const { portaLivre } = require('../ajuda');
  const amb = ambienteIsolado();
  const porta = await portaLivre();
  let painel;
  const pedir = (metodo, url, cookie, corpo = '', tipo = 'application/x-www-form-urlencoded') => new Promise((ok) => {
    const req = http.request({ host: '127.0.0.1', port: porta, path: url, method: metodo, timeout: 8000, headers: { cookie: cookie || '', 'content-type': tipo, 'content-length': Buffer.byteLength(corpo) } },
      (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => ok({ st: r.statusCode, loc: r.headers.location || '', cookie: r.headers['set-cookie'], corpo: b })); });
    req.on('timeout', () => { req.destroy(); ok({ st: 0 }); }); req.on('error', () => ok({ st: 0 })); req.end(corpo);
  });
  try {
    const contatosPrincipal = path.join(amb.raiz, 'principal-data'); fs.mkdirSync(contatosPrincipal, { recursive: true });
    fs.writeFileSync(path.join(amb.sofia, 'sofia-unidades.json'), JSON.stringify(UNIDADES));
    fs.writeFileSync(path.join(amb.exp, '.env'), `PAINEL_PORT=${porta}\nPAINEL_HOST=127.0.0.1\nPAINEL_USER=dono\nPAINEL_SENHA=senha-do-teste-123\nSOFIA_DIR=${amb.sofia}\nCONTATOS_DIR=${contatosPrincipal}\nSOFIA_UNIDADE=an2\n`);
    const cbEnv = path.join(amb.raiz, 'ChatBot', '.env'); fs.mkdirSync(path.dirname(cbEnv), { recursive: true }); fs.writeFileSync(cbEnv, 'SOFIA_COMPARTILHADA=1\n');
    const env = { ...process.env }; for (const k of ['PAINEL_DEMO', 'PAINEL_PORT', 'PAINEL_USER', 'PAINEL_SENHA', 'SOFIA_DIR', 'CONTATOS_DIR', 'SOFIA_UNIDADE']) delete env[k];
    painel = spawn(process.execPath, ['-r', path.resolve(__dirname, '..', 'bloqueios.js'), 'src/painel-mensagens.js'], { cwd: amb.exp, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = ''; painel.stdout.on('data', (d) => { log += d; }); painel.stderr.on('data', (d) => { log += d; });
    for (let i = 0; i < 60; i++) { const r = await pedir('GET', '/login'); if (r.st) break; await new Promise((r) => setTimeout(r, 300)); }
    const ck = String(((await pedir('POST', '/login', '', 'usuario=dono&senha=senha-do-teste-123')).cookie || [])[0] || '').split(';')[0];
    assert.ok(/^sf_sess=./.test(ck), 'login: ' + log.slice(-500));
    const k = await pedir('POST', '/sofia/api-key', ck, '{}', 'application/json'); // sem chave: a recusa vem antes de qualquer gravação
    assert.strictEqual(JSON.parse(k.corpo).ok, false, 'a chave não é gravada no .env desta pasta (a SoFIA não lê)');
    assert.match(JSON.parse(k.corpo).erro, /painel da Asa Norte 1/);
    assert.ok(!/ANTHROPIC/.test(fs.readFileSync(cbEnv, 'utf8')), 'nada gravado');
    for (const rota of ['/sofia/desconectar', '/sofia/aquecimento', '/sofia/reiniciar']) {
      const r = await pedir('POST', rota, ck, 'dias=7');
      assert.ok(/soprincipal=1/.test(r.loc), `${rota}: recusado com o aviso`);
    }
    assert.ok(!fs.existsSync(path.join(amb.sofia, 'sofia-comando.json')), 'nenhum comando chegou à SoFIA das duas lojas');
    assert.ok(!fs.existsSync(path.join(amb.sofia, 'sofia-aquecimento.json')), 'o aquecimento da SoFIA das duas não mudou');
    assert.ok(JSON.parse((await pedir('POST', '/sofia/parear', ck, JSON.stringify({ numero: '5561999998010' }), 'application/json')).corpo).ok === false);
  } finally { if (painel) painel.kill(); amb.limpar(); }
});

test('SOF-21 juntar contatos repetidos: a marca de aluna de cada loja e o código de cada sistema não se perdem; grava com a trava', () => {
  comAmb((amb) => {
    amb.gravarData('contatos.json', {
      '5561955551234': { nome: 'Maria Teste', tags: ['0. Aluna', 'AN1'], alunaUn: { an1: 1 }, idEvoUn: { an1: '10' }, idEvo: '10' },
      '556155551234': { nome: 'Contato', tags: ['AN2'], alunaUn: { an2: 2 }, idEvoUn: { an2: '77' } },
    });
    const r = amb.req('dedup-contatos').rodar({ dry: false });
    assert.strictEqual(r.removidos, 1);
    const fs2 = require('fs'), arq = amb.req('contatos').ARQUIVO;
    const m = JSON.parse(fs2.readFileSync(arq, 'utf8'));
    assert.deepStrictEqual(Object.keys(m), ['5561955551234']);
    const c = m['5561955551234'];
    assert.deepStrictEqual(c.alunaUn, { an2: 2, an1: 1 }, 'aluna das duas lojas continua marcada nas duas');
    assert.deepStrictEqual(c.idEvoUn, { an2: '77', an1: '10' }, 'o código de cada loja fica');
    assert.deepStrictEqual(c.tags.slice().sort(), ['0. Aluna', 'AN1', 'AN2']);
    assert.ok(!fs2.existsSync(arq + '.lock'), 'a trava é desfeita no fim');
    const src = fs2.readFileSync(path.join(amb.exp, 'src', 'dedup-contatos.js'), 'utf8');
    assert.match(src, /return dry \? _rodar\(\{ dry \}\) : contatos\.travado\(\(\) => _rodar\(\{ dry \}\)\);/, 'aplicando: com a trava dos contatos');
  });
});

test('SOF-21 etiqueta da loja com a outra loja ainda sem marcar alunas: a aluna de lá não perde a etiqueta de lá; contato editado para um número que já existe junta as marcas', () => {
  comAmb((amb) => {
    const contatos = amb.req('contatos'), auto = amb.req('painel-automacao');
    // nenhuma loja marcou alunas ainda (sincronização desligada ou sem rodar)
    contatos.adicionarTag('5561955550201', 'Aluna de Lá', '0. Aluna'); contatos.adicionarTag('5561955550201', 'Aluna de Lá', 'AN1');
    auto.etiquetaDaUnidade('5561955550201', 'AN2', 'an2');
    assert.deepStrictEqual(contatos.acharPorTel('5561955550201').contato.tags.slice().sort(), ['0. Aluna', 'AN1', 'AN2'], 'a etiqueta de lá vale como "é aluna de lá"');
    contatos.adicionarTag('5561955550202', 'Lead', 'AN1');
    auto.etiquetaDaUnidade('5561955550202', 'AN2', 'an2');
    assert.deepStrictEqual(contatos.acharPorTel('5561955550202').contato.tags, ['AN2'], 'lead (sem etiqueta de aluna): troca de loja como antes');
    // editar o telefone para um número que já existe junta os dois: as marcas de cada loja ficam
    amb.gravarData('contatos.json', {
      '556155553333': { nome: 'Maria', tags: ['0. Aluna', 'AN2'], alunaUn: { an2: 5 }, idEvoUn: { an2: '88' } },
      '5561955553333': { nome: 'Maria', tags: ['AN1'], alunaUn: { an1: 6 } },
    });
    assert.strictEqual(contatos.editarContato('556155553333', { telefone: '5561955553333' }), true);
    const c = contatos.acharPorTel('5561955553333').contato;
    assert.deepStrictEqual(c.alunaUn, { an2: 5, an1: 6 });
    assert.deepStrictEqual(c.idEvoUn, { an2: '88' });
    assert.deepStrictEqual(c.tags.slice().sort(), ['0. Aluna', 'AN1', 'AN2']);
  });
});
