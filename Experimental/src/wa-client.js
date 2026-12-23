/**
 * wa-client.js — CLIENTE ÚNICO e PERSISTENTE do WhatsApp (whatsapp-web.js).
 *
 * Sobe UMA vez com a aplicação (PM2) e fica autenticado em memória. Todos os
 * jobs do scheduler REAPROVEITAM este mesmo cliente para disparar — nada de
 * abrir/fechar o navegador a cada envio (era isso que derrubava a sessão).
 *
 * Recursos:
 *   - LocalAuth: sessão salva em disco (wwebjs_auth) — escaneia o QR 1 vez só.
 *   - Evento 'ready': libera os envios só quando o WhatsApp Web terminou de
 *     sincronizar (sem setTimeout fixo).
 *   - Keep-alive: getState a cada ~2h para manter o WebSocket "quente".
 *   - Shutdown gracioso: client.destroy() salva a sessão com segurança.
 *
 * Standalone (para escanear o QR a 1ª vez):
 *   node src/wa-client.js
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
const path = require('path');
const qrcodeTerminal = require('qrcode-terminal');
const waStatus = require('./wa-status');
require('./patch-wwebjs'); // aplica no boot o fix do envio de mídia (bug __x_id do WhatsApp Web 2026)
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const notif = require('./notificar'); // alertas de saúde (ntfy.sh) — best-effort
const atividade = require('./atividade'); // registro do que foi enviado (aba "Hoje")

// Pasta da SESSÃO do WhatsApp (LocalAuth). Precisa ser um caminho ESTÁVEL — se
// mudar entre um boot e outro, o robô "esquece" o login e pede QR de novo.
// Armadilha real (aconteceu ao migrar uma unidade): WA_AUTH_DIR=./.wwebjs_auth é
// RELATIVO. Um caminho relativo é resolvido a partir do cwd do processo; o pm2
// pode reiniciar o robô com um cwd DIFERENTE daquele em que o QR foi escaneado,
// e aí ./.wwebjs_auth aponta para uma pasta VAZIA → cai o WhatsApp a cada
// restart. Solução: ancorar caminhos relativos na pasta do Experimental (fixa,
// derivada da localização deste arquivo), NUNCA no cwd. Absolutos passam direto.
// E, se já existir uma sessão no caminho antigo (relativo ao cwd), continuamos
// usando-a — assim ninguém precisa reescanear ao atualizar.
const AUTH_DIR = (() => {
  const base = path.resolve(__dirname, '..');            // .../Experimental
  const env = (process.env.WA_AUTH_DIR || '').trim();
  if (!env) return path.resolve(base, 'wwebjs_auth');
  if (path.isAbsolute(env)) return env;
  const ancorado = path.resolve(base, env);              // estável (não depende do cwd)
  const relCwd = path.resolve(process.cwd(), env);       // comportamento antigo
  if (ancorado !== relCwd) {
    try {
      const fs = require('fs');
      const temSessao = (d) => fs.existsSync(d) && fs.readdirSync(d).some((n) => n.startsWith('session'));
      if (!temSessao(ancorado) && temSessao(relCwd)) return relCwd; // preserva a sessão já existente
    } catch (_) {}
  }
  return ancorado;
})();

// TRAVA DO CHROMIUM (SingletonLock/Cookie/Socket): dentro da pasta de sessão o
// Chromium grava um "SingletonLock" com NOME-DA-MÁQUINA + PID de quem abriu o
// perfil. Se o processo cair sem fechar limpo — OU se o HOSTNAME do VPS mudar —
// o Chromium lê a trava, vê um nome de máquina diferente do atual e RECUSA abrir
// ("profile appears to be in use ... on another computer"), com "Failed to launch
// the browser process: Code: 21". Aí o robô fica preso em "Iniciando…" e nunca
// conecta. Apagar a trava é seguro: NÃO é a sessão do WhatsApp (o login fica em
// Default/); o Chromium recria a trava ao subir. Fazemos isso antes de iniciar o
// cliente, então uma troca de nome do servidor (comum ao provisionar novas
// unidades) ou uma queda suja se conserta sozinha, sem reescanear o QR.
function limparTravaSingleton() {
  const fs = require('fs');
  try {
    if (!fs.existsSync(AUTH_DIR)) return;
    for (const nome of fs.readdirSync(AUTH_DIR)) {
      if (!nome.startsWith('session')) continue;       // session ou session-<clientId>
      const perfil = path.join(AUTH_DIR, nome);
      for (const trava of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
        try { fs.rmSync(path.join(perfil, trava), { force: true }); } catch (_) {}
      }
    }
  } catch (_) {}
}
// whatsapp-web.js roda bem headless; deixe WA_HEADLESS=false só se quiser com tela (xvfb).
const HEADLESS = process.env.WA_HEADLESS !== 'false';
const CHROMIUM_PATH = process.env.CHROMIUM_PATH || undefined;
// Fixa uma versão conhecida do WhatsApp Web (resolve o "travado em 99% / sem ready").
// Se essa versão parar de funcionar, troque a URL pela variável WA_WEB_VERSION_URL no .env.
// O arquivo é de um repositório de terceiros e PODE SUMIR (já virou 404). Enquanto
// o wwebjs_cache local existe ninguém percebe; no dia em que o cache é apagado, a
// página sobe sem os internos do WhatsApp Web e o Client.inject estoura em 30s.
// Por isso conferimos a URL antes de usar. WA_WEB_VERSION_URL=off desliga o pin.
const WEB_VERSION_URL = process.env.WA_WEB_VERSION_URL
  || 'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.3000.1046618780-alpha.html';
const VERSAO_FIXA_DESLIGADA = /^(off|none|nao|não|0)$/i.test(String(WEB_VERSION_URL).trim());

// true = dá para usar a versão fixa. Um 404 é PIOR do que não fixar versão nenhuma.
// Se a própria consulta falhar (rede fora), mantemos o pin — o cache local pode servir.
async function versaoFixaUsavel() {
  if (VERSAO_FIXA_DESLIGADA) { log('versão do WhatsApp Web NÃO fixada (WA_WEB_VERSION_URL=off).'); return false; }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12000);
    const r = await fetch(WEB_VERSION_URL, { method: 'HEAD', signal: ctrl.signal });
    clearTimeout(t);
    if (r.ok) return true;
    log('⚠️  a versão fixa do WhatsApp Web respondeu ' + r.status + ' — subindo SEM versão fixa. '
      + 'Para fixar outra, ponha WA_WEB_VERSION_URL no .env com uma URL que exista.');
    return false;
  } catch (e) {
    log('não consegui conferir a versão fixa (' + (e && e.message) + ') — sigo com ela mesmo.');
    return true;
  }
}

let client = null;
let pronto = false;
let autenticadoEm = 0; // última vez que o WhatsApp autenticou neste processo (SOF-08)
let initPromise = null;
let keepAliveTimer = null;
let comandoTimer = null;
let qrAvisado = false;   // 1 alerta por episódio de QR (o WhatsApp emite 'qr' a cada ~20s → não floodar o ntfy)
let pairingNumero = null;   // conexão por CÓDIGO (pairing code) em vez de QR: número a parear (só dígitos)
let pairingPedido = false;  // já pedi o código para este número? (pede 1x por comando do painel)
let pairingFalhas = 0;      // pedidos de código recusados seguidos (tenta até 3)
let pairingEm = 0;          // quando o código atual saiu (ninguém digitou em 10 min → volta ao QR)
const CODIGO_VALE_MS = 10 * 60 * 1000;
// O código do painel venceu? (Bueno, 09/12/2026: o código saiu às 11:35 e o painel ficou em
// "Conectando por código" até alguém reiniciar o robô, mais de 1 h depois.)
function codigoVencido(em, agora = Date.now(), valeMs = CODIGO_VALE_MS) { return !!em && agora - em > valeMs; }

function log(msg) { console.log(`[wa] ${msg}`); }

// ── Ponte de comando painel → robô ──────────────────────────────────────────
// O painel (processo separado) grava data/wa-comando.json para pedir ações que
// só podem ser feitas AQUI (onde o cliente vive). Hoje: "logout" (desconectar o
// WhatsApp). Lemos a cada poucos segundos, executamos e apagamos o arquivo.
const COMANDO_FILE = path.resolve(__dirname, '..', 'data', 'wa-comando.json');
function iniciarWatcherComando() {
  if (comandoTimer) return;
  comandoTimer = setInterval(async () => {
    let cmd = null;
    try { cmd = JSON.parse(require('fs').readFileSync(COMANDO_FILE, 'utf8')); } catch (_) { return; } // sem comando
    try { require('fs').unlinkSync(COMANDO_FILE); } catch (_) {} // consome uma vez só
    if (!cmd) return;
    // Conectar por CÓDIGO (pairing code) em vez de QR: o painel manda o número; no
    // próximo evento 'qr' (quando o WhatsApp Web está pronto p/ parear) pedimos o
    // código de 8 dígitos e publicamos no estado para o painel mostrar.
    if (cmd.cmd === 'parear') {
      pairingNumero = String(cmd.numero || '').replace(/\D/g, '') || null;
      pairingPedido = false;   // força pedir um código NOVO
      pairingFalhas = 0; pairingEm = 0;
      log('comando do painel: PAREAR por código — número=' + (pairingNumero || '(vazio)'));
      return;
    }
    if (cmd.cmd === 'qr') {     // o painel pediu para voltar ao QR (cancelar o código)
      pairingNumero = null; pairingPedido = false;
      log('comando do painel: voltar ao QR (cancela pareamento por código).');
      return;
    }
    if (cmd.cmd !== 'logout') return;
    log('🔌 comando do painel: DESCONECTAR (logout). Encerrando a sessão…');
    waStatus.set('desconectado', null);
    try { if (client) await client.logout(); log('sessão desvinculada (logout).'); }
    catch (e) { log('logout falhou (' + ((e && e.message) || e) + ') — vou reiniciar mesmo assim.'); }
    // Sai para o PM2 reiniciar: como a sessão foi removida, sobe um QR novo no painel.
    setTimeout(() => process.exit(0), 500);
  }, 4000);
  if (comandoTimer.unref) comandoTimer.unref();
}

// Erros transitórios do puppeteer quando o WhatsApp Web recarrega/desanexa o
// frame (comum em processos de longa duração). Vale a pena esperar e repetir.
function ehTransiente(e) {
  const m = (e && e.message) || '';
  // Além dos erros de frame/contexto do puppeteer, tratamos como transitório o
  // "Cannot read properties of undefined (reading 'getChat'/...)" e afins: são o
  // Store do WhatsApp-Web ainda não montado logo após um reinício. Antes esses
  // caíam como erro definitivo e a pessoa era contada como falha em vez de
  // repetida quando o cliente voltasse.
  return /detached Frame|Execution context was destroyed|Target closed|Cannot find context|Session closed|Protocol error|Node is detached|Cannot read properties of undefined|Evaluation failed|WWebJS|window\.Store|getChat/i.test(m);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Espera a página do WhatsApp voltar a responder após um reload (frame novo). */
async function esperarPaginaOk(timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const ok = await client.pupPage.evaluate(() => document.readyState === 'complete');
      if (ok) {
        // confirma que o WhatsApp está CONECTADO antes de seguir
        try { if ((await client.getState()) === 'CONNECTED') return true; } catch (_) {}
      }
    } catch (_) { /* frame ainda recarregando */ }
    await espera(2500);
  }
  return false;
}

/** Espera o cliente voltar a ficar PRONTO (após uma reinicialização). */
async function esperarPronto(timeoutMs = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (pronto) return true;
    await espera(1500);
  }
  return pronto;
}

// Mais tentativas + espera pela página (o reload do WhatsApp Web pode levar
// dezenas de segundos). Antes eram 4x4s (16s) — insuficiente num reload longo.
async function comRetry(fn, tentativas = 8, esperaMs = 4000) {
  let ultimo;
  for (let i = 1; i <= tentativas; i++) {
    try { return await fn(); }
    catch (e) {
      ultimo = e;
      if (!ehTransiente(e) || i === tentativas) throw e;
      log(`⏳ frame instável (${i}/${tentativas}): ${e.message} — aguardando a página voltar...`);
      // espera a página re-estabilizar (até ~20s) em vez de só um sleep fixo
      const voltou = await esperarPaginaOk(20000);
      if (!voltou) {
        // A página não voltou sozinha: o frame provavelmente morreu de vez (só um
        // reload não conserta). Faz o conserto COMPLETO (destrói e recria com a
        // sessão salva) e espera ficar pronto ANTES de tentar de novo — assim o
        // mesmo envio é retomado, em vez de a pessoa ser contada como falha (era
        // o que acontecia quando a tentativa caía no meio da reinicialização).
        log('🔧 frame não voltou — forçando reinicialização do cliente...');
        try { await reinicializar(); } catch (_) { /* reinicializar já alerta */ }
        await esperarPronto(90000);
      }
    }
  }
  throw ultimo;
}

// Cache de grupo por nome (evita reler a lista de chats a cada envio).
const gruposCache = new Map();

// User-Agent REAL de Chrome desktop. Sem isso o Chrome headless se anuncia como
// "HeadlessChrome/NNN" e a WhatsApp Web atual mostra "atualize o navegador"
// (mesmo com Chrome novo), a página nunca injeta e o Client.inject estoura em 30s.
const WA_UA = process.env.WA_USER_AGENT
  || 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36';

function criarClient() {
  return new Client({
    authStrategy: new LocalAuth({ dataPath: AUTH_DIR }),
    webVersionCache: { type: 'none' },
    // Espera do WhatsApp Web abrir e conectar. O padrão da biblioteca (30 s) estoura
    // em servidor com várias unidades reiniciando juntas (vários Chromium ao mesmo
    // tempo): "Waiting failed: 30000ms exceeded" e o robô ficava sem WhatsApp.
    authTimeoutMs: parseInt(process.env.WA_AUTH_TIMEOUT_MS || '120000', 10) || 120000,
    userAgent: WA_UA,
    puppeteer: {
      headless: HEADLESS,
      executablePath: CHROMIUM_PATH,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        ...require('./wa-cache-navegador').ARGS, // cache do navegador até 100 MB (DEP-09)
      ],
    },
  });
}

// Limpa o cache de versão do WhatsApp Web (.wwebjs_cache) SÓ quando estamos em
// `off` (sem versão fixa). Motivo: uma versão fixa velha pode ficar quebrada no
// cache e travar a conexão (Client.inject 30s) — em `off` limpamos para pegar a
// versão ao vivo, limpo, a cada boot. TRAVA IMPORTANTE: se há versão fixa (ex.:
// lagosul, que roda numa versão antiga BOA guardada no cache), NÃO limpamos —
// limpar ali derrubaria a versão que mantém aquele robô funcionando.
function limparCacheVersaoSeOff() {
  if (process.env.WA_WEB_VERSION_FILE) return; // versão fixa por arquivo → preserva o cache
  if (!VERSAO_FIXA_DESLIGADA) return; // versão fixa por URL → preserva o cache
  const fs = require('fs');
  const dirs = new Set([
    path.resolve(__dirname, '..', '.wwebjs_cache'),
    path.resolve(process.cwd(), '.wwebjs_cache'),
  ]);
  for (const d of dirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); log(`cache de versão limpo no start (off): ${d}`); }
    catch (_) {}
  }
}

// Decide a versão do WhatsApp Web a usar, ANTES do initialize:
//  1) WA_WEB_VERSION_FILE (arquivo .html local) → type 'local' + webVersion (a
//     forma robusta p/ fixar uma versão que sumiu do repositório, ex.: o cache
//     bom copiado do lagosul). O nome do arquivo é a versão (2.3000.XXXX.html).
//  2) WA_WEB_VERSION_URL (URL do .html) → type 'remote', só se responder 200.
//  3) senão: versão AO VIVO (type 'none', o padrão já setado no criarClient).
async function resolverVersaoFixa(client) {
  const fs = require('fs');
  const file = process.env.WA_WEB_VERSION_FILE;
  if (file) {
    try {
      if (fs.existsSync(file)) {
        const versao = path.basename(file).replace(/\.html$/i, '');
        const cacheDir = path.resolve(__dirname, '..', '.wwebjs_cache');
        if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });
        try { fs.copyFileSync(file, path.join(cacheDir, versao + '.html')); } catch (_) {}
        client.options.webVersionCache = { type: 'local', path: cacheDir };
        client.options.webVersion = versao;
        log(`WhatsApp Web: versão fixa por ARQUIVO ${versao} (${file})`);
        return;
      }
      log(`WA_WEB_VERSION_FILE aponta para arquivo inexistente (${file}) — seguindo com URL/ao vivo.`);
    } catch (e) { log('WA_WEB_VERSION_FILE falhou: ' + ((e && e.message) || e)); }
  }
  if (process.env.WA_WEB_VERSION_URL && !VERSAO_FIXA_DESLIGADA) {
    try { const ok = await versaoFixaUsavel(); if (ok) client.options.webVersionCache = { type: 'remote', remotePath: WEB_VERSION_URL }; }
    catch (_) {}
    return;
  }
  // Sem versão fixa no .env: se a ao vivo não chegou no QR há pouco, usa a RESERVA.
  usandoReserva = false;
  const reserva = require('./wa-versao-reserva');
  const marca = reserva.ativa(ARQ_RESERVA), urlRes = reserva.url();
  if (marca && urlRes) {
    client.options.webVersionCache = { type: 'remote', remotePath: urlRes };
    usandoReserva = true;
    log(`WhatsApp Web: versão RESERVA ${urlRes.split('/').pop()} — a versão ao vivo${marca.versao ? ' (' + marca.versao + ')' : ''} abriu mas não chegou no QR. Volta a tentar a ao vivo em ${reserva.RESERVA_DIAS} dias.`);
  }
}
const ARQ_RESERVA = path.resolve(__dirname, '..', 'data', 'wa-versao-reserva.json');
let usandoReserva = false;
// Depois de uma falha: a versão ao vivo é a culpada? Então a próxima tentativa usa a
// reserva. Se nem a reserva funcionou, apaga o marcador (volta para a ao vivo).
function decidirReserva(info) {
  if (process.env.WA_WEB_VERSION_FILE || process.env.WA_WEB_VERSION_URL) return; // o .env manda
  const reserva = require('./wa-versao-reserva');
  if (!reserva.falhaDeVersao(info)) return;
  if (usandoReserva) { reserva.limpar(ARQ_RESERVA); log('   nem a versão reserva do WhatsApp Web chegou no QR — a próxima tentativa volta para a ao vivo.'); return; }
  if (!reserva.url()) return;
  try { require('fs').mkdirSync(path.dirname(ARQ_RESERVA), { recursive: true }); } catch (_) {}
  if (reserva.marcar(ARQ_RESERVA, info.versao)) log(`   a versão ao vivo do WhatsApp Web (${info.versao}) abriu mas não chegou no QR — a próxima tentativa usa a versão reserva.`);
}

/**
 * Inicializa o cliente (idempotente). Resolve quando o WhatsApp está PRONTO.
 */
function initWhatsApp() {
  if (initPromise) return initPromise;
  limparTravaSingleton(); // remove trava velha do Chromium (queda suja OU troca de nome do host)
  limparCacheVersaoSeOff(); // em `off`: começa limpo (Bueno). Com versão fixa (lagosul): não toca.
  try { require('./wa-cache-navegador').limparSeGrande(AUTH_DIR, { log: (m) => console.log('[wa] ' + m) }); } catch (_) {} // DEP-09
  client = criarClient();
  iniciarWatcherComando(); // escuta o pedido de "desconectar" vindo do painel

  let rejectInit = null, resolveInit = null;
  initPromise = new Promise((resolve, reject) => {
    rejectInit = reject; resolveInit = resolve;
    client.on('qr', async (qr) => {
      // Modo CÓDIGO (pairing): se o painel pediu conexão por número, pedimos o
      // código de 8 dígitos ao WhatsApp (1x por comando) e NÃO mostramos o QR.
      // Se falhar, cai no QR normal (fallback seguro).
      if (pairingNumero && pairingPedido && codigoVencido(pairingEm)) {
        log('ninguém digitou o código de pareamento em 10 min — voltando ao QR.');
        pairingNumero = null; pairingPedido = false; pairingFalhas = 0; pairingEm = 0;
      }
      if (pairingNumero) {
        if (!pairingPedido) {
          pairingPedido = true;
          try {
            const code = await client.requestPairingCode(pairingNumero);
            pairingEm = Date.now();
            log('📲 código de pareamento para ' + pairingNumero + ': ' + code);
            waStatus.set('qr', null, { pairingCode: code, pairingNumero });
          } catch (e) {
            // O WhatsApp Web às vezes recusa com um erro interno sem texto (ex.: "t"),
            // quando o pedido cruza com a troca do QR: tenta de novo no próximo QR.
            pairingFalhas = (pairingFalhas || 0) + 1;
            if (pairingFalhas < 3) {
              log('pareamento por código falhou (' + ((e && e.message) || e) + ') — tento de novo no próximo QR (' + pairingFalhas + '/3).');
              pairingPedido = false;
            } else {
              log('pareamento por código falhou (' + ((e && e.message) || e) + ') — voltando ao QR.');
              pairingNumero = null; pairingPedido = false; pairingFalhas = 0;
            }
          }
        }
        if (pairingNumero) return;   // código já pedido: não mostra QR
      }
      console.log('\n📲 Escaneie o QR no WhatsApp do número (Aparelhos conectados → Conectar um aparelho):\n');
      qrcodeTerminal.generate(qr, { small: true });
      // Grava o QR (como imagem) no estado compartilhado para o painel exibir.
      // O QR é gerado LOCALMENTE (nunca enviado a serviços externos — é um token).
      require('qrcode').toDataURL(qr, { margin: 1, width: 320 })
        .then(dataUrl => waStatus.set('qr', dataUrl))
        .catch(() => waStatus.set('qr', null));
      // ALERTA CRÍTICO: com a sessão salva, o QR NÃO deveria aparecer. Se apareceu,
      // a sessão caiu e o bot está PARADO até alguém escanear o QR (no painel ou servidor).
      // UMA vez por episódio: o 'qr' repete a cada ~20s; com forcar+repetição o ntfy
      // bloqueava (HTTP 429). O flag zera quando reconecta (marcarPronto).
      if (!qrAvisado) {
        qrAvisado = true;
        notif.alertar(
          'WhatsApp CAIU — precisa de QR',
          'A sessao do WhatsApp expirou. Abra o painel (aba WhatsApp) e escaneie o QR. Ate la, NENHUMA mensagem sai.',
          { prioridade: 'urgent', tags: 'rotating_light' },
        );
      }
    });
    let resolvido = false;
    const marcarPronto = (via) => {
      if (resolvido) return;
      resolvido = true;
      pronto = true;
      qrAvisado = false;   // reconectou: rearma o alerta p/ a próxima queda
      pairingNumero = null; pairingPedido = false;   // conectou: sai do modo código
      waStatus.set('conectado', null);
      log(`✅ WhatsApp PRONTO (${via}) — pode disparar.`);
      iniciarKeepAlive();
      resolve(client);
    };

    let nAuth = 0;
    let poll = null;
    const iniciarPoll = () => {
      if (poll) return;
      // Fallback robusto: alguns casos carregam 100% e autenticam, mas o evento
      // 'ready' não dispara. Então verificamos o estado real com getState().
      poll = setInterval(async () => {
        if (resolvido) { clearInterval(poll); poll = null; return; }
        try {
          const s = await client.getState();
          log('estado(check): ' + s);
          if (s === 'CONNECTED') {
            clearInterval(poll); poll = null;
            // sem o 'ready', as peças da biblioteca podem não ter carregado: confere antes
            try { const g = await garantirPecas(); if (!g.ok) log('⚠️  conectado sem as peças do whatsapp-web.js: ' + g.erro); } catch (_) {}
            marcarPronto('getState CONNECTED');
          }
        } catch (_) { /* ainda inicializando o Store */ }
      }, 5000);
    };

    client.on('authenticated', () => { nAuth++; autenticadoEm = Date.now(); log(`🔐 Autenticado (${nAuth}).`); iniciarPoll(); });
    client.on('auth_failure', (m) => log('❌ auth_failure: ' + m));
    client.on('loading_screen', (percent, message) => { log(`⏳ carregando ${percent}% ${message || ''}`); if (Number(percent) >= 100) iniciarPoll(); });
    client.on('change_state', (s) => { log('🔄 estado: ' + s); if (s === 'CONNECTED') marcarPronto('change_state CONNECTED'); });
    client.on('ready', () => marcarPronto('evento ready'));
    client.on('disconnected', (motivo) => {
      pronto = false;
      // Rearma o "pronto": sem isto, depois da 1ª conexão deste processo uma nova leitura do
      // QR/código autenticava, mas o robô nunca voltava a ficar PRONTO (Vila Leopoldina, 23/12/2026).
      resolvido = false;
      if (poll) { clearInterval(poll); poll = null; }
      waStatus.set('desconectado', null);
      log('⚠️  Desconectado: ' + motivo);
      // LOGOUT = o WhatsApp ENCERROU a sessão (não foi só uma queda) e apagou a
      // sessão salva → vai pedir QR de novo. Causa quase sempre EXTERNA: o número
      // aberto em outro lugar (WhatsApp Web no PC) ou o aparelho removido em
      // "Aparelhos conectados". Avisa UMA vez (anti-spam), com a dica certa.
      if (String(motivo).toUpperCase().includes('LOGOUT')) {
        notif.alertar(
          'WhatsApp DESLOGADO (logout)',
          'O WhatsApp encerrou a sessao do robo e apagou o login salvo — por isso vai pedir QR. Causa comum: o MESMO numero aberto em outro lugar (WhatsApp Web/Desktop no PC) ou o aparelho removido em Aparelhos conectados. Use um numero DEDICADO ao robo e reconecte pelo painel.',
          { prioridade: 'urgent', tags: 'rotating_light' },
        );
      }
    });

    setTimeout(() => {
      if (!pronto) log('⚠️  Ainda sem "ready" após 90s (o fallback getState continua tentando).');
    }, 90000);
  });

  waStatus.set('iniciando', null);
  // PADRÃO: versão AO VIVO (type 'none'). Mas dá pra FIXAR uma versão:
  //  1) WA_WEB_VERSION_FILE = caminho de um .html (ex.: o cache bom copiado do
  //     lagosul). É a forma robusta quando a versão sumiu do repositório.
  //  2) WA_WEB_VERSION_URL = URL de um .html (repositório wa-version).
  resolverVersaoFixa(client)
    .catch(() => {})
    .then(() => client.initialize())
    .catch(async (e) => {
    const msg = (e && e.message) || String(e);
    if (/already running/i.test(msg)) {
      log('❌ Já existe uma sessão do WhatsApp aberta para este perfil.');
      log('   → Provavelmente o scheduler no PM2. Pare-o antes de rodar scripts standalone:');
      log('     pm2 stop slimfit-exp   (e depois: pm2 start slimfit-exp)');
    } else {
      log('❌ Falha ao inicializar o WhatsApp: ' + msg);
      if (e && e.cause) log('   motivo por dentro: ' + String((e.cause && e.cause.message) || e.cause).split('\n')[0].slice(0, 200));
    }
    // Fecha o navegador desta tentativa ANTES de liberar outra: ele ficava aberto,
    // e cada tentativa nova abria MAIS um Chromium no mesmo perfil do WhatsApp — os
    // dois brigavam pela sessão e o robô não conectava mais até ser reiniciado.
    const info = await anotarEstadoNaFalha(client);
    decidirReserva(info);
    // SOF-08: sem login, o WhatsApp Web novo (24/11/2026) abre a tela de entrada e a
    // biblioteca não percebe o QR. Copiamos o QR da página para o painel até alguém
    // escanear; aí fechamos com calma e subimos de novo, já com o login salvo.
    if (require('./wa-qr-tela').ehTelaDeEntrada(info) && client && client.pupPage) {
      let ultimoQr = null;
      const res = await require('./wa-qr-tela').esperarQrPelaTela(client.pupPage, {
        // "Conectar por código" do painel nesta tela nova (antes só funcionava no evento 'qr'
        // da biblioteca, que esta tela não dispara — o painel ficava em "Gerando…").
        pedirCodigo: () => pairingNumero,
        aoCodigo: (code, numero) => {
          log('📲 código de pareamento para ' + numero + ': ' + code);
          waStatus.set('qr', null, { pairingCode: code, pairingNumero: numero });
        },
        aoCodigoFalhou: (motivo) => {
          log('pareamento por código falhou (' + motivo + ') — voltando ao QR.');
          pairingNumero = null; pairingPedido = false; pairingFalhas = 0;
          waStatus.set('qr', ultimoQr);
        },
        aoQr: (img) => {
          ultimoQr = img;
          waStatus.set('qr', img);
          if (!qrAvisado) {
            qrAvisado = true;
            notif.alertar('WhatsApp CAIU — precisa de QR',
              'A sessao do WhatsApp expirou. Abra o painel (aba WhatsApp) e escaneie o QR. Ate la, NENHUMA mensagem sai.',
              { prioridade: 'urgent', tags: 'rotating_light' });
          }
        },
        log,
      });
      if (res === 'entrou') {
        try { require('./wa-versao-reserva').limpar(ARQ_RESERVA); } catch (_) {} // com login salvo, a ao vivo funciona
        waStatus.set('iniciando', null);
        // SOF-08: quase sempre a biblioteca termina de conectar sozinha NESTE processo
        // ("PRONTO" logo depois do login). Aí NÃO reinicia: fechar e subir de novo logo
        // após vincular fazia o WhatsApp ver duas conexões e desfazer o vínculo (LOGOUT —
        // Lago Norte, 24/11/2026). Só reinicia se não ficar pronto.
        // Autenticou mas ainda não ficou pronto: está sincronizando com o celular — espera
        // bem mais antes de desistir (fechar no meio da sincronização desfaz o vínculo).
        const desde = Date.now();
        const oQue = await require('./wa-qr-tela').esperarConexaoAposLogin({
          estaPronto: () => pronto, autenticou: () => autenticadoEm >= desde - 30000,
          prontoMs: Math.max(Number(process.env.WA_QR_TELA_GRAVAR_MS) || 15000, Number(process.env.WA_QR_TELA_PRONTO_MS) || 60000),
          sincMs: Number(process.env.WA_QR_TELA_SINC_MS) || 300000,
        });
        if (oQue === 'pronto') { log('QR pela tela: conectado neste mesmo processo — sem reiniciar.'); return; }
        await fecharClienteMorto(client);
        initPromise = null;
        log('subindo de novo com o login salvo…');
        initWhatsApp().then(resolveInit, rejectInit);
        return;
      }
    }
    await fecharClienteMorto(client);
    initPromise = null; // permite nova tentativa depois
    if (rejectInit) rejectInit(new Error(msg));
  });
  return initPromise;
}

// Em que ponto o WhatsApp Web parou? ("Waiting failed" sozinho não separa página que nem
// abriu, conexão presa em "abrindo" — rede ou WhatsApp segurando — e "pareando".)
async function anotarEstadoNaFalha(c) {
  try {
    const pg = c && c.pupPage;
    if (!pg) return null;
    const info = await Promise.race([
      pg.evaluate(() => {
        const w = globalThis;
        let socket = '', stream = '', erroModulo = '', tela = '';
        try { socket = String(w.require('WAWebSocketModel').Socket.state || ''); } catch (x) { erroModulo = String((x && x.message) || x).slice(0, 120); }
        try { stream = String(w.require('WAWebStreamModel').Stream.displayInfo || ''); } catch (_) {}
        try { tela = String((w.document && w.document.body && w.document.body.innerText) || '').replace(/\s+/g, ' ').trim().slice(0, 160); } catch (_) {}
        return { versao: String((w.Debug && w.Debug.VERSION) || ''), socket, stream, erroModulo, tela, online: !!(w.navigator && w.navigator.onLine) };
      }),
      new Promise((r) => setTimeout(() => r(null), 5000)),
    ]).catch(() => null);
    log(info ? `   estado do WhatsApp Web na falha: página ${info.versao ? 'abriu (versão ' + info.versao + ')' : 'NÃO abriu'} · conexão: ${info.socket || '?'} · fluxo: ${info.stream || '?'} · rede do navegador: ${info.online ? 'ok' : 'SEM REDE'}`
      + (info.erroModulo ? `\n      conexão ilegível: ${info.erroModulo}` : '') + (info.tela ? `\n      tela: "${info.tela}"` : '')
      : '   estado do WhatsApp Web na falha: não consegui ler (navegador sem resposta)');
    return info;
  } catch (_) { return null; }
}

// Encerra um cliente que não chegou a conectar: destroy() com prazo e, se o
// navegador continuar vivo, mata o processo dele.
async function fecharClienteMorto(c) {
  if (!c) return;
  const proc = (() => { try { return c.pupBrowser && c.pupBrowser.process && c.pupBrowser.process(); } catch (_) { return null; } })();
  try { await Promise.race([c.destroy(), new Promise((r) => setTimeout(r, 15000))]); } catch (_) { /* já morto / nem abriu */ }
  try { if (proc && proc.exitCode == null && !proc.killed) proc.kill('SIGKILL'); } catch (_) {}
}

function isReady() { return pronto; }
function getClient() { return client; }

/** Converte um telefone em chatId do WhatsApp (55...@c.us). */
function toChatId(telefone) {
  let n = String(telefone || '').replace(/\D/g, '');
  if (!n) throw new Error('telefone vazio');
  if (!n.startsWith('55')) n = '55' + n;
  return n + '@c.us';
}

/**
 * Resolve o ID correto do destinatário via getNumberId (trata o novo "LID" do
 * WhatsApp e valida se o número existe). Cai para @c.us se getNumberId não vier.
 */
/**
 * Variações brasileiras do mesmo celular: COM e SEM o 9º dígito.
 * Contas antigas seguem registradas no WhatsApp sem o 9 (ex.: 11 9999-0005),
 * enquanto o cadastro traz com o 9 (11 99999-0005) — e vice-versa. Tentar só
 * uma forma dá "No LID for user" e a mensagem nunca sai.
 */
function variantesBR(n) {
  const out = [n];
  const m = /^55(\d{2})(\d+)$/.exec(n);
  if (m) {
    const [, ddd, local] = m;
    if (local.length === 9 && local[0] === '9') out.push(`55${ddd}${local.slice(1)}`); // tira o 9
    else if (local.length === 8 && '6789'.includes(local[0])) out.push(`55${ddd}9${local}`); // põe o 9
  }
  return out;
}

async function resolverId(telefone) {
  let n = String(telefone || '').replace(/\D/g, '');
  if (!n) throw new Error('telefone vazio');
  if (!n.startsWith('55')) n = '55' + n;

  let houveErro = false;             // erro de conexão ≠ número inexistente
  for (const cand of variantesBR(n)) {
    try {
      const numId = await comRetry(() => client.getNumberId(cand));
      if (numId && numId._serialized) {
        if (cand !== n) log(`ℹ️  ${n} não existe no WhatsApp; usando ${cand} (9º dígito).`);
        return numId._serialized;
      }
    } catch (_) { houveErro = true; }  // instabilidade: não conclui que é inválido
  }

  // Nenhuma variação existe. Antes caíamos em "<numero>@c.us", o envio falhava
  // com "No LID for user" e o job repetia por horas. Agora desiste na hora.
  if (!houveErro) {
    const err = new Error(`número sem WhatsApp: ${n}`);
    err.code = 'INVALIDO';
    throw err;
  }
  return n + '@c.us';                 // só instabilidade → deixa o envio tentar
}

// CONTORNO (set/2026): o WhatsApp Web mudou e o client.sendMessage passou a
// estourar "Data passed to getter must include an id property (it's how we
// memoize) but got undefined" ao enviar para uma conversa que ainda NÃO está
// carregada no store (número novo, confirmação, campanha, grupo pouco usado).
// O sendMessage resolve a conversa por Chat.get (só PROCURA e voltou undefined);
// aqui pré-criamos a conversa com Chat.find (que CRIA o modelo) antes de enviar,
// pela página, igual o listarGrupos já faz com window.require. Best-effort e com
// diagnóstico: nunca derruba o envio; se der certo, o sendMessage seguinte acha
// a conversa e manda normal. Devolve uma string curta pro log entender o que rolou.
async function garantirChat(id) {
  const page = client.pupPage;
  if (!page) return 'sem-page';
  try {
    return await page.evaluate(async (chatId) => {
      const req = (n) => { try { return window.require(n); } catch (e) { return null; } };
      // 1) helper pronto do whatsapp-web.js (usa Chat.find por baixo) — mais estável
      if (window.WWebJS && window.WWebJS.getChat) {
        try { await window.WWebJS.getChat(chatId, { getAsModel: false }); return 'ok:WWebJS.getChat'; }
        catch (e) { /* cai pro manual */ var e1 = String((e && e.message) || e); }
      }
      // 2) manual: WidFactory + Chat.find
      const WidF = req('WAWebWidFactory') || req('WAWebWid');
      const Coll = (function () {
        const m = req('WAWebCollections'); if (m && m.Chat) return m.Chat;
        const d = req('WAWebChatCollection'); if (d && d.ChatCollection) return d.ChatCollection;
        return null;
      })();
      const diag = { wwebjs: !!(window.WWebJS && window.WWebJS.getChat), widF: !!WidF, coll: !!Coll, find: !!(Coll && Coll.find) };
      if (WidF && Coll && Coll.find) {
        try {
          const wid = WidF.createWid ? WidF.createWid(chatId)
            : (WidF.createWidFromWidLike ? WidF.createWidFromWidLike(chatId) : null);
          if (!wid) return 'diag:sem-createWid ' + JSON.stringify(diag);
          await Coll.find(wid);
          return 'ok:find';
        } catch (e) { return 'erro:find:' + String((e && e.message) || e); }
      }
      return 'diag:' + JSON.stringify(diag);
    }, id);
  } catch (e) { return 'evaluate-erro:' + ((e && e.message) || e); }
}

// Peças da biblioteca DENTRO da página (window.WWebJS). A whatsapp-web.js só as carrega
// quando o WhatsApp termina de sincronizar; se essa carga falha, o 'ready' não vem, mas o
// getState diz CONNECTED e o robô se dá por pronto — e nada sai ("sem WWebJS.getChat/
// sendMessage", Sorocaba, 26/11/2026). Aqui confere e, se faltar, carrega de novo com o
// mesmo LoadUtils da biblioteca. → { ok, recarregou?, erro? }. `page`/`carregar` só nos testes.
let LoadUtilsLib = null;
try { ({ LoadUtils: LoadUtilsLib } = require('whatsapp-web.js/src/util/Injected/Utils')); } catch (_) { /* versão sem esse arquivo */ }
async function garantirPecas(page = client && client.pupPage, carregar = LoadUtilsLib) {
  if (!page) return { ok: false, erro: 'página do WhatsApp indisponível' };
  const tem = () => page.evaluate(() => !!(window.WWebJS && window.WWebJS.getChat && window.WWebJS.sendMessage));
  try { if (await tem()) return { ok: true }; } catch (e) { return { ok: false, erro: 'página não respondeu: ' + ((e && e.message) || e) }; }
  if (typeof carregar !== 'function') return { ok: false, erro: 'a biblioteca não tem o LoadUtils' };
  try { await page.evaluate(carregar); } catch (e) { return { ok: false, erro: 'carregar as peças falhou: ' + String((e && e.message) || e).slice(0, 200) }; }
  try { if (await tem()) { log('🔧 as peças do whatsapp-web.js faltavam na página — recarregadas.'); return { ok: true, recarregou: true }; } } catch (_) {}
  return { ok: false, erro: 'as peças não apareceram depois de carregar' };
}

// Envia TEXTO direto pelo helper interno do whatsapp-web.js (window.WWebJS),
// contornando o client.sendMessage — que passou a estourar o erro do getter
// memoizado ao enviar para "@lid". O getChat (que já funciona, ver garantirChat)
// devolve o modelo da conversa e o WWebJS.sendMessage manda a partir dele.
async function sendRawTexto(id, texto) {
  const page = client.pupPage;
  if (!page) throw new Error('página do WhatsApp indisponível');
  const pecas = await garantirPecas(page);
  if (!pecas.ok) throw new Error('o WhatsApp do robô conectou mas ficou incompleto (' + pecas.erro + ') — reinicie o robô; se continuar, reconecte o WhatsApp');
  const res = await page.evaluate(async (chatId, body) => {
    try {
      if (!(window.WWebJS && window.WWebJS.getChat && window.WWebJS.sendMessage)) {
        return { ok: false, erro: 'sem WWebJS.getChat/sendMessage' };
      }
      const chat = await window.WWebJS.getChat(chatId, { getAsModel: false });
      if (!chat) return { ok: false, erro: 'chat nulo' };
      const msg = await window.WWebJS.sendMessage(chat, body, {});
      const mid = msg && msg.id ? (msg.id._serialized || msg.id.id || String(msg.id)) : null;
      return { ok: true, id: mid };
    } catch (e) { return { ok: false, erro: String((e && e.message) || e) }; }
  }, id, texto);
  if (!res || !res.ok) throw new Error('envio cru (WWebJS) falhou: ' + (res && res.erro));
  return res;
}

// ── Mensagens que o PRÓPRIO robô mandou (ids) ───────────────────────────────
// Para saber, numa conversa, o que foi o robô e o que alguém da recepção escreveu
// à mão no celular do studio (Confirmação sem resposta). Guarda os últimos 4000.
const IDS_ROBO_FILE = path.resolve(__dirname, '..', 'data', 'wa-ids-robo.json');
let _idsRobo = null;
function idsRobo() {
  if (_idsRobo) return _idsRobo;
  try { _idsRobo = JSON.parse(require('fs').readFileSync(IDS_ROBO_FILE, 'utf8')); if (!Array.isArray(_idsRobo)) _idsRobo = []; } catch (_) { _idsRobo = []; }
  return _idsRobo;
}
function idCurto(x) {
  if (!x) return '';
  if (typeof x === 'object') return String((x.id && (x.id.id || x.id._serialized)) || x.id || '').split('_').pop();
  return String(x).split('_').pop();
}
function lembrarIdRobo(r) {
  try {
    const id = idCurto(r);
    if (!id) return;
    const arr = idsRobo(); arr.push(id);
    if (arr.length > 4000) arr.splice(0, arr.length - 4000);
    require('fs').writeFileSync(IDS_ROBO_FILE, JSON.stringify(arr));
  } catch (_) { /* nunca derruba o envio */ }
}

// Ela RESPONDEU depois de `desdeMs`? Lê as últimas mensagens da conversa:
//   respondeu = qualquer mensagem dela (texto, áudio, figurinha, foto, ligação)
//               ou REAÇÃO (❤️ 👍…) em qualquer mensagem do studio;
//   humano    = alguém do studio escreveu À MÃO (mensagem nossa que não foi o robô).
// Só ter LIDO não conta. Se não conseguir ler a conversa, lança erro (o job não envia).
// Lê a conversa com tempo MÁXIMO: se o WhatsApp Web travar no meio da leitura
// (getChatById/fetchMessages às vezes nunca respondem), desiste em 60 s em vez de
// prender o job — e, com ele, o robô inteiro — até o fim do dia.
const LER_TIMEOUT_MS = parseInt(process.env.WA_LER_TIMEOUT_MS || '60000', 10);
async function conferirResposta(telefone, desdeMs) {
  let t;
  const limite = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`a leitura da conversa passou de ${Math.round(LER_TIMEOUT_MS / 1000)} s`)), LER_TIMEOUT_MS); });
  try { return await Promise.race([conferirRespostaSemLimite(telefone, desdeMs), limite]); }
  finally { clearTimeout(t); }
}
async function conferirRespostaSemLimite(telefone, desdeMs) {
  if (!pronto) throw new Error('WhatsApp ainda não está pronto (ready).');
  const id = await resolverId(telefone);
  try { await garantirChat(id); } catch (_) {}
  const chat = await comRetry(() => client.getChatById(id), 3, 3000);
  const msgs = await comRetry(() => chat.fetchMessages({ limit: 50 }), 3, 3000);
  const meus = new Set(idsRobo());
  const SISTEMA = new Set(['e2e_notification', 'notification_template', 'notification', 'protocol', 'gp2', 'broadcast_notification']);
  const r = { respondeu: false, reagiu: false, humano: false, lidas: 0 };
  for (const m of msgs || []) {
    if (((m.timestamp || 0) * 1000) < desdeMs - 5000 || SISTEMA.has(m.type)) continue;
    r.lidas++;
    if (!m.fromMe) { r.respondeu = true; continue; }
    if (!meus.has(idCurto(m))) r.humano = true;
    if (m.hasReaction) {
      try {
        const grupos = await m.getReactions();
        if ((grupos || []).some(g => (g.senders || []).length > (g.hasReactionByMe ? 1 : 0))) { r.respondeu = true; r.reagiu = true; }
      } catch (_) { /* sem reações legíveis */ }
    }
  }
  return r;
}

// Monta o texto de fallback SEM a @marcação: junta o antes + depois e limpa o
// espaço/pontuação que sobra onde estava o @ (o nome já aparece na mensagem).
function semMencao(textoAntes, textoDepois) {
  return `${textoAntes || ''}${textoDepois || ''}`
    .replace(/\s+([,!?.:;])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Envia texto para uma pessoa. `chaveFoto` (opcional): se houver uma foto (flyer)
// salva no painel para essa mensagem, ela é enviada JUNTO, com o texto como
// legenda. Sem foto salva, envia só o texto — comportamento idêntico ao antigo.
async function sendTexto(telefone, texto, contexto, chaveFoto) {
  if (!pronto) throw new Error('WhatsApp ainda não está pronto (ready).');
  let fotoPath = null;
  if (chaveFoto) { try { fotoPath = require('./mensagens').fotoPath(chaveFoto); } catch (_) {} }
  try {
    const id = await resolverId(telefone);
    try { await garantirPecas(); } catch (_) {} // a foto vai pelo client.sendMessage, que também precisa delas
    try { const gc = await garantirChat(id); log(`garantirChat(${id}) → ${gc}`); } catch (_) {}
    let r;
    if (fotoPath) {
      const media = MessageMedia.fromFilePath(fotoPath); // flyer com o texto como legenda
      try {
        r = await comRetry(() => client.sendMessage(id, media, { caption: texto || undefined }));
      } catch (eMedia) {
        // WhatsApp Web quebrado p/ mídia (o envio cru "aceita" mas NÃO entrega) →
        // manda o texto, que é o caminho confiável, pra confirmação não se perder.
        log(`foto via sendMessage falhou (${eMedia && eMedia.message}) — mandando só o texto (mídia indisponível no bug atual).`);
        r = await comRetry(() => sendRawTexto(id, texto));
      }
    } else {
      r = await comRetry(() => sendRawTexto(id, texto));
    }
    lembrarIdRobo(r);
    atividade.registrar({ destino: telefone, preview: (fotoPath ? '📎 ' : '') + texto, midia: !!fotoPath, ok: true, contexto, chaveFoto: fotoPath ? chaveFoto : '' });
    return r;
  } catch (e) {
    // chaveFoto: o ↻ Reenviar do Log manda a mesma foto junto
    atividade.registrar({ destino: telefone, preview: texto, ok: false, erro: e && e.message, contexto, chaveFoto: fotoPath ? chaveFoto : '' });
    throw e;
  }
}

/**
 * Envia mídia (áudio/imagem/etc). Aceita URL http(s) ou caminho local.
 * legenda é opcional. Para áudio como "mensagem de voz", passe sendAudioAsVoice.
 */
async function sendMidia(telefone, urlOuCaminho, { legenda = '', comoVoz = false, contexto } = {}) {
  if (!pronto) throw new Error('WhatsApp ainda não está pronto (ready).');
  try {
    const media = /^https?:\/\//i.test(urlOuCaminho)
      ? await MessageMedia.fromUrl(urlOuCaminho, { unsafeMime: true })
      : MessageMedia.fromFilePath(urlOuCaminho);
    // Nota de voz (PTT): o WhatsApp só decodifica Opus se o mimetype trouxer o
    // codec. O MessageMedia grava só "audio/ogg" → o destinatário vê "há algo
    // errado com o arquivo de áudio". Forçamos "audio/ogg; codecs=opus".
    if (comoVoz && /\.(ogg|opus|oga)(\?|$)/i.test(urlOuCaminho)) {
      media.mimetype = 'audio/ogg; codecs=opus';
    }
    const id = await resolverId(telefone);
    let r;
    try {
      r = await comRetry(() => client.sendMessage(id, media, {
        caption: legenda || undefined,
        sendAudioAsVoice: comoVoz || undefined,
      }));
    } catch (eMedia) {
      // Mídia via WhatsApp Web quebrada. Voz ou mídia sem legenda não dá pra
      // degradar em texto → propaga. Com legenda, manda o texto (confiável).
      if (comoVoz || !legenda) throw eMedia;
      log(`mídia via sendMessage falhou (${eMedia && eMedia.message}) — mandando só a legenda em texto (mídia indisponível no bug atual).`);
      r = await comRetry(() => sendRawTexto(id, legenda));
    }
    lembrarIdRobo(r);
    atividade.registrar({ destino: telefone, preview: legenda || (comoVoz ? '🎤 áudio' : '📎 mídia'), midia: true, ok: true, contexto });
    return r;
  } catch (e) {
    atividade.registrar({ destino: telefone, preview: legenda || '📎 mídia', midia: true, ok: false, erro: e && e.message, contexto });
    throw e;
  }
}

/**
 * Lista LEVE de grupos [{ id, name }] lida direto do Store, SEM serializar cada
 * chat. O client.getChats() do whatsapp-web.js serializa tudo (metadata do grupo
 * + migração de LID por participante) e estoura um erro minificado ('r') se um
 * único grupo tiver estrutura problemática. Aqui só lemos id e nome.
 */
async function listarGrupos() {
  return comRetry(async () => {
    const page = client.pupPage;
    if (!page) throw new Error('página do WhatsApp indisponível');
    return page.evaluate(() => {
      let arr = [];
      try { arr = window.require('WAWebCollections').Chat.getModelsArray() || []; }
      catch (_) { arr = []; }
      const out = [];
      for (const c of arr) {
        try {
          const id = (c.id && c.id._serialized) ? c.id._serialized : String(c.id);
          const isGroup = (c.id && c.id.server === 'g.us') || !!c.groupMetadata || c.isGroup;
          if (!isGroup) continue;
          const name = c.name || c.formattedTitle || (c.groupMetadata && c.groupMetadata.subject)
            || c.title || (c.contact && c.contact.name) || '';
          out.push({ id, name });
        } catch (_) { /* pula grupo problemático */ }
      }
      return out;
    });
  });
}

/**
 * Nome de grupo "limpo" para comparar: sem acento, sem caractere invisível (os que
 * vêm junto quando se copia o nome do WhatsApp), traços –/— viram "-", espaços
 * repetidos/NBSP viram um só, tudo minúsculo. Pedido do dono, 01/12/2026: o nome
 * digitado era "igual" ao do WhatsApp e o grupo não era achado.
 */
function normGrupo(s) {
  return String(s || '').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')       // acentos
    .replace(/\p{Cf}/gu, '')                 // invisíveis (U+200E, U+202A…, U+FEFF)
    .replace(/\p{Pd}/gu, '-')                // traços
    .replace(/\s*-\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim().toLowerCase();
}

/** Escolhe o grupo na lista: nome igual (limpo); senão o único que contém o nome. */
function escolherGrupo(grupos, nomeGrupo) {
  const alvo = normGrupo(nomeGrupo);
  if (!alvo) return null;
  const lista = (grupos || []).map((g) => ({ g, n: normGrupo(g.name) }));
  const igual = lista.find((x) => x.n === alvo);
  if (igual) return igual.g;
  const contem = lista.filter((x) => x.n.includes(alvo));
  return contem.length ? contem[0].g : null;
}

/** Até 3 nomes parecidos (palavras em comum) — para a mensagem de erro ajudar a corrigir. */
function gruposParecidos(grupos, nomeGrupo) {
  const pal = normGrupo(nomeGrupo).split(/[^a-z0-9]+/).filter((p) => p.length >= 3);
  return (grupos || [])
    .map((g) => ({ name: g.name, pts: pal.filter((p) => normGrupo(g.name).includes(p)).length }))
    .filter((x) => x.name && x.pts > 0)
    .sort((a, b) => b.pts - a.pts)
    .slice(0, 3).map((x) => x.name);
}

let ultimosGrupos = [];
function erroGrupoNaoAchado(nomeGrupo, grupos = ultimosGrupos) {
  const par = gruposParecidos(grupos, nomeGrupo);
  const n = (grupos || []).length;
  return new Error('Grupo não encontrado: ' + nomeGrupo
    + (par.length ? ` — parecidos no WhatsApp: ${par.map((x) => `"${x}"`).join(', ')}` : '')
    + ` (o robô vê ${n} grupo${n === 1 ? '' : 's'}${n ? '' : ' — confira se o número do robô está no grupo'})`);
}

/** Acha um grupo pelo NOME (igual, sem ligar para acento/traço/invisíveis; senão parcial). Retorna { id, name } ou null. */
async function acharGrupo(nomeGrupo) {
  const alvo = normGrupo(nomeGrupo);
  if (gruposCache.has(alvo)) return gruposCache.get(alvo);
  let grupos;
  try { grupos = await listarGrupos(); }
  catch (e) { throw new Error('listar grupos falhou: ' + (e && e.message)); }
  ultimosGrupos = grupos || [];
  const g = escolherGrupo(grupos, nomeGrupo);
  if (g) gruposCache.set(alvo, g); // cacheia o ID p/ os próximos envios
  return g;
}

async function sendGrupo(nomeGrupo, texto, contexto) {
  if (!pronto) throw new Error('WhatsApp ainda não está pronto (ready).');
  try {
    const g = await acharGrupo(nomeGrupo);
    if (!g) throw erroGrupoNaoAchado(nomeGrupo);
    const r = await comRetry(() => sendRawTexto(g.id, texto));
    atividade.registrar({ destino: nomeGrupo, preview: texto, grupo: true, ok: true, contexto });
    return r;
  } catch (e) {
    atividade.registrar({ destino: nomeGrupo, preview: texto, grupo: true, ok: false, erro: e && e.message, contexto });
    throw e;
  }
}

/**
 * Retorna os grupos EM COMUM com um contato (mesma pessoa nos dois lados).
 * Usa a API nativa do whatsapp-web.js (getCommonGroups) e resolve os nomes pela
 * lista leve (sem getChatById, que serializa e pode estourar 'r').
 * → [{ id: '...@g.us', name: 'Nome do grupo' }]
 */
async function getCommonGroups(telefone) {
  if (!pronto) throw new Error('WhatsApp ainda não está pronto (ready).');
  const id = await resolverId(telefone);
  let comuns = [];
  try { comuns = await comRetry(() => client.getCommonGroups(id)); } catch (_) { comuns = []; }

  // mapa id → nome (leve), para rotular sem serializar cada grupo
  let nomePorId = {};
  try {
    const lista = await listarGrupos();
    for (const g of lista) nomePorId[g.id] = g.name;
  } catch (_) { /* segue sem nomes */ }

  const out = [];
  for (const g of (comuns || [])) {
    const gid = (g && g._serialized) ? g._serialized : String(g);
    out.push({ id: gid, name: nomePorId[gid] || '' });
  }
  return out;
}

/**
 * Tira uma pessoa de UM grupo (o número do robô precisa ser administrador).
 * → { ok: true } ou lança erro (code 'NAO_ADMIN' quando o robô não é admin).
 * Quem chama deve CONFERIR depois com getCommonGroups (a resposta do WhatsApp
 * Web varia entre versões; a conferência é o que vale).
 */
async function removerDoGrupo(groupId, telefone) {
  if (!pronto) throw new Error('WhatsApp ainda não está pronto (ready).');
  const mid = await resolverId(telefone);
  const chat = await comRetry(() => client.getChatById(groupId));
  if (!chat || !chat.isGroup) throw new Error('não é um grupo');
  // Sou admin? (quando dá para saber; se não der, tenta e confere depois)
  try {
    const eu = client.info && client.info.wid && client.info.wid._serialized;
    const lidEu = client.info && client.info.lid && (client.info.lid._serialized || client.info.lid);
    const p = (chat.participants || []).find(x => x && x.id && (x.id._serialized === eu || (lidEu && x.id._serialized === lidEu)));
    if (p && !p.isAdmin && !p.isSuperAdmin) { const e = new Error('o número do Studio não é administrador deste grupo'); e.code = 'NAO_ADMIN'; throw e; }
  } catch (e) { if (e && e.code === 'NAO_ADMIN') throw e; }
  const r = await comRetry(() => chat.removeParticipants([mid]));
  // Algumas versões devolvem { <id>: { code, message } } — 2xx = ok.
  try {
    const v = r && typeof r === 'object' ? Object.values(r)[0] : null;
    const code = v && (v.code || v.status);
    if (code && Number(code) >= 300) throw new Error(`WhatsApp recusou (${code}${v.message ? ': ' + v.message : ''})`);
  } catch (e) { if (/recusou/.test(e.message)) throw e; }
  return { ok: true };
}

/**
 * Envia num grupo MARCANDO (@) uma pessoa. Monta o texto como
 *   textoAntes + @<pessoa> + textoDepois
 * e passa a menção nativa (o número tem que estar no texto E em mentions).
 * Envia direto por client.sendMessage(groupId, ...) — sem getChatById.
 */
async function sendGrupoComMencao(groupId, textoAntes, textoDepois, telefoneMencionado, nomeExibicao) {
  if (!pronto) throw new Error('WhatsApp ainda não está pronto (ready).');

  let mid;
  try { mid = await resolverId(telefoneMencionado); }
  catch (e) { throw new Error('resolverId: ' + (e && e.message)); }

  const user = mid.replace(/@.*/, '');                     // só dígitos p/ o token @
  const texto = `${textoAntes || ''}@${user}${textoDepois || ''}`;

  // Formato atual do whatsapp-web.js: mentions = array de IDs (strings).
  try {
    const r = await comRetry(() => client.sendMessage(groupId, texto, { mentions: [mid] }));
    atividade.registrar({ destino: 'grupo', preview: texto, grupo: true, ok: true });
    return r;
  } catch (e) {
    // WhatsApp Web quebrado p/ menção via client.sendMessage → manda o texto SEM a
    // @marcação (apenas remove o @; o nome já aparece na mensagem) pelo caminho cru.
    const fb = semMencao(textoAntes, textoDepois);
    try {
      const r2 = await comRetry(() => sendRawTexto(groupId, fb));
      log(`menção falhou (${e && e.message}) — enviei o texto sem marcação no grupo.`);
      atividade.registrar({ destino: 'grupo', preview: fb, grupo: true, ok: true });
      return r2;
    } catch (e2) {
      atividade.registrar({ destino: 'grupo', preview: texto, grupo: true, ok: false, erro: e && e.message });
      throw new Error('sendMessage(mention): ' + (e && e.message));
    }
  }
}

/** Envia uma FOTO (com legenda) num grupo, achando-o pelo nome. */
async function sendGrupoMidia(nomeGrupo, caminho, legenda, contexto) {
  if (!pronto) throw new Error('WhatsApp ainda não está pronto (ready).');
  try {
    const g = await acharGrupo(nomeGrupo);
    if (!g) throw erroGrupoNaoAchado(nomeGrupo);
    const media = MessageMedia.fromFilePath(caminho);
    let r;
    try {
      r = await comRetry(() => client.sendMessage(g.id, media, { caption: legenda || undefined }));
    } catch (eMedia) {
      if (!legenda) throw eMedia; // foto sem legenda: não há texto pra degradar
      log(`foto no grupo via sendMessage falhou (${eMedia && eMedia.message}) — mandando só a legenda em texto (mídia indisponível no bug atual).`);
      r = await comRetry(() => sendRawTexto(g.id, legenda));
    }
    atividade.registrar({ destino: nomeGrupo, preview: legenda || '📎 foto', grupo: true, midia: true, ok: true, contexto });
    return r;
  } catch (e) {
    atividade.registrar({ destino: nomeGrupo, preview: legenda || '📎 foto', grupo: true, midia: true, ok: false, erro: e && e.message, contexto });
    throw e;
  }
}

/** Envia uma FOTO num grupo com a legenda MARCANDO (@) uma pessoa. */
async function sendGrupoMidiaComMencao(groupId, caminho, textoAntes, textoDepois, telefoneMencionado, nomeExibicao) {
  if (!pronto) throw new Error('WhatsApp ainda não está pronto (ready).');
  let mid;
  try { mid = await resolverId(telefoneMencionado); }
  catch (e) { throw new Error('resolverId: ' + (e && e.message)); }
  const user = mid.replace(/@.*/, '');
  const legenda = `${textoAntes || ''}@${user}${textoDepois || ''}`;
  try {
    const media = MessageMedia.fromFilePath(caminho);
    const r = await comRetry(() => client.sendMessage(groupId, media, { caption: legenda, mentions: [mid] }));
    atividade.registrar({ destino: 'grupo', preview: legenda, grupo: true, midia: true, ok: true });
    return r;
  } catch (e) {
    // Bug do WhatsApp Web (imagem+menção). Sem a @marcação (o nome já aparece):
    // 1) tenta IMAGEM crua + legenda sem @ (WWebJS); 2) se falhar, só o texto.
    // Sem a @marcação (o nome já aparece) e sem a imagem (o envio cru de mídia não
    // entrega no bug atual): manda o texto, que é o caminho confiável.
    const fb = semMencao(textoAntes, textoDepois);
    try {
      const r2 = await comRetry(() => sendRawTexto(groupId, fb));
      log(`mídia+menção falhou (${e && e.message}) — enviei só o texto no grupo (mídia indisponível no bug atual).`);
      atividade.registrar({ destino: 'grupo', preview: fb, grupo: true, ok: true });
      return r2;
    } catch (e2) {
      atividade.registrar({ destino: 'grupo', preview: legenda, grupo: true, midia: true, ok: false, erro: e && e.message });
      throw new Error('sendMessage(midiaMencao): ' + (e && e.message));
    }
  }
}

let reconectando = false;
/**
 * Recupera o cliente quando o frame do WhatsApp Web morre e não volta sozinho
 * (destrói e recria usando a sessão salva — sem QR). É o "conserto automático".
 */
async function reinicializar() {
  if (reconectando) return;
  reconectando = true;
  try {
    log('♻️  Frame do WhatsApp morto — reinicializando o cliente...');
    try { if (client) await fecharClienteMorto(client); } catch (_) { /* já morto */ }
    pronto = false;
    initPromise = null;
    gruposCache.clear();
    await initWhatsApp(); // recria + reconecta (LocalAuth: usa a sessão salva)
    log('✅ Cliente do WhatsApp reinicializado com sucesso.');
  } catch (e) {
    log('❌ Falha ao reinicializar o WhatsApp: ' + (e && e.message));
    // O conserto automático falhou — avisa para intervenção manual no servidor.
    notif.alertar(
      'WhatsApp nao reconectou sozinho',
      'O watchdog tentou religar o WhatsApp e falhou: ' + ((e && e.message) || 'erro desconhecido') +
      '. Verifique o servidor (pm2 restart slimfit-exp) e, se pedir, escaneie o QR.',
      { prioridade: 'urgent', tags: 'rotating_light', forcar: true },
    );
  } finally {
    reconectando = false;
  }
}

// ENV-09: a página do WhatsApp Web recarregou (atualização do WhatsApp ou logout) e a
// biblioteca, ao se religar, tropeça em "Failed to add page binding with name
// onQRChangedEvent: ... already exists!". O erro escapa como rejeição solta e o cliente
// fica parado: sem QR, sem conectar, sem enviar. (Bueno, 09/12/2026: às 06:02 — nenhum
// envio da manhã saiu até alguém reiniciar o robô.) Agora o robô recria o cliente na hora
// (com a sessão salva; sem sessão, o QR aparece no painel), no máximo 1 vez a cada 10 min.
function ehErroDeReligar(e) {
  return /Failed to add page binding|window\[['"]on\w+['"]\] already exists/i.test(String((e && e.message) || e || ''));
}
let ultimoReligar = 0;
function religarSeTravou(e, agora = Date.now()) {
  if (!client || !ehErroDeReligar(e)) return false;
  if (agora - ultimoReligar < 10 * 60 * 1000) return false;
  ultimoReligar = agora;
  log('♻️  A página do WhatsApp recarregou e a biblioteca não se religou (' + ((e && e.message) || e) + ') — recriando o cliente.');
  setTimeout(() => { reinicializar().catch(() => {}); }, 3000);
  return true;
}
process.on('unhandledRejection', (e) => { try { religarSeTravou(e); } catch (_) {} });

/**
 * Watchdog do WhatsApp: a cada ~15 min confere o estado (getState). Se o frame
 * estiver morto/detached, RECONECTA sozinho (reinicializar) — antes só avisava,
 * e o cliente ficava travado até o restart das 03:00.
 */
// ENV-09: WhatsApp "oco" — a página abriu sem as peças internas e o getState falha sem
// ser erro passageiro (ex.: "Cannot read properties of null (reading 'Socket')"). Em
// 23/11/2026 o robô da Lago Sul 2 ficou assim por horas, parecendo online, sem avisar
// ninguém, e perdeu o login. Agora: 1ª falha só registra; na 2ª seguida (~30 min) avisa
// a equipe UMA vez por episódio e tenta religar; enquanto não volta, tenta religar de
// hora em hora. Respondeu de novo → zera e registra que voltou.
function avaliarKeepAlive(est, ok, transiente) {
  const atual = { falhas: (est && est.falhas) || 0, avisado: !!(est && est.avisado) };
  if (ok) return { est: { falhas: 0, avisado: false }, acao: atual.avisado ? 'voltou' : 'nada' };
  const falhas = atual.falhas + 1;
  if (transiente) return { est: { falhas, avisado: atual.avisado }, acao: 'reinicializar' }; // frame morto → autorrecupera
  if (falhas >= 2 && !atual.avisado) return { est: { falhas, avisado: true }, acao: 'avisar' };
  if (falhas > 2 && (falhas - 2) % 4 === 0) return { est: { falhas, avisado: atual.avisado }, acao: 'reinicializar' };
  return { est: { falhas, avisado: atual.avisado }, acao: 'nada' };
}

let keepAliveEstado = { falhas: 0, avisado: false };
function iniciarKeepAlive(minutos = 15) {
  if (keepAliveTimer) return;
  keepAliveTimer = setInterval(async () => {
    let r;
    try {
      const s = await client.getState();
      log('💓 keep-alive — estado: ' + s);
      // conectado mas sem as peças da biblioteca (e sem conseguir recarregar) = não envia nada
      const pecas = s === 'CONNECTED' ? await garantirPecas() : { ok: true };
      if (!pecas.ok) log('⚠️  keep-alive: conectado, mas sem as peças do whatsapp-web.js (' + pecas.erro + ').');
      r = avaliarKeepAlive(keepAliveEstado, pecas.ok, false);
    } catch (e) {
      log('⚠️  keep-alive falhou: ' + e.message);
      r = avaliarKeepAlive(keepAliveEstado, false, ehTransiente(e));
    }
    keepAliveEstado = r.est;
    if (r.acao === 'voltou') log('✅ WhatsApp voltou a responder.');
    if (r.acao === 'avisar') {
      log('🚨 WhatsApp sem responder há 2 verificações seguidas — avisando a equipe e tentando religar.');
      notif.alertar(
        'WhatsApp do robo parou de responder',
        'O WhatsApp do robo nao responde ha cerca de 30 min. Ate voltar, NENHUMA mensagem sai. '
        + 'O robo esta tentando religar sozinho; se o painel (aba WhatsApp) pedir QR, escaneie com o celular do numero do robo.',
        { prioridade: 'urgent', tags: 'rotating_light' },
      );
    }
    if (r.acao === 'avisar' || r.acao === 'reinicializar') await reinicializar();
  }, minutos * 60 * 1000);
  if (keepAliveTimer.unref) keepAliveTimer.unref();
}

/** Encerra com segurança (salva a sessão). Chamado no shutdown do PM2. */
async function destroy() {
  try {
    if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
    if (client) { log('encerrando com destroy()...'); await client.destroy(); }
  } catch (_) { /* ignore */ }
}

module.exports = {
  initWhatsApp, isReady, getClient,
  codigoVencido, sendTexto, sendMidia, sendGrupo, acharGrupo, listarGrupos, normGrupo, escolherGrupo, erroGrupoNaoAchado,
  getCommonGroups, removerDoGrupo, sendGrupoComMencao, sendGrupoMidia, sendGrupoMidiaComMencao,
  iniciarKeepAlive, destroy, toChatId, MessageMedia, conferirResposta,
  avaliarKeepAlive, garantirPecas, ehErroDeReligar,
};

// ── Standalone: escanear o QR pela 1ª vez e deixar a sessão salva ────────────
if (require.main === module) {
  const testeNum = process.argv[2]; // opcional: node src/wa-client.js 5562XXXXXXXXX
  console.log('🐧 Iniciando cliente do WhatsApp (aguarde o QR)...');
  initWhatsApp().then(async () => {
    log('Sessão ativa e salva em: ' + AUTH_DIR);
    if (testeNum) {
      log('Enviando mensagem de teste para ' + testeNum + '...');
      try {
        const msg = await sendTexto(testeNum, 'Teste do cliente único SlimFit ✅ (whatsapp-web.js)');
        log('📨 Enfileirada, aguardando entrega...');
        // Espera a entrega REAL antes de encerrar (senão o destroy corta o envio).
        await new Promise((r) => setTimeout(r, 8000));
        try {
          const ack = msg && typeof msg.ack !== 'undefined' ? msg.ack : '?';
          log('🎉 Mensagem de teste enviada! (ack=' + ack + ')');
        } catch (_) { log('🎉 Mensagem de teste enviada!'); }
      } catch (e) {
        log('❌ Falha no envio de teste: ' + e.message);
      }
      await destroy();
      process.exit(0);
    }
    log('Pode deixar rodando, ou Ctrl+C — a sessão fica salva para o scheduler usar.');
  });
  const sair = async () => { await destroy(); process.exit(0); };
  process.on('SIGINT', sair);
  process.on('SIGTERM', sair);
}
