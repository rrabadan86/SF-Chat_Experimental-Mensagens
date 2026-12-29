/**
 * Convocatória do CIRCUITO no grupo do WhatsApp "Circuito Slim".
 *
 *  • Quarta 16:15 → convocatória: lê na Grade > Horários a PROFESSORA e o HORÁRIO
 *                   do Circuito de sábado, monta a mensagem e posta no grupo
 *                   (@marcando a professora, se o telefone estiver configurado).
 *  • Sexta  16:15 → lembrete "É amanhã!" (usa o horário lido na quarta).
 *
 * Uso manual:
 *   node src/enviar-circuito.js --convocacao --dry     # lê e imprime (não envia)
 *   node src/enviar-circuito.js --convocacao --enviar  # posta no grupo
 *   node src/enviar-circuito.js --lembrete --dry
 *   node src/enviar-circuito.js --lembrete --enviar
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const EvoScraper = require('./evo-scraper');
const config = require('./config');
const notif = require('./notificar');

// Nome do grupo do Circuito: editável no painel (data/grupos.json) > .env > padrão.
// GRP-04: o nome é lido a CADA envio (o painel troca e vale na hora, sem reiniciar o robô).
const GRUPO = () => require('./grupos').circuito();
const CHAVE = (process.env.CIRCUITO_ATIVIDADE || 'circuito').toLowerCase(); // atividade a procurar
const HORA_PADRAO = process.env.CIRCUITO_HORA || '09:45';                   // reserva se não achar
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const STATE_FILE = path.join(DATA_DIR, 'circuito.json');

// ─── Formatação e mensagens ───────────────────────────────────────────────
// "09:45" → "09h45"  |  "10:00" → "10h"
function fmtHora(h) {
  const s = String(h || HORA_PADRAO).trim();
  const m = s.match(/(\d{1,2}):(\d{2})/);
  if (!m) return s;
  return `${m[1]}h${m[2]}`.replace(/h00$/, 'h');
}

// Textos vêm do cofre central (editáveis no painel). A convocatória tem a
// @menção da professora no lugar do marcador {professora}: partesConvocacao()
// devolve { antes, depois } quebrado nesse ponto para a menção nativa.
const mensagens = require('./mensagens');
function partesConvocacao(horaFmt) { return mensagens.partes('circuito_convocacao', { hora: horaFmt }, 'professora'); }
function msgConvocacao(professora, horaFmt) { return mensagens.render('circuito_convocacao', { professora, hora: horaFmt }); }
function partesLembrete(horaFmt) { return mensagens.partes('circuito_lembrete', { hora: horaFmt }, 'professora'); }
function msgLembrete(professora, horaFmt) { return mensagens.render('circuito_lembrete', { professora, hora: horaFmt }); }

// O partes() quebra o texto no PRIMEIRO {professora} (que vira a @menção nativa).
// Se o texto (editado no painel) tiver MAIS de um {professora}, os restantes ficam
// literais em "antes/depois" — aqui trocamos esses pelo NOME da professora (não se
// @marca a mesma pessoa várias vezes). Corrige o 2º {professora} saindo "{professora}".
function trocarRestoProfessora(parte, professora) {
  return String(parte || '').split('{professora}').join(professora || '');
}

// ─── Telefone da professora (para @marcar) ────────────────────────────────
// PROFESSORAS_TEL no .env (JSON: {"raissa":"5562...","taynara":"..."}), buscado
// pelo PRIMEIRO nome (minúsculo). Sem telefone → mensagem com o nome, sem @.
function mapaProfessorasTel() {
  try {
    if (process.env.PROFESSORAS_TEL) return JSON.parse(process.env.PROFESSORAS_TEL);
  } catch (e) {
    console.warn('⚠️  PROFESSORAS_TEL inválido no .env (ignorando):', e.message);
  }
  return {};
}
function telefoneDaProfessora(nome) {
  const m = mapaProfessorasTel();
  const inteiro = (nome || '').trim().toLowerCase();
  return m[inteiro.split(/\s+/)[0]] || m[inteiro] || null;
}

// ─── Estado (compartilha o horário lido na quarta com o lembrete de sexta) ─
function salvarEstado(professora, horario, temCircuito) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify({ professora, horario, temCircuito: temCircuito !== false, ts: new Date().toISOString() }, null, 2), 'utf8');
  } catch (_) { /* estado é só conveniência */ }
}
function lerEstado() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (_) { return {}; }
}

// ─── Lê PROFESSORA + HORÁRIO do Circuito de sábado na Grade > Horários ─────
async function buscarCircuito(scraper) {
  const base = scraper.appOrigin || config.evo.url;
  const url = `${base}/${config.evo.appBase}/grade/horarios`;
  await scraper.page.goto(url, { waitUntil: 'networkidle2' });
  await scraper.sleep(5000);
  if (await scraper.isOnLoginPage()) {
    await scraper.login();
    await scraper.page.goto(url, { waitUntil: 'networkidle2' });
    await scraper.sleep(5000);
  }
  await scraper.dismissSurveyModal();
  await scraper.sleep(1500);

  // Garante a visão SEMANA (mostra o sábado da semana atual).
  await scraper.page.evaluate(() => {
    for (const el of document.querySelectorAll('button,a,span,div,li')) {
      if ((el.textContent || '').trim().toUpperCase() === 'SEMANA' && (el.offsetWidth > 0 || el.offsetHeight > 0)) {
        (el.closest('button,a,[role="button"],li') || el).click();
        return;
      }
    }
  });
  await scraper.sleep(3500);

  return scraper.page.evaluate((chave) => {
    // Sanidade: uma grade carregada tem VÁRIOS horários (HH:MM). Se quase não há,
    // a página provavelmente não carregou — devolvemos gradeVazia para o chamador
    // NÃO concluir "sem Circuito" por engano (seria um soluço, não a grade real).
    const corpo = document.body.innerText || '';
    const nTimes = (corpo.match(/\d{1,2}:\d{2}/g) || []).length;
    const gradeVazia = nTimes < 2;
    const cards = [];
    for (const el of document.querySelectorAll('div,td,li,a')) {
      const t = (el.innerText || '').trim();
      if (!t.toLowerCase().includes(chave)) continue;
      if (el.children.length > 10) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.width > 500 || r.height <= 0) continue;
      const lines = t.split('\n').map(s => s.trim()).filter(Boolean);
      const ai = lines.findIndex(l => l.toLowerCase().includes(chave)); // linha da atividade
      if (ai < 0) continue;
      // professora = 1ª linha após a atividade que não seja horário/ocupação/número
      let prof = '';
      for (let j = ai + 1; j < lines.length; j++) {
        const l = lines[j];
        if (/\d{1,2}:\d{2}/.test(l) || /^\d+\s*\/\s*\d+$/.test(l) || /^\d+$/.test(l)) continue;
        prof = l; break;
      }
      // horário = 1º HH:MM do card (início da aula: "09:45 - 10:45" → 09:45)
      let horario = '';
      for (const l of lines) { const m = l.match(/(\d{1,2}:\d{2})/); if (m) { horario = m[1]; break; } }
      cards.push({ prof, horario, x: Math.round(r.left), raw: lines.join(' | ') });
    }
    if (cards.length === 0) return { temCircuito: false, professora: null, horario: null, debug: [], gradeVazia };
    cards.sort((a, b) => b.x - a.x); // sábado é a última coluna (mais à direita)
    const c = cards[0];
    return { temCircuito: true, professora: (c.prof || '').trim() || null, horario: c.horario || null, debug: cards.map(x => x.raw).slice(0, 4), gradeVazia };
  }, CHAVE);
}

// Abre a grade e devolve se o SÁBADO tem Circuito: { gradeOk, gradeVazia, temCircuito,
// professora, horario }. gradeOk=false → não consegui ler (erro/login). gradeVazia=true
// → a grade não carregou direito (não dá pra confiar no "sem Circuito"). Fecha o scraper.
async function checarGradeSabado() {
  const scraper = require('./fonte-robo').novoLeitor(); // EVO ou Fitily (FIT-07)
  try {
    await scraper.init();
    await scraper.login();
    if (scraper.ehFitily) {   // Fitily: a aula de Circuito do sábado desta semana, pela API
      const { hojeSP, diaSemana } = require('./relogio');
      const hoje = hojeSP();
      return await scraper.circuitoNoDia(hojeSP((6 - diaSemana(hoje) + 7) % 7));
    }
    const res = await buscarCircuito(scraper);
    return Object.assign({ gradeOk: true }, res || { temCircuito: false, professora: null, horario: null, gradeVazia: true });
  } catch (e) {
    return { gradeOk: false, erro: (e && e.message) || String(e), temCircuito: false, gradeVazia: true };
  } finally {
    try { await scraper.close(); } catch (_) {}
  }
}

// ─── Jobs ─────────────────────────────────────────────────────────────────
async function runCircuitoConvocacao({ dry = false } = {}) {
  console.log('\n╔═══════════════════════════════════════════════════╗');
  console.log('║   CIRCUITO — Convocatória (quarta)                ║');
  console.log('╚═══════════════════════════════════════════════════╝');

  // 1) ANTES de tudo: o sábado tem Circuito na grade? (agora não é todo sábado.)
  const g = await checarGradeSabado();
  if (!g.gradeOk || g.gradeVazia) {
    notif.alertar('Circuito: não consegui checar a grade',
      'Não consegui ler a Grade > Horários para saber se há Circuito no sábado. A convocatória NÃO foi enviada — confira manualmente e, se houver, envie pelo painel.',
      { tags: 'warning' });
    console.log(`   ⚠️  Grade não lida (${g.erro || 'vazia'}) — convocatória NÃO enviada.`);
    return;
  }
  if (!g.temCircuito) {
    console.log('   ⏭️  Sem Circuito no sábado (não está na grade) — convocatória NÃO enviada.');
    salvarEstado(null, null, false); // o lembrete de sexta também vai pular
    return;
  }
  console.log(`   ✅ Circuito de sábado NA GRADE → professora: ${g.professora || '(?)'} | horário: ${g.horario || '(?)'}`);
  if (g.debug) console.log(`   🔎 cards: ${g.debug.join('  //  ')}`);

  let professora = g.professora, horario = g.horario;
  if (!professora) {
    professora = process.env.CIRCUITO_PROFESSORA_PADRAO || '';
    if (!professora) {
      notif.alertar('Circuito: professora não encontrada',
        'Há Circuito no sábado, mas não achei o nome da professora na Grade. A convocatória NÃO foi enviada. '
        + 'Confira a Grade > Horários ou defina CIRCUITO_PROFESSORA_PADRAO no .env.',
        { tags: 'warning' });
      console.log('   ❌ Sem professora e sem fallback — convocatória NÃO enviada.');
      return;
    }
    console.log(`   ↪️  Usando professora padrão do .env: ${professora}`);
  }

  const horaFmt = fmtHora(horario);
  salvarEstado(professora, horario || HORA_PADRAO, true); // guarda para o lembrete de sexta

  const tel = telefoneDaProfessora(professora);
  const msg = msgConvocacao(professora, horaFmt);
  console.log('\n--- MENSAGEM ---\n' + msg + '\n----------------');
  console.log(tel ? '   👤 Vai @marcar a professora (tel configurado).' : '   ℹ️  Sem telefone da professora no .env → sai sem @ (só o nome).');
  if (dry) { console.log('🧪 DRY — nada enviado.'); return; }

  const wa = require('./wa-client');
  const foto = mensagens.fotoPath('circuito_convocacao'); // flyer opcional (painel)
  if (tel) {
    const g = await wa.acharGrupo(GRUPO());
    if (!g) throw wa.erroGrupoNaoAchado(GRUPO());
    const { antes, depois } = partesConvocacao(horaFmt);
    const antesN = trocarRestoProfessora(antes, professora);
    const depoisN = trocarRestoProfessora(depois, professora);
    if (foto) await wa.sendGrupoMidiaComMencao(g.id, foto, antesN, depoisN, tel);
    else await wa.sendGrupoComMencao(g.id, antesN, depoisN, tel);
    console.log(`✅ Convocatória enviada no grupo "${GRUPO()}" com @menção da professora${foto ? ' + foto' : ''}.`);
  } else {
    if (foto) await wa.sendGrupoMidia(GRUPO(), foto, msg);
    else await wa.sendGrupo(GRUPO(), msg);
    console.log(`✅ Convocatória enviada no grupo "${GRUPO()}" (sem @ — telefone não configurado)${foto ? ' + foto' : ''}.`);
  }
}

async function runCircuitoLembrete({ dry = false } = {}) {
  console.log('\n╔═══════════════════════════════════════════════════╗');
  console.log('║   CIRCUITO — Lembrete (sexta)                     ║');
  console.log('╚═══════════════════════════════════════════════════╝');

  // ANTES de lembrar, confirma de novo na grade que o sábado tem Circuito (pode ter
  // mudado desde quarta). Se não conseguir ler agora, cai no que a convocatória achou.
  const g = await checarGradeSabado();
  const est = lerEstado();
  let temCircuito, horario, professora;
  if (g.gradeOk && !g.gradeVazia) {
    temCircuito = g.temCircuito;
    horario = g.horario || est.horario || HORA_PADRAO;
    professora = g.professora || est.professora || '';
  } else {
    temCircuito = est.temCircuito !== false; // sem leitura agora: respeita o "não" da quarta; senão assume que tem
    horario = est.horario || HORA_PADRAO;
    professora = est.professora || '';
    console.log(`   ⚠️  Não consegui checar a grade agora (${g.erro || 'vazia'}) — usando o estado da quarta (temCircuito=${temCircuito}).`);
  }
  if (!professora) professora = process.env.CIRCUITO_PROFESSORA_PADRAO || '';

  if (!temCircuito) {
    console.log('   ⏭️  Sem Circuito no sábado — lembrete NÃO enviado.');
    return;
  }
  console.log(`   ✅ Circuito confirmado no sábado — professora: ${professora || '(?)'} | horário: ${horario}`);

  const horaFmt = fmtHora(horario);
  // Só @marca se o texto do lembrete tiver o marcador {professora}, se há professora
  // resolvida E se o telefone dela está configurado. Caso contrário, envia texto puro.
  const temMarcador = /\{professora\}/.test(mensagens.texto('circuito_lembrete'));
  const tel = professora ? telefoneDaProfessora(professora) : null;
  const msg = msgLembrete(professora, horaFmt);
  console.log('\n--- MENSAGEM ---\n' + msg + '\n----------------');
  if (temMarcador && professora) {
    console.log(tel ? '   👤 Vai @marcar a professora (tel configurado).' : '   ℹ️  Sem telefone da professora no .env → sai sem @ (só o nome).');
  }
  if (dry) { console.log('🧪 DRY — nada enviado.'); return; }

  const wa = require('./wa-client');
  const foto = mensagens.fotoPath('circuito_lembrete'); // flyer opcional (painel)
  if (temMarcador && tel) {
    const grp = await wa.acharGrupo(GRUPO());
    if (!grp) throw wa.erroGrupoNaoAchado(GRUPO());
    const { antes, depois } = partesLembrete(horaFmt);
    const antesN = trocarRestoProfessora(antes, professora);
    const depoisN = trocarRestoProfessora(depois, professora);
    if (foto) await wa.sendGrupoMidiaComMencao(grp.id, foto, antesN, depoisN, tel);
    else await wa.sendGrupoComMencao(grp.id, antesN, depoisN, tel);
    console.log(`✅ Lembrete enviado no grupo "${GRUPO()}" com @menção da professora${foto ? ' + foto' : ''}.`);
  } else {
    if (foto) await wa.sendGrupoMidia(GRUPO(), foto, msg);
    else await wa.sendGrupo(GRUPO(), msg);
    console.log(`✅ Lembrete enviado no grupo "${GRUPO()}"${temMarcador && professora && !tel ? ' (sem @ — telefone não configurado)' : ''}${foto ? ' + foto' : ''}.`);
  }
}

module.exports = { runCircuitoConvocacao, runCircuitoLembrete, buscarCircuito, checarGradeSabado, msgConvocacao, msgLembrete };

// ─── CLI ──────────────────────────────────────────────────────────────────
if (require.main === module) {
  const args = process.argv.slice(2);
  const dry = !args.includes('--enviar');
  const ehLembrete = args.includes('--lembrete');
  (async () => {
    try {
      if (!dry) await require('./wa-client').initWhatsApp();
      if (ehLembrete) await runCircuitoLembrete({ dry });
      else await runCircuitoConvocacao({ dry });
    } catch (e) {
      console.error('❌ erro:', e.message);
    } finally {
      if (!dry) { try { await require('./wa-client').destroy(); } catch (_) {} }
      process.exit(0);
    }
  })();
}
