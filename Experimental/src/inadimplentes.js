/**
 * Inadimplentes — lê no EVO quem está com débito VENCIDO e monta a cobrança certa:
 *
 *   • RECORRENTE (cartão) → segmentação salva "Com débito". Para quem é recorrente
 *     (contrato "...RECORRENTE"), gera o LINK de pagamento (evo-totem) e manda a
 *     mensagem `cobranca_recorrente` (com link). ⚠️ "ENVIAR COBRANÇA" só GERA o
 *     link, não cobra. NUNCA clica "Receber"/"Confirmar" nem marca checkbox.
 *
 *   • BOLETO (pix/boleto) → tela global de boletos (Financeiro → Boletos →
 *     Integração Bancária, API CarregarListaBoletos), que lista TODOS os boletos em
 *     aberto. Para cada boleto vencido/que vence hoje, abre a ficha da aluna (busca
 *     pelo ID do cliente) e lê o `urlBoleto` (pjbank) + telefone. Manda:
 *       - `cobranca_boleto`      se já venceu há X+ dias (X configurável), ou
 *       - `cobranca_boleto_hoje` se vence HOJE.
 *     ⚠️ Nunca clica em excluir/lixeira/cancelar/estornar/baixar.
 *
 *   • SALDO DEVEDOR (nem recorrente, nem boleto — ex.: plano pago na recepção por
 *     PIX) → quem sobrou da "Com débito": abre o perfil, pega a parcela vencida mais
 *     antiga e a soma das vencidas e manda `cobranca_saldo` (sem link; o texto diz
 *     como pagar). Mesmo limite de "vencido há X+ dias".
 *
 * Fonte dos dados (tudo interceptando a API interna do EVO, como os outros jobs).
 *
 * Uso:
 *   node src/inadimplentes.js            → só lê e imprime (dry, NÃO envia, NÃO cobra)
 *   node src/inadimplentes.js --enviar   → enfileira na fila da SoFIA (ela envia)
 *
 * O ENVIO de WhatsApp é feito pela SoFIA (consumidor em ChatBot/sofia-listener.ts),
 * pelo NÚMERO dela — não pelo WhatsApp do robô (recepção).
 */

const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
puppeteer.use(StealthPlugin());

const fs = require('fs');
const path = require('path');
const config = require('./config');
const { fecharPopupNovaTela } = require('./evo-popup');
const { coletarTodasPaginas } = require('./evo-paginas');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Limite "vencido há X+ dias" — configurável no painel (data/inadimplentes-config.json).
const cfg = require('./inadimplentes-config');
// Regra: a cobrança é reenviada TODO DIA enquanto o débito continua em aberto, mas
// no máximo UMA vez por dia (não duplica no mesmo dia). Até a aluna pagar.
// Mesmo dia (fuso de São Paulo) que um ISO?
function mesmoDiaSp(iso) {
  if (!iso) return false;
  const fmt = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); // YYYY-MM-DD
  try { return fmt(new Date(iso)) === require('./relogio').hojeSP(); } catch (_) { return false; }
}
// Fila de cobrança consumida pela SoFIA (envia pelo NÚMERO dela, não o do robô).
const OUTBOX_FILE = process.env.COBRANCA_OUTBOX_FILE || path.resolve(__dirname, '..', 'data', 'cobranca-outbox.jsonl');
// Estado dos envios (por idCliente) — gitignored, por VPS. Escrito pela SoFIA SÓ
// quando ela confirma o envio (ChatBot/sofia-listener.ts: marcarCobrancaEnviada).
const ENVIADOS_FILE = path.resolve(__dirname, '..', 'data', 'inadimplentes-enviados.json');
function lerEnviados() { try { const o = JSON.parse(fs.readFileSync(ENVIADOS_FILE, 'utf8')); return (o && typeof o === 'object') ? o : {}; } catch (_) { return {}; } }
// idClientes que já estão na fila (cobranca-outbox.jsonl), aguardando envio — para
// não enfileirar de novo a mesma aluna antes de a SoFIA processar.
function lerPendentesOutbox() {
  const set = new Set();
  try {
    const txt = fs.readFileSync(OUTBOX_FILE, 'utf8');
    for (const l of txt.split('\n')) { const s = l.trim(); if (!s) continue; try { const o = JSON.parse(s); if (o && o.idCliente != null) set.add(String(o.idCliente)); } catch (_) {} }
  } catch (_) {}
  return set;
}
// O EVO costuma guardar o nome TODO EM MAIÚSCULAS ("PATRICIA N M TORRES") → "Patricia".
const primeiroNome = (nome) => {
  const p = String(nome || '').trim().split(/\s+/)[0] || '';
  return p && p === p.toUpperCase() ? p.charAt(0) + p.slice(1).toLowerCase() : p;
};
const soDigitos = (s) => String(s || '').replace(/\D/g, '');
// Valor em Real (ex.: 647 -> "R$ 647,00"). Vazio se não houver valor.
const fmtBRL = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '';
  return 'R$ ' + v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
};

// Dias de atraso entre uma data (ISO) e hoje, no fuso de São Paulo (só data).
// Corpo da CarregarListaBoletos com período amplo (últimos `janela` dias até hoje)
// e página grande, mantendo o formato de data e os demais campos que a tela usa.
function corpoAmplo(corpo, janela) {
  try {
    const p = new URLSearchParams(corpo);
    const agora = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
    const ini = new Date(agora.getTime() - janela * 86400000);
    const fmt = (d, iso) => iso ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const datas = [...p.entries()].filter(([, v]) => /^\d{2}\/\d{2}\/\d{4}|^\d{4}-\d{2}-\d{2}/.test(v));
    for (const [k, v] of datas) {
      const iso = /^\d{4}-/.test(v);
      if (/ini|inicio|start|^de$|_de$|from/i.test(k)) p.set(k, fmt(ini, iso));
      else if (/fim|final|end|ate|até|^to$|_to$/i.test(k)) p.set(k, fmt(agora, iso));
    }
    for (const k of ['pageSize', 'take', 'PageSize']) if (p.has(k)) p.set(k, '1000');
    if (p.has('page')) p.set('page', '1');
    return p.toString();
  } catch (_) { return null; }
}
// Só nomes dos campos e as datas (para o log; sem dados de aluna).
// O EVO passou a exigir o token anti-falsificação na busca de boletos (Bueno, 09/12/2026:
// "The required anti-forgery form field \"__RequestVerificationToken\" is not present" → só
// a carga padrão de 30 dias e os boletos mais antigos ficavam sem cobrança). A tela manda o
// token num cabeçalho; repetimos o mesmo cabeçalho e, se a página tiver o campo, ele no corpo.
function tokenDosCabecalhos(h) {
  for (const [k, v] of Object.entries(h || {})) if (/verificationtoken|xsrf|csrf/i.test(k) && v) return { nome: k, valor: String(v) };
  return null;
}
function comToken(corpo, tokenCab, tokenPagina) {
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' };
  if (tokenCab) headers[tokenCab.nome] = tokenCab.valor;
  else if (tokenPagina) headers.RequestVerificationToken = tokenPagina;
  let body = corpo;
  if (tokenPagina && !/(^|&)__RequestVerificationToken=/.test(body)) body += '&__RequestVerificationToken=' + encodeURIComponent(tokenPagina);
  return { headers, body };
}
function resumoCorpo(corpo) {
  try { return [...new URLSearchParams(corpo).entries()].map(([k, v]) => /\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2}|^(true|false|\d{1,4})$/.test(v) ? `${k}=${v}` : k).join('&').slice(0, 400); } catch (_) { return '?'; }
}
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function diasDeAtraso(iso) {
  if (!iso) return null;
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const venc = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const agoraSp = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  const hoje = Date.UTC(agoraSp.getFullYear(), agoraSp.getMonth(), agoraSp.getDate());
  return Math.round((hoje - venc) / 86400000);
}
// "2026-09-25T..." → "25/09/2026"
function fmtData(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}
function ehRecorrente(contrato) { return /recorrente/i.test(String(contrato || '')); }

// Procura um telefone (10–13 dígitos) em qualquer campo "telefone/celular/fone/whatsapp".
function acharTelefone(obj, prof = 0) {
  if (!obj || typeof obj !== 'object' || prof > 6) return null;
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string' || typeof v === 'number') {
      if (/celular|telefone|fone|whats|ddd.?numero|numero.?ddd/i.test(k)) { const d = soDigitos(v); if (d.length >= 10 && d.length <= 13) return d; }
    } else if (v && typeof v === 'object') { const r = acharTelefone(v, prof + 1); if (r) return r; }
  }
  return null;
}

// aoTerminar(ctx, leitura): roda no FIM da leitura, ainda logado no EVO (usado pelo
// Bloqueio do app — bloqueio-app.js). leitura = { atrasos, semLeitura, completa }.
async function lerInadimplentes({ aoTerminar = null } = {}) {
  const diasMin = cfg.lerDias(); // limite configurável no painel
  console.log('\n═══════════════════════════════════════════════════');
  console.log('💳 Inadimplentes — lendo débitos vencidos no EVO...');
  console.log('═══════════════════════════════════════════════════');
  console.log(`   Recorrente e saldo devedor: vencido há ${diasMin}+ dia(s). Boleto: vencido há ${diasMin}+ dia(s) OU vence hoje.\n`);

  const browser = await puppeteer.launch({
    headless: 'new',
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1366,900'],
    defaultViewport: { width: 1366, height: 900 },
  });
  const page = await browser.newPage();
  await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
  page.setDefaultTimeout(60000); page.setDefaultNavigationTimeout(60000);

  // ── Interceptação das respostas que interessam ──────────────────────────
  let listaDevedoras = null;   // snapshot da segmentação "Com débito"
  const estadoSeg = { seq: 0, lista: null }; // respostas da lista (para ler TODAS as páginas)
  let perfilAtual = null;      // {vencimento, valor} do cliente em foco
  let linkAtual = null;        // link de cobrança (recorrente) do cliente em foco
  let listaBoletos = null;     // snapshot da tela global de boletos
  let boletosCliente = null;   // boletos (com urlBoleto) do cliente em foco
  let telefoneAtual = null;    // telefone do cliente em foco (para boleto)
  let corpoBoletosTela = null; // corpo da CarregarListaBoletos que a PRÓPRIA tela enviou (modelo p/ a busca ampla)
  let tokenBoletosTela = null; // cabeçalho anti-falsificação que a tela mandou junto
  page.on('request', (req) => {
    try {
      if (req.method() === 'POST' && /CarregarListaBoletos/i.test(req.url())) {
        if (!corpoBoletosTela) corpoBoletosTela = req.postData() || null;
        tokenBoletosTela = tokenDosCabecalhos(req.headers()) || tokenBoletosTela;
      }
    } catch (_) {}
  });
  page.on('response', async (res) => {
    try {
      if (res.status() !== 200) return;
      const url = res.url();
      const ct = (res.headers()['content-type'] || '').toLowerCase();
      if (!ct.includes('json')) return;

      if (/clientes-segmentacao\/obter-clientes/i.test(url)) {
        const d = JSON.parse(await res.text());
        const l = Array.isArray(d) ? d : (d.retorno || d.data || d.lista || []);
        if (Array.isArray(l) && l.length && l.length <= 80) { listaDevedoras = l; estadoSeg.lista = l; estadoSeg.seq++; }
        return;
      }
      if (/CarregarListaBoletos/i.test(url)) {
        const d = JSON.parse(await res.text());
        const l = Array.isArray(d) ? d : (d.Data || d.data || d.$values || d.retorno || d.lista || []);
        if (Array.isArray(l)) listaBoletos = l;
        return;
      }
      if (/\/api\/v1\/boletos/i.test(url)) {
        const d = JSON.parse(await res.text());
        const l = Array.isArray(d) ? d : (d.$values || d.retorno || d.data || d.lista || []);
        if (Array.isArray(l) && l.length) boletosCliente = l;
        return;
      }
      if (/recebimentos\/saldo-devedor\/dados-envio-cobranca/i.test(url)) {
        const d = JSON.parse(await res.text());
        const link = (d && (d.url || d.link)) || (typeof d === 'string' ? d : null);
        if (link && /^https?:\/\//.test(link)) linkAtual = link;
        return;
      }
      if (/\/clientes\/\d+\/perfil/i.test(url)) {
        const d = JSON.parse(await res.text());
        const itens = [];
        (function walk(o) {
          if (!o || typeof o !== 'object') return;
          if (Array.isArray(o)) { o.forEach(walk); return; }
          if (typeof o.vencimento === 'string' && /\d{4}-\d{2}-\d{2}/.test(o.vencimento)) itens.push(o);
          for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
        })(d);
        // Parcelas de saldo devedor (as que têm valor). O perfil lista também as que
        // AINDA vão vencer (ex.: 8 parcelas mensais): {valor} soma só as já vencidas.
        const debitos = itens.filter(it => typeof it.valorSaldoDevedor === 'number' && it.valorSaldoDevedor > 0);
        const base = debitos.length ? debitos : itens;
        let vmin = null, valor = 0;
        for (const it of base) {
          if (!vmin || it.vencimento < vmin) vmin = it.vencimento;
          const atraso = diasDeAtraso(it.vencimento);
          if (typeof it.valorSaldoDevedor === 'number' && atraso != null && atraso >= 0) valor += it.valorSaldoDevedor;
        }
        perfilAtual = vmin ? { vencimento: vmin, valor } : { vencimento: null, valor: 0 };
        const tel = acharTelefone(d); if (tel) telefoneAtual = tel;
        return;
      }
      // telefone pode vir noutra chamada do cliente (básico/cadastro)
      if (/\/clientes\/(cadastro\/)?\d+(\/|$|\?)/i.test(url) || /\/membros\/\d+/i.test(url)) {
        try { const d = JSON.parse(await res.text()); const tel = acharTelefone(d); if (tel) telefoneAtual = tel; } catch (_) {}
        return;
      }
    } catch (_) { /* respostas não-JSON */ }
  });

  // ── Helpers de navegação ────────────────────────────────────────────────
  const irPara = async (rota, ms = 6000) => { await page.evaluate((h) => { location.hash = h; }, `${config.evo.appBase}/${rota}`); await sleep(ms); await fecharPopupNovaTela(page); };
  const abrirComDebito = async () => {
    await irPara('clientes/segmentacao/clientes', 5000);
    for (let i = 0; i < 12; i++) {
      const ok = await page.evaluate(() => { for (const el of document.querySelectorAll('a,li,span,div,p')) { const t = (el.textContent || '').trim().toLowerCase().replace(/\s+/g, ' '); if (t === 'com débito' && el.children.length === 0 && (el.offsetWidth > 0 || el.offsetHeight > 0)) { el.scrollIntoView({ block: 'center' }); el.click(); return true; } } return false; });
      if (ok) break; await sleep(1500);
    }
    await sleep(4000);
  };
  const abrirFichaPorNome = async (nome) => {
    const clicou = await page.evaluate((nome) => { const n = nome.trim().toLowerCase(); for (const el of document.querySelectorAll('a,span,div,td')) { const t = (el.textContent || '').trim().toLowerCase().replace(/\s+/g, ' '); if (t === n && (el.offsetWidth > 0 || el.offsetHeight > 0)) { el.click(); return true; } } return false; }, nome);
    if (!clicou) return false;
    await sleep(5000); await fecharPopupNovaTela(page);
    await page.evaluate(() => { for (const el of document.querySelectorAll('button,a,span,div,li')) { const t = (el.textContent || '').trim().toLowerCase().replace(/\s+/g, ' '); if ((t === 'ver perfil' || t === 'person ver perfil') && (el.offsetWidth > 0 || el.offsetHeight > 0)) { el.click(); return; } } });
    await sleep(7000); await fecharPopupNovaTela(page);
    return true;
  };
  // Abre a ficha da aluna pela BUSCA (campo global que aceita nome/ID). Digita o
  // NOME, clica no resultado (de preferência a linha que contém o ID) e em "Ver
  // perfil" — como fizemos no diagnóstico que funcionou. Chega no perfil, o que
  // dispara /api/v1/boletos (urlBoleto) e as chamadas com o telefone.
  // Replica o fluxo do diagnóstico que funcionou: vai para a Segmentação de
  // clientes, digita o nome na busca global, clica no RESULTADO (nome exato →
  // senão primeiro+último) e em "Ver perfil". Chega no //perfil (dispara
  // /api/v1/boletos + telefone).
  const abrirFichaBusca = async (nome) => {
    await irPara('clientes/segmentacao/clientes', 6000);
    const campo = await page.$('input[placeholder*="Pesquise por nome" i], input[aria-label*="Pesquise por nome" i], input[placeholder*="esquise" i]');
    if (!campo) { console.log('      (não achei o campo de busca)'); return false; }
    await campo.click({ clickCount: 3 });
    await page.keyboard.press('Backspace').catch(() => {});
    await campo.type(String(nome), { delay: 55 });
    await sleep(5000); await fecharPopupNovaTela(page);
    const partes = semAcento(nome).split(/\s+/).filter(Boolean);
    const clicou = await page.evaluate(({ alvo, partes }) => {
      const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
      for (const el of document.querySelectorAll('a,td,span,div')) {
        const t = norm(el.textContent);
        if (t === alvo && (el.offsetWidth > 0 || el.offsetHeight > 0)) { el.scrollIntoView({ block: 'center' }); el.click(); return true; }
      }
      for (const el of document.querySelectorAll('a,td,span')) {
        const t = norm(el.textContent);
        if (partes[0] && t.includes(partes[0]) && t.includes(partes[partes.length - 1]) && (el.offsetWidth > 0 || el.offsetHeight > 0)) { el.scrollIntoView({ block: 'center' }); el.click(); return true; }
      }
      return false;
    }, { alvo: semAcento(nome), partes });
    if (!clicou) { console.log('      (não achei o resultado da busca)'); return false; }
    await sleep(5000); await fecharPopupNovaTela(page);
    await page.evaluate(() => { for (const el of document.querySelectorAll('button,a,span,div,li')) { const t = (el.textContent || '').trim().toLowerCase().replace(/\s+/g, ' '); if ((t === 'ver perfil' || t === 'person ver perfil') && (el.offsetWidth > 0 || el.offsetHeight > 0)) { el.click(); return; } } });
    await sleep(7000); await fecharPopupNovaTela(page);
    return /cadastro\/\d+/.test(page.url());
  };

  // Perfil da aluna (vencimento + saldo devedor): direto pelo ID — funciona para
  // quem está em qualquer página da segmentação. Se o perfil não vier, tenta pela
  // lista "Com débito" (só acha quem está na 1ª página).
  const abrirPerfil = async (c) => {
    perfilAtual = null;
    await irPara(`clientes/cadastro/${c.idCliente}//perfil`, 5000);
    for (let i = 0; i < 16 && !perfilAtual; i++) await sleep(500);
    if (!perfilAtual) {
      await abrirComDebito();
      if (await abrirFichaPorNome(c.nome)) for (let i = 0; i < 20 && !perfilAtual; i++) await sleep(500);
    }
    await fecharPopupNovaTela(page);
    return !!perfilAtual;
  };

  const resultados = [];
  const vistos = new Set(); // idCliente já incluído (dedup entre passes)
  // Para o Bloqueio do app: atraso de TODA aluna com débito (independe do link/
  // telefone e do "vencido há X+ dias" da cobrança) e quem não deu para ler.
  const atrasos = new Map();
  const semLeitura = new Set();
  let segCompleta = false;
  const anotarAtraso = (id, nome, dias, tipo, celular) => {
    if (!id || dias == null) return;
    const k = String(id); const a = atrasos.get(k);
    if (!a || dias > a.dias) atrasos.set(k, { id: k, nome, dias, tipo, celular: celular || (a && a.celular) || '' });
    else if (!a.celular && celular) a.celular = celular;
  };
  try {
    // 1) LOGIN
    console.log('🔐 Login no EVO...');
    await page.goto(`${config.evo.url}/${config.evo.loginPath}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await sleep(4000);
    await require('./evo-login').esperarFormLogin(page); // espera a tela de login (recarrega se o EVO demorar)
    await page.click('input#usuario, input[type="email"], input[type="text"]', { clickCount: 3 });
    require('./evo-login-estado').conferir(); // senha recusada pelo EVO? não insiste (evita bloquear o usuário)
    await page.type('input#usuario, input[type="email"], input[type="text"]', config.evo.email, { delay: 60 });
    await page.click('input#senha, input[type="password"]', { clickCount: 3 });
    await page.type('input#senha, input[type="password"]', config.evo.password, { delay: 60 });
    await page.evaluate(() => { for (const b of document.querySelectorAll('button')) { if (['ENTRAR', 'LOGIN', 'ACESSAR'].includes(b.textContent?.trim().toUpperCase())) { b.click(); return; } } document.querySelector('button[type="submit"], button.primary')?.click(); });
    try { await require('./evo-totp').preencher2FA(page); } catch (_) {}
    await page.waitForFunction(() => location.hash.includes('/inicio/') || location.hash.includes('/app/'), { timeout: 30000 });
    await sleep(3000); await fecharPopupNovaTela(page);
    console.log('✅ Login OK\n');

    // ════════ PASSO A — RECORRENTE (segmentação "Com débito") ════════
    await irPara('clientes/segmentacao/clientes', 7000);
    for (let i = 0; i < 12; i++) {
      const ok = await page.evaluate(() => { for (const el of document.querySelectorAll('a,li,span,div,p')) { const t = (el.textContent || '').trim().toLowerCase().replace(/\s+/g, ' '); if (t === 'com débito' && el.children.length === 0 && (el.offsetWidth > 0 || el.offsetHeight > 0)) { el.scrollIntoView({ block: 'center' }); el.click(); return true; } } return false; });
      if (ok) break; await sleep(1500);
    }
    await sleep(6000);
    // A segmentação pagina de 20 em 20: junta todas as páginas (antes só a 1ª).
    const pag = await coletarTodasPaginas(page, { estado: estadoSeg, log: (m) => console.log('   · ' + m) });
    const candidatas = pag.linhas.map(r => ({
      idCliente: r.idCliente, nome: r.nome,
      celular: soDigitos(r.celular || r.telefone || ''),
      contrato: String(r.contrato || '').replace(/\s+/g, ' ').trim(),
    })).filter(c => c.idCliente);
    console.log(`👥 "Com débito": ${candidatas.length} candidata(s)${pag.total ? ` (EVO informa ${pag.total})` : ''}.`);
    segCompleta = candidatas.length > 0 && (!pag.total || candidatas.length >= pag.total);

    for (const c of candidatas) {
      if (!ehRecorrente(c.contrato)) { console.log(`   ⏭️  ${c.nome}: não é recorrente (${c.contrato || 'contrato sem nome'}) — vai para boleto/saldo devedor.`); continue; }
      linkAtual = null;
      if (!(await abrirPerfil(c))) { semLeitura.add(String(c.idCliente)); console.log(`   ⚠️  ${c.nome}: não li o perfil (pulando).`); continue; }

      const dias = diasDeAtraso(perfilAtual.vencimento);
      if (perfilAtual.vencimento) anotarAtraso(c.idCliente, c.nome, dias, 'recorrente', c.celular); else semLeitura.add(String(c.idCliente));
      if (dias == null || dias < diasMin) { console.log(`   ⏭️  ${c.nome}: venc. ${fmtData(perfilAtual.vencimento)} (atraso ${dias}d) — < ${diasMin}d.`); continue; }

      // Gera o link SEM cobrar: Saldo devedor → "ENVIAR COBRANÇA".
      await irPara(`clientes/cadastro/${c.idCliente}//financeiro/saldodevedor`, 6000);
      await page.evaluate(() => { for (const el of document.querySelectorAll('button,a,[role="button"]')) { const t = (el.textContent || '').trim().toLowerCase().replace(/\s+/g, ' '); if ((t === 'enviar cobrança' || t === 'enviar cobranca') && (el.offsetWidth > 0 || el.offsetHeight > 0)) { el.scrollIntoView({ block: 'center' }); el.click(); return; } } });
      for (let i = 0; i < 20 && !linkAtual; i++) await sleep(500);
      await page.evaluate(() => { for (const el of document.querySelectorAll('button,a')) { const t = (el.textContent || '').trim().toLowerCase(); if (t === 'cancelar' && (el.offsetWidth > 0 || el.offsetHeight > 0)) { el.click(); return; } } });
      await page.keyboard.press('Escape').catch(() => {});

      if (!linkAtual) { console.log(`   ⚠️  ${c.nome}: recorrente vencida, mas NÃO consegui gerar o link (pulando).`); continue; }
      resultados.push({ idCliente: c.idCliente, nome: c.nome, celular: c.celular, tipo: 'recorrente', vencimento: perfilAtual.vencimento, vencimentoFmt: fmtData(perfilAtual.vencimento), diasAtraso: dias, valor: perfilAtual.valor, link: linkAtual });
      vistos.add(String(c.idCliente));
      console.log(`   💳 ${c.nome} | venc. ${fmtData(perfilAtual.vencimento)} (${dias}d) | recorrente | link OK`);
    }

    // ════════ PASSO B — BOLETO (tela global Integração Bancária) ════════
    // A tela usa um grid customizado; em vez de dirigi-lo, abrimos a tela (para
    // ativar a sessão) e REPETIMOS a própria requisição dela (CarregarListaBoletos,
    // POST form-urlencoded) com um período amplo e pageSize grande — pegando todos
    // os boletos EM ABERTO vencidos no período. A resposta vem em { Data: [...] }.
    console.log('\n🧾 Boletos — tela global (Integração Bancária)...');
    listaBoletos = null;
    await irPara('evo3/-Financeiro-Boletos-IntegracaoBancaria', 9000);
    for (let i = 0; i < 16 && !listaBoletos; i++) { await sleep(800); await fecharPopupNovaTela(page); }
    console.log(`   · carga automática (período padrão): ${listaBoletos ? listaBoletos.length + ' boleto(s)' : 'nada'}`);

    // A tela é um IFRAME do sistema legado (evo3). Repetimos a requisição DENTRO
    // desse iframe (mesma origem → sem CORS) com um período amplo e pageSize grande.
    const JANELA = parseInt(process.env.INADIMPLENTES_BOLETO_JANELA || '120', 10);
    const d2 = (dt) => `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
    const hojeSp = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
    const dtIni = d2(new Date(hojeSp.getTime() - JANELA * 86400000));
    const dtFim = d2(hojeSp);
    try {
      const frame = page.frames().find(f => /evo3\.w12app|\/Financeiro\//i.test(f.url())) || null;
      console.log(`   · iframe evo3: ${frame ? 'encontrado' : 'NÃO encontrado (usando carga padrão)'}`);
      if (frame) {
        const fixo = `sort=&page=1&pageSize=1000&group=&filter=&aberto=true&pago=false&cancelado=false&ID_CLIENTE=0&ID_FORNECEDOR=0&ID_FUNCIONARIO=0&ID_PROSPECT=0&ID_PERSONAL=0&ID_CONVENIO=0&dtIni=${encodeURIComponent(dtIni)}&dtFim=${encodeURIComponent(dtFim)}`;
        // De preferência, o MESMO corpo que a tela mandou (o EVO muda os campos de vez
        // em quando → o corpo fixo passou a dar erro 500), só trocando período e tamanho.
        const doModelo = corpoBoletosTela ? corpoAmplo(corpoBoletosTela, JANELA) : null;
        if (corpoBoletosTela) console.log(`   · modelo da tela: ${resumoCorpo(corpoBoletosTela)}`);
        const tentativas = doModelo && doModelo !== corpoBoletosTela && doModelo !== fixo ? [doModelo, fixo] : [fixo];
        const tokenPagina = await frame.evaluate(() => {
          const el = document.querySelector('input[name="__RequestVerificationToken"]') || document.querySelector('meta[name="__RequestVerificationToken"], meta[name="RequestVerificationToken"]');
          return el ? (el.value || el.getAttribute('content') || '') : '';
        }).catch(() => '');
        console.log(`   · token do EVO: ${tokenBoletosTela ? 'cabeçalho da tela' : tokenPagina ? 'campo da página' : 'não achei'}`);
        let ampla = false;
        for (const body of tentativas) {
        if (ampla) break;
        const req = comToken(body, tokenBoletosTela, tokenPagina);
        const resp = await frame.evaluate(async (req) => {
          try {
            const r = await fetch('/Financeiro/Boletos/CarregarListaBoletos', {
              method: 'POST', credentials: 'include', headers: req.headers, body: req.body,
            });
            const t = await r.text();
            return { ok: r.ok, status: r.status, text: t.slice(0, 8_000_000) };
          } catch (e) { return { ok: false, error: String(e) }; }
        }, req);
        if (resp && resp.ok && resp.text) {
          const d = JSON.parse(resp.text);
          const l = Array.isArray(d) ? d : (d.Data || d.data || d.$values || []);
          if (Array.isArray(l)) { listaBoletos = l; ampla = true; }
          console.log(`   · busca ampla [${dtIni} → ${dtFim}] ${body === fixo ? '(corpo fixo)' : '(modelo da tela)'}: ${l.length} boleto(s) em aberto.`);
        } else {
          const det = resp && resp.text ? ' — ' + String(resp.text).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) : '';
          console.log(`   · busca ampla ${body === fixo ? '(corpo fixo)' : '(modelo da tela)'} falhou (${resp && (resp.status || resp.error)})${det}`);
        }
        }
        if (!ampla) console.log(`   ⚠️  Só a carga padrão da tela (${listaBoletos ? listaBoletos.length : 0}) — boletos vencidos fora desse período podem ficar sem cobrança.`);
      }
    } catch (e) { console.log('   · (erro na busca ampla:', e.message, '— usando a carga padrão.)'); }

    const hojeDias = (iso) => diasDeAtraso(iso);
    // Bloqueio do app: todo boleto em aberto já vencido conta (com o id do pagador;
    // o id da ficha, quando abrirmos, corrige abaixo).
    for (const b of (listaBoletos || [])) {
      if (b.FL_CANCELADO === true || b.FL_CANCELADO === 1 || b.RECEBIMENTO) continue;
      const d = hojeDias(b.DT_VENCIMENTO);
      if (d != null && d > 0 && b.ID_CLIENTE_PAGADOR) anotarAtraso(b.ID_CLIENTE_PAGADOR, b.NOME, d, 'boleto', '');
    }
    let nCanc = 0, nPago = 0, nForaJanela = 0;
    const boletosAbertos = (listaBoletos || []).filter(b => {
      if (b.FL_CANCELADO === true || b.FL_CANCELADO === 1) { nCanc++; return false; }
      if (b.RECEBIMENTO) { nPago++; return false; }    // já recebido/pago
      const dias = hojeDias(b.DT_VENCIMENTO);
      if (dias == null) return false;
      const ok = dias === 0 || dias >= diasMin;         // vence hoje OU vencido há X+ dias
      if (!ok) nForaJanela++;
      return ok;
    });
    console.log(`   · total ${listaBoletos ? listaBoletos.length : 0} | cancelados ${nCanc} | pagos ${nPago} | fora da regra (futuro/<${diasMin}d) ${nForaJanela} | elegíveis ${boletosAbertos.length}`);
    // Um boleto por aluna (o mais antigo vencido).
    const porCliente = new Map();
    for (const b of boletosAbertos) {
      const id = b.ID_CLIENTE_PAGADOR; if (!id) continue;
      const atual = porCliente.get(id);
      if (!atual || String(b.DT_VENCIMENTO) < String(atual.DT_VENCIMENTO)) porCliente.set(id, b);
    }
    console.log(`🧾 Boletos em aberto vencidos/hoje: ${porCliente.size} aluna(s).`);

    for (const [idCliente, b] of porCliente) {
      if (vistos.has(String(idCliente))) { console.log(`   ⏭️  ${b.NOME}: já incluída pelo recorrente.`); continue; }
      const dias = hojeDias(b.DT_VENCIMENTO);
      boletosCliente = null; telefoneAtual = null;
      let ok = await abrirFichaBusca(b.NOME);
      if (!ok) {
        // Plano B: direto pelo ID do boleto (pagador) — a busca por nome falha às vezes.
        console.log(`      (busca pelo nome falhou — tento direto pelo id ${idCliente})`);
        await irPara(`clientes/cadastro/${idCliente}//perfil`, 6000);
        ok = new RegExp(`cadastro/${idCliente}/`).test(page.url());
      }
      if (!ok) { console.log(`   ⚠️  ${b.NOME} (id ${idCliente}): não abri a ficha (pulando).`); continue; }
      // Já com o cliente carregado, vai para a aba Boletos (dispara /api/v1/boletos
      // com os urlBoleto). O id vem da URL da ficha (pode diferir do ID_CLIENTE_PAGADOR).
      const mId = /cadastro\/(\d+)\//.exec(page.url());
      if (mId && String(mId[1]) !== String(idCliente) && dias > 0) { // a ficha tem outro id: anota o atraso nela também
        anotarAtraso(mId[1], b.NOME, dias, 'boleto', telefoneAtual || '');
        const a = atrasos.get(String(idCliente)); if (a) a.idFicha = String(mId[1]);
      }
      if (mId) await irPara(`clientes/cadastro/${mId[1]}//financeiro/boletos`, 6000);
      for (let i = 0; i < 24 && !boletosCliente; i++) await sleep(500);
      // link do boleto: casa pelo ID_BOLETO; senão, o mais próximo do vencimento.
      let urlBoleto = null;
      if (Array.isArray(boletosCliente)) {
        const alvo = boletosCliente.find(x => Number(x.idBoleto) === Number(b.ID_BOLETO))
          || boletosCliente.find(x => fmtData(x.dtVencimento) === fmtData(b.DT_VENCIMENTO) && x.urlBoleto)
          || boletosCliente.find(x => x.urlBoleto && !x.recebimento);
        if (alvo && alvo.urlBoleto) urlBoleto = alvo.urlBoleto;
      }
      if (!urlBoleto) { console.log(`   ⚠️  ${b.NOME}: não achei o urlBoleto (pulando).`); continue; }
      const celular = telefoneAtual || '';
      { const a = atrasos.get(String(idCliente)); if (a && !a.celular && celular) a.celular = celular; }
      resultados.push({ idCliente, nome: b.NOME, celular, tipo: 'boleto', venceHoje: dias === 0, vencimento: b.DT_VENCIMENTO, vencimentoFmt: fmtData(b.DT_VENCIMENTO), diasAtraso: dias, valor: b.VALOR, link: urlBoleto });
      vistos.add(String(idCliente));
      console.log(`   🧾 ${b.NOME} | venc. ${fmtData(b.DT_VENCIMENTO)} (${dias === 0 ? 'HOJE' : dias + 'd'}) | boleto | ${celular ? 'tel OK' : 'SEM TEL'} | link OK`);
    }

    // ════════ PASSO C — SALDO DEVEDOR (nem recorrente, nem boleto) ════════
    // Quem sobrou da "Com débito" (ex.: plano pago na recepção, por PIX): lê no
    // perfil a parcela vencida mais antiga e a soma das vencidas. Sem link.
    const restantes = candidatas.filter(c => !ehRecorrente(c.contrato) && !vistos.has(String(c.idCliente)));
    console.log(`\n💰 Saldo devedor (sem boleto/recorrente): ${restantes.length} para conferir...`);
    for (const c of restantes) {
      telefoneAtual = null;
      await abrirPerfil(c);
      if (!perfilAtual || !perfilAtual.vencimento) { semLeitura.add(String(c.idCliente)); console.log(`   ⚠️  ${c.nome}: não li o saldo devedor no perfil (pulando).`); continue; }
      const dias = diasDeAtraso(perfilAtual.vencimento);
      if (perfilAtual.valor > 0) anotarAtraso(c.idCliente, c.nome, dias, 'saldo', c.celular || telefoneAtual || '');
      if (dias == null || dias < diasMin) { console.log(`   ⏭️  ${c.nome}: próxima parcela ${fmtData(perfilAtual.vencimento)} (atraso ${dias}d) — < ${diasMin}d.`); continue; }
      if (!(perfilAtual.valor > 0)) { console.log(`   ⏭️  ${c.nome}: sem valor vencido no perfil (pulando).`); continue; }
      const celular = c.celular || telefoneAtual || '';
      resultados.push({ idCliente: c.idCliente, nome: c.nome, celular, tipo: 'saldo', vencimento: perfilAtual.vencimento, vencimentoFmt: fmtData(perfilAtual.vencimento), diasAtraso: dias, valor: perfilAtual.valor, link: '' });
      vistos.add(String(c.idCliente));
      console.log(`   💰 ${c.nome} | venc. ${fmtData(perfilAtual.vencimento)} (${dias}d) | ${fmtBRL(perfilAtual.valor)} | saldo devedor | ${celular ? 'tel OK' : 'SEM TEL'}`);
    }

    // ════════ PASSO D — BLOQUEIO DO APP (bloqueio-app.js), ainda logado ════════
    if (typeof aoTerminar === 'function') {
      // Boleto cuja ficha tem outro id: o bloqueio usa o id da FICHA (o do pagador sai).
      for (const a of [...atrasos.values()]) if (a.idFicha && atrasos.has(a.idFicha)) atrasos.delete(a.id);
      try { await aoTerminar({ page, irPara }, { atrasos, semLeitura, completa: segCompleta && Array.isArray(listaBoletos) }); }
      catch (e) { console.log('   ⚠️  Bloqueio do app falhou:', e && e.message); }
    }
  } finally {
    try { await browser.close(); } catch (_) {}
  }

  const nRec = resultados.filter(r => r.tipo === 'recorrente').length;
  const nBol = resultados.filter(r => r.tipo === 'boleto').length;
  const nSal = resultados.filter(r => r.tipo === 'saldo').length;
  console.log(`\n📋 Total a notificar: ${resultados.length} (recorrente: ${nRec}, boleto: ${nBol}, saldo devedor: ${nSal}).`);
  return resultados;
}

// ─── Enfileirar para a SoFIA ────────────────────────────────────────────────
// Lê os inadimplentes e ENFILEIRA a mensagem certa na fila de cobrança. Quem ENVIA
// é a SoFIA, pelo NÚMERO dela. dry=true: só imprime. Reenvia TODO DIA enquanto o
// débito segue em aberto, no máximo 1x por dia (dedup por idCliente+dia).
async function runInadimplentes({ dry = false, modo = 'todos' } = {}) {
  if (require('./fonte-robo').ehFitily()) { // loja no Fitily (FIT-07): só saldo devedor, sem link nem bloqueio do app
    if (!require('./fitily-cobranca').LIGADA) { console.log('   ⏭️  Loja no Fitily: a cobrança pelo robô está desligada (a baixa dos pagamentos é manual no Fitily — decisão do dono, 09/12/2026).'); return { enfileirados: 0, skipped: 0, failed: 0, details: [] }; }
    if (modo === 'hoje') { console.log('   ⏭️  Loja no Fitily: o aviso "boleto vence hoje" precisa do link do boleto, que o Fitily não dá — não sai.'); return { enfileirados: 0, skipped: 0, failed: 0, details: [] }; }
    const lista = await require('./fitily-cobranca').lerInadimplentes({ diasMin: cfg.lerDias() });
    return enfileirar(lista, { dry, modo });
  }
  // Bloqueio do app (painel → Cobrança): roda junto com a cobrança regular (não na
  // "boleto vence hoje" nem no dry/CLI), na mesma sessão do EVO.
  const bloqueio = require('./bloqueio-app');
  const aoTerminar = (!dry && modo !== 'hoje' && bloqueio.lerConfig().modo !== 'desligado')
    ? (ctx, leitura) => bloqueio.executar(ctx, leitura, { outboxFile: OUTBOX_FILE })
    : null;
  const lista = await lerInadimplentes({ aoTerminar });
  return enfileirar(lista, { dry, modo });
}

// Monta a fila da SoFIA a partir da lista lida do EVO (separado da leitura para ser testável).
// COB-01: no máximo 1x por dia; não duplica o que já está na fila; só a SoFIA marca "cobrada".
function enfileirar(lista, { dry = false, modo = 'todos' } = {}) {
  const mensagens = require('./mensagens');
  const res = { enfileirados: 0, skipped: 0, failed: 0, details: [] };
  if (!lista.length) { console.log('   📭 Ninguém a cobrar — nada a enfileirar.'); return res; }

  const enviados = lerEnviados();         // escrito pela SoFIA SÓ quando confirma o envio
  const pendentes = lerPendentesOutbox(); // já na fila, ainda não enviados pela SoFIA
  const linhas = [];
  console.log(`\n${dry ? '🧪 DRY (nada enfileirado)' : '📥 Enfileirando para a SoFIA'} — ${lista.length} inadimplente(s):`);

  for (const r of lista) {
    const chave = String(r.idCliente);
    const nome = r.nome;

    // Reenvia todo dia até pagar, mas no máximo uma vez por dia.
    if (enviados[chave] && mesmoDiaSp(enviados[chave].em)) {
      res.skipped++; res.details.push({ name: nome, status: 'skipped', reason: 'já cobrada hoje' });
      console.log(`   ⏭️  ${nome}: já cobrada HOJE — pulando (reenvia amanhã se continuar em aberto).`);
      continue;
    }
    if (pendentes.has(chave)) {
      res.skipped++; res.details.push({ name: nome, status: 'skipped', reason: 'já na fila da SoFIA' });
      console.log(`   ⏭️  ${nome}: já está na fila da SoFIA (aguardando envio) — não duplico.`);
      continue;
    }
    if (!r.celular) {
      res.skipped++; res.details.push({ name: nome, status: 'skipped', reason: 'sem telefone' });
      console.log(`   ⏭️  ${nome}: sem telefone — pulando.`);
      continue;
    }

    const valorFmt = fmtBRL(r.valor);
    let texto, chaveMsg;
    if (r.tipo === 'recorrente') {
      if (!r.link) { res.failed++; res.details.push({ name: nome, status: 'failed', reason: 'link não gerado' }); console.log(`   ❌ ${nome}: recorrente sem link — não enfileiro.`); continue; }
      chaveMsg = 'cobranca_recorrente';
      texto = mensagens.render(chaveMsg, { nome: primeiroNome(nome), link: r.link, valor: valorFmt });
    } else if (r.tipo === 'saldo') {
      chaveMsg = 'cobranca_saldo'; // sem link: o texto diz como pagar (ex.: PIX)
      texto = mensagens.render(chaveMsg, { nome: primeiroNome(nome), vencimento: r.vencimentoFmt, valor: valorFmt });
    } else {
      if (!r.link) { res.failed++; res.details.push({ name: nome, status: 'failed', reason: 'boleto não gerado' }); console.log(`   ❌ ${nome}: boleto sem link — não enfileiro.`); continue; }
      chaveMsg = r.venceHoje ? 'cobranca_boleto_hoje' : 'cobranca_boleto';
      texto = mensagens.render(chaveMsg, { nome: primeiroNome(nome), vencimento: r.vencimentoFmt, link: r.link, valor: valorFmt });
    }

    // Crons separados: a "boleto vence HOJE" tem horário/dias próprios.
    //   modo 'regular' → tudo MENOS vence-hoje ; 'hoje' → só vence-hoje ; 'todos' → tudo (manual/CLI).
    if (modo === 'regular' && chaveMsg === 'cobranca_boleto_hoje') continue;
    if (modo === 'hoje'    && chaveMsg !== 'cobranca_boleto_hoje') continue;

    if (dry) {
      res.details.push({ name: nome, status: 'simulado' });
      console.log(`\n   — ${nome} (${r.celular}) · ${chaveMsg} · venc. ${r.vencimentoFmt} —\n${texto}\n`);
      continue;
    }

    linhas.push(JSON.stringify({
      id: `${chave}-${String(r.vencimento || '').slice(0, 10)}`,
      telefone: r.celular, texto, nome, tipo: r.tipo, chaveMsg, idCliente: r.idCliente,
      em: new Date().toISOString(),
    }));
    // NÃO marca "avisada" aqui — a SoFIA marca SÓ quando confirmar o envio
    // (evita marcar quem não recebeu por falha de envio).
    res.enfileirados++; res.details.push({ name: nome, phone: r.celular, status: 'enfileirado' });
    console.log(`   📥 ${nome} (${chaveMsg}) — enfileirada para a SoFIA.`);
  }

  if (!dry && linhas.length) {
    try { fs.mkdirSync(path.dirname(OUTBOX_FILE), { recursive: true }); } catch (_) {}
    fs.appendFileSync(OUTBOX_FILE, linhas.join('\n') + '\n', 'utf8');
    console.log(`   📤 ${linhas.length} mensagem(ns) na fila da SoFIA → ${OUTBOX_FILE}`);
  }

  console.log(`\n📊 Cobrança — enfileiradas: ${res.enfileirados} | puladas: ${res.skipped} | falhas: ${res.failed}`);
  return res;
}

module.exports = { lerInadimplentes, runInadimplentes, enfileirar, diasDeAtraso, ehRecorrente, fmtData, OUTBOX_FILE, tokenDosCabecalhos, comToken };

// ─── CLI ────────────────────────────────────────────────────────────────────
if (require.main === module) {
  const enviar = process.argv.includes('--enviar');
  (async () => {
    try { await runInadimplentes({ dry: !enviar }); }
    catch (e) { console.error('❌ erro:', e && e.message); }
    finally { process.exit(0); }
  })();
}
