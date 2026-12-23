/**
 * sofia-listener.ts — conecta a SOFIA ao WhatsApp (número PRÓPRIO dela) e liga
 * o cérebro (sofia.ts). Era a peça que faltava para a Sofia funcionar de ponta
 * a ponta.
 *
 * O que faz:
 *   • Sobe o WhatsApp da Sofia (sessão própria em .wwebjs_auth) e publica o QR
 *     em sofia-wa-status.json — o painel (aba 🤖 Sofia) mostra esse QR.
 *   • Recebe a mensagem da aluna → chama responderComMemoria() → envia a resposta
 *     (e as imagens que a Sofia pediu via enviar_midia).
 *   • Quando VOCÊ responde manualmente pelo WhatsApp, assume a conversa (a Sofia
 *     sai daquela conversa pelos minutos configurados no painel).
 *   • Respeita o liga/desliga (a própria sofia.ts checa sofia-estado.txt).
 *
 * Rodar (na pasta ChatBot):
 *   ANTHROPIC_API_KEY, SOFIA_TOKEN, SOFIA_BOOK_URL no .env
 *   npx tsx sofia-listener.ts        (ou: pm2 start npm --name sofia-listener -- run listener)
 */
import "dotenv/config";
import "./patch-wwebjs.js"; // aplica no boot o fix do envio de mídia (bug __x_id do WhatsApp Web 2026)
import { Client, LocalAuth, MessageMedia } from "whatsapp-web.js";
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { spawn } from "node:child_process";
import QRCode from "qrcode";
import qrcodeTerminal from "qrcode-terminal";
import qrTela from "../Experimental/src/wa-qr-tela.js";
import cacheNavegador from "../Experimental/src/wa-cache-navegador.js";
import saudacaoAuto from "../Experimental/src/saudacao-automatica.js"; // SOF-23: boas-vindas de anúncio/saudação automática não é resposta de gente
import gravacao from "../Experimental/src/gravar-inteiro.js"; // DAD-06: arquivo de estado nunca pela metade
import filaCobranca from "../Experimental/src/fila-cobranca.js"; // COB-01: o que falta enviar não se perde num reinício
import travaArquivo from "../Experimental/src/trava-arquivo.js"; // SOF-21: arquivos que os painéis das lojas também gravam
import sofiaUnidades from "../Experimental/src/sofia-unidades.js"; // SOF-21: a fila de cobrança de cada loja
import aquecimento from "../Experimental/src/sofia-aquecimento.js"; // SOF-12: número em aquecimento + calma depois de conectar // SOF-08: QR pela tela nova de entrada do WhatsApp Web
import { semMarcadorDeNome, primeiroNomeDoContato, responderComMemoria, assumirConversa, registrarNaMemoria, drenarMidias, gerarVariacoes, gerarTextoCampanha, deveResponder, janelaSessaoMs, resumirEClassificar, fichaDaLead, simularResposta, pareceMensagemAutomatica, pareceMensagemDoSistema, gerarFollowup, classificarIntencaoTags, agendarManual, temTagSemInteresse, definirAvisoContaIA } from "./sofia";

// SOF-21 / NOV-04: pasta de uma loja que usa a SoFIA de OUTRA loja deste servidor
// (SOFIA_COMPARTILHADA=1 no ChatBot/.env, gravado na instalação). Esta SoFIA NÃO pode
// subir: seriam duas conexões na mesma sessão do WhatsApp da outra loja (o WhatsApp
// desfaz o vínculo) e duas SoFIAs consumindo as mesmas filas. Sai antes de tudo e se
// tira do pm2 (senão o pm2 a subiria de novo em laço).
if (String(process.env.SOFIA_COMPARTILHADA || "").trim() === "1") {
  console.log("🤝 SOFIA_COMPARTILHADA=1: esta loja usa a SoFIA de outra loja deste servidor — esta SoFIA não sobe.");
  try { if (process.env.pm_id !== undefined) spawn(process.env.PM2_BIN || "pm2", ["delete", String(process.env.pm_id)], { detached: true, stdio: "ignore" }).unref(); } catch { /* sem pm2 */ }
  process.exit(0);
}

// Pasta dos arquivos da Sofia. Por padrão, a pasta de trabalho (comportamento
// atual). Se SOFIA_DIR estiver definida, usa ela — permite guardar prompt/estado
// FORA do repositório, para o "git pull" nunca sobrescrever suas edições.
const DIR = process.env.SOFIA_DIR || process.cwd();
const STATUS_FILE = path.join(DIR, "sofia-wa-status.json");
const AUTH_DIR = process.env.SOFIA_WA_AUTH || path.join(DIR, ".wwebjs_auth");
const HEADLESS = process.env.SOFIA_HEADLESS !== "false";
// Fixa uma versão conhecida do WhatsApp Web (evita travar em 99%). Igual ao robô.
// ATENÇÃO: esse arquivo é de um repositório de terceiros e PODE SUMIR (já virou
// 404). Enquanto o .wwebjs_cache local existe ninguém percebe; no dia em que o
// cache é apagado, o download falha, a página sobe sem os internos do WhatsApp
// Web e o Client.inject estoura em 30s — o processo morre e o pm2 entra em laço
// de reinício. Por isso conferimos a URL antes de usar (ver versaoFixaUsavel).
// WA_WEB_VERSION_URL=off desliga o travamento de versão de vez.
const { gravarInteiro } = gravacao as { gravarInteiro: (arquivo: string, conteudo: string) => void };
const WEB_VERSION_URL = process.env.WA_WEB_VERSION_URL
  || "https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.3000.1046618780-alpha.html";
const VERSAO_FIXA_DESLIGADA = /^(off|none|nao|não|0)$/i.test(String(WEB_VERSION_URL).trim());

function setStatus(estado: string, qr = "", codigo = "", erro = "") {
  try { gravarInteiro(STATUS_FILE, JSON.stringify({ estado, qr, codigo, ...(erro ? { erro } : {}), atualizadoEm: new Date().toISOString() })); } catch {}
}
const log = (m: string) => console.log(`[sofia] ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} ${m}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── Alerta de queda (push no celular via ntfy) ──────────────────────────────
// Mesmo canal do robô: assine o MESMO tópico no app ntfy. Basta ter NTFY_TOPIC
// (e, opcional, NTFY_URL) no ChatBot/.env — o mesmo valor usado pelo robô. Sem
// isso, não faz nada. Anti-spam de 30 min para o QR não repetir a cada refresh.
const NTFY_BASE = (process.env.NTFY_URL || "https://ntfy.sh").replace(/\/+$/, "");
const NTFY_TOPIC = process.env.NTFY_TOPIC || "";
async function enviarNtfy(title: string, body: string, tags = "warning", priority = "high") {
  if (!NTFY_TOPIC) return; // não configurado → silêncio
  try {
    await fetch(`${NTFY_BASE}/${encodeURIComponent(NTFY_TOPIC)}`, {
      method: "POST",
      headers: { Title: title, Priority: priority, Tags: tags },
      body,
      signal: AbortSignal.timeout(15000),
    });
    log(`alerta enviado (ntfy): ${title}`);
  } catch (e: any) { log("falha ao enviar alerta ntfy: " + (e?.message || e)); }
}
// SOF-09: IA sem crédito / chave recusada → push no celular, uma vez por episódio.
definirAvisoContaIA((titulo, corpo) => { log(titulo); return enviarNtfy(titulo, corpo, "rotating_light", "urgent"); });
let ultimoAlertaQr = 0;
async function alertarQuedaQR() {
  const agora = Date.now();
  if (agora - ultimoAlertaQr < 30 * 60 * 1000) return; // anti-spam do QR
  ultimoAlertaQr = agora;
  await enviarNtfy("SoFIA caiu - precisa de QR", "O WhatsApp da SoFIA desconectou. Abra o painel (aba SoFIA -> Configuracao) e escaneie o QR. Ate la, ela nao responde as alunas.", "rotating_light", "urgent");
}
// Personalização: troca {nome} pelo primeiro nome do contato; sem nome, remove o
// marcador de forma limpa (", {nome}" ou "{nome}" viram vazio).
function aplicarNome(texto: string, nome?: string): string {
  const primeiro = String(nome || "").trim().split(/\s+/)[0] || "";
  if (primeiro) return semMarcadorDeNome(texto.replace(/\{nome\}/gi, primeiro), primeiro); // e "[Nome]" que a IA tenha escrito
  // Sem nome: remove o {nome} E a pontuação/espaço grudada nele, dos dois lados
  // ("Oi, {nome}!" → "Oi!"; "{nome}, tudo bem?" → "tudo bem?"), depois limpa
  // espaços dobrados, espaço antes de pontuação e vírgula/pontuação sobrando no início.
  return semMarcadorDeNome(texto, "") // e "[Nome]"/"<nome>" que a IA tenha escrito
    .replace(/\s*,\s*\{nome\}/gi, "")   // vírgula ANTES: "Oi, {nome}" → "Oi"
    .replace(/\{nome\}\s*,\s*/gi, "")   // vírgula DEPOIS: "{nome}, tudo" → "tudo"
    .replace(/\{nome\}/gi, "")          // qualquer resto do marcador
    .replace(/[ \t]{2,}/g, " ")         // espaços dobrados
    .replace(/[ \t]+([!?.,;:])/g, "$1") // espaço antes de pontuação
    .replace(/^[\s,;:!?.]+/, "")        // pontuação/vírgula sobrando no começo
    .trim();
}

// ── "Jeito humano": divide a resposta em várias mensagens e mostra "digitando…"
//    com um tempo proporcional ao tamanho.
//    Os valores vêm do painel (aba 🤖 Sofia → "Jeito de responder"), gravados em
//    sofia-ritmo.json e lidos AQUI a cada mensagem — muda sem reiniciar o listener.
//    Se o arquivo não existir, cai nas variáveis do .env (SOFIA_*) e, por fim, no padrão.
const RITMO_FILE = path.join(DIR, "sofia-ritmo.json");
type Ritmo = { humano: boolean; msPorChar: number; delayMin: number; delayMax: number };
function inteiroEnv(v: string | undefined, padrao: number): number {
  const n = parseInt(v ?? "", 10); return Number.isFinite(n) ? n : padrao;
}
function lerRitmo(): Ritmo {
  const base: Ritmo = {
    humano: process.env.SOFIA_HUMANO !== "false",
    msPorChar: inteiroEnv(process.env.SOFIA_MS_POR_CHAR, 45),
    delayMin: inteiroEnv(process.env.SOFIA_DELAY_MIN, 1200),
    delayMax: inteiroEnv(process.env.SOFIA_DELAY_MAX, 4500),
  };
  try {
    const o = JSON.parse(fs.readFileSync(RITMO_FILE, "utf8"));
    if (o && typeof o === "object") {
      if (o.humano !== undefined) base.humano = o.humano !== false;
      if (o.msPorChar !== undefined) base.msPorChar = inteiroEnv(String(o.msPorChar), base.msPorChar);
      if (o.delayMin !== undefined) base.delayMin = inteiroEnv(String(o.delayMin), base.delayMin);
      if (o.delayMax !== undefined) base.delayMax = inteiroEnv(String(o.delayMax), base.delayMax);
    }
  } catch {}
  if (base.delayMax < base.delayMin) base.delayMax = base.delayMin;
  return base;
}

// Cada parágrafo (separado por linha em branco) vira uma mensagem separada.
function dividirEmMensagens(texto: string): string[] {
  return String(texto || "").split(/\n{2,}/).map((p) => p.trim()).filter((p) => p.length > 0);
}
function delayDigitando(parte: string, r: Ritmo): number {
  return Math.min(r.delayMax, Math.max(r.delayMin, parte.length * r.msPorChar));
}
// "digitando…" SEM getChat: o getChat serializa a conversa e estoura o erro
// minificado ("r") — o robô descobriu isso e passou longe. Por baixo, o
// chat.sendStateTyping() da whatsapp-web.js só chama window.WWebJS.sendChatstate,
// então fazemos isso direto pelo jid (msg.from), sem serializar nada. Best-effort:
// se a versão do WhatsApp Web não tiver essa função, apenas não mostra a bolinha.
async function chatstate(jid: string, estado: "typing" | "recording" | "stop") {
  try {
    const page: any = (client as any).pupPage;
    if (!page) return;
    await page.evaluate(
      (chatId: string, st: string) => (window as any).WWebJS?.sendChatstate?.(st, chatId),
      jid, estado,
    );
  } catch {}
}
async function mostrarDigitando(jid: string) { await chatstate(jid, "typing"); }
async function pararDigitando(jid: string) { await chatstate(jid, "stop"); }

// Envia como gente: "digitando…" + pausa + a mensagem, uma parte de cada vez.
// O envio de verdade é client.sendMessage (não serializa chat) — a mensagem vai
// mesmo que a bolinha de "digitando" não apareça.
// `chaveRegistro` (opcional): quando informado, registra CADA parte enviada no
// inbox — assim o painel mostra as mesmas bolhas que a aluna vê no WhatsApp (no
// modo humano a resposta vira várias mensagens).
// Solta UMA imagem (grade/preços) no WhatsApp, com o "digitando..." antes.
async function soltarImagem(to: string, imagemUrl: string, chaveRegistro?: string) {
  try {
    await mostrarDigitando(to);
    await sleep(900);
    // Aceita URL (http/https) OU arquivo LOCAL no VPS (upload do painel). O painel
    // grava a imagem em SOFIA_DIR/midias e guarda o caminho — aqui anexamos direto.
    const media = /^https?:\/\//i.test(imagemUrl)
      ? await MessageMedia.fromUrl(imagemUrl, { unsafeMime: true })
      : MessageMedia.fromFilePath(imagemUrl);
    await enviar(to, media);
    if (chaveRegistro) registrarInbox(chaveRegistro, to, "", "sofia", "🖼️ (imagem enviada)"); // aparece no painel
  } catch (e: any) { log("falha ao enviar imagem: " + (e?.message || e)); }
}

async function enviarHumano(
  to: string,
  texto: string,
  chaveRegistro?: string,
  midias?: { imagem: string; link: string }[], // imagens desta resposta (grade/preços)
) {
  const r = lerRitmo(); // fresco a cada resposta — o painel manda no ritmo
  const partes = r.humano ? dividirEmMensagens(texto) : [String(texto || "").trim()];
  const jaEnviadas = new Set<string>(); // evita mandar a MESMA parte 2x na resposta (modelo às vezes repete)
  const pend = (midias || []).filter((m) => m && m.imagem).map((m) => ({ ...m, enviada: false }));
  for (let i = 0; i < partes.length; i++) {
    if (!partes[i]) continue;
    const chaveParte = partes[i].replace(/\s+/g, " ").trim().toLowerCase();
    if (jaEnviadas.has(chaveParte)) { log("parte duplicada ignorada"); continue; }
    jaEnviadas.add(chaveParte);
    await mostrarDigitando(to);
    await sleep(delayDigitando(partes[i], r));
    await enviar(to, partes[i]);
    if (chaveRegistro) registrarInbox(chaveRegistro, to, "", "sofia", partes[i]); // painel = WhatsApp
    // Se ESTA bolha anuncia uma imagem (cita o link dela), manda a foto AGORA — logo
    // depois da bolha e ANTES da próxima (ex.: antes do convite). Não deixa pro fim.
    for (const m of pend) {
      if (!m.enviada && m.link && partes[i].includes(m.link)) {
        m.enviada = true;
        await sleep(400 + Math.floor(Math.random() * 500));
        await soltarImagem(to, m.imagem, chaveRegistro);
      }
    }
    if (i < partes.length - 1) await sleep(400 + Math.floor(Math.random() * 500));
  }
  // Imagens que o texto não anunciou (nenhuma bolha citou o link) → manda no fim.
  for (const m of pend) {
    if (!m.enviada) { m.enviada = true; await soltarImagem(to, m.imagem, chaveRegistro); }
  }
  await pararDigitando(to);
}

// User-Agent REAL de Chrome desktop. Sem isso o Chrome headless se anuncia como
// "HeadlessChrome/NNN" e a WhatsApp Web ATUAL cospe a tela "atualize o navegador"
// (mesmo com Chrome novo) — a página nunca injeta window.Debug e o Client.inject
// estoura em 30s. Este era o motivo real de a SoFIA não conectar. O robô só não
// caiu nisso porque está congelado numa versão antiga da WhatsApp Web.
const WA_UA = process.env.WA_USER_AGENT
  || "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36";
// Nome do aparelho em "Dispositivos conectados". Quando DOIS clientes vivem no
// MESMO número (ex.: robô + SoFIA Alunas no número B), usar o mesmo nome faz o
// WhatsApp tratar como o mesmo device e DERRUBAR um (LOGOUT em loop). Dando um
// nome distinto a cada um, eles coexistem como devices separados. Vazio = padrão
// da lib (mantém o número A intocado).
const WA_DEVICE_NAME = process.env.WA_DEVICE_NAME || "";

// CÓDIGO DE PAREAMENTO (alternativa ao QR): ver PAREAR_FILE / PAIR_BOOT abaixo.
// SOFIA_PAIR_NUMBER no .env (só dígitos, com DDI) força sempre o modo código.
let codigoPareamento = "";   // último código emitido
let codigoEm = 0;            // quando foi emitido
let modoPareamento = false;  // enquanto true, NÃO reiniciamos por watchdog (esperando você digitar)

// Decide o cache de versão do WhatsApp Web JÁ NA CONSTRUÇÃO do cliente. Trocar
// client.options.webVersionCache DEPOIS não pega nesta lib — ela lê o cache uma
// vez, na construção. Por isso a SoFIA continuava na versão fixa (que trava),
// mesmo com o log dizendo "ao vivo". PADRÃO: versão AO VIVO (type "none"), que é
// a combinação provada em produção (UA certo + ao vivo → QR). Só fixa se você
// pedir explícito no .env: WA_WEB_VERSION_FILE (arquivo) ou WA_WEB_VERSION_URL.
const CACHE_DIR = path.join(DIR, ".wwebjs_cache");
function resolverCacheInicial(): { cache: any; webVersion?: string; origem?: string } {
  const file = process.env.WA_WEB_VERSION_FILE;
  if (file) {
    try {
      if (fs.existsSync(file)) {
        const versao = path.basename(file).replace(/\.html$/i, "");
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        const destino = path.join(CACHE_DIR, versao + ".html");
        if (path.resolve(file) !== path.resolve(destino)) fs.copyFileSync(file, destino);
        log(`WhatsApp Web: arquivo local ${versao} (${file})`);
        return { cache: { type: "local", path: CACHE_DIR }, webVersion: versao };
      }
      log(`WA_WEB_VERSION_FILE aponta para arquivo inexistente (${file}) — usando versão ao vivo.`);
    } catch (e: any) { log(`versão local falhou (${e?.message || e}) — usando versão ao vivo.`); }
  }
  const url = process.env.WA_WEB_VERSION_URL;
  if (url && !/^(off|none|nao|não|0)$/i.test(url.trim())) {
    log(`WhatsApp Web: versão fixa ${url}`);
    return { cache: { type: "remote", remotePath: url } };
  }
  // Sem versão fixa no .env: se a ao vivo abriu mas não chegou no QR há pouco, usa a
  // RESERVA (mesma lógica de Experimental/src/wa-versao-reserva.js). Em 23/11/2026 o
  // WhatsApp Web mudou e a biblioteca deixou de perceber o QR: todo QR novo falhava.
  const marca = reservaAtiva(), urlRes = urlReserva();
  if (marca && urlRes) {
    log(`WhatsApp Web: versão RESERVA ${urlRes.split("/").pop()} — a versão ao vivo${marca.versao ? " (" + marca.versao + ")" : ""} abriu mas não chegou no QR. Volta a tentar a ao vivo em ${RESERVA_DIAS} dias.`);
    return { cache: { type: "remote", remotePath: urlRes }, origem: "reserva" };
  }
  log("WhatsApp Web: versão ao vivo (padrão)");
  return { cache: { type: "none" }, origem: "aovivo" };
}
const RESERVA_URL_PADRAO = "https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.3000.1055837054-alpha.html";
const RESERVA_DIAS = 7;
const RESERVA_FILE = path.join(DIR, ".sofia-versao-reserva.json");
function urlReserva(): string {
  const v = String(process.env.WA_WEB_VERSION_RESERVA ?? "").trim();
  if (/^(off|none|nao|não|0)$/i.test(v)) return "";
  return v || RESERVA_URL_PADRAO;
}
function reservaAtiva(): { em: number; versao?: string } | null {
  try { const o = JSON.parse(fs.readFileSync(RESERVA_FILE, "utf8")); if (o?.em && Date.now() - o.em < RESERVA_DIAS * 86400_000) return o; } catch { /* sem marcador */ }
  return null;
}
const WEB0: { cache: any; webVersion?: string; origem?: string } = resolverCacheInicial();

// CONECTAR POR CÓDIGO — do jeito que a biblioteca suporta: o cliente NASCE no modo
// "parear com número" (opção pairWithPhoneNumber) e ela mesma pede o código na hora
// certa, emitindo o evento "code". Pedir o código DENTRO do evento "qr" (como era
// antes) falha com um erro interno do WhatsApp sem texto ("t"). Por isso o botão
// "Gerar código" grava o número aqui e reinicia a SoFIA; o arquivo vale 15 min.
const PAREAR_FILE = path.join(DIR, "sofia-parear.json");
const PAREAR_RECUSADO = path.join(DIR, "sofia-parear-recusado.txt"); // quando o WhatsApp recusou o código pela última vez
function lerPareamentoBoot(): string {
  try {
    const o = JSON.parse(fs.readFileSync(PAREAR_FILE, "utf8")) || {};
    const num = String(o.numero || "").replace(/\D/g, "");
    // Vale UMA subida: apaga já. Se o código não sair, o próximo reinício volta ao
    // QR — sem isso o watchdog reiniciava e ficava pedindo código em laço.
    fs.rmSync(PAREAR_FILE, { force: true });
    if (num.length >= 10 && Date.now() - (+o.em || 0) < 15 * 60_000) return num;
  } catch { /* sem pedido */ }
  // SOFIA_PAIR_NUMBER (.env) força o modo código em TODA subida — mas, se o WhatsApp
  // recusou o código nas últimas 6 h, ignora (senão fica num laço recusa → reinicia).
  const doEnv = (process.env.SOFIA_PAIR_NUMBER || "").replace(/\D/g, "");
  if (doEnv) {
    let recusadoEm = 0; try { recusadoEm = fs.statSync(PAREAR_RECUSADO).mtimeMs; } catch {}
    if (Date.now() - recusadoEm < 6 * 3600_000) { log(`SOFIA_PAIR_NUMBER no .env ignorado: o WhatsApp recusou o código há menos de 6 h — subindo no QR.`); return ""; }
  }
  return doEnv;
}
const PAIR_BOOT = lerPareamentoBoot();
if (PAIR_BOOT) log(`🔢 iniciando no modo CONECTAR POR CÓDIGO (número ${PAIR_BOOT}) — o código aparece no painel em instantes.`);

const client = new Client({
  authStrategy: new LocalAuth({ dataPath: AUTH_DIR }),
  webVersionCache: WEB0.cache,
  ...(WEB0.webVersion ? { webVersion: WEB0.webVersion } : {}),
  ...(WA_DEVICE_NAME ? { deviceName: WA_DEVICE_NAME } : {}),
  ...(PAIR_BOOT ? { pairWithPhoneNumber: { phoneNumber: PAIR_BOOT, showNotification: true, intervalMs: 180000 } } : {}),
  // Espera do WhatsApp Web abrir/conectar. O padrão da biblioteca (30 s) estoura em
  // servidor com várias unidades (vários Chromium) e a SoFIA nunca chega no QR.
  // (60 s ainda estourava no Lago Sul — 2 unidades no mesmo servidor — e com o perfil
  // limpo, que baixa o WhatsApp Web inteiro de novo: agora 2 min.)
  authTimeoutMs: parseInt(process.env.SOFIA_AUTH_TIMEOUT_MS || "120000", 10),
  userAgent: WA_UA,
  puppeteer: {
    headless: HEADLESS,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu", ...cacheNavegador.ARGS], // cache até 100 MB (DEP-09)
  },
});

// jid → telefone/chave (mesma normalização nos dois handlers, para o handoff
// pausar exatamente a conversa que a Sofia estava respondendo).
function jidParaTel(jid: string) { return String(jid || "").replace(/@(c\.us|lid)$/, ""); }

// Resolve o TELEFONE REAL do contato. Para "@c.us" o próprio jid já é o número.
// Para o formato novo "@lid" o jid é um ID interno (NÃO é telefone) — aí buscamos
// o número de verdade em getContact() (best-effort). Sem isso, o agendamento ia
// para o EVO com o "@lid" e a confirmação do robô voltava "número não tem WhatsApp".
// Resolvemos UMA vez por contato e guardamos em cache, para a chave de memória e o
// handoff ficarem estáveis mesmo que um getContact posterior falhe.
const telCache = new Map<string, string>();
function soDigitos(v: any) { return String((v && (v._serialized || v.user || v)) || "").replace(/\D/g, ""); }
function pareceTelefone(s: string) { return /^\d{11,15}$/.test(s); } // com DDI: 55 + DDD + número

// Tenta descobrir o TELEFONE REAL de um contato "@lid" (o jid é um ID interno,
// NÃO é telefone). Tenta, em ordem: getContact().number → campos "Pn" que o
// protocolo novo às vezes traz no msg._data → store interno (pupPage). Se nada
// vier, loga um DIAGNÓSTICO com os campos disponíveis (pra mirarmos certo nesta
// versão) e devolve "" (sem número). Nunca devolve o próprio LID como telefone.
// Store interno da página (nomes variam por versão — tudo best-effort). Recebe o
// JID, não a mensagem, então serve tanto para quem manda quanto para quem recebe.
async function telefoneDoLidPelaPagina(jid: string, lid: string): Promise<string> {
  try {
    const page: any = (client as any).pupPage;
    if (!page) return "";
    const bruto = await page.evaluate((lidJid: string) => {
      try {
        const S: any = (window as any).Store || {};
        const fns = [S.LidUtils && S.LidUtils.getPhoneNumber, S.NumberInfo && S.NumberInfo.getPhoneNumber];
        for (const fn of fns) { if (typeof fn === "function") { const r = fn(lidJid); const s = r && (r._serialized || r.user || r); if (s) return String(s); } }
        const WW: any = (window as any).WWebJS;
        if (WW && typeof WW.getContact === "function") { const c = WW.getContact(lidJid); if (c && c.number) return String(c.number); }
      } catch (e) {}
      return "";
    }, jid);
    const num = soDigitos(bruto);
    if (pareceTelefone(num) && num !== lid) { log(`@lid ${jid} → telefone ${num} (Store)`); return num; }
  } catch {}
  return "";
}

async function telefoneDoLid(msg: any, jid: string, lid: string): Promise<string> {
  // 1) getContact(): em "@lid", o telefone REAL vem no c.id (@c.us) — o c.number
  //    costuma trazer o próprio LID. Então tentamos o c.id PRIMEIRO.
  try {
    const c = await msg.getContact();
    const idSer: string = (c && c.id && c.id._serialized) || "";
    if (idSer.endsWith("@c.us")) {
      const num = soDigitos(c.id.user);
      if (pareceTelefone(num) && num !== lid) { log(`@lid ${jid} → telefone ${num} (getContact.id)`); return num; }
    }
    const num2 = soDigitos(c && c.number);
    if (pareceTelefone(num2) && num2 !== lid) { log(`@lid ${jid} → telefone ${num2} (getContact.number)`); return num2; }
  } catch {}
  // 2) Campos do protocolo novo que às vezes acompanham o LID
  try {
    const d: any = msg._data || {};
    for (const cand of [d.senderPn, d.peerRecipientPn, d.recipientPn, d.participantPn, d.author]) {
      const num = soDigitos(cand);
      if (pareceTelefone(num) && num !== lid) { log(`@lid ${jid} → telefone ${num} (msg._data)`); return num; }
    }
  } catch {}
  // 3) Store interno (nomes variam por versão — tudo best-effort)
  {
    const num = await telefoneDoLidPelaPagina(jid, lid);
    if (num) return num;
  }
  // 4) Diagnóstico: mostra o que existe, pra sabermos qual campo usar nesta versão
  try {
    const c: any = await msg.getContact().catch(() => null);
    const d: any = msg._data || {};
    const chaves = Object.keys(d).filter((k) => /pn|phone|number|author|recipient|sender/i.test(k));
    log(`DIAG @lid ${jid}: number=${c && c.number} id=${c && c.id && c.id._serialized} campos=[${chaves.map((k) => k + "=" + JSON.stringify(soDigitos((d as any)[k]) || (d as any)[k])).join(", ")}]`);
  } catch {}
  log(`aviso: não achei o telefone real de ${jid} — agendamento fica sem número (avise pela Sofia).`);
  return "";
}

// Resolve DUAS coisas por contato (com cache, para ficarem estáveis):
//   • chave    → id estável para MEMÓRIA e handoff (telefone real, ou o LID quando
//                não dá pra descobrir — nunca colide entre contatos diferentes).
//   • telefone → telefone REAL para o AGENDAMENTO (ou "" quando não dá pra achar;
//                NUNCA o LID, pra não mandar lixo ao EVO).
const telRealCache = new Map<string, string>();

// ── Blindagem LID (preparação para o WhatsApp esconder o telefone) ───────────
// APRENDE o telefone de cada LID assim que descobre e PERSISTE. Assim, se uma
// mensagem futura vier só com o LID (telefoneDoLid falhar naquela hora), a gente
// ainda reconhece o mesmo contato pelo que já aprendeu. Também conta os LIDs que
// NUNCA resolveram um telefone — é o termômetro que aparece no painel → Saúde:
// se esse número começar a subir, é sinal de que a migração está nos afetando.
const LID_MAP_FILE = path.join(DIR, "sofia-lid-map.json");     // { "<lid>": { tel, em } }
const LID_STATS_FILE = path.join(DIR, "sofia-lid-stats.json"); // { mapeados, semTel, ultimoSemTelEm, em }
const lidMap = new Map<string, string>();  // lid → telefone real aprendido
const lidSemTel = new Set<string>();       // lids vistos que nunca deram telefone
let ultimoSemTelEm = 0;
try { const o = JSON.parse(fs.readFileSync(LID_MAP_FILE, "utf8")); if (o && typeof o === "object") for (const k of Object.keys(o)) { const t = o[k] && (o[k].tel || o[k]); if (t) lidMap.set(k, String(t)); } } catch {}
try { const s = JSON.parse(fs.readFileSync(LID_STATS_FILE, "utf8")); if (s && Array.isArray(s.semTelLista)) for (const l of s.semTelLista) lidSemTel.add(String(l)); if (s && s.ultimoSemTelEm) ultimoSemTelEm = +s.ultimoSemTelEm || 0; } catch {}
let lidSalvarTimer: ReturnType<typeof setTimeout> | null = null;
function persistirLid() {
  if (lidSalvarTimer) return;
  lidSalvarTimer = setTimeout(() => {
    lidSalvarTimer = null;
    try { const m: Record<string, { tel: string; em: number }> = {}; for (const [k, v] of lidMap) m[k] = { tel: v, em: Date.now() }; gravarInteiro(LID_MAP_FILE, JSON.stringify(m)); } catch {}
    try { gravarInteiro(LID_STATS_FILE, JSON.stringify({ mapeados: lidMap.size, semTel: lidSemTel.size, ultimoSemTelEm, semTelLista: [...lidSemTel].slice(-500), em: Date.now() })); } catch {}
  }, 2000);
}
function lembrarLid(lid: string, tel: string) {
  if (!lid || !tel) return;
  const mudou = lidMap.get(lid) !== tel || lidSemTel.has(lid);
  lidMap.set(lid, tel); lidSemTel.delete(lid);
  if (mudou) { persistirLid(); fundirConversaLid(lid, tel); }
}
function telLembradoDoLid(lid: string): string { return lidMap.get(lid) || ""; }
function marcarLidSemTel(lid: string) { if (!lid || lidMap.has(lid) || lidSemTel.has(lid)) return; lidSemTel.add(lid); ultimoSemTelEm = Date.now(); persistirLid(); }

// ── Reconciliação de conversas presas a um LID ───────────────────────────────
// Conversas ANTIGAS podem ter ficado guardadas sob o LID cru (ID interno do
// WhatsApp, ~15 dígitos) porque, na época, o robô não descobriu o telefone real —
// e conversas paradas não re-tentam. No painel elas aparecem com o LID e "sem
// tags" (o CRM guarda por TELEFONE). Aqui, já conectados, buscamos o telefone real
// de cada LID preso e FUNDIMOS a conversa com a do telefone (lembrarLid chama
// fundirConversaLid), então a tag do CRM volta a aparecer e a conversa vira única.
// Heurística segura: chave só-dígitos com 14+ caracteres é um LID (telefone BR com
// DDI tem no máx. 13), então nunca tocamos numa conversa de telefone real.
let reconciliandoLids = false;
async function reconciliarLidsDormentes() {
  if (reconciliandoLids || !pronta) return;
  reconciliandoLids = true;
  try {
    const alvos: string[] = [];
    for (const k of inbox.keys()) { if (/^\d{14,}$/.test(k) && !lidMap.has(k)) alvos.push(k); }
    if (alvos.length) {
      log(`🔗 LIDs: ${alvos.length} conversa(s) presas a um LID — buscando o telefone real...`);
      let unidas = 0;
      for (const lid of alvos.slice(0, 60)) {
        if (!pronta) break;
        let tel = "";
        try {
          const c: any = await (client as any).getContactById(lid + "@lid");
          const idSer: string = (c && c.id && c.id._serialized) || "";
          if (idSer.endsWith("@c.us")) { const n = soDigitos(c.id.user); if (pareceTelefone(n) && n !== lid) tel = n; }
          if (!tel) { const n2 = soDigitos(c && c.number); if (pareceTelefone(n2) && n2 !== lid) tel = n2; }
        } catch {}
        if (!tel) { try { tel = await telefoneDoLidPelaPagina(lid + "@lid", lid); } catch {} }
        if (tel && pareceTelefone(tel) && tel !== lid) { lembrarLid(lid, tel); unidas++; } // aprende + funde a conversa
        await sleep(1500); // não martela o WhatsApp
      }
      if (unidas) log(`🔗 LIDs: ${unidas} conversa(s) unida(s) ao telefone (a tag do CRM volta a aparecer no painel).`);
    }
  } catch (e: any) { log("aviso: reconciliação de LIDs falhou: " + (e?.message || e)); }
  finally { reconciliandoLids = false; }
}
let reconAgendada = false;
function agendarReconciliacaoLids() {
  if (reconAgendada) return; reconAgendada = true;
  setTimeout(() => { reconciliarLidsDormentes().catch(() => {}); }, 45000);            // uma vez, ~45s após conectar (Store já carregado)
  setInterval(() => { reconciliarLidsDormentes().catch(() => {}); }, 3 * 3600 * 1000); // de leve, a cada 3h — pega as que ainda escaparem
  setTimeout(() => { try { reconciliar9Duplicados(); dedupMensagensInbox(); corrigirAutoriaCampanhas(); } catch {} }, 8000);              // funde dupes do 9º dígito + limpa mensagens duplicadas logo no boot (não depende do WhatsApp)
  setInterval(() => { try { reconciliar9Duplicados(); dedupMensagensInbox(); corrigirAutoriaCampanhas(); } catch {} }, 3 * 3600 * 1000);  // e de leve, a cada 3h
}

// Chave de inbox para uma mensagem que NÓS iniciamos (campanha): usa a identidade
// CANÔNICA resolvida no envio (a mesma em que a resposta da pessoa vai cair),
// não o número cru do cadastro. Sem isso, o envio caía numa conversa e a resposta
// dela em OUTRA (por causa do 9º dígito / LID), sumindo do painel.
function chaveDoEnvio(alvo: string, telCru: string): string {
  if (alvo && alvo.endsWith("@c.us")) return jidParaTel(alvo);       // telefone canônico (com o 9 certo)
  const tel = String(telCru || "").replace(/\D/g, "");
  if (alvo && alvo.endsWith("@lid")) {
    const lid = jidParaTel(alvo);
    // Numa campanha nós JÁ conhecemos o telefone real (telCru, do cadastro). Usa ele
    // como chave — em vez do LID cru — e memoriza o mapa LID→telefone, para a RESPOSTA
    // dela (que chega como "@lid") cair na MESMA conversa. Sem isso, a conversa
    // aparecia no painel como um número interno (ex.: 262091856445504).
    if (pareceTelefone(tel)) { lembrarLid(lid, tel); return tel; }
    return telLembradoDoLid(lid) || lid; // sem telefone conhecido → o que já sabíamos, senão o LID
  }
  return tel;
}

// Um LID que não resolveu o telefone AGORA pode resolver daqui a pouco (o
// contato entra na agenda, o Store carrega, chega uma mensagem com o campo "Pn").
// Por isso o cache de "não achei" vale só alguns minutos — senão a conversa
// ficava presa ao LID cru até reiniciar o processo.
const RETENTAR_LID_MS = 5 * 60 * 1000;
const ultimaTentativaLid = new Map<string, number>();
function cacheDaChave(jid: string): { chave: string; telefone: string } | null {
  if (!telCache.has(jid)) return null;
  const cached = { chave: telCache.get(jid) as string, telefone: telRealCache.get(jid) || "" };
  if (cached.telefone) return cached;                                   // já resolvido
  if (Date.now() - (ultimaTentativaLid.get(jid) || 0) < RETENTAR_LID_MS) return cached;
  return null;                                                          // passou o prazo → tenta de novo
}
function guardarChave(jid: string, chave: string, telefone: string) {
  telCache.set(jid, chave);
  telRealCache.set(jid, telefone);
  if (!telefone) ultimaTentativaLid.set(jid, Date.now()); else ultimaTentativaLid.delete(jid);
}

async function resolverTel(msg: any): Promise<{ chave: string; telefone: string }> {
  const jid: string = msg.from || msg.to || "";
  const cache = cacheDaChave(jid);
  if (cache) return cache;
  let telefone = "";
  if (jid.endsWith("@lid")) {
    const lid = jidParaTel(jid);
    telefone = await telefoneDoLid(msg, jid, lid); // "" se não achar agora
    if (telefone) lembrarLid(lid, telefone);       // aprendeu → guarda p/ sempre
    else { telefone = telLembradoDoLid(lid); if (!telefone) marcarLidSemTel(lid); } // tenta o que já sabia; senão, conta no termômetro
  } else {
    telefone = jidParaTel(jid); // @c.us: o jid já é o telefone
  }
  const chave = telefone || jidParaTel(jid); // estável: telefone real, senão o LID
  guardarChave(jid, chave, telefone);
  return { chave, telefone };
}

// Telefone de um "@lid" de DESTINO (mensagem que SAIU do nosso número). Aqui não
// dá para usar msg.getContact(): numa mensagem fromMe ele devolve o NOSSO contato,
// e aprender esse número gravaria o telefone errado no mapa de LIDs. Ordem:
// o que já aprendemos → campos "Pn" do protocolo (na saída trazem o destinatário)
// → getContactById(jid) → Store da página.
async function telefoneDoLidDestino(msg: any, jid: string, lid: string): Promise<string> {
  const ok = (n: string) => pareceTelefone(n) && n !== lid;
  const lembrado = telLembradoDoLid(lid);
  if (ok(lembrado)) return lembrado;
  try {
    const d: any = msg._data || {};
    for (const cand of [d.recipientPn, d.peerRecipientPn, d.to, d.chatId]) {
      const num = soDigitos(cand);
      if (ok(num)) { log(`@lid ${jid} → telefone ${num} (destino, msg._data)`); return num; }
    }
  } catch {}
  try {
    const c: any = await (client as any).getContactById(jid);
    const idSer: string = (c && c.id && c.id._serialized) || "";
    if (idSer.endsWith("@c.us")) {
      const num = soDigitos(c.id.user);
      if (ok(num)) { log(`@lid ${jid} → telefone ${num} (destino, getContactById.id)`); return num; }
    }
    const num2 = soDigitos(c && c.number);
    if (ok(num2)) { log(`@lid ${jid} → telefone ${num2} (destino, getContactById.number)`); return num2; }
  } catch {}
  return await telefoneDoLidPelaPagina(jid, lid);
}

// Mesma ideia do resolverTel, mas para o JID de DESTINO. Usado quando VOCÊ
// responde direto pelo celular: sem isso a conversa entrava no painel com o LID
// cru no lugar do telefone (ex.: "101047745941681").
async function resolverTelDestino(msg: any, jid: string): Promise<{ chave: string; telefone: string }> {
  const cache = cacheDaChave(jid);
  if (cache) return cache;
  let telefone = "";
  if (jid.endsWith("@lid")) {
    const lid = jidParaTel(jid);
    telefone = await telefoneDoLidDestino(msg, jid, lid);
    if (telefone) lembrarLid(lid, telefone);
    else marcarLidSemTel(lid);
  } else {
    telefone = jidParaTel(jid);
  }
  const chave = telefone || jidParaTel(jid);
  guardarChave(jid, chave, telefone);
  return { chave, telefone };
}

// Quantas mensagens a PRÓPRIA Sofia enviou e ainda não "ecoaram" no evento
// message_create. Incrementa ANTES de enviar (sem corrida) e decrementa quando
// o eco chega. Um message_create fromMe SEM eco pendente = VOCÊ respondeu
// manualmente (handoff). À prova de corrida, ao contrário do id salvo depois.
const pendentesEco = new Map<string, number>();
function incEco(jid: string) { pendentesEco.set(jid, (pendentesEco.get(jid) || 0) + 1); }
function decEco(jid: string) { const n = (pendentesEco.get(jid) || 0) - 1; if (n > 0) pendentesEco.set(jid, n); else pendentesEco.delete(jid); }

// Anti-duplicata do PATROCINADO (click-to-WhatsApp do Instagram/Facebook): a
// mensagem do anúncio às vezes chega TAMBÉM como um message_create "fromMe" com o
// MESMO texto que a lead acabou de enviar. Sem tratar, era tratada como "resposta
// manual" e PAUSAVA a SoFIA (handoff) indevidamente. Guardamos o texto das últimas
// mensagens RECEBIDAS por contato (~40s); se um fromMe repetir exatamente esse
// texto para o mesmo contato nesse tempo, é o eco do anúncio — ignoramos.
const ENTRADA_RECENTE_MS = 40000;
const entradasRecentes = new Map<string, number>(); // `${chave}|${texto}` -> quando
function marcarEntrada(chave: string, texto: string) {
  const t = String(texto || "").trim();
  if (!t) return;
  entradasRecentes.set(`${chave}|${t}`, Date.now());
  if (entradasRecentes.size > 300) { // limpeza preguiçosa
    const corte = Date.now() - ENTRADA_RECENTE_MS;
    for (const [k, em] of entradasRecentes) if (em < corte) entradasRecentes.delete(k);
  }
}
// SOF-23: quando a última mensagem DELA chegou (relógio do WhatsApp), por jid e por telefone.
const ultimaEntrada = new Map<string, number>();
const pistasEntrada = new Map<string, string>(); // de onde ela veio (anúncio), quando o WhatsApp diz
const instanteDe = (msg: any): number => (Number(msg?.timestamp) || 0) * 1000 || Date.now();
function anotarEntrada(chave: string, msg: any) {
  ultimaEntrada.delete(chave); ultimaEntrada.set(chave, instanteDe(msg));
  const p = saudacaoAuto.pistas(msg?._data); if (p) { pistasEntrada.set(chave, p); if (pistasEntrada.size > 300) pistasEntrada.delete(pistasEntrada.keys().next().value as string); }
  if (ultimaEntrada.size > 1000) ultimaEntrada.delete(ultimaEntrada.keys().next().value as string);
}
function ecoDeEntrada(chave: string, texto: string): boolean {
  const t = String(texto || "").trim();
  if (!t) return false;
  const em = entradasRecentes.get(`${chave}|${t}`);
  return !!em && (Date.now() - em) < ENTRADA_RECENTE_MS;
}

async function enviar(to: string, conteudo: any, opts?: any) {
  incEco(to);
  try { return await client.sendMessage(to, conteudo, opts); }
  catch (e) { decEco(to); throw e; } // envio falhou → não deixa o contador preso
}

client.on("qr", async (qr) => {
  // Esperando um HUMANO escanear — NÃO é travamento. Desarma o watchdog para não
  // matar o processo (e trocar o QR) no meio da leitura. Ele é re-armado quando
  // a sessão autenticar (aí sim faz sentido cobrar o "PRONTA").
  if (bootTimer) { clearTimeout(bootTimer); bootTimer = null; }

  log("QR recebido — escaneie pelo painel (aba 🤖 Sofia) ou aqui no terminal:");
  alertarQuedaQR(); // push no celular (mesmo canal do robô) — sessão caiu, precisa reescanear
  try { qrcodeTerminal.generate(qr, { small: true }); } catch {}
  try { const dataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 320 }); setStatus("qr", dataUrl); }
  catch { setStatus("qr", ""); }
});
client.on("authenticated", () => { autenticadaEm = Date.now(); log("autenticada."); setStatus("iniciando"); armarWatchdogBoot(); });
client.on("ready", () => { pronta = true; prontaDesde = Date.now(); modoPareamento = false; codigoPareamento = ""; try { fs.rmSync(PAREAR_FILE, { force: true }); } catch {} if (bootTimer) clearTimeout(bootTimer); gravarFails(0); log("PRONTA — respondendo as alunas."); setStatus("conectado"); agendarReconciliacaoLids(); agendarCatchup(); });
client.on("change_state", (s: string) => log("estado: " + s));
// Código de pareamento emitido pela própria biblioteca (modo pairWithPhoneNumber).
// Ela renova sozinha a cada 3 min enquanto não conectar.
client.on("code", (code: string) => {
  const bruto = String(code || "").toUpperCase().replace(/\s|-/g, "");
  const fmt = bruto.length === 8 ? `${bruto.slice(0, 4)}-${bruto.slice(4)}` : bruto;
  codigoPareamento = fmt; codigoEm = Date.now(); modoPareamento = true;
  if (bootTimer) { clearTimeout(bootTimer); bootTimer = null; } // esperando um humano digitar: não é travamento
  log(`🔑 CÓDIGO DE PAREAMENTO: ${fmt}  (número ${PAIR_BOOT}) — no celular da SoFIA: Aparelhos conectados → Conectar um aparelho → "Conectar com número de telefone".`);
  alertarQuedaQR();
  setStatus("codigo", "", fmt);
});
// SOF-08: na tela nova de entrada do WhatsApp Web (24/11/2026) a biblioteca não entrega
// o código. Aos 25 s, se ainda não veio, pedimos o código NA PÁGINA (wa-qr-tela.js).
let fluxoCodigo = false; // pedindo/mostrando o código pela página: a falha do init não interfere
async function codigoPelaTela() {
  const pg: any = (client as any).pupPage;
  if (pronta || codigoPareamento || fluxoCodigo || !pg) return;
  let tela: any = null;
  try { tela = await Promise.race([pg.evaluate(qrTela.lerTela, true), sleep(8000).then(() => null)]); } catch { tela = null; }
  if (!tela || !tela.naTelaDeLogin) return; // a tela de entrada ainda não abriu — a próxima tentativa confere de novo
  fluxoCodigo = true;
  log(`🔢 pedindo o código de conexão pela página (número ${PAIR_BOOT})…`);
  const r: any = await qrTela.pedirCodigoPelaTela(pg, PAIR_BOOT);
  if (!r.codigo) {
    log(`não consegui o código pela página (${r.erro || "sem motivo"})${r.tela ? ` — tela: "${r.tela}"` : ""}. Voltando ao QR.`);
    try { fs.rmSync(PAREAR_FILE, { force: true }); } catch {}
    setStatus("qr", "", "", "Não consegui gerar o código. Voltando ao QR — escaneie o QR ou tente o código mais tarde.");
    await fecharNavegador(); process.exit(0); return;
  }
  codigoPareamento = r.codigo; codigoEm = Date.now(); modoPareamento = true;
  if (bootTimer) { clearTimeout(bootTimer); bootTimer = null; }
  log(`🔑 CÓDIGO DE PAREAMENTO: ${r.codigo}  (número ${PAIR_BOOT}, pela ${r.via === "interno" ? "conexão interna" : "tela"}) — no celular da SoFIA: Aparelhos conectados → Conectar um aparelho → "Conectar com número de telefone".`);
  alertarQuedaQR();
  setStatus("codigo", "", r.codigo);
  const res = await qrTela.esperarEntrada(pg, r.codigo, { log, dormir: sleep });
  if (res === "entrou") {
    gravarFails(0); setStatus("iniciando");
    if (await conexaoAposLogin() === "pronto") { log("Código: conectada neste mesmo processo — sem reiniciar."); return; }
    await fecharNavegador(); log("subindo de novo com o login salvo…"); process.exit(0); return;
  }
  log("ninguém digitou o código em 10 min — voltando ao QR.");
  setStatus("qr", "", "", "O código expirou. Gere outro ou escaneie o QR.");
  await fecharNavegador(); process.exit(0);
}
if (PAIR_BOOT) {
  // Tenta aos 25 s e de 10 em 10 s até 75 s: em servidor lento a tela de entrada demora a abrir.
  for (const t of [25, 35, 45, 55, 65, 75]) setTimeout(() => { codigoPelaTela().catch((e) => { log("erro no código pela página: " + (e?.message || e)); fluxoCodigo = false; }); }, t * 1000);
  // Sem código em 90 s → desiste do modo código e volta ao QR (reinicia).
  setTimeout(() => {
    if (pronta || codigoPareamento || fluxoCodigo) return;
    log("o WhatsApp não entregou o código de pareamento em 90s — voltando ao QR.");
    try { fs.rmSync(PAREAR_FILE, { force: true }); } catch {}
    setStatus("qr", "", "", "Não consegui gerar o código (o WhatsApp não respondeu). Voltando ao QR — tente o código de novo mais tarde ou escaneie o QR.");
    setTimeout(() => process.exit(0), 1500);
  }, 90_000);
}
client.on("disconnected", (m: any) => {
  pronta = false;
  // LOGOUT = o vínculo foi DESFEITO (o aparelho sai de "Dispositivos conectados"
  // e volta a pedir QR). Qualquer outro motivo é só queda de conexão, que
  // reconecta sozinha. Distinguir os dois no log evita caçar o problema errado.
  const motivo = String(m || "");
  if (/logout/i.test(motivo)) {
    log(`desconectada: ${motivo} — o VÍNCULO foi desfeito (não é queda de rede). Vai pedir QR de novo.`);
    setStatus("desconectado");
    pedirLimpezaDoLogin("LOGOUT: o vínculo com o celular foi desfeito");
    setTimeout(() => process.exit(0), 1500); // pm2 sobe de novo, já limpando o login morto
    return;
  }
  log(`desconectada: ${motivo} — queda de conexão; tento reconectar sozinha.`);
  setStatus("desconectado");
  armarWatchdogBoot();
});

// ── Auto-recuperação do "travou no carregamento" (autentica mas nunca chega em
//    PRONTA). ESCALONA, para não virar loop destrutivo:
//      tentativa 1 → só reinicia (reaproveita o cache; muitas vezes já resolve);
//      tentativa 2 → limpa o cache do WhatsApp Web (NÃO o login) e reinicia;
//      tentativa >= MAX → PARA de reiniciar e fica ociosa pedindo atenção
//        (evita o loop infinito de reinícios). O contador zera quando conecta.
//    Desligue com SOFIA_BOOT_TIMEOUT_MS=0.
// Tem de ser MAIOR que a espera do WhatsApp (SOFIA_AUTH_TIMEOUT_MS, 2 min): com 75 s o
// vigia cortava uma subida lenta que ainda ia conectar.
const BOOT_TIMEOUT_MS = parseInt(process.env.SOFIA_BOOT_TIMEOUT_MS || "150000", 10);  // 2,5 min (0 desliga)
const BOOT_MAX_TENTATIVAS = parseInt(process.env.SOFIA_BOOT_MAX_TENTATIVAS || "6", 10);
const FAILS_FILE = path.join(DIR, ".sofia-boot-fails");
function lerFails() { try { return parseInt(fs.readFileSync(FAILS_FILE, "utf8").trim(), 10) || 0; } catch { return 0; } }
function gravarFails(n: number) { try { fs.writeFileSync(FAILS_FILE, String(n), "utf8"); } catch {} }
function limparCacheWa() {
  try { fs.rmSync(path.join(AUTH_DIR, "..", ".wwebjs_cache"), { recursive: true, force: true }); } catch {}
  try { fs.rmSync(path.join(DIR, ".wwebjs_cache"), { recursive: true, force: true }); } catch {}
}

// TRAVA DO CHROMIUM (SingletonLock/Cookie/Socket): dentro da pasta de sessão o
// Chromium deixa um "SingletonLock" que guarda NOME-DA-MÁQUINA + PID de quem
// abriu o perfil. Se o processo cair sem fechar limpo — OU se o HOSTNAME do VPS
// mudar — o Chromium lê essa trava, vê um nome de máquina diferente do atual e
// RECUSA abrir ("profile appears to be in use ... on another computer"), com
// "Failed to launch the browser process: Code: 21". Aí a SoFIA trava em laço e
// nunca chega no QR. Apagar a trava é seguro: ela NÃO é a sessão do WhatsApp (o
// login fica em Default/); o Chromium recria a trava ao subir. Fazemos isso todo
// boot, antes de iniciar o cliente, então uma troca de nome do servidor (comum ao
// provisionar novas unidades) ou uma queda suja se conserta sozinha.
function limparTravaSingleton() {
  try {
    if (!fs.existsSync(AUTH_DIR)) return;
    for (const nome of fs.readdirSync(AUTH_DIR)) {
      if (!nome.startsWith("session")) continue;     // session ou session-<clientId>
      const perfil = path.join(AUTH_DIR, nome);
      for (const trava of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
        try { fs.rmSync(path.join(perfil, trava), { force: true }); } catch {}
      }
    }
  } catch {}
}

// Depois de um LOGOUT a pasta de login guarda uma sessão MORTA. O whatsapp-web.js
// tenta reusar essa sessão e trava em "iniciando" sem nunca emitir o QR — e o
// watchdog não resolve, porque ele limpa só o cache, nunca o login. Então quando
// o vínculo cai deixamos um bilhete e SAÍMOS; no próximo boot a pasta é apagada
// ANTES de subir o cliente (apagar com o navegador aberto deixa arquivo preso) e
// o QR aparece em segundos. Some só o login — conversas, tags e prompt não moram aqui.
const LIMPAR_AUTH_FILE = path.join(DIR, ".sofia-limpar-auth");
function pedirLimpezaDoLogin(porque: string) {
  try { fs.writeFileSync(LIMPAR_AUTH_FILE, JSON.stringify({ porque, em: Date.now() }), "utf8"); } catch {}
}
function limparLoginSePedido() {
  if (!fs.existsSync(LIMPAR_AUTH_FILE)) return;
  let porque = "";
  try { porque = (JSON.parse(fs.readFileSync(LIMPAR_AUTH_FILE, "utf8")) || {}).porque || ""; } catch {}
  try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch {}
  limparCacheWa();
  try { fs.unlinkSync(LIMPAR_AUTH_FILE); } catch {}
  log(`login antigo apagado (${porque}) — vou gerar um QR novo. Conversas e configurações não foram tocadas.`);
}
let pronta = false;
let autenticadaEm = 0; // SOF-08: última autenticação neste processo
let prontaDesde = 0; // SOF-12: quando conectou (envios que ELA inicia esperam um pouco)
// SOF-12: pode a SoFIA INICIAR um envio agora (cobrança, campanha, follow-up)? '' = pode.
const avisosBloqueio: Record<string, number> = {};
function bloqueioEnvioAtivo(oque: string): string {
  const m = aquecimento.bloqueio({ dir: DIR, prontaDesde, quietoMin: parseInt(process.env.SOFIA_QUIETO_MIN || String(aquecimento.QUIETO_MIN_PADRAO), 10) });
  if (m && Date.now() - (avisosBloqueio[oque + m] || 0) > 3600_000) {
    avisosBloqueio[oque + m] = Date.now();
    log(m === "aquecimento" ? `${oque}: não sai — número em aquecimento (SoFIA → Configuração). Ela só responde quem escreve.`
      : `${oque}: espera — a SoFIA acabou de conectar; envios que ela inicia só depois de ${process.env.SOFIA_QUIETO_MIN || aquecimento.QUIETO_MIN_PADRAO} min.`);
  }
  return m;
}
let bootTimer: ReturnType<typeof setTimeout> | null = null;
// Depois do QR lido / código digitado: espera a conexão neste processo. Se autenticou mas
// ainda não ficou pronta, está sincronizando com o celular — espera bem mais (o vigia de
// boot, armado no "autenticada", cuida do travamento de verdade).
function conexaoAposLogin(): Promise<string> {
  const desde = Date.now();
  return qrTela.esperarConexaoAposLogin({
    estaPronto: () => pronta, autenticou: () => autenticadaEm >= desde - 30000, dormir: sleep,
    prontoMs: Math.max(15000, parseInt(process.env.SOFIA_QR_TELA_PRONTA_MS || "60000", 10) || 60000),
    sincMs: parseInt(process.env.SOFIA_QR_TELA_SINC_MS || "300000", 10) || 300000,
  });
}
// Fecha o WhatsApp Web DE VERDADE antes de sair: se o Chromium antigo ficar vivo, o
// novo processo entra com o mesmo login e o WhatsApp desfaz o vínculo (duas conexões).
async function fecharNavegador() {
  const proc: any = (() => { try { return (client as any).pupBrowser?.process?.(); } catch { return null; } })();
  try { await Promise.race([client.destroy(), sleep(20000)]); } catch {}
  try { if (proc && proc.exitCode == null && !proc.killed) proc.kill("SIGKILL"); } catch {}
  await sleep(2000);
}
function armarWatchdogBoot() {
  if (BOOT_TIMEOUT_MS <= 0) return; // desligado por env
  if (modoPareamento) return; // esperando você digitar o código — não é travamento, não reinicia
  if (bootTimer) clearTimeout(bootTimer);
  bootTimer = setTimeout(() => {
    if (pronta) return;
    const tentativa = lerFails() + 1;
    gravarFails(tentativa);
    if (tentativa >= BOOT_MAX_TENTATIVAS) {
      // Desiste de reiniciar sozinha (evita loop). Limpa o cache só AGORA — assim a
      // próxima tentativa manual pega a versão fresca — e fica ociosa pedindo atenção.
      log(`travou ${tentativa}x seguidas — PAREI de reiniciar sozinha. Limpei o cache; `
        + `rode 'pm2 restart sofia-listener' de novo (ou reescaneie o QR) quando puder.`);
      limparCacheWa();
      setStatus("desconectado");
      return;
    }
    // Boot bom conecta em segundos; travado nunca conecta. Reinício rápido
    // reaproveitando o cache maximiza a chance de pegar um boot bom logo — NÃO
    // limpamos o cache no meio (forçar re-download não ajuda num hang do WhatsApp).
    log(`travou (tentativa ${tentativa}/${BOOT_MAX_TENTATIVAS}) — reiniciando…`);
    setStatus("iniciando");
    process.exit(1); // pm2 reinicia o processo
  }, BOOT_TIMEOUT_MS);
}

// ── Health-check (pega o "travamento silencioso") ───────────────────────────
//    O watchdog acima só cobre "autenticou mas nunca ficou PRONTA". Mas às vezes
//    o whatsapp-web.js FICA "pronta" na memória e, mesmo assim, PARA de receber/
//    enviar (sessão zumbi) SEM disparar "disconnected" — a SoFIA fica muda e nada
//    avisa. Aqui, de tempos em tempos, perguntamos o estado real (getState, com
//    timeout). Se não estiver CONNECTED em 2 checagens seguidas, avisamos no
//    celular (ntfy) e reiniciamos (pm2 sobe de novo). Desliga com SOFIA_HEALTH_MS=0.
// Intervalo editável pelo painel (SoFIA → Configuração), em minutos, gravado em
// sofia-health-min.txt. Lido a cada ciclo — muda sem reiniciar. 0 = desligado.
const HEALTH_FILE = path.join(DIR, "sofia-health-min.txt");
function healthMs(): number {
  try {
    const n = parseFloat(fs.readFileSync(HEALTH_FILE, "utf8").trim().replace(",", "."));
    if (Number.isFinite(n) && n >= 0) return Math.round(n * 60000);
  } catch {}
  const env = parseInt(process.env.SOFIA_HEALTH_MS || "", 10);
  return Number.isFinite(env) ? env : 180000; // padrão 3 min
}
let healthFails = 0;
async function checarSaude() {
  if (!pronta) return; // só cobramos saúde quando a sessão deveria estar no ar
  let estado: string | null = null;
  try {
    estado = await Promise.race([
      client.getState(),
      new Promise<string>((_, rej) => setTimeout(() => rej(new Error("timeout")), 20000)),
    ]);
  } catch (e: any) { estado = null; log("health: getState falhou (" + (e?.message || e) + ")"); }
  if (estado === "CONNECTED") { healthFails = 0; return; }
  healthFails++;
  log(`health: sessão não-CONNECTED (estado=${estado}) — falha ${healthFails}/2.`);
  if (healthFails >= 2) {
    log("health: SoFIA parece TRAVADA (sessão zumbi) — avisando e reiniciando.");
    try { await enviarNtfy("SoFIA travou - reiniciando", "A SoFIA parou de responder (sessao travada, sem cair o QR). Ela esta reiniciando sozinha. Se depois de alguns minutos ainda nao responder, reescaneie o QR pelo painel.", "warning", "high"); } catch {}
    pronta = false;
    setStatus("iniciando");
    process.exit(1); // pm2 reinicia o processo
  }
}
// Timer que se reagenda lendo o intervalo do arquivo a cada ciclo (assim mudar
// no painel — ou desligar com 0 — vale sem reiniciar).
function agendarSaude() {
  const ms = healthMs();
  const espera = ms > 0 ? Math.max(30000, ms) : 60000; // desligado: só re-lê o arquivo a cada 1 min
  setTimeout(async () => {
    if (healthMs() > 0) { try { await checarSaude(); } catch {} }
    agendarSaude();
  }, espera);
}
agendarSaude();

// Serializa o processamento (uma mensagem por vez): mantém a fila de mídias
// (drenarMidias) coerente e é mais gentil com a API da Claude.
let fila: Promise<any> = Promise.resolve();
function enfileirar(fn: () => Promise<void>) { fila = fila.then(fn).catch((e: any) => log("erro na fila: " + (e?.stack || e?.message || e))); return fila; }

// ── Inbox (conversas em andamento) — persistido em sofia-conversas.json para o
//    painel (aba Sofia → Conversas) ler, mostrar e responder. Guarda as últimas
//    N mensagens por conversa e só os últimos X dias.
const CONVERSAS_FILE = path.join(DIR, "sofia-conversas.json");
const INBOX_MAX_MSGS = parseInt(process.env.SOFIA_INBOX_MSGS || "60", 10);
// Retenção da inbox (dias): quanto tempo o painel guarda o histórico das
// conversas. Antes eram 7 dias fixos (curto demais). Agora é CONFIGURÁVEL no
// painel (SoFIA → Configuração), gravado em sofia-inbox-dias.txt e lido aqui a
// cada limpeza (muda sem reiniciar). 0 = nunca apagar. Sem arquivo → SOFIA_INBOX_DIAS
// do .env, ou 365. Lê com cache por mtime.
const INBOX_DIAS_FILE = path.join(DIR, "sofia-inbox-dias.txt");
let _retDias = -1, _retMtime = -2;
function retencaoMs(): number {
  try {
    const st = fs.statSync(INBOX_DIAS_FILE);
    if (st.mtimeMs !== _retMtime) {
      const n = parseInt(fs.readFileSync(INBOX_DIAS_FILE, "utf8").trim(), 10);
      _retDias = Number.isFinite(n) && n >= 0 ? n : parseInt(process.env.SOFIA_INBOX_DIAS || "365", 10);
      _retMtime = st.mtimeMs;
    }
  } catch {
    if (_retDias < 0) { _retDias = parseInt(process.env.SOFIA_INBOX_DIAS || "365", 10); _retMtime = -2; }
  }
  const d = Number.isFinite(_retDias) && _retDias >= 0 ? _retDias : 365;
  return d > 0 ? d * 24 * 3600 * 1000 : Number.POSITIVE_INFINITY;
}
type InboxMsg = { autor: "aluna" | "sofia" | "humano"; texto: string; em: number; foto?: string; por?: string; tipo?: "followup" | "wpp" | "anuncio" | "automatica" | "saudacao"; citacao?: string; imp?: boolean };
type InboxConversa = { jid: string; nome: string; ultimaEm: number; msgs: InboxMsg[] };
const inbox = new Map<string, InboxConversa>();
let inboxTimer: ReturnType<typeof setTimeout> | null = null;
function carregarInbox() {
  try {
    const o = JSON.parse(fs.readFileSync(CONVERSAS_FILE, "utf8"));
    let lixo = 0;
    // Só aceita entradas no formato do inbox ({ msgs: [...] }). Entre 05 e 06/11 a
    // memória da IA foi gravada por engano neste mesmo arquivo — ignora esse lixo.
    let anexos = 0;
    if (o && typeof o === "object") for (const k of Object.keys(o)) {
      const c = o[k];
      if (!(c && Array.isArray(c.msgs))) { lixo++; continue; }
      for (const m of c.msgs) if (m && pareceBase64(String(m.texto || ""))) { m.texto = "📎 Anexo"; anexos++; } // anexo importado como texto
      // Marca respostas automáticas antigas (de antes do aviso existir) para o painel explicar.
      for (const m of c.msgs) if (m && m.autor === "aluna" && !m.tipo) { try { if (pareceMensagemAutomatica(String(m.texto || ""))) m.tipo = "automatica"; } catch {} }
      inbox.set(k, c);
    }
    const auto = saudacaoAuto.corrigirGravadas(inbox.values());
    if (auto) { log(`🤖 ${auto} mensagem(ns) automática(s) do WhatsApp que estavam como "resposta manual" foram corrigidas.`); setTimeout(() => { try { salvarInbox(); } catch {} }, 3000); }
    if (anexos) { log(`🧹 inbox: ${anexos} anexo(s) que vieram como texto codificado trocados por "📎 Anexo".`); setTimeout(() => { try { salvarInbox(); } catch {} }, 3000); }
    if (lixo) log(`🧹 inbox: ${lixo} entrada(s) fora do formato ignorada(s) (memória gravada por engano no arquivo das conversas).`);
  } catch {}
}
function salvarInbox() {
  const corte = Date.now() - retencaoMs();
  const obj: Record<string, InboxConversa> = {};
  for (const [k, c] of inbox) { if (c.ultimaEm >= corte) obj[k] = c; else inbox.delete(k); }
  // Trava de segurança contra perda de dados: NUNCA sobrescrever um arquivo de
  // conversas populado com um vazio. Se o mapa em memória está vazio (ex.: boot
  // falhou em carregar, ou path/cwd errado) mas o arquivo em disco tem conversas,
  // NÃO grava — assim um reinício problemático não apaga o histórico do painel.
  if (Object.keys(obj).length === 0) {
    try {
      const atual = fs.readFileSync(CONVERSAS_FILE, "utf8");
      const antes = JSON.parse(atual);
      if (antes && typeof antes === "object" && Object.keys(antes).length > 0) {
        log("⚠️  salvarInbox abortado: inbox em memória vazia, mas o arquivo tem " + Object.keys(antes).length + " conversas — preservando o arquivo.");
        return;
      }
    } catch { /* arquivo inexistente/ilegível → pode gravar (nada a perder) */ }
  }
  try { gravarInteiro(CONVERSAS_FILE, JSON.stringify(obj)); } catch {}
}
function agendarSalvarInbox() { if (inboxTimer) return; inboxTimer = setTimeout(() => { inboxTimer = null; salvarInbox(); }, 1500); }
function registrarInbox(chave: string, jid: string, nome: string, autor: InboxMsg["autor"], texto: string, foto?: string, porNome?: string, tipo?: InboxMsg["tipo"], citacao?: string) {
  const t = String(texto || "").trim();
  if (!t && !foto) return;                         // nada de texto e nada de foto → ignora
  chave = chaveInboxExistente(chave);              // casa a variante do 9º dígito já existente (não duplica o card)
  let c = inbox.get(chave);
  if (!c) { c = { jid: jid || "", nome: nome || "", ultimaEm: 0, msgs: [] }; inbox.set(chave, c); }
  if (jid) c.jid = jid;
  if (nome && !c.nome) c.nome = nome;
  const em = Date.now();
  const msg: InboxMsg = { autor, texto: t, em };
  if (foto) msg.foto = foto;                        // nome do arquivo em humano-fotos/ (o painel serve)
  if (porNome) msg.por = String(porNome);           // atendente que escreveu (bolha "humano") — atribuição/segurança
  if (tipo) msg.tipo = tipo;                        // "followup" → o painel mostra um selo na bolha
  const cit = String(citacao || "").trim();
  if (cit) msg.citacao = cit.length > 400 ? cit.slice(0, 400) + "…" : cit; // mensagem citada (responder do WhatsApp)
  c.msgs.push(msg);
  if (c.msgs.length > INBOX_MAX_MSGS) c.msgs.splice(0, c.msgs.length - INBOX_MAX_MSGS);
  c.ultimaEm = em;
  agendarSalvarInbox();
  // Resposta automática de outro WhatsApp (ausência/saudação): não abre interação
  // (nem "novo contato", nem "encerrou sem agendamento") — não é conversa de verdade.
  if (tipo !== "automatica") registrarSessao(chave, nome || c.nome, autor, t || "📷 (foto)", em);
}

// ── Importar histórico existente do WhatsApp para a inbox (uma vez) ──────────
// getChats() do whatsapp-web.js falha nesta versão (erro interno "r"): a
// serialização completa dos chats quebra. Alternativa: ler o Store DIRETO na
// página (pupPage.evaluate), pegando só o essencial (id, nome, última atividade
// e as mensagens já carregadas em memória) — evita a serialização pesada. É
// read-only e só roda na importação manual (não mexe no fluxo ao vivo).
const IMPORT_STATUS_FILE = path.join(DIR, "sofia-import-status.json");
let importando = false;
function gravarImportStatus(o: any) { try { fs.writeFileSync(IMPORT_STATUS_FILE, JSON.stringify(o), "utf8"); } catch {} }
type RawChat = { id: string; name: string; t: number; msgs: Array<{ fromMe: boolean; body: string; t: number; tipo?: string }> };

// Mensagem com anexo: o WhatsApp põe a imagem CODIFICADA (base64) no campo do
// texto — no inbox vira um bloco ilegível. Mostra o tipo do anexo + a legenda.
const ROTULO_ANEXO: Record<string, string> = { image: "📷 Imagem", video: "🎬 Vídeo", document: "📎 Documento", sticker: "💟 Figurinha", audio: "🎤 Áudio", ptt: "🎤 Áudio", location: "📍 Localização", vcard: "👤 Contato" };
function pareceBase64(t: string): boolean {
  const x = String(t || "");
  return x.length >= 200 && !/\s/.test(x.slice(0, 200)) && /^[A-Za-z0-9+/=]+$/.test(x.slice(0, 400));
}
function textoDoAnexo(tipo: string | undefined, texto: string): string {
  const t = String(texto || "").trim();
  const tp = String(tipo || "chat");
  if (tp === "chat" || tp === "text") return pareceBase64(t) ? "📎 Anexo" : t;
  const rot = ROTULO_ANEXO[tp] || "📎 Anexo";
  const leg = pareceBase64(t) ? "" : t;
  return leg ? `${rot} — ${leg}` : rot;
}
// Mesma mensagem com rótulos diferentes? Ao vivo a SoFIA grava "📷 legenda"; o
// reimportar grava "📷 Imagem — legenda"; um áudio transcrito ao vivo vira
// "🎤 transcrição" e no reimportar "🎤 Áudio". Compara o NÚCLEO (sem o rótulo).
const RE_ROTULO = /^(📷|🎬|📎|💟|🎤|📍|👤)\s*(?:(?:Imagem|Vídeo|Documento|Figurinha|Áudio|Localização|Contato|Anexo)(?=\s|$))?\s*(?:—\s*)?/u;
function mesmaMensagem(a: string, b: string): boolean {
  const t1 = String(a || ""), t2 = String(b || "");
  if (t1 === t2) return true;
  const m1 = t1.match(RE_ROTULO), m2 = t2.match(RE_ROTULO);
  if (!m1 || !m2 || m1[1] !== m2[1]) return false;          // só anexos do mesmo tipo
  const n1 = t1.slice(m1[0].length).trim(), n2 = t2.slice(m2[0].length).trim();
  if (!n1 || !n2) return true;                               // um deles é só o rótulo ("🎤 Áudio")
  return n1 === n2;
}
// Lê as conversas cruas do WhatsApp Web em DUAS etapas, para o histórico vir
// completo em TODAS as conversas (antes um teto único de ~2 min era gasto nas
// primeiras e o resto ficava só com a última mensagem):
//   1) lista as conversas de pessoa (sem grupos), da mais recente para a mais antiga;
//   2) carrega o histórico em LOTES — cada chamada tem o próprio teto de tempo e
//      devolve até onde chegou; a próxima continua dali.
// Código em STRING (não função): o tsx/esbuild injeta um helper "__name" nas
// funções nomeadas que NÃO existe no navegador (ReferenceError ao rodar via
// page.evaluate). Nesta versão não há window.Store; usamos window.require.
const WA_BASE = ""
  + "  var W = window;\n"
  + "  function req(n){ try { return W.require ? W.require(n) : null; } catch(e){ return null; } }\n"
  + "  function getChatColl(){\n"
  + "    try { if (W.Store && W.Store.Chat && W.Store.Chat.getModelsArray) return W.Store.Chat; } catch(e){}\n"
  + "    var m = req('WAWebCollections');\n"
  + "    if (m){ if (m.Chat && m.Chat.getModelsArray) return m.Chat; if (m.default && m.default.Chat && m.default.Chat.getModelsArray) return m.default.Chat; }\n"
  + "    var d = req('WAWebChatCollection');\n"
  + "    if (d){ if (d.ChatCollection && d.ChatCollection.getModelsArray) return d.ChatCollection; if (d.getModelsArray) return d; if (d.default && d.default.getModelsArray) return d.default; }\n"
  + "    return null;\n"
  + "  }\n"
  + "  function serial(c){ var o=c&&c.id; return o ? (o._serialized || (o.user ? o.user+'@'+(o.server||'') : '')) : ''; }\n"
  + "  var Chat = getChatColl();\n";

const WA_LISTAR = "(async function(CORTE){\n" + WA_BASE
  + "  if(!Chat){\n"
  + "    var diag={ hasStore:!!W.Store, hasRequire: (typeof W.require==='function') };\n"
  + "    try { var t1=req('WAWebCollections'); diag.collectionsKeys = t1 ? Object.keys(t1).slice(0,50) : null; } catch(e){ diag.collectionsKeys='erro'; }\n"
  + "    return { erro:'Nao achei a colecao de conversas (Chat).', diag: diag };\n"
  + "  }\n"
  + "  var arr = Chat.getModelsArray();\n"
  + "  function digits(x){ return String(x||'').replace(/\\D/g,''); }\n"
  + "  function telDe(c, id){\n"
  + "    if (id.indexOf('@c.us')>=0) return id.split('@')[0];\n"
  + "    try { var ci=c.contact && c.contact.id; var cis = ci && (ci._serialized || (ci.user?ci.user+'@'+(ci.server||''):'')); if (cis && cis.indexOf('@c.us')>=0) return cis.split('@')[0]; } catch(e){}\n"
  + "    try { var pn = c.contact && (c.contact.phoneNumber || c.contact.userid || c.contact.verifiedNumber); if(pn){ var d=digits(pn); if(d.length>=10 && d.length<=15) return d; } } catch(e){}\n"
  + "    return id.split('@')[0];\n" // fallback: dígitos do LID (chave estável)
  + "  }\n"
  + "  var out=[], comTel=0, soLid=0, tipos={};\n"
  + "  for (var j=0;j<arr.length;j++){\n"
  + "    try {\n"
  + "      var c=arr[j]; var id=serial(c); if(!id) continue;\n"
  + "      var sv=(c.id&&c.id.server)||'?'; tipos[sv]=(tipos[sv]||0)+1;\n"
  + "      if (id.indexOf('@c.us')<0 && id.indexOf('@lid')<0) continue;\n" // pula grupos (@g.us), status, etc.
  + "      var tel = telDe(c, id); if(!tel || tel.length<8) continue;\n"
  + "      if (id.indexOf('@c.us')>=0 || (tel !== id.split('@')[0])) comTel++; else soLid++;\n"
  + "      var name = (c.formattedTitle || c.name || (c.contact && (c.contact.pushname||c.contact.name||c.contact.formattedName||c.contact.verifiedName))) || '';\n"
  + "      var t = c.t || c.timestamp || 0;\n"
  + "      if (CORTE && t && t < CORTE) continue;\n" // sem atividade dentro do período guardado
  + "      out.push({ jid: id, id: tel, name: name, t: t });\n"
  + "    } catch(e){}\n"
  + "  }\n"
  + "  out.sort(function(a,b){ return (b.t||0)-(a.t||0); });\n"
  + "  return { lista: out, total: arr.length, tipos: tipos, comTel: comTel, soLid: soLid };\n"
  + "})";

const WA_LOTE = "(async function(P){\n" + WA_BASE
  + "  if(!Chat) return { erro:'Nao achei a colecao de conversas (Chat).' };\n"
  + "  var LIM=P.lim, CORTE=P.corte||0, fimBudget=Date.now()+P.budget;\n"
  + "  function models(c){ try { return (c.msgs && c.msgs.getModelsArray) ? c.msgs.getModelsArray() : ((c.msgs&&c.msgs._models)||[]); } catch(e){ return []; } }\n"
  // A função que carrega mensagens antigas é de MÓDULO (loadEarlierMsgs(chat)).
  + "  function getLoader(){\n"
  + "    var mods=['WAWebChatLoadMessages','WAWebLoadEarlierMsgsAction','WAWebMsgLoad','WAWebChatLoadUtils'];\n"
  + "    var nomes=['loadEarlierMsgs','loadEarlierMessages','loadEarlier','loadMoreMsgs','loadPageMessages'];\n"
  + "    for (var i=0;i<mods.length;i++){ var m=req(mods[i]); if(!m) continue; var cand=[m, m.default]; for (var ci=0;ci<cand.length;ci++){ var o=cand[ci]; if(!o) continue; for (var j=0;j<nomes.length;j++){ if (typeof o[nomes[j]]==='function') return { fn:o[nomes[j]], via: mods[i]+'.'+nomes[j] }; } } }\n"
  + "    return null;\n"
  + "  }\n"
  + "  var loader = getLoader();\n"
  // Versão atual do WhatsApp Web: loadEarlierMsgs({ chat }) DEVOLVE as mensagens
  // antigas (não necessariamente as põe em chat.msgs) — igual à whatsapp-web.js.
  // Versões antigas recebiam o chat direto. Descobre o jeito na 1ª chamada.
  + "  var modo = null;\n"
  + "  async function chamar(c){\n"
  + "    if (loader){\n"
  + "      if (modo === 'obj') return await loader.fn({ chat: c });\n"
  + "      if (modo === 'pos') return await loader.fn(c);\n"
  + "      var r1 = null; try { r1 = await loader.fn({ chat: c }); } catch(e){ r1 = null; }\n"
  + "      if (r1 && r1.length){ modo='obj'; return r1; }\n"
  + "      var r2 = null; try { r2 = await loader.fn(c); } catch(e){ r2 = null; }\n"
  + "      if (r2 && r2.length){ modo='pos'; return r2; }\n"
  + "      return r1 || r2;\n"
  + "    }\n"
  + "    if (typeof (c&&c.loadEarlierMsgs)==='function') return await c.loadEarlierMsgs();\n"
  + "    return null;\n"
  + "  }\n"
  + "  function tDe(m){ return (m&&(m.t||m.timestamp))||0; }\n"
  + "  function chaveMsg(m){ try { return (m.id && (m.id._serialized || m.id.id)) || ''; } catch(e){ return ''; } }\n"
  + "  async function carregarAntigas(c){\n"
  + "    var acc = models(c).slice();\n"
  + "    for (var p=0;p<15;p++){\n"
  + "      if (Date.now() >= fimBudget) break;\n"
  + "      if (acc.length >= LIM) break;\n"
  + "      var ant = acc.length ? tDe(acc[0]) : 0; if (CORTE && ant && ant < CORTE) break;\n" // já passou do período guardado
  + "      var loaded; try { loaded = await chamar(c); } catch(e){ break; }\n"
  + "      if (!loaded || !loaded.length) break;\n" // lista vazia = acabou o histórico
  + "      acc = Array.prototype.slice.call(loaded).concat(acc);\n"
  + "    }\n"
  + "    var visto={}, unicas=[];\n"
  + "    acc = acc.concat(models(c));\n" // o que a página tiver posto em chat.msgs também conta
  + "    for (var q=0;q<acc.length;q++){ var m=acc[q]; if(!m || m.isNotification) continue; var k=chaveMsg(m); if(k){ if(visto[k]) continue; visto[k]=1; } unicas.push(m); }\n"
  + "    unicas.sort(function(a,b){ return tDe(a)-tDe(b); });\n"
  + "    return unicas;\n"
  + "  }\n"
  // QUEM ENVIOU: as mensagens que o loadEarlierMsgs devolve nem sempre trazem
  // id.fromMe preenchido — aí as NOSSAS (campanha, remarcação…) entravam como da
  // aluna e o follow-up achava que ela tinha falado. Confere também o id serializado
  // ("true_…"), isSentByMe e o remetente (from/author) contra o nosso número/LID.
  + "  var meU='', meL='';\n"
  + "  try { var MU=req('WAWebUserPrefsMeUser'); if(MU){ var a1=MU.getMaybeMeUser?MU.getMaybeMeUser():(MU.getMeUser?MU.getMeUser():null); if(a1) meU=String(a1.user||''); var a2=MU.getMaybeMeLidUser?MU.getMaybeMeLidUser():null; if(a2) meL=String(a2.user||''); } } catch(e){}\n"
  + "  function userDe(w){ try { if(!w) return ''; if (typeof w==='string') return w.split('@')[0]; return String(w.user || String(w._serialized||'').split('@')[0] || ''); } catch(e){ return ''; } }\n"
  + "  var diag={ total:0, idTrue:0, meus:0, temMe: !!(meU||meL) };\n"
  + "  function ehMeu(m){\n"
  + "    try {\n"
  + "      if (m.id && m.id.fromMe===true) { diag.idTrue++; return true; }\n"
  + "      var s=String((m.id&&(m.id._serialized||(m.id.toString&&m.id.toString())))||'');\n"
  + "      if (/^true_/.test(s)) return true;\n"
  + "      if (m.isSentByMe===true) return true;\n"
  + "      var f=userDe(m.from); if (f && (f===meU || f===meL)) return true;\n"
  + "      var au=userDe(m.author); if (au && (au===meU || au===meL)) return true;\n"
  + "    } catch(e){}\n"
  + "    return false;\n"
  + "  }\n"
  + "  var mapa={}; var arr=Chat.getModelsArray(); for (var k=0;k<arr.length;k++){ var s=serial(arr[k]); if(s) mapa[s]=arr[k]; }\n"
  + "  var out=[], feitos=0;\n"
  + "  for (var i=0;i<P.jids.length;i++){\n"
  + "    if (i>0 && Date.now() >= fimBudget) break;\n" // teto do lote: devolve até aqui, o próximo lote continua
  + "    feitos++;\n"
  + "    var c = mapa[P.jids[i]]; if(!c){ out.push({ jid:P.jids[i], msgs:[] }); continue; }\n"
  + "    var todas = []; try { todas = await carregarAntigas(c); } catch(e){ todas = models(c); }\n"
  + "    var ms = todas.slice(-LIM).map(function(m){ var tp=(m&&m.type)||'chat'; var txt=(tp==='chat'||tp==='text') ? ((m&&m.body)||'') : ((m&&m.caption)||''); var mid=String((m&&m.id&&m.id.id)||''); var eu=ehMeu(m); diag.total++; if(eu) diag.meus++; return { fromMe: eu, body: txt||'', tipo: tp, t: (m&&(m.t||m.timestamp))||0, web: /^3EB0/i.test(mid) }; });\n"
  + "    out.push({ jid: P.jids[i], msgs: ms });\n"
  + "  }\n"
  + "  return { chats: out, feitos: feitos, loaderVia: (loader?loader.via:'') + (modo?' ('+modo+')':''), diag: diag };\n"
  + "})";

// Diagnóstico de UMA conversa (comando "diag-chat"): mostra como o WhatsApp Web
// guarda cada mensagem (quem enviou, ids) — para entender autorias erradas no
// reimportar. Grava em sofia-diag-chat.json. Não muda nada.
const WA_DIAG = "(async function(K8){\n" + WA_BASE
  + "  if(!Chat) return { erro:'sem colecao Chat' };\n"
  + "  function u(w){ try { if(!w) return ''; if (typeof w==='string') return w; return String(w._serialized || (w.user? w.user+'@'+(w.server||'') : '')); } catch(e){ return '?'; } }\n"
  + "  var meU='', meL='';\n"
  + "  try { var MU=req('WAWebUserPrefsMeUser'); if(MU){ var a1=MU.getMaybeMeUser?MU.getMaybeMeUser():null; if(a1) meU=u(a1); var a2=MU.getMaybeMeLidUser?MU.getMaybeMeLidUser():null; if(a2) meL=u(a2); } } catch(e){}\n"
  + "  var L=req('WAWebChatLoadMessages'); var arr=Chat.getModelsArray(); var out=[];\n"
  + "  for (var j=0;j<arr.length;j++){ var c=arr[j]; var id=serial(c); if(!id || id.indexOf('@g.us')>=0) continue;\n"
  + "    var tels=[id]; try { var ci=c.contact&&c.contact.id; if(ci) tels.push(u(ci)); if(c.contact&&c.contact.phoneNumber) tels.push(u(c.contact.phoneNumber)); } catch(e){}\n"
  + "    var bate=false; for (var q=0;q<tels.length;q++){ var d=String(tels[q]||'').split('@')[0].replace(/\\D/g,''); if(d && d.slice(-8)===K8) bate=true; }\n"
  + "    if(!bate) continue;\n"
  + "    var ms=[]; try { ms=c.msgs.getModelsArray().slice(); } catch(e){}\n"
  + "    try { for (var p=0;p<4;p++){ var x = L && L.loadEarlierMsgs ? await L.loadEarlierMsgs({ chat: c }) : null; if(!x||!x.length) break; ms = Array.prototype.slice.call(x).concat(ms); } } catch(e){}\n"
  + "    out.push({ chat: id, tels: tels, msgs: ms.slice(-12).map(function(m){ return { t: m.t, type: m.type, idFromMe: m.id && m.id.fromMe, idSer: String((m.id && m.id._serialized)||'').slice(0,60), idRemote: u(m.id && m.id.remote), from: u(m.from), to: u(m.to), author: u(m.author), isSentByMe: m.isSentByMe, ack: m.ack, isNewMsg: m.isNewMsg, broadcast: !!m.broadcast, isForwarded: !!m.isForwarded, txt: String((m.type==='chat'?m.body:m.caption)||'').slice(0,50) }; }) });\n"
  + "  }\n"
  + "  return { me: meU, meLid: meL, chats: out };\n"
  + "})";
async function diagChat(tel: string) {
  const k8 = String(tel || "").replace(/\D/g, "").slice(-8);
  const arq = path.join(DIR, "sofia-diag-chat.json");
  try {
    const page: any = (client as any).pupPage;
    if (!page || !k8) throw new Error(!k8 ? "telefone vazio" : "página do WhatsApp indisponível");
    const r: any = await page.evaluate(WA_DIAG + "(" + JSON.stringify(k8) + ")");
    const camp: any[] = [];
    try {
      const o = JSON.parse(fs.readFileSync(path.join(DIR, "campanhas.json"), "utf8"));
      const lista: any[] = Array.isArray(o) ? o : (o && typeof o === "object" ? Object.values(o) : []);
      for (const c of lista) for (const e of ((c && c.enviados) || [])) if (String(e && e.tel || "").replace(/\D/g, "").slice(-8) === k8) camp.push({ campanha: c.nome, tel: e.tel, em: new Date(e.em).toISOString() });
    } catch (e: any) { camp.push({ erro: "campanhas.json: " + (e?.message || e) }); }
    const ct = inbox.get(chaveInboxExistente(String(tel).replace(/\D/g, "")));
    const res = { em: new Date().toISOString(), tel, whatsapp: r, campanha: camp, painel: ct ? ct.msgs.slice(-8).map((m) => ({ autor: m.autor, por: m.por, imp: m.imp, em: new Date(m.em).toISOString(), txt: String(m.texto || "").slice(0, 50) })) : null };
    fs.writeFileSync(arq, JSON.stringify(res, null, 1));
    log(`🔎 diag-chat ${tel}: gravado em ${arq}`);
  } catch (e: any) { try { fs.writeFileSync(arq, JSON.stringify({ erro: e?.message || String(e) })); } catch {} log("diag-chat falhou: " + (e?.message || e)); }
}

type RawItem = { jid: string; id: string; name: string; t: number };

async function listarChatsRaw(corteSeg: number): Promise<RawItem[]> {
  const page: any = (client as any).pupPage;
  if (!page) throw new Error("página do WhatsApp indisponível (pupPage).");
  const r: any = await page.evaluate(WA_LISTAR + "(" + Math.floor(corteSeg || 0) + ")");
  if (r && r.erro) throw new Error(r.erro + (r.diag ? " Diag: " + JSON.stringify(r.diag) : ""));
  log(`import: ${(r && r.lista && r.lista.length) || 0} conversas de pessoa no período, de ${(r && r.total) || 0} no WhatsApp (com telefone: ${(r && r.comTel) || 0}, só LID: ${(r && r.soLid) || 0}). tipos=${JSON.stringify((r && r.tipos) || {})}`);
  return (r && r.lista) || [];
}

// Carrega um lote; devolve quantas conversas do lote foram lidas (o resto fica
// para o próximo lote, porque o teto de tempo acabou).
async function lerLoteRaw(itens: RawItem[], lim: number, corteSeg: number): Promise<{ chats: RawChat[]; feitos: number; via: string; diag: any }> {
  const page: any = (client as any).pupPage;
  if (!page) throw new Error("página do WhatsApp indisponível (pupPage).");
  const P = { jids: itens.map((x) => x.jid), lim, corte: Math.floor(corteSeg || 0), budget: 75000 };
  const r: any = await page.evaluate(WA_LOTE + "(" + JSON.stringify(P) + ")");
  if (r && r.erro) throw new Error(r.erro);
  const porJid = new Map(itens.map((x) => [x.jid, x]));
  const chats: RawChat[] = ((r && r.chats) || []).map((c: any) => { const it = porJid.get(c.jid)!; return { id: it.id, name: it.name, t: it.t, msgs: c.msgs || [] }; });
  return { chats, feitos: Math.max(1, (r && r.feitos) || chats.length), via: (r && r.loaderVia) || "", diag: (r && r.diag) || null };
}

// Quem mandou cada mensagem "fromMe" importada? O WhatsApp não diz se foi a SoFIA
// ou uma pessoa, então usamos o que o painel registrou:
//   • dentro de um período "assumida por X … devolvida" → humano, por X;
//   • enviada pelo celular (id que não é do WhatsApp Web) → humano "direto pelo WhatsApp";
//   • o resto (saiu do WhatsApp Web, conversa com a SoFIA) → SoFIA.
type JanelaHumano = { ini: number; fim: number; por: string };
function lerJanelasHumano(): Map<string, JanelaHumano[]> {
  const mapa = new Map<string, JanelaHumano[]>();
  let linhas: string[] = [];
  try { linhas = fs.readFileSync(path.join(DIR, "sofia-humano-log.jsonl"), "utf8").split("\n"); } catch { return mapa; }
  const abertas = new Map<string, JanelaHumano>();
  for (const l of linhas) {
    const s = l.trim(); if (!s) continue;
    let o: any; try { o = JSON.parse(s); } catch { continue; }
    const k8 = String(o.chave || "").replace(/\D/g, "").slice(-8); if (!k8) continue;
    const em = Number(o.em) || 0;
    if (o.acao === "assumir") {
      if (!abertas.has(k8)) abertas.set(k8, { ini: em, fim: Infinity, por: String(o.por || "") });
    } else if (o.acao === "devolver") {
      const j = abertas.get(k8); if (!j) continue;
      j.fim = em; abertas.delete(k8);
      (mapa.get(k8) || mapa.set(k8, []).get(k8)!).push(j);
    }
  }
  for (const [k8, j] of abertas) (mapa.get(k8) || mapa.set(k8, []).get(k8)!).push(j);
  return mapa;
}
// Envios de campanha por telefone (últimos 8 dígitos → instantes): reforço para
// reconhecer a imagem/legenda da campanha como NOSSA mesmo se o WhatsApp não disser.
function lerEnviosCampanha(): Map<string, number[]> {
  const mapa = new Map<string, number[]>();
  try {
    const o = JSON.parse(fs.readFileSync(path.join(DIR, "campanhas.json"), "utf8"));
    const lista: any[] = Array.isArray(o) ? o : (o && typeof o === "object" ? Object.values(o) : []);
    for (const c of lista) for (const e of ((c && c.enviados) || [])) {
      const k = String(e && e.tel || "").replace(/\D/g, "").slice(-8); const em = Number(e && e.em) || 0;
      if (k && em) (mapa.get(k) || mapa.set(k, []).get(k)!).push(em);
    }
  } catch {}
  return mapa;
}
function autorImportado(m: { fromMe: boolean; web?: boolean }, em: number, janelas: JanelaHumano[] | undefined, confiaWeb: boolean, envCamp?: number[]): Pick<InboxMsg, "autor" | "por" | "tipo"> {
  if (!m.fromMe && (envCamp || []).some((t) => Math.abs(t - em) <= 180000)) return { autor: "sofia" }; // saiu na campanha
  if (!m.fromMe) return { autor: "aluna" };
  const j = (janelas || []).find((x) => em >= x.ini - 60000 && em <= x.fim + 60000);
  if (j) return { autor: "humano", por: j.por || undefined };
  if (confiaWeb && m.web === false) return { autor: "humano", tipo: "wpp" };
  return { autor: "sofia" };
}
// ── Rede de segurança: mensagens perdidas em REINÍCIO ────────────────────────
//    O whatsapp-web.js só dispara "message" ENQUANTO conectado. Se a SoFIA está
//    reiniciando (deploy/crash) na hora exata em que a lead escreve, o evento não
//    acontece e, ao reconectar, a lib NÃO relê o que entrou durante a queda — a
//    mensagem se perde e a lead fica sem resposta. Aqui, quando a SoFIA fica
//    PRONTA, varremos as conversas com mensagem não-lida RECENTE e reprocessamos
//    as que ficaram sem resposta, pelo MESMO caminho de uma mensagem ao vivo.
//    Anti-duplicidade: só reprocessa mensagens mais NOVAS que a última já
//    registrada na inbox daquele contato — o que já foi tratado (ao vivo ou num
//    catch-up anterior) já está na inbox e é ignorado. Janela curta (padrão 30
//    min) para não responder mensagens antigas depois de uma queda longa.
function catchupMin(): number {
  const n = parseInt(process.env.SOFIA_CATCHUP_MIN || "", 10);
  return Number.isFinite(n) ? n : 30; // 0 = desligado
}
let catchupRodando = false;
async function lerNaoLidasRecentes(janelaMs: number): Promise<Array<{ jid: string; name: string; pend: Array<{ msgId: string; body: string; ts: number; tipo: string }> }>> {
  const page: any = (client as any).pupPage;
  if (!page) return [];
  // Código em STRING (evita o helper __name do esbuild, inexistente no navegador).
  const code = "(function(JAN, AGORA){\n"
    + "  var W = window;\n"
    + "  function req(n){ try { return W.require ? W.require(n) : null; } catch(e){ return null; } }\n"
    + "  function getChatColl(){\n"
    + "    try { if (W.Store && W.Store.Chat && W.Store.Chat.getModelsArray) return W.Store.Chat; } catch(e){}\n"
    + "    var m = req('WAWebCollections');\n"
    + "    if (m){ if (m.Chat && m.Chat.getModelsArray) return m.Chat; if (m.default && m.default.Chat && m.default.Chat.getModelsArray) return m.default.Chat; }\n"
    + "    var d = req('WAWebChatCollection');\n"
    + "    if (d){ if (d.ChatCollection && d.ChatCollection.getModelsArray) return d.ChatCollection; if (d.getModelsArray) return d; if (d.default && d.default.getModelsArray) return d.default; }\n"
    + "    return null;\n"
    + "  }\n"
    + "  var Chat = getChatColl();\n"
    + "  if(!Chat) return { erro:'sem colecao Chat' };\n"
    + "  var arr = Chat.getModelsArray(); var out=[];\n"
    + "  for (var j=0;j<arr.length;j++){\n"
    + "    try {\n"
    + "      var c=arr[j]; var idObj=c&&c.id;\n"
    + "      var jid = idObj ? (idObj._serialized || (idObj.user ? idObj.user+'@'+(idObj.server||'') : '')) : '';\n"
    + "      if(!jid) continue;\n"
    + "      if (jid.indexOf('@c.us')<0 && jid.indexOf('@lid')<0) continue;\n"   // só pessoa (sem grupo/status)
    + "      var models=[]; try { models = (c.msgs && c.msgs.getModelsArray) ? c.msgs.getModelsArray() : ((c.msgs&&c.msgs._models)||[]); } catch(e){ models=[]; }\n"
    + "      if(!models.length) continue;\n"
    + "      var pend=[];\n"                            // run de mensagens do FIM que são da lead (fromMe=false)
    + "      for (var k=models.length-1;k>=0;k--){\n"
    + "        var m=models[k]; if (!m) break;\n"
    + "        if (m.id && m.id.fromMe) break;\n"       // achou uma nossa → já foi respondido daqui pra trás
    + "        var t=(m.t||m.timestamp)||0; if(!t) break;\n"
    + "        if ((AGORA - t*1000) > JAN) break;\n"    // saiu da janela → para
    + "        var body=(m.body||m.caption||'')||'';\n"
    + "        var mid=(m.id&&(m.id._serialized||''))||'';\n"
    + "        pend.push({ msgId: mid, body: body, ts: t, tipo: (m.type||'') });\n"
    + "        if (pend.length>=15) break;\n"
    + "      }\n"
    + "      if(!pend.length) continue;\n"
    + "      pend.reverse();\n"                          // mais antiga → mais nova
    + "      var name = (c && (c.formattedTitle || c.name || (c.contact && (c.contact.pushname||c.contact.name||c.contact.formattedName||c.contact.verifiedName)))) || '';\n"
    + "      out.push({ jid: jid, name: name, pend: pend });\n"
    + "    } catch(e){}\n"
    + "  }\n"
    + "  return { chats: out };\n"
    + "})(" + janelaMs + "," + Date.now() + ")";
  const r: any = await page.evaluate(code).catch(() => null);
  if (r && r.erro) { log("catch-up: " + r.erro); return []; }
  return (r && r.chats) || [];
}
async function varrerNaoLidasNoBoot() {
  const min = catchupMin();
  if (min <= 0) return;               // desligado por config
  if (catchupRodando || !pronta) return;
  catchupRodando = true;
  try {
    const chats = await lerNaoLidasRecentes(min * 60 * 1000);
    if (!chats.length) { log(`catch-up: nenhuma conversa com mensagem não-lida recente (janela ${min}min).`); return; }
    let recuperadas = 0;
    for (const ch of chats) {
      try {
        const jid = String(ch.jid || "");
        if (!jid) continue;
        // chave estável p/ casar com a inbox (cache evita chamar getContact no @lid).
        let chave = jidParaTel(jid);
        try { const rt = await resolverTel({ from: jid }); if (rt && rt.chave) chave = rt.chave; } catch {}
        const conv = inbox.get(chaveInboxExistente(chave));
        const ultEm = conv && conv.msgs.length ? conv.msgs[conv.msgs.length - 1].em : 0;
        // só o que é MAIS NOVO que a última mensagem já registrada (dedup natural).
        const novas = (ch.pend || []).filter((m) => String(m.body || "").trim() && (m.ts * 1000) > ultEm + 1500);
        if (!novas.length) continue;
        log(`catch-up: ${chave} tem ${novas.length} mensagem(ns) sem resposta (perdidas em reinício) — reprocessando.`);
        for (const m of novas) {
          const texto = String(m.body || "").trim();
          let realMsg: any = null;
          try { if (m.msgId) realMsg = await (client as any).getMessageById(m.msgId); } catch {}
          const msg: any = realMsg || { from: jid, body: texto, type: m.tipo || "chat", id: { _serialized: m.msgId }, _data: { notifyName: ch.name || "" }, fromMe: false, timestamp: m.ts };
          if (!msg.from) msg.from = jid;
          try { marcarEntrada(jidParaTel(jid), texto); } catch {}
          await processarTextoDaAluna(msg, texto); // mesmo caminho da mensagem ao vivo (respeita pausa/humano/bloqueio)
          recuperadas++;
        }
      } catch (e: any) { log("catch-up (conversa): " + (e?.message || e)); }
    }
    if (recuperadas) log(`catch-up: ${recuperadas} mensagem(ns) recuperada(s) e enfileirada(s) para resposta.`);
    else log("catch-up: nada a recuperar (tudo já respondido).");
  } catch (e: any) { log("catch-up: " + (e?.message || e)); }
  finally { catchupRodando = false; }
}
function agendarCatchup() {
  if (catchupMin() <= 0) return;
  const d = parseInt(process.env.SOFIA_CATCHUP_DELAY_MS || "", 10);
  const delay = Number.isFinite(d) ? d : 15000; // dá tempo do Store hidratar após o "ready"
  setTimeout(() => { void varrerNaoLidasNoBoot(); }, delay);
}
async function importarHistorico(porChat: number) {
  if (importando) return;
  importando = true;
  const lim = Math.max(1, Math.min(porChat || INBOX_MAX_MSGS, 500));
  const t0 = Date.now();
  try {
    if (!pronta) { gravarImportStatus({ rodando: false, erro: "O WhatsApp da SoFIA não está conectado.", em: Date.now() }); return; }
    gravarImportStatus({ rodando: true, feitos: 0, total: 0, novos: 0, em: Date.now() });
    const ret = retencaoMs();
    const corteSeg = ret > 0 ? Math.floor((Date.now() - ret) / 1000) : 0;
    const lista = await listarChatsRaw(corteSeg);
    const janelas = lerJanelasHumano();
    const envCamp = lerEnviosCampanha();
    const diagT = { total: 0, idTrue: 0, meus: 0, temMe: false };
    let feitos = 0, novos = 0, via = "";
    // Mensagens "fromMe" que saem do WhatsApp Web têm id começando com 3EB0. Só
    // usamos isso para separar "direto pelo celular" se o padrão se confirmar
    // (se o WhatsApp mudar o formato, tudo cairia como celular).
    let vistosFromMe = 0, vistosWeb = 0;
    const pendentes: Array<{ chat: RawChat; tel: string }> = [];
    for (let i = 0; i < lista.length;) {
      const lote = lista.slice(i, i + 40);
      const r = await lerLoteRaw(lote, lim, corteSeg);
      if (r.via) via = r.via;
      if (r.diag) { diagT.total += r.diag.total || 0; diagT.idTrue += r.diag.idTrue || 0; diagT.meus += r.diag.meus || 0; diagT.temMe = diagT.temMe || !!r.diag.temMe; }
      for (const chat of r.chats) {
        const telCru = String(chat.id).replace(/\D/g, "");
        if (!telCru || telCru.length < 8) continue;
        for (const m of chat.msgs) if (m.fromMe) { vistosFromMe++; if ((m as any).web) vistosWeb++; }
        pendentes.push({ chat, tel: telCru });
      }
      i += r.feitos;
      feitos = i;
      // Grava a cada lote: se algo interromper, o que já veio fica no painel.
      const confiaWeb = vistosFromMe >= 20 && vistosWeb / vistosFromMe >= 0.3;
      for (const p of pendentes.splice(0)) if (mesclarImportado(p.chat, p.tel, lim, janelas, confiaWeb, envCamp)) novos++;
      salvarInbox();
      gravarImportStatus({ rodando: true, feitos, total: lista.length, novos, em: Date.now() });
    }
    try { reconciliar9Duplicados(); } catch {} // segurança: funde qualquer par 9-com/sem que tenha entrado no import
    try { dedupMensagensInbox(); } catch {}
    try { corrigirAutoriaCampanhas(); } catch {}
    salvarInbox();
    gravarImportStatus({ rodando: false, feitos, total: lista.length, novos, terminadoEm: Date.now() });
    log(`✅ histórico importado: ${feitos} conversas lidas, ${novos} com dados, em ${Math.round((Date.now() - t0) / 1000)} s (carregador: ${via || "nenhum"}; mensagens ${diagT.total}, nossas ${diagT.meus}, com fromMe ${diagT.idTrue}, nosso número ${diagT.temMe ? "ok" : "não achado"}).`);
  } catch (e: any) {
    const det = (e?.name ? e.name + ": " : "") + (e?.message || String(e));
    gravarImportStatus({ rodando: false, erro: det, em: Date.now() });
    log("import histórico falhou: " + det + (e?.stack ? "\n" + e.stack : ""));
  } finally { importando = false; }
}

// Junta as mensagens de uma conversa lida do WhatsApp com o que já está no painel.
function mesclarImportado(chat: RawChat, telCru: string, lim: number, janelasPorTel: Map<string, JanelaHumano[]>, confiaWeb: boolean, envCamp?: Map<string, number[]>): boolean {
  try {
    const tel = chaveInboxExistente(telCru); // casa a variante do 9º dígito já existente (NÃO duplica o card)
    const ex = inbox.get(tel);
    const acc: InboxMsg[] = ex ? ex.msgs.slice() : [];
    const janelas = janelasPorTel.get(telCru.slice(-8));
    for (const m of chat.msgs) {
      const em = m.t ? m.t * 1000 : 0;
      const texto = textoDoAnexo((m as any).tipo, String(m.body || ""));
      if (!em || !texto) continue;
      const quem = autorImportado(m as any, em, janelas, confiaWeb, envCamp && envCamp.get(telCru.slice(-8)));
      // Anexo que já estava como "📎 Anexo" (limpeza do texto codificado): troca
      // pela versão certa (tipo + legenda), sem duplicar.
      const anexoVelho = acc.find((x) => x.texto === "📎 Anexo" && Math.abs((x.em || 0) - em) < 15000);
      if (anexoVelho) { if (texto !== "📎 Anexo") anexoVelho.texto = texto; continue; }
      // Dedup robusto: NÃO reimporta uma mensagem que já existe (mesmo texto num
      // horário próximo), INDEPENDENTE do autor (ao vivo grava segundo, o import, ms).
      const igual = acc.find((x) => mesmaMensagem(String(x.texto || ""), texto) && Math.abs((x.em || 0) - em) < 15000);
      if (igual) {
        // Importada antes como "Atendente" genérico (sem quem/como): corrige o autor.
        if (quem.autor !== "aluna" && igual.autor === "humano" && !igual.por && !igual.tipo) { igual.autor = quem.autor; if (quem.por) igual.por = quem.por; if (quem.tipo) igual.tipo = quem.tipo; }
        // Reimportação anterior pôs uma mensagem NOSSA como da aluna: corrige.
        else if (quem.autor !== "aluna" && igual.autor === "aluna") { igual.autor = quem.autor; delete igual.imp; if (quem.por) igual.por = quem.por; if (quem.tipo) igual.tipo = quem.tipo; }
        // Mensagem da aluna que já estava no painel: marca como "veio do reimportar"
        // para o follow-up não tratá-la como fala nova sem resposta.
        else if (igual.autor === "aluna") igual.imp = true;
        continue;
      }
      const nova: InboxMsg = { autor: quem.autor, texto, em };
      if (quem.autor === "aluna") nova.imp = true; // o follow-up ignora (não é fala nova)
      if (quem.por) nova.por = quem.por;
      if (quem.tipo) nova.tipo = quem.tipo;
      acc.push(nova);
    }
    acc.sort((a, b) => a.em - b.em);
    const trimmed = acc.slice(-INBOX_MAX_MSGS);
    // Mesmo sem texto de mensagem, guarda a última atividade (chat.t): a
    // recepção já vê "esse contato falou antes, última vez em tal data".
    const ultima = trimmed.length ? trimmed[trimmed.length - 1].em : (chat.t ? chat.t * 1000 : 0);
    if (!ultima) return false;
    const nomeChat = (chat.name && !/^\+?[\d ()-]+$/.test(String(chat.name))) ? String(chat.name) : "";
    inbox.set(tel, { jid: chat.id, nome: (ex && ex.nome) || nomeChat, ultimaEm: Math.max(ultima, (ex && ex.ultimaEm) || 0), msgs: trimmed });
    return true;
  } catch (e: any) { log("import chat falhou: " + (e?.message || e)); return false; }
}

// ── Histórico de INTERAÇÕES (aba Contatos → Interações do painel) ────────────
//    Permanente e separado do inbox (que guarda um período configurável). Uma "interação" é
//    uma sessão: começa numa mensagem da aluna e vai se estendendo enquanto as
//    respostas chegam dentro da janela de sessão (a mesma da memória da Sofia).
//    Quando passa a janela sem novidade, a sessão ENCERRA e ganha um resumo
//    curto (gerado pela Claude). Guardamos só metadados + resumo (sem transcrição
//    — leve e discreto). O arquivo cresce para sempre; o painel só lê.
const HISTORICO_FILE = path.join(DIR, "sofia-historico.json");
type SessaoMsg = { autor: string; texto: string };
type Sessao = { id: string; inicioEm: number; fimEm: number; nMsgs: number; status: "ativa" | "encerrada"; resumo: string; resumoPronto: boolean; motivo?: string; _buf?: SessaoMsg[] };
type HistContato = { nome: string; sessoes: Sessao[] };
const historico = new Map<string, HistContato>();
let histTimer: ReturnType<typeof setTimeout> | null = null;
const HIST_MAX_SESSOES = 200; // teto por contato (mantém as mais recentes)

function carregarHistorico() {
  try {
    const o = JSON.parse(fs.readFileSync(HISTORICO_FILE, "utf8"));
    if (o && typeof o === "object") for (const k of Object.keys(o)) historico.set(k, o[k]);
  } catch {}
}
function salvarHistorico() {
  const obj: Record<string, HistContato> = {};
  for (const [k, h] of historico) {
    obj[k] = { nome: h.nome, sessoes: h.sessoes.map((s) => ({ id: s.id, inicioEm: s.inicioEm, fimEm: s.fimEm, nMsgs: s.nMsgs, status: s.status, resumo: s.resumo, resumoPronto: s.resumoPronto })) };
  }
  try { gravarInteiro(HISTORICO_FILE, JSON.stringify(obj)); } catch {}
}
function agendarSalvarHistorico() { if (histTimer) return; histTimer = setTimeout(() => { histTimer = null; salvarHistorico(); }, 1500); }

// Quando descobrimos o telefone de um LID que JÁ tinha conversa/histórico salvos
// com o LID cru como chave (ex.: "101047745941681" no painel), juntamos tudo na
// conversa do TELEFONE e apagamos a órfã. Assim o painel volta a mostrar sempre
// o número — inclusive para o que ficou registrado antes de sabermos quem era.
function fundirConversas(origem: string, destino: string, rotulo: string) {
  const lid = origem, tel = destino;   // aliases: reaproveita a fusão (inbox + histórico) já validada
  try {
    if (!lid || !tel || lid === tel) return;

    const velha = inbox.get(lid);
    if (velha) {
      const nova = inbox.get(tel);
      if (!nova) {
        inbox.set(tel, velha);
      } else {
        nova.msgs = nova.msgs.concat(velha.msgs).sort((a, b) => a.em - b.em);
        if (nova.msgs.length > INBOX_MAX_MSGS) nova.msgs.splice(0, nova.msgs.length - INBOX_MAX_MSGS);
        nova.ultimaEm = Math.max(nova.ultimaEm, velha.ultimaEm);
        if (!nova.nome && velha.nome) nova.nome = velha.nome;
        if (!nova.jid && velha.jid) nova.jid = velha.jid;
      }
      inbox.delete(lid);
      agendarSalvarInbox();
    }

    const hVelho = historico.get(lid);
    if (hVelho) {
      const hNovo = historico.get(tel);
      if (!hNovo) {
        historico.set(tel, hVelho);
      } else {
        hNovo.sessoes = hNovo.sessoes.concat(hVelho.sessoes).sort((a, b) => a.inicioEm - b.inicioEm);
        if (hNovo.sessoes.length > HIST_MAX_SESSOES) hNovo.sessoes.splice(0, hNovo.sessoes.length - HIST_MAX_SESSOES);
        if (!hNovo.nome && hVelho.nome) hNovo.nome = hVelho.nome;
      }
      historico.delete(lid);
      agendarSalvarHistorico();
    }

    if (velha || hVelho) log(`conversa ${origem} unida a ${destino} (${rotulo}) — o painel unifica o card.`);
  } catch (e: any) { log(`aviso: não consegui unir a conversa ${origem}→${destino} (${rotulo}): ` + (e?.message || e)); }
}
// Mantém o nome antigo para o caminho do LID (mesmo comportamento de antes).
function fundirConversaLid(lid: string, tel: string) { fundirConversas(lid, tel, "LID " + lid); }

// ── 9º dígito dos celulares BR (o mesmo número com/sem o 9) ──────────────────
// O WhatsApp (@c.us) às vezes usa a forma ANTIGA sem o 9 e o cadastro/EVO guarda
// COM o 9 — aí a mesma pessoa vira DOIS cards nas Conversas. Estas funções casam
// as duas formas: 55 + DDD + 9 + 8 díg. (13) ⇄ 55 + DDD + 8 díg. (12). Só mexem
// em chaves que PARECEM telefone BR (12–13 díg. com DDI 55); LIDs (14+) ficam de
// fora (têm a própria reconciliação) e números diferentes nunca se cruzam.
function ehTelefoneBR(k: string): boolean { return /^55\d{10,11}$/.test(k); }
function variantes9Tel(tel: string): string[] {
  const d = String(tel || "").replace(/\D/g, "");
  const out = new Set<string>(); if (!d) return [];
  out.add(d);
  const m = /^55(\d{2})(\d+)$/.exec(d);
  if (m) {
    const ddd = m[1], resto = m[2];
    if (resto.length === 9 && resto[0] === "9") out.add("55" + ddd + resto.slice(1)); // tira o 9
    else if (resto.length === 8) out.add("55" + ddd + "9" + resto);                    // põe o 9
  }
  return [...out];
}
// Se já existe uma conversa numa das variantes do 9, devolve ESSA chave (para o
// inbound cair no card certo); senão devolve a própria. Evita criar card novo.
function chaveInboxExistente(chave: string): string {
  if (!ehTelefoneBR(chave) || inbox.has(chave)) return chave;
  for (const v of variantes9Tel(chave)) if (v !== chave && inbox.has(v)) return v;
  return chave;
}
// Entre duas variantes, escolhe [origem, destino]: mantém a forma COM o 9 (13
// díg., a "correta" e a que o cadastro/EVO usam); no empate, a mais recente.
function escolherOrigemDestino(a: string, b: string): [string, string] {
  const com9 = /^55\d{2}9\d{8}$/;
  if (com9.test(a) && !com9.test(b)) return [b, a];
  if (com9.test(b) && !com9.test(a)) return [a, b];
  const ua = inbox.get(a)?.ultimaEm || 0, ub = inbox.get(b)?.ultimaEm || 0;
  return ub >= ua ? [a, b] : [b, a];
}
// Varre a inbox e funde pares "mesmo número com/sem 9" num card só. Síncrono e
// seguro (não fala com o WhatsApp): pode rodar no boot e periodicamente.
function reconciliar9Duplicados() {
  try {
    const chaves = [...inbox.keys()].filter(ehTelefoneBR);
    const feitos = new Set<string>(); let unidas = 0;
    for (const k of chaves) {
      if (feitos.has(k)) continue;
      for (const v of variantes9Tel(k)) {
        if (v === k || !inbox.has(v) || feitos.has(v)) continue;
        const [origem, destino] = escolherOrigemDestino(k, v);
        fundirConversas(origem, destino, "9º dígito");
        feitos.add(origem); feitos.add(destino); unidas++;
      }
    }
    if (unidas) log(`🔗 9º dígito: ${unidas} par(es) de conversa unidos (mesmo número com/sem o 9).`);
  } catch (e: any) { log("aviso: reconciliação do 9º dígito falhou: " + (e?.message || e)); }
}

// Remove mensagens DUPLICADAS dentro de cada conversa (mesmo texto num horário
// próximo), independente do autor. Conserta o estrago do reimportar histórico:
// ao vivo a SoFIA grava 'sofia', mas o import grava a MESMA mensagem como 'humano'
// num horário levemente diferente → apareciam duas bolhas iguais (SoFIA + Atendente).
// Mantém UMA, preferindo a versão ao vivo ('sofia'/'aluna') à importada ('humano').
// Mensagem NOSSA que entrou como "da aluna" (reimportar antigo): se o texto é o de
// uma campanha da SoFIA (texto base ou variação), é da SoFIA. Compara o núcleo
// (sem "📷 Imagem — "), com espaços normalizados; só textos de 25+ caracteres.
function normCamp(t: string): string {
  let x = String(t || "");
  for (let i = 0; i < 3 && RE_ROTULO.test(x); i++) x = x.replace(RE_ROTULO, ""); // "📷 Imagem — 📷 🖤 …" → "🖤 …"
  return x.replace(/\s+/g, " ").trim();
}
function textosDeCampanha(): Set<string> {
  const set = new Set<string>();
  try {
    const o = JSON.parse(fs.readFileSync(path.join(DIR, "campanhas.json"), "utf8"));
    const lista: any[] = Array.isArray(o) ? o : (o && typeof o === "object" ? Object.values(o) : []);
    for (const c of lista) for (const t of [c && c.textoBase].concat((c && c.variacoes) || [])) { const n = normCamp(String(t || "")); if (n.length >= 25) set.add(n); }
    for (const t of Array.from(set)) set.add(normCamp(t)); // variação que já começa com rótulo
  } catch {}
  return set;
}
// Envios automáticos registrados pela própria SoFIA (cobrança, avisos…) em
// atividade-sofia.jsonl: últimos 8 dígitos → [{ em, preview }] (preview = começo
// do texto, espaços normalizados).
function lerAtividadeSofia(): Map<string, Array<{ em: number; preview: string }>> {
  const mapa = new Map<string, Array<{ em: number; preview: string }>>();
  try {
    // SOF-21: o Log de cada loja (a cobrança da loja 2 fica no Log da pasta dela)
    let linhas: string[] = [];
    for (const arq of Array.from(new Set(filasDeCobranca().map((f) => f.atividade)))) { try { linhas = linhas.concat(fs.readFileSync(arq, "utf8").split("\n")); } catch { /* sem Log ainda */ } }
    if (linhas.length > 30000) linhas = linhas.slice(-30000);
    for (const l of linhas) {
      const x = l.trim(); if (!x) continue;
      let o: any; try { o = JSON.parse(x); } catch { continue; }
      if (!o || !o.ok || o.grupo) continue;
      const k8 = String(o.destino || "").replace(/\D/g, "").slice(-8); const em = Date.parse(o.ts || "") || 0;
      const pv = String(o.preview || "").replace(/\s+/g, " ").trim();
      if (k8 && em && pv.length >= 20) (mapa.get(k8) || mapa.set(k8, []).get(k8)!).push({ em, preview: pv });
    }
  } catch {}
  return mapa;
}
function corrigirAutoriaCampanhas() {
  try {
    const set = textosDeCampanha();
    const envios = lerEnviosCampanha(); // últimos 8 dígitos → instantes dos envios
    const ativ = lerAtividadeSofia();
    if (!set.size && !envios.size && !ativ.size) return;
    let n = 0;
    for (const [k8full, c] of inbox) {
      const k8 = String(k8full).replace(/\D/g, "").slice(-8);
      const k8j = String((c && c.jid) || "").replace(/\D/g, "").slice(-8);
      const env = (envios.get(k8) || []).concat(envios.get(k8j) || []);
      const atv = (ativ.get(k8) || []).concat(k8j !== k8 ? (ativ.get(k8j) || []) : []);
      for (const m of (c && c.msgs) || []) {
        if (m.autor !== "aluna") continue;
        const k = normCamp(String(m.texto || ""));
        const porTexto = k.length >= 25 && set.has(k);
        // Anexo ("📷 Imagem — …") a até 20 s de um envio de campanha para
        // este mesmo número: é a campanha (a aluna não manda a mesma imagem junto).
        const porHorario = RE_ROTULO.test(String(m.texto || "")) && env.some((t) => Math.abs(t - (m.em || 0)) <= 20000);
        // Envio automático da SoFIA (ex.: cobrança) para este número, mesmo começo de
        // texto, até 3 min de diferença.
        const corpo = String(m.texto || "").replace(/\s+/g, " ").trim();
        const porAtividade = atv.some((a) => Math.abs(a.em - (m.em || 0)) <= 180000 && corpo.startsWith(a.preview.slice(0, 60)));
        if (porTexto || porHorario || porAtividade) { m.autor = "sofia"; delete m.imp; n++; }
      }
    }
    if (n) { log(`🩹 ${n} mensagem(ns) nossas (campanha/cobrança) que estavam como "da aluna" voltaram para a SoFIA.`); agendarSalvarInbox(); }
  } catch (e: any) { log("aviso: correção de autoria das campanhas falhou: " + (e?.message || e)); }
}

function dedupMensagensInbox() {
  try {
    let removidas = 0;
    for (const [, c] of inbox) {
      if (!c || !Array.isArray(c.msgs) || c.msgs.length < 2) continue;
      c.msgs.sort((a, b) => (a.em || 0) - (b.em || 0));
      const mantidas: InboxMsg[] = [];
      for (const m of c.msgs) {
        const txt = String(m.texto || "");
        const em = m.em || 0;
        const dup = mantidas.find((x) => mesmaMensagem(String(x.texto || ""), txt) && Math.abs((x.em || 0) - em) < 15000);
        if (dup) {
          // Mesma mensagem com rótulos diferentes (ao vivo × reimportada): fica a
          // gravada ao vivo pela SoFIA, com o texto dela.
          if (m.autor === "sofia" && dup.autor !== "sofia" && String(dup.texto || "") !== txt) { dup.autor = "sofia"; dup.texto = txt; if (m.tipo) dup.tipo = m.tipo; delete dup.por; removidas++; continue; }
          // A mesma mensagem como "da aluna" e como NOSSA: a "da aluna" veio de uma
          // leitura antiga errada do reimportar (o WhatsApp nunca marca a mensagem da
          // aluna como nossa; o contrário aconteceu). Vale a nossa.
          if (dup.autor === "aluna" && m.autor !== "aluna") { dup.autor = m.autor; delete dup.imp; if (m.por) dup.por = m.por; else delete dup.por; if (m.tipo) dup.tipo = m.tipo; removidas++; continue; }
          if (m.autor === "aluna" && dup.autor !== "aluna") { removidas++; continue; } // idem, na ordem inversa: fica a nossa
          // Mantida = importada como "Atendente" genérico, esta = SoFIA ao vivo: promove.
          if (dup.autor === "humano" && !dup.por && m.autor === "sofia") { dup.autor = "sofia"; if (m.tipo) dup.tipo = m.tipo; }
          removidas++;
          continue;
        }
        mantidas.push(m);
      }
      if (mantidas.length !== c.msgs.length) c.msgs = mantidas;
    }
    if (removidas) { log(`🧹 mensagens duplicadas removidas: ${removidas}`); agendarSalvarInbox(); }
  } catch (e: any) { log("aviso: dedup de mensagens falhou: " + (e?.message || e)); }
}

function registrarSessao(chave: string, nome: string, autor: string, texto: string, em: number) {
  const janela = janelaSessaoMs();
  const eraNovo = !historico.has(chave); // primeira vez que vemos esse contato
  let h = historico.get(chave);
  const aberta = h && h.sessoes.length && h.sessoes[h.sessoes.length - 1].status === "ativa" ? h.sessoes[h.sessoes.length - 1] : null;
  const expirada = aberta && em - aberta.fimEm > janela;

  if (aberta && !expirada) {
    // Estende a sessão em andamento (qualquer autor).
    aberta.fimEm = em; aberta.nMsgs++;
    (aberta._buf || (aberta._buf = [])).push({ autor, texto });
    if (nome && (!h!.nome || h!.nome !== nome)) h!.nome = nome;
    agendarSalvarHistorico();
    return;
  }
  if (aberta && expirada) { void fecharSessao(chave, aberta); }
  // Só a mensagem da ALUNA abre uma interação nova (evita sessão só de campanha).
  if (autor !== "aluna") return;
  if (!h) { h = { nome: nome || "", sessoes: [] }; historico.set(chave, h); }
  if (nome) h.nome = nome;
  const nova: Sessao = { id: "s" + em.toString(36), inicioEm: em, fimEm: em, nMsgs: 1, status: "ativa", resumo: "", resumoPronto: false, _buf: [{ autor, texto }] };
  h.sessoes.push(nova);
  if (h.sessoes.length > HIST_MAX_SESSOES) h.sessoes.splice(0, h.sessoes.length - HIST_MAX_SESSOES);
  agendarSalvarHistorico();
  // Gatilho 'novo': primeira mensagem de um contato que nunca vimos.
  if (eraNovo) { for (const r of (lerRegras().novo || [])) emitirAcao(chave, nome, r, "novo"); }
}

async function fecharSessao(chave: string, sess: Sessao) {
  if (sess.status === "encerrada") return;
  sess.status = "encerrada";
  agendarSalvarHistorico();
  // Transcrição: o buffer em memória; se vazio (reinício), reconstrói do inbox.
  let linhas = sess._buf && sess._buf.length ? sess._buf : [];
  if (!linhas.length) {
    const c = inbox.get(chave);
    if (c) linhas = c.msgs.filter((m) => m.em >= sess.inicioEm && m.em <= sess.fimEm + 1000).map((m) => ({ autor: m.autor, texto: m.texto }));
  }
  // Resumo + motivo (por que não agendou → Indicadores → Funil), numa chamada só.
  try { const r = await resumirEClassificar(linhas); sess.resumo = r.resumo; if (r.motivo) sess.motivo = r.motivo; } catch { sess.resumo = ""; }
  sess.resumoPronto = true;
  delete sess._buf;
  agendarSalvarHistorico();
  // Gatilho 'encerrou': sessão encerrada. O painel decide se aplica (não marca
  // quem já agendou — ele tem a tag de agendou).
  const regEnc = lerRegras().encerrou || [];
  if (regEnc.length) { const nomeC = (historico.get(chave) || {} as any).nome || ""; for (const r of regEnc) emitirAcao(chave, nomeC, r, "encerrou"); }
}

// Encerramento MANUAL de conversa (painel → sofia-encerradas.json). Além de
// resetar a memória da Sofia (feito no sofia.ts), fechamos aqui a interação em
// aberto para ela ganhar o resumo e disparar o gatilho 'encerrou' na hora, sem
// esperar o tempo da sessão. Lido com cache por mtime.
const ENCERRADAS_FILE = path.join(DIR, "sofia-encerradas.json");
let _encMtime = -1;
let _encMap: Record<string, any> = {};
function lerEncerradas(): Record<string, any> {
  try {
    const st = fs.statSync(ENCERRADAS_FILE);
    if (st.mtimeMs !== _encMtime) {
      _encMtime = st.mtimeMs;
      const o = JSON.parse(fs.readFileSync(ENCERRADAS_FILE, "utf8"));
      _encMap = (o && typeof o === "object") ? o : {};
    }
  } catch { _encMtime = -1; _encMap = {}; }
  return _encMap;
}
// O valor pode ser o instante (número, formato legado) OU um objeto { em, por }
// (formato novo do painel, que registra QUEM encerrou). Sem tratar o objeto, o
// Number(obj) virava NaN e o encerramento MANUAL nunca fechava a sessão aqui —
// então o gatilho 'encerrou' só disparava pelo tempo (12h), nunca na hora.
function _encEm(v: any): number { return (v && typeof v === "object") ? (Number(v.em) || 0) : (Number(v) || 0); }

// Fecha sessões paradas há mais que a janela (assim a interação encerra e ganha
// resumo mesmo que a aluna nunca mais escreva) OU encerradas à mão pelo painel.
// Roda de tempos em tempos.
function varrerSessoes() {
  const janela = janelaSessaoMs();
  const agora = Date.now();
  const enc = lerEncerradas();
  for (const [chave, h] of historico) {
    const ult = h.sessoes[h.sessoes.length - 1];
    if (!ult || ult.status !== "ativa") continue;
    const d = String(chave).replace(/\D/g, "");
    // Compara com inicioEm (não fimEm): "esta sessão foi encerrada à mão depois
    // de começar". Usar fimEm quebrava quando a última mensagem era da PRÓPRIA
    // SoFIA (a despedida estende o fimEm p/ depois do clique de encerrar). Um
    // registro de encerramento ANTIGO fica < inicioEm de uma sessão nova, então
    // não fecha conversa nova por engano.
    const encEm = _encEm(enc[chave]) || (d ? _encEm(enc[d]) : 0);
    const fechadaManual = encEm >= ult.inicioEm;
    if (fechadaManual || agora - ult.fimEm > janela) void fecharSessao(chave, ult);
  }
}

// ── Automação por tag (gatilhos detectados aqui: novo/mensagem/palavra/campanha/encerrou) ──
//    O painel publica as regras em sofia-regras.json; nós detectamos os eventos
//    e devolvemos as AÇÕES em sofia-eventos.jsonl (o painel aplica a tag + avisa).
const REGRAS_FILE = path.join(DIR, "sofia-regras.json");
const EVENTOS_FILE = path.join(DIR, "sofia-eventos.jsonl");
type RegraTag = { tag: string; avisarWpp?: string; palavras?: string[]; instrucao?: string; campanhaId?: string };
let regras: Record<string, RegraTag[]> = {};
let regrasMtime = -1;
function lerRegras(): Record<string, RegraTag[]> {
  try {
    const st = fs.statSync(REGRAS_FILE);
    if (st.mtimeMs !== regrasMtime) {
      regras = JSON.parse(fs.readFileSync(REGRAS_FILE, "utf8")) || {};
      regrasMtime = st.mtimeMs;
    }
  } catch { regras = {}; regrasMtime = -1; }
  return regras;
}
// ── Lista de bloqueio (Sofia ignora, como o "Bloquear" do WhatsApp) ──────────
//    Array de telefones (só dígitos) em sofia-bloqueios.json. O painel escreve;
//    lemos aqui a cada mensagem (cache por mtime).
const BLOQUEIOS_FILE = path.join(DIR, "sofia-bloqueios.json");
let bloqueios = new Set<string>();
let bloqueiosMtime = -1;
function lerBloqueios(): Set<string> {
  try {
    const st = fs.statSync(BLOQUEIOS_FILE);
    if (st.mtimeMs !== bloqueiosMtime) {
      const arr = JSON.parse(fs.readFileSync(BLOQUEIOS_FILE, "utf8"));
      bloqueios = new Set((Array.isArray(arr) ? arr : []).map((x: any) => String(x).replace(/\D/g, "")).filter(Boolean));
      bloqueiosMtime = st.mtimeMs;
    }
  } catch { bloqueios = new Set(); bloqueiosMtime = -1; }
  return bloqueios;
}
function estaBloqueado(...tels: string[]): boolean {
  const set = lerBloqueios();
  if (!set.size) return false;
  return tels.some((t) => { const d = String(t || "").replace(/\D/g, ""); return !!d && set.has(d); });
}

function emitirAcao(telefone: string, nome: string, r: RegraTag, motivo: string, extra?: string) {
  try {
    fs.appendFileSync(EVENTOS_FILE, JSON.stringify({
      telefone: String(telefone || "").replace(/\D/g, ""), nome: nome || "",
      tag: r.tag, avisarWpp: r.avisarWpp || "", motivo, extra: extra || "", em: Date.now(),
    }) + "\n", "utf8");
  } catch {}
}
// Anti-repetição por (chave|motivo|tag): não dispara o mesmo gatilho de novo
// dentro da janela de sessão (evita spam de palavra-chave/campanha).
const gatilhoRecente = new Map<string, number>();
// Grava os gatilhos recentes em disco: sem isso, um reinício da SoFIA aplicava as
// tags de novo (ex.: "Contato inicial") e repetia os avisos no WhatsApp.
const GATILHOS_FILE = path.join(DIR, "sofia-gatilhos-recentes.json");
let _gatSujo = false;
(function carregarGatilhos() {
  try {
    const o = JSON.parse(fs.readFileSync(GATILHOS_FILE, "utf-8")) || {};
    const agora = Date.now();
    for (const k of Object.keys(o)) if (Number(o[k]) > agora) gatilhoRecente.set(k, Number(o[k]));
  } catch { /* primeira vez */ }
})();
function salvarGatilhos() {
  if (!_gatSujo) return;
  _gatSujo = false;
  try {
    const agora = Date.now(), o: Record<string, number> = {};
    for (const [k, v] of gatilhoRecente) if (v > agora) o[k] = v;
    fs.writeFileSync(GATILHOS_FILE + ".tmp", JSON.stringify(o));
    fs.renameSync(GATILHOS_FILE + ".tmp", GATILHOS_FILE);
  } catch { _gatSujo = true; }
}
{ const t = setInterval(salvarGatilhos, 10000); (t as any).unref?.(); }
process.on("exit", () => { try { _gatSujo = true; salvarGatilhos(); } catch {} });
function jaDisparou(chave: string, motivo: string, tag: string): boolean {
  const k = chave + "|" + motivo + "|" + tag;
  const agora = Date.now();
  const ate = gatilhoRecente.get(k) || 0;
  if (agora < ate) return true;
  gatilhoRecente.set(k, agora + janelaSessaoMs());
  _gatSujo = true;
  return false;
}
// Só CONSULTA (não marca) — usado para não pagar a chamada de IA quando a tag já
// disparou nesta sessão. O jaDisparou "de verdade" roda na hora de emitir a ação.
function jaDisparouReadOnly(chave: string, motivo: string, tag: string): boolean {
  return Date.now() < (gatilhoRecente.get(chave + "|" + motivo + "|" + tag) || 0);
}
function normTxt(s: string): string {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}
// Normaliza p/ comparar mensagens: sem acento, sem pontuação, espaços colapsados.
function normMsg(s: string): string {
  return normTxt(s).replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
// A mensagem é uma BOAS-VINDAS AUTOMÁTICA do anúncio (patrocinado)? Essas saem do
// número da SoFIA e não devem ser tratadas como "resposta manual" (senão a SoFIA
// se pausa por engano). Textos configurados no painel → sofia-msgs-anuncio.txt.
function ehMsgAnuncio(texto: string): boolean {
  try {
    const t = normMsg(texto);
    if (!t) return false;
    const raw = fs.readFileSync(path.join(DIR, "sofia-msgs-anuncio.txt"), "utf8");
    for (const linha of raw.split("\n")) {
      const l = normMsg(linha);
      if (l && l === t) return true;
    }
  } catch { /* sem arquivo = nada a ignorar */ }
  return false;
}
// Chamado no fim do handler da aluna: checa palavra-chave e "respondeu campanha".
function checarGatilhosAluna(chave: string, nome: string, texto: string) {
  const rs = lerRegras();
  // qualquer mensagem: aplica a tag sempre que a pessoa escreve (lead NOVO ou de
  // RETORNO), uma vez por sessão. Diferente de 'novo', que só pega a 1ª mensagem
  // de quem nunca vimos. As transições de funil se encarregam de não sobrepor um
  // estágio mais avançado (ex.: quem já agendou não volta pra "Contato inicial").
  for (const r of (rs.mensagem || [])) {
    if (!jaDisparou(chave, "mensagem", r.tag)) emitirAcao(chave, nome, r, "mensagem");
  }
  // palavra-chave
  const t = normTxt(texto);
  for (const r of (rs.palavra || [])) {
    const pals = (r.palavras || []).map(normTxt).filter(Boolean);
    if (pals.some((p) => t.includes(p)) && !jaDisparou(chave, "palavra", r.tag)) emitirAcao(chave, nome, r, "palavra");
  }
  // intenção por IA: a SoFIA lê a conversa e decide pela intenção descrita.
  // Só as regras ainda não disparadas nesta sessão entram (economiza chamada).
  const iaRegras = (rs.ia || []).filter((r) => r.instrucao && !jaDisparouReadOnly(chave, "ia", r.tag));
  if (iaRegras.length) {
    const c = inbox.get(chave);
    const linhas = c ? c.msgs.slice(-14).map((m) => ({ autor: m.autor, texto: m.texto })) : [{ autor: "aluna", texto }];
    // Assíncrono (fire-and-forget): não segura a resposta da SoFIA.
    classificarIntencaoTags(linhas, iaRegras.map((r) => ({ tag: r.tag, instrucao: r.instrucao! })))
      .then((tags) => {
        for (const r of iaRegras) {
          if (tags.includes(r.tag) && !jaDisparou(chave, "ia", r.tag)) emitirAcao(chave, nome, r, "ia");
        }
      })
      .catch((e: any) => log("ia-tag: " + (e?.message || e)));
  }
  // respondeu campanha: a aluna está na lista de ENVIADOS de uma campanha?
  // Cada regra pode estar AMARRADA a uma campanha (r.campanhaId): aí só dispara se
  // a aluna recebeu AQUELA campanha. Sem id (regra antiga) = qualquer campanha.
  const camps = (rs.campanha || []);
  if (camps.length) {
    const alvo8 = soDigitos(chave).slice(-8);
    if (alvo8.length === 8) {
      const recebeuDe = (c: Campanha) => (c.enviados || []).some((e: any) => soDigitos(e.tel).slice(-8) === alvo8);
      for (const r of camps) {
        const recebeu = r.campanhaId
          ? campanhas.some((c) => String(c.id) === String(r.campanhaId) && recebeuDe(c))
          : campanhas.some(recebeuDe);
        if (recebeu && !jaDisparou(chave, "campanha", r.tag)) emitirAcao(chave, nome, r, "campanha");
      }
    }
  }
}

// ── Respostas ENVIADAS PELO PAINEL (aba Sofia → Conversas) ──────────────────
//    O painel enfileira em sofia-respostas.jsonl (uma linha JSON por resposta:
//    {chave, jid, texto, em}). Aqui consumimos essa fila, enviamos pelo WhatsApp
//    e ASSUMIMOS a conversa (a Sofia sai dela pelos minutos configurados), igual
//    a responder pelo WhatsApp Web. Para não perder linhas gravadas enquanto
//    processamos, renomeamos o arquivo (atômico) e lemos a cópia — novas linhas
//    do painel caem num arquivo novo.
const RESPOSTAS_FILE = path.join(DIR, "sofia-respostas.jsonl");

// Resolve o ID de envio a partir do TELEFONE REAL — igual ao robô. Tenta as duas
// variações brasileiras (com e sem o 9º dígito) via getNumberId, que trata o "@lid"
// do WhatsApp. Sem isso, enviar direto por "<numero>@c.us" dá "No LID for user".
function variantesBR(n: string): string[] {
  const out = [n];
  const m = /^55(\d{2})(\d+)$/.exec(n);
  if (m) {
    const [, ddd, local] = m;
    if (local.length === 9 && local[0] === "9") out.push(`55${ddd}${local.slice(1)}`); // tira o 9
    else if (local.length === 8 && "6789".includes(local[0])) out.push(`55${ddd}9${local}`); // põe o 9
  }
  return out;
}
async function resolverIdEnvio(telefone: string): Promise<string> {
  let n = String(telefone || "").replace(/\D/g, "");
  if (!n) throw new Error("sem telefone");
  if (!n.startsWith("55")) n = "55" + n;
  let houveErro = false;
  for (const cand of variantesBR(n)) {
    try { const numId: any = await client.getNumberId(cand); if (numId && numId._serialized) return numId._serialized; }
    catch { houveErro = true; } // instabilidade: não conclui que o número é inválido
  }
  // Nenhuma variação (com/sem o 9) existe no WhatsApp. Antes caíamos em
  // "<numero>@c.us" e o envio estourava "No LID for user …" (mensagem confusa).
  // Igual ao robô: desiste na hora com um motivo claro.
  if (!houveErro) throw Object.assign(new Error(`número sem WhatsApp: ${n}`), { code: "INVALIDO" });
  return n + "@c.us"; // só instabilidade → deixa o envio tentar
}

let processandoResp = false;
async function processarRespostas() {
  if (processandoResp || !pronta) return;         // espera estar conectada
  let tamanho = 0;
  try { tamanho = fs.statSync(RESPOSTAS_FILE).size; } catch { return; } // sem fila
  if (!tamanho) return;
  processandoResp = true;
  const tmp = RESPOSTAS_FILE + "." + process.pid + "." + Date.now() + ".proc";
  let linhas: string[] = [];
  try {
    fs.renameSync(RESPOSTAS_FILE, tmp);           // atômico: novas gravações vão p/ um arquivo novo
    linhas = fs.readFileSync(tmp, "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
    fs.rmSync(tmp, { force: true });
  } catch (e: any) { log("erro lendo fila de respostas: " + (e?.message || e)); processandoResp = false; return; }
  for (const linha of linhas) {
    let ent: any; try { ent = JSON.parse(linha); } catch { continue; }
    const texto = String(ent?.texto || "").trim();
    const fotoArquivo = String(ent?.fotoArquivo || "").trim();
    if (!texto && !fotoArquivo) continue;           // sem texto e sem foto → nada a enviar
    const chave = String(ent?.chave || "").trim();
    const jid = String(ent?.jid || "").trim();
    const porNome = String(ent?.porNome || "").trim();     // atendente do painel que escreveu
    // Telefone REAL para enviar: a chave (telefone real, mesmo em contato "@lid").
    // Só usa os dígitos do jid quando ele é "@c.us" (aí o jid já é o telefone).
    const telefone = pareceTelefone(chave) ? chave : (jid.endsWith("@c.us") ? jidParaTel(jid) : "");
    if (!pareceTelefone(telefone)) { log(`resposta do painel sem telefone válido (chave=${chave}) — ignorada.`); continue; }
    enfileirar(async () => {
      // NÃO usamos a pausa por tempo aqui: quem controla é o interruptor "controle
      // humano" da conversa (o painel liga/desliga em sofia-humano.json). Assim,
      // ao devolver à Sofia (desligar o interruptor), ela volta na hora.
      const memo = fotoArquivo ? (texto ? texto + " [foto]" : "[foto]") : texto;
      registrarNaMemoria(chave, "humano", memo); // Sofia "ouve" para ter contexto quando voltar
      try {
        const alvo = await resolverIdEnvio(telefone); // igual ao robô: trata o "@lid"
        if (fotoArquivo && fs.existsSync(fotoArquivo)) {
          // Foto (com o texto como legenda, se houver). O arquivo é MANTIDO em
          // humano-fotos/ para o painel exibir a imagem na bolha (limpo depois por
          // idade — ver limparFotosAntigas). Registra no painel = WhatsApp.
          const media = MessageMedia.fromFilePath(fotoArquivo);
          await enviar(alvo, media, texto ? { caption: texto } : undefined);
          registrarInbox(chave, alvo, "", "humano", texto, path.basename(fotoArquivo), porNome);
        } else {
          registrarInbox(chave, alvo, "", "humano", texto, undefined, porNome);
          await enviar(alvo, texto);
        }
        log(`resposta do painel enviada para ${chave}.`);
      } catch (e: any) { log("falha ao enviar resposta do painel: " + (e?.message || e)); }
    });
  }
  processandoResp = false;
}
setInterval(() => { processarRespostas().catch(() => {}); }, 1500);

// ── Cobrança (inadimplência): enviada PELA SoFIA ────────────────────────────
// O robô (Experimental) lê os débitos vencidos no EVO, gera o link e ENFILEIRA
// em ../Experimental/data/cobranca-outbox.jsonl. Aqui a SoFIA envia pelo NÚMERO
// dela (não o da recepção). Falha → re-enfileira até COBRANCA_MAX_TENTATIVAS.
// Caminho da fila: igual ao contatos.json, procura nos lugares onde o arquivo
// costuma ficar (a Sofia roda de ChatBot/, o painel/robô gravam em
// Experimental/data/). Usar só DIR quebrava quando SOFIA_DIR aponta p/ outro lugar.
const COBRANCA_OUTBOX = (() => {
  if (process.env.COBRANCA_OUTBOX_FILE) return process.env.COBRANCA_OUTBOX_FILE;
  const cands = [
    path.resolve(process.cwd(), "..", "Experimental", "data", "cobranca-outbox.jsonl"),
    path.resolve(process.cwd(), "Experimental", "data", "cobranca-outbox.jsonl"),
    path.resolve(DIR, "..", "Experimental", "data", "cobranca-outbox.jsonl"),
    path.resolve(DIR, "..", "..", "Experimental", "data", "cobranca-outbox.jsonl"),
    path.resolve(DIR, "data", "cobranca-outbox.jsonl"),
  ];
  return cands.find((f) => { try { return fs.existsSync(f); } catch { return false; } }) || cands[0];
})();
try { console.log(`[sofia] fila de cobrança: ${COBRANCA_OUTBOX}${fs.existsSync(COBRANCA_OUTBOX) ? " (existe)" : " (vazia/ainda não criada)"}`); } catch {}
const COBRANCA_MAX_TENTATIVAS = 3;
const COBRANCA_VALIDADE_MS = 24 * 3600e3; // ENV-02: cobrança velha na fila não sai
// Marca a aluna como "avisada" só QUANDO O ENVIO É CONFIRMADO (não ao enfileirar).
// O robô (inadimplentes.js) lê este arquivo para o anti-reenvio. Fica ao lado da
// fila de cobrança (Experimental/data/inadimplentes-enviados.json).
const ENVIADOS_COBRANCA = COBRANCA_OUTBOX.replace(/cobranca-outbox\.jsonl.*$/, "inadimplentes-enviados.json");
function marcarCobrancaEnviada(idCliente: any, nome: string, tipo: string, arq = ENVIADOS_COBRANCA) {
  if (!idCliente) return;
  try {
    let o: any = {};
    try { o = JSON.parse(fs.readFileSync(arq, "utf8")) || {}; } catch {}
    o[String(idCliente)] = { em: new Date().toISOString(), nome, tipo, por: "sofia" };
    gravarInteiro(arq, JSON.stringify(o, null, 2));
  } catch {}
}
// Registra a cobrança no Log do painel (💬 WhatsApp → Log). O robô grava o dele
// em atividade.json; a SoFIA só ACRESCENTA linhas num arquivo próprio (sem
// disputar o arquivo do robô) e o painel junta os dois.
const ATIVIDADE_SOFIA = COBRANCA_OUTBOX.replace(/cobranca-outbox\.jsonl.*$/, "atividade-sofia.jsonl");
const CONTEXTO_COBRANCA: Record<string, string> = {
  recorrente: "Cobrança — recorrente", boleto: "Cobrança — boleto", saldo: "Cobrança — saldo devedor", teste: "Cobrança — teste",
  app: "App — acesso reativado",
};
function registrarAtividadeCobranca(ent: any, telefone: string, texto: string, ok: boolean, erro?: string, arq = ATIVIDADE_SOFIA) {
  registrarAtividadeSofia(CONTEXTO_COBRANCA[String(ent?.tipo || "")] || "Cobrança", telefone, texto, ok, erro, undefined, arq);
}
// SOF-21 (R23): SoFIA de duas lojas — cada robô põe as cobranças da loja dele na fila da pasta
// DELA (Experimental/data). A SoFIA lê a fila de cada loja e grava o "já cobrada" e o Log na pasta
// daquela loja (o robô e o painel de cada loja leem de lá). Sem o arquivo de unidades: só a de sempre.
type FilaCobranca = { nome: string; outbox: string; enviados: string; atividade: string };
function filasDeCobranca(): FilaCobranca[] {
  const filas: FilaCobranca[] = [{ nome: "", outbox: COBRANCA_OUTBOX, enviados: ENVIADOS_COBRANCA, atividade: ATIVIDADE_SOFIA }];
  try {
    // pelas pastas do arquivo de unidades: a fila da outra loja é lida mesmo com o agendamento dela fora do ar
    for (const u of sofiaUnidades.pastasDasOutras()) {
      const d = path.join(u.expDir, "data");
      const outbox = path.join(d, "cobranca-outbox.jsonl");
      if (path.resolve(outbox) === path.resolve(COBRANCA_OUTBOX)) continue;
      filas.push({ nome: u.nome, outbox, enviados: path.join(d, "inadimplentes-enviados.json"), atividade: path.join(d, "atividade-sofia.jsonl") });
    }
  } catch { /* uma loja só */ }
  return filas;
}
// Uma linha no Log do painel (data/atividade-sofia.jsonl) para cada envio da
// SoFIA que não é conversa: cobranças e avisos para a recepção. `extra` vai junto
// (ex.: sobre = de qual aluna era o aviso, para marcar na conversa dela).
function registrarAtividadeSofia(contexto: string, telefone: string, texto: string, ok: boolean, erro?: string, extra?: Record<string, any>, arq = ATIVIDADE_SOFIA) {
  try {
    const agora = new Date();
    const linha = {
      data: agora.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }),
      ts: agora.toISOString(),
      quando: agora.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }),
      contexto,
      destino: telefone, grupo: false, midia: false, ok,
      erro: erro ? String(erro).slice(0, 160) : "",
      preview: texto.replace(/\s+/g, " ").trim().slice(0, 80),
      texto: texto.trim().slice(0, 2000),
      ...(extra || {}),
    };
    fs.appendFileSync(arq, JSON.stringify(linha) + "\n", "utf8");
    // não deixa o arquivo crescer para sempre: guarda as últimas ~1000 linhas
    if (fs.statSync(arq).size > 1_500_000) {
      const ult = fs.readFileSync(arq, "utf8").split("\n").filter(Boolean).slice(-1000);
      fs.writeFileSync(arq, ult.join("\n") + "\n", "utf8");
    }
  } catch {}
}
const cobrancaRecuperada = new Set<string>(); // por fila: o que ficou por enviar já voltou?
const processandoCobranca = new Set<string>(); // por fila (cada loja tem a sua)
async function processarCobranca(fila: FilaCobranca = filasDeCobranca()[0]) {
  if (processandoCobranca.has(fila.outbox) || !pronta) return;
  if (!cobrancaRecuperada.has(fila.outbox)) { // 1ª vez desde que ela subiu: o que ficou por enviar volta para a fila
    cobrancaRecuperada.add(fila.outbox);
    try { const n = filaCobranca.recuperar(fila.outbox); if (n) log(`cobrança: ${n} item(ns) que faltavam enviar quando ela reiniciou voltaram para a fila.`); } catch (e: any) { log("erro ao recuperar a fila de cobrança: " + (e?.message || e)); }
  }
  let tamanho = 0;
  try { tamanho = fs.statSync(fila.outbox).size; } catch { return; } // sem fila
  if (!tamanho) return;
  const trava = bloqueioEnvioAtivo("cobrança");
  if (trava === "acabou-de-conectar") return; // a fila espera
  if (trava === "aquecimento") { descartarCobrancasEmAquecimento(fila); return; }
  processandoCobranca.add(fila.outbox);
  let pego: { linhas: string[]; concluir: (linha: string) => void };
  try { pego = filaCobranca.pegar(fila.outbox); }
  catch (e: any) { log("erro lendo fila de cobrança: " + (e?.message || e)); processandoCobranca.delete(fila.outbox); return; }
  const concluir = (linha: string) => { try { pego.concluir(linha); } catch (e: any) { log("aviso: não consegui atualizar a fila de cobrança: " + (e?.message || e)); } };
  for (const linha of pego.linhas) {
    let ent: any; try { ent = JSON.parse(linha); } catch { concluir(linha); continue; }
    const texto = String(ent?.texto || "").trim();
    const telefone = String(ent?.telefone || "").replace(/\D/g, "");
    if (!texto || !telefone) { log("cobrança sem texto/telefone — ignorada."); concluir(linha); continue; }
    // ENV-02: cobrança que ficou mais de 24 h na fila (SoFIA fora do ar, loja sem ler) não sai —
    // o valor e a situação podem ter mudado; a cobrança do dia seguinte a coloca de novo.
    // O aviso de app reativado (tipo "app") não vence: fica guardado no aquecimento de propósito (SOF-12)
    // e o robô não o recoloca — continua valendo depois.
    const emMs = Date.parse(String(ent?.em || ""));
    if (emMs && String(ent?.tipo || "") !== "app" && Date.now() - emMs > COBRANCA_VALIDADE_MS) {
      log(`cobrança p/ ${ent?.nome || telefone} descartada: ficou mais de 24 h na fila.`);
      registrarAtividadeCobranca(ent, telefone, texto, false, "ficou mais de 24 h na fila — não enviada", fila.atividade);
      concluir(linha); continue;
    }
    const tentativas = Number(ent?.tentativas || 0);
    enfileirar(async () => {
      let saiu = false;
      try {
        const alvo = await resolverIdEnvio(telefone);     // trata 9º dígito / "@lid"
        const chaveInbox = alvo.endsWith("@c.us") ? jidParaTel(alvo) : (telefone.startsWith("55") ? telefone : "55" + telefone);
        await enviar(alvo, texto);
        saiu = true; concluir(linha); // na hora: reiniciar logo depois não manda de novo
        registrarInbox(chaveInbox, alvo, String(ent?.nome || ""), "sofia", texto); // cai na conversa da aluna
        marcarCobrancaEnviada(ent?.idCliente, String(ent?.nome || ""), String(ent?.tipo || ""), fila.enviados); // só marca "avisada" após confirmar
        registrarAtividadeCobranca(ent, telefone, texto, true, undefined, fila.atividade);
        log(`cobrança enviada para ${ent?.nome || telefone}${fila.nome ? ` (${fila.nome})` : ""}.`);
        await new Promise((r) => setTimeout(r, 10000 + Math.floor(Math.random() * 3000))); // 10-13s entre cobranças
      } catch (e: any) {
        log("falha ao enviar cobrança p/ " + (ent?.nome || telefone) + ": " + (e?.message || e));
        if (saiu) return; // a mensagem saiu e o erro foi depois (anotar): tentar de novo mandaria em dobro
        concluir(linha);
        if (tentativas + 1 < COBRANCA_MAX_TENTATIVAS) {
          try { fs.appendFileSync(fila.outbox, JSON.stringify({ ...ent, tentativas: tentativas + 1 }) + "\n", "utf8"); } catch {}
        } else {
          log(`cobrança p/ ${ent?.nome || telefone} descartada após ${COBRANCA_MAX_TENTATIVAS} tentativas.`);
          registrarAtividadeCobranca(ent, telefone, texto, false, e?.message || String(e), fila.atividade);
        }
      }
    });
  }
  processandoCobranca.delete(fila.outbox);
}
setInterval(() => { for (const f of filasDeCobranca()) processarCobranca(f).catch(() => {}); }, 5000);
// SOF-12: em aquecimento a cobrança da fila não sai e não fica acumulando (senão sairia
// tudo de uma vez no fim). Fica no Log como não enviada; o robô põe de novo na fila no
// próximo dia de cobrança (só marca "avisada" quem recebeu de verdade).
// O aviso de "acesso ao app reativado" (tipo "app") é gravado UMA vez pelo robô e ninguém
// repõe: esse fica guardado na fila e sai quando o aquecimento acabar.
function descartarCobrancasEmAquecimento(fila: FilaCobranca = filasDeCobranca()[0]) {
  let atuais: string[] = [];
  try { atuais = fs.readFileSync(fila.outbox, "utf8").split("\n").map((l) => l.trim()).filter(Boolean); } catch { return; }
  const r0 = aquecimento.separarFila(atuais);
  if (!r0.descartar.length) return; // só há avisos guardados: nada a fazer (não regrava o arquivo à toa)
  const tmp = fila.outbox + "." + Date.now() + ".aquec";
  let linhas: string[] = [];
  try { fs.renameSync(fila.outbox, tmp); linhas = fs.readFileSync(tmp, "utf8").split("\n").map((l) => l.trim()).filter(Boolean); fs.rmSync(tmp, { force: true }); } catch { return; }
  const r = aquecimento.separarFila(linhas);
  if (r.guardar.length) { try { fs.appendFileSync(fila.outbox, r.guardar.join("\n") + "\n", "utf8"); } catch (e: any) { log("erro ao guardar avisos do app na fila: " + (e?.message || e)); } }
  for (const ent of r.descartar) {
    const tel = String(ent?.telefone || "").replace(/\D/g, "");
    try { registrarAtividadeCobranca(ent, tel, String(ent?.texto || ""), false, "não enviada: número da SoFIA em aquecimento", fila.atividade); } catch {}
  }
  log(`cobrança: ${r.descartar.length} item(ns) não enviado(s) — número em aquecimento (o robô repõe na fila depois)${r.guardar.length ? `; ${r.guardar.length} aviso(s) de app reativado guardado(s) para depois` : ""}.`);
}

// ── Agendamento MANUAL pelo painel (atendente) ──────────────────────────────
// O painel enfileira pedidos em sofia-agendar-inbox.jsonl; aqui agendamos no EVO
// (mesma rota da SoFIA) e gravamos o resultado por id em sofia-agendar-result.json,
// que o painel consulta. Registra também um marcador na conversa.
const AGENDAR_INBOX = path.join(DIR, "sofia-agendar-inbox.jsonl");
const AGENDAR_RESULT = path.join(DIR, "sofia-agendar-result.json");
let processandoAgendar = false;
function lerAgendarResult(): Record<string, any> { try { const o = JSON.parse(fs.readFileSync(AGENDAR_RESULT, "utf8")); return (o && typeof o === "object") ? o : {}; } catch { return {}; } }
function gravarAgendarResult(novos: Record<string, any>) { travaArquivo.comTrava(AGENDAR_RESULT, () => _gravarAgendarResult(novos)); }
function _gravarAgendarResult(novos: Record<string, any>) {
  // Junta com o que está no arquivo AGORA: o painel de cada loja grava aqui enquanto a SoFIA
  // agenda (o lote leva segundos) — gravar a foto lida no começo apagava esses resultados.
  const mapa = lerAgendarResult();
  for (const k of Object.keys(novos || {})) if ((novos[k]?.em || 0) > (mapa[k]?.em || 0)) mapa[k] = novos[k]; // o mais novo vale (reenvio com o mesmo id)
  // Mantém só os ~200 mais recentes para o arquivo não crescer.
  const ids = Object.keys(mapa).sort((a, b) => (mapa[a]?.em || 0) - (mapa[b]?.em || 0));
  while (ids.length > 200) { delete mapa[ids.shift() as string]; }
  try { const tmp = AGENDAR_RESULT + "." + process.pid + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(mapa), "utf8"); fs.renameSync(tmp, AGENDAR_RESULT); } catch {} // atômica: os painéis das lojas também gravam aqui (SOF-21)
}
async function processarAgendarInbox() {
  if (processandoAgendar) return;
  let tam = 0; try { tam = fs.statSync(AGENDAR_INBOX).size; } catch { return; }
  if (!tam) return;
  processandoAgendar = true;
  const tmp = AGENDAR_INBOX + "." + process.pid + "." + Date.now() + ".proc";
  let linhas: string[] = [];
  try { fs.renameSync(AGENDAR_INBOX, tmp); linhas = fs.readFileSync(tmp, "utf8").split("\n").map((l) => l.trim()).filter(Boolean); fs.rmSync(tmp, { force: true }); }
  catch (e: any) { log("erro lendo agendar-inbox: " + (e?.message || e)); processandoAgendar = false; return; }
  const mapa = lerAgendarResult();
  for (const linha of linhas) {
    let op: any; try { op = JSON.parse(linha); } catch { continue; }
    const id = String(op?.id || "");
    const chave = String(op?.chave || "");
    const telefone = String(op?.telefone || chave).replace(/\D/g, "");
    if (!id) continue;
    try {
      // acao_duplicado (mesma/outra pessoa) e tipo ("circuito") vêm do painel — repassa
      // tudo, igual ao processador do painel (os dois leem esta mesma fila).
      const r: any = await agendarManual(telefone, String(op?.nome || ""), String(op?.email || ""), String(op?.when || ""), String(op?.origem || ""),
        { acao_duplicado: String(op?.acaoDuplicado || ""), tipo: op?.tipo === "circuito" ? "circuito" : "", nascimento: String(op?.nascimento || ""), unidade: String(op?.unidade || "") }); // unidade: a loja do painel que pediu (SOF-21)
      mapa[id] = { ...r, em: Date.now() };
      if (r && r.ok) {
        const por = String(op?.por || "").trim();
        registrarInbox(chave || telefone, telefone, "", "humano", "📅 Aula experimental agendada no EVO — " + String(r.when || op?.when || ""), undefined, por);
        log(`agendamento manual OK (${por || "painel"}): ${op?.nome} em ${r.when}`);
      } else {
        log(`agendamento manual falhou: ${JSON.stringify(r).slice(0, 160)}`);
      }
    } catch (e: any) {
      mapa[id] = { erro: true, detalhe: e?.message || String(e), em: Date.now() };
      log("agendamento manual erro: " + (e?.message || e));
    }
  }
  gravarAgendarResult(mapa);
  processandoAgendar = false;
}
setInterval(() => { processarAgendarInbox().catch(() => {}); }, 1200);

setInterval(() => { try { varrerSessoes(); } catch {} }, 60 * 1000); // encerra + resume sessões paradas

// Fotos que você anexou nas respostas ficam em humano-fotos/ para o painel exibir
// na bolha. O inbox só guarda ~7 dias, então apagamos as fotos mais antigas que a
// retenção do inbox para o diretório não crescer sem fim. Best-effort.
const HUMANO_FOTOS_DIR = path.join(DIR, "humano-fotos");
function limparFotosAntigas() {
  try {
    if (!fs.existsSync(HUMANO_FOTOS_DIR)) return;
    const corte = Date.now() - retencaoMs() - 24 * 3600 * 1000; // 1 dia de folga
    for (const nome of fs.readdirSync(HUMANO_FOTOS_DIR)) {
      const p = path.join(HUMANO_FOTOS_DIR, nome);
      try { if (fs.statSync(p).mtimeMs < corte) fs.rmSync(p, { force: true }); } catch {}
    }
  } catch {}
}
setInterval(limparFotosAntigas, 6 * 3600 * 1000); // a cada 6 h
setTimeout(limparFotosAntigas, 30000);            // uma vez no boot

// ── Avisos internos (painel → um número seu) ────────────────────────────────
//    O painel enfileira em sofia-avisos.jsonl {numero, texto, em, sobre?, tag?, motivo?}
//    quando uma automação de tag dispara (ex.: aluna agendou aula experimental) e
//    a SoFIA, quando uma aluna precisa da recepção. Aqui entregamos por WhatsApp ao
//    número configurado — SEM virar conversa (é recado de sistema, não atendimento:
//    como conversa, entraria nas automações e no follow-up). O resultado vai para o
//    Log do painel e, com `sobre`, vira uma marca na conversa da aluna.
const AVISOS_FILE = path.join(DIR, "sofia-avisos.jsonl");
// Conversa da lead pelo telefone (a chave do inbox pode estar com/sem 55 ou 9º dígito).
function conversaPorTel(tel: string): InboxConversa | undefined {
  const d = String(tel || "").replace(/\D/g, "");
  if (!d) return undefined;
  const direta = inbox.get(d) || inbox.get("55" + d);
  if (direta) return direta;
  const fim = d.slice(-8);
  let melhor: InboxConversa | undefined;
  for (const [k, c] of inbox) {
    const bate = k.replace(/\D/g, "").slice(-8) === fim || String(c.jid || "").split("@")[0].replace(/\D/g, "").slice(-8) === fim;
    if (bate && (!melhor || c.ultimaEm > melhor.ultimaEm)) melhor = c;
  }
  return melhor;
}
// "💬 O que ela contou" para o aviso de agendamento: últimas mensagens (14 dias) da
// conversa; só quando a lead escreveu algo de fato. "" quando não há nada útil.
type Ficha = { campos: Record<string, string>; linhas: string[] };
const fichaCache = new Map<string, { em: number; f: Ficha }>(); // aviso + pedido do mesmo agendamento → 1 chamada
async function obterFicha(tel: string): Promise<Ficha> {
  const k = String(tel).replace(/\D/g, "").slice(-8);
  const cache = fichaCache.get(k);
  if (cache && Date.now() - cache.em < 10 * 60000) return cache.f;
  const f = await montarFicha(tel);
  fichaCache.set(k, { em: Date.now(), f });
  return f;
}
async function montarFicha(tel: string): Promise<Ficha> {
  const vazio: Ficha = { campos: {}, linhas: [] };
  const c = conversaPorTel(tel);
  if (!c) return vazio;
  const desde = Date.now() - 14 * 86400000;
  const msgs = c.msgs.filter((m) => m.em >= desde).slice(-80);
  if (msgs.filter((m) => m.autor === "aluna" && String(m.texto || "").trim().length > 3).length < 2) return vazio;
  return fichaDaLead(msgs.map((m) => ({ autor: m.autor, texto: String(m.texto || "") })));
}
const textoFicha = (f: Ficha) => f.linhas.length ? `\n\n💬 *O que ela contou:*\n${f.linhas.join("\n")}` : "";
async function fichaParaAviso(tel: string): Promise<string> { return textoFicha(await obterFicha(tel)); }

// Fichas guardadas (30 dias) para o RESUMO DO DIA: na véspera da aula, o robô
// mostra o que a lead contou embaixo do nome dela em "Experimentais de amanhã".
//   sofia-fichas.json → { últimos8: { nome, quando, campos, em } }
// O painel pede a ficha de TODO agendamento (sofia-fichas-pedidos.jsonl), com ou
// sem número de aviso configurado; o aviso usa a mesma ficha (cache).
const FICHAS_FILE = path.join(DIR, "sofia-fichas.json");
const FICHAS_PEDIDOS = path.join(DIR, "sofia-fichas-pedidos.jsonl");
function salvarFicha(tel: string, nome: string, quando: string, f: Ficha) {
  if (!Object.keys(f.campos).length) return;
  let mapa: Record<string, any> = {};
  try { mapa = JSON.parse(fs.readFileSync(FICHAS_FILE, "utf8")) || {}; } catch {}
  const corte = Date.now() - 30 * 86400000;
  for (const k of Object.keys(mapa)) if (!mapa[k] || (mapa[k].em || 0) < corte) delete mapa[k];
  mapa[String(tel).replace(/\D/g, "").slice(-8)] = { nome: String(nome || ""), quando: String(quando || ""), campos: f.campos, em: Date.now() };
  try { fs.writeFileSync(FICHAS_FILE + ".tmp", JSON.stringify(mapa)); fs.renameSync(FICHAS_FILE + ".tmp", FICHAS_FILE); } catch {}
}
let processandoFichas = false;
async function processarPedidosFicha() {
  if (processandoFichas) return;
  let tam = 0; try { tam = fs.statSync(FICHAS_PEDIDOS).size; } catch { return; }
  if (!tam) return;
  processandoFichas = true;
  const tmp = FICHAS_PEDIDOS + "." + process.pid + "." + Date.now() + ".proc";
  let linhas: string[] = [];
  try { fs.renameSync(FICHAS_PEDIDOS, tmp); linhas = fs.readFileSync(tmp, "utf8").split("\n").map((l) => l.trim()).filter(Boolean); fs.rmSync(tmp, { force: true }); }
  catch { processandoFichas = false; return; }
  for (const l of linhas) {
    let ent: any = null; try { ent = JSON.parse(l); } catch { continue; }
    const tel = String(ent?.telefone || "").replace(/\D/g, "");
    if (!tel) continue;
    try { salvarFicha(tel, String(ent?.nome || ""), String(ent?.quando || ""), await obterFicha(tel)); } catch { /* best-effort */ }
  }
  processandoFichas = false;
}
setInterval(() => { processarPedidosFicha().catch(() => { processandoFichas = false; }); }, 3000);
let processandoAvisos = false;
async function processarAvisos() {
  if (processandoAvisos || !pronta) return;
  let tam = 0; try { tam = fs.statSync(AVISOS_FILE).size; } catch { return; }
  if (!tam) return;
  processandoAvisos = true;
  const tmp = AVISOS_FILE + "." + process.pid + "." + Date.now() + ".proc";
  let linhas: string[] = [];
  try { fs.renameSync(AVISOS_FILE, tmp); linhas = fs.readFileSync(tmp, "utf8").split("\n").map((l) => l.trim()).filter(Boolean); fs.rmSync(tmp, { force: true }); }
  catch { processandoAvisos = false; return; }
  for (const l of linhas) {
    let ent: any = null; try { ent = JSON.parse(l); } catch { continue; }
    const numero = String(ent?.numero || "").replace(/\D/g, "");
    let texto = String(ent?.texto || "");
    if (!numero || !texto) continue;
    const extra = { sobre: String(ent?.sobre || "").replace(/\D/g, ""), tag: String(ent?.tag || ""), motivo: String(ent?.motivo || "") };
    // Agendamento com conversa na SoFIA → acrescenta a ficha da lead (o que ela contou).
    if (extra.motivo === "agendou" && extra.sobre && String(ent?.canal || "") !== "express") {
      try { texto += await fichaParaAviso(extra.sobre); } catch { /* aviso sai sem a ficha */ }
    }
    try {
      const alvo = await resolverIdEnvio(numero); await enviar(alvo, texto); log(`aviso enviado para ${numero}.`);
      registrarAtividadeSofia("Aviso para a recepção", numero, texto, true, "", extra);
    } catch (e: any) {
      log(`falha ao enviar aviso para ${numero}: ${e?.message || e}`);
      registrarAtividadeSofia("Aviso para a recepção", numero, texto, false, e?.message || String(e), extra);
    }
  }
  processandoAvisos = false;
}
setInterval(() => { processarAvisos().catch(() => {}); }, 2000);

// ── Simulador (painel → "Testar a SoFIA"): o painel enfileira {id, sessao, texto,
//    prompt?} em sofia-simulador.jsonl; aqui a SoFIA responde SEM enviar nada (veja
//    simularResposta) e grava o resultado em sofia-simulador-res.json (últimos 40).
//    Funciona mesmo com a SoFIA pausada ou o WhatsApp desconectado.
const SIM_IN = path.join(DIR, "sofia-simulador.jsonl");
const SIM_RES = path.join(DIR, "sofia-simulador-res.json");
let processandoSim = false;
function gravarSimRes(id: string, o: any) {
  let mapa: Record<string, any> = {};
  try { mapa = JSON.parse(fs.readFileSync(SIM_RES, "utf8")) || {}; } catch {}
  mapa[id] = { ...o, em: Date.now() };
  const ids = Object.keys(mapa).sort((a, b) => (mapa[a].em || 0) - (mapa[b].em || 0));
  for (const k of ids.slice(0, Math.max(0, ids.length - 40))) delete mapa[k];
  try { fs.writeFileSync(SIM_RES + ".tmp", JSON.stringify(mapa)); fs.renameSync(SIM_RES + ".tmp", SIM_RES); } catch {}
}
async function processarSimulador() {
  if (processandoSim) return;
  let tam = 0; try { tam = fs.statSync(SIM_IN).size; } catch { return; }
  if (!tam) return;
  processandoSim = true;
  const tmp = SIM_IN + "." + process.pid + "." + Date.now() + ".proc";
  let linhas: string[] = [];
  try { fs.renameSync(SIM_IN, tmp); linhas = fs.readFileSync(tmp, "utf8").split("\n").map((l) => l.trim()).filter(Boolean); fs.rmSync(tmp, { force: true }); }
  catch { processandoSim = false; return; }
  for (const l of linhas) {
    let ent: any = null; try { ent = JSON.parse(l); } catch { continue; }
    const id = String(ent?.id || ""), sessao = String(ent?.sessao || ""), texto = String(ent?.texto || "").trim();
    if (!id || !sessao || !texto) continue;
    if (Date.now() - Number(ent?.em || 0) > 5 * 60000) { gravarSimRes(id, { erro: "pedido expirou" }); continue; }
    try {
      const r = await simularResposta(sessao, texto, typeof ent?.prompt === "string" ? ent.prompt : undefined);
      gravarSimRes(id, { resposta: r.resposta, ferramentas: r.ferramentas });
      log(`simulador: respondeu o teste ${id}.`);
    } catch (e: any) {
      gravarSimRes(id, { erro: e?.message || String(e) });
    }
  }
  processandoSim = false;
}
setInterval(() => { processarSimulador().catch(() => { processandoSim = false; }); }, 1500);

// ── Follow-up: o painel decide QUEM precisa (esfriou sem agendar) e enfileira
//    {tel, instrucao} em sofia-followup.jsonl; aqui a Sofia GERA a mensagem com IA
//    (usando as últimas mensagens da conversa) e ENVIA. Uma por pedido.
const FOLLOWUP_FILE = path.join(DIR, "sofia-followup.jsonl");
let processandoFollowup = false;
async function processarFollowups() {
  if (processandoFollowup || !pronta) return;
  let tam = 0; try { tam = fs.statSync(FOLLOWUP_FILE).size; } catch { return; }
  if (!tam) return;
  const travaFup = bloqueioEnvioAtivo("follow-up"); // SOF-12
  if (travaFup === "acabou-de-conectar") return; // espera uns minutos
  if (travaFup === "aquecimento") { // não sai e não acumula (sairia tudo junto no fim do aquecimento)
    try {
      const tmpA = FOLLOWUP_FILE + "." + Date.now() + ".aquec";
      fs.renameSync(FOLLOWUP_FILE, tmpA);
      const linhasA = fs.readFileSync(tmpA, "utf8").split("\n").filter((l) => l.trim());
      // anota ANTES de apagar: o painel mostra quem ficou sem follow-up (SoFIA → Configuração)
      let n = 0; try { n = aquecimento.anotarFollowups(DIR, linhasA); } catch (e: any) { log("não consegui anotar os follow-ups do aquecimento: " + (e?.message || e)); }
      fs.rmSync(tmpA, { force: true });
      if (linhasA.length) log(`follow-up: ${linhasA.length} não enviado(s) — número em aquecimento${n ? " (anotado(s) no painel: SoFIA → Configuração)" : ""}.`);
    } catch {}
    return;
  }
  processandoFollowup = true;
  const tmp = FOLLOWUP_FILE + "." + process.pid + "." + Date.now() + ".proc";
  let linhas: string[] = [];
  try { fs.renameSync(FOLLOWUP_FILE, tmp); linhas = fs.readFileSync(tmp, "utf8").split("\n").map((l) => l.trim()).filter(Boolean); fs.rmSync(tmp, { force: true }); }
  catch { processandoFollowup = false; return; }
  for (const l of linhas) {
    let ent: any = null; try { ent = JSON.parse(l); } catch { continue; }
    const tel = String(ent?.tel || "").trim();
    if (!tel) continue;
    // Trava de segurança: nunca faz follow-up de bloqueado nem de quem está sob
    // controle humano (o painel já filtra, mas conferimos de novo aqui).
    if (estaBloqueado(tel)) { log(`follow-up de bloqueado (${tel}) — ignorado.`); continue; }
    // Não reengaja quem já disse que não quer: contato com a tag "Sem interesse"
    // (ex.: "FX - 0. Sem interesse") fica de fora do follow-up. Vale só aqui, no
    // reengajamento automático — se ela mesma voltar a escrever, a SoFIA responde
    // normalmente (isto NÃO entra no deveResponder).
    if (temTagSemInteresse(tel)) { log(`follow-up de ${tel} pulado — contato marcado "sem interesse".`); continue; }
    // Respeita o "Pausar SoFIA" (estado global), o controle humano e o handoff
    // (você respondeu pelo celular): nada de follow-up automático nesses casos.
    if (!deveResponder(tel)) { log(`follow-up de ${tel} pulado — SoFIA pausada/controle humano/handoff.`); continue; }
    // Blindagem do cadeado: o painel já pula conversa encerrada à mão ao enfileirar,
    // mas entre enfileirar e enviar (segundos) você pode ter encerrado. Reconfere
    // AQUI, na hora do envio, medindo pela última msg DA ALUNA (a despedida da
    // própria SoFIA não reabre). Conversa fechada → não incomoda.
    {
      const dTel = tel.replace(/\D/g, "");
      const conv = inbox.get(tel) || (dTel ? inbox.get(dTel) : undefined);
      let ultAluna = 0;
      if (conv) for (const m of conv.msgs) if (m.autor === "aluna" && m.em > ultAluna) ultAluna = m.em;
      const enc = lerEncerradas();
      let encEm = _encEm(enc[tel]) || (dTel ? _encEm(enc[dTel]) : 0);
      if (!encEm && dTel) { const a8 = dTel.slice(-8); for (const k of Object.keys(enc)) { if (String(k).replace(/\D/g, "").slice(-8) === a8) { const e2 = _encEm(enc[k]); if (e2 > encEm) encEm = e2; } } }
      if (encEm && encEm >= ultAluna) { log(`follow-up de ${tel} pulado — conversa encerrada à mão (cadeado).`); continue; }
    }
    enfileirar(async () => {
      try {
        // Contexto: as últimas mensagens dessa conversa no inbox.
        const c = inbox.get(tel);
        const linhasConv = c ? c.msgs.slice(-14).map((m) => ({ autor: m.autor, texto: m.texto, tipo: m.tipo })) : [];
        const nomeLead = (c && c.nome) || primeiroNomeDoContato(tel); // sem nome no WhatsApp: o dos Contatos do painel
        const msg = (await gerarFollowup(linhasConv, String(ent?.instrucao || ""), { nome: nomeLead })).trim();
        if (!msg) { log(`follow-up de ${tel}: IA não gerou mensagem — pulado.`); return; }
        // A IA leu a conversa e viu que a lead encerrou (recusou, adiou, se despediu…):
        // não manda nada. Fica registrado no Log (aba WhatsApp → Log) com o motivo.
        const pular = /^[\s*_]*PULAR\b\s*:?\s*([\s\S]*)$/i.exec(msg);
        if (pular) {
          const motivo = String(pular[1] || "").replace(/^[\s*_:–-]+/, "").replace(/\s+/g, " ").trim().slice(0, 140) || "a conversa foi encerrada pela lead";
          log(`follow-up de ${tel} pulado — a SoFIA leu a conversa: ${motivo}`);
          try { registrarAtividadeSofia("Follow-up (não enviado)", tel, "Não enviado — " + motivo, true, "", { pulado: true }); } catch {}
          return;
        }
        const alvo = await resolverIdEnvio(tel);
        registrarNaMemoria(tel, "sofia", msg, "follow-up");
        registrarInbox(tel, alvo, "", "sofia", msg, undefined, undefined, "followup");
        await enviar(alvo, msg);
        log(`follow-up enviado para ${tel}.`);
      } catch (e: any) { log(`falha no follow-up de ${tel}: ${e?.message || e}`); }
    });
  }
  processandoFollowup = false;
}
setInterval(() => { processarFollowups().catch(() => {}); }, 3000);

// ── Ponte de comando painel → Sofia ─────────────────────────────────────────
// O painel grava sofia-comando.json para pedir ações que só dá para fazer aqui.
// Hoje: "logout" (desconectar o WhatsApp da Sofia). Lemos, executamos e apagamos.
const COMANDO_FILE = path.join(DIR, "sofia-comando.json");
// Um comando é uma ordem para o processo que está RODANDO — nunca uma tarefa
// em fila. Se o listener estava fora do ar quando o painel gravou (ou caiu antes
// de consumir), o arquivo ficava no disco e era executado no PRÓXIMO boot. Com
// "logout" isso desvinculava o WhatsApp sozinho logo depois de um pm2 restart:
// o aparelho sumia de "Dispositivos conectados" e o painel voltava a pedir QR,
// sem ninguém ter clicado em Desconectar. Duas travas agora:
//   • no boot, joga fora qualquer comando que já estivesse lá;
//   • em regime, ignora comando com mais de COMANDO_VALIDADE_MS.
const COMANDO_VALIDADE_MS = 90000;
try {
  const pendente = JSON.parse(fs.readFileSync(COMANDO_FILE, "utf8"));
  fs.unlinkSync(COMANDO_FILE);
  log(`comando "${pendente && pendente.cmd}" estava parado no disco desde antes deste boot — descartado (não executo comando velho).`);
} catch {}

setInterval(async () => {
  let cmd: any = null;
  try { cmd = JSON.parse(fs.readFileSync(COMANDO_FILE, "utf8")); } catch { return; } // sem comando
  try { fs.unlinkSync(COMANDO_FILE); } catch {} // consome uma vez só
  const idade = Date.now() - (+(cmd && cmd.em) || 0);
  if (idade > COMANDO_VALIDADE_MS) {
    log(`comando "${cmd && cmd.cmd}" com ${Math.round(idade / 1000)}s de idade — descartado (vale por ${COMANDO_VALIDADE_MS / 1000}s). Clique de novo no painel se ainda quiser.`);
    return;
  }
  if (cmd && cmd.cmd === "diag-chat") { void diagChat(String(cmd.tel || "")); return; }
  if (cmd && cmd.cmd === "importar-historico") {
    log("📥 comando do painel: importar histórico do WhatsApp…");
    importarHistorico(parseInt(cmd.porChat, 10) || INBOX_MAX_MSGS); // async, não bloqueia
    return;
  }
  // Conectar por CÓDIGO (sem QR): o painel manda o número; passamos a pedir o código
  // de pareamento em vez do QR. O código sai no próximo evento "qr" (~20s), que roda
  // enquanto a sessão está desconectada. (Botão "Gerar código" na aba 🤖 Sofia.)
  if (cmd && cmd.cmd === "parear") {
    const num = String(cmd.numero || "").replace(/\D/g, "");
    if (!num) { log("comando 'parear' sem número — ignorado."); return; }
    // Conectada: pedir código pode DESFAZER o vínculo atual. Não mexe.
    if (pronta) { log(`comando 'parear' ignorado — a SoFIA já está conectada (pedir código agora poderia desconectá-la).`); return; }
    try { fs.writeFileSync(PAREAR_FILE, JSON.stringify({ numero: num, em: Date.now() })); } catch {}
    log(`🔢 comando do painel: conectar por CÓDIGO (número ${num}) — reiniciando a SoFIA no modo código; o código aparece no painel em ~30s.`);
    setStatus("iniciando", "", "", "Preparando o código de conexão… aparece aqui em ~30 segundos.");
    setTimeout(() => process.exit(0), 800); // pm2 sobe de novo já no modo código
    return;
  }
  // Voltar ao QR (cancelar o modo código).
  if (cmd && cmd.cmd === "qr") {
    try { fs.rmSync(PAREAR_FILE, { force: true }); } catch {}
    modoPareamento = false; codigoPareamento = ""; codigoEm = 0;
    log("comando do painel: voltar ao QR (cancelar o código).");
    if (PAIR_BOOT && !pronta) setTimeout(() => process.exit(0), 800); // sai do modo código: reinicia no QR
    return;
  }
  if (!cmd || cmd.cmd !== "logout") return;
  log("🔌 comando do painel: DESCONECTAR (logout). Encerrando a sessão da Sofia…");
  setStatus("desconectado");
  try { await client.logout(); log("sessão da Sofia desvinculada (logout)."); }
  catch (e: any) { log("logout falhou (" + (e?.message || e) + ") — reinicio mesmo assim."); }
  // Mesmo que o logout falhe (ex.: já estava desvinculada), a pasta de login não
  // serve mais: marca para apagar no boot, senão o processo trava em "iniciando".
  pedirLimpezaDoLogin("Desconectar pedido no painel");
  // Sai para o PM2 reiniciar: sem a sessão salva, sobe um QR novo no painel.
  setTimeout(() => process.exit(0), 500);
}, 4000);

// ══════════════════════════════════════════════════════════════════════════
// CAMPANHAS (envio em massa por tag, pela SoFIA) — limites definidos no painel
// O painel grava pedidos em campanhas-inbox.jsonl (criar/controle/excluir) e a
// LISTA de destinatários (o painel resolve a tag → telefones). Aqui geramos as
// variações do texto (IA) e enviamos com delays aleatórios, respeitando teto/dia
// e janela de horário. O estado vai para campanhas.json (o painel só lê).
// ══════════════════════════════════════════════════════════════════════════
type CampDest = { tel: string; nome?: string };
type Campanha = {
  id: string; nome: string; tag: string; textoBase: string; variacoes: string[];
  limiteDia: number; delayMinSeg: number; delayMaxSeg: number; janelaIni: string; janelaFim: string;
  dataInicio: string; // YYYY-MM-DD (não envia antes deste dia)
  dataFim?: string; // YYYY-MM-DD opcional: depois deste dia a campanha encerra, mesmo com fila
  fimPorData?: boolean; // encerrada pela data de fim (sobrou gente na fila)
  dias?: number[]; // dias da semana permitidos (0=Dom … 6=Sáb); vazio/ausente = todos
  fotoArquivo?: string; // caminho da imagem a enviar junto (opcional)
  status: "gerando" | "pronta" | "enviando" | "pausada" | "concluida" | "cancelada";
  pendentes: CampDest[]; enviados: { tel: string; nome?: string; em: number }[]; falhas: { tel: string; erro: string; em: number }[];
  enviadosHoje: number; diaRef: string; proxEnvioEm: number; criadoEm: number; atualizadoEm: number;
  falhasSeguidas?: number; // falhas consecutivas — se estourar, pausa sozinha e alerta
  rajadaRestante?: number; // "enviar agora": nº de envios a disparar JÁ, ignorando teto/janela (mantém o espaçamento)
};
const CAMP_MAX_FALHAS_SEGUIDAS = parseInt(process.env.SOFIA_CAMP_MAX_FALHAS || "5", 10);
const CAMP_FILE = path.join(DIR, "campanhas.json");
const CAMP_INBOX = path.join(DIR, "campanhas-inbox.jsonl");
// Rascunhos de campanha gerados a partir de uma instrução (painel → SoFIA). Mapa
// { <id>: { texto, em } }; o painel escreve o pedido no inbox e lê o resultado
// daqui. Guardamos só os mais recentes para não crescer sem fim.
const CAMP_RASCUNHOS = path.join(DIR, "campanha-rascunhos.json");
type RascunhoVal = { em: number; texto?: string; variacoes?: string[] };
function escreverRascunho(id: string, payload: { texto?: string; variacoes?: string[] }) {
  let m: Record<string, RascunhoVal> = {};
  try { const o = JSON.parse(fs.readFileSync(CAMP_RASCUNHOS, "utf8")); if (o && typeof o === "object") m = o; } catch {}
  m[id] = { ...payload, em: Date.now() };
  const recentes = Object.keys(m).sort((a, b) => (m[b].em - m[a].em)).slice(0, 20);
  const novo: Record<string, RascunhoVal> = {};
  for (const k of recentes) novo[k] = m[k];
  try { gravarInteiro(CAMP_RASCUNHOS, JSON.stringify(novo)); } catch {}
}
let campanhas: Campanha[] = [];
let campSalvarTimer: ReturnType<typeof setTimeout> | null = null;
function carregarCampanhas() {
  try { const o = JSON.parse(fs.readFileSync(CAMP_FILE, "utf8")); if (Array.isArray(o)) campanhas = o; } catch {}
  // Retoma sozinha o que estava "enviando" antes do restart — campanhas longas
  // atravessam vários restarts (deploy, reboot, watchdog) e não podem parar sem
  // avisar. O runner só envia aos "pendentes" e os remove conforme envia (gravado
  // logo após cada envio), então o pior caso é reenviar 1 mensagem se o processo
  // cair no exato momento de um envio — risco pequeno perto de a campanha travar.
  for (const c of campanhas) {
    if (c.status === "enviando") {
      if (!c.pendentes || !c.pendentes.length) c.status = "concluida";
      else c.proxEnvioEm = 0; // libera o próximo tick (ainda respeita janela/teto/delay)
    }
  }
}
function salvarCampanhas() { try { gravarInteiro(CAMP_FILE, JSON.stringify(campanhas)); } catch {} }
function agendarSalvarCampanhas() { if (campSalvarTimer) return; campSalvarTimer = setTimeout(() => { campSalvarTimer = null; salvarCampanhas(); }, 800); }
function hojeSP(): string { return new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }); }
// Dia da semana atual no fuso de São Paulo (0=Dom … 6=Sáb).
function diaSemanaSP(): number {
  const wd = new Date().toLocaleDateString("en-US", { timeZone: "America/Sao_Paulo", weekday: "short" });
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return wd in map ? map[wd] : new Date().getDay();
}
// A campanha pode enviar HOJE? (vazio/ausente/7 dias = todos os dias)
function diaPermitido(c: Campanha): boolean {
  const d = c.dias;
  if (!d || !d.length || d.length >= 7) return true;
  return d.indexOf(diaSemanaSP()) >= 0;
}
function agoraHHMM(): string { return new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hour12: false }); }
function dentroJanela(ini: string, fim: string): boolean {
  const a = agoraHHMM();
  if (!ini || !fim) return true;
  return a >= ini && a <= fim; // janela simples no mesmo dia
}
function aleatorio(min: number, max: number) { return min + Math.floor(Math.random() * Math.max(0, max - min + 1)); }

// Consome os pedidos do painel (criar/controle/excluir).
let processandoCampInbox = false;
async function processarCampInbox() {
  if (processandoCampInbox) return;
  let tam = 0; try { tam = fs.statSync(CAMP_INBOX).size; } catch { return; }
  if (!tam) return;
  processandoCampInbox = true;
  const tmp = CAMP_INBOX + "." + process.pid + "." + Date.now() + ".proc";
  let linhas: string[] = [];
  try { fs.renameSync(CAMP_INBOX, tmp); linhas = fs.readFileSync(tmp, "utf8").split("\n").map((l) => l.trim()).filter(Boolean); fs.rmSync(tmp, { force: true }); }
  catch (e: any) { log("erro lendo campanhas-inbox: " + (e?.message || e)); processandoCampInbox = false; return; }
  for (const linha of linhas) {
    let op: any; try { op = JSON.parse(linha); } catch { continue; }
    try {
      if (op.op === "criar" && op.campanha) {
        const p = op.campanha;
        const dests: CampDest[] = Array.isArray(p.destinatarios) ? p.destinatarios.filter((d: any) => d && d.tel) : [];
        // Variações já revisadas/editadas no painel? Usa elas e já fica "pronta".
        // Senão, cria como "gerando" e a IA gera as variações aqui (comportamento antigo).
        const preVars: string[] = Array.isArray(p.variacoes) ? p.variacoes.map((s: any) => String(s || "").trim()).filter(Boolean) : [];
        const camp: Campanha = {
          id: String(p.id || Date.now()), nome: String(p.nome || "Campanha"), tag: String(p.tag || ""),
          textoBase: String(p.textoBase || ""), variacoes: preVars,
          limiteDia: Math.max(1, parseInt(p.limiteDia, 10) || 40),
          delayMinSeg: Math.max(1, parseInt(p.delayMinSeg, 10) || 120),
          delayMaxSeg: Math.max(1, parseInt(p.delayMaxSeg, 10) || 180),
          janelaIni: String(p.janelaIni || "09:00"), janelaFim: String(p.janelaFim || "20:00"),
          dataInicio: String(p.dataInicio || hojeSP()),
          dataFim: /^\d{4}-\d{2}-\d{2}$/.test(String(p.dataFim || "")) ? String(p.dataFim) : "",
          dias: Array.isArray(p.dias) ? p.dias.map((x: any) => Number(x)).filter((x: number) => x >= 0 && x <= 6) : [],
          fotoArquivo: p.fotoArquivo ? String(p.fotoArquivo) : "",
          status: preVars.length ? "pronta" : "gerando", pendentes: dests, enviados: [], falhas: [],
          enviadosHoje: 0, diaRef: hojeSP(), proxEnvioEm: 0, criadoEm: Date.now(), atualizadoEm: Date.now(),
        };
        if (camp.delayMaxSeg < camp.delayMinSeg) camp.delayMaxSeg = camp.delayMinSeg;
        campanhas.unshift(camp);
        agendarSalvarCampanhas();
        if (preVars.length) {
          log(`campanha "${camp.nome}" criada com ${preVars.length} variações do painel (pronta).`);
        } else {
          log(`campanha "${camp.nome}" criada (${dests.length} destinatários) — gerando variações…`);
          gerarVariacoes(camp.textoBase, 10).then((vs) => {
            camp.variacoes = vs.length ? vs : [camp.textoBase];
            camp.status = "pronta"; camp.atualizadoEm = Date.now(); agendarSalvarCampanhas();
            log(`campanha "${camp.nome}": ${camp.variacoes.length} variações prontas.`);
          }).catch(() => { camp.variacoes = [camp.textoBase]; camp.status = "pronta"; agendarSalvarCampanhas(); });
        }
      } else if (op.op === "controle" && op.id) {
        const c = campanhas.find((x) => x.id === String(op.id));
        if (c) {
          if (op.acao === "iniciar" && (c.status === "pronta" || c.status === "pausada") && c.pendentes.length) { c.status = "enviando"; c.proxEnvioEm = 0; }
          else if (op.acao === "pausar" && c.status === "enviando") c.status = "pausada";
          else if (op.acao === "cancelar") { c.status = "cancelada"; c.pendentes = []; }
          c.atualizadoEm = Date.now(); agendarSalvarCampanhas();
        }
      } else if (op.op === "excluir" && op.id) {
        campanhas = campanhas.filter((x) => x.id !== String(op.id)); agendarSalvarCampanhas();
      } else if (op.op === "remover-fila" && op.id && op.tel) {
        // Remove UM número da fila (pendentes): não vai receber a campanha.
        const c = campanhas.find((x) => x.id === String(op.id));
        if (c) {
          const alvo8 = soDigitos(op.tel).slice(-8);
          const antes = (c.pendentes || []).length;
          c.pendentes = (c.pendentes || []).filter((d: any) => soDigitos(d.tel).slice(-8) !== alvo8);
          if (c.pendentes.length !== antes) {
            if (!c.pendentes.length && c.status === "enviando") c.status = "concluida";
            c.atualizadoEm = Date.now(); agendarSalvarCampanhas();
            log(`campanha "${c.nome}": ${op.tel} removido da fila (manual).`);
          }
        }
      } else if (op.op === "ritmo" && op.id) {
        // Ajusta o ritmo/limites de uma campanha JÁ criada (delay, teto/dia, janela).
        const c = campanhas.find((x) => x.id === String(op.id));
        if (c) {
          const iMin = parseInt(String(op.delayMinSeg), 10); if (Number.isFinite(iMin) && iMin > 0) c.delayMinSeg = Math.min(3600, iMin);
          const iMax = parseInt(String(op.delayMaxSeg), 10); if (Number.isFinite(iMax) && iMax > 0) c.delayMaxSeg = Math.min(3600, Math.max(c.delayMinSeg, iMax));
          const iLim = parseInt(String(op.limiteDia), 10); if (Number.isFinite(iLim) && iLim > 0) c.limiteDia = Math.min(1000, iLim);
          if (op.janelaIni && /^\d{2}:\d{2}$/.test(String(op.janelaIni))) c.janelaIni = String(op.janelaIni);
          if (op.janelaFim && /^\d{2}:\d{2}$/.test(String(op.janelaFim))) c.janelaFim = String(op.janelaFim);
          // Data de fim: "" apaga (envia até acabar a fila); AAAA-MM-DD define. Se a
          // campanha tinha encerrado pela data e a nova data ainda não passou, volta
          // para "pausada" — é só clicar em Iniciar para continuar.
          if (op.dataFim !== undefined) {
            const df = String(op.dataFim || "");
            c.dataFim = /^\d{4}-\d{2}-\d{2}$/.test(df) ? df : "";
            if (c.fimPorData && c.pendentes.length && (!c.dataFim || c.dataFim >= hojeSP())) { c.status = "pausada"; c.fimPorData = false; }
          }
          c.atualizadoEm = Date.now(); agendarSalvarCampanhas();
          log(`campanha "${c.nome}": ritmo atualizado — ${c.delayMinSeg}-${c.delayMaxSeg}s, teto ${c.limiteDia}/dia, janela ${c.janelaIni}-${c.janelaFim}.`);
        }
      } else if (op.op === "rajada" && op.id) {
        // "Enviar agora": dispara N mensagens JÁ, ignorando o teto diário e a janela
        // de horário — mas mantém o espaçamento (delay) para não queimar o número.
        const c = campanhas.find((x) => x.id === String(op.id));
        const n = Math.max(1, Math.min(1000, parseInt(String(op.n), 10) || 0));
        if (c && n && (c.pendentes || []).length) {
          c.rajadaRestante = (c.rajadaRestante || 0) + n;
          if (c.status === "pronta" || c.status === "pausada" || c.status === "concluida") c.status = "enviando";
          c.proxEnvioEm = 0; // libera o primeiro envio na hora
          c.atualizadoEm = Date.now(); agendarSalvarCampanhas();
          log(`campanha "${c.nome}": ENVIAR AGORA +${n} (rajada total ${c.rajadaRestante}) — ignora teto/janela, mantém o espaçamento.`);
        }
      } else if (op.op === "reenviar" && op.id && op.tel) {
        // Reenvio manual de UM número que falhou: tira das falhas e volta pra fila.
        const c = campanhas.find((x) => x.id === String(op.id));
        if (c) {
          const alvo8 = soDigitos(op.tel).slice(-8);
          const idx = (c.falhas || []).findIndex((f: any) => soDigitos(f.tel).slice(-8) === alvo8);
          if (idx >= 0) {
            const f: any = c.falhas.splice(idx, 1)[0];
            c.pendentes.push({ tel: f.tel, nome: f.nome || "" });
            if (c.status === "concluida" || c.status === "cancelada") c.status = "pausada"; // volta a poder iniciar
            c.falhasSeguidas = 0; c.atualizadoEm = Date.now(); agendarSalvarCampanhas();
            log(`campanha "${c.nome}": reenfileirado ${f.tel} (reenvio manual).`);
          }
        }
      } else if (op.op === "editar-variacao" && op.id) {
        // Editar UMA variação de uma campanha (o painel edita inline).
        const c = campanhas.find((x) => x.id === String(op.id));
        const idx = Number(op.index);
        const txt = String(op.texto || "").trim();
        if (c && Array.isArray(c.variacoes) && Number.isInteger(idx) && idx >= 0 && idx < c.variacoes.length && txt) {
          c.variacoes[idx] = txt; c.atualizadoEm = Date.now(); agendarSalvarCampanhas();
          log(`campanha "${c.nome}": variação #${idx + 1} editada.`);
        }
      } else if (op.op === "excluir-variacao" && op.id) {
        // Excluir UMA variação; nunca deixa a campanha sem nenhuma.
        const c = campanhas.find((x) => x.id === String(op.id));
        const idx = Number(op.index);
        if (c && Array.isArray(c.variacoes) && Number.isInteger(idx) && idx >= 0 && idx < c.variacoes.length && c.variacoes.length > 1) {
          c.variacoes.splice(idx, 1); c.atualizadoEm = Date.now(); agendarSalvarCampanhas();
          log(`campanha "${c.nome}": variação #${idx + 1} excluída (restam ${c.variacoes.length}).`);
        }
      } else if (op.op === "rascunho" && op.id) {
        // Escrever uma frase de campanha a partir da instrução do painel. O painel
        // faz poll do resultado (campanha-rascunhos.json) até ficar pronto.
        const instrucao = String(op.instrucao || "");
        const modeloFrase = String(op.model || "");
        log(`gerando frase de campanha (rascunho ${op.id})${modeloFrase ? ` [${modeloFrase}]` : ""}…`);
        gerarTextoCampanha(instrucao, modeloFrase)
          .then((t) => { escreverRascunho(String(op.id), { texto: t || "" }); log(`rascunho ${op.id} pronto (${(t || "").length} caracteres).`); })
          .catch((e: any) => { escreverRascunho(String(op.id), { texto: "" }); log(`rascunho ${op.id} falhou: ${e?.message || e}`); });
      } else if (op.op === "variacoes" && op.id) {
        // Gerar as ~10 variações da mensagem base para o painel ver/editar ANTES
        // de criar a campanha. O painel faz poll do mesmo campanha-rascunhos.json.
        const texto = String(op.texto || "");
        log(`gerando variações de campanha (${op.id})…`);
        gerarVariacoes(texto, 10)
          .then((vs) => { escreverRascunho(String(op.id), { variacoes: Array.isArray(vs) ? vs : [] }); log(`variações ${op.id}: ${(vs || []).length}.`); })
          .catch((e: any) => { escreverRascunho(String(op.id), { variacoes: [] }); log(`variações ${op.id} falhou: ${e?.message || e}`); });
      } else if (op.op === "teste" && op.telefone) {
        // Enviar teste: manda a mensagem (com foto) para um número seu, na hora.
        const texto = aplicarNome(String(op.texto || ""), op.nome || "Maria");
        if (!pronta) { log("teste de campanha ignorado — SoFIA não está conectada."); }
        else {
          try {
            const alvo = await resolverIdEnvio(String(op.telefone));
            if (op.fotoArquivo && fs.existsSync(op.fotoArquivo)) { const m = MessageMedia.fromFilePath(op.fotoArquivo); await enviar(alvo, m, { caption: texto }); }
            else await enviar(alvo, texto);
            log(`teste de campanha enviado para ${op.telefone}.`);
          } catch (e: any) { log("falha no teste de campanha: " + (e?.message || e)); }
        }
      }
    } catch (e: any) { log("erro aplicando op de campanha: " + (e?.message || e)); }
  }
  processandoCampInbox = false;
}

// Runner: manda no máximo UMA mensagem por tick, respeitando delay/teto/janela.
let campanhaEnviando = false;
// ── Link do formulário com código pessoal ───────────────────────────────────
// Se a mensagem da campanha tem o link de um formulário de campanha do painel
// (…/formulario/<endereço>), cada pessoa recebe o link com um código só dela
// (?c=8K2FQX). O painel usa o código para saber QUEM abriu, quantas vezes e se
// respondeu (formulário → Respostas → "Pela campanha"). O código não carrega o
// telefone: a ligação código → pessoa fica só aqui, em formulario-codigos.jsonl.
const COD_FILE = path.join(DIR, "formulario-codigos.jsonl");
const COD_ALFA = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // sem 0/O/1/I/L (não confunde)
function novoCodigoLink(): string {
  let s = "";
  for (const b of crypto.randomBytes(6)) s += COD_ALFA[b % COD_ALFA.length];
  return s;
}
function marcarLinksFormulario(texto: string, dest: { tel: string; nome?: string }, c: Campanha): string {
  return String(texto || "").replace(/(https?:\/\/[^\s<>"']*?\/formulario\/([a-z0-9][a-z0-9-]*))(\?[\w=&%.-]*[\w=&%-])?/gi, (m, base: string, slug: string, qs?: string) => {
    if (qs && /[?&]c=/.test(qs)) return m; // já tem código
    const cod = novoCodigoLink();
    try { fs.appendFileSync(COD_FILE, JSON.stringify({ c: cod, tel: dest.tel, nome: dest.nome || "", slug: slug.toLowerCase(), camp: c.id, campNome: c.nome, em: Date.now() }) + "\n", "utf8"); }
    catch { return m; } // sem registrar o código, manda o link comum
    return base + (qs ? qs + "&" : "?") + "c=" + cod;
  });
}

async function tickCampanha() {
  if (campanhaEnviando || !pronta) return;
  const c = campanhas.find((x) => x.status === "enviando");
  if (!c) return;
  if (bloqueioEnvioAtivo(`campanha "${c.nome}"`)) return; // SOF-12: espera (aquecimento ou acabou de conectar)
  if (c.diaRef !== hojeSP()) { c.diaRef = hojeSP(); c.enviadosHoje = 0; } // vira o dia → zera o contador
  if (!c.pendentes.length) { c.status = "concluida"; c.atualizadoEm = Date.now(); agendarSalvarCampanhas(); return; }
  const emRajada = (c.rajadaRestante || 0) > 0;               // "enviar agora": ignora data/dia/janela/teto
  // Passou da data de fim (opcional) → encerra, mesmo com gente na fila. O "enviar
  // agora" já em andamento termina antes (foi um pedido explícito).
  if (c.dataFim && hojeSP() > c.dataFim && !emRajada) {
    c.status = "concluida"; c.fimPorData = true; c.atualizadoEm = Date.now(); agendarSalvarCampanhas();
    log(`campanha "${c.nome}": encerrada pela data de fim (${c.dataFim}) — ${c.pendentes.length} contato(s) ficaram sem receber.`);
    return;
  }
  if (c.dataInicio && hojeSP() < c.dataInicio && !emRajada) return; // ainda não chegou a data de início
  if (!diaPermitido(c) && !emRajada) return;                  // dia da semana não marcado → espera
  if (!dentroJanela(c.janelaIni, c.janelaFim) && !emRajada) return; // fora do horário → espera
  if (c.enviadosHoje >= c.limiteDia && !emRajada) return;     // bateu o teto do dia → espera amanhã
  if (Date.now() < c.proxEnvioEm) return;                     // espaçamento entre envios — SEMPRE respeitado (segurança do número)
  const alvoDest = c.pendentes[0];
  const variacaoBase = (c.variacoes.length ? c.variacoes[(c.enviados.length) % c.variacoes.length] : c.textoBase) || c.textoBase;
  const variacao = marcarLinksFormulario(aplicarNome(variacaoBase, alvoDest.nome), alvoDest, c); // 1º nome + link do formulário com código pessoal
  campanhaEnviando = true;
  try {
    const alvo = await resolverIdEnvio(alvoDest.tel);
    if (c.fotoArquivo && fs.existsSync(c.fotoArquivo)) {
      const media = MessageMedia.fromFilePath(c.fotoArquivo); // foto com a variação como legenda
      await enviar(alvo, media, { caption: variacao });
    } else {
      await enviar(alvo, variacao);
    }
    c.pendentes.shift();
    c.enviados.push({ tel: alvoDest.tel, nome: alvoDest.nome, em: Date.now() });
    c.enviadosHoje++;
    c.falhasSeguidas = 0; // deu certo → zera o contador de falhas seguidas
    salvarCampanhas(); // ENV-01: anota NA HORA — reiniciar logo depois não manda de novo para ela
    registrarInbox(chaveDoEnvio(alvo, alvoDest.tel), alvo, alvoDest.nome || "", "sofia", (c.fotoArquivo ? "📷 " : "") + variacao); // chave canônica → cai na MESMA conversa da resposta dela
    registrarNaMemoria(chaveDoEnvio(alvo, alvoDest.tel), "sofia", (c.fotoArquivo ? "(com foto) " : "") + variacao, `campanha "${c.nome}"`); // a SoFIA sabe o que ela está respondendo
    log(`campanha "${c.nome}": enviada ${c.enviados.length}/${c.enviados.length + c.pendentes.length} (${alvoDest.tel}).`);
  } catch (e: any) {
    c.pendentes.shift();
    c.falhas.push({ tel: alvoDest.tel, erro: (e?.message || String(e)).slice(0, 120), em: Date.now() });
    // Número sem WhatsApp é problema do número, não da conexão: não conta para a
    // pausa automática (senão uma lista com vários números velhos pausava a campanha).
    const numeroInvalido = e?.code === "INVALIDO" || /sem WhatsApp|No LID for user/i.test(String(e?.message || e));
    if (!numeroInvalido) c.falhasSeguidas = (c.falhasSeguidas || 0) + 1;
    log(`campanha "${c.nome}": FALHA em ${alvoDest.tel} (${e?.message || e}). Seguidas: ${c.falhasSeguidas}.`);
    if (c.falhasSeguidas >= CAMP_MAX_FALHAS_SEGUIDAS) {
      c.status = "pausada"; // auto-pausa para não queimar o número
      log(`campanha "${c.nome}": PAUSADA automaticamente após ${c.falhasSeguidas} falhas seguidas.`);
      enviarNtfy("Campanha pausada", `A campanha "${c.nome}" foi pausada apos ${c.falhasSeguidas} falhas seguidas. Verifique a conexao da SoFIA e os numeros. Retome pelo painel quando estiver ok.`, "warning", "high");
    }
  } finally {
    if (c.rajadaRestante && c.rajadaRestante > 0) c.rajadaRestante--; // consumiu um envio da rajada "enviar agora"
    c.proxEnvioEm = Date.now() + aleatorio(c.delayMinSeg, c.delayMaxSeg) * 1000;
    if (!c.pendentes.length) c.status = "concluida";
    c.atualizadoEm = Date.now();
    agendarSalvarCampanhas();
    campanhaEnviando = false;
  }
}
carregarCampanhas();
setInterval(() => { processarCampInbox().catch(() => {}); }, 800); // aplica pedidos do painel rápido
setInterval(() => { tickCampanha().catch(() => {}); }, 3000);

// Aluna mandou ÁUDIO (ou mídia sem legenda): a Sofia ainda não "escuta" áudio,
// então respondemos com educação pedindo por texto — em vez de ignorar e deixar
// a lead no vácuo. Respeita liga/desliga, controle humano e handoff; com anti-spam.
const ultimoAvisoAudio = new Map<string, number>();
// Aviso educado quando NÃO dá para "ouvir" o áudio (transcrição desligada ou falhou).
async function avisarAudioPorTexto(msg: any) {
  const { chave } = await resolverTel(msg);
  registrarInbox(chave, msg.from, (msg._data && msg._data.notifyName) || "", "aluna", "🎤 (áudio)"); // aparece nas Conversas
  if (!deveResponder(chave)) return; // desligada / controle humano / handoff → não responde
  const agora = Date.now();
  if (agora - (ultimoAvisoAudio.get(chave) || 0) < 5 * 60 * 1000) return; // não repete o aviso a cada áudio
  ultimoAvisoAudio.set(chave, agora);
  const resp = "Recebi seu áudio! 😊 Por aqui eu consigo te ajudar melhor por *texto* — consegue me mandar escrito o que você precisa?";
  registrarInbox(chave, msg.from, "", "sofia", resp);
  try { await enviarHumano(msg.from, resp); } catch (e: any) { log("falha ao avisar sobre áudio: " + (e?.message || e)); }
}
function tratarSemTexto(msg: any) {
  const t = msg.type || "";
  if (t !== "ptt" && t !== "audio") return; // por ora só tratamos áudio (figurinha/imagem seguem ignoradas)
  enfileirar(() => avisarAudioPorTexto(msg));
}

// ── Transcrição de áudio (opt-in) ────────────────────────────────────────────
//    O Claude não "ouve" áudio, então usamos um serviço de fala→texto (Whisper).
//    LIGA sozinho quando TRANSCRICAO_API_KEY existe no .env. Compatível com
//    OpenAI (padrão) e Groq (basta trocar TRANSCRICAO_URL). Se não houver chave
//    ou a transcrição falhar, cai no aviso educado pedindo texto.
const TRANSCRICAO_KEY = process.env.TRANSCRICAO_API_KEY || "";
const TRANSCRICAO_URL = process.env.TRANSCRICAO_URL || "https://api.openai.com/v1/audio/transcriptions";
const TRANSCRICAO_MODELO = process.env.TRANSCRICAO_MODELO || "whisper-1";
// Liga/desliga pelo painel (sofia-transcricao.txt): 'off' desliga mesmo com chave.
const TRANSCRICAO_FILE = path.join(DIR, "sofia-transcricao.txt");
function transcricaoLigadaNoPainel(): boolean {
  try { return fs.readFileSync(TRANSCRICAO_FILE, "utf-8").trim().toLowerCase() !== "off"; }
  catch { return true; } // sem arquivo = ligado (padrão)
}
function transcricaoAtiva(): boolean { return !!TRANSCRICAO_KEY && transcricaoLigadaNoPainel(); }
async function baixarMidia(msg: any): Promise<any> {
  // downloadMedia às vezes falha com um erro interno minificado ("r"). Tentamos
  // de novo e, se preciso, re-buscamos a mensagem pelo id (media mais "fresca").
  for (let i = 0; i < 2; i++) {
    try { const m = await msg.downloadMedia(); if (m && m.data) return m; } catch (e: any) { log("downloadMedia falhou (tentativa " + (i + 1) + "): " + (e?.message || e)); }
    try { const id = msg.id && (msg.id._serialized || msg.id); if (id) { const m2 = await client.getMessageById(id); const md = await m2.downloadMedia(); if (md && md.data) return md; } } catch (e: any) { log("re-baixar por id falhou: " + (e?.message || e)); }
    await sleep(800);
  }
  return null;
}
// Baixa e DESCRIPTOGRAFA o áudio direto do servidor do WhatsApp (mmg.whatsapp.net),
// usando a mediaKey/directPath que já vêm na mensagem — MESMA criptografia do app
// (HKDF-SHA256 + AES-256-CBC). Não usa o navegador nem o downloadMedia (que quebra
// com a versão fixada), então NÃO mexe na conexão/versão do WhatsApp.
async function baixarAudioDescriptografado(msg: any): Promise<Buffer | null> {
  try {
    const d = (msg && msg._data) || {};
    const mediaKeyB64 = d.mediaKey || msg.mediaKey;
    const directPath = d.directPath || msg.directPath;
    if (!mediaKeyB64 || !directPath) { log("áudio sem mediaKey/directPath — não dá p/ baixar manualmente."); return null; }
    const mediaKey = Buffer.from(String(mediaKeyB64), "base64");
    // "WhatsApp Audio Keys" vale para áudio e ptt (nota de voz).
    const expanded = Buffer.from(crypto.hkdfSync("sha256", mediaKey, Buffer.alloc(0), Buffer.from("WhatsApp Audio Keys"), 112));
    const iv = expanded.subarray(0, 16);
    const cipherKey = expanded.subarray(16, 48);
    const dp = String(directPath);
    const url = "https://mmg.whatsapp.net" + (dp.startsWith("/") ? dp : "/" + dp);
    const resp = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!resp.ok) { log("download cifrado HTTP " + resp.status); return null; }
    const enc = Buffer.from(await resp.arrayBuffer());
    if (enc.length <= 10) return null;
    const file = enc.subarray(0, enc.length - 10); // últimos 10 bytes = MAC (ignorado)
    const decipher = crypto.createDecipheriv("aes-256-cbc", cipherKey, iv);
    return Buffer.concat([decipher.update(file), decipher.final()]);
  } catch (e: any) { log("download manual do áudio falhou: " + (e?.message || e)); return null; }
}
async function transcreverAudio(msg: any): Promise<string> {
  const mime = (msg._data && msg._data.mimetype) || "audio/ogg";
  // 1º tenta o download manual (não depende do navegador); 2º o downloadMedia.
  let bytes: Buffer | null = await baixarAudioDescriptografado(msg);
  if (!bytes) { const media = await baixarMidia(msg); if (media && media.data) bytes = Buffer.from(media.data, "base64"); }
  if (!bytes) { log("transcrição: não consegui baixar o áudio."); return ""; }
  const ext = mime.includes("mp4") || mime.includes("m4a") ? "m4a" : mime.includes("mpeg") ? "mp3" : mime.includes("wav") ? "wav" : "ogg";
  const fd = new FormData();
  fd.append("file", new Blob([bytes], { type: mime }), `audio.${ext}`);
  fd.append("model", TRANSCRICAO_MODELO);
  fd.append("language", "pt");
  const resp = await fetch(TRANSCRICAO_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${TRANSCRICAO_KEY}` },
    body: fd as any,
    signal: AbortSignal.timeout(30000),
  });
  if (!resp.ok) { log(`transcrição HTTP ${resp.status}: ${(await resp.text().catch(() => "")).slice(0, 200)}`); return ""; }
  const j: any = await resp.json().catch(() => ({}));
  return String(j?.text || "").trim();
}

// Extrai o texto da mensagem CITADA (quando a aluna usa o "responder" do
// WhatsApp). Preferimos o dado já embutido (msg._data.quotedMsg) — é síncrono e
// não dispara a serialização pesada que às vezes quebra nesta versão da lib. Se
// a mensagem citada não tem corpo (foto/áudio/etc.), descrevemos pelo tipo.
function extrairCitacao(msg: any): string {
  try {
    const q = msg && msg._data && msg._data.quotedMsg;
    if (!q) return "";
    const corpo = String(q.body || q.caption || "").trim();
    if (corpo) return corpo;
    const t = String(q.type || "").toLowerCase();
    if (t === "image") return "📷 (foto)";
    if (t === "video") return "🎥 (vídeo)";
    if (t === "audio" || t === "ptt") return "🎤 (áudio)";
    if (t === "document") return "📄 (documento)";
    if (t === "sticker") return "🌟 (figurinha)";
    return "";
  } catch { return ""; }
}

// Processa uma mensagem de TEXTO da aluna (mesmo caminho para texto e para o
// áudio transcrito). textoInbox permite mostrar "🎤 ..." no painel.
async function processarTextoDaAluna(msg: any, texto: string, textoInbox?: string) {
  const { chave, telefone } = await resolverTel(msg); // chave estável p/ memória + telefone real p/ agendar
  // Contato bloqueado (como o "Bloquear" do WhatsApp): ignora por completo.
  if (estaBloqueado(chave, telefone, jidParaTel(msg.from))) { log(`mensagem de contato bloqueado (${chave}) — ignorada.`); return; }
  const nomeAluna = (msg._data && msg._data.notifyName) || "";
  const citacao = extrairCitacao(msg); // mensagem citada (responder do WhatsApp) → aparece no painel
  anotarEntrada(chave, msg);
  marcarEntrada(chave, texto); // registra p/ detectar o eco "fromMe" do patrocinado
  // Mensagem automática de outro negócio (ex.: "agradecemos o seu contato… retornaremos"):
  // aparece no painel com o aviso, mas NÃO aplica tags nem conta no funil (a SoFIA
  // também não responde — veja responderComMemoria).
  // Conta do SISTEMA da Meta/WhatsApp (código do Facebook, dicas do WhatsApp Business):
  // responder a ela derrubou o vínculo da SoFIA no Lago Norte (07/12/2026). Fica no
  // painel, sem tags, sem "digitando" e sem resposta (SOF-16).
  const doSistema = pareceMensagemDoSistema(telefone || chave, texto) || pareceMensagemDoSistema(chave, texto);
  const automatica = doSistema || pareceMensagemAutomatica(texto);
  registrarInbox(chave, msg.from, nomeAluna, "aluna", textoInbox || texto, undefined, undefined, automatica ? "automatica" : undefined, citacao); // painel ao vivo
  if (doSistema) { log(`🛡️ ${chave}: mensagem do sistema da Meta/WhatsApp — sem tags e sem resposta.`); return; }
  if (automatica) log(`🤖 ${chave}: resposta automática de outro WhatsApp — sem tags e sem resposta.`);
  else { try { checarGatilhosAluna(chave, nomeAluna, texto); } catch (e: any) { log("gatilhos: " + (e?.message || e)); } }
  agendarResposta(chave, msg.from, telefone, texto); // debounce + resposta
}

// ── Agrupamento de mensagens (debounce) ─────────────────────────────────────
//    A aluna às vezes manda VÁRIAS mensagens seguidas (ou responde a uma pergunta
//    antiga enquanto a SoFIA ainda estava respondendo) — aí as respostas "se
//    cruzam" e a conversa fica confusa. Para evitar, esperamos alguns segundos
//    após a ÚLTIMA mensagem e respondemos UMA vez, juntando tudo. As mensagens já
//    entram no inbox na hora (painel ao vivo). Tempo editável no painel
//    (sofia-agrupar-seg.txt); 0 = responder na hora.
const AGRUPAR_FILE = path.join(DIR, "sofia-agrupar-seg.txt");
function agruparMs(): number {
  try {
    const n = parseFloat(fs.readFileSync(AGRUPAR_FILE, "utf8").trim().replace(",", "."));
    if (Number.isFinite(n) && n >= 0) return Math.round(n * 1000);
  } catch {}
  const env = parseInt(process.env.SOFIA_AGRUPAR_MS || "", 10);
  return Number.isFinite(env) ? env : 7000; // padrão 7s
}
type Pend = { jid: string; telefone: string; textos: string[]; timer: ReturnType<typeof setTimeout> | null };
const pendencias = new Map<string, Pend>();
// Contatos com uma resposta EM ANDAMENTO (gerando/enviando). Enquanto está em voo,
// novas mensagens só ACUMULAM — não disparam uma 2ª resposta sobreposta (era o que
// gerava respostas em duplicata quando a aluna mandava outra msg durante a geração).
const emVoo = new Set<string>();
function agendarResposta(chave: string, jid: string, telefone: string, texto: string) {
  let p = pendencias.get(chave);
  if (!p) { p = { jid, telefone, textos: [], timer: null }; pendencias.set(chave, p); }
  p.jid = jid; p.telefone = telefone;
  p.textos.push(texto);
  if (emVoo.has(chave)) return; // já respondendo → acumula; dispara ao terminar (no finally)
  const ms = agruparMs();
  if (ms <= 0) { dispararResposta(chave); return; } // desligado → responde já
  if (p.timer) clearTimeout(p.timer);
  p.timer = setTimeout(() => dispararResposta(chave), ms); // reinicia a cada nova mensagem
}
function dispararResposta(chave: string) {
  const p = pendencias.get(chave);
  if (!p) return;
  if (emVoo.has(chave)) return; // uma resposta por vez por contato
  pendencias.delete(chave);
  if (p.timer) clearTimeout(p.timer);
  const jid = p.jid, telefone = p.telefone;
  const textoJunto = p.textos.join("\n").trim();
  if (!textoJunto) return;
  emVoo.add(chave);
  enfileirar(async () => {
    try {
      const reply = await responderComMemoria(chave, textoJunto, telefone); // trata on/off, handoff e memória
      const midias = drenarMidias(); // imagens que a Sofia pediu nesta resposta ({imagem, link})
      if ((reply && reply.trim()) || midias.length) {
        // Texto e imagens juntos: enviarHumano solta cada foto logo APÓS a bolha que a
        // anuncia (cita o link) — a grade não cai mais embaixo do convite. Sem texto,
        // manda só as imagens (o laço final do enviarHumano cuida disso).
        await enviarHumano(jid, reply || "", chave, midias);
      }
    } finally {
      emVoo.delete(chave);
      // Mensagens que chegaram DURANTE a geração → responde UMA vez mais (juntas),
      // em vez de sobrepor. Sem greeting repetido, sem token dobrado.
      const q = pendencias.get(chave);
      if (q && q.textos.length) {
        const ms = agruparMs();
        if (q.timer) clearTimeout(q.timer);
        q.timer = setTimeout(() => dispararResposta(chave), ms > 0 ? ms : 0);
      }
    }
  });
}

// Mensagem RECEBIDA da aluna (não é fromMe).
client.on("message", (msg: any) => {
  try {
    if (!msg.from || msg.from.endsWith("@g.us") || msg.from === "status@broadcast") return; // ignora grupos/status
    const texto = (msg.body || "").trim();
    try { anotarEntrada(jidParaTel(msg.from), msg); } catch {}
    // Marca a entrada JÁ (sync, pelo jid cru) além da marcação por chave resolvida
    // lá no processarTextoDaAluna — assim o eco do patrocinado é pego mesmo se o
    // message_create "fromMe" chegar antes de a fila processar a mensagem.
    if (texto) { try { marcarEntrada(jidParaTel(msg.from), texto); } catch {} }
    if (texto) { enfileirar(() => processarTextoDaAluna(msg, texto)); return; }
    // Sem texto: se for ÁUDIO e a transcrição estiver ligada, transcreve e trata
    // como se a aluna tivesse escrito. Senão, aviso educado pedindo texto.
    const tipo = msg.type || "";
    if ((tipo === "ptt" || tipo === "audio") && transcricaoAtiva()) {
      enfileirar(async () => {
        let txt = "";
        try { txt = await transcreverAudio(msg); } catch (e: any) { log("transcrição falhou: " + (e?.stack || e?.message || e)); }
        if (txt) { log(`🎤 áudio transcrito (${txt.length} car.)`); await processarTextoDaAluna(msg, txt, "🎤 " + txt); }
        else { await avisarAudioPorTexto(msg); } // não deu para transcrever → pede texto
      });
      return;
    }
    tratarSemTexto(msg);
  } catch (e: any) { log("erro no on(message): " + (e?.message || e)); }
});

// VOCÊ respondeu MANUALMENTE (fromMe, e não foi a própria Sofia) → assume a
// conversa: a Sofia sai dela pelos minutos configurados no painel.
client.on("message_create", (msg: any) => {
  // A checagem do eco tem de ser SÍNCRONA (antes de qualquer await), senão duas
  // mensagens seguidas da própria Sofia disputariam o mesmo contador.
  if (!msg.fromMe) return;
  const jid = msg.to;
  if (!jid || jid.endsWith("@g.us")) return;
  if ((pendentesEco.get(jid) || 0) > 0) { decEco(jid); return; } // foi a própria Sofia (eco do envio)
  void tratarRespostaManual(msg, jid);
});

async function tratarRespostaManual(msg: any, jid: string) {
  try {
    // Descobre o TELEFONE do destinatário (o jid pode ser "@lid"). Antes isso usava
    // só o cache em memória: depois de um restart ele está vazio e a conversa
    // entrava no painel com o LID cru no lugar do número.
    const { chave: tel } = await resolverTelDestino(msg, jid);
    // Eco do PATROCINADO: se este "fromMe" repete o texto que a lead acabou de
    // enviar, NÃO é resposta manual — é a duplicata do anúncio. Ignora (não pausa).
    // Pequena espera para absorver a ordem de chegada dos eventos (o incoming pode
    // ser processado logo depois). Conferimos por chave resolvida E pelo jid cru.
    const corpo = msg.body || "";
    // SOF-23: antiga, entregue de novo pelo WhatsApp (a data dela não é de agora) → nada a fazer.
    if (saudacaoAuto.ehAntiga(instanteDe(msg))) {
      log(`🕰️ mensagem antiga (ninguém digitou agora) para ${tel}, de ${new Date(instanteDe(msg)).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}: ignorada, não pausa a SoFIA.`);
      return;
    }
    await sleep(2500);
    if (ecoDeEntrada(tel, corpo) || ecoDeEntrada(jidParaTel(jid), corpo)) {
      log(`message_create de ${tel} ignorado — eco do patrocinado (mesmo texto recém-recebido), não pausa a SoFIA.`);
      return;
    }
    // Boas-vindas AUTOMÁTICA do anúncio (texto configurado no painel): sai do
    // número mas não é resposta humana — não pausa a SoFIA. E dispara o gatilho
    // 'anuncio' (etiqueta o lead como veio do anúncio, ex.: "0. Patrocinado").
    if (ehMsgAnuncio(corpo)) {
      // Mostra a boas-vindas do anúncio no painel (contexto: veio de um anúncio),
      // marcada como tipo "anuncio". Não pausa a SoFIA e não abre sessão (é fromMe).
      try { registrarInbox(tel, jid, "", "sofia", corpo, undefined, undefined, "anuncio"); } catch {}
      const regAnuncio = lerRegras().anuncio || [];
      for (const r of regAnuncio) if (!jaDisparou(tel, "anuncio", r.tag)) emitirAcao(tel, "", r, "anuncio");
      log(`message_create de ${tel} — boas-vindas do anúncio (registrada no painel, não pausa a SoFIA)${regAnuncio.length ? ` + gatilho 'anuncio'` : ""}.`);
      return;
    }
    // SOF-23: boas-vindas de anúncio ou saudação do WhatsApp Business (ninguém digitou): aparece no
    // painel, não pausa a SoFIA e não conta como resposta da equipe.
    const entrouEm = Math.max(ultimaEntrada.get(tel) || 0, ultimaEntrada.get(jidParaTel(jid)) || 0);
    if (saudacaoAuto.ehAutomatica({ texto: corpo, saiuEm: instanteDe(msg), entrouEm, msgs: inbox.get(chaveInboxExistente(tel))?.msgs || [], conhecidas: saudacaoAuto.textosConhecidos(inbox.values()) })) {
      registrarInbox(tel, jid, "", "sofia", corpo, undefined, undefined, "saudacao");
      const origem = [saudacaoAuto.pistas(msg?._data), pistasEntrada.get(tel) || pistasEntrada.get(jidParaTel(jid)) || ""].filter(Boolean).join(" | dela: ");
      log(`🤖 mensagem automática (ninguém digitou) para ${tel}: não pausa a SoFIA. Origem: ${origem || "o WhatsApp não disse"}.`);
      return;
    }
    assumirConversa(tel);
    registrarNaMemoria(tel, "humano", msg.body || "");
    // tipo "wpp" = resposta manual DIRETO pelo celular da SoFIA (handoff). O painel
    // marca isso na timeline (diferente de uma resposta enviada pelo painel, que leva o "por").
    registrarInbox(tel, jid, "", "humano", msg.body || "", undefined, undefined, "wpp"); // registra sua resposta no inbox
    log(`você assumiu a conversa com ${tel} — Sofia pausada nela.`);
  } catch (e: any) { log("erro no on(message_create): " + (e?.message || e)); }
}

const sair = async () => { try { await client.destroy(); } catch {} process.exit(0); };
process.on("SIGINT", sair);
process.on("SIGTERM", sair);

carregarInbox(); // recupera as conversas já registradas (o painel mostra na aba Conversas)
carregarHistorico(); // recupera o histórico de interações (aba Contatos → Interações)
reconciliar9Duplicados(); // funde já no boot os cards duplicados do 9º dígito (não depende do WhatsApp)
// Conserta o que ficou salvo com o LID cru como chave antes de sabermos o número:
// para cada LID que já aprendemos, une a conversa órfã na do telefone.
for (const [lid, tel] of lidMap) fundirConversaLid(lid, tel);
setStatus("iniciando");
limparLoginSePedido(); // só apaga se um LOGOUT/Desconectar tiver deixado o bilhete
limparTravaSingleton(); // remove trava velha do Chromium (queda suja OU troca de nome do host)
try { cacheNavegador.limparSeGrande(AUTH_DIR, { log }); } catch { /* sem cache para limpar */ } // DEP-09
log("iniciando a conexão do WhatsApp da Sofia...");
armarWatchdogBoot(); // se não chegar em PRONTA a tempo, limpa cache e reinicia sozinho
(async () => {
  try {
    await client.initialize();
  } catch (e: any) {
    // Sem este catch a rejeição sobe como unhandledRejection, o Node derruba o
    // processo e o pm2 reinicia na hora — um laço de ~30s que nunca chega no QR.
    if (fluxoCodigo) { log(`(início do WhatsApp estourou o tempo, mas o código de conexão está na tela — seguimos esperando alguém digitar.)`); return; }
    log(`❌ falha ao iniciar o WhatsApp: ${e?.message || e}`);
    setStatus("desconectado");
    // Daqui em diante quem manda é a espera crescente abaixo. Sem desarmar o vigia
    // do boot (75 s), ele reiniciava o processo ~15 s depois desta falha (a espera do
    // WhatsApp é de 60 s) e a pausa de 1, 2, 4… min nunca acontecia: a SoFIA ficava
    // batendo no WhatsApp sem parar — o que faz o WhatsApp bloquear o número — e o
    // contador de falhas andava em dobro.
    if (bootTimer) { clearTimeout(bootTimer); bootTimer = null; }
    // Em que ponto o WhatsApp Web parou? "Waiting failed" sozinho não diz se a página
    // nem abriu, se a conexão com o WhatsApp ficou "abrindo" (rede / WhatsApp segurando)
    // ou se ficou "pareando". Anota o estado real da página antes de desistir.
    try {
      const pg: any = (client as any).pupPage;
      const info: any = pg ? await Promise.race([
        pg.evaluate(() => {
          const w: any = globalThis as any;
          let socket = "", stream = "", erroModulo = "", tela = "";
          try { socket = String(w.require?.("WAWebSocketModel")?.Socket?.state || ""); } catch (x: any) { erroModulo = String(x?.message || x).slice(0, 120); }
          try { stream = String(w.require?.("WAWebStreamModel")?.Stream?.displayInfo || ""); } catch {}
          try { tela = String(w.document?.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 160); } catch {}
          return { versao: String(w.Debug?.VERSION || ""), socket, stream, erroModulo, tela, online: !!(w.navigator && w.navigator.onLine) };
        }),
        new Promise((r) => setTimeout(() => r(null), 5000)),
      ]).catch(() => null) : null;
      log(info ? `   estado do WhatsApp Web na falha: página ${info.versao ? "abriu (versão " + info.versao + ")" : "NÃO abriu"} · conexão: ${info.socket || "?"} · fluxo: ${info.stream || "?"} · rede do navegador: ${info.online ? "ok" : "SEM REDE"}`
        + (info.erroModulo ? `\n      conexão ilegível: ${info.erroModulo}` : "") + (info.tela ? `\n      tela: "${info.tela}"` : "")
        : "   estado do WhatsApp Web na falha: não consegui ler (navegador sem resposta)");
      if (e?.cause) log(`   motivo por dentro: ${String(e.cause?.message || e.cause).split("\n")[0].slice(0, 200)}`);
      // A página abriu mas a conexão ficou sem estado: é a versão do WhatsApp Web que a
      // biblioteca não entende. Próxima tentativa com a reserva (ou volta à ao vivo).
      if (info && info.versao && !info.socket && (WEB0.origem === "aovivo" || WEB0.origem === "reserva")) {
        if (WEB0.origem === "reserva") {
          try { fs.rmSync(RESERVA_FILE, { force: true }); } catch {}
          log("   nem a versão reserva do WhatsApp Web chegou no QR — a próxima tentativa volta para a ao vivo.");
        } else if (urlReserva()) {
          try { fs.writeFileSync(RESERVA_FILE, JSON.stringify({ em: Date.now(), versao: info.versao })); log(`   a versão ao vivo do WhatsApp Web (${info.versao}) abriu mas não chegou no QR — a próxima tentativa usa a versão reserva.`); } catch {}
        }
      }
      // SOF-08: sem login, o WhatsApp Web novo (24/11/2026) abre a tela de entrada e a
      // biblioteca não percebe o QR. Copiamos o QR da página para o painel até alguém
      // escanear; aí fechamos o navegador com calma e subimos de novo com o login salvo.
      if (qrTela.ehTelaDeEntrada(info) && pg) {
        let avisou = false;
        const res = await qrTela.esperarQrPelaTela(pg, {
          aoQr: (img: string) => { setStatus("qr", img); if (!avisou) { avisou = true; alertarQuedaQR(); } },
          log, dormir: sleep,
        });
        if (res === "entrou") {
          try { fs.rmSync(RESERVA_FILE, { force: true }); } catch {} // com login salvo, a versão ao vivo funciona
          gravarFails(0);
          setStatus("iniciando");
          // Quase sempre a biblioteca termina de conectar sozinha NESTE processo ("PRONTA"
          // logo depois do login). Aí NÃO reinicia: fechar e subir de novo logo após vincular
          // deixava o navegador antigo conectado junto com o novo — o WhatsApp via duas
          // conexões e desfazia o vínculo (LOGOUT, Lago Norte 24/11/2026). Só reinicia se
          // não ficar pronta, e fecha o navegador antigo de verdade antes.
          if (await conexaoAposLogin() === "pronto") { log("QR pela tela: conectada neste mesmo processo — sem reiniciar."); return; }
          await fecharNavegador();
          log("subindo de novo com o login salvo…");
          process.exit(0);
          return;
        }
      }
    } catch {}
    // Backoff CRESCENTE persistido. Reiniciar de 50 em 50s martela o WhatsApp e
    // faz o servidor BLOQUEAR o número por excesso de tentativas — foi o que
    // derrubou de vez a conexão aqui. Cada falha seguida espera mais (1, 2, 4, 8…
    // min, teto 15) antes de deixar o pm2 subir de novo. O contador zera quando
    // conecta ("ready" chama gravarFails(0)). Dá tempo de o bloqueio passar.
    const n = lerFails() + 1;
    gravarFails(n);
    // Sessão salva que nunca conecta (o WhatsApp Web abre mas fica parado em
    // "abrindo/pareando"): depois de muitas falhas SEGUIDAS, o login guardado está
    // morto — apaga só ele no próximo boot para aparecer um QR novo. Conversas,
    // tags e configurações não moram ali.
    // SOF-03 (decisão do dono, 24/11/2026): o login salvo NÃO é mais apagado sozinho. Em
    // 23/11 a Lago Norte apagou um login por falhas que eram da versão do WhatsApp Web,
    // não da sessão. Apagar só pelo painel ("QR novo") ou pelo slimfit-sofia. Quem quiser
    // o comportamento antigo põe SOFIA_LIMPAR_LOGIN_APOS=8 no .env.
    const LIMITE_SESSAO_MORTA = parseInt(process.env.SOFIA_LIMPAR_LOGIN_APOS || "0", 10);
    if (LIMITE_SESSAO_MORTA > 0 && n >= LIMITE_SESSAO_MORTA && /Waiting failed|auth timeout|timeout/i.test(String(e?.message || e)) && fs.existsSync(AUTH_DIR)) {
      pedirLimpezaDoLogin(`${n} falhas seguidas ao abrir o WhatsApp — sessão salva travada`);
      gravarFails(0);
      log(`sessão salva parece morta (${n} falhas seguidas) — na próxima subida apago o login e mostro um QR novo.`);
      try { enviarNtfy("SoFIA precisa de QR novo", `Depois de ${n} falhas seguidas, a sessão do WhatsApp da SoFIA foi descartada. Abra o painel (SoFIA → Configuração) e escaneie o QR.`, "warning", "high"); } catch {}
      setTimeout(() => process.exit(1), 5000);
      return;
    }
    const espera = Math.min(60 * Math.pow(2, n - 1), 900); // 60,120,240,480,900…s
    log(`falha de conexão nº ${n}. Esperando ${Math.round(espera / 60)} min antes de tentar de novo — reiniciar rápido faz o WhatsApp bloquear o número. (zera ao conectar)`);
    setTimeout(() => process.exit(1), espera * 1000);
  }
})();

// Rede instável e páginas que somem geram rejeições soltas. Registrar em vez de
// deixar o Node derrubar o processo evita que uma falha passageira vire um laço
// de reinício — o watchdog continua cuidando do caso de travar de verdade.
process.on("unhandledRejection", (e: any) => {
  log("aviso: promessa rejeitada sem tratamento — " + (e?.message || e));
  // No modo código, a biblioteca pede o código sem tratar o erro: se o WhatsApp
  // recusa (erro interno "t"), cai aqui. Volta ao QR na hora, com aviso no painel.
  if (PAIR_BOOT && !pronta && !codigoPareamento) {
    log("o WhatsApp recusou o pedido do código de pareamento — voltando ao QR.");
    try { fs.writeFileSync(PAREAR_RECUSADO, new Date().toISOString()); } catch {}
    setStatus("qr", "", "", "O WhatsApp recusou o pedido do código agora (isso costuma acontecer depois de muitas tentativas de conexão seguidas). Voltando ao QR — espere algumas horas antes de tentar o código de novo.");
    setTimeout(() => process.exit(0), 1500);
  }
});

// ══════════════════════════════════════════════════════════════════════════
// FOTOS DE PERFIL do WhatsApp para os avatares das Conversas no painel (SOF-20,
// pedido do dono, 11/12/2026). Devagar, como o WhatsApp Web faz ao rolar a lista:
// até 4 contatos a cada 2 min, só conversas dos últimos 30 dias, cada uma conferida
// de novo depois de 7 dias (quem não mostra foto também). Ficam em
// SOFIA_DIR/fotos-perfil/ — nunca no Git (DAD). Erro de leitura não apaga a foto.
// ══════════════════════════════════════════════════════════════════════════
const FOTOS_PERFIL_DIR = path.join(DIR, "fotos-perfil");
const FOTOS_PERFIL_IDX = path.join(DIR, "sofia-fotos-perfil.json");
let fotosPerfil: Record<string, { em: number; tem: boolean }> = {};
try { fotosPerfil = JSON.parse(fs.readFileSync(FOTOS_PERFIL_IDX, "utf8")) || {}; } catch {}
export function arquivoFotoPerfil(chave: string): string { return String(chave || "").replace(/[^0-9A-Za-z@._-]/g, "_") + ".jpg"; }
export function fotosParaBuscar(lista: [string, { jid?: string; ultimaEm?: number }][], idx: Record<string, { em: number; tem: boolean }>, agora: number, max = 4): string[] {
  const SEMANA = 7 * 864e5, DESDE = agora - 30 * 864e5;
  return lista
    .filter(([k, c]) => c && c.jid && (c.ultimaEm || 0) >= DESDE && !(idx[k] && agora - idx[k].em < SEMANA))
    .sort((a, b) => (b[1].ultimaEm || 0) - (a[1].ultimaEm || 0))
    .slice(0, max).map(([k]) => k);
}
let _buscandoFotos = false;
async function atualizarFotosPerfil() {
  if (!pronta || _buscandoFotos) return;
  _buscandoFotos = true;
  let mudou = false;
  try {
    for (const k of fotosParaBuscar([...inbox.entries()], fotosPerfil, Date.now())) {
      const c = inbox.get(k); if (!c || !c.jid) continue;
      let url: string | undefined;
      try { url = await client.getProfilePicUrl(c.jid); } catch { continue; } // erro de leitura: tenta outro dia, sem apagar
      let tem = false;
      if (url && /^https:\/\//.test(url)) {
        try {
          const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
          const tipo = r.headers.get("content-type") || "";
          if (!r.ok || !/^image\//.test(tipo)) continue;
          const buf = Buffer.from(await r.arrayBuffer());
          if (!buf.length || buf.length > 500_000) continue;
          fs.mkdirSync(FOTOS_PERFIL_DIR, { recursive: true });
          fs.writeFileSync(path.join(FOTOS_PERFIL_DIR, arquivoFotoPerfil(k)), buf);
          tem = true;
        } catch { continue; }
      } else {
        try { fs.rmSync(path.join(FOTOS_PERFIL_DIR, arquivoFotoPerfil(k)), { force: true }); } catch {} // tirou a foto (ou não mostra a quem não é contato)
      }
      fotosPerfil[k] = { em: Date.now(), tem }; mudou = true;
      await new Promise((r) => setTimeout(r, 3000));
    }
  } finally {
    _buscandoFotos = false;
    if (mudou) { try { fs.writeFileSync(FOTOS_PERFIL_IDX + ".tmp", JSON.stringify(fotosPerfil)); fs.renameSync(FOTOS_PERFIL_IDX + ".tmp", FOTOS_PERFIL_IDX); } catch {} } // gravação atômica (DAD-06)
  }
}
setInterval(() => { atualizarFotosPerfil().catch(() => {}); }, 120_000);
