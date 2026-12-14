/**
 * fitily-alunas.js — as listas de alunas que os jobs liam da Segmentação/CRM do EVO,
 * montadas a partir do /students do Fitily, no MESMO formato que cada job já usa (FIT-07):
 *
 *   aniversariantesHoje()        → aniversariantes.js   [{ nome, primeiroNome, telefone }]
 *   exAlunasAniversarioHoje()    → aniversario-ex.js    [{ nome, primeiroNome, telefone }]
 *   alunasAniversario()          → planilha-aniversarios.js / aniversariantes-mes-grupo.js
 *                                  [{ id, nome, aniversario:'DD/MM', telefone }]
 *   contratosVencendo(de, ate)   → renovar-contratos.js / renovacoes-mes-grupo.js
 *                                  [{ id, nome, primeiroNome, contrato, vencimento:'DD/MM/AAAA', telefone }]
 *   ausentes(dias)               → ausentes-10-dias.js / sentimos-falta.js
 *                                  { ausentes:[{ nome, ultima, telefone }], trancadas:[…], trancOk }
 *
 * Id da pessoa = número do EVO de quem veio da migração (as tags e os registros de envio já
 * usam esse número); quem é nova no Fitily, o id de lá. Só lê (FIT-01).
 */
const fitily = require('./fitily-api');
const { hojeSP } = require('./relogio');
const { ignorados, contratoValeHoje } = require('./fitily-comparar');

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const brDeIso = (iso) => { const [a, m, d] = String(iso || '').slice(0, 10).split('-'); return a && m && d ? `${d}/${m}/${a}` : ''; };
const somarDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nomeLimpo = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const primeiro = (s) => nomeLimpo(s).split(' ')[0] || '';
const tel = (a) => String((a && (a.phoneE164 || a.phone)) || '').replace(/\D/g, '');
const idDe = (a) => (a.evoId !== null && a.evoId !== undefined && a.evoId !== '') ? String(a.evoId) : String(a.id);
const ehAtivaOuTrancada = (a) => a.personStatus === 'ativa' || a.personStatus === 'trancada';

// `opc.todas`: lista já lida (o ensaio lê uma vez só e passa para todas as listas).
async function lerTodas(opc) { return opc.todas || fitily.alunas('all', opc); }

// Aniversário hoje (dia e mês do birthDate, em Brasília). EVO-02: a data vem do campo de
// nascimento do cadastro — no Fitily, birthDate.
// FIT-08: 01/01/2000 é a data de nascimento PADRÃO de quem migrou do EVO sem a data: não é
// aniversário de verdade — o robô não manda parabéns nem põe na planilha (fica "desconhecido").
const NASC_PADRAO = '2000-01-01';
const nascimento = (a) => { const d = String((a && a.birthDate) || '').slice(0, 10); return d === NASC_PADRAO ? '' : d; };
function fazAniversario(a, hoje) { const d = nascimento(a); return !!d && d.slice(5, 10) === String(hoje).slice(5, 10); }

async function aniversariantesHoje(opc = {}) {
  const hoje = opc.hoje || hojeSP();
  return (await lerTodas(opc)).filter(a => ehAtivaOuTrancada(a) && fazAniversario(a, hoje))
    .map(a => ({ nome: nomeLimpo(a.name), primeiroNome: primeiro(a.name), telefone: tel(a) }));
}
async function exAlunasAniversarioHoje(opc = {}) {
  const hoje = opc.hoje || hojeSP();
  return (await lerTodas(opc)).filter(a => a.personStatus === 'ex_aluna' && fazAniversario(a, hoje))
    .map(a => ({ nome: nomeLimpo(a.name), primeiroNome: primeiro(a.name), telefone: tel(a) }));
}

// Alunas ativas (mesmo critério da foto: ativa ou trancada com contrato SlimFit valendo hoje;
// só Circuito/VIP fica fora) com o aniversário DD/MM — planilha e tags Aluna/Ex-aluna.
async function alunasAniversario(opc = {}) {
  const hoje = opc.hoje || hojeSP();
  const ign = ignorados(opc.env || process.env);
  return (await lerTodas(opc))
    .filter(a => ehAtivaOuTrancada(a) && (a.contracts || []).some(c => contratoValeHoje(c, hoje, ign)))
    .map(a => ({ id: idDe(a), nome: nomeLimpo(a.name), aniversario: nascimento(a) ? `${nascimento(a).slice(8, 10)}/${nascimento(a).slice(5, 7)}` : '', telefone: tel(a) }));
}

// Contrato que vence entre `de` e `ate` (AAAA-MM-DD), de aluna ATIVA (trancada fica de fora,
// ENV-08), sem renovação já vendida (outro contrato começando depois). Um por aluna.
async function contratosVencendo(de, ate, opc = {}) {
  const out = [];
  for (const a of await lerTodas(opc)) {
    if (a.personStatus !== 'ativa') continue;
    const cs = (a.contracts || []).filter(c => !c.cancelledAt);
    const vence = cs.filter(c => c.endDate && c.endDate >= de && c.endDate <= ate)
      .sort((x, y) => String(x.endDate).localeCompare(String(y.endDate)))[0];
    if (!vence) continue;
    const renovou = cs.some(c => c !== vence && (c.renewalOf === vence.contractId || String(c.startDate || '') >= String(vence.endDate)));
    if (renovou) continue;
    out.push({ id: idDe(a), nome: nomeLimpo(a.name), primeiroNome: primeiro(a.name), contrato: vence.planName || '', vencimento: brDeIso(vence.endDate), telefone: tel(a) });
  }
  return out.sort((x, y) => x.vencimento.split('/').reverse().join('').localeCompare(y.vencimento.split('/').reverse().join('')));
}

// Ausentes há `dias`+ dias (última presença) entre as ATIVAS; quem esteve trancada nos
// últimos `trancDias` dias vai para a lista à parte (não cobrar), como no EVO.
async function ausentes(dias, opc = {}) {
  const hoje = opc.hoje || hojeSP();
  const corte = somarDias(hoje, -dias);
  const trancDias = Math.max(parseInt((opc.env || process.env).TRANC_LOOKBACK_DIAS || '30', 10), dias + 20);
  const desdeTranc = somarDias(hoje, -trancDias);
  const lista = [], trancadas = [];
  // A última presença do Fitily já traz o histórico do EVO (a migração levou as presenças:
  // Lago Sul 1, 14/12/2026 — as 91 ativas com presença até 12/12), então vale como está
  // (decisão do dono, 14/12/2026). Só quem NÃO tem presença no Fitily conta do dia da virada.
  const desde = opc.desde !== undefined ? opc.desde : require('./fonte-gestao').desdeVirada();
  let ativas = 0;
  for (const a of await lerTodas(opc)) {
    if (!ehAtivaOuTrancada(a)) continue;
    ativas++;
    let ult = String(a.lastAttendanceDate || '').slice(0, 10);
    const semPresenca = !ult && !!desde;
    if (semPresenca) ult = desde;
    if (!ult || ult > corte) continue;      // sem presença registrada (e sem virada) não entra: não dá para dizer há quantos dias
    const item = { nome: nomeLimpo(a.name), ultima: brDeIso(ult), telefone: tel(a) };
    if (semPresenca) item.desdeVirada = true;
    const tr = (a.suspensions || []).filter(s => s.startDate && s.startDate <= hoje && (!s.endDate || s.endDate >= desdeTranc))
      .sort((x, y) => String(y.endDate || '9').localeCompare(String(x.endDate || '9')))[0];
    if (a.personStatus === 'trancada' || tr) {
      trancadas.push({ ...item, nomeNorm: norm(a.name), fim: tr ? brDeIso(tr.endDate) : '', motivo: tr ? (tr.kind || '') : '',
        status: tr && tr.endDate && tr.endDate < hoje ? 'Encerrado' : 'Ativo' });
    } else lista.push(item);
  }
  // Leitura suspeita: quase todas "ausentes" quer dizer que as presenças não estão sendo
  // lançadas no Fitily — não envia (ENV-02) e o erro avisa a equipe.
  if (lista.length >= 10 && lista.length > ativas * 0.4) {
    throw new Error(`${lista.length} de ${ativas} alunas sem presença há ${dias}+ dias no Fitily — parece que as presenças não estão sendo lançadas lá; não enviei nada.`);
  }
  return { ausentes: lista, trancadas, trancOk: true };
}

module.exports = { NASC_PADRAO, nascimento, aniversariantesHoje, exAlunasAniversarioHoje, alunasAniversario, contratosVencendo, ausentes, idDe, brDeIso };
