require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });

const EvoScraper = require('./evo-scraper');
const config = require('./config');

// ═══════════════════════════════════════════════════════════════════════════
//  RESUMO DO DIA das aulas experimentais → grupo da equipe.
//  Todo dia 19:45. Lê a agenda de experimentais de HOJE no EVO e monta:
//    🔁 Reposições (nome + horário)                [best-effort — ver nota]
//    ✅ Experimentais que fizeram aula (nome + horário)
//    ❌ Experimentais que faltaram (nome + horário)
//    🎉 Fechou contrato (nome + plano)
//
//  Nota reposição: a agenda de experimentais pode não trazer "reposição"
//  (que costuma ser aluna regular repondo). Este job marca qualquer linha cuja
//  atividade/status contenha "reposi" e lista as atividades encontradas no log,
//  para afinarmos a fonte depois de ver um caso real.
//
//  Uso:
//    node src/resumo-dia.js           → monta e ENVIA no grupo
//    node src/resumo-dia.js --dry     → só monta e imprime (não envia)
//    node src/resumo-dia.js --data=DD/MM/AAAA → força uma data (teste)
//
//  Standalone requer o scheduler PARADO (pm2 stop slimfit-exp): o envio usa a
//  mesma sessão do WhatsApp (cliente persistente).
// ═══════════════════════════════════════════════════════════════════════════

// Nome do grupo da equipe: editável no painel (data/grupos.json) > .env > padrão.
// GRP-04: o nome é lido a CADA envio (o painel troca e vale na hora, sem reiniciar o robô).
const GRUPO = () => require('./grupos').equipe();
const DRY = process.argv.includes('--dry');
const argData = (process.argv.find(a => a.startsWith('--data=')) || '').split('=')[1];

const norm = (s) => (s || '').trim().toLowerCase();
const fezAula = (c) => /presen|realizad/.test(norm(c.status));

/** DD/MM/AAAA → DD/MM/AAAA do dia seguinte. */
function proximoDia(ds) {
  const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(ds || '');
  const d = m ? new Date(+m[3], +m[2] - 1, +m[1]) : new Date();
  d.setDate(d.getDate() + 1);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}
const faltou = (c) => norm(c.status) === 'falta' || /\bfalta\b/.test(norm(c.status));

/** "Fulana — 08:00" (ordena por horário). */
function linhaNomeHora(lista) {
  return lista
    .slice()
    .sort((a, b) => (a.time || '').localeCompare(b.time || ''))
    .map(c => `• ${c.name}${c.time ? ' — ' + c.time : ''}`);
}

function montarMensagem(cats, dataStr) {
  // Leitura que falhou não pode virar "nenhuma hoje" (ENV-02): a equipe confiava num número que ninguém leu.
  const naoLidas = new Set(cats.naoLidas || []);
  const semNada = (chave, texto) => naoLidas.has(chave) ? `⚠️ não consegui ler no ${require('./fonte-robo').ehFitily() ? 'Fitily' : 'EVO'} — confira lá` : texto;
  const bloco = (titulo, linhas, vazio) =>
    `${titulo}\n` + (linhas.length ? linhas.join('\n') : `_${vazio}_`);

  // Formato pedido: HORÁRIO — STATUS — NOME
  const porHora = (a, b) => (a.time || '').localeCompare(b.time || '');
  const linhaHSN = (time, status, name) => `• ${time || '--:--'} — ${status} — ${name}`;

  const reposicoes = cats.reposicoes
    .slice().sort(porHora)
    .map(c => linhaHSN(c.time, c.status || 'Reposição', c.name));
  const fizeram = cats.fizeram
    .slice().sort(porHora)
    .map(c => linhaHSN(c.time, 'Presença', c.name));
  const faltaram = cats.faltaram
    .slice().sort(porHora)
    .map(c => linhaHSN(c.time, 'Falta', c.name));
  const fecharam = cats.fecharam
    .slice()
    .map(c => `• ${c.name}${c.contrato ? ' — ' + c.contrato : ''}`);
  const rescisoes = (cats.rescisoes || [])
    .slice()
    .map(c => `• ${c.name}${c.contrato ? ' — ' + c.contrato : ''}`);
  // Embaixo de cada nome: o que ela contou à SoFIA (objetivo, restrição, preocupação).
  const ROT_FICHA = [['objetivo', '🎯'], ['restricao', '🩹'], ['preocupacao', '💬']];
  const amanha = (cats.amanha || [])
    .slice()
    .sort((a, b) => (a.time || '').localeCompare(b.time || ''))
    .map(c => `• ${c.time || '--:--'} — ${c.name}`
      + (c.ficha ? ROT_FICHA.filter(([k]) => c.ficha[k]).map(([k, ic]) => `\n   ${ic} ${c.ficha[k]}`).join('') : ''));

  const trancadas = (cats.trancadas || [])
    .slice()
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''))
    .map(c => `• ${c.name}${c.fim ? ' — retorna ' + c.fim : ''}`);

  const dmAmanha = (cats.amanhaData || '').slice(0, 5); // DD/MM

  // Loja no Fitily (FIT-10/FIT-11): só aparecem quando há o que avisar.
  const semChamada = (cats.semChamada || []).slice().sort(porHora)
    .map(c => `• ${c.time || '--:--'} — ${c.aula || 'Aula'}${c.prof ? ' — Prof. ' + c.prof : ''}`);
  const parqSemLink = (cats.parqSemLink || []).map(c => `• ${c.nome} — ${c.motivo}`);
  const nascConfirmar = (cats.nascConfirmar || []).map(c => `• ${c.nome}`);
  const extra = (semChamada.length ? '\n\n' + bloco('⚠️ *Aulas sem chamada*', semChamada, '') : '')
    + (parqSemLink.length ? '\n\n' + bloco('📋 *PAR-Q sem link* (corrigir o cadastro no Fitily)', parqSemLink, '') : '')
    + (nascConfirmar.length ? '\n\n' + bloco('🎂 *Nascimento a confirmar* (entraram com 01/01/2000)', nascConfirmar, '') : '');

  return `📋 *Resumo do dia — ${dataStr}*\n\n`
    + bloco('🔁 *Reposições*', reposicoes, semNada('reposicoes', 'nenhuma reposição hoje')) + '\n\n'
    + bloco('✅ *Experimentais que fizeram aula*', fizeram, 'nenhuma') + '\n\n'
    + bloco('❌ *Experimentais que faltaram*', faltaram, 'nenhuma') + '\n\n'
    + bloco('🎉 *Fechou contrato*', fecharam, semNada('fecharam', 'nenhum fechamento hoje')) + '\n\n'
    + bloco('✂️ *Rescisões*', rescisoes, semNada('rescisoes', 'nenhuma rescisão hoje')) + '\n\n'
    + bloco(`📅 *Experimentais de amanhã${dmAmanha ? ' (' + dmAmanha + ')' : ''}*`, amanha, semNada('amanha', 'nenhuma agendada para amanhã')) + '\n\n'
    + bloco('🔒 *Trancadas hoje*', trancadas, semNada('trancadas', 'nenhuma trancada hoje'))
    + extra;
}

/**
 * Loja no Fitily: aulas do dia que já terminaram e não tiveram a chamada feita
 * (/schedule → attendance.taken = false). Sem o campo attendance (Fitily antigo), nada.
 * FIT-11 (decisão do dono, 15/12/2026).
 */
function aulasSemChamada(aulas, iso, agoraHHMM) {
  return (aulas || []).filter(a => a && a.date === iso && a.attendance && a.attendance.taken === false
    && String(a.endTime || a.startTime || '').slice(0, 5) <= agoraHHMM)
    .map(a => ({ time: String(a.startTime || '').slice(0, 5), aula: a.classTypeName || a.classTypeCode || '', prof: a.instructorName || '' }));
}
function nascimentoAConfirmar(iso) {
  try {
    const o = JSON.parse(require('fs').readFileSync(require('path').resolve(__dirname, '..', 'data', 'fitily-nascimento-a-confirmar.json'), 'utf8'));
    return (o.itens || []).filter(x => x.dia === iso).map(x => ({ nome: x.nome }));
  } catch (_) { return []; }
}

// Ficha da lead guardada pela SoFIA no agendamento (sofia-fichas.json), casada
// pelo NOME do EVO: mesmo primeiro nome e mais um nome em comum (ou nome único).
// A mais recente vence. Remarcou? A lista de amanhã vem do EVO, então a ficha
// aparece na véspera da nova data.
const palavrasNome = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !['da', 'de', 'do', 'das', 'dos'].includes(w));
function fichaPorNome(nome, fichas) {
  const a = palavrasNome(nome);
  if (!a.length) return null;
  let melhor = null;
  for (const f of Object.values(fichas || {})) {
    const b = palavrasNome(f && f.nome);
    if (!b.length || b[0] !== a[0] || !f.campos) continue;
    const comuns = b.filter(w => a.includes(w)).length;
    if (comuns < 2 && Math.min(a.length, b.length) > 1) continue;
    if (!melhor || (f.em || 0) > (melhor.em || 0)) melhor = f;
  }
  return melhor ? melhor.campos : null;
}

async function coletar(dataStr) {
  const scraper = require('./fonte-robo').novoLeitor(); // EVO ou Fitily (FIT-07)
  try {
    await scraper.init();
    await scraper.login();

    // 1) Experimentais do dia (agenda de experimentais): fizeram / faltaram / fecharam
    await scraper.navigateToExperimental();
    await scraper.changeDateFilter(dataStr);
    await scraper.sleep(3000);
    const todas = await scraper.extractClassList();
    console.log(`   Total de linhas na agenda de experimentais: ${todas.length}`);
    const statuses = [...new Set(todas.map(c => c.status).filter(Boolean))];
    console.log(`   🔎 Status vistos: ${statuses.join(', ') || '(nenhum)'}`);

    const naoLidas = []; // partes que o sistema não devolveu
    // 2) Reposições do dia (tela Grade > Horários) → [{ nome, horario }]
    let reposicoes = [];
    try {
      const reps = await scraper.getReposicoesGrade(dataStr);
      reposicoes = reps.map(r => ({ name: r.nome, time: r.horario, status: r.status }));
    } catch (e) {
      naoLidas.push('reposicoes');
      console.log(`   ⚠️  Falha ao ler reposições na Grade: ${e.message}`);
    }

    // 3) Contratos fechados no dia (Gerencial > Vendas) — TODAS as alunas
    let fecharam = [];
    try {
      const contratos = await scraper.getContratosDoDia(dataStr);
      fecharam = contratos.map(c => ({ name: c.nome, contrato: c.contrato }));
    } catch (e) {
      naoLidas.push('fecharam');
      console.log(`   ⚠️  Falha ao ler contratos do dia: ${e.message}`);
    }

    // 4) Rescisões do dia (Gerencial > Cancelamentos)
    let rescisoes = [];
    try {
      const rs = await scraper.getRescisoesDoDia(dataStr);
      rescisoes = rs.map(r => ({ name: r.nome, contrato: r.contrato }));
    } catch (e) {
      naoLidas.push('rescisoes');
      console.log(`   ⚠️  Falha ao ler rescisões do dia: ${e.message}`);
    }

    // 5) Experimentais AGENDADAS para AMANHÃ (agenda de experimentais, status Agendado)
    const amanhaData = proximoDia(dataStr);
    let amanha = [];
    try {
      amanha = await scraper.getAgendadasNaData(amanhaData); // [{ name, time }]
    } catch (e) {
      naoLidas.push('amanha');
      console.log(`   ⚠️  Falha ao ler experimentais de amanhã: ${e.message}`);
    }

    // 6) Trancamentos VIGENTES hoje (Gerencial > Suspensões) — reusa a MESMA
    //    sessão logada (scraper.page). dias=0 → só quem está trancada no dia.
    let trancadas = [];
    try {
      const { coletarTrancamentos } = require('./suspensoes');
      const list = scraper.ehFitily ? await scraper.coletarTrancamentos(0) : await coletarTrancamentos(0, scraper.page);
      trancadas = list.map(t => ({ name: t.nome, fim: t.fim, motivo: t.motivo }));
    } catch (e) {
      naoLidas.push('trancadas');
      console.log(`   ⚠️  Falha ao ler trancadas do dia: ${e.message}`);
    }

    // 7) Loja no Fitily: aulas sem chamada, PAR-Q sem link e nascimento a confirmar.
    let semChamada = [], parqSemLink = [], nascConfirmar = [];
    if (scraper.ehFitily) {
      const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(dataStr);
      const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : '';
      const hoje = require('./relogio').hojeSP();
      const agoraHHMM = iso < hoje ? '99:99' : new Date(require('./relogio').agora()).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false });
      try { semChamada = aulasSemChamada(await require('./fitily-api').aulas(iso, iso), iso, agoraHHMM); }
      catch (e) { console.log(`   ⚠️  Falha ao ler a chamada das aulas: ${e.message}`); }
      try { parqSemLink = require('./fitily-parq').pendenciasDoDia(iso); } catch (_) {}
      nascConfirmar = nascimentoAConfirmar(iso);
    }

    // Descarta lançamentos de teste (ex.: "ZeeTech Experimental") nas experimentais.
    const ehTeste = (c) => /zeetech|\bteste\b/i.test(c.name || '');
    return {
      reposicoes,
      fizeram: todas.filter(c => fezAula(c) && !ehTeste(c)),
      faltaram: todas.filter(c => faltou(c) && !ehTeste(c)),
      fecharam,
      rescisoes,
      amanha: (() => {
        let fichas = {}; try { fichas = require('./sofia-editor').lerFichas(); } catch (_) {}
        return amanha.filter(c => !ehTeste(c)).map(c => ({ ...c, ficha: fichaPorNome(c.name, fichas) }));
      })(),
      amanhaData,
      trancadas: trancadas.filter(c => !ehTeste(c)),
      semChamada, parqSemLink, nascConfirmar, naoLidas,
    };
  } finally {
    await scraper.close();
  }
}

async function runResumoDia() {
  const dataStr = argData || (() => {
    const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  })();

  console.log('\n╔═══════════════════════════════════════════════════╗');
  console.log('║   RESUMO DO DIA → Grupo da Equipe                 ║');
  console.log('╚═══════════════════════════════════════════════════╝');
  console.log(`   Grupo: ${GRUPO()} | data: ${dataStr} | ${DRY ? '🧪 DRY (não envia)' : '🚀 ENVIO'}\n`);

  // Retry: o login do EVO às vezes dá timeout por instabilidade. Tenta até 3x.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let cats, ultimoErro;
  for (let i = 1; i <= 3; i++) {
    try { cats = await coletar(dataStr); break; }
    catch (e) {
      ultimoErro = e;
      console.log(`   ⚠️  Tentativa ${i}/3 falhou: ${e.message}`);
      if (e && e.evoLogin) break; // senha recusada / código não digitado: tentar de novo só piora
      if (i < 3) { console.log('   ⏳ aguardando 30s antes de tentar de novo...'); await sleep(30000); }
    }
  }
  if (!cats) throw ultimoErro;
  console.log(`   🔁 Reposições: ${cats.reposicoes.length} | ✅ Fizeram: ${cats.fizeram.length} | ❌ Faltaram: ${cats.faltaram.length} | 🎉 Fecharam: ${cats.fecharam.length} | ✂️ Rescisões: ${(cats.rescisoes || []).length} | 📅 Amanhã: ${(cats.amanha || []).length} | 🔒 Trancadas: ${(cats.trancadas || []).length}\n`);

  const msg = montarMensagem(cats, dataStr);
  console.log('─── Mensagem ─────────────────────────────────────');
  console.log(msg);
  console.log('──────────────────────────────────────────────────\n');

  const totalRelevante = cats.reposicoes.length + cats.fizeram.length + cats.faltaram.length + cats.fecharam.length + (cats.rescisoes || []).length + (cats.amanha || []).length + (cats.semChamada || []).length + (cats.naoLidas || []).length; // leitura que falhou também é notícia
  if (totalRelevante === 0) {
    console.log('📭 Nada de experimental/reposição hoje — NÃO enviei (evita resumo vazio).\n');
    return { enviado: false, total: 0 };
  }

  if (DRY) { console.log('🧪 DRY — não enviei nada.\n'); return { enviado: false, dry: true }; }

  const wa = require('./wa-client');
  await wa.initWhatsApp();
  await wa.sendGrupo(GRUPO(), msg);
  console.log(`✅ Resumo do dia enviado no grupo "${GRUPO()}".\n`);
  return { enviado: true, total: totalRelevante };
}

module.exports = { runResumoDia, montarMensagem, fichaPorNome, aulasSemChamada };

if (require.main === module) {
  runResumoDia()
    .then(() => { if (DRY) process.exit(0); })
    .catch(err => { console.error('\n❌ Erro fatal:', err && err.message); if (err && err.stack) console.error(err.stack); process.exit(1); });
}
