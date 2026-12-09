/**
 * fonte-gestao.js — de qual sistema de gestão esta unidade lê: EVO ou Fitily.
 *
 * data/fonte-gestao.json (só no servidor, fora do Git):
 *   { sistema: 'evo' | 'fitily',
 *     origens: { sofia, formulario, express },   ← id da origem de lead no Fitily (leadSourceId)
 *     origensLista: [{ id, label }], origensEm,    ← última lista lida do Fitily (para a tela)
 *     desde: 'AAAA-MM-DD' }                         ← dia da virada (presença de antes não conta)
 *
 * FIT-02: toda unidade começa (e fica) em EVO até a virada ser liberada. Nesta etapa
 * nenhum código lê do Fitily no lugar do EVO: a ligação serve só para comparar.
 * As origens servem só aos relatórios do Fitily; o funil do painel continua com as
 * nossas origens (decisão do dono, 08/12/2026).
 */
const fs = require('fs');
const path = require('path');

const ARQ = path.resolve(__dirname, '..', 'data', 'fonte-gestao.json');
const CANAIS = [
  ['sofia', 'SoFIA (WhatsApp)'],
  ['formulario', 'Formulário do site'],
  ['express', 'Cadastro Express (painel)'],
];
const VIRADA_LIBERADA = false; // etapa 2 da migração

function ler(arq = ARQ) {
  try {
    const o = JSON.parse(fs.readFileSync(arq, 'utf8')) || {};
    return {
      sistema: o.sistema === 'fitily' ? 'fitily' : 'evo',
      origens: Object.assign({ sofia: '', formulario: '', express: '' }, o.origens || {}),
      origensLista: Array.isArray(o.origensLista) ? o.origensLista : [],
      origensEm: o.origensEm || 0,
      desde: /^\d{4}-\d{2}-\d{2}$/.test(String(o.desde || '')) ? o.desde : '',
    };
  } catch (_) { return { sistema: 'evo', origens: { sofia: '', formulario: '', express: '' }, origensLista: [], origensEm: 0, desde: '' }; }
}
function gravar(o, arq = ARQ) {
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  const tmp = arq + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o, null, 2), 'utf8');
  fs.renameSync(tmp, arq);
}
// Sistema em uso. Enquanto a virada não for liberada, é sempre o EVO (FIT-02).
function sistema(arq = ARQ) { return VIRADA_LIBERADA ? ler(arq).sistema : 'evo'; }

// Dia da virada desta unidade ('' = ainda não virou). As presenças do Fitily só contam
// a partir dele: antes da virada elas estavam no EVO (FIT-07).
function desdeVirada(arq = ARQ) { return sistema(arq) === 'fitily' ? ler(arq).desde : ''; }

// Guarda a lista de origens lida do Fitily (para a tela mostrar os nomes).
function guardarListaOrigens(lista, arq = ARQ) {
  const o = ler(arq);
  o.origensLista = (lista || []).map(x => ({ id: String(x.id), label: String(x.label || x.id) }));
  o.origensEm = Date.now();
  gravar(o, arq);
  return o;
}
// Salva a origem de cada canal. Só aceita id que está na lista lida do Fitily (ou vazio).
function salvarOrigens(escolha, arq = ARQ) {
  const o = ler(arq);
  const ids = new Set(o.origensLista.map(x => x.id));
  for (const [canal] of CANAIS) {
    const v = String((escolha || {})[canal] || '').trim();
    if (v && !ids.has(v)) return { ok: false, campo: 'fo-' + canal, erro: 'Essa origem não está na lista do Fitily. Clique em "Testar conexão" para atualizar a lista e escolha de novo.' };
    o.origens[canal] = v;
  }
  gravar(o, arq);
  return { ok: true, origens: o.origens };
}

module.exports = { ARQ, CANAIS, VIRADA_LIBERADA, ler, gravar, sistema, desdeVirada, guardarListaOrigens, salvarOrigens };
