/**
 * sofia-unidades.js — SOF-21: UMA SoFIA (um número) atendendo DUAS ou mais lojas.
 * Fonte única: a SoFIA (ChatBot/sofia.ts) e o painel usam este arquivo.
 *
 * Liga só com o arquivo sofia-unidades.json no SOFIA_DIR com 2+ unidades válidas; sem
 * ele (todas as lojas de hoje) nada muda.
 *
 *   { "desde": 1765000000000,   (quando a SoFIA passou a atender as duas — o instalador grava)
 *     "unidades": [
 *       { "id": "an1", "nome": "Asa Norte 1", "principal": true, "tag": "Asa Norte 1", "recepcao": "5561..." },
 *       { "id": "an2", "nome": "Asa Norte 2", "pasta": "/root/slimfit-an2", "tag": "Asa Norte 2", "recepcao": "5561...",
 *         "midias": { "grade_imagem": "...", "grade_link": "...", "precos_imagem": "...", "precos_link": "..." } } ] }
 *
 * principal = a loja onde a SoFIA roda: usa o .env de sempre (SOFIA_BOOK_URL, SOFIA_TOKEN),
 * as mídias e a recepção da própria configuração. As outras dizem a "pasta" da instalação
 * delas (onde ficam Experimental/ e ChatBot/): o endereço do formulário e o token vêm do
 * ChatBot/.env DELA (o segredo não é copiado para cá) e a antecedência do Experimental/data dela.
 */
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const NOME_ARQ = 'sofia-unidades.json';
const arquivo = (dir) => path.join(dir || process.env.SOFIA_DIR || process.cwd(), NOME_ARQ);

// Mídia de uma loja (a SoFIA ENVIA o arquivo para a lead): link só http(s); imagem só
// http(s) ou um arquivo de imagem DENTRO da pasta da SoFIA — nunca outro arquivo do servidor.
function midiaSegura(k, v, dirSofia) {
  const s = String(v || '').trim();
  if (!s || /[\r\n]/.test(s)) return '';
  if (/^https?:\/\/\S+$/i.test(s)) return s;
  if (/_link$/.test(k)) return '';
  const base = path.resolve(dirSofia || process.env.SOFIA_DIR || process.cwd());
  const abs = path.resolve(s);
  return path.isAbsolute(s) && abs.startsWith(base + path.sep) && /\.(png|jpe?g|webp|gif)$/i.test(abs) ? abs : '';
}
// A principal é a PRIMEIRA marcada no arquivo — duas marcadas (edição à mão) não viram duas
// principais (as duas rodariam o follow-up e as regras da SoFIA inteira).
function idDaPrincipal(lista) {
  const p = (Array.isArray(lista) ? lista : []).find((u) => u && u.principal && normNome(u.id)); // arquivo editado à mão pode vir sem lista
  return p ? normNome(p.id).replace(/ /g, '') : '';
}
// Normalização das etiquetas igual à da SoFIA (chaveTag em sofia.ts): sem acento, sem a
// numeração de ordenação ("0. ", "FX-2. "), só letras/números, singular = plural.
function chaveTag(v) {
  return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/^\s*[a-z]{0,3}[-\s]?\d+[.)\-]\s*/, '').replace(/[^a-z0-9]+/g, '').replace(/s$/, '');
}
function envDe(arq) { try { return dotenv.parse(fs.readFileSync(arq)); } catch (_) { return {}; } }
function normNome(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
const soDig = (s) => String(s || '').replace(/\D/g, '');

/**
 * Lê o arquivo a cada uso (mudança vale sem reiniciar). Menos de 2 unidades válidas → [].
 * opc: { arq, env (o .env da SoFIA principal), raizPrincipal (pasta da instalação principal) }
 */
function lerUnidades(opc = {}) {
  const arq = opc.arq || arquivo();
  const env = opc.env || process.env;
  let bruto;
  try { bruto = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (_) { return []; }
  const lista = Array.isArray(bruto && bruto.unidades) ? bruto.unidades : [];
  const idPrincipal = idDaPrincipal(lista);
  const out = [], ids = new Set();
  for (const u of lista) {
    const id = normNome(u && u.id).replace(/ /g, '');
    const nome = String((u && u.nome) || '').trim().slice(0, 40);
    if (!id || !nome || ids.has(id)) continue;
    const principal = id === idPrincipal; // só UMA principal (a primeira marcada no arquivo)
    let pasta = '', bookUrl = '', token = '', slotsUrl = '';
    if (principal) {
      pasta = opc.raizPrincipal || path.resolve(__dirname, '..', '..'); // a instalação deste código (não depende de onde o pm2 subiu)
      bookUrl = String(env.SOFIA_BOOK_URL || ''); token = String(env.SOFIA_TOKEN || ''); slotsUrl = String(env.SOFIA_SLOTS_URL || '');
    } else {
      pasta = String((u && u.pasta) || '').trim();
      if (!pasta || !path.isAbsolute(pasta)) continue;
      const e = envDe(path.join(pasta, 'ChatBot', '.env'));
      bookUrl = String(e.SOFIA_BOOK_URL || ''); token = String(e.SOFIA_TOKEN || ''); slotsUrl = String(e.SOFIA_SLOTS_URL || '');
    }
    if (!bookUrl) continue;
    if (!slotsUrl) slotsUrl = bookUrl.replace(/\/api\/book-sofia\/?$/, '/api/slots');
    const m = (u && typeof u.midias === 'object' && u.midias) || {};
    const midias = {};
    for (const k of ['grade_imagem', 'grade_link', 'precos_imagem', 'precos_link']) { const v = midiaSegura(k, m[k], path.dirname(arq)); if (v) midias[k] = v; }
    ids.add(id);
    out.push({ id, nome, principal, bookUrl, slotsUrl, token, recepcao: soDig(u && u.recepcao), tag: String((u && u.tag) || nome).trim(), pasta, expDir: path.join(pasta, 'Experimental'), midias });
  }
  if (out.length < 2) return [];
  if (!out.some((u) => u.principal)) return []; // sem a principal não dá para saber onde a SoFIA roda
  return out;
}

/** SOF-21: a tabela de preços é a mesma nas lojas (marcado em 🏬 Unidades) → a SoFIA manda a tabela
 *  sem perguntar a unidade. Só liga com o campo marcado; sem ele, cada loja tem a sua. */
function precosIguais(opc = {}) {
  try { return (JSON.parse(fs.readFileSync(opc.arq || arquivo(opc.dir), 'utf8')) || {}).precosIguais === true; } catch (_) { return false; }
}

/** As pastas das OUTRAS lojas (não a principal), só pelo arquivo de unidades — sem exigir o
 *  .env de agendamento de cada uma. A fila de cobrança de uma loja é lida mesmo quando o
 *  agendamento dela está fora do ar (senão a fila acumulava calada e saía tudo dias depois). */
function pastasDasOutras(opc = {}) {
  let bruto;
  try { bruto = JSON.parse(fs.readFileSync(opc.arq || arquivo(), 'utf8')); } catch (_) { return []; }
  const lista = Array.isArray(bruto && bruto.unidades) ? bruto.unidades : [];
  const idPrincipal = idDaPrincipal(lista), out = [], vistos = new Set();
  for (const u of lista) {
    const id = normNome(u && u.id).replace(/ /g, '');
    const pasta = String((u && u.pasta) || '').trim();
    if (!id || id === idPrincipal || vistos.has(id) || !pasta || !path.isAbsolute(pasta)) continue;
    vistos.add(id);
    out.push({ id, nome: String((u && u.nome) || id).trim().slice(0, 40), pasta, expDir: path.join(pasta, 'Experimental') });
  }
  return out;
}

/** Acha a unidade pelo id, nome ou etiqueta ("asa norte 2", "Asa Norte 2", "an2"). */
function acharUnidade(nome, lista) {
  const n = normNome(nome);
  if (!n || !lista) return null;
  const sem = n.replace(/ /g, '');
  return lista.find((u) => u.id === sem)
    || lista.find((u) => normNome(u.nome) === n)
    || lista.find((u) => normNome(u.tag) === n)
    || (() => { const c = lista.filter((u) => normNome(u.nome).includes(n) || n.includes(normNome(u.nome))); return c.length === 1 ? c[0] : null; })();
}

/** Sem o token (vai para a tela/log). */
function semSegredo(u) { if (!u) return u; const { token, ...resto } = u; return { ...resto, temToken: !!token }; }

// ── Lado do painel e do robô de cada loja ────────────────────────────────────
// A loja que não é a principal aponta SOFIA_DIR (e CONTATOS_DIR) para os da principal e
// diz qual é ela em SOFIA_UNIDADE (no Experimental/.env). Sem o arquivo de unidades →
// { compartilhada: false, principal: true } e tudo funciona como sempre.
function modoPainel(opc = {}) {
  const sem0 = { compartilhada: false, principal: true, minha: '', unidade: null, lista: [], desde: 0 };
  // A loja que lê os contatos da principal (CONTATOS_DIR no .env: só a 2ª loja tem) nunca vira a
  // principal por falta do arquivo de unidades (apagado, estragado, junção pela metade): fica sem
  // tratar nada — senão pegaria os agendamentos da principal e marcaria no formulário dela.
  const outraLoja = String(opc.contatosDir !== undefined ? opc.contatosDir : (process.env.CONTATOS_DIR || '')).trim();
  const pedida0 = normNome(opc.minha !== undefined ? opc.minha : process.env.SOFIA_UNIDADE).replace(/ /g, '');
  const sem = outraLoja && pedida0 ? { compartilhada: true, principal: false, minha: pedida0, unidade: null, lista: [], desde: 0 } : sem0;
  let bruto;
  try { bruto = JSON.parse(fs.readFileSync(arquivo(opc.dir), 'utf8')); } catch (_) { return sem; }
  const lista = (Array.isArray(bruto && bruto.unidades) ? bruto.unidades : [])
    .map((u) => ({ id: normNome(u && u.id).replace(/ /g, ''), nome: String((u && u.nome) || '').trim().slice(0, 40), principal: false, tag: String((u && (u.tag || u.nome)) || '').trim(), recepcao: soDig(u && u.recepcao) }))
    .filter((u) => u.id && u.nome);
  const idP = idDaPrincipal(bruto && bruto.unidades);
  for (const u of lista) u.principal = u.id === idP;
  if (lista.length < 2 || !lista.some((u) => u.principal)) return sem;
  const pedida = normNome(opc.minha !== undefined ? opc.minha : process.env.SOFIA_UNIDADE).replace(/ /g, '');
  // Sem SOFIA_UNIDADE = a loja principal (a que já existia; a outra é instalada com ela).
  const unidade = pedida ? (lista.find((u) => u.id === pedida) || null) : lista.find((u) => u.principal);
  // desde: quando a SoFIA passou a ser das duas (o histórico de antes conta só na principal).
  // Arquivo feito à mão sem "desde": a data do arquivo — com 0, a principal perderia todo o histórico.
  let desde = Number(bruto.desde) || 0;
  if (!desde) { try { desde = Math.floor(fs.statSync(arquivo(opc.dir)).mtimeMs); } catch (_) {} }
  return { compartilhada: true, principal: !!(unidade && unidade.principal), minha: unidade ? unidade.id : pedida, unidade, lista, desde };
}

/** O contato é desta loja? Pela etiqueta da unidade; sem nenhuma, fica com a principal. */
function daLoja(tags, modo = modoPainel()) {
  if (!modo.compartilhada) return true;
  const t = new Set((tags || []).map(normNome));
  const minhas = modo.lista.filter((u) => t.has(normNome(u.tag)));
  if (!minhas.length) return modo.principal;
  return !!modo.unidade && minhas.some((u) => u.id === modo.unidade.id);
}

/** O evento (agendamento, pedido) é desta loja? Pela unidade gravada; sem ela, da principal. */
// estrito (pedido de AGENDAMENTO): loja desconhecida não vai para ninguém — marcar no
// formulário da principal seria marcar na loja errada (a SoFIA devolve o erro ao painel).
function eventoDaLoja(unidade, modo = modoPainel(), { estrito = false } = {}) {
  const u = normNome(unidade).replace(/ /g, '');
  if (!modo.compartilhada) {
    // Sem o arquivo de unidades (loja de hoje, ou arquivo sumido/estragado depois de ligar as
    // duas): o evento que diz OUTRA loja (diferente da SOFIA_UNIDADE deste painel) não é daqui —
    // senão a principal marcaria no formulário dela o pedido do painel da outra loja.
    const minha = normNome(modo.minha || process.env.SOFIA_UNIDADE).replace(/ /g, '');
    return !u || !minha || u === minha;
  }
  if (!u) return modo.principal;
  if (!modo.lista.some((x) => x.id === u)) return estrito ? false : modo.principal;
  return u === modo.minha;
}

/**
 * SOF-21: para quem vai um aviso automático de etiqueta (a configuração das etiquetas é
 * dividida, com UM número por etiqueta). Com duas lojas, vai para a recepção da loja do
 * evento (agendamento) ou, sem ela, da etiqueta de loja do contato; sem loja nenhuma, o
 * número configurado (o da principal). Loja que não é a principal e está sem recepção
 * cadastrada → '' (não avisa a outra loja).
 */
function destinoAviso({ numero, tags, unidadeId } = {}, modo = modoPainel()) {
  const n = soDig(numero);
  if (!modo.compartilhada || !n) return n;
  const id = normNome(unidadeId).replace(/ /g, '');
  let u = id ? modo.lista.find((x) => x.id === id) || null : null;
  if (!u) {
    const t = new Set((tags || []).map(normNome));
    const c = modo.lista.filter((x) => t.has(normNome(x.tag)));
    if (c.length === 1) u = c[0];
  }
  // a principal segue com o número escolhido em cada etiqueta (ex.: o gerente); só a outra loja
  // troca para a recepção dela (a configuração das etiquetas é uma só, a da principal)
  if (!u || u.principal) return n;
  return u.recepcao || '';
}

/**
 * SOF-21: de que loja é esta ALUNA (contrato ativo), procurando o telefone no Fitily de
 * cada loja (a chave do Experimental/.env de cada uma; só leitura, /contacts).
 * Devolve as lojas onde ela é aluna — [] se em nenhuma ou se não deu para ler.
 */
async function lojasDaAlunaNoFitily(telefone, lista, contatoFn) {
  const tel = soDig(telefone);
  if (!tel || !Array.isArray(lista)) return [];
  const ler = contatoFn || ((t, opc) => require('./fitily-api').contato(t, opc));
  const out = [];
  for (const u of lista) {
    const arqEnv = path.join(u.expDir, '.env');
    // sem a chave DESTA loja no .env dela, não consulta (nunca com a chave de outra loja)
    if (!contatoFn) { let k = ''; try { k = require('./env-arquivo').ler('FITILY_API_KEY', arqEnv); } catch (_) {} if (!k) continue; }
    try {
      const c = await ler(tel, { arq: arqEnv, tentativas: 1, timeoutMs: 8000 });
      if (c && c.kind === 'aluna') out.push(u);
    } catch (_) { /* sem chave / fora do ar: essa loja não conta */ }
  }
  return out;
}

/**
 * Edição pelo painel (SoFIA → Configuração → Unidades, só admin): nome, etiqueta, WhatsApp
 * da recepção e, nas lojas que não são a principal, as imagens/links da grade e dos preços.
 * A pasta e quem é a principal não mudam aqui (são da instalação). → { ok } | { ok:false, erro, campo }
 */
function salvarEdicao(edicao, opc = {}) {
  const arq = arquivo(opc.dir);
  let atual;
  try { atual = JSON.parse(fs.readFileSync(arq, 'utf8')) || {}; } catch (_) { return { ok: false, erro: 'Esta SoFIA não atende mais de uma loja.' }; }
  const lista = (Array.isArray(atual.unidades) ? atual.unidades : []).filter((u) => u && typeof u === 'object');
  const idP = idDaPrincipal(lista);
  for (const u of lista) {
    const id = normNome(u && u.id).replace(/ /g, '');
    const e = (edicao || {})[id];
    if (!e) continue;
    const nome = String(e.nome || '').trim();
    if (!nome || nome.length > 40 || /[\r\n]/.test(nome)) return { ok: false, erro: 'Nome da unidade: de 1 a 40 letras.', campo: `un_${id}_nome` };
    const rec = soDig(e.recepcao);
    if (rec && (rec.length < 10 || rec.length > 13)) return { ok: false, erro: `WhatsApp da recepção de ${nome}: só números, com DDD.`, campo: `un_${id}_recepcao` };
    if (!rec && id !== idP) return { ok: false, erro: `WhatsApp da recepção de ${nome}: obrigatório (os avisos desta loja nunca vão para a recepção da outra).`, campo: `un_${id}_recepcao` };
    u.nome = nome;
    u.tag = String(e.tag || '').trim().slice(0, 60) || nome;
    u.recepcao = rec;
    if (id !== idP) {
      const m = {};
      for (const k of ['grade_imagem', 'grade_link', 'precos_imagem', 'precos_link']) {
        const bruto = String(e[k] || '').trim();
        if (!bruto) continue;
        const v = midiaSegura(k, bruto.slice(0, 500), path.dirname(arq));
        if (!v) return { ok: false, erro: /_link$/.test(k) ? `${nome}: o link precisa começar com https://` : `${nome}: a imagem precisa ser um endereço https:// ou uma imagem (.png, .jpg, .webp) dentro da pasta da SoFIA.`, campo: `un_${id}_${k}` };
        m[k] = v;
      }
      u.midias = m;
    }
  }
  // nomes e etiquetas não podem repetir entre as lojas (etiqueta igual = todo contato seria das duas)
  const vistos = { nome: new Map(), tag: new Map() };
  for (const u of lista) {
    const id = normNome(u && u.id).replace(/ /g, '');
    const kn = normNome(u.nome), kt = chaveTag(u.tag || u.nome);
    if (!kt) return { ok: false, erro: `Etiqueta de ${u.nome}: use letras (ex.: o nome da loja).`, campo: `un_${id}_tag` };
    if (vistos.nome.has(kn)) return { ok: false, erro: `Duas unidades com o nome "${u.nome}". Use nomes diferentes.`, campo: `un_${id}_nome` };
    if (vistos.tag.has(kt)) return { ok: false, erro: `As unidades ${vistos.tag.get(kt)} e ${u.nome} estão com a mesma etiqueta. Cada loja precisa da sua.`, campo: `un_${id}_tag` };
    vistos.nome.set(kn, u.nome); vistos.tag.set(kt, u.nome);
  }
  // guarda o "desde" se o arquivo veio sem ele (feito à mão): a data do arquivo antes desta gravação
  let desde = Number(atual.desde) || 0;
  if (!desde) { try { desde = Math.floor(fs.statSync(arq).mtimeMs); } catch (_) { desde = Date.now(); } }
  const iguais = opc.precosIguais === undefined ? {} : { precosIguais: !!opc.precosIguais }; // não veio na tela: fica como está
  fs.writeFileSync(arq + '.tmp', JSON.stringify({ ...atual, ...iguais, desde, unidades: lista }, null, 2));
  fs.renameSync(arq + '.tmp', arq);
  return { ok: true };
}
/**
 * Mídias (imagem/link da grade e dos preços) da loja `id` que não é a principal: o painel
 * DESSA loja grava aqui o que anexou ou colou — nunca nas da SoFIA principal (as duas
 * lojas usam a mesma pasta da SoFIA). Valor que não passa em midiaSegura é ignorado.
 */
function salvarMidiasDa(id, midias, opc = {}) {
  const arq = arquivo(opc.dir);
  let atual;
  try { atual = JSON.parse(fs.readFileSync(arq, 'utf8')) || {}; } catch (_) { throw new Error('Esta SoFIA não atende mais de uma loja.'); }
  const lista = (Array.isArray(atual.unidades) ? atual.unidades : []).filter((u) => u && typeof u === 'object');
  const alvo = normNome(id).replace(/ /g, '');
  const u = lista.find((x) => normNome(x.id).replace(/ /g, '') === alvo);
  if (!u || alvo === idDaPrincipal(lista)) throw new Error('Loja não encontrada entre as unidades da SoFIA.');
  const m = {};
  for (const k of ['grade_imagem', 'grade_link', 'precos_imagem', 'precos_link']) {
    const v = midiaSegura(k, String((midias || {})[k] || '').trim().slice(0, 500), path.dirname(arq));
    if (v) m[k] = v;
  }
  u.midias = m;
  fs.writeFileSync(arq + '.tmp', JSON.stringify({ ...atual, unidades: lista }, null, 2));
  fs.renameSync(arq + '.tmp', arq);
  return m;
}
/** O que vai para a tela de edição (sem token, sem segredo). */
function paraEdicao(opc = {}) {
  let bruto; try { bruto = JSON.parse(fs.readFileSync(arquivo(opc.dir), 'utf8')) || {}; } catch (_) { return []; }
  const idP = idDaPrincipal(bruto.unidades);
  return (Array.isArray(bruto.unidades) ? bruto.unidades : []).filter((u) => u && u.id && u.nome)
    .map((u) => ({ id: normNome(u.id).replace(/ /g, ''), nome: String(u.nome), tag: String(u.tag || u.nome), recepcao: soDig(u.recepcao), principal: normNome(u.id).replace(/ /g, '') === idP, pasta: String(u.pasta || ''), midias: (u.midias && typeof u.midias === 'object') ? u.midias : {} }));
}

module.exports = { chaveTag, idDaPrincipal, midiaSegura, NOME_ARQ, arquivo, lerUnidades, precosIguais, pastasDasOutras, acharUnidade, normNome, semSegredo, modoPainel, daLoja, eventoDaLoja, destinoAviso, lojasDaAlunaNoFitily, salvarEdicao, salvarMidiasDa, paraEdicao };
