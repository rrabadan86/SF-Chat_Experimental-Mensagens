// SOF-21: uma SoFIA (um número) para duas ou mais lojas. Sem sofia-unidades.json nada
// muda; com ele, cada ferramenta usa a grade, o formulário, as mídias e a recepção da
// loja escolhida, e o agendamento vai para o formulário DAQUELA loja.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { ambienteIsolado } = require('../ajuda');
const RAIZ = path.resolve(__dirname, '..', '..', '..');

function montar(amb, unidades) {
  const pastaB = path.join(amb.raiz, 'lojaB');
  fs.mkdirSync(path.join(pastaB, 'ChatBot'), { recursive: true });
  fs.writeFileSync(path.join(pastaB, 'ChatBot', '.env'), 'SOFIA_BOOK_URL=http://127.0.0.1:5002/api/book-sofia\nSOFIA_TOKEN=token-de-exemplo-b\n');
  const arq = path.join(amb.sofia, 'sofia-unidades.json');
  fs.writeFileSync(arq, JSON.stringify({ unidades: unidades(pastaB) }));
  return { arq, pastaB, env: { SOFIA_BOOK_URL: 'http://127.0.0.1:5001/api/book-sofia', SOFIA_TOKEN: 'token-de-exemplo-a' } };
}

test('SOF-21 unidades da SoFIA: sem o arquivo (ou com uma só) nada muda; com duas, cada uma com o formulário e o token dela', () => {
  const amb = ambienteIsolado();
  try {
    const su = amb.req('sofia-unidades');
    assert.deepStrictEqual(su.lerUnidades({ arq: path.join(amb.sofia, 'nao-existe.json') }), [], 'sem arquivo: SoFIA de uma loja só');
    const m = montar(amb, (pastaB) => [
      { id: 'an1', nome: 'Asa Norte 1', principal: true, recepcao: '(61) 99999-0001' },
      { id: 'an2', nome: 'Asa Norte 2', pasta: pastaB, tag: 'AN2', recepcao: '5561999990002', midias: { grade_imagem: '/m/grade-b.png', grade_link: 'https://exemplo/grade-b' } },
    ]);
    const l = su.lerUnidades({ arq: m.arq, env: m.env, raizPrincipal: '/inst/a' });
    assert.strictEqual(l.length, 2);
    const [a, b] = l;
    assert.deepStrictEqual([a.id, a.principal, a.bookUrl, a.token, a.slotsUrl, a.recepcao, a.tag, a.expDir], ['an1', true, m.env.SOFIA_BOOK_URL, 'token-de-exemplo-a', 'http://127.0.0.1:5001/api/slots', '61999990001', 'Asa Norte 1', path.join('/inst/a', 'Experimental')]);
    assert.deepStrictEqual([b.id, b.principal, b.bookUrl, b.token, b.slotsUrl, b.tag, b.midias.grade_link], ['an2', false, 'http://127.0.0.1:5002/api/book-sofia', 'token-de-exemplo-b', 'http://127.0.0.1:5002/api/slots', 'AN2', 'https://exemplo/grade-b']);
    assert.ok(!JSON.stringify(su.semSegredo(b)).includes('token-de-exemplo'), 'o token não vai para tela/log');
    assert.strictEqual(su.acharUnidade('asa norte 2', l).id, 'an2');
    assert.strictEqual(su.acharUnidade('Asa Norte 1', l).id, 'an1');
    assert.strictEqual(su.acharUnidade('AN2', l).id, 'an2');
    assert.strictEqual(su.acharUnidade('Asa Norte', l), null, 'nome que serve para as duas não escolhe nenhuma');
    assert.strictEqual(su.acharUnidade('', l), null);
    // loja sem pasta válida, sem principal ou com uma só → desligado
    const so1 = montar(amb, (pastaB) => [{ id: 'an1', nome: 'Asa Norte 1', principal: true }, { id: 'an2', nome: 'Asa Norte 2', pasta: 'relativa' }]);
    assert.deepStrictEqual(su.lerUnidades({ arq: so1.arq, env: so1.env }), []);
    const semP = montar(amb, (pastaB) => [{ id: 'an1', nome: 'Asa Norte 1', pasta: pastaB }, { id: 'an2', nome: 'Asa Norte 2', pasta: pastaB }]);
    assert.deepStrictEqual(su.lerUnidades({ arq: semP.arq, env: semP.env }), [], 'sem a principal não liga');
  } finally { amb.limpar(); }
});

test('SOF-21 SoFIA: as ferramentas ganham "unidade" só com duas lojas e usam a loja escolhida em tudo', () => {
  const ts = fs.readFileSync(path.join(RAIZ, 'ChatBot', 'sofia.ts'), 'utf8');
  assert.match(ts, /import sofiaUnidades from "\.\.\/Experimental\/src\/sofia-unidades\.js"/, 'fonte única com o painel');
  assert.match(ts, /const PARAM_UNIDADE = UNIDADES_INICIO\.length >= 2\s*\?/, 'parâmetro só com duas ou mais lojas');
  for (const f of ['enviar_midia', 'verificar_disponibilidade', 'solicitar_agendamento', 'consultar_vaga', 'desmarcar_experimental', 'remarcar_experimental']) {
    const ini = ts.indexOf(`"${f}"`), fim = ts.indexOf('\nconst ', ini + 10) > 0 ? ts.indexOf('\n);', ini) : -1;
    const corpo = ts.slice(ini, fim);
    assert.match(corpo, /\.\.\.PARAM_UNIDADE/, `${f} recebe a unidade`);
    assert.match(corpo, /unidadeDaConversa\(unidade(?:, !!__sim|, false, true|, false, true, false|, false, false, false|, !!__sim, false, false)?\)/, `${f} resolve a unidade`);
    assert.match(corpo, /if \(un\.pedir\) return un\.pedir;/, `${f} pede a unidade quando falta`);
  }
  assert.match(ts, /buscarSlots\(un\.u\)/); assert.match(ts, /antecedenciaHoras\(un\.u\)/); assert.match(ts, /midiasAtuais\(un\.u\)/);
  assert.match(ts, /bookNoEvo\(tel, nome_completo, email, `\$\{data\} \$\{horario\}`, "", \{ nascimento: nasc, unidade: un\.u\?\.id \|\| String\(unidade \|\| ""\) \}\)/, 'agenda na loja escolhida (sem ela resolvida, o nome pedido segue para a trava)');
  assert.match(ts, /if \(lista\.length < 2 && _modoMulti\) \{[^\n]*return \{ u: null, pedir: json\(\{ indisponivel: true/, 'subiu com duas lojas e não lê as unidades agora: não cai na principal');
  assert.match(ts, /const urlBook = u \? u\.bookUrl : SOFIA_BOOK_URL, tokenBook = u \? u\.token : SOFIA_TOKEN;/);
  assert.match(ts, /registrarAgendamento\(telefone, nome, data\.when, canalDoAgendamento\(origem\), u \? u\.id : ""\)/, 'o painel sabe de qual loja é o agendamento');
  assert.match(ts, /const numero = recepcaoDaLoja\(u, cfg\.recepcaoNumero\);/, 'aviso para a recepção da loja escolhida');
  assert.match(ts, /if \(u && !u\.principal\) return \{ grade_imagem: u\.midias\.grade_imagem \|\| ""/, 'nunca a grade de outra loja');
  assert.match(ts, /if \(\(lerUnidades\(\)\.length >= 2 \|\| _modoMulti\) && !conversa\.unidade\)/, 'agendamento automático só com a loja escolhida (também quando não lê as unidades agora)');
  assert.match(ts, /Na sua PRIMEIRA resposta, logo depois da apresentação \(no fim da mesma mensagem\), pergunte em qual unidade ela gostaria de ser atendida/, 'pergunta a unidade logo após a apresentação (decisão do dono, 19/12/2026)');
  assert.match(ts, /const perguntarJa = primeira && !esc && !antes\.length && !\(telefone && temTagAluna\(telefone\)\);/, 'só para lead nova: sem loja escolhida, sem etiqueta de loja e que não é aluna');
  for (const arq of ['painel-sofia.js', 'painel-nova-loja.js']) {
    const tx = fs.readFileSync(path.join(__dirname, '..', '..', 'src', arq), 'utf8');
    assert.ok(!/pergunta a unidade (<b>)?na hora de agendar/.test(tx) && /pergunta a unidade (<b>)?logo depois de se apresentar/.test(tx), `${arq}: o texto da tela segue a decisão de 19/12/2026`);
  }
  assert.ok(!/ao agendar ou quando pedir grade, horários ou preços/.test(ts), 'a descrição do campo unidade segue a decisão de 19/12/2026');
  assert.match(ts, /const lojas = guardadas\.length \? guardadas : await lojasDaAluna\(_telefoneDaVez \|\| ""\);/, 'recepção já avisada: usa as lojas do 1º aviso, sem consultar o Fitily de cada loja de novo');
  assert.match(ts, /conv\.avisouRecepcao = true; if \(lojas\.length\) conv\.lojasRecepcao = lojas\.map\(\(u\) => u\.id\);/);
  assert.match(ts, /pergunte de novo na hora de agendar ou de \$\{quando\}/, 'sem resposta: pergunta na hora de agendar ou da grade');
  assert.match(ts, /const quando = unica \? "ver a grade ou os horários" : "ver a grade, os horários ou a tabela de preços";/);
  assert.match(ts, /\.\.\.\(UNIDADES_INICIO\.length >= 2 \? \[escolherUnidade\] : \[\]\)/, 'escolher_unidade só com duas lojas');
  assert.match(ts, /"mcp__slimfit__escolher_unidade"/);
  assert.match(ts, /if \(conv && fixar && conv\.unidade !== u\.id\) \{ conv\.unidade = u\.id; marcarConversas\(\); etiquetaDaUnidade\(_telefoneDaVez \|\| "", u\); \}/, 'escolheu a loja: a etiqueta vai para o painel');
  assert.match(ts, /motivo: "unidade", extra: u\.id/);
  // só consultar (vagas, grade, preços) da outra loja não troca a loja escolhida nem a etiqueta
  assert.ok(!/fixar \|\| !conv\.unidade/.test(ts), 'consulta (vagas, grade, preços, desmarcar) nunca grava a loja nem mexe na etiqueta — só escolher ou agendar');
  // sem o WhatsApp da recepção da loja: a conversa fica vermelha no painel mesmo assim
  assert.match(ts, /if \(!numero\) \{ marcarAtencao\(telefone\); conversa\.avisouHumano = true; marcarConversas\(\);/, 'pedido de humano sem recepção cadastrada: marca no painel');
  // o simulador do painel ouve as unidades como a SoFIA de verdade (a pergunta só na 1ª resposta)
  assert.match(ts, /systemPrompt: base \+ contextoUnidades\(est\.sessionId \? \(\{ transcricao: \[\{ autor: "sofia", texto: "" \}\] \} as any\) : null\) \+ contextoData\(base\)/, 'simulador com o contexto das unidades');
  // olhou a outra loja depois de escolher: agendar sem dizer a loja pergunta (nunca marca na escolhida antes)
  assert.match(ts, /if \(u && !explicita && fixar && !porEtiqueta && conv\?\.unidadeVista && conv\.unidadeVista !== u\.id\) \{[\s\S]{0,200}return \{ u: null, pedir: json\(\{ faltando: "unidade"/, 'agendamento sem loja depois de olhar a outra: pergunta');
  assert.match(ts, /if \(conv && !fixar && !porEtiqueta && conv\.unidadeVista !== u\.id\) \{ conv\.unidadeVista = u\.id;/, 'guarda a última loja olhada');
  assert.match(ts, /if \(conversa\.unidadeVista && conversa\.unidadeVista !== conversa\.unidade\) \{[^\n]*return; \}/, 'agendamento automático: não marca sozinho');
  for (const [f, chamada] of [['enviar_midia', 'unidadeDaConversa(unidade, false, false, false)'], ['verificar_disponibilidade', 'unidadeDaConversa(unidade, !!__sim, false, false)'], ['consultar_vaga', 'unidadeDaConversa(unidade, !!__sim, false, false)']]) {
    const i = ts.indexOf(`"${f}",`); assert.ok(i > 0 && ts.indexOf(chamada, i) > i && ts.indexOf(chamada, i) < ts.indexOf('= tool(', i + 10), `${f} só consulta: não troca a loja da conversa`);
  }
  assert.ok(ts.slice(ts.indexOf('"solicitar_agendamento",'), ts.indexOf('"solicitar_agendamento",') + 4000).includes('unidadeDaConversa(unidade);'), 'agendar grava a loja');
  { const i = ts.indexOf('"desmarcar_experimental",'); assert.ok(ts.indexOf('unidadeDaConversa(unidade, false, true, false)', i) > i && ts.indexOf('unidadeDaConversa(unidade, false, true, false)', i) < ts.indexOf('= tool(', i + 10), 'desmarcar uma aula da outra loja não troca a loja da conversa'); }
  assert.match(ts, /const primeira = !\(conversa\?\.transcricao \|\| \[\]\)\.some\(\(m\) => m && m\.autor === "sofia" && !m\.ext\);/, 'campanha, follow-up e recepção não contam como a 1ª resposta da SoFIA; conversa antiga (sem marca) conta como respondida');
  assert.match(ts, /conversa\.transcricao\.push\(\{ autor: autor === "aluna" \? "aluna" : "sofia", texto, pend, \.\.\.\(autor === "aluna" \? \{\} : \{ ext: true \}\) \}\);/, 'o que não é resposta da SoFIA sai marcado');
  // a etiqueta de uma aula antiga não escolhe a loja sozinha para ver grade/vagas ou agendar
  assert.match(ts, /if \(!u && !sim && porEtiqueta\)/, 'só remarcar/desmarcar usam a etiqueta');
  assert.match(ts, /if \(!u && String\(nome \|\| ""\)\.trim\(\)\) return \{ u: null, pedir:/, 'nome que não bate: pergunta, não usa a escolha antiga');
  assert.match(ts, /Ela já agendou antes na unidade \*\$\{antes\[0\]\.nome\}\*\. Na hora de ver a grade ou agendar, confirme/, 'a SoFIA confirma a loja de antes');
  assert.match(ts, /if \(lista\.length >= 2 && extra\.unidade && !u\)/, 'loja desconhecida no agendamento: não marca na principal');
  // o modo (uma loja × duas) é o do início: arquivo que muda sem reiniciar não deixa as ferramentas pedindo
  // uma unidade que não têm como receber; e pedido para outra loja nunca vai para o formulário desta
  assert.match(ts, /function lerUnidades\(\): Unidade\[\] \{\n\s*const l: Unidade\[\] = sofiaUnidades\.lerUnidades\(\);\n\s*if \(_modoMulti\) return l;/, 'modo fixo no início');
  assert.match(ts, /_modoMulti = UNIDADES_INICIO\.length >= 2;/);
  assert.match(ts, /if \(lista\.length < 2 && extra\.unidade\) \{[\s\S]{0,1400}if \(idP && pedida && pedida !== idP\)/, 'uma loja só agora + pedido de outra loja: não marca');
  const li = fs.readFileSync(path.join(RAIZ, 'ChatBot', 'sofia-listener.ts'), 'utf8');
  assert.match(li, /unidade: String\(op\?\.unidade \|\| ""\) \}\)/, 'o pedido do painel diz a loja');
});

test('SOF-21 tabela de preços igual nas lojas: marcada em Unidades, a SoFIA manda sem perguntar a unidade', () => {
  const amb = ambienteIsolado();
  const antes = { u: process.env.SOFIA_UNIDADE, c: process.env.CONTATOS_DIR };
  try {
    const m = montar(amb, (pastaB) => [
      { id: 'an1', nome: 'Asa Norte 1', principal: true, recepcao: '5561999990001' },
      { id: 'an2', nome: 'Asa Norte 2', pasta: pastaB, recepcao: '5561999990002' },
    ]);
    process.env.SOFIA_UNIDADE = 'an1'; delete process.env.CONTATOS_DIR;
    const su = amb.req('sofia-unidades');
    const edicao = { an1: { nome: 'Asa Norte 1', recepcao: '61999990001' }, an2: { nome: 'Asa Norte 2', recepcao: '61999990002' } };
    assert.strictEqual(su.precosIguais(), false, 'sem marcar, cada loja tem a sua tabela (pergunta a unidade)');
    assert.strictEqual(su.salvarEdicao(edicao, { precosIguais: true }).ok, true);
    assert.strictEqual(su.precosIguais(), true);
    assert.strictEqual(su.lerUnidades({ arq: m.arq, env: m.env }).length, 2, 'as unidades continuam lá');
    su.salvarEdicao(edicao); su.salvarMidiasDa('an2', {});
    assert.strictEqual(su.precosIguais(), true, 'salvar outra coisa não desmarca');
    su.salvarEdicao(edicao, { precosIguais: false });
    assert.strictEqual(su.precosIguais(), false);
    fs.writeFileSync(m.arq, '{estragado');
    assert.strictEqual(su.precosIguais(), false, 'arquivo ilegível: não assume');
  } finally {
    if (antes.u === undefined) delete process.env.SOFIA_UNIDADE; else process.env.SOFIA_UNIDADE = antes.u;
    if (antes.c === undefined) delete process.env.CONTATOS_DIR; else process.env.CONTATOS_DIR = antes.c;
    try { fs.rmSync(amb.raiz, { recursive: true, force: true }); } catch (_) {}
  }
  const ts = fs.readFileSync(path.join(RAIZ, 'ChatBot', 'sofia.ts'), 'utf8');
  assert.match(ts, /const unica = tipo === "precos" && tabelaUnica\(\);/, 'só a tabela de preços — a grade continua pedindo a unidade');
  assert.match(ts, /const tabelaUnica = \(\): boolean => _modoMulti && sofiaUnidades\.precosIguais\(\);/, 'só na SoFIA de duas lojas e com o campo marcado');
  assert.match(ts, /chame enviar_midia\("precos"\) SEM perguntar a unidade/);
});

test('SOF-21 imagens da grade e dos preços: o painel da 2ª loja grava nas dela, nunca nas da principal', () => {
  const amb = ambienteIsolado();
  const antes = { u: process.env.SOFIA_UNIDADE, c: process.env.CONTATOS_DIR };
  try {
    montar(amb, (pastaB) => [
      { id: 'an1', nome: 'Asa Norte 1', principal: true, recepcao: '5561999990001' },
      { id: 'an2', nome: 'Asa Norte 2', pasta: pastaB, recepcao: '5561999990002' },
    ]);
    const PNG = 'data:image/png;base64,' + Buffer.from('imagem-de-exemplo').toString('base64');
    // painel da principal: como sempre, em midias/ e no sofia-midias.txt
    process.env.SOFIA_UNIDADE = 'an1'; delete process.env.CONTATOS_DIR;
    const ed = amb.req('sofia-editor');
    const a = ed.salvarMidiaImagem('grade_imagem', PNG);
    assert.strictEqual(a, path.join(amb.sofia, 'midias', 'grade_imagem.png'));
    // painel da 2ª loja: pasta própria e as mídias dela no sofia-unidades.json
    process.env.SOFIA_UNIDADE = 'an2'; process.env.CONTATOS_DIR = amb.sofia;
    const b = ed.salvarMidiaImagem('grade_imagem', 'data:image/png;base64,' + Buffer.from('grade-da-loja-2').toString('base64'));
    assert.strictEqual(b, path.join(amb.sofia, 'midias-an2', 'grade_imagem.png'));
    assert.strictEqual(fs.readFileSync(a, 'utf8'), 'imagem-de-exemplo', 'a grade da principal não foi trocada');
    const un = JSON.parse(fs.readFileSync(path.join(amb.sofia, 'sofia-unidades.json'), 'utf8')).unidades;
    assert.strictEqual(un[1].midias.grade_imagem, b);
    assert.ok(!un[0].midias, 'a principal não ganhou mídias no arquivo das unidades');
    assert.strictEqual(ed.caminhoMidiaLocal('grade_imagem'), b, 'miniatura e link público da 2ª loja mostram a dela');
    ed.gravarMidias({ grade_imagem: b, grade_link: 'https://exemplo/grade-2', precos_imagem: '', precos_link: '' }); // o "Salvar" da Configuração
    assert.strictEqual(ed.lerMidias().grade_link, 'https://exemplo/grade-2');
    process.env.SOFIA_UNIDADE = 'an1'; delete process.env.CONTATOS_DIR;
    assert.strictEqual(ed.caminhoMidiaLocal('grade_imagem'), a, 'na principal continua a dela');
    assert.strictEqual(ed.lerMidias().grade_link, '', 'o link da 2ª loja não foi para a principal');
    // loja que não sabe qual é: não grava em lugar nenhum
    process.env.SOFIA_UNIDADE = 'outra'; process.env.CONTATOS_DIR = amb.sofia;
    assert.throws(() => ed.salvarMidiaImagem('grade_imagem', PNG), /Não sei qual é esta loja/);
    assert.strictEqual(fs.readFileSync(a, 'utf8'), 'imagem-de-exemplo');
  } finally {
    if (antes.u === undefined) delete process.env.SOFIA_UNIDADE; else process.env.SOFIA_UNIDADE = antes.u;
    if (antes.c === undefined) delete process.env.CONTATOS_DIR; else process.env.CONTATOS_DIR = antes.c;
    try { fs.rmSync(amb.raiz, { recursive: true, force: true }); } catch (_) {}
  }
});
