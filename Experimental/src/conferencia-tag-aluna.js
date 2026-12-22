/**
 * conferencia-tag-aluna.js — compara as ALUNAS ATIVAS do relatório (Indicadores → Alunas
 * ativas; data/alunas-ativas-historico.json, contratos pela API do EVO) com os contatos
 * do CRM que têm a tag "0. Aluna" (dada pela segmentação do EVO, auto-tag-alunas.js).
 *
 * Os dois números são contados de jeitos diferentes (TAG-03 em indicadores.md): o
 * relatório conta PESSOAS e tira VIP e Circuito; a tag conta CONTATOS (casados pelo
 * telefone) e mantém VIP. Esta conferência só LÊ — mostra quem está num e não no outro,
 * com o motivo provável. Pedido do dono, 30/11/2026.
 */
const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const normNome = (s) => semAcento(s).replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const last8 = (t) => String(t || '').replace(/\D/g, '').slice(-8);
const fmtD = (d) => { const p = String(d || '').split('-'); return p.length === 3 ? `${p[2]}/${p[1]}` : ''; };

/**
 * hist: o histórico das ativas; mapa: contatos.carregar(); tagAluna: '0. Aluna'.
 * → { pronta, dia, relatorio, tag, soTag: [{ nome, tel, motivo }], soRelatorio: [{ nome, id, motivo }] }
 */
function conferir({ hist, mapa, tagAluna = '0. Aluna' }) {
  const ult = hist && hist.ultimo;
  if (!ult || !Array.isArray(ult.ids)) return { pronta: false };
  const pessoas = (hist && hist.pessoas) || {};
  const fora = (hist.ignorados && hist.ignorados.ids) || {};
  const ativos = new Set(ult.ids.map(String));
  const tagLc = semAcento(tagAluna).trim();
  const nomeDe = (id) => (pessoas[id] && pessoas[id].n) || ('id ' + id);
  // nome completo → id (só os nomes completos vindos do EVO, para não casar "Ana" com "Ana")
  const idPorNome = new Map();
  for (const id of ativos) { const p = pessoas[id]; if (p && p.nc && p.n) idPorNome.set(normNome(p.n), id); }

  const todos = Object.entries(mapa || {}).map(([tel, c]) => ({ tel, c: c || {} }));
  // SOF-21: contatos divididos entre duas lojas — só as alunas desta loja (etiqueta da unidade)
  let daLoja = () => true;
  try { const su = require('./sofia-unidades'), modo = su.modoPainel(); if (modo.compartilhada) daLoja = (c) => su.daLoja(c.tags, modo); } catch (_) {}
  const comTag = todos.filter(({ c }) => (c.tags || []).some((t) => semAcento(t).trim() === tagLc) && daLoja(c));
  const idDoContato = ({ c }) => {
    const ide = c.idEvo ? String(c.idEvo) : '';
    if (ide && ativos.has(ide)) return ide;
    const pn = idPorNome.get(normNome(c.nome));
    return pn || '';
  };

  const casados = new Map(); // id → contato (o 1º que casou)
  const soTag = [];
  const vistosTel = new Map(); // last8 → nome (contato repetido pelo número)
  for (const x of comTag) {
    const nome = x.c.nome || x.tel;
    const k8 = last8(x.tel);
    const id = idDoContato(x);
    if (k8 && vistosTel.has(k8)) { soTag.push({ nome, tel: x.tel, motivo: `contato repetido — o mesmo número já está em "${vistosTel.get(k8)}" (com e sem o 9)` }); continue; }
    if (k8) vistosTel.set(k8, nome);
    if (id) {
      if (casados.has(id)) { soTag.push({ nome, tel: x.tel, motivo: `contato repetido — a mesma aluna já está em "${casados.get(id).c.nome || casados.get(id).tel}" (outro número)` }); continue; }
      casados.set(id, x); continue;
    }
    const ide = x.c.idEvo ? String(x.c.idEvo) : '';
    let motivo = 'não está entre as ativas do relatório — confira o contrato no EVO';
    const cp = ide && hist.compradas && hist.compradas[ide];
    if (cp) motivo = `comprou o contrato ${cp[0] || ''} que começa em ${fmtD(cp[1]) || 'breve'} — já tem a tag (TAG-05); o relatório conta quando começar`.replace('contrato  que', 'contrato que');
    else if (ide && fora[ide]) {
      const [m, contrato] = fora[ide];
      if (m === 'ignorado') motivo = /(^|[^a-z0-9])vip/.test(semAcento(contrato)) ? `contrato VIP (${contrato}) — o relatório não conta VIP; a tag conta` : `contrato ${contrato || 'fora do método'} — o relatório não conta`;
      else if (m === 'fila') motivo = `só tem renovação na fila (${contrato || 'começa depois'}) — o relatório ainda não conta`;
      else motivo = 'sem contrato vigente no EVO — deve virar Ex Aluna na próxima leitura (03:30)';
    } else if (ide && pessoas[ide] && Array.isArray(pessoas[ide].iv) && pessoas[ide].iv.length) {
      const fim = pessoas[ide].iv[pessoas[ide].iv.length - 1][1];
      motivo = `saiu do relatório (contrato até ${fmtD(fim)}) — a tag muda na próxima leitura (03:30)`;
    } else if (!ide) motivo = 'contato sem ligação com o EVO e nome diferente do cadastro — confira se é aluna';
    soTag.push({ nome, tel: x.tel, motivo });
  }

  const soRelatorio = [];
  for (const id of ativos) {
    if (casados.has(id)) continue;
    const nome = nomeDe(id);
    const semTag = todos.find((x) => (x.c.idEvo && String(x.c.idEvo) === id) || (pessoas[id] && pessoas[id].nc && normNome(x.c.nome) === normNome(pessoas[id].n)));
    soRelatorio.push({ id, nome, motivo: semTag ? `o contato existe no CRM (${semTag.tel}) mas sem a tag — entra na próxima leitura (03:30) se estiver na segmentação do EVO` : 'sem contato no CRM com o telefone dela (a tag é dada pelo telefone do cadastro no EVO)' });
  }
  soTag.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  soRelatorio.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return { pronta: true, dia: ult.dia || '', relatorio: ativos.size, tag: comTag.length, soTag, soRelatorio };
}

module.exports = { conferir, normNome };
