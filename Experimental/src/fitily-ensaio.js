'use strict';
/**
 * fitily-ensaio.js — ENSAIO da virada para o Fitily (FIT-07).
 *
 * Lê o Fitily com as mesmas listas que o robô vai usar depois da virada e mostra, por
 * envio, quem receberia a mensagem hoje. NUNCA envia, não enfileira, não grava no
 * Fitily nem no EVO e não mexe no histórico das experimentais: só grava o próprio
 * arquivo (data/fitily-ensaio.json) para a tela WhatsApp → Configuração → Sistema de
 * gestão. Serve para conferir o Fitily antes de ligar a loja nele.
 * Celular: o arquivo guarda só se tem ou não (não o número).
 */
const fs = require('fs');
const path = require('path');
const api = require('./fitily-api');
const listas = require('./fitily-alunas');
const { FitilyScraper, somarDias } = require('./fitily-scraper');
const { hojeSP } = require('./relogio');

const DATA = path.resolve(__dirname, '..', 'data');
const ARQ = path.join(DATA, 'fitily-ensaio.json');

// Na ordem do dia. Os que dependem só das conversas do WhatsApp (2ª confirmação,
// encerramento, retomada, lista de quem não respondeu) não mudam com o Fitily e não entram.
const ENVIOS = [
  ['expHoje', '📅 Confirmação da experimental de hoje'],
  ['expAmanha', '📅 Confirmação da experimental de amanhã'],
  ['followUp', '💬 Follow-up pós-aula (fez a experimental ontem)'],
  ['faltas', '🚫 Faltou à experimental (hoje)'],
  ['resumoDia', '📋 Resumo do dia (grupo das professoras)'],
  ['circuito', '🏃 Circuito do sábado (grupo das professoras)'],
  ['boasVindas', '👋 Boas-vindas (contrato novo)'],
  ['indicacao', '🤝 Indicação (30 dias de contrato)'],
  ['renovacao', '🔁 Renovação (vence em breve)'],
  ['venceHoje', '⏰ Contrato vence hoje'],
  ['saidaGrupos', '🚪 Saída dos grupos (não renovou)'],
  ['aniversario', '🎂 Aniversário (alunas)'],
  ['aniversarioEx', '🎂 Aniversário (ex-alunas)'],
  ['vencerMes', '📆 Contratos a vencer no mês seguinte (grupo da equipe)'],
  ['anivMes', '🎉 Aniversariantes do mês seguinte (grupo da equipe)'],
  ['ausentes', '😢 Ausentes (lista da equipe)'],
  ['sentimosFalta', '💗 Sentimos sua falta (às segundas)'],
  ['assinatura', '✍️ Contrato sem assinatura'],
  ['cobranca', '💰 Cobrança (saldo devedor)'],
];

function lerJson(arq, padrao) { try { return JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (_) { return padrao; } }
function gravar(o, arq = ARQ) {
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  fs.writeFileSync(arq + '.tmp', JSON.stringify(o), 'utf8');
  fs.renameSync(arq + '.tmp', arq);
}
function ultimo(arq = ARQ) { return lerJson(arq, null); }

const temCel = (t) => !!String(t || '').replace(/\D/g, '') && t !== 'N/A';

const PY_DIR = path.resolve(__dirname, 'agendamento_evo');
const brDeIso = (iso) => String(iso || '').split('-').reverse().join('/');

// Foto das ativas lida do Fitily, num arquivo à parte (nunca a foto real do EVO).
async function fotoDoFitily({ env = process.env } = {}) {
  const os = require('os');
  const { execFile } = require('child_process');
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-ensaio-'));
  const saida = path.join(pasta, 'foto.json');
  try {
    const venv = path.join(PY_DIR, '.venv', 'bin', 'python');
    const py = fs.existsSync(venv) ? venv : (env.PYTHON_BIN || 'python3');
    await new Promise((ok, falha) => execFile(py, ['run_ativas_foto.py', '--fitily', '--saida', saida],
      { cwd: PY_DIR, env, timeout: 10 * 60000, maxBuffer: 20 * 1024 * 1024 },
      (e, _o, err) => e ? falha(new Error('A leitura das alunas ativas do Fitily falhou: ' + String(err || e.message).trim().split('\n').pop())) : ok()));
    return JSON.parse(fs.readFileSync(saida, 'utf8'));
  } finally { fs.rmSync(pasta, { recursive: true, force: true }); }
}

// Monta o ensaio. `apiMod`/`opc` permitem fetch falso nos testes; `foto` evita o Python.
async function montar({ hoje = hojeSP(), opc = {}, env = process.env, apiMod = api, diasCobranca, foto, desde } = {}) {
  const itens = [], erros = [], avisos = [];
  const add = (envio, nome, detalhe, telefone) => itens.push({ envio, nome: String(nome || '').trim(), detalhe: detalhe || '', celular: telefone === 'grupo' ? null : temCel(telefone) });
  const passo = async (envio, fn) => { try { await fn(); } catch (e) { erros.push({ envio, erro: (e && e.message) || String(e) }); } };
  // Dia da virada: antes dela o ensaio faz de conta que a loja virou hoje.
  if (desde === undefined) desde = require('./fonte-gestao').desdeVirada() || hoje;

  const leitor = new FitilyScraper(opc);
  const exp = {};
  const experimentais = async (iso) => (exp[iso] = exp[iso] || await leitor._experimentais(iso));
  for (const [envio, iso] of [['expHoje', hoje], ['expAmanha', somarDias(hoje, 1)]]) {
    await passo(envio, async () => {
      for (const c of await experimentais(iso)) if (c.fitilyStatus === 'booked') add(envio, c.name, `${c.time} · ${c.activity || 'aula experimental'}`, c.phone);
    });
  }
  await passo('followUp', async () => {
    for (const c of await experimentais(somarDias(hoje, -1))) if (c.fitilyStatus === 'attended') add('followUp', c.name, `fez a aula ontem às ${c.time}`, c.phone);
  });
  await passo('faltas', async () => {
    for (const c of await experimentais(hoje)) if (c.fitilyStatus === 'no_show') add('faltas', c.name, `faltou hoje às ${c.time}`, c.phone);
  });
  await passo('resumoDia', async () => {
    const br = brDeIso(hoje);
    for (const c of await experimentais(hoje)) {
      if (c.fitilyStatus === 'attended') add('resumoDia', c.name, `fez a experimental (${c.time})`, 'grupo');
      else if (c.fitilyStatus === 'no_show') add('resumoDia', c.name, `faltou à experimental (${c.time})`, 'grupo');
    }
    for (const r of await leitor.getReposicoesGrade(br)) add('resumoDia', r.nome, `reposição ${r.horario}`, 'grupo');
    for (const r of await leitor.getContratosDoDia(br)) add('resumoDia', r.nome, `fechou contrato · ${r.contrato}`, 'grupo');
    for (const r of await leitor.getRescisoesDoDia(br)) add('resumoDia', r.nome, `rescindiu · ${r.contrato}`, 'grupo');
    for (const c of await experimentais(somarDias(hoje, 1))) if (c.fitilyStatus === 'booked') add('resumoDia', c.name, `experimental amanhã ${c.time}`, 'grupo');
  });
  await passo('circuito', async () => {
    const dow = new Date(hoje + 'T12:00:00Z').getUTCDay();
    const sab = somarDias(hoje, (6 - dow + 7) % 7);
    const r = await leitor.circuitoNoDia(sab);
    if (r.temCircuito) add('circuito', r.professora || 'professora sem nome no Fitily', `Circuito no sábado ${brDeIso(sab).slice(0, 5)} às ${r.horario}`, 'grupo');
    else avisos.push(`Circuito: o Fitily não mostra Circuito no sábado ${brDeIso(sab).slice(0, 5)}${r.gradeVazia ? ' (grade vazia)' : ''} — a convocação não sairia.`);
  });

  let todas = null;
  await passo('alunas', async () => { todas = await apiMod.alunas('all', opc); });
  if (todas) {
    const o = Object.assign({}, opc, { hoje, env, todas, desde });
    await passo('aniversario', async () => { for (const a of await listas.aniversariantesHoje(o)) add('aniversario', a.nome, '', a.telefone); });
    await passo('aniversarioEx', async () => { for (const a of await listas.exAlunasAniversarioHoje(o)) add('aniversarioEx', a.nome, '', a.telefone); });
    await passo('renovacao', async () => {
      const dias = require('./renovacao-config').diasAntes();
      const alvo = somarDias(hoje, dias);
      for (const c of await listas.contratosVencendo(alvo, alvo, o)) add('renovacao', c.nome, `${c.contrato} · vence ${c.vencimento}`, c.telefone);
    });
    // Listas do mês seguinte para o grupo da equipe (saem no fim/começo do mês).
    const [a0, m0] = hoje.split('-').map(Number);
    const proxAno = m0 === 12 ? a0 + 1 : a0, proxMes = m0 === 12 ? 1 : m0 + 1;
    const mm = String(proxMes).padStart(2, '0');
    const ultimoDia = new Date(Date.UTC(proxAno, proxMes, 0)).getUTCDate();
    await passo('vencerMes', async () => {
      for (const c of await listas.contratosVencendo(`${proxAno}-${mm}-01`, `${proxAno}-${mm}-${ultimoDia}`, o)) add('vencerMes', c.nome, `${c.contrato} · vence ${c.vencimento}`, 'grupo');
    });
    await passo('anivMes', async () => {
      const l = (await listas.alunasAniversario(o)).filter(a => a.aniversario.slice(3) === mm).sort((x, y) => x.aniversario.localeCompare(y.aniversario));
      for (const a of l) add('anivMes', a.nome, `aniversário ${a.aniversario}`, 'grupo');
    });
    let aus = null;
    await passo('ausentes', async () => {
      const dias = parseInt(env.AUSENTES_DIAS || '10', 10);
      aus = (await listas.ausentes(dias, o)).ausentes;
      for (const a of aus) add('ausentes', a.nome, a.desdeVirada ? `sem presença desde a virada (${a.ultima})` : `última presença ${a.ultima}`, a.telefone);
    });
    await passo('sentimosFalta', async () => {
      const sf = require('./sentimos-falta');
      const cfg = sf.lerCfg();
      const lista = (await listas.ausentes(cfg.diasAusente, o)).ausentes;
      for (const d of sf.decidir(lista, { hoje, cfg })) if (d.etapa) add('sentimosFalta', d.nome, `${d.etapa}ª mensagem · ${d.dias} dias sem vir`, d.telefone);
    });
    avisos.push('Ausentes e "Sentimos sua falta": vale a última presença do Fitily, que já traz o histórico do EVO. Depois da virada, as presenças precisam ser lançadas no Fitily — se quase todas aparecerem sem presença, o robô não envia e avisa.');
  }

  await passo('foto', async () => {
    const f = foto !== undefined ? foto : await fotoDoFitily({ env });
    if (!f) return;
    for (const x of require('./boas-vindas').entradas({ hoje, foto: f })) if (!x.motivo) add('boasVindas', x.nome, `${x.tipo === 'renovacao' ? 'renovação' : x.tipo === 'retorno' ? 'voltou' : 'aluna nova'} · ${x.plano} · início ${brDeIso(x.inicio)}`, x.telefone);
    for (const x of require('./boas-vindas').paraIndicacao({ hoje, foto: f })) if (!x.motivo) add('indicacao', x.nome, `contrato de ${brDeIso(x.inicio)}`, x.telefone);
    for (const x of require('./vence-hoje').candidatas({ hoje, foto: f }).lista) if (!x.motivo) add('venceHoje', x.nome, `${x.contrato} · ${x.vencimento}`, x.telefone);
    for (const x of require('./saidas-grupos').candidatas({ hoje, foto: f }).lista) if (!x.motivo) add('saidaGrupos', x.nome, `${x.contrato} · ${x.rescindido ? 'rescindiu' : 'venceu'} ${brDeIso(x.fim)}`, x.telefone);
  });

  await passo('assinatura', async () => {
    const asn = require('./fitily-assinatura');
    const { lista } = await asn.pendentes({ opc, hoje, semBase: true });
    if (!asn.lerBase()) {
      avisos.push(`Contrato sem assinatura: ${lista.length} contrato(s) do Fitily estão sem assinatura hoje. Eles já existem antes da virada, então o robô deixa com a recepção; só contrato novo, feito depois da virada, recebe o lembrete.`);
      return;
    }
    for (const x of lista) if (!asn.motivoFitily(x)) add('assinatura', x.nome, `${x.plano} · início ${brDeIso(x.inicio)}`, x.telefone);
  });

  await passo('cobranca', async () => {
    if (!require('./fitily-cobranca').LIGADA) { avisos.push('Cobrança: desligada na loja Fitily (a baixa dos pagamentos é manual, então o robô cobraria quem já pagou). Nada é cobrado pelo robô até você decidir como ligar.'); return; }
    const dias = diasCobranca != null ? diasCobranca : require('./inadimplentes-config').lerDias();
    for (const r of await require('./fitily-cobranca').lerInadimplentes({ diasMin: dias, opc, hoje })) {
      add('cobranca', r.nome, `venceu ${r.vencimentoFmt} · ${r.diasAtraso} dias · R$ ${r.valor.toFixed(2).replace('.', ',')}`, r.celular);
    }
  });

  const totais = {};
  for (const [k] of ENVIOS) totais[k] = itens.filter(i => i.envio === k).length;
  return { ok: erros.length === 0, em: Date.now(), hoje, desde, totais, itens, erros, avisos };
}

let _rodando = null;
async function rodar(op = {}) {
  if (_rodando) return _rodando;
  _rodando = (async () => {
    if (!(op.apiMod || api).chave()) return { ok: false, erro: 'A chave do Fitily ainda não foi salva nesta unidade.' };
    const t0 = Date.now();
    const r = await montar(op);
    r.duracaoMs = Date.now() - t0;
    if (op.gravarEm !== false) gravar(r, op.arq);
    return r;
  })();
  try { return await _rodando; } finally { _rodando = null; }
}

module.exports = { ARQ, ENVIOS, montar, rodar, ultimo, gravar, fotoDoFitily };
