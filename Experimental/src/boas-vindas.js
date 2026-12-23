/**
 * BOAS-VINDAS e INDICAÇÃO (WhatsApp → Configuração → 🎉 Alunas novas).
 *
 * Fonte: a leitura diária das alunas ativas no EVO (data/alunas-ativas-historico.json,
 * 05:25) — para cada aluna: os contratos (cs) e os períodos em que ficou ativa (iv,
 * contratos emendados viram um período só — mesma regra de Indicadores → Alunas ativas).
 *
 * Boas-vindas (job boasVindas): contrato que COMEÇOU nos últimos 3 dias:
 *   - "nova"      → o período começou com este contrato e ela nunca teve outro;
 *   - "retorno"   → o período começou com este contrato, mas ela já teve outro antes;
 *   - "renovacao" → o contrato emendou num período que já vinha (renovou).
 *   Cada tipo tem a sua mensagem (editável) e pode ser ligado/desligado no card.
 *   {assinatura} = "✍️ … assine aqui: <link>" se o contrato ainda não foi assinado
 *   (link do EVO), ou vazio; {link} = só o link. Só vale DAQUI PRA FRENTE (contratos
 *   a partir da 1ª execução). (Quem fechou no dia já aparece no Resumo do dia,
 *   bloco "Fechou contrato" — não há aviso separado para a equipe.)
 *
 * Indicação (job indicacao30): 30 dias depois do contrato novo, se ela continua ativa —
 *   convite para trazer uma amiga. Aluna nova → indicacao_30d; quem já foi aluna (voltou
 *   ou renovou) → indicacao_30d_ja_aluna, que começa desligada (indicacaoJaAluna). Uma vez
 *   por contrato (ALU-04).
 *
 *   data/boas-vindas-cfg.json → { nova, retorno, renovacao, desde }
 *   data/boas-vindas.json     → { feitos: { "<id>|<início>": {...} }, indicacao: { ... } }
 */
const fs = require('fs');
const path = require('path');
const mensagens = require('./mensagens');

const DATA = path.resolve(__dirname, '..', 'data');
const ATIVAS = path.join(DATA, 'alunas-ativas-historico.json');
const CFG = path.join(DATA, 'boas-vindas-cfg.json');
const REG = path.join(DATA, 'boas-vindas.json');
const JANELA_DIAS = 3;       // contrato que começou há até 3 dias
const IND_DE = 30, IND_ATE = 33;
const MAX_POR_VEZ = 40;
const CONTEXTO = { nova: 'Boas-vindas — aluna nova', retorno: 'Boas-vindas — voltou', renovacao: 'Boas-vindas — renovação', indicacao: 'Indicação (30 dias)' };
const MSG = { nova: 'boasvindas_nova', retorno: 'boasvindas_retorno', renovacao: 'boasvindas_renovacao' };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const { hojeSP } = require('./relogio'); // fonte única do "hoje" (fixável em teste)
const somaDias = (dia, n) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function lerJson(f, padrao) { try { const o = JSON.parse(fs.readFileSync(f, 'utf8')); return (o && typeof o === 'object') ? o : padrao; } catch (_) { return padrao; } }
function gravarJson(f, o) { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(o, null, 2)); fs.renameSync(f + '.tmp', f); }
const primeiro = (n) => { const p = String(n || '').trim().split(/\s+/)[0] || ''; return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : ''; };
const bonito = (n) => String(n || '').toLowerCase().replace(/(^|\s)(\S)/g, (x, a, b) => a + b.toUpperCase()).replace(/\b(Da|De|Do|Das|Dos|E)\b/g, (x) => x.toLowerCase());

function lerCfg() {
  const o = lerJson(CFG, {});
  return { nova: o.nova !== false, retorno: o.retorno !== false, renovacao: o.renovacao !== false, desde: /^\d{4}-\d{2}-\d{2}$/.test(o.desde || '') ? o.desde : '' };
}
function salvarCfg(v) { const c = Object.assign(lerCfg(), v || {}); gravarJson(CFG, c); return c; }
// Grava só o que mudou, sobre o arquivo de agora: o "Não enviar" marcado no painel com o job rodando não se perde.
function anotar(parte, chave, valor) { const r = lerReg(); r[parte][chave] = valor; gravarJson(REG, r); }
function lerReg() { const o = lerJson(REG, {}); return { feitos: o.feitos || {}, indicacao: o.indicacao || {} }; }

// Telefone: Contatos (pelo código do EVO) → celular do cadastro guardado na leitura.
function resolvedorTel() {
  let contatos = {}; try { contatos = require('./contatos').carregar() || {}; } catch (_) {}
  const porId = new Map();
  for (const tel in contatos) { const c = contatos[tel]; if (c && c.idEvo) porId.set(String(c.idEvo), tel); }
  return (id, p) => porId.get(String(id)) || String((p && p.tel) || '').replace(/\D/g, '');
}

// Entradas recentes (boas-vindas). Não chama o EVO — o painel usa como prévia.
function entradas({ hoje = hojeSP(), cfg = lerCfg(), reg = lerReg(), foto = null } = {}) {
  const h = foto || lerJson(ATIVAS, {}); // foto: o ensaio do Fitily passa a dele (FIT-07)
  const ids = new Set(((h.ultimo || {}).ids || []).map(String));
  const pes = h.pessoas || {};
  const tel = resolvedorTel();
  // Ainda não rodou: a 1ª execução vale a partir de ONTEM — a prévia mostra o mesmo.
  const inicio = cfg.desde || somaDias(hoje, -1);
  const de = inicio > somaDias(hoje, -JANELA_DIAS) ? inicio : somaDias(hoje, -JANELA_DIAS);
  const out = [];
  for (const id of ids) {
    const p = pes[id]; if (!p) continue;
    const cs = Array.isArray(p.cs) ? p.cs : [], iv = Array.isArray(p.iv) ? p.iv : [];
    const recentes = cs.filter(c => c && c[0] >= de && c[0] <= hoje);
    if (!recentes.length) continue;
    const c = recentes[recentes.length - 1];
    const ini = c[0];
    const idxPer = iv.findIndex(pr => pr[0] <= ini && ini <= pr[1]);
    const per = iv[idxPer];
    const tipo = !per ? 'nova' : (per[0] < ini ? 'renovacao' : (idxPer > 0 ? 'retorno' : 'nova'));
    const item = { id, nome: bonito(p.n || ''), plano: c[2] || '', inicio: ini, tipo, telefone: tel(id, p), motivo: '' };
    item.chave = `${id}|${ini}`;
    const f = reg.feitos[item.chave];
    if (f && f.excluida) { item.motivo = `marcada para não receber${f.por ? ' por ' + f.por : ''}`; item.excluida = true; }
    else if (f) item.motivo = 'já recebeu';
    else if (!cfg[tipo]) item.motivo = `${tipo === 'renovacao' ? 'renovação' : tipo === 'retorno' ? 'ex-aluna voltando' : 'aluna nova'}: desligado no card`;
    else if (!item.telefone) item.motivo = 'sem telefone ainda (a leitura de amanhã tenta de novo)';
    out.push(item);
  }
  return out.sort((a, b) => a.inicio.localeCompare(b.inicio) || a.nome.localeCompare(b.nome, 'pt-BR'));
}

// 30 dias depois do contrato novo, ainda ativa (ALU-04):
//   "nova"      → início do período e ela nunca teve outro → mensagem indicacao_30d;
//   "retorno"   → início de um período depois de outro (voltou)  ┐ indicacao_30d_ja_aluna
//   "renovacao" → contrato emendado no período que já vinha      ┘ (começa desligada)
function paraIndicacao({ hoje = hojeSP(), reg = lerReg(), jaAlunaOn, foto = null } = {}) {
  if (jaAlunaOn === undefined) { try { jaAlunaOn = require('./jobs-ativos').ativo('indicacaoJaAluna'); } catch (_) { jaAlunaOn = false; } }
  const h = foto || lerJson(ATIVAS, {});
  const ids = new Set(((h.ultimo || {}).ids || []).map(String));
  const pes = h.pessoas || {};
  const tel = resolvedorTel();
  const de = somaDias(hoje, -IND_ATE), ate = somaDias(hoje, -IND_DE);
  const out = [];
  for (const id of ids) {
    const p = pes[id]; if (!p) continue;
    const iv = Array.isArray(p.iv) ? p.iv : [];
    const per = iv[iv.length - 1];
    if (!per) continue;
    const cs = Array.isArray(p.cs) ? p.cs : [];
    let tipo = '', inicio = '';
    if (per[0] >= de && per[0] <= ate) { tipo = iv.length > 1 ? 'retorno' : 'nova'; inicio = per[0]; }
    else {
      const ren = cs.filter(c => c && c[0] > per[0] && c[0] >= de && c[0] <= ate).pop();
      if (ren) { tipo = 'renovacao'; inicio = ren[0]; }
    }
    if (!tipo) continue;
    const item = { id, nome: bonito(p.n || ''), inicio, tipo, telefone: tel(id, p), motivo: '' };
    if (reg.indicacao[`${id}|${inicio}`]) item.motivo = 'já recebeu';
    else if (tipo !== 'nova' && !jaAlunaOn) item.motivo = 'já foi aluna: desligado no card "Indicação — 30 dias (já foi aluna)"';
    else if (!item.telefone) item.motivo = 'sem telefone';
    out.push(item);
  }
  return out;
}

// Links de assinatura (contratos vigentes não assinados) pela API do EVO: id → [{inicio, link}].
async function linksAssinatura(log) {
  const mapa = new Map();
  if (require('./fonte-robo').ehFitily()) return mapa; // loja no Fitily (FIT-07): sem link de assinatura
  try {
    const evo = require('./pagamento/evo-api');
    if (!evo.configurado()) return mapa;
    const ativos = await evo.paginado('/api/v1/members', { status: 1 });
    for (const m of ativos) {
      for (const x of (m.memberships || [])) {
        if (('signedTerms' in x) && !x.signedTerms && x.contractSigningUrl) {
          const id = String(m.idMember || '');
          (mapa.get(id) || mapa.set(id, []).get(id)).push({ inicio: String(x.startDate || '').slice(0, 10), link: String(x.contractSigningUrl) });
        }
      }
    }
  } catch (e) { log(`   ⚠️  Não consegui ler os links de assinatura no EVO (${e.message}) — sigo sem link.`); }
  return mapa;
}

async function runBoasVindas({ log = console.log, dry = false } = {}) {
  const cfg = lerCfg(), hoje = hojeSP();
  if (!cfg.desde && !dry) { cfg.desde = somaDias(hoje, -1); salvarCfg({ desde: cfg.desde }); log(`🎉 Boas-vindas: primeira execução — vale para contratos a partir de ${cfg.desde}.`); }
  const reg = lerReg();
  const lista = entradas({ hoje, cfg, reg });
  const fila = lista.filter(x => !x.motivo);
  log(`🎉 Boas-vindas: ${lista.length} contrato(s) novo(s) nos últimos ${JANELA_DIAS} dias, ${fila.length} para enviar.`);
  for (const x of lista.filter(x => x.motivo)) log(`   ⏭️  ${x.nome}: ${x.motivo}`);
  if (fila.length > MAX_POR_VEZ) throw new Error(`${fila.length} de uma vez (limite ${MAX_POR_VEZ}) — parece leitura errada do EVO; não enviei nada.`);
  if (!fila.length) return { enviadas: 0 };
  const links = await linksAssinatura(log);
  const wa = require('./wa-client');
  const res = { enviadas: 0, erros: 0 };
  for (const x of fila) {
    if (lerReg().feitos[x.chave]) { log(`   ⏭️  ${x.nome}: marcada para não receber agora há pouco.`); continue; }
    const lk = (links.get(x.id) || []).find(l => l.inicio === x.inicio) || (links.get(x.id) || [])[0];
    const link = lk ? lk.link : '';
    const texto = mensagens.render(MSG[x.tipo], {
      nome: primeiro(x.nome), plano: x.plano, link,
      assinatura: link ? `\n\n✍️ Para finalizar, é só assinar o seu contrato por aqui: ${link}` : '',
    }) + (dry ? '' : await require('./fitily-parq').complemento({ telefone: x.telefone, nome: x.nome })); // FIT-10
    if (dry) { log(`   🧪 ${x.nome} (${x.tipo}, ${x.plano})${link ? ' com link de assinatura' : ''}: receberia as boas-vindas.`); res.enviadas++; continue; }
    try {
      await wa.sendTexto(x.telefone, texto, CONTEXTO[x.tipo], MSG[x.tipo]);
      anotar('feitos', x.chave, { em: new Date().toISOString(), tipo: x.tipo, nome: x.nome, plano: x.plano });
      res.enviadas++; log(`   🎉 ${x.nome}: boas-vindas (${x.tipo}) enviada.`);
    } catch (e) {
      res.erros++; log(`   ⚠️  ${x.nome}: não enviei — ${e.message}`);
      if (e && e.code === 'INVALIDO') anotar('feitos', x.chave, { em: new Date().toISOString(), tipo: x.tipo, nome: x.nome, invalido: true });
    }
    await sleep(8000 + Math.floor(Math.random() * 2000));
  }
  log(`🎉 Boas-vindas: ${res.enviadas} ${dry ? 'simulada(s)' : 'enviada(s)'}, ${res.erros} erro(s).`);
  return res;
}

async function runIndicacao({ log = console.log, dry = false } = {}) {
  const reg = lerReg();
  const lista = paraIndicacao({ reg });
  const fila = lista.filter(x => !x.motivo);
  log(`💌 Indicação (30 dias): ${lista.length} aluna(s) completando ~30 dias, ${fila.length} para enviar.`);
  if (fila.length > MAX_POR_VEZ) throw new Error(`${fila.length} de uma vez (limite ${MAX_POR_VEZ}) — não enviei nada.`);
  const wa = require('./wa-client');
  const res = { enviadas: 0, erros: 0 };
  for (const x of fila) {
    if (dry) { log(`   🧪 ${x.nome}: receberia o convite de indicação.`); res.enviadas++; continue; }
    try {
      const chave = x.tipo === 'nova' ? 'indicacao_30d' : 'indicacao_30d_ja_aluna';
      await wa.sendTexto(x.telefone, mensagens.render(chave, { nome: primeiro(x.nome) }), CONTEXTO.indicacao, chave);
      anotar('indicacao', `${x.id}|${x.inicio}`, { em: new Date().toISOString(), nome: x.nome, tipo: x.tipo });
      res.enviadas++; log(`   💌 ${x.nome}: convite enviado.`);
    } catch (e) { res.erros++; log(`   ⚠️  ${x.nome}: não enviei — ${e.message}`); if (e && e.code === 'INVALIDO') anotar('indicacao', `${x.id}|${x.inicio}`, { em: new Date().toISOString(), invalido: true }); }
    await sleep(8000 + Math.floor(Math.random() * 2000));
  }
  log(`💌 Indicação: ${res.enviadas} ${dry ? 'simulada(s)' : 'enviada(s)'}, ${res.erros} erro(s).`);
  return res;
}

// "🚫 Não enviar" no card (ex.: já mandaram à mão). remover=true desfaz.
function excluir({ id, inicio, nome, por = '', remover = false }) {
  const k = `${String(id || '').trim()}|${String(inicio || '').trim()}`;
  if (!/^[\w-]{1,40}\|\d{4}-\d{2}-\d{2}$/.test(k)) throw new Error('contrato inválido'); // nº do EVO ou id do Fitily (aluna nova não tem nº do EVO)
  const reg = lerReg();
  if (remover) { if (reg.feitos[k] && reg.feitos[k].excluida) delete reg.feitos[k]; }
  else reg.feitos[k] = { em: new Date().toISOString(), excluida: true, nome: String(nome || '').slice(0, 120), por: String(por || '').slice(0, 60) };
  gravarJson(REG, reg);
}

module.exports = { entradas, paraIndicacao, runBoasVindas, runIndicacao, lerCfg, salvarCfg, lerReg, excluir };
