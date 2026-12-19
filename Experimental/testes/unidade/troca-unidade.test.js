// PAI-17: "🔀 Trocar de unidade" só para as unidades liberadas a cada usuário, e entrada
// na outra unidade sem senha por bilhete assinado com a chave da rede (vale 60 s, 1 vez).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { ambienteIsolado, portaLivre } = require('../ajuda');

const K = 'chave-de-exemplo-so-para-teste-0123456789abcdef';
const A = 'https://unidade-a.exemplo.com.br', B = 'https://unidade-b.exemplo.com.br', C = 'https://unidade-c.exemplo.com.br';

test('PAI-17 bilhete da troca de unidade: vale uma vez, só para o destino, de origem conhecida e com a mesma chave', () => {
  const amb = ambienteIsolado();
  try {
    const t = amb.req('troca-unidade');
    const agora = 1_800_000_000_000;
    const conf = (b, o = {}) => t.conferirBilhete(b, { aqui: B, conhecidas: [A, B], k: K, agora, usados: new Map(), ...o });
    const b1 = t.criarBilhete({ usuario: 'gestor', de: A, para: B, k: K, agora });
    const usados = new Map();
    assert.deepStrictEqual(conf(b1, { usados }), { ok: true, usuario: 'gestor', admin: false, dono: false, de: A });
    assert.strictEqual(conf(b1, { usados }).motivo, 'repetido', 'o mesmo bilhete não entra duas vezes');
    assert.strictEqual(conf(b1, { agora: agora + 91000 }).motivo, 'vencido', '60 s + 30 s de folga de relógio');
    assert.strictEqual(conf(t.criarBilhete({ usuario: 'gestor', de: A, para: B, k: K, agora: agora + 20000 })).ok, true, 'relógio da origem 20 s adiantado ainda entra');
    assert.strictEqual(conf(t.criarBilhete({ usuario: 'gestor', de: A, para: B, k: K, agora: agora + 40000 })).motivo, 'vencido', 'mais de 30 s adiantado: não');
    assert.strictEqual(conf(b1, { aqui: C }).motivo, 'destino', 'bilhete para B não abre C');
    assert.strictEqual(conf(b1, { conhecidas: [B] }).motivo, 'origem', 'origem fora da lista desta unidade');
    assert.strictEqual(conf(b1, { k: K + 'x' }).motivo, 'assinatura', 'chave diferente não vale');
    assert.strictEqual(conf(b1.replace(/^./, (c) => (c === 'e' ? 'f' : 'e'))).motivo, 'assinatura', 'bilhete mexido não vale');
    { const [pl, sg] = b1.split('.'); assert.strictEqual(conf(pl + '.' + 'é'.repeat(sg.length)).motivo, 'assinatura', 'assinatura com acento: recusa sem erro'); }
    { // usado e repetido DENTRO da folga de relógio (depois do exp): continua recusado
      const usados = new Map(), ag0 = Date.now();
      const b = t.criarBilhete({ usuario: 'gestor', de: A, para: B, k: K, agora: ag0 });
      assert.strictEqual(t.conferirBilhete(b, { aqui: B, conhecidas: [A], k: K, agora: ag0, usados }).ok, true);
      assert.strictEqual(t.conferirBilhete(b, { aqui: B, conhecidas: [A], k: K, agora: ag0 + t.VALIDADE_MS + 10000, usados }).motivo, 'repetido', 'na folga depois de vencer, o mesmo bilhete não entra de novo');
    }
    { // painel reiniciado: o bilhete já usado continua recusado (a lista fica em data/)
      const b = t.criarBilhete({ usuario: 'gestor', de: A, para: B, k: K });
      assert.strictEqual(t.conferirBilhete(b, { aqui: B, conhecidas: [A], k: K }).ok, true);
      delete require.cache[require.resolve(amb.arq('troca-unidade'))];
      const t2 = amb.req('troca-unidade');
      assert.strictEqual(t2.conferirBilhete(b, { aqui: B, conhecidas: [A], k: K }).motivo, 'repetido', 'depois de reiniciar, o mesmo bilhete não entra de novo');
    }
    assert.strictEqual(require('../../src/painel-base').lerToken('eyJ1IjoidSJ9.' + 'é'.repeat(43)), null, 'o cookie de login com acento também é recusado sem erro');
    assert.strictEqual(conf(b1, { k: '' }).motivo, 'sem-chave');
    assert.throws(() => t.criarBilhete({ usuario: 'x', de: A, para: B, k: 'curta', agora }), /sem chave/);
    assert.ok(t.chaveValida(t.novaChave()) && !t.chaveValida('curta') && !t.chaveValida('com espaço e mais de trinta e dois caracteres'));
  } finally { amb.limpar(); }
});

test('PAI-17 trocar de unidade: o admin vê todas as outras; os outros só as marcadas no cadastro; nada marcado = nenhuma', () => {
  const amb = ambienteIsolado();
  try {
    const t = amb.req('troca-unidade'), usuarios = amb.req('usuarios');
    const lista = [{ nome: 'A', url: A }, { nome: 'B', url: B }, { nome: 'C', url: C }];
    usuarios.criar({ usuario: 'gestor', senha: 'exemplo-1234', telas: ['sofia_conversas'], trocarSenha: false });
    usuarios.criar({ usuario: 'recepcao', senha: 'exemplo-1234', telas: ['sofia_conversas'], trocarSenha: false });
    usuarios.definirUnidades('gestor', [B, 'https://nao-cadastrada.exemplo'], lista.map(u => u.url));
    assert.deepStrictEqual(usuarios.obter('gestor').unidades, [B], 'endereço fora da lista é descartado');
    assert.deepStrictEqual(t.destinos({ usuario: 'gestor' }, lista, A, usuarios.obter).map(u => u.nome), ['B']);
    assert.deepStrictEqual(t.destinos({ usuario: 'recepcao' }, lista, A, usuarios.obter), []);
    assert.deepStrictEqual(t.destinos({ usuario: 'dono', admin: true }, lista, A, usuarios.obter).map(u => u.nome), ['B', 'C']);
    assert.deepStrictEqual(t.destinos({ usuario: 'gestor' }, lista, B, usuarios.obter), [], 'a unidade atual não aparece');
  } finally { amb.limpar(); }
});

const pedir = (porta, metodo, url, cookie, corpo = '', extra = {}) => new Promise((ok) => {
  const req = http.request({ host: '127.0.0.1', port: porta, path: url, method: metodo, timeout: 8000,
    headers: { cookie: cookie || '', 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(corpo), ...extra } },
  (r) => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => ok({ st: r.statusCode, loc: r.headers.location || '', cookie: r.headers['set-cookie'], corpo: b })); });
  req.on('timeout', () => { req.destroy(); ok({ st: 0 }); });
  req.on('error', () => ok({ st: 0 }));
  req.end(corpo);
});
const ck = (r) => String(((r && r.cookie) || [])[0] || '').split(';')[0];

test('PAI-17 painel: menu e tela só com as unidades liberadas; a outra unidade entra sem senha só com bilhete válido e com o usuário liberado nos dois lados', { timeout: 60000 }, async () => {
  const amb = ambienteIsolado();
  const porta = await portaLivre();
  const AQUI = `http://127.0.0.1:${porta}`;
  let painel;
  try {
    fs.writeFileSync(path.join(amb.exp, '.env'), `PAINEL_PORT=${porta}\nPAINEL_HOST=127.0.0.1\nPAINEL_USER=dono\nPAINEL_SENHA=senha-do-teste-123\nSOFIA_DIR=${amb.sofia}\nREDE_CHAVE=${K}\n`);
    amb.gravarData('unidades-rede.json', [{ nome: 'Aqui', url: AQUI }, { nome: 'Asa Norte 2', url: B }, { nome: 'Outra rede', url: C }]);
    const usuarios = amb.req('usuarios');
    usuarios.criar({ usuario: 'gestor', senha: 'exemplo-1234', telas: ['sofia_conversas'], trocarSenha: false });
    usuarios.criar({ usuario: 'recepcao', senha: 'exemplo-1234', telas: ['sofia_conversas'], trocarSenha: false });
    usuarios.criar({ usuario: 'nova', senha: 'exemplo-1234', telas: ['sofia_conversas'] }); // ainda vai criar a senha (PAI-12)
    usuarios.definirUnidades('nova', [B], [AQUI, B, C]);
    usuarios.criar({ usuario: 'gerente', senha: 'exemplo-1234', telas: [], admin: true, trocarSenha: false });
    usuarios.definirUnidades('gestor', [B], [AQUI, B, C]);
    usuarios.criar({ usuario: 'soaqui', senha: 'exemplo-1234', telas: ['sofia_conversas'], trocarSenha: false });
    usuarios.definirUnidades('soaqui', [AQUI], [AQUI, B, C]);
    const env = { ...process.env }; for (const k of ['PAINEL_DEMO', 'PAINEL_PORT', 'PAINEL_USER', 'PAINEL_SENHA', 'SOFIA_DIR', 'REDE_CHAVE']) delete env[k];
    painel = spawn(process.execPath, ['-r', path.resolve(__dirname, '..', 'bloqueios.js'), 'src/painel-mensagens.js'], { cwd: amb.exp, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = ''; painel.stdout.on('data', d => { log += d; }); painel.stderr.on('data', d => { log += d; });
    for (let i = 0; i < 60; i++) { const r = await pedir(porta, 'GET', '/login'); if (r.st) break; await new Promise(r => setTimeout(r, 300)); }
    const lista = await pedir(porta, 'GET', '/unidades');
    assert.ok(lista.corpo.includes('Asa Norte 2'), 'a lista de unidades não foi lida:\n' + log.slice(-800));

    const gestor = ck(await pedir(porta, 'POST', '/login', '', 'usuario=gestor&senha=exemplo-1234'));
    const recepcao = ck(await pedir(porta, 'POST', '/login', '', 'usuario=recepcao&senha=exemplo-1234'));
    const conv = await pedir(porta, 'GET', '/sofia?view=conversas', gestor);
    assert.ok(conv.corpo.includes('/trocar-unidade'), 'o gestor com unidade liberada vê o botão');
    assert.ok(!(await pedir(porta, 'GET', '/sofia?view=conversas', recepcao)).corpo.includes('/trocar-unidade'), 'sem unidade liberada, sem botão');
    const soaqui = ck(await pedir(porta, 'POST', '/login', '', 'usuario=soaqui&senha=exemplo-1234'));
    assert.ok(!(await pedir(porta, 'GET', '/sofia?view=conversas', soaqui)).corpo.includes('/trocar-unidade'), 'só a própria unidade marcada: sem botão');
    const tela = await pedir(porta, 'GET', '/trocar-unidade', gestor);
    assert.strictEqual(tela.st, 200);
    assert.ok(tela.corpo.includes('Asa Norte 2') && !tela.corpo.includes('Outra rede'), 'só a unidade liberada aparece');
    assert.strictEqual((await pedir(porta, 'GET', '/trocar-unidade', recepcao)).st, 403);
    assert.strictEqual((await pedir(porta, 'POST', '/trocar-unidade/ir', gestor, 'url=' + encodeURIComponent(C))).st, 403, 'não vai para unidade não liberada');
    const ir = await pedir(porta, 'POST', '/trocar-unidade/ir', gestor, 'url=' + encodeURIComponent(B));
    assert.strictEqual(ir.st, 200);
    const bil = /name="t" value="([^"]+)"/.exec(ir.corpo)[1];
    // o login principal daqui sai com a marca de dono; os outros não
    const dono = ck(await pedir(porta, 'POST', '/login', '', 'usuario=dono&senha=senha-do-teste-123'));
    const irD = await pedir(porta, 'POST', '/trocar-unidade/ir', dono, 'url=' + encodeURIComponent(B));
    const bilD = /name="t" value="([^"]+)"/.exec(irD.corpo)[1];
    assert.strictEqual(amb.req('troca-unidade').conferirBilhete(bilD, { aqui: B, conhecidas: [AQUI], k: K, usados: new Map() }).dono, true, 'o dono sai marcado');
    assert.strictEqual(amb.req('troca-unidade').conferirBilhete(bil, { aqui: B, conhecidas: [AQUI], k: K, usados: new Map() }).dono, false, 'os outros não');
    // o bilhete sai em nome do endereço do login: trocar o Host do pedido não faz o bilhete sair "de" outra unidade
    assert.strictEqual((await pedir(porta, 'POST', '/trocar-unidade/ir', gestor, 'url=' + encodeURIComponent(B), { host: 'estranha.exemplo' })).st, 403, 'Host trocado: não gera bilhete em nome de outra unidade');
    assert.ok(ir.corpo.includes(`action="${B}/entrar-rede"`));
    const t = amb.req('troca-unidade');
    assert.strictEqual(t.conferirBilhete(bil, { aqui: B, conhecidas: [AQUI], k: K, usados: new Map() }).usuario, 'gestor', 'o bilhete gerado aqui vale na outra unidade');

    // Chegando de outra unidade da lista (B) com bilhete para esta (AQUI).
    const entrar = (b) => pedir(porta, 'POST', '/entrar-rede', '', 't=' + encodeURIComponent(b));
    const b1 = t.criarBilhete({ usuario: 'gestor', de: B, para: AQUI, k: K });
    const e1 = await entrar(b1);
    assert.strictEqual(e1.st, 303); assert.ok(/^sf_sess=./.test(ck(e1)), 'entrou sem senha'); assert.ok(!/login/.test(e1.loc));
    assert.strictEqual((await pedir(porta, 'GET', '/sofia?view=conversas', ck(e1))).st, 200, 'com as permissões de AQUI');
    assert.ok(/\/login\?e=rede/.test((await entrar(b1)).loc), 'o mesmo bilhete não entra de novo');
    // voltar/recarregar a página de troca reenvia o bilhete: não trava o login da loja pelo IP
    for (let i = 0; i < 11; i++) await entrar(b1);
    assert.ok(!/e=limite/.test((await pedir(porta, 'POST', '/login', '', 'usuario=gestor&senha=exemplo-1234')).loc || ''), 'bilhete repetido não bloqueia o login');
    assert.ok(/\/login\?e=rede/.test((await entrar(t.criarBilhete({ usuario: 'naoexiste', de: B, para: AQUI, k: K }))).loc), 'usuário que não existe aqui não entra');
    // liberado nos DOIS lados (decisão do dono, 18/12/2026): o "recepcao" daqui não pode trocar para B → é outra pessoa
    assert.ok(/\/login\?e=rede/.test((await entrar(t.criarBilhete({ usuario: 'recepcao', de: B, para: AQUI, k: K }))).loc), 'mesmo nome, mas aqui não está liberado para B: não entra');
    assert.ok(/\/login\?e=rede/.test((await entrar(t.criarBilhete({ usuario: 'soaqui', de: B, para: AQUI, k: K }))).loc), 'liberado só para outra unidade: não entra');
    // recusa por configuração não trava o login com senha da loja (10 recusas seguidas)
    for (let i = 0; i < 11; i++) await entrar(t.criarBilhete({ usuario: 'recepcao', de: B, para: AQUI, k: K }));
    assert.ok(!/e=limite/.test((await pedir(porta, 'POST', '/login', '', 'usuario=recepcao&senha=exemplo-1234')).loc || ''), 'recusas de configuração não bloqueiam o login');
    assert.ok(/\/login\?e=rede/.test((await entrar(t.criarBilhete({ usuario: 'gerente', admin: false, de: B, para: AQUI, k: K }))).loc), 'admin daqui não abre para quem não veio como admin');
    const ger = await entrar(t.criarBilhete({ usuario: 'gerente', admin: true, de: B, para: AQUI, k: K }));
    assert.strictEqual((await pedir(porta, 'GET', '/perfis', ck(ger))).st, 200, 'admin que veio como admin entra como admin');
    assert.ok(/\/login\?e=rede/.test((await entrar(t.criarBilhete({ usuario: 'gestor', de: 'https://estranha.exemplo', para: AQUI, k: K }))).loc), 'origem fora da lista não entra');
    assert.ok(/\/login\?e=rede/.test((await entrar(t.criarBilhete({ usuario: 'gestor', de: B, para: AQUI, k: K + 'x' }))).loc), 'chave diferente não entra');
    assert.ok(/\/login\?e=rede/.test((await entrar(t.criarBilhete({ usuario: 'dono', admin: false, de: B, para: AQUI, k: K }))).loc), 'admin só entra como admin se veio como admin');
    const nova = await entrar(t.criarBilhete({ usuario: 'nova', de: B, para: AQUI, k: K }));
    assert.strictEqual(nova.loc, '/login'); assert.ok(!ck(nova), 'quem ainda vai criar a senha passa pelo login');
    // um admin criado em B com o mesmo nome do login principal daqui não vira o dono daqui
    assert.ok(/\/login\?e=rede/.test((await entrar(t.criarBilhete({ usuario: 'dono', admin: true, de: B, para: AQUI, k: K }))).loc), 'admin com o nome do login principal, sem ser o login principal de lá: não entra');
    const adm = await entrar(t.criarBilhete({ usuario: 'dono', admin: true, dono: true, de: B, para: AQUI, k: K }));
    assert.strictEqual((await pedir(porta, 'GET', '/perfis', ck(adm))).st, 200, 'admin entra como admin');
  } finally { if (painel) painel.kill(); amb.limpar(); }
});
