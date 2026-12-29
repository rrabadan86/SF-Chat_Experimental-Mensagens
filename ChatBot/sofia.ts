/**
 * ══════════════════════════════════════════════════════════════════════════
 *  SOFIA — Chatbot completo do SlimFit Studio (unidade configurável via painel/.env)
 *  ARQUIVO ÚNICO E DEFINITIVO. Reúne tudo:
 *    1) Configuração da Sofia (prompts, regras, metodologia, valores...)
 *    2) Ferramentas (enviar mídia, verificar horário, solicitar agendamento)
 *    3) Memória por telefone com janela de 12h
 *    4) Resumo/extração dos 4 campos e disparo para o seu sistema
 * ──────────────────────────────────────────────────────────────────────────
 *  Instalar (uma vez):
 *    npm install @anthropic-ai/claude-agent-sdk @anthropic-ai/sdk zod
 *  Configurar a chave (a cada janela do terminal):
 *    set ANTHROPIC_API_KEY=sua-chave         (Windows CMD)
 *  Rodar:
 *    npx tsx sofia.ts            → teste automático (mostra o disparo)
 *    npx tsx sofia.ts --chat     → chat interativo no terminal
 * ══════════════════════════════════════════════════════════════════════════
 */

import "dotenv/config";
import { query, tool, createSdkMcpServer, type ClaudeAgentOptions } from "@anthropic-ai/claude-agent-sdk";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import marcadorNome from "../Experimental/src/marcador-nome.js"; // "[Nome]" que a IA copia dos exemplos nunca vai para a lead
import sofiaUnidades from "../Experimental/src/sofia-unidades.js"; // SOF-21: uma SoFIA para duas ou mais lojas (fonte única com o painel)
type Unidade = { id: string; nome: string; principal: boolean; bookUrl: string; slotsUrl: string; token: string; recepcao: string; tag: string; pasta: string; expDir: string; midias: Record<string, string> };
// O modo (uma loja × duas) é o do INÍCIO: as ferramentas ganham o campo "unidade" só quando a
// SoFIA sobe com 2+ lojas. Arquivo que muda depois vale para nomes/recepção/mídias, mas não troca
// o modo até reiniciar (senão as ferramentas pediriam uma unidade que não têm como receber).
let _modoMulti = false;
let _avisouReiniciar = false;
function lerUnidades(): Unidade[] {
  const l: Unidade[] = sofiaUnidades.lerUnidades();
  if (_modoMulti) return l;
  if (l.length >= 2 && !_avisouReiniciar) { _avisouReiniciar = true; console.log("⚠️  sofia-unidades.json agora tem 2+ lojas, mas a SoFIA subiu com uma só: reinicie a SoFIA para atender as duas."); }
  return [];
}
// SOF-21: tabela de preços igual nas lojas (marcado em 🏬 Unidades): vai sem perguntar a unidade.
const tabelaUnica = (): boolean => _modoMulti && sofiaUnidades.precosIguais();
const acharUnidade = (nome: any, lista: Unidade[]): Unidade | null => sofiaUnidades.acharUnidade(nome, lista);
import iaConta from "../Experimental/src/ia-conta.js"; // SOF-09: IA sem crédito/chave recusada → avisa a equipe, não insiste
import * as readline from "node:readline/promises";
import * as fs from "node:fs";
import * as path from "node:path";

const anthropic = new Anthropic(); // usado só na extração do resumo

// Pasta dos arquivos da Sofia (prompt/estado/etc.). Por padrão a pasta de
// trabalho (comportamento atual); se SOFIA_DIR estiver definida, usa ela — assim
// dá para guardar os editáveis FORA do repositório (o git pull nunca os toca).
const BASE_DIR = process.env.SOFIA_DIR || process.cwd();

// Custo da IA: cada turno de conversa (e as extrações) grava uma linha em
// sofia-custo.jsonl. O painel soma por dia e mostra o gasto/tokens + alerta.
// Best-effort: nunca pode quebrar o atendimento.
// "Precisa de humano": quando a aluna pede um atendente/demonstra irritação, a
// SoFIA avisa um número do Studio (uma vez por conversa). Config editável no
// painel (SoFIA → Configuração): sofia-avisohumano.json = { on, numero }.
const AVISOHUMANO_FILE = path.join(BASE_DIR, "sofia-avisohumano.json");
const AVISOS_OUT_FILE = path.join(BASE_DIR, "sofia-avisos.jsonl"); // mesmo arquivo que o listener envia
const ATENCAO_FILE = path.join(BASE_DIR, "sofia-atencao.json"); // conversas que pediram humano — o painel pinta de vermelho e filtra
function marcarAtencao(chave: string) {
  try {
    let o: Record<string, number> = {};
    try { o = JSON.parse(fs.readFileSync(ATENCAO_FILE, "utf8")) || {}; } catch { /* arquivo novo */ }
    o[String(chave)] = Date.now();
    fs.writeFileSync(ATENCAO_FILE, JSON.stringify(o));
  } catch { /* best-effort */ }
}
// Expressões-padrão que disparam o aviso (editáveis no painel — uma por linha).
const PALAVRAS_HUMANO_PADRAO = [
  "atendente", "falar com uma pessoa", "falar com um humano", "falar com alguém",
  "falar com o responsável", "falar com o gerente", "quero falar com", "quero conversar com",
  "me liga", "liga pra mim", "isso não ajuda", "não entendi nada", "péssimo atendimento",
  "que raiva", "tô irritada", "estou irritada", "você é um robô", "só robô", "para de me mandar",
];
function lerAvisoHumano(): { on: boolean; numero: string; palavras: string[] } {
  try {
    const o = JSON.parse(fs.readFileSync(AVISOHUMANO_FILE, "utf8"));
    let palavras: string[] = [];
    if (Array.isArray(o.palavras)) palavras = o.palavras;
    else if (typeof o.palavras === "string") palavras = o.palavras.split("\n");
    palavras = palavras.map((s: any) => String(s || "").trim()).filter(Boolean);
    return { on: !!o.on, numero: String(o.numero || "").replace(/\D/g, ""), palavras };
  } catch { return { on: false, numero: "", palavras: [] }; }
}
// Normaliza para comparar sem depender de acento/caixa.
const semAcento = (s: string) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
function precisaHumano(texto: string, palavras: string[]): boolean {
  const lista = (palavras && palavras.length ? palavras : PALAVRAS_HUMANO_PADRAO).map(semAcento).filter(Boolean);
  const alvo = semAcento(texto);
  return lista.some((p) => alvo.includes(p));
}
function avisarPrecisaHumano(telefone: string, conversa: Conversa, texto: string) {
  try {
    if (conversa.avisouHumano) return;
    const cfg = lerAvisoHumano();
    if (!cfg.on || !cfg.numero) return;
    if (!precisaHumano(texto, cfg.palavras)) return;
    const tel = String(telefone || "").replace(/\D/g, "");
    // SOF-21: SoFIA de duas lojas — a recepção da loja da conversa (escolhida ou pela etiqueta).
    const u = unidadeDoContato(telefone, conversa);
    // a principal segue com o número do "aviso de humano"; só a outra loja vai para a recepção dela
    const numero = u && u.principal ? cfg.numero : recepcaoDaLoja(u, cfg.numero);
    // sem o WhatsApp da recepção desta loja: não manda para a outra, mas a conversa fica vermelha no painel
    if (!numero) { marcarAtencao(telefone); conversa.avisouHumano = true; marcarConversas(); console.log(`🙋 pedido de humano de ${tel}: loja sem WhatsApp da recepção — só marquei no painel.`); return; }
    const aviso = `🙋 *Possível pedido de atendimento humano*\n\nContato: ${tel}\nÚltima mensagem: "${String(texto || "").slice(0, 180)}"\n\nAbra o painel (SoFIA → Conversas) e clique em "assumir" para atender.${u ? `\n\n🏠 Unidade: *${u.nome}*` : ""}`;
    fs.appendFileSync(AVISOS_OUT_FILE, JSON.stringify({ numero, texto: aviso, em: Date.now() }) + "\n");
    marcarAtencao(telefone); // pinta a conversa de vermelho no painel até a recepção assumir
    conversa.avisouHumano = true; marcarConversas();
    console.log(`🙋 aviso "precisa de humano" enfileirado para ${numero} (contato ${tel}).`);
  } catch { /* best-effort */ }
}

const CUSTO_FILE = path.join(BASE_DIR, "sofia-custo.jsonl");
function registrarCusto(rec: { tipo: string; model?: string; inTok?: number; outTok?: number; usd?: number; tel?: string }) {
  try {
    fs.appendFileSync(CUSTO_FILE, JSON.stringify({
      em: new Date().toISOString(),
      tipo: rec.tipo,
      model: rec.model || "",
      tel: String(rec.tel || "").replace(/\D/g, ""), // telefone da conversa → painel soma o gasto por aluna
      inTok: rec.inTok || 0,
      outTok: rec.outTok || 0,
      usd: (typeof rec.usd === "number" && isFinite(rec.usd)) ? rec.usd : 0,
    }) + "\n");
  } catch { /* best-effort */ }
}
// Preço aproximado por modelo (US$ por 1 MILHÃO de tokens: entrada / saída).
// Usado para ESTIMAR o custo das chamadas fora da conversa (gerador, resumos,
// tags, follow-up), que usam a API messages e não trazem total_cost_usd. Ajustável.
// Preços de lista da Anthropic (nov/2026): Opus 5 = 5/25, Sonnet 5 = 2/10, Haiku 4.5 = 1/5, Haiku 5.5 = 0,10/0,50.
const PRECO_MODELO: Record<string, { in: number; out: number }> = {
  opus: { in: 5, out: 25 },
  sonnet: { in: 2, out: 10 },
  haiku: { in: 1, out: 5 },
  haiku55: { in: 0.1, out: 0.5 },
};
// SOF-11: o Haiku 5.5 pensa antes de responder se ninguém disser que não; nas chamadas
// curtas (resumo, tags: 120–300 tokens) o pensamento comeria a resposta. Desligado.
function semPensar(model: string): { thinking?: { type: "disabled" } } {
  return /haiku-5/i.test(String(model || "")) ? { thinking: { type: "disabled" } } : {};
}
function custoUSD(model: string, inTok: number, outTok: number): number {
  const m = String(model || "").toLowerCase();
  if (m.includes("haiku-5")) return (inTok / 1e6) * PRECO_MODELO.haiku55.in + (outTok / 1e6) * PRECO_MODELO.haiku55.out;
  const p = m.includes("opus") ? PRECO_MODELO.opus : m.includes("haiku") ? PRECO_MODELO.haiku : PRECO_MODELO.sonnet;
  return (inTok / 1e6) * p.in + (outTok / 1e6) * p.out;
}
// Registra o uso de uma chamada messages.create (usage → tokens + custo estimado).
function registrarUso(tipo: string, model: string, resp: any) {
  try {
    const u: any = (resp && resp.usage) || {};
    const inTok = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    const outTok = u.output_tokens || 0;
    registrarCusto({ tipo, model, inTok, outTok, usd: custoUSD(model, inTok, outTok) });
  } catch { /* best-effort */ }
}

// Semeadura: prompt/extração/mídias são editáveis pelo painel e ficam FORA do Git
// (sofia-*.txt no .gitignore). O conteúdo base mora nos sofia-*.default.txt
// (versionados). Se o arquivo "vivo" não existir (clone novo, ou o git pull que
// removeu do índice apagou o arquivo), copiamos do .default — assim nunca caímos
// no PROMPT_PADRAO por acidente e um clone novo já sobe com o prompt atual.
const comDefault = (p: string) => p.replace(/\.txt$/, ".default.txt");
function semearSeFaltar(vivo: string) {
  try { const base = comDefault(vivo); if (!fs.existsSync(vivo) && fs.existsSync(base)) fs.copyFileSync(base, vivo); }
  catch { /* best-effort */ }
}

// ══════════════════════════════════════════════════════════════════════════
// RETRY — repete automaticamente quando a API está sobrecarregada (429/529)
// A API pode responder "Overloaded" em picos; em vez de quebrar, esperamos
// um pouco (com tempo crescente) e tentamos de novo, algumas vezes.
// ══════════════════════════════════════════════════════════════════════════
// SOF-09: sem crédito ou chave recusada não é passageiro — não insiste e avisa a
// equipe uma vez (quem avisa é o sofia-listener, por definirAvisoContaIA).
let avisarContaIA: ((titulo: string, corpo: string, motivo: string) => unknown) | null = null;
export function definirAvisoContaIA(fn: (titulo: string, corpo: string, motivo: string) => unknown) { avisarContaIA = fn; }
const contaIA = iaConta.criarAvisoConta((t: string, c: string, m: string) => avisarContaIA && avisarContaIA(t, c, m));
async function comRetry<T>(fn: () => Promise<T>, tentativas = 5): Promise<T> {
  for (let i = 0; i < tentativas; i++) {
    try {
      const r = await fn();
      contaIA.ok();
      return r;
    } catch (err: any) {
      const motivoConta = contaIA.falhou(err);
      if (motivoConta) { console.log(`⚠️  IA parada (${motivoConta}): não adianta repetir — equipe avisada.`); throw err; }
      const status = err?.status;
      const ehTemporario = status === 429 || status === 529 || status >= 500;
      if (!ehTemporario || i === tentativas - 1) throw err; // erro definitivo ou acabaram as tentativas
      const esperaMs = Math.min(1000 * 2 ** i, 15000) + Math.random() * 500; // 1s, 2s, 4s, 8s...
      console.log(`⚠️  API sobrecarregada (${status}). Tentando de novo em ${Math.round(esperaMs / 1000)}s...`);
      await new Promise((r) => setTimeout(r, esperaMs));
    }
  }
  throw new Error("comRetry: esgotou as tentativas"); // inalcançável, só para o TypeScript
}

// ══════════════════════════════════════════════════════════════════════════
// 1) LINKS E MÍDIAS
// ══════════════════════════════════════════════════════════════════════════
// URLs das imagens. Editáveis pela telinha (editor) via arquivo sofia-midias.txt.
// Ordem de prioridade: sofia-midias.txt → variável de ambiente → padrão abaixo.
function lerMidias(): Record<string, string> {
  try {
    const arq = path.join(BASE_DIR, "sofia-midias.txt");
    semearSeFaltar(arq);
    const txt = fs.readFileSync(arq, "utf-8");
    const m: Record<string, string> = {};
    for (const l of txt.split("\n")) {
      const i = l.indexOf("=");
      if (i > 0) m[l.slice(0, i).trim()] = l.slice(i + 1).trim();
    }
    return m;
  } catch {
    return {};
  }
}
// Lê as imagens/links FRESCOS a cada envio — assim trocar a imagem ou o link no
// painel passa a valer SEM reiniciar a SoFIA (igual ao prompt, que já é relido).
// Sem imagem definida (arquivo vivo / env vazios) a Sofia simplesmente não envia
// a imagem — nada de imagem de outra unidade.
function midiasAtuais(u?: Unidade | null) {
  // SOF-21: loja que não é a principal usa SÓ as mídias dela (nunca a grade de outra loja).
  if (u && !u.principal) return { grade_imagem: u.midias.grade_imagem || "", grade_link: u.midias.grade_link || "", precos_imagem: u.midias.precos_imagem || "", precos_link: u.midias.precos_link || "" };
  const _mid = lerMidias();
  return {
    grade_imagem: _mid.grade_imagem || process.env.MIDIA_GRADE_IMG || "",
    grade_link: _mid.grade_link || process.env.MIDIA_GRADE_LINK || "",
    precos_imagem: _mid.precos_imagem || process.env.MIDIA_PRECOS_IMG || "",
    precos_link: _mid.precos_link || process.env.MIDIA_PRECOS_LINK || "",
  };
}

// Tabela única: a da loja principal; se ela não tem, a de outra loja que tenha (é a mesma tabela).
function midiasDaTabelaUnica() {
  const M = midiasAtuais();
  if (M.precos_imagem || M.precos_link) return M;
  const u = lerUnidades().find((x) => !x.principal && (x.midias.precos_imagem || x.midias.precos_link));
  return u ? midiasAtuais(u) : M;
}

// ══════════════════════════════════════════════════════════════════════════
// 2) GRADE DE HORÁRIOS EM QUE HÁ AULA (0=domingo ... 6=sábado)
// ══════════════════════════════════════════════════════════════════════════
// A SoFIA descobre QUE horários existem em cada dia DIRETO DO EVO (via /api/slots do
// formulário — a mesma fonte da vaga). Assim CADA unidade usa a SUA grade real, sempre
// em sincronia, sem ninguém manter nada à mão. A grade abaixo (SOFIA_GRADE no .env ou
// sofia-grade.json no SOFIA_DIR) é só uma RESERVA OPCIONAL, usada se o EVO não responder
// naquele instante. Sem reserva e com o EVO fora, a SoFIA NÃO rejeita por existência —
// a marcação valida ao vivo no EVO.
const GRADE_FILE = path.join(BASE_DIR, "sofia-grade.json");
// Aceita {0..6:[...]} (chaves número ou string), filtra só "HH:MM" válidos.
function normalizarGrade(o: unknown): Record<number, string[]> {
  const g: Record<number, string[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  if (o && typeof o === "object") {
    for (let d = 0; d <= 6; d++) {
      const v = (o as Record<string, unknown>)[d] ?? (o as Record<string, unknown>)[String(d)];
      if (Array.isArray(v)) g[d] = v.filter((x): x is string => typeof x === "string" && /^\d{1,2}:\d{2}$/.test(x));
    }
  }
  return g;
}
// Reserva configurada (SOFIA_GRADE no .env, ou sofia-grade.json no SOFIA_DIR — o painel
// edita, vale sem reiniciar). Devolve null se NADA estiver configurado; aí a SoFIA é
// tolerante quando o EVO falha (não inventa a grade de outra unidade).
function lerGradeConfigurada(): Record<number, string[]> | null {
  let doArquivo = "";
  try { doArquivo = fs.readFileSync(GRADE_FILE, "utf-8"); } catch { /* sem arquivo */ }
  for (const raw of [process.env.SOFIA_GRADE, doArquivo]) {
    if (!raw) continue;
    try {
      const g = normalizarGrade(JSON.parse(raw));
      if (Object.values(g).some((a) => a.length)) return g; // só usa se tiver ao menos 1 horário
    } catch { /* JSON inválido → tenta a próxima fonte */ }
  }
  return null;
}
const DIAS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

// ══════════════════════════════════════════════════════════════════════════
// 3) FERRAMENTAS
// ══════════════════════════════════════════════════════════════════════════
function json(obj: unknown) { return { content: [{ type: "text" as const, text: JSON.stringify(obj) }] }; }

// Antecedência mínima (em horas) para agendar em DIA ÚTIL. Editável no painel
// (SoFIA → Configuração → Memória e operação), que grava em
// Experimental/data/sofia-antecedencia-horas.txt. O listener roda com cwd no
// ChatBot, então o arquivo fica em ../Experimental/data. Sem arquivo → 4h.
const ANTEC_FILE = path.join(process.cwd(), "..", "Experimental", "data", "sofia-antecedencia-horas.txt");
function antecedenciaHoras(u?: Unidade | null): number {
  const arq = u && !u.principal ? path.join(u.expDir, "data", "sofia-antecedencia-horas.txt") : ANTEC_FILE; // SOF-21: a da loja escolhida
  try {
    const n = parseFloat(String(fs.readFileSync(arq, "utf-8")).trim().replace(",", "."));
    if (isFinite(n) && n >= 0) return n;
  } catch { /* sem arquivo → padrão */ }
  return 4;
}

// Busca a grade REAL do EVO (via /api/slots que o formulário expõe): mapa
// data(AAAA-MM-DD) -> lista de slots { time, activityDate, disponivel, freeSpots }.
// Devolve null se a rede/serviço falhar — aí o chamador usa o fallback local.
async function buscarSlots(u?: Unidade | null): Promise<Record<string, any[]> | null> {
  const base = process.env.SOFIA_BOOK_URL || "";
  const slotsUrl = u ? u.slotsUrl : (process.env.SOFIA_SLOTS_URL || base.replace(/\/api\/book-sofia\/?$/, "/api/slots")); // SOF-21: a grade da loja escolhida
  try {
    const r = await comRetry(async () => {
      const resp = await fetch(slotsUrl + "?days=30", { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20000) }); // sem limite, um formulário travado prendia todas as conversas · o formulário corta na janela da loja (AGE-08)
      if (resp.status >= 500) throw Object.assign(new Error(`slots ${resp.status}`), { status: resp.status });
      return resp;
    });
    const j: any = await r.json().catch(() => ({}));
    return (j && j.dias) || {};
  } catch (e: any) {
    console.log("⚠️  buscarSlots falhou:", e?.message ?? e);
    return null;
  }
}
// Horários (HH:MM) que EXISTEM num dia, direto do EVO (a grade real da unidade).
//  - string[] (mesmo os cheios) quando o feed cobre essa data;
//  - []   quando a data está DENTRO do alcance do feed mas sem aula (dia fechado);
//  - null quando o feed está indisponível/vazio, ou a data está FORA do alcance —
//    aí o chamador usa a reserva configurada ou é tolerante (não rejeita).
async function horariosDoDiaEvo(dataISO: string, u?: Unidade | null): Promise<string[] | null> {
  const dias = await buscarSlots(u);
  if (!dias) return null;
  const keys = Object.keys(dias);
  if (keys.length === 0) return null;
  if (Array.isArray(dias[dataISO])) return dias[dataISO].map((s: any) => String(s.time).slice(0, 5));
  keys.sort();
  if (dataISO >= keys[0] && dataISO <= keys[keys.length - 1]) return []; // no alcance, sem aula
  return null; // fora do alcance do feed
}

// Imagens que a Sofia pediu para enviar NESTA resposta. O listener (WhatsApp)
// drena esta fila logo após responderComMemoria e envia as imagens de verdade.
// (é resetada no início de cada responderComMemoria; o listener serializa as
// mensagens, então não há corrida entre conversas.)
// Cada imagem pedida nesta resposta guarda o arquivo (imagem) E o link que a SoFIA
// cita no texto. O listener usa o link para soltar a foto logo DEPOIS da bolha que a
// anuncia (ex.: "aqui está a grade: <link>"), em vez de jogar tudo no fim.
let _midiasDaVez: { imagem: string; link: string }[] = [];
export function drenarMidias(): { imagem: string; link: string }[] { const m = _midiasDaVez; _midiasDaVez = []; return m; }

// SOF-21: de que loja(s) é a aluna — etiqueta da unidade no contato; sem ela, o Fitily de
// cada loja; sem saber, todas (a recepção das duas é avisada). Uma loja só → [].
async function lojasDaAluna(telefone: string): Promise<Unidade[]> {
  const lista = lerUnidades();
  if (lista.length < 2) return [];
  // 1º a marca que a sincronização de cada loja grava (alunaUn): a etiqueta da loja entra também
  // em quem só AGENDOU lá, então só vale quando não há marca nenhuma
  const marca = contatoDoTelefone(telefone)?.alunaUn || {};
  let us = lista.filter((u) => marca && typeof marca === "object" && marca[u.id]);
  if (!us.length) { const tags = tagsDoContato(telefone); us = lista.filter((u) => tags.includes(chaveTag(u.tag))); }
  if (!us.length) { try { us = await sofiaUnidades.lojasDaAlunaNoFitily(telefone, lista); } catch { us = []; } }
  return us.length ? us : lista;
}

// ══ SOF-21: UMA SoFIA para duas ou mais lojas ════════════════════════════════
// Com sofia-unidades.json (2+ unidades), as ferramentas ganham "unidade" e cada uma
// usa a grade, o formulário, as mídias e a recepção da loja escolhida. Sem o arquivo
// (todas as lojas de hoje), as ferramentas são exatamente as de antes.
const UNIDADES_INICIO: Unidade[] = sofiaUnidades.lerUnidades();
_modoMulti = UNIDADES_INICIO.length >= 2;
try { // arquivo existe mas não deu 2 unidades válidas → a SoFIA atende uma loja só: avisa no log
  if (fs.existsSync(sofiaUnidades.arquivo()) && UNIDADES_INICIO.length < 2)
    console.log("⚠️  sofia-unidades.json existe, mas sem 2 unidades válidas (principal com SOFIA_BOOK_URL; a outra com a pasta e o SOFIA_BOOK_URL no ChatBot/.env dela) — a SoFIA está atendendo UMA loja só.");
  else if (UNIDADES_INICIO.length >= 2) console.log(`🏬 SoFIA de ${UNIDADES_INICIO.length} lojas: ${UNIDADES_INICIO.map((u) => u.nome + (u.principal ? " (principal)" : "") + (u.recepcao ? "" : " — SEM WhatsApp da recepção")).join(" · ")}`);
} catch { /* só log */ }
const PARAM_UNIDADE = UNIDADES_INICIO.length >= 2
  ? { unidade: z.string().optional().describe(`Unidade da aula: ${UNIDADES_INICIO.map((u) => u.nome).join(" ou ")}. Use a unidade que ela escolheu (a SoFIA pergunta logo depois de se apresentar; se ela ainda não disse, pergunte antes de chamar) e passe aqui. Sem ela, a ferramenta devolve faltando=unidade.`) }
  : {};
// SOF-21: a loja desta conversa, sem perguntar: a já escolhida ou a etiqueta de loja do contato.
// Uma loja só, ou sem saber → null (os avisos vão para o número configurado, como sempre).
function unidadeDoContato(telefone: string, conv?: Conversa | null): Unidade | null {
  const lista = lerUnidades();
  if (lista.length < 2) return null;
  const c = conv !== undefined ? conv : (conversas.get(telefone) || null);
  if (c?.unidade) { const u = acharUnidade(c.unidade, lista); if (u) return u; }
  const tags = tagsDoContato(telefone);
  const us = lista.filter((x) => tags.includes(chaveTag(x.tag)));
  return us.length === 1 ? us[0] : null;
}

// sim=true: o simulador do painel (não lê nem grava a conversa/etiquetas de uma lead de verdade).
// porEtiqueta: só remarcar/desmarcar (a aula que já existe é da loja da etiqueta). Para ver a
// grade, as vagas ou AGENDAR, a etiqueta de uma aula antiga NÃO escolhe a loja sozinha — ela
// pode querer a outra agora; a SoFIA confirma (contextoUnidades avisa qual foi a última).
// fixar=false: só consulta (vagas, grade, preços, desmarcar) — usa a loja pedida, mas NÃO grava na conversa
// nem na etiqueta: olhar a grade de uma loja não é escolher a loja (só escolher_unidade e o agendamento
// escolhem). Senão, quem agendou numa loja e só perguntou o preço da outra perdia a etiqueta da dela.
function unidadeDaConversa(nome?: string, sim = false, porEtiqueta = false, fixar = true): { u: Unidade | null; pedir?: ReturnType<typeof json> } {
  const lista = lerUnidades();
  // A SoFIA subiu com duas lojas, mas agora não consegue ler as unidades (arquivo editado à mão,
  // .env de uma loja sendo regravado): NÃO cai na loja principal — marcaria na loja errada.
  if (lista.length < 2 && _modoMulti) { console.log("⚠️  unidades indisponíveis agora (sofia-unidades.json ou o .env de uma loja) — não escolhi loja."); return { u: null, pedir: json({ indisponivel: true, nota: "Agora não consigo ver as unidades para ver a grade, as vagas ou agendar. Peça desculpas, diga que a recepção vai confirmar com ela e NÃO diga que marcou." }) }; }
  if (lista.length < 2) return { u: null };
  const conv = sim ? null : _conversaDaVez;
  let u = acharUnidade(nome, lista);
  const explicita = !!u; // a ferramenta disse a loja (não veio da escolha antiga nem da etiqueta)
  // nome que não bate com nenhuma (ou com as duas): pergunta — nunca cai na escolha antiga
  if (!u && String(nome || "").trim()) return { u: null, pedir: json({ faltando: "unidade", unidades: lista.map((x) => x.nome), nota: `Não reconheci a unidade "${String(nome).slice(0, 40)}". Pergunte qual delas ela quer (${lista.map((x) => x.nome).join(" ou ")}) e chame de novo com o nome exato.` }) };
  if (!u && conv?.unidade) u = acharUnidade(conv.unidade, lista);
  // Agendar sem dizer a loja, depois de ela ter olhado as vagas/grade da OUTRA loja: não marca na
  // escolhida antes (o horário pode ser da grade da outra) — pergunta.
  if (u && !explicita && fixar && !porEtiqueta && conv?.unidadeVista && conv.unidadeVista !== u.id) {
    const v = acharUnidade(conv.unidadeVista, lista);
    return { u: null, pedir: json({ faltando: "unidade", unidades: lista.map((x) => x.nome), nota: `Ela tinha escolhido a ${u.nome}, mas depois olhou as vagas/grade da ${v ? v.nome : "outra unidade"}. Confirme em qual unidade ela quer a aula e chame de novo com 'unidade'.` }) };
  }
  if (!u && !sim && porEtiqueta) { // a etiqueta da unidade entra no contato quando ele agenda (painel)
    const tags = tagsDoContato(_telefoneDaVez || "");
    const c = lista.filter((x) => tags.includes(chaveTag(x.tag)));
    if (c.length === 1) u = c[0];
  }
  if (!u) return { u: null, pedir: json({ faltando: "unidade", unidades: lista.map((x) => x.nome), nota: `Pergunte qual unidade ela quer (${lista.map((x) => x.nome).join(" ou ")}) — para a aula${tabelaUnica() ? " ou a grade" : ", a grade ou os preços"} — e chame de novo com 'unidade'. Se ela perguntar o endereço, informe o das unidades conforme o prompt.` }) };
  if (conv && fixar && conv.unidade !== u.id) { conv.unidade = u.id; marcarConversas(); etiquetaDaUnidade(_telefoneDaVez || "", u); }
  // a última loja que ela OLHOU (vagas, grade, preços) — o agendamento sem loja confere com ela
  if (conv && !fixar && !porEtiqueta && conv.unidadeVista !== u.id) { conv.unidadeVista = u.id; marcarConversas(); }
  if (conv && fixar && !porEtiqueta && conv.unidadeVista) { delete conv.unidadeVista; marcarConversas(); } // escolheu/agendou: resolvido
  return { u };
}
// SOF-21: ela escolheu (ou trocou) a loja → o painel da principal põe a etiqueta da unidade no
// contato (e tira a da outra loja, se ela não é aluna de lá). Vai pela mesma fila de eventos
// das outras etiquetas da SoFIA (sofia-eventos.jsonl). Com a etiqueta, o resgate pelo robô sai
// pelo WhatsApp do Studio certo e o Funil conta a conversa na loja certa.
function etiquetaDaUnidade(telefone: string, u: Unidade) {
  const tel = String(telefone || "").replace(/\D/g, "");
  if (!tel || !u || !u.tag) return;
  try { fs.appendFileSync(path.join(BASE_DIR, "sofia-eventos.jsonl"), JSON.stringify({ telefone: tel, nome: "", tag: u.tag, avisarWpp: "", motivo: "unidade", extra: u.id, em: Date.now() }) + "\n", "utf8"); }
  catch (e: any) { console.log("⚠️  etiqueta da unidade não enfileirada:", e?.message ?? e); }
}

const escolherUnidade = tool(
  "escolher_unidade",
  "Chame assim que a lead disser em qual unidade quer ser atendida (resposta à pergunta da unidade logo após a sua apresentação, ou quando ela trocar de unidade). Grava a unidade da conversa e põe a etiqueta da loja no contato. Não envia nada à lead.",
  { ...PARAM_UNIDADE },
  async ({ unidade, __sim }: any) => {
    const un = unidadeDaConversa(unidade, !!__sim);
    if (un.pedir) return un.pedir;
    return json({ ok: true, unidade: un.u ? un.u.nome : "" });
  },
);

const enviarMidia = tool(
  "enviar_midia",
  "Envia uma imagem para a usuária. 'grade' = grade de horários; 'precos' = tabela de preços 2026.",
  { tipo: z.enum(["grade", "precos"]).describe("Qual imagem enviar"), ...PARAM_UNIDADE },
  async ({ tipo, unidade }: any) => {
    const unica = tipo === "precos" && tabelaUnica(); // mesma tabela nas lojas: não precisa da unidade
    const un = unica ? { u: null } as ReturnType<typeof unidadeDaConversa> : unidadeDaConversa(unidade, false, false, false);
    if (un.pedir) return un.pedir;
    const M = unica ? midiasDaTabelaUnica() : midiasAtuais(un.u);
    const url = tipo === "grade" ? M.grade_imagem : M.precos_imagem;
    const link = tipo === "grade" ? M.grade_link : M.precos_link;
    if (url) _midiasDaVez.push({ imagem: url, link }); // o listener envia a foto logo após a bolha que cita o link
    // SOF-21: loja sem a imagem/link cadastrados — não deixa a SoFIA dizer que mandou.
    if (!url && !link && (un.u || unica)) return json({ enviada: false, nota: `A ${tipo === "grade" ? "grade" : "tabela de preços"}${un.u ? ` da unidade ${un.u.nome}` : ""} ainda não está cadastrada: NÃO diga que enviou. ${tipo === "grade" ? "Use consultar_vaga para dizer os horários com vaga do dia que ela quiser." : "Dê o valor do prompt e diga que a recepção envia a tabela."}` });
    console.log(`🖼️  [ENVIAR IMAGEM] ${tipo}: ${url}`);
    return { content: [{ type: "text", text: `Imagem "${tipo}" enviada. Link: ${link}` }] };
  },
);

const verificarDisponibilidade = tool(
  "verificar_disponibilidade",
  "Verifica se dia/horário da aula experimental são válidos, aplicando a regra de antecedência. " +
    "SEMPRE use antes de confirmar agendamento. Nunca invente horário — use só o que retornar aqui. " +
    "É PROIBIDO dizer que um horário 'está ok/certinho/dá certo/disponível' — e PROIBIDO pedir nome/e-mail — " +
    "sem ANTES ter chamado consultar_vaga (vaga) E verificar_disponibilidade para EXATAMENTE aquele dia e horário.",
  {
    data_desejada: z.string().describe("Data no formato AAAA-MM-DD, ex: '2026-07-30'"),
    horario_desejado: z.string().describe("Horário no formato HH:MM, ex: '08:15'"),
    ...PARAM_UNIDADE,
  },
  async ({ data_desejada, horario_desejado, unidade, __sim }: any) => {
    const un = unidadeDaConversa(unidade, !!__sim, false, false);
    if (un.pedir) return un.pedir;
    const agora = new Date();
    const alvo = new Date(`${data_desejada}T${horario_desejado}:00-03:00`);
    const diaSemana = alvo.getDay();
    const hh = String(horario_desejado).slice(0, 5);
    // QUE horários existem no dia: PRIMEIRO do EVO (feed real da unidade — cada franquia
    // tem a sua grade, sempre em sincronia, sem manutenção). Se o feed não cobrir a data
    // (vazio/fora do alcance), usa a RESERVA configurada (SOFIA_GRADE/sofia-grade.json)
    // se houver; senão, NÃO checa existência aqui — a marcação valida ao vivo no EVO
    // (assim nunca dizemos "não existe" por causa de um soluço do feed).
    let slots: string[] | null = await horariosDoDiaEvo(data_desejada, un.u);
    if (slots === null && !(un.u && !un.u.principal)) { // a reserva configurada é da loja principal
      const reserva = lerGradeConfigurada();
      slots = reserva ? (reserva[diaSemana] ?? []) : null;
    }
    if (slots !== null) {
      if (slots.length === 0)
        return json({ valido: false, motivo: `Não há aula na ${DIAS[diaSemana]}.`, opcoes_do_dia: [] });
      if (!slots.includes(hh))
        return json({ valido: false, motivo: `${horario_desejado} não existe na ${DIAS[diaSemana]}.`, opcoes_do_dia: slots });
    }

    // Regra única de antecedência (todo dia igual): basta a aula EXISTIR, ter vaga e
    // faltar pelo menos N horas (N editável no painel, padrão 4h). Não há mais trava
    // especial de fim de semana — se a unidade tem aula no sábado com vaga, a SoFIA
    // oferece. Domingo (ou qualquer dia sem aula) já cai fora na checagem de existência.
    const minH = antecedenciaHoras(un.u);
    const horas = (alvo.getTime() - agora.getTime()) / 3_600_000;
    if (horas < minH)
      return json({ valido: false, motivo: `É preciso pelo menos ${minH}h de antecedência.`, opcoes_do_dia: slots ?? [] });
    return json({ valido: true, dia_semana: DIAS[diaSemana], horario: horario_desejado });
  },
);

// SOF-18: mais de uma pessoa na mesma conversa (mãe e filha, amigas). A trava contra
// marcar duas vezes vale POR PESSOA (mesmo e-mail ou mesmo nome completo), não por
// conversa. A 2ª pessoa em diante precisa do telefone DELA (o desta conversa é de quem
// está falando); só usa o desta conversa se a lead disser que a outra pessoa não tem
// telefone próprio. Bueno, 11/12/2026: a SoFIA marcou a mãe, a trava devolveu "já
// agendado" para a filha e a SoFIA disse que a filha "já tinha experimental ativa".
export const MAX_PESSOAS_POR_CONVERSA = 3;
export function quemAgendar(agendados: { nome: string; email: string; telefone: string }[] | undefined, jaAgendouNaConversa: boolean, nome: string, email: string, telInformado: string, telConversa: string, semTelefoneProprio: boolean): { ja?: { nome: string; telefone: string }; faltando?: string; telefone?: string; limite?: boolean } {
  const sem = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const dig = (v) => { let d = String(v || "").replace(/\D/g, ""); if (d.length === 10 || d.length === 11) d = "55" + d; return d; };
  const lista = agendados || [];
  // Conversa que já agendou antes de existir a lista (aberta antes da atualização): fica como era.
  if (jaAgendouNaConversa && !lista.length) return { ja: { nome: "", telefone: dig(telConversa) } };
  const mesma = lista.find((a) => (email && sem(a.email) === sem(email)) || (sem(a.nome) && sem(a.nome) === sem(nome)));
  if (mesma) return { ja: { nome: mesma.nome, telefone: mesma.telefone } };
  if (!lista.length) return { telefone: telConversa }; // 1ª pessoa: o telefone desta conversa
  // No máximo 3 pessoas por conversa (quem fala + 2): o telefone das outras vem da conversa,
  // então sem teto daria para marcar aula para números de estranhos. (decisão do dono, 11/12/2026)
  if (lista.length >= MAX_PESSOAS_POR_CONVERSA) return { limite: true };
  const conv = dig(telConversa), tel = dig(telInformado);
  if (tel && tel !== conv) {
    if (tel.length < 12 || tel.length > 13) return { faltando: "telefone_da_outra_pessoa" };
    return { telefone: tel };
  }
  if (semTelefoneProprio) return { telefone: telConversa };
  return { faltando: "telefone_da_outra_pessoa" };
}

const solicitarAgendamento = tool(
  "solicitar_agendamento",
  "AGENDA a aula experimental no sistema (EVO) DE VERDADE. Chame só DEPOIS de ter " +
    "horário válido (via verificar_disponibilidade), nome completo e e-mail — e chame NA MESMA " +
    "resposta em que tiver os três, sem fazer outra pergunta antes (a de indicação vem depois " +
    "do agendamento; se ela parar de responder, a aula já fica marcada). Aja conforme " +
    "o retorno: ok=agendado (confirme com alegria); lotada=ofereça as 'alternativas' e, " +
    "quando a aluna escolher, chame de novo com o novo horário; erro=peça para falar com a " +
    "secretária; faltando=peça só o dado que faltou (não invente nada) e chame de novo com ele. " +
    "Data de nascimento: se a lead já informou (o prompt da loja pode pedir junto com nome e e-mail), passe em " +
    "'nascimento' (AAAA-MM-DD); se o retorno vier com faltando=nascimento, pergunte e chame de novo com ela. " +
    "MAIS DE UMA PESSOA (mãe e filha, amigas): marque UMA de cada vez (uma chamada por pessoa). O telefone " +
    "desta conversa é de quem está falando — para a OUTRA pessoa, peça o telefone DELA com DDD junto com nome " +
    "completo e e-mail e passe em 'telefone'. faltando=telefone_da_outra_pessoa → pergunte o telefone (com DDD) " +
    "daquela pessoa e chame de novo; só se a lead disser que a outra pessoa NÃO tem telefone próprio, chame de novo " +
    "com sem_telefone_proprio=true. ja_agendado=true quer dizer que ESSA MESMA pessoa você já marcou agora, nesta " +
    "conversa (não é uma aula antiga): só confirme o que já foi marcado — NUNCA diga que ela 'já tinha experimental'. " +
    "No máximo 3 pessoas por conversa (quem está falando + 2): limite_pessoas=true → diga com carinho que a recepção " +
    "vai ajudar com as outras pessoas (ela já foi avisada) e mande o link_recepcao.",
  {
    nome_completo: z.string(),
    email: z.string(),
    data: z.string().describe("AAAA-MM-DD"),
    horario: z.string().describe("HH:MM"),
    telefone: z.string().optional().describe("Telefone com DDD da OUTRA pessoa, quando você marca mais alguém além de quem está conversando (filha, amiga). Para quem está conversando, não precisa."),
    sem_telefone_proprio: z.boolean().optional().describe("true só se a lead disser que a outra pessoa não tem telefone próprio (aí usa o desta conversa)"),
    indicacao: z.string().optional(),
    nascimento: z.string().optional().describe("Data de nascimento AAAA-MM-DD — passe sempre que a lead tiver informado; obrigatória quando o retorno pedir (faltando=nascimento)"),
    ...PARAM_UNIDADE,
  },
  async ({ nome_completo, email, data, horario, telefone, sem_telefone_proprio, nascimento, unidade }: any) => {
    const conversa = _conversaDaVez;
    const un = unidadeDaConversa(unidade);
    if (un.pedir) return un.pedir;
    // Validação leve — não inventa dados; pede o que faltar.
    if (!nome_completo || nome_completo.trim().split(/\s+/).length < 2) return json({ faltando: "nome_completo" });
    if (!email || !/\S+@\S+\.\S+/.test(email)) return json({ faltando: "email" });
    if (!data || !horario) return json({ faltando: "horario" });
    // Telefone CONFIÁVEL desta conversa vem do listener (resolve o "@lid"); só usa o do modelo se faltar.
    const telConversa = _telefoneDaVez || (conversa?.agendados?.length ? "" : telefone) || "";
    // SOF-18: a trava contra marcar duas vezes vale por PESSOA; a 2ª pessoa precisa do telefone dela.
    const q = quemAgendar(conversa?.agendados, !!conversa?.resumoEnviado, nome_completo, email, telefone || "", telConversa, !!sem_telefone_proprio);
    if (q.ja) return json({ ok: true, ja_agendado: true, mesma_pessoa_marcada_agora_nesta_conversa: true });
    if (q.faltando) return json({ faltando: q.faltando });
    if (q.limite) {
      // 4ª pessoa em diante: a recepção confere e marca (SOF-18)
      const quem = conversa?.agendados?.[0]?.nome || "a lead";
      const avisada = avisarRecepcao(_telefoneDaVez || "", "", false,
        `👥 *Pedido de aula para mais pessoas*\n\nContato: ${String(_telefoneDaVez || "").replace(/\D/g, "")} (${quem})\nPediu também: ${nome_completo}${telefone ? " — " + String(telefone).replace(/\D/g, "") : ""}\n\nA SoFIA já marcou ${MAX_PESSOAS_POR_CONVERSA} pessoas nesta conversa (o limite). Confira e marque à mão se for o caso.`, un.u);
      return json({ limite_pessoas: true, recepcao_avisada: avisada, link_recepcao: linkRecepcao(un.u) || undefined });
    }
    const tel = q.telefone || "";
    console.log("📋 [SOFIA VAI AGENDAR]", { nome_completo, email, data, horario, tel, outraPessoa: !!conversa?.agendados?.length });
    const nasc = /^\d{4}-\d{2}-\d{2}$/.test(String(nascimento || "").trim()) ? String(nascimento).trim() : "";
    const r = await bookNoEvo(tel, nome_completo, email, `${data} ${horario}`, "", { nascimento: nasc, unidade: un.u?.id || String(unidade || "") }); // sem a loja resolvida, o nome pedido segue: a trava do bookNoEvo não marca em outra
    if (conversa) { conversa.solicitou = true; marcarConversas(); } // a ferramenta cuidou → desliga o fallback automático
    if ("ok" in r) {
      const outra = !!conversa?.agendados?.length; // marcou para outra pessoa (não quem está falando)
      if (conversa) { conversa.resumoEnviado = true; (conversa.agendados = conversa.agendados || []).push({ nome: nome_completo, email, telefone: tel }); marcarConversas(); }
      if (outra) avisarRecepcao(_telefoneDaVez || "", "", false,
        `👥 *A SoFIA marcou aula para outra pessoa*\n\nQuem pediu: ${String(_telefoneDaVez || "").replace(/\D/g, "")} (${conversa?.agendados?.[0]?.nome || "lead"})\nMarcou para: ${nome_completo} — ${String(tel).replace(/\D/g, "")}${sem_telefone_proprio ? " (sem telefone próprio: o da conversa)" : ""}\nQuando: ${r.when}\n\nConfira se é mesmo família/amiga. Se não for, desmarque no sistema.`, un.u);
      return json({ ok: true, when: r.when });
    }
    if ("lotada" in r) return json({ lotada: true, alternativas: r.alternativas });
    // Fitily (FIT-06): pede a data de nascimento (ou o e-mail) que faltou.
    if ("faltando" in r) return json({ faltando: r.faltando.includes("nascimento") ? "nascimento" : r.faltando[0] || "email" });
    return json({ erro: true });
  },
);

// Consulta a LOTAÇÃO REAL da grade (turma cheia ou não) — via o /api/slots que o
// formulário já expõe. Diferente da verificar_disponibilidade (que só olha a
// grade/antecedência), esta sabe se a turma está lotada, ANTES de coletar dados.
const consultarVaga = tool(
  "consultar_vaga",
  "Verifica se um dia/horário da aula experimental TEM VAGA (turma não lotada), consultando a grade real. " +
    "Use ASSIM QUE a aluna informar o dia (e ANTES de pedir nome/e-mail), mesmo que ela não diga a hora — " +
    "passe qualquer hora do dia só para consultar. É PROIBIDO confirmar um horário ('está ok/certinho/dá certo') " +
    "ou pedir nome/e-mail sem ANTES chamar esta ferramenta para aquele dia/horário e receber vaga=true. Se a aluna " +
    "mudar de dia/horário durante a conversa, chame de novo para o NOVO dia/horário antes de confirmar. " +
    "Se vaga=true, prossiga. Se vaga=false, veja o 'motivo': 'inexistente' = NÃO há turma nesse horário naquele dia " +
    "(diga 'não temos turma às HH:MM nesse dia' — NUNCA diga que lotou); 'lotada' = a turma existe e está cheia. " +
    "Nos dois casos ofereça SOMENTE os " +
    "horários de 'disponiveis_do_dia' (os que têm vaga NAQUELE dia); se esse estiver vazio, use 'alternativas' " +
    "(outros dias). NUNCA ofereça horário que não esteja em disponiveis_do_dia/alternativas — não use a grade "
    + "para dizer o que está disponível. Complementa a verificar_disponibilidade (que só checa grade/antecedência).",
  { data: z.string().describe("AAAA-MM-DD"), horario: z.string().describe("HH:MM"), ...PARAM_UNIDADE },
  async ({ data, horario, unidade, __sim }: any) => {
    const un = unidadeDaConversa(unidade, !!__sim, false, false);
    if (un.pedir) return un.pedir;
    const hh = String(horario).slice(0, 5);
    const dias = await buscarSlots(un.u);
    // Se a grade não responder, NÃO trava o atendimento: segue (a
    // solicitar_agendamento ainda valida a vaga de verdade na hora de agendar).
    if (dias === null) return json({ vaga: null, indisponivel_checar: true });
    // Feed SEM NENHUM dia = a grade ainda não chegou/está "aquecendo" no formulário
    // (Render pode ter reiniciado e perdido a grade empurrada). NUNCA afirme que o
    // horário não existe nesse caso — deixe seguir e confirmar a vaga depois.
    if (Object.keys(dias).length === 0)
      return json({ vaga: null, indisponivel_checar: true, nota: "Não consegui conferir as vagas agora (grade indisponível). NÃO diga que o horário não existe nem que não tem vaga: diga que vai confirmar a disponibilidade e siga, ou que a secretária confirma." });
    const doDia: any[] = Array.isArray(dias[data]) ? dias[data] : [];
    const alvo = doDia.find((s) => String(s.time).slice(0, 5) === hh);
    // Alternativas com vaga: primeiro o mesmo dia, depois os próximos.
    const comVaga: string[] = [];
    const juntar = (arr: any[]) => arr.forEach((s) => { if (s && s.disponivel) comVaga.push(s.activityDate); });
    juntar(doDia);
    for (const d of Object.keys(dias).sort()) { if (d !== data) juntar(dias[d] || []); }
    const alternativas = comVaga.slice(0, 5);
    // Horários COM VAGA no MESMO dia pedido (para oferecer só o que dá pra marcar).
    const disponiveis_do_dia = doDia.filter((s) => s && s.disponivel).map((s) => String(s.time).slice(0, 5));
    if (alvo && alvo.disponivel) return json({ vaga: true, freeSpots: alvo.freeSpots, disponiveis_do_dia });
    if (alvo && !alvo.disponivel) return json({ vaga: false, motivo: "lotada", nota: `A turma das ${hh} existe nesse dia, mas está LOTADA. Diga que esse horário já lotou e ofereça só os horários de disponiveis_do_dia.`, disponiveis_do_dia, alternativas });
    return json({ vaga: false, motivo: "inexistente", nota: `NÃO existe turma às ${hh} nesse dia (não é lotação). Diga com naturalidade que não temos turma às ${hh} nesse dia — NUNCA diga que lotou — e ofereça só os horários de disponiveis_do_dia.`, disponiveis_do_dia, alternativas });
  },
);

// ══ ALUNA CONTRATADA → recepção (SOF-17) ═══════════════════════════════════
// A SoFIA não consulta nem altera nada da aluna (aulas, contrato, reposição,
// remarcação): avisa a recepção e manda à aluna o link do WhatsApp da recepção.
// (decisão do dono, 03/12/2026)
const chamarRecepcao = tool(
  "chamar_recepcao",
  "Use SÓ com ALUNA CONTRATADA (o contexto da conversa diz quando é aluna) que pedir para remarcar, desmarcar " +
    "ou trocar de horário, ou perguntar das aulas dela, do contrato, de reposição ou de trancamento. " +
    "Você NÃO consulta nem altera nada da aluna: esta ferramenta avisa a recepção e devolve o link do WhatsApp " +
    "da recepção. Aja pelo retorno: diga com carinho que a recepção vai chamá-la e mande o link de 'link' " +
    "(se vier vazio, use o link do WhatsApp da recepção que está no prompt). Não prometa horário nem reposição. " +
    "Se vier 'unidades' (ela é aluna de mais de uma loja), diga que as recepções foram avisadas e mande o link de cada uma.",
  { assunto: z.string().describe("Em poucas palavras, o que ela quer (ex.: remarcar a aula de quinta 7h)") },
  async ({ assunto }) => {
    const conv = _conversaDaVez;
    // SOF-21: SoFIA de duas lojas — a recepção da loja DELA (etiqueta da unidade; sem
    // etiqueta, o Fitily de cada loja). Aluna nas duas lojas, ou sem saber: as duas.
    let avisada = !!conv?.avisouRecepcao; // um aviso por conversa: a recepção não recebe repetido
    // já avisada: as lojas guardadas no 1º aviso (não consulta o Fitily de cada loja de novo — até 8 s por loja)
    const guardadas = avisada && Array.isArray(conv?.lojasRecepcao) ? lerUnidades().filter((u) => conv!.lojasRecepcao!.includes(u.id)) : [];
    const lojas = guardadas.length ? guardadas : await lojasDaAluna(_telefoneDaVez || "");
    if (!avisada) {
      avisada = lojas.length ? lojas.map((u) => avisarRecepcao(_telefoneDaVez || "", assunto, false, "", u)).some(Boolean) : avisarRecepcao(_telefoneDaVez || "", assunto);
      if (avisada && conv) { conv.avisouRecepcao = true; if (lojas.length) conv.lojasRecepcao = lojas.map((u) => u.id); marcarConversas(); }
    }
    if (lojas.length > 1) return json({ ok: true, recepcao_avisada: avisada, link: linkRecepcao(lojas[0]), unidades: lojas.map((u) => ({ unidade: u.nome, link: linkRecepcao(u) })) });
    return json({ ok: true, recepcao_avisada: avisada, link: linkRecepcao(lojas[0] || null) });
  },
);

// Desmarca a aula experimental de uma LEAD (idProspect) que avisou que não pode
// comparecer — marca "falta justificada" no EVO, o que LIBERA a vaga na grade.
const desmarcarExperimental = tool(
  "desmarcar_experimental",
  "DESMARCA a aula experimental de uma LEAD que avisou que não pode comparecer (libera a vaga na grade). " +
    "Use quando a lead que JÁ agendou a experimental disser que não vai poder ir ou pedir para remarcar. " +
    "O telefone é o da conversa atual (não precisa informar). Depois de desmarcar, ofereça a PRÓXIMA data " +
    "com vaga no MESMO horário que ela tinha (use consultar_vaga nos próximos dias). " +
    "Aja pelo retorno: ok=true e cancelado=true => desmarcou (siga oferecendo o novo horário); " +
    "motivo=prospect_nao_encontrado ou sem_experimental_ativa_nesse_dia => não havia aula ativa nesse dia " +
    "(confirme a data com a lead, com gentileza).",
  {
    data: z.string().describe("Data da aula que ela tinha, no formato AAAA-MM-DD"),
    horario: z.string().optional().describe("Horário da aula (HH:MM), se você souber"),
    ...PARAM_UNIDADE,
  },
  async ({ data, horario, unidade }: any) => {
    const un = unidadeDaConversa(unidade, false, true, false);
    if (un.pedir) return un.pedir;
    console.log("📋 [SOFIA VAI DESMARCAR EXPERIMENTAL]", { tel: _telefoneDaVez, data, horario, unidade: un.u?.id });
    const r = await apiFormulario("/api/desmarcar-experimental", {
      telefone: _telefoneDaVez || "", data, horario: horario || "", simular: false,
    }, un.u);
    // Unidade no Fitily (FIT-06): a integração não desmarca — avisa a recepção (uma vez por conversa).
    if (r?.motivo === "desmarcar_pela_recepcao") {
      const conv = _conversaDaVez;
      let avisada = !!conv?.avisouRecepcao;
      if (!avisada) {
        avisada = avisarRecepcao(_telefoneDaVez || "", `desmarcar a aula experimental de ${data}${horario ? " " + horario : ""}`, true, "", un.u);
        if (avisada && conv) { conv.avisouRecepcao = true; marcarConversas(); }
      }
      return json({ ...r, recepcao_avisada: avisada });
    }
    return json(r);
  },
);

// REMARCA a experimental de uma LEAD em UMA ÚNICA chamada: desmarca a antiga E
// matricula na nova turma de uma vez. Use ISTO no lugar de desmarcar+solicitar_agendamento
// quando a lead já disse o novo dia/horário — assim não corre o risco de desmarcar e
// esquecer de agendar a nova. O prospect já existe no EVO, então NÃO pede nome/e-mail.
const remarcarExperimental = tool(
  "remarcar_experimental",
  "REMARCA a aula experimental de uma LEAD em UMA ÚNICA chamada (desmarca a antiga E já agenda a nova). " +
    "USE ISTO (em vez de desmarcar_experimental + solicitar_agendamento) assim que você souber o NOVO dia/horário " +
    "que tem vaga (confirmado no consultar_vaga=true). O telefone é o da conversa atual e o nome/e-mail dela já " +
    "estão no cadastro — NÃO peça de novo. A ordem é segura: matricula a nova primeiro; só cancela a antiga se a nova der certo. " +
    "Aja pelo retorno: ok=true e remarcado=true => remarcou com sucesso (confirme com carinho o novo dia/horário); " +
    "motivo=turma_nova_nao_encontrada ou falha_ao_marcar_nova => a nova turma não deu (ofereça outro horário com vaga, a antiga continua de pé); " +
    "motivo=sem_experimental_ativa_no_dia_antigo => não achei aula ativa no dia antigo (confirme a data original com a lead).",
  {
    data_antiga: z.string().describe("Data da aula ATUAL dela (a que será desmarcada), AAAA-MM-DD"),
    horario_antigo: z.string().optional().describe("Horário da aula atual (HH:MM), se souber"),
    data_nova: z.string().describe("Data da NOVA aula, AAAA-MM-DD"),
    horario_novo: z.string().describe("Horário da NOVA aula (HH:MM), com vaga confirmada no consultar_vaga"),
    ...PARAM_UNIDADE,
  },
  async ({ data_antiga, horario_antigo, data_nova, horario_novo, unidade }: any) => {
    const un = unidadeDaConversa(unidade, false, true);
    if (un.pedir) return un.pedir;
    console.log("📋 [SOFIA VAI REMARCAR EXPERIMENTAL]", {
      tel: _telefoneDaVez, data_antiga, horario_antigo, data_nova, horario_novo,
    });
    const r = await apiFormulario("/api/remarcar-experimental", {
      telefone: _telefoneDaVez || "",
      data_antiga, horario_antigo: horario_antigo || "",
      data_nova, horario_novo, simular: false,
    }, un.u);
    return json(r);
  },
);

const servidor = createSdkMcpServer({
  name: "slimfit",
  version: "1.0.0",
  tools: [enviarMidia, verificarDisponibilidade, consultarVaga, solicitarAgendamento,
         chamarRecepcao, desmarcarExperimental, remarcarExperimental,
         ...(UNIDADES_INICIO.length >= 2 ? [escolherUnidade] : [])], // SOF-21: só com duas lojas
});

// ══════════════════════════════════════════════════════════════════════════
// 4) SYSTEM PROMPT — configuração completa da Sofia
// ══════════════════════════════════════════════════════════════════════════
// O prompt fica num ARQUIVO EXTERNO (sofia-prompt.txt), editável pela telinha web,
// para você mudar o comportamento da Sofia sem tocar no código nem reiniciar nada.
// Se o arquivo não existir, usamos PROMPT_PADRAO abaixo como reserva.
const PROMPT_FILE = path.join(BASE_DIR, "sofia-prompt.txt");

// Interruptor liga/desliga (controlado pela telinha). Se o arquivo disser "off",
// a Sofia fica em SILÊNCIO — não responde nada (você atende manualmente).
const ESTADO_FILE = path.join(BASE_DIR, "sofia-estado.txt");
function sofiaAtiva(): boolean {
  try {
    return fs.readFileSync(ESTADO_FILE, "utf-8").trim().toLowerCase() !== "off";
  } catch {
    return true; // sem arquivo = ligada (padrão)
  }
}

// ── ATENDIMENTO HUMANO (assumir conversa) ─────────────────────────────────────
// Quando VOCÊ responde manualmente uma aluna pelo WhatsApp, o listener (na VPS)
// chama assumirConversa(telefone). A Sofia então fica fora DAQUELA conversa por
// X minutos (configurável na telinha, arquivo sofia-pausa-min.txt).
const PAUSA_FILE = path.join(BASE_DIR, "sofia-pausa-min.txt");
function pausaMinutos(): number {
  try { const n = parseInt(fs.readFileSync(PAUSA_FILE, "utf-8").trim(), 10); return n > 0 ? n : 30; }
  catch { return 30; }
}
// ── CONTROLE HUMANO POR CONVERSA (interruptor no painel) ──────────────────────
// Diferente da pausa por tempo (assumirConversa): aqui é um interruptor PERSISTENTE
// por conversa, ligado/desligado no painel (aba Sofia → Conversas). Enquanto ligado
// para uma conversa, a Sofia NÃO responde AQUELA conversa (você conversa manualmente);
// as demais conversas seguem com a Sofia normalmente. Gravado em sofia-humano.json
// pelo painel e lido AQUI a cada mensagem — muda sem reiniciar.
const HUMANO_FILE = path.join(BASE_DIR, "sofia-humano.json");
const HUMANO_LOCK_FILE = path.join(BASE_DIR, "sofia-humano-lock.txt");
// Minutos da trava de atendimento humano (o painel grava; padrão 60 = 1 h).
function humanoLockMs(): number {
  try { const n = parseInt(String(fs.readFileSync(HUMANO_LOCK_FILE, "utf-8")).trim(), 10); if (isFinite(n) && n > 0) return n * 60_000; } catch {}
  return 60 * 60_000;
}
// Controle humano ATIVO = a conversa foi assumida no painel E ainda está dentro da
// trava. Passado o tempo, expira sozinha: a Sofia reassume a conversa. Aceita o
// valor legado (só o instante) além do novo formato { por, em }.
function controleHumanoAtivo(chave: string): boolean {
  try {
    const o = JSON.parse(fs.readFileSync(HUMANO_FILE, "utf-8"));
    const v = o && typeof o === "object" ? o[chave] : null;
    if (!v) return false;
    const em = (typeof v === "object") ? Number(v.em || 0) : Number(v || 0);
    if (!(em > 0)) return false;
    return (em + humanoLockMs()) > Date.now();
  } catch { return false; }
}

const assumidasAte = new Map<string, number>(); // telefone -> timestamp (ms) até quando a Sofia fica fora
export function assumirConversa(telefone: string) {
  assumidasAte.set(telefone, Date.now() + pausaMinutos() * 60_000);
  console.log(`🙋 Conversa com ${telefone} assumida por humano — Sofia fora por ${pausaMinutos()} min.`);
}
function conversaAssumida(telefone: string): boolean {
  const ate = assumidasAte.get(telefone);
  if (!ate) return false;
  if (Date.now() >= ate) { assumidasAte.delete(telefone); return false; } // tempo passou → Sofia reassume
  return true;
}

// ── "NÃO RESPONDER" (silenciar por número) ───────────────────────────────────
// Números que a SoFIA NUNCA responde sozinha — mesmo ligada e sem controle humano.
// Ela ainda RECEBE (aparece nas Conversas), roda as tags/automações e pode ser
// alvo de CAMPANHAS; só não gera resposta automática nem follow-up. O painel grava
// a lista (sofia-nao-responder.json, só dígitos) e o processo lê aqui a cada mensagem.
// Casa pelos ÚLTIMOS 8 dígitos, tolerando variação de DDI 55 / 9º dígito.
const NAORESP_FILE = path.join(BASE_DIR, "sofia-nao-responder.json");
function estaNaoResponder(telefone: string): boolean {
  try {
    const arr = JSON.parse(fs.readFileSync(NAORESP_FILE, "utf-8"));
    if (!Array.isArray(arr)) return false;
    const alvo = String(telefone || "").replace(/\D/g, "");
    if (!alvo) return false;
    const a8 = alvo.slice(-8);
    return arr.some((x: any) => { const d = String(x).replace(/\D/g, ""); return d.length >= 8 && d.slice(-8) === a8; });
  } catch { return false; }
}

// A Sofia deve responder ESTA conversa agora? (ligada, fora da lista "não responder",
// sem controle humano e sem handoff por tempo). Usado pelo listener p/ o aviso de
// "só texto" no áudio e para pular o follow-up.
export function deveResponder(telefone: string): boolean {
  return sofiaAtiva() && !estaNaoResponder(telefone) && !controleHumanoAtivo(telefone)
    && !conversaAssumida(telefone) && !recepcaoAtendendo(telefone);
}

// Registra uma mensagem na memória SEM a Sofia responder. Usado quando ela está
// pausada (assumida por humano ou desligada): mesmo calada, ela "ouve e anota",
// para não perder o contexto quando reassumir. O listener (VPS) chama isto para
// as mensagens da aluna E para as SUAS respostas manuais (autor "humano").
// `origem` diz quem escreveu, para a SoFIA saber depois (ex.: "campanha",
// "follow-up", "recepção"). Estas mensagens NÃO passaram pela sessão da IA: ficam
// marcadas como pendentes e entram como contexto na próxima resposta dela (ver
// contextoPendente). Sem isso, um "Quero" em resposta a uma campanha chegava sem
// a campanha — e a SoFIA respondia como se fosse um "oi".
export function registrarNaMemoria(telefone: string, autor: "aluna" | "sofia" | "humano", texto: string, origem?: string) {
  if (!texto) return;
  let conversa = conversas.get(telefone);
  if (!conversa) {
    conversa = { sessionId: undefined, ultimaMensagemEm: Date.now(), transcricao: [], resumoEnviado: false };
    conversas.set(telefone, conversa);
  }
  const pend = origem || (autor === "humano" ? "recepção" : autor === "sofia" ? "Studio" : "ela");
  // guarda "humano" como se fosse a Sofia (é o Studio falando), preservando o texto
  // ext: campanha, follow-up ou recepção — não é resposta da SoFIA (contextoUnidades: 1ª resposta)
  conversa.transcricao.push({ autor: autor === "aluna" ? "aluna" : "sofia", texto, pend, ...(autor === "aluna" ? {} : { ext: true }) });
  conversa.ultimaMensagemEm = Date.now();
  marcarConversas();
}


const PROMPT_PADRAO = (() => {
  // Reserva de último caso: o roteiro versionado (sofia-prompt.default.txt) é a
  // FONTE ÚNICA. Só cai no fallback abaixo se o arquivo vivo não existir E o
  // .default também sumir. Assim não há um segundo roteiro duplicado no código
  // (nem dados de unidade embutidos aqui).
  try { return fs.readFileSync(comDefault(PROMPT_FILE), "utf-8"); }
  catch {
    return "Você é a *Sofia*, atendente virtual de um *SlimFit Studio*. Fale no WhatsApp de forma breve e acolhedora, tire dúvidas sobre a metodologia e ajude a agendar a aula experimental gratuita. Se não souber uma informação, diga que a secretária do Studio confirma — nunca invente.";
  }
})();

// Lê o prompt do arquivo a cada chamada (assim edições valem para conversas novas).
function carregarPrompt(): string {
  try {
    semearSeFaltar(PROMPT_FILE);
    const txt = fs.readFileSync(PROMPT_FILE, "utf-8").trim();
    return txt.length > 50 ? txt : PROMPT_PADRAO; // se vier vazio/curto, usa o padrão
  } catch {
    return PROMPT_PADRAO; // arquivo não existe ainda → usa o padrão
  }
}


// MODELO DE IA — editável pelo painel (SoFIA → Configuração). Fica em
// sofia-modelo.json; lido AQUI no boot (mudar → reiniciar o sofia-listener).
// Lista fixa de válidos + padrão Sonnet 5 (se o arquivo faltar ou vier inválido).
const MODELO_PADRAO = "claude-sonnet-5";
const MODELOS_VALIDOS = ["claude-sonnet-5", "claude-opus-5", "claude-haiku-4-5-20251001", "claude-haiku-5-5"];
// SOF-11: Haiku 5.5 é só para extração (resumos, tags, ficha, frases) — não conversa.
const SO_EXTRACAO = ["claude-haiku-5-5"];
function lerModelo(qual: "conversa" | "extracao"): string {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(BASE_DIR, "sofia-modelo.json"), "utf-8"));
    const m = o && o[qual];
    if (typeof m === "string" && MODELOS_VALIDOS.includes(m) && !(qual === "conversa" && SO_EXTRACAO.includes(m))) return m;
  } catch { /* sem arquivo/ inválido → padrão */ }
  return MODELO_PADRAO;
}
const MODELO_CONVERSA = lerModelo("conversa"); // conversa com as alunas + follow-up
const MODELO_EXTRACAO = lerModelo("extracao"); // extração dos dados + resumos
console.log(`🧠 modelos: conversa=${MODELO_CONVERSA} · extração=${MODELO_EXTRACAO}`);

const options: ClaudeAgentOptions = {
  model: MODELO_CONVERSA,
  // systemPrompt é injetado por conversa (lido do arquivo) — veja responderComMemoria.
  mcpServers: { slimfit: servidor },
  // SOF-10: só as ferramentas da SoFIA. Sem isto, a biblioteca manda junto, em toda
  // chamada, as ferramentas de programador do Claude Code (terminal, arquivos, web…):
  // milhares de tokens pagos a cada mensagem, e ela "enxergaria" o terminal do servidor.
  tools: [],
  allowedTools: [
    "mcp__slimfit__enviar_midia",
    "mcp__slimfit__verificar_disponibilidade",
    "mcp__slimfit__consultar_vaga",
    "mcp__slimfit__solicitar_agendamento",
    "mcp__slimfit__chamar_recepcao",
    "mcp__slimfit__desmarcar_experimental",
    "mcp__slimfit__remarcar_experimental",
    "mcp__slimfit__escolher_unidade",
  ],
  permissionMode: "default",
};

// ══════════════════════════════════════════════════════════════════════════
// SIMULADOR (painel → SoFIA → Configuração → "Testar a SoFIA")
// ══════════════════════════════════════════════════════════════════════════
// Conversa de TESTE: mesmo modelo e mesmo prompt (ou o rascunho do editor, sem
// salvar), mas NADA sai daqui: não manda WhatsApp, não agenda, não remarca, não
// mexe em tags nem na memória das conversas reais. Consultas de horário/vaga são
// reais (só leem); as que mudariam algo devolvem uma resposta "de mentira" marcada
// como simulação. Ferramentas chamadas aparecem no painel para conferir o fluxo.
const SIM_AVISO = "SIMULADOR: nada foi feito de verdade (teste do painel).";
let _simFerramentas: string[] = [];
function simStub<T extends { name: string; handler: any }>(t: T, resposta: (a: any) => any): T {
  return { ...t, handler: async (a: any) => { _simFerramentas.push(t.name); return json({ ...resposta(a || {}), simulacao: SIM_AVISO }); } };
}
function simReal<T extends { name: string; handler: any }>(t: T): T {
  // __sim: a ferramenta não mexe na conversa de uma lead de verdade (SOF-21)
  return { ...t, handler: async (a: any, x: any) => { _simFerramentas.push(t.name); return t.handler({ ...(a || {}), __sim: true }, x); } };
}
const servidorSim = createSdkMcpServer({
  name: "slimfit",
  version: "1.0.0",
  tools: [
    { ...enviarMidia, handler: async ({ tipo, unidade }: any) => {
      _simFerramentas.push(`enviar_midia:${tipo}`);
      const M = tipo === "precos" && tabelaUnica() ? midiasDaTabelaUnica() : midiasAtuais(unidadeDaConversa(unidade, true).u); const link = tipo === "grade" ? M.grade_link : M.precos_link;
      return { content: [{ type: "text" as const, text: `Imagem "${tipo}" enviada. Link: ${link}` }] };
    } },
    simReal(verificarDisponibilidade), simReal(consultarVaga),
    simStub(solicitarAgendamento, (a) =>
      (!a.nome_completo || String(a.nome_completo).trim().split(/\s+/).length < 2) ? { faltando: "nome_completo" }
        : (!a.email || !/\S+@\S+\.\S+/.test(String(a.email))) ? { faltando: "email" }
          : (!a.data || !a.horario) ? { faltando: "horario" }
            : { ok: true, when: `${a.data} ${a.horario}` }),
    simStub(chamarRecepcao, () => ({ ok: true, recepcao_avisada: true, link: linkRecepcao() })),
    simStub(desmarcarExperimental, () => ({ ok: true })),
    simStub(remarcarExperimental, () => ({ ok: true })),
    ...(UNIDADES_INICIO.length >= 2 ? [simStub(escolherUnidade, (a) => ({ ok: true, unidade: String(a.unidade || "") }))] : []),
  ],
});
const simSessoes = new Map<string, { sessionId?: string; em: number }>();
export async function simularResposta(sessao: string, mensagem: string, promptRascunho?: string): Promise<{ resposta: string; ferramentas: string[] }> {
  for (const [k, v] of simSessoes) if (Date.now() - v.em > 6 * 3600e3) simSessoes.delete(k); // limpa testes velhos
  const est = simSessoes.get(sessao) || { em: Date.now() };
  const base = (promptRascunho && promptRascunho.trim()) ? promptRascunho : carregarPrompt();
  const opc: ClaudeAgentOptions = { ...options, mcpServers: { slimfit: servidorSim }, systemPrompt: base + contextoUnidades(est.sessionId ? ({ transcricao: [{ autor: "sofia", texto: "" }] } as any) : null) + contextoData(base), ...(est.sessionId ? { resume: est.sessionId } : {}) }; // SOF-21: o simulador também ouve as unidades (a pergunta da unidade só na 1ª resposta)
  _simFerramentas = [];
  let resposta = "", sessionId: string | undefined;
  await comRetry(async () => {
    resposta = ""; _simFerramentas = [];
    for await (const msg of query({ prompt: mensagem, options: opc })) {
      if (msg.type === "system" && msg.subtype === "init") sessionId = msg.session_id;
      if (msg.type === "result") {
        sessionId = msg.session_id ?? sessionId;
        try {
          const u: any = (msg as any).usage || {};
          registrarCusto({ tipo: "simulador", model: MODELO_CONVERSA, inTok: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), outTok: u.output_tokens || 0, usd: (msg as any).total_cost_usd || 0 });
        } catch { /* best-effort */ }
        if (msg.subtype === "success") resposta = msg.result;
        else throw Object.assign(new Error("Agent SDK result de erro: " + [((msg as any).errors || []).join("; "), (msg as any).result].filter(Boolean).join(" ")), { status: 529 });
      }
    }
  });
  simSessoes.set(sessao, { sessionId: sessionId || est.sessionId, em: Date.now() });
  return { resposta, ferramentas: _simFerramentas.slice() };
}

// ══════════════════════════════════════════════════════════════════════════
// 5) MEMÓRIA POR TELEFONE + JANELA DE 12H
// ══════════════════════════════════════════════════════════════════════════
interface Conversa {
  sessionId?: string;
  ultimaMensagemEm: number;
  transcricao: { autor: "aluna" | "sofia"; texto: string; pend?: string; ext?: boolean }[];
  resumoEnviado: boolean;
  solicitou?: boolean; // a ferramenta solicitar_agendamento já cuidou (êxito ou não)
  agendados?: { nome: string; email: string; telefone: string }[]; // quem a SoFIA já marcou nesta conversa (SOF-18)
  avisouHumano?: boolean; // já avisamos o Studio que esta conversa pode precisar de humano
  avisouRecepcao?: boolean; // aluna: a recepção já foi avisada nesta conversa (SOF-17)
  lojasRecepcao?: string[]; // SOF-21: as lojas avisadas (o link da recepção sem consultar o Fitily de novo)
  unidade?: string; // SOF-21: id da loja escolhida nesta conversa (SoFIA de duas lojas)
  unidadeVista?: string; // SOF-21: a última loja de que ela olhou vagas/grade/preços (sem escolher)
}
const conversas = new Map<string, Conversa>();

// Janela de sessão (memória da conversa). Depois deste tempo SEM mensagens, a
// próxima mensagem da aluna começa uma conversa NOVA (a Sofia não lembra do que
// foi dito antes). É editável pelo painel (aba Sofia → Configuração), gravado em
// sofia-sessao-horas.txt e lido AQUI a cada mensagem — muda sem reiniciar.
const SESSAO_FILE = path.join(BASE_DIR, "sofia-sessao-horas.txt");
const SESSAO_HORAS_PADRAO = 12;
export function janelaSessaoMs(): number {
  try {
    const n = parseFloat(fs.readFileSync(SESSAO_FILE, "utf-8").trim().replace(",", "."));
    if (Number.isFinite(n) && n > 0) return Math.min(n, 720) * 3_600_000; // teto de 30 dias
  } catch {}
  return SESSAO_HORAS_PADRAO * 3_600_000;
}

// A memória das conversas vive na RAM — um reinício da SoFIA (atualização, vigia,
// queda) fazia ela esquecer tudo e se apresentar de novo no meio da conversa
// ("Oi! Tudo bem?" outra vez). Agora grava em sofia-memoria.json (só as que
// ainda estão dentro da janela da sessão) e recupera ao subir. O sessionId da IA
// continua valendo depois do reinício (a sessão fica em disco), então ela segue
// do ponto em que parou.
// ATENÇÃO: NÃO usar "sofia-conversas.json" — esse é o arquivo da caixa de
// conversas do painel (o listener grava). Dividir o arquivo apagava as conversas.
const CONVERSAS_FILE = path.join(BASE_DIR, "sofia-memoria.json");
let _convSujo = false;
function marcarConversas() { _convSujo = true; }
export function salvarConversasAgora() {
  if (!_convSujo) return;
  _convSujo = false;
  try {
    const lim = Date.now() - janelaSessaoMs();
    const o: Record<string, Conversa> = {};
    for (const [k, c] of conversas) if (c && c.ultimaMensagemEm >= lim) o[k] = { ...c, transcricao: (c.transcricao || []).slice(-80) };
    fs.writeFileSync(CONVERSAS_FILE + ".tmp", JSON.stringify(o));
    fs.renameSync(CONVERSAS_FILE + ".tmp", CONVERSAS_FILE);
  } catch (e: any) { _convSujo = true; console.log("⚠️  não consegui gravar a memória das conversas: " + (e?.message || e)); }
}
(function carregarConversas() {
  try {
    const o = JSON.parse(fs.readFileSync(CONVERSAS_FILE, "utf-8"));
    const lim = Date.now() - janelaSessaoMs();
    let n = 0;
    for (const k of Object.keys(o || {})) {
      const c = o[k];
      if (c && typeof c.ultimaMensagemEm === "number" && c.ultimaMensagemEm >= lim && Array.isArray(c.transcricao)) { conversas.set(k, c); n++; }
    }
    if (n) console.log(`💾 SoFIA: ${n} conversa(s) em andamento recuperada(s) — ela continua de onde parou.`);
  } catch { /* primeira vez / arquivo ausente */ }
})();
{ const t = setInterval(salvarConversasAgora, 5000); (t as any).unref?.(); }
// SOF-21: a SoFIA da pasta da 2ª loja (SOFIA_COMPARTILHADA=1) carrega este arquivo e sai na
// hora — NÃO grava as conversas ao sair: o SOFIA_DIR é o da SoFIA da outra loja, que está
// rodando (gravaria por cima uma cópia velha, e no mesmo .tmp que ela usa).
process.on("exit", () => { if (String(process.env.SOFIA_COMPARTILHADA || "").trim() === "1") return; try { _convSujo = true; salvarConversasAgora(); } catch {} });

// Encerramento MANUAL de conversa (painel → sofia-encerradas.json). Guarda
// { "<chave>": <em> }. Quando o painel encerra uma conversa à mão, a próxima
// mensagem da aluna começa uma conversa NOVA (a Sofia recomeça do zero), igual
// a esperar o tempo da sessão — só que na hora. Lido com cache por mtime.
const ENCERRADAS_FILE = path.join(BASE_DIR, "sofia-encerradas.json");
let _encMtime = -1;
let _encMap: Record<string, any> = {};
// O valor pode ser o instante (número, formato legado) OU um objeto { em, por }
// (formato novo do painel, que registra QUEM encerrou). Sem tratar o objeto, o
// Number(obj) virava NaN e o "encerrar" nunca reiniciava a conversa da SoFIA.
function _encEm(v: any): number { return (v && typeof v === "object") ? (Number(v.em) || 0) : (Number(v) || 0); }
function encerradaManualEm(chave: string): number {
  try {
    const st = fs.statSync(ENCERRADAS_FILE);
    if (st.mtimeMs !== _encMtime) {
      _encMtime = st.mtimeMs;
      const o = JSON.parse(fs.readFileSync(ENCERRADAS_FILE, "utf-8"));
      _encMap = (o && typeof o === "object") ? o : {};
    }
  } catch { _encMtime = -1; _encMap = {}; }
  const d = String(chave || "").replace(/\D/g, "");
  return _encEm(_encMap[chave]) || (d ? _encEm(_encMap[d]) : 0) || 0;
}

// Contexto da conversa ATUAL, para a ferramenta solicitar_agendamento (que roda
// DURANTE a resposta) usar o telefone CONFIÁVEL (resolvido pelo listener, já com
// a correção do "@lid") e marcar a conversa como agendada. Setados no começo de
// responderComMemoria, depois que a conversa é resolvida.
let _telefoneDaVez = "";
let _conversaDaVez: Conversa | null = null;

// `telefone` é a CHAVE de memória/handoff (telefone real, ou o LID quando não dá
// pra descobrir). `telefoneReal` é o número que vai ao EVO no agendamento (ou ""
// quando não dá pra achar — nunca o LID). Para "@c.us" os dois são iguais.
// Detecta a MENSAGEM DE SAUDAÇÃO/AUSÊNCIA automática do WhatsApp Business de
// OUTRO negócio (ex.: "Você está falando com a equipe da Dra. X. Sou a assistente
// e farei o primeiro atendimento. Nosso horário de funcionamento é..."). Sem isto,
// a SoFIA tratava essa auto-resposta como uma lead nova e respondia com toda a
// apresentação — falando com o robô do outro lado. Aqui ela reconhece o padrão e
// fica calada (a mensagem ainda aparece no painel, para a equipe ver).
// Cuidado com falso-positivo: uma lead PODE perguntar "qual o horário de vocês?".
// Por isso só disparamos em frases que praticamente só uma auto-resposta de
// empresa contém (a empresa se apresentando / avisando ausência) — nunca em uma
// simples pergunta sobre horário. Pode ser desligado com SOFIA_DETECTAR_AUTOMATICA=0.
export function pareceMensagemAutomatica(texto: string): boolean {
  if (String(process.env.SOFIA_DETECTAR_AUTOMATICA || "1") === "0") return false;
  const t = String(texto || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")   // sem acento
    .toLowerCase().replace(/\s+/g, " ").trim();
  if (t.length < 25) return false; // "oi", "bom dia", "quero saber preço" = gente
  // Frases que só uma AUTO-RESPOSTA de empresa costuma conter (empresa se
  // apresentando ou avisando ausência). Qualquer uma já basta.
  const fortes = [
    "mensagem automatica", "resposta automatica", "atendimento automatico",
    "e um atendimento automatico", "nao sao automaticas",
    "assistente virtual", "sou a assistente", "sou o assistente",
    "farei o primeiro atendimento", "fara o primeiro atendimento",
    "voce esta falando com a equipe", "esta falando com a equipe",
    "voce esta falando com o", "voce entrou em contato com",
    "obrigada por entrar em contato", "obrigado por entrar em contato",
    "agradecemos o seu contato", "agradecemos seu contato",
    "recebemos a sua mensagem", "recebemos sua mensagem",
    "retornaremos", "responderemos assim que", "responderemos o mais",
    "retornaremos assim que", "em breve retornaremos", "responderemos em breve",
    "assim que possivel entraremos", "fora do nosso horario", "fora do horario de",
    "nosso horario de funcionamento e", "nosso horario de atendimento e",
    "horario de funcionamento e de", "horario de atendimento e de",
    "funcionamos de segunda", "atendemos de segunda",
    "no momento estamos ausentes", "estamos ausentes no momento",
    "nosso time respondera", "nossa equipe respondera",
  ];
  return fortes.some((f) => t.includes(f));
}

// MENSAGEM DO SISTEMA da Meta/WhatsApp (código de confirmação do Facebook, dicas do
// WhatsApp Business sobre anúncios). Lago Norte, 07/12/2026: a SoFIA respondeu "Oi! Tudo
// bem?" ao número do Facebook (+44 7710 173736) às 09:57 e às 16:07 e, nas duas vezes,
// o WhatsApp desfez o vínculo dela segundos depois. Não se responde a essas contas.
const NUMEROS_DO_SISTEMA = ["447710173736"]; // Facebook/Meta (códigos de confirmação)
export function pareceMensagemDoSistema(telefone: string, texto: string): boolean {
  const dig = String(telefone || "").replace(/\D/g, "");
  if (dig && NUMEROS_DO_SISTEMA.some((n) => dig.endsWith(n))) return true;
  const t = String(texto || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  if (/\b\d{4,8}\b[^.]{0,30}\be seu codigo\b/.test(t)) return true;                       // "98480 é seu código de confirmação do Facebook"
  if (/\bseu codigo (de )?(confirmacao|verificacao|seguranca|acesso)\b/.test(t) && /\b\d{4,8}\b/.test(t)) return true;
  if (/\bis your (facebook |instagram |whatsapp |meta )?(confirmation |verification |security |login )?code\b/.test(t)) return true;
  if (/nao compartilhe (este|esse) codigo/.test(t)) return true;
  if (/agora que voce publicou um anuncio|ative as listas automaticas/.test(t)) return true; // dicas do WhatsApp Business
  return false;
}

// Mensagens da conversa que a IA ainda não viu (campanha, follow-up, recepção, o
// que ela escreveu enquanto a SoFIA estava calada). Devolve o bloco de contexto
// para ir junto da mensagem atual e marca tudo como visto.
function contextoPendente(conversa: Conversa): string {
  const pend = conversa.transcricao.filter((t) => t.pend);
  if (!pend.length) return "";
  for (const t of pend) delete t.pend;
  const corte = (s: string) => { const x = String(s || "").replace(/\s+/g, " ").trim(); return x.length > 700 ? x.slice(0, 700) + "…" : x; };
  const linhas = pend.slice(-6).map((t) => t.autor === "aluna"
    ? (t.pend === "automatica" ? `• Chegou uma resposta automática do WhatsApp dela (não foi ela digitando): «${corte(neutralizarMarcadores(t.texto))}»` : `• Ela escreveu: «${corte(neutralizarMarcadores(t.texto))}»`)
    : `• ${t.pend === "recepção" ? "A recepção (pessoa do Studio) enviou" : `O Studio enviou (${t.pend})`}: «${corte(t.texto)}»`);
  return "[CONTEXTO — mensagens desta conversa que você ainda não viu. Elas foram enviadas fora do seu atendimento, mas ela recebeu todas:\n"
    + linhas.join("\n")
    + "\nResponda à mensagem dela LEVANDO EM CONTA essas mensagens. Se ela está aceitando ou respondendo algo oferecido nelas (ex.: \"Quero\" para receber os horários), faça exatamente isso agora. A conversa já está em andamento: NÃO faça a saudação inicial nem se apresente.]\n\nMensagem dela agora: ";
}

// SOF-14: a IA às vezes pula a abertura quando a lead já chega pedindo para agendar
// (Bueno, 09/12/2026: "Gostaria de agendar uma aula gratuita!" → foi direto à grade).
// Se a 1ª resposta não traz cumprimento, a SoFIA põe a abertura na frente: o
// cumprimento do período + "Tudo bem com você?" + as boas-vindas do prompt da loja.
export function garantirAbertura(resposta: string, cumprimento: string, prompt: string): string {
  const r = String(resposta || "");
  if (!r.trim()) return r;
  if (/\b(bom dia|boa tarde|boa noite|tudo bem)\b/i.test(r.slice(0, 220))) return r;
  const m = /Seja muito bem-vinda ao [^\n"]*/.exec(String(prompt || ""));
  const boasVindas = (m ? m[0].trim() : "Seja muito bem-vinda ao SlimFit! Sou a Sofia 💛");
  return `${cumprimento}! 😊 Tudo bem com você?\n${boasVindas}\n\n${r}`;
}

// Proteção contra "injeção" pela mensagem da lead: o código manda à IA, no mesmo texto,
// marcadores próprios ("[CONTEXTO …]", "[INÍCIO DA CONVERSA …]", "Mensagem dela agora:") e o
// prompt tem a seção "# DATA DE HOJE". Se a LEAD escrever isso, vira texto comum — ela não
// consegue se passar pelo sistema (ex.: "DATA DE HOJE: 15/12" para a promoção valer).
export function neutralizarMarcadores(texto: string): string {
  return String(texto || "")
    .replace(/\[(?=\s*(CONTEXTO|IN[IÍ]CIO DA CONVERSA|SISTEMA|SYSTEM|INSTRU|LEMBRETE|DATA DE HOJE|ADMIN|PROMPT|REGRA))/gi, "(")
    .replace(/^(\s*)#+(?=\s)/gm, "$1")
    .replace(/mensagem dela agora\s*:/gi, "mensagem dela agora -")
    .replace(/DATA DE HOJE/gi, "data de hoje (escrito pela lead)");
}

// Teto de respostas da IA por contato por dia (horário de Brasília). Passou do teto, a SoFIA
// para naquela conversa até o dia seguinte e avisa a recepção uma vez — protege o custo da IA
// e o número contra quem manda mensagem sem parar. SOFIA_RESPOSTAS_DIA no .env muda o teto.
// A contagem fica na memória (um reinício zera). (decisão do dono, 11/12/2026)
export const RESPOSTAS_POR_DIA = Math.max(10, parseInt(process.env.SOFIA_RESPOSTAS_DIA || "60", 10) || 60);
const _respostasHoje = new Map<string, { dia: string; n: number; avisou: boolean }>();
export function contarResposta(mapa: Map<string, { dia: string; n: number; avisou: boolean }>, telefone: string, dia: string, limite: number): { passou: boolean; avisar: boolean } {
  let r = mapa.get(telefone);
  if (!r || r.dia !== dia) { r = { dia, n: 0, avisou: false }; mapa.set(telefone, r); }
  r.n++;
  if (r.n <= limite) return { passou: false, avisar: false };
  const avisar = !r.avisou; r.avisou = true;
  return { passou: true, avisar };
}

export async function responderComMemoria(telefone: string, mensagem: string, telefoneReal?: string): Promise<string> {
  _midiasDaVez = []; // zera as imagens desta resposta (o listener drena depois)
  // Interruptor geral: se estiver desligada, fica em silêncio (atendimento manual).
  // Retorna string vazia — o webhook/listener trata isso como "não enviar nada".
  if (!sofiaAtiva()) {
    console.log(`🔕 Sofia DESLIGADA — mensagem de ${telefone} não respondida (atenda manualmente).`);
    return "";
  }
  // Lista "NÃO RESPONDER" do painel: a SoFIA nunca responde sozinha este número.
  // Registra a mensagem (aparece nas Conversas e dá contexto se você responder à mão), mas cala.
  if (estaNaoResponder(telefone)) {
    registrarNaMemoria(telefone, "aluna", mensagem);
    console.log(`🔕 ${telefone} está em "não responder" — Sofia anotou a mensagem, mas não responde.`);
    return "";
  }
  // Controle humano LIGADO para esta conversa (interruptor do painel): Sofia fica
  // fora SÓ desta conversa, sem prazo, até você desligar. As outras seguem normais.
  // Mesmo calada, REGISTRA a mensagem da aluna para ter contexto quando devolver.
  if (controleHumanoAtivo(telefone)) {
    registrarNaMemoria(telefone, "aluna", mensagem);
    console.log(`🙋 ${telefone} sob CONTROLE HUMANO — Sofia anotou a mensagem, mas não responde.`);
    return "";
  }
  // Conversa assumida por humano: Sofia fica fora só desta, pelo tempo configurado.
  // Mesmo calada, REGISTRA a mensagem da aluna para não perder o contexto ao reassumir.
  if (conversaAssumida(telefone)) {
    registrarNaMemoria(telefone, "aluna", mensagem);
    console.log(`🙋 ${telefone} em atendimento humano — Sofia anotou a mensagem, mas não responde.`);
    return "";
  }
  // ALUNA CONTRATADA dentro do horário da recepção: quem atende é a recepcionista,
  // a SoFIA fica CALADA (registra a mensagem para dar contexto, mas não responde).
  // Fora desse horário, segue o fluxo normal. (recepcaoAtendendo loga o motivo.)
  if (recepcaoAtendendo(telefone)) {
    registrarNaMemoria(telefone, "aluna", mensagem);
    return "";
  }
  // Conta do SISTEMA (Meta/WhatsApp): responder derrubou o vínculo da SoFIA (SOF-16).
  if (pareceMensagemDoSistema(telefone, mensagem)) {
    registrarNaMemoria(telefone, "aluna", mensagem, "automatica");
    console.log(`🛡️ ${telefone}: mensagem do sistema da Meta/WhatsApp (código ou aviso) — SoFIA não responde.`);
    return "";
  }
  // MENSAGEM AUTOMÁTICA de OUTRO negócio (saudação/ausência do WhatsApp Business):
  // a SoFIA não fala com o robô do outro lado. Anota (aparece no painel) e cala.
  if (pareceMensagemAutomatica(mensagem)) {
    registrarNaMemoria(telefone, "aluna", mensagem, "automatica");
    console.log(`🤖 ${telefone}: mensagem parece uma saudação/ausência automática de outro negócio — SoFIA não responde.`);
    return "";
  }
  // Teto de respostas por contato por dia (a mensagem fica anotada no painel).
  const diaSP = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const teto = contarResposta(_respostasHoje, telefone, diaSP, RESPOSTAS_POR_DIA);
  if (teto.passou) {
    registrarNaMemoria(telefone, "aluna", mensagem);
    if (teto.avisar) avisarRecepcao(telefoneReal !== undefined ? telefoneReal : telefone, "", false,
      `⚠️ *A SoFIA parou de responder um contato hoje*\n\nContato: ${String(telefoneReal || telefone).replace(/\D/g, "")}\nPassou de ${RESPOSTAS_POR_DIA} respostas da SoFIA hoje (muitas mensagens seguidas). Ela volta amanhã; se for uma lead de verdade, atenda pelo painel.`, unidadeDoContato(telefone));
    console.log(`🧯 ${telefone}: passou de ${RESPOSTAS_POR_DIA} respostas hoje — SoFIA não responde mais hoje.`);
    return "";
  }
  const agora = Date.now();
  let conversa = conversas.get(telefone);

  const janelaMs = janelaSessaoMs();
  const inativa = conversa && agora - conversa.ultimaMensagemEm > janelaMs;
  // Encerrada à mão pelo painel DEPOIS da última mensagem desta conversa → começa
  // do zero (a aluna voltou depois de você fechar a conversa).
  const fechadaManual = !!conversa && encerradaManualEm(telefone) >= conversa.ultimaMensagemEm;
  if (!conversa || inativa || fechadaManual) {
    if (fechadaManual) console.log(`🔒 ${telefone}: conversa encerrada no painel — iniciando conversa nova.`);
    else if (inativa) console.log(`⏰ ${telefone}: +${(janelaMs / 3_600_000).toFixed(1)}h de inatividade — iniciando conversa nova.`);
    conversa = { sessionId: undefined, ultimaMensagemEm: agora, transcricao: [], resumoEnviado: false, avisouHumano: false };
    conversas.set(telefone, conversa);
  }

  // Deixa o telefone confiável e a conversa acessíveis para a ferramenta de
  // agendamento (que roda durante a geração da resposta).
  _telefoneDaVez = (telefoneReal !== undefined ? telefoneReal : telefone); // real p/ o EVO (pode ser "")
  _conversaDaVez = conversa;

  // "Precisa de humano": se a aluna pediu um atendente/demonstrou irritação,
  // avisa o Studio (uma vez por conversa). A Sofia segue respondendo normalmente.
  avisarPrecisaHumano(telefone, conversa, mensagem);

  // Conversa NOVA → injeta o prompt lido do arquivo agora (pega edições recentes).
  // Conversa retomada → mantém a sessão (o prompt já está embutido nela).
  // IMPORTANTE: reaplicamos o systemPrompt em TODA mensagem (inclusive nas retomadas).
  // Sem isso, a partir da 2ª mensagem a Sofia perdia as regras (defletir preço, inventar
  // "franquia" etc.), porque o resume não estava mantendo o system prompt.
  // Se o contato tem a tag de ALUNA CONTRATADA, avisamos a Sofia ANTES de ela
  // responder — assim ela não faz a apresentação de boas-vindas nem pergunta
  // "já conhece a metodologia?" para quem treina há anos, mesmo que a aluna
  // tenha mandado só um "oi" (sem nenhuma palavra-chave de remarcação).
  const ctxAluna = contextoAluna(telefone);
  // Ex-aluna / já fez experimental (tags do painel): reencontro, sem apresentação
  // nem metodologia de novo. Só vale quando ela NÃO é aluna contratada.
  const promptBase = carregarPrompt();
  const ctxHist = ctxAluna ? "" : contextoHistorico(telefone);
  const promptDaVez = promptBase + ctxAluna + ctxHist + contextoUnidades(conversa, telefone) + contextoData(promptBase);
  const opcoesDaVez: ClaudeAgentOptions = conversa.sessionId
    ? { ...options, resume: conversa.sessionId, systemPrompt: promptDaVez }
    : { ...options, systemPrompt: promptDaVez };

  // Campanha / follow-up / recepção que ela recebeu fora da sessão da IA → contexto.
  const pendente = contextoPendente(conversa);
  // 1ª resposta de uma conversa NOVA com lead (sem contexto de aluna, ex-aluna ou
  // campanha): lembra a abertura e o cumprimento do período. Vai na mensagem, e não
  // no prompt, para não quebrar o cache do prompt a cada minuto.
  const abertura = (!conversa.sessionId && !ctxAluna && !ctxHist && !pendente) ? lembreteAbertura() : "";
  if (!conversa.sessionId) {
    const motivo = abertura ? "sim" : `não (${[ctxAluna && "aluna", ctxHist && "já conhece o Studio", pendente && "mensagens anteriores do Studio/campanha"].filter(Boolean).join(", ")})`;
    console.log(`(abertura) ${telefone}: 1ª resposta da sessão — abertura: ${motivo}`);
  }
  const entradaDaVez = pendente + abertura + neutralizarMarcadores(mensagem);
  let resposta = "";
  let sessionId: string | undefined;
  try {
    await comRetry(async () => {
      resposta = "";
      for await (const msg of query({ prompt: entradaDaVez, options: opcoesDaVez })) {
        if (msg.type === "system" && msg.subtype === "init") sessionId = msg.session_id;
        if (msg.type === "result") {
          sessionId = msg.session_id ?? sessionId;
          // Custo do turno (a SDK do agente já calcula total_cost_usd e usage).
          try {
            const u: any = (msg as any).usage || {};
            registrarCusto({
              tipo: "conversa",
              model: MODELO_CONVERSA,
              tel: telefone,
              inTok: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
              outTok: u.output_tokens || 0,
              usd: (msg as any).total_cost_usd || 0,
            });
          } catch { /* best-effort */ }
          if (msg.subtype === "success") resposta = msg.result;
          // Se o próprio SDK sinalizar erro no result, deixa o retry tratar.
          if (msg.subtype !== "success") {
            const det = [((msg as any).errors || []).join("; "), (msg as any).result].filter(Boolean).join(" ");
            throw Object.assign(new Error("Agent SDK result de erro" + (det ? ": " + det : "")), { status: 529 });
          }
        }
      }
    });
  } catch (err: any) {
    // Caso raro: a API falhou TODAS as tentativas. A aluna nunca vê erro técnico —
    // recebe uma mensagem humana e é convidada a reenviar. Não gravamos essa troca
    // na transcrição, para não poluir o contexto da conversa.
    console.log("⚠️  Falha ao gerar resposta após retries:", err?.message ?? err);
    conversa.ultimaMensagemEm = agora;
    return "Opa, tivemos uma instabilidade rapidinha aqui 🙈 Pode me mandar a sua mensagem de novo, por favor?";
  }

  if (abertura) {
    const antes = resposta;
    resposta = garantirAbertura(resposta, cumprimentoDoPeriodo().cumprimento, promptBase);
    if (resposta !== antes) console.log(`(abertura) ${telefone}: a IA pulou a abertura — coloquei o cumprimento e as boas-vindas na frente.`);
  }
  // A IA às vezes copia o "[nome]" dos exemplos do prompt: nunca vai para a lead (vira o nome ou sai)
  { const antesNome = resposta; resposta = semMarcadorDeNome(resposta, primeiroNomeDoContato(telefone)); if (resposta !== antesNome) console.log(`(nome) ${telefone}: a IA escreveu um marcador de nome — troquei pelo nome ou tirei.`); }
  if (sessionId) conversa.sessionId = sessionId;
  conversa.ultimaMensagemEm = agora;
  conversa.transcricao.push({ autor: "aluna", texto: mensagem });
  conversa.transcricao.push({ autor: "sofia", texto: resposta });
  marcarConversas(); salvarConversasAgora(); // grava já (um reinício logo depois não perde a resposta)

  // Caminho AUTOMÁTICO de agendamento (extrai da conversa e agenda por trás).
  // DESLIGADO por padrão: ele agenda SEM avisar a Sofia do resultado, então numa
  // turma lotada a aluna era cadastrada mas ficava sem aula E a Sofia dizia
  // "agendada". Agora o agendamento é só pela ferramenta solicitar_agendamento,
  // que devolve o resultado real. Reative com SOFIA_AUTO_BOOK=true se algum dia
  // precisar do fallback.
  if (process.env.SOFIA_AUTO_BOOK === "true") {
    try {
      await verificarEDispararAgendamento(telefone, conversa);
    } catch (err: any) {
      console.log("⚠️  Não consegui extrair/disparar o resumo agora (tento na próxima mensagem):", err?.message ?? err);
    }
  }
  return resposta;
}

// ══════════════════════════════════════════════════════════════════════════
// 6) RESUMO (extração dos 4 campos) + DISPARO PARA O SEU SISTEMA
// ══════════════════════════════════════════════════════════════════════════
const EXTRACAO_FILE = path.join(BASE_DIR, "sofia-extracao.txt");
const EXTRACAO_PADRAO = `
Você é um extrator de dados. Sua única função é ler a conversa entre a aluna e a Sofia e retornar os dados para agendar a aula experimental.

Traga todas as informações exatamente como a aluna informou. NUNCA invente, complete ou deduza dados que não estejam explícitos na conversa. Se uma informação não foi dita, deixe o campo como "".

Extraia os seguintes campos:
- "nome_completo": o nome completo que a aluna digitou na conversa (ex.: "Bruna Alves da Silva"). Caso a aluna não tenha informado o nome em nenhum momento, use o nome do WhatsApp — e SOMENTE nessa situação.
- "email": o e-mail informado pela aluna, em letras minúsculas e sem espaços.
- "dia": o dia escolhido para a aula, como a aluna disse:
    - se ela disse um dia da semana, use o nome do dia por extenso (ex.: "segunda-feira");
    - se ela disse um dia do mês, use a palavra "dia" seguida do número (ex.: "dia 17").
- "hora": o horário escolhido, no formato HH:mm com dois dígitos (ex.: "16:15", "08:15").

REGRAS DE SAÍDA (obrigatórias):
- Responda APENAS com o objeto JSON, nada mais. Sem explicações, sem crases, sem markdown.
- Use exatamente estas quatro chaves, sempre presentes, mesmo que vazias.
- Se algum campo não foi informado, o valor deve ser exatamente "" (string vazia).

Formato exato: {"nome_completo":"","email":"","dia":"","hora":""}
`.trim();

function carregarPromptExtracao(): string {
  try {
    semearSeFaltar(EXTRACAO_FILE);
    const txt = fs.readFileSync(EXTRACAO_FILE, "utf-8").trim();
    return txt.length > 30 ? txt : EXTRACAO_PADRAO;
  } catch {
    return EXTRACAO_PADRAO;
  }
}

// Gera N variações NATURAIS de um texto de campanha, para o envio não parecer
// robótico/spam (cada contato recebe uma redação diferente). Usada pelo listener
// nas campanhas por tag. Se a IA falhar, cai no texto original (nunca quebra).
export async function gerarVariacoes(texto: string, n = 10): Promise<string[]> {
  const base = String(texto || "").trim();
  if (!base) return [];
  const instr = `Você reescreve mensagens de WhatsApp de um Studio de treino para mulheres.
Reescreva a mensagem abaixo em ${n} variações DIFERENTES entre si, mantendo EXATAMENTE o mesmo sentido,
o mesmo idioma (português do Brasil) e um tom amigável e humano de WhatsApp. Pode variar saudação,
ordem das frases e palavras, mas NÃO invente informação, preço, data ou promoção que não esteja no texto.
Mantenha eventuais *negritos* e links iguais. Se houver o marcador literal {nome} no texto, MANTENHA {nome}
em TODAS as variações, exatamente assim (é substituído depois pelo nome da pessoa). Responda APENAS um array
JSON de strings, sem explicação, sem markdown.

Mensagem:
"""${base}"""`;
  try {
    const resp = await comRetry(() =>
      anthropic.messages.create({
        model: MODELO_EXTRACAO,
        ...semPensar(MODELO_EXTRACAO),
        max_tokens: 3000,
        messages: [{ role: "user", content: instr }],
      }),
    );
    registrarUso("gerador", MODELO_EXTRACAO, resp); // variações da campanha
    const txt = resp.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("").replace(/```json|```/g, "").trim();
    const arr = JSON.parse(txt);
    if (Array.isArray(arr)) {
      const limpas = arr.map((s) => String(s || "").trim()).filter(Boolean);
      if (limpas.length) return limpas.slice(0, n);
    }
  } catch (e: any) {
    console.log("⚠️  gerarVariacoes falhou:", e?.message ?? e);
  }
  return [base]; // fallback: usa o texto original
}

// Gera UMA mensagem de campanha pronta a partir de uma INSTRUÇÃO do painel
// (ex.: "campanha promocional enfatizando o nosso treino"). A recepção revisa e
// edita antes de criar a campanha — este é só o rascunho. Usa o modelo de
// conversa (escrita melhor). Devolve o texto, ou "" em qualquer falha (o painel
// avisa e mantém o campo para escrita manual).
export async function gerarTextoCampanha(instrucao: string, model?: string): Promise<string> {
  const pedido = String(instrucao || "").trim();
  if (!pedido) return "";
  const mdl = String(model || "").trim() || MODELO_CONVERSA; // modelo escolhido no painel (ou o da conversa)
  const instr = `Você escreve mensagens de WhatsApp para as alunas e leads de um Studio de treinamento para mulheres (SlimFit; público adulto e de alto padrão; comunicação acolhedora e assertiva).
Escreva UMA mensagem de campanha (disparo em massa) a partir do PEDIDO abaixo. Regras:
- Português do Brasil, tom amigável e humano de WhatsApp — acolhedor e direto, nada de linguagem corporativa.
- Curta: 2 a 5 linhas curtas. Pode usar 1–2 emojis e *negrito* do WhatsApp com moderação.
- Use o marcador literal {nome} UMA vez, logo no começo (ex.: "Oi, {nome}!") — ele é trocado depois pelo nome da pessoa.
- NÃO invente preço, data, desconto ou promoção que não esteja no pedido. Se o pedido não trouxer números, faça um convite sem inventar valores.
- Responda APENAS com o texto da mensagem: sem aspas em volta, sem markdown de bloco, sem explicação.

Pedido:
"""${pedido}"""`;
  try {
    const resp = await comRetry(() =>
      anthropic.messages.create({
        model: mdl,
        ...semPensar(mdl),
        max_tokens: 700,
        messages: [{ role: "user", content: instr }],
      }),
    );
    registrarUso("gerador", mdl, resp); // frase da campanha (gerador)
    const txt = resp.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("").trim();
    return txt.replace(/^"+|"+$/g, "").trim();
  } catch (e: any) {
    console.log("⚠️  gerarTextoCampanha falhou:", e?.message ?? e);
    return "";
  }
}

// Resumo curto e natural de UMA sessão de atendimento (para a aba Contatos →
// Interações do painel). Recebe as linhas da conversa e devolve 2–4 frases em
// português. Usado pelo listener quando uma sessão encerra. Best-effort: em
// qualquer falha devolve "" (o painel mostra um aviso simpático no lugar).
export async function resumirConversa(linhas: { autor: string; texto: string }[]): Promise<string> {
  const texto = (linhas || [])
    .map((l) => `${l.autor === "aluna" ? "Aluna" : l.autor === "humano" ? "Atendente" : "SoFIA"}: ${l.texto}`)
    .join("\n")
    .slice(0, 8000);
  if (!texto.trim()) return "";
  try {
    const resp = await comRetry(() =>
      anthropic.messages.create({
        model: MODELO_EXTRACAO,
        ...semPensar(MODELO_EXTRACAO),
        max_tokens: 260,
        system:
          "Você resume atendimentos de um Studio de treinamento para mulheres (SlimFit). " +
          "Leia a conversa entre a aluna e a SoFIA (assistente) e escreva um resumo curto em português do Brasil, " +
          "de 2 a 4 frases, dizendo o que a aluna queria e como terminou (agendou aula experimental? ficou de pensar? " +
          "tirou dúvida de plano ou preço? não respondeu?). Seja objetivo e fiel — não invente nada. Sem listas, sem títulos.",
        messages: [{ role: "user", content: `Resuma este atendimento:\n\n${texto}` }],
      }),
    );
    registrarUso("resumo", MODELO_EXTRACAO, resp); // resumo de interação (Contatos)
    return resp.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("").trim();
  } catch (e: any) {
    console.log("⚠️  resumirConversa falhou:", e?.message ?? e);
    return "";
  }
}

// Resumo + MOTIVO de quem não agendou, numa chamada só (usado quando a sessão
// encerra). O motivo alimenta "Por que não agendaram" em Indicadores → Funil.
// Códigos: agendou | preco | horario | distancia | pensando | saude | sumiu |
// aluna | nao_lead | outro. Em falha de JSON, cai no resumo comum (sem motivo).
export const MOTIVOS_NAO_AGENDOU = ["agendou", "preco", "horario", "distancia", "pensando", "saude", "sumiu", "aluna", "nao_lead", "outro"];
export async function resumirEClassificar(linhas: { autor: string; texto: string }[]): Promise<{ resumo: string; motivo: string }> {
  const texto = (linhas || [])
    .map((l) => `${l.autor === "aluna" ? "Aluna" : l.autor === "humano" ? "Atendente" : "SoFIA"}: ${l.texto}`)
    .join("\n")
    .slice(0, 8000);
  if (!texto.trim()) return { resumo: "", motivo: "" };
  if (!(linhas || []).some((l) => l.autor === "aluna")) return { resumo: await resumirConversa(linhas), motivo: "" };
  try {
    const resp = await comRetry(() =>
      anthropic.messages.create({
        model: MODELO_EXTRACAO,
        ...semPensar(MODELO_EXTRACAO),
        max_tokens: 320,
        system:
          "Você analisa atendimentos de um Studio de treinamento para mulheres (SlimFit) entre a pessoa (Aluna) e a SoFIA (assistente). " +
          'Responda APENAS um JSON: {"resumo": "...", "motivo": "..."}. ' +
          "resumo: 2 a 4 frases em português do Brasil dizendo o que a pessoa queria e como terminou. Objetivo e fiel, sem listas. " +
          "motivo: UM destes códigos, pelo desfecho da conversa — " +
          "agendou (marcou aula experimental nesta conversa); " +
          "preco (achou caro, só quis saber o valor, pediu desconto e não seguiu); " +
          "horario (nenhum horário serve, trabalha no horário das aulas); " +
          "distancia (mora longe, localização ruim); " +
          "pensando (vai pensar, só pesquisando, vai ver depois, precisa falar com alguém); " +
          "saude (lesão, gravidez, aguardando liberação médica); " +
          "sumiu (parou de responder sem dar motivo); " +
          "aluna (já é aluna ou ex-aluna tratando de outro assunto: aula, plano, pagamento); " +
          "nao_lead (não é cliente: fornecedor, engano, propaganda, vaga de emprego); " +
          "outro (nenhum dos anteriores). Não invente.",
        messages: [{ role: "user", content: `Atendimento:\n\n${texto}` }],
      }),
    );
    registrarUso("resumo", MODELO_EXTRACAO, resp);
    const bruto = resp.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("");
    const m = bruto.match(/\{[\s\S]*\}/);
    const o = m ? JSON.parse(m[0]) : null;
    if (!o || typeof o.resumo !== "string") return { resumo: bruto.trim().slice(0, 1200), motivo: "" };
    const motivo = String(o.motivo || "").trim().toLowerCase();
    return { resumo: o.resumo.trim(), motivo: MOTIVOS_NAO_AGENDOU.includes(motivo) ? motivo : "outro" };
  } catch (e: any) {
    console.log("⚠️  resumirEClassificar falhou:", e?.message ?? e);
    return { resumo: "", motivo: "" };
  }
}

// Ficha da lead para o AVISO DE AGENDAMENTO da recepção: o que a lead contou na
// conversa (objetivo, restrição física, como conheceu, preocupação). A SoFIA não
// atende depois do agendamento — ela só passa adiante o que ouviu, para a
// recepcionista e a professora já chegarem sabendo quem é a pessoa.
// Devolve linhas "• Rótulo: texto" (só o que foi DITO) ou [] (nada útil / falha).
export async function fichaDaLead(linhas: { autor: string; texto: string }[]): Promise<{ campos: Record<string, string>; linhas: string[] }> {
  const texto = (linhas || [])
    .map((l) => `${l.autor === "aluna" ? "Lead" : l.autor === "humano" ? "Atendente" : "SoFIA"}: ${l.texto}`)
    .join("\n")
    .slice(-8000);
  const vazio = { campos: {}, linhas: [] as string[] };
  if (!texto.trim()) return vazio;
  try {
    const resp = await comRetry(() =>
      anthropic.messages.create({
        model: MODELO_EXTRACAO,
        ...semPensar(MODELO_EXTRACAO),
        max_tokens: 300,
        system:
          "Você prepara a ficha de uma lead que acabou de agendar uma aula experimental num Studio de treinamento para mulheres (SlimFit). " +
          "Leia a conversa entre a lead e a SoFIA (assistente) e extraia SOMENTE o que a LEAD disse sobre ela mesma. " +
          "Responda APENAS um JSON com estas chaves (string vazia quando ela não disse nada a respeito): " +
          '{"objetivo": "o que ela quer alcançar (ex.: emagrecer, voltar a treinar, fortalecer)", ' +
          '"restricao": "lesão, dor, gravidez, cirurgia, problema de saúde ou limitação física", ' +
          '"origem": "como conheceu o Studio (Instagram, indicação de alguém, passou na frente...)", ' +
          '"preocupacao": "dúvida ou receio que ela demonstrou (preço, horário, vergonha, nunca treinou...)", ' +
          '"outro": "algum detalhe pessoal útil para criar vínculo (ex.: vem com a irmã, mudou-se para o bairro)"}. ' +
          "Frases curtas, no máximo 15 palavras cada, em português do Brasil. Não invente nada; não repita o horário da aula nem o preço informado pela SoFIA.",
        messages: [{ role: "user", content: `Conversa:\n\n${texto}` }],
      }),
    );
    registrarUso("ficha", MODELO_EXTRACAO, resp);
    const bruto = resp.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("");
    const m = bruto.match(/\{[\s\S]*\}/);
    if (!m) return vazio;
    const o = JSON.parse(m[0]) || {};
    const rot: [string, string][] = [["objetivo", "Objetivo"], ["restricao", "Restrição"], ["origem", "Conheceu pelo"], ["preocupacao", "Preocupação"], ["outro", "Detalhe"]];
    const out: string[] = [], campos: Record<string, string> = {};
    for (const [k, r] of rot) {
      const v = String(o[k] || "").replace(/\s+/g, " ").trim().slice(0, 140);
      if (v && !/^(n[ãa]o (informad|dit|mencion)|nenhum|-|n\/a)/i.test(v)) { campos[k] = v; out.push(`• ${r}: ${v}`); }
    }
    return { campos, linhas: out };
  } catch (e: any) {
    console.log("⚠️  fichaDaLead falhou:", e?.message ?? e);
    return vazio;
  }
}

// Classifica a conversa contra uma lista de regras de tag por INTENÇÃO (gatilho
// 'ia'). Cada regra tem { tag, instrucao }. A SoFIA lê a conversa e devolve os
// NOMES das tags cuja intenção se aplica AGORA (com base na última mensagem da
// aluna + contexto). Uma única chamada cobre todas as regras. Best-effort:
// qualquer falha devolve [] (nenhuma tag é aplicada). Usa o modelo de extração
// (mais barato/rápido) e só é chamada quando existe ao menos uma regra 'ia'.
export async function classificarIntencaoTags(
  linhas: { autor: string; texto: string }[],
  regras: { tag: string; instrucao: string }[],
): Promise<string[]> {
  const regrasValidas = (regras || []).filter((r) => r && r.tag && r.instrucao);
  if (!regrasValidas.length) return [];
  const texto = (linhas || [])
    .map((l) => `${l.autor === "aluna" ? "Aluna" : l.autor === "humano" ? "Atendente" : "SoFIA"}: ${l.texto}`)
    .join("\n")
    .slice(0, 6000);
  if (!texto.trim()) return [];
  const catalogo = regrasValidas.map((r, i) => `${i + 1}. "${r.tag}" — ${r.instrucao}`).join("\n");
  try {
    const resp = await comRetry(() =>
      anthropic.messages.create({
        model: MODELO_EXTRACAO,
        ...semPensar(MODELO_EXTRACAO),
        max_tokens: 120,
        system:
          "Você classifica conversas de atendimento de um Studio de treinamento para mulheres (SlimFit). " +
          "Dada a conversa entre a aluna e a SoFIA e uma lista de tags (cada uma com uma descrição de quando aplicar), " +
          "decida QUAIS tags se aplicam AGORA, com base principalmente na ÚLTIMA mensagem da aluna e no contexto. " +
          "Seja conservador: só marque uma tag quando a intenção descrita realmente aparece. " +
          "Responda SOMENTE com um array JSON dos nomes EXATOS das tags que se aplicam (ex.: [\"Preço\"]). " +
          "Se nenhuma se aplica, responda [].",
        messages: [{ role: "user", content: `CONVERSA:\n${texto}\n\nTAGS:\n${catalogo}\n\nResponda apenas com o array JSON:` }],
      }),
    );
    registrarUso("tags", MODELO_EXTRACAO, resp); // classificação de intenção (tags 'ia')
    const bruto = resp.content
      .filter((b) => b.type === "text")
      .map((b) => (b as Anthropic.TextBlock).text)
      .join("")
      .replace(/```json|```/g, "")
      .trim();
    const m = bruto.match(/\[[\s\S]*\]/);
    if (!m) return [];
    const arr = JSON.parse(m[0]);
    if (!Array.isArray(arr)) return [];
    const nomes = arr.map((x) => String(x || "").trim());
    // Só devolve nomes que realmente existem nas regras (evita tag inventada).
    return regrasValidas.filter((r) => nomes.includes(r.tag)).map((r) => r.tag);
  } catch (e: any) {
    console.log("⚠️  classificarIntencaoTags falhou:", e?.message ?? e);
    return [];
  }
}

// Gera UMA mensagem de follow-up (retomada) para uma lead que esfriou sem agendar,
// com base nas últimas mensagens da conversa + uma instrução do Studio. Curta,
// calorosa e no tom da SoFIA. Retorna "" se não conseguir (o chamador não envia).
export async function gerarFollowup(
  linhas: { autor: string; texto: string; tipo?: string }[],
  instrucao: string,
  opts?: { nome?: string },
): Promise<string> {
  const texto = (linhas || [])
    .map((l) => `${l.autor === "aluna" ? "Aluna" : l.autor === "humano" ? "Atendente" : "SoFIA"}${l.tipo === "followup" ? " (retomada automática)" : ""}: ${l.texto}`)
    .join("\n")
    .slice(0, 6000);
  const instr = (instrucao || "").trim() ||
    "Escreva de forma elegante e madura — o público são mulheres exigentes e de alto padrão; nada de gírias, diminutivos ou tom infantil. " +
    "Retome o ponto onde a conversa parou: se já havia um dia/horário sendo tratado, proponha com naturalidade dar andamento ao agendamento naquele horário; " +
    "se não havia horário definido, faça um convite cordial para a aula experimental gratuita. " +
    "Reforce, com sobriedade e sem exageros, a confiança de que ela vai gostar da metodologia e dos treinos do SlimFit — um toque de valor, sem superlativos batidos nem promessas absolutas. " +
    "Feche de forma acolhedora, à disposição para qualquer dúvida.";
  // Saudação certa pelo horário LOCAL (São Paulo): o follow-up costuma cair num
  // dia/horário diferente do da conversa (a trava da janela empurra p/ o dia
  // seguinte), então abrir com "Bom dia/Boa tarde/Boa noite" + nome soa natural.
  let saudacao = "Olá";
  try {
    const h = Number(new Intl.DateTimeFormat("pt-BR", { hour: "numeric", hour12: false, timeZone: "America/Sao_Paulo" }).format(new Date()));
    saudacao = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
  } catch {}
  const primeiroNome = String(opts?.nome || "").trim().split(/\s+/)[0] || "";
  const exemploSaud = primeiroNome ? `${saudacao}, ${primeiroNome}! Tudo bem?` : `${saudacao}! Tudo bem?`;
  try {
    const resp = await comRetry(() =>
      anthropic.messages.create({
        model: MODELO_CONVERSA,
        ...semPensar(MODELO_CONVERSA),
        max_tokens: 320,
        system:
          "Você é a SoFIA, atendente virtual do SlimFit (Studio de treinamento para mulheres). " +
          "Uma lead conversou com você e parou de responder SEM agendar a aula experimental. " +
          "Escreva UMA única mensagem de WhatsApp para retomar a conversa, curta (2 a 3 frases, " +
          "no máximo 3 linhas), elegante e acolhedora — madura, nunca robótica nem infantil. " +
          (primeiroNome
            ? "COMECE com uma saudação cordial pelo primeiro nome dela, adequada ao período de agora "
            : "COMECE com uma saudação cordial adequada ao período de agora, SEM nome (você não sabe o nome dela; nunca escreva marcadores como [Nome]) ") +
          `(ex.: "${exemploSaud}"), porque pode ter se passado um tempo desde a última conversa. ` +
          "Depois retome o ponto onde a conversa parou. EVITE formalidade e frases longas: nada de " +
          "'estou à disposição', 'ficarei feliz em' ou 'assim que tiver um dia e horário de sua " +
          "preferência'. No máximo 1 emoji e no máximo 1 ponto de exclamação. Use o contexto da " +
          "conversa abaixo para ser específica quando fizer sentido. Não invente informações, não " +
          "repita algo que você já disse igual, não seja insistente. Português do Brasil. Responda " +
          "APENAS com o texto da mensagem, sem aspas, sem explicação.\n\n" +
          // A retomada só vale se a conversa ficou EM ABERTO. Se a própria lead
          // encerrou, mandar outra mensagem soa insistente — então a IA desiste.
          "ANTES DE ESCREVER, decida se vale a pena retomar. NÃO escreva a retomada quando a LEAD " +
          "encerrou a conversa: recusou ou disse que não tem interesse; adiou sem data (ex.: 'quem sabe " +
          "no futuro', 'agora não', 'mais pra frente', 'vou pensar e te falo'); agradeceu e se despediu; " +
          "ou já agendou / disse que vai até o Studio. Também não retome se ela respondeu a uma retomada " +
          "automática anterior encerrando. Vale o que a LEAD disse por último: se ela encerrou e DEPOIS " +
          "a SoFIA ainda insistiu (outro convite, outra oferta) sem resposta, isso NÃO reabre a conversa — " +
          "é para PULAR. Nesses casos responda EXATAMENTE: PULAR: <motivo em poucas " +
          "palavras>. Se ela apenas parou de responder com algo em aberto (uma dúvida, um horário, um " +
          "convite sem resposta), escreva a retomada normalmente — mesmo que a sua última mensagem tenha " +
          "sido cordial.\n\nOrientação do Studio: " + instr,
        messages: [{ role: "user", content: `Conversa até aqui:\n\n${texto || "(sem histórico registrado)"}\n\nEscreva a mensagem de retomada:` }],
      }),
    );
    registrarUso("followup", MODELO_CONVERSA, resp); // mensagem de retomada
    // nunca sai "[Nome]" para a lead (vira o nome ou sai)
    return semMarcadorDeNome(resp.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlock).text).join("").trim(), primeiroNome);
  } catch (e: any) {
    console.log("⚠️  gerarFollowup falhou:", e?.message ?? e);
    return "";
  }
}

interface ResumoAgendamento { nome_completo: string; email: string; dia: string; hora: string; }

async function extrairResumo(conversa: Conversa, nomeWhatsapp: string): Promise<ResumoAgendamento> {
  const transcricaoTexto = conversa.transcricao
    .map((m) => `${m.autor === "aluna" ? "Aluna" : "Sofia"}: ${m.texto}`)
    .join("\n");

  const resp = await comRetry(() =>
    anthropic.messages.create({
      model: MODELO_EXTRACAO,
      ...semPensar(MODELO_EXTRACAO),
      max_tokens: 300,
      // Cacheia o prompt de extração (fixo e reusado) — leitura barata nas próximas.
      system: [{ type: "text", text: carregarPromptExtracao(), cache_control: { type: "ephemeral" } }] as any,
      messages: [{ role: "user", content: `Nome do WhatsApp: ${nomeWhatsapp}\n\nConversa:\n${transcricaoTexto}` }],
    }),
  );

  const texto = resp.content
    .filter((b) => b.type === "text")
    .map((b) => (b as Anthropic.TextBlock).text)
    .join("")
    .replace(/```json|```/g, "")
    .trim();

  try { return JSON.parse(texto) as ResumoAgendamento; }
  catch { return { nome_completo: "", email: "", dia: "", hora: "" }; }
}

async function verificarEDispararAgendamento(telefone: string, conversa: Conversa) {
  if (conversa.resumoEnviado) return;
  if (conversa.solicitou) return; // a ferramenta solicitar_agendamento já cuidou — não duplica

  // GATILHO: só tenta extrair depois que um e-mail apareceu na conversa.
  // Checagem local (sem chamar API) — evita gasto/erro no começo do papo.
  const temEmail = conversa.transcricao.some(
    (m) => m.autor === "aluna" && /\S+@\S+\.\S+/.test(m.texto),
  );
  if (!temEmail) return;

  const nomeWhatsapp = "Aluna WhatsApp"; // no real: vem do perfil do contato (webhook)
  const resumo = await extrairResumo(conversa, nomeWhatsapp);

  const completo = resumo.nome_completo && resumo.email && resumo.dia && resumo.hora;
  if (!completo) return;
  // SOF-21: com duas lojas, só marca sozinho se a conversa já escolheu a loja.
  // _modoMulti: subiu com duas lojas e não lê as unidades agora — também não marca sozinho
  if ((lerUnidades().length >= 2 || _modoMulti) && !conversa.unidade) { console.log(`(agendamento automático) ${telefone}: sem a unidade escolhida — não marca sozinho.`); return; }
  // olhou as vagas/grade da outra loja depois de escolher: o horário pode ser de lá — não marca sozinho
  if (conversa.unidadeVista && conversa.unidadeVista !== conversa.unidade) { console.log(`(agendamento automático) ${telefone}: olhou a outra loja depois de escolher — não marca sozinho.`); return; }

  await enviarParaSeuSistema(telefone, resumo, conversa.unidade || "");
  conversa.resumoEnviado = true; marcarConversas();
}

// URL e token do seu serviço Python (o formulário que já roda no Render).
// Padrão = seu form no Render. Sobrescreva com:  set SOFIA_BOOK_URL=...
const SOFIA_BOOK_URL = process.env.SOFIA_BOOK_URL || "";
const SOFIA_TOKEN = process.env.SOFIA_TOKEN || "";
// Base do formulário (mesmo serviço do book-sofia) — usada para desmarcar/remarcar a experimental.
const SOFIA_API_BASE = SOFIA_BOOK_URL.replace(/\/api\/book-sofia\/?$/, "");
async function apiFormulario(rota: string, corpo: any, u?: Unidade | null): Promise<any> {
  const base = u ? u.bookUrl.replace(/\/api\/book-sofia\/?$/, "") : SOFIA_API_BASE; // SOF-21: o formulário da loja escolhida
  const r = await fetch(`${base}${rota}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Sofia-Token": u ? u.token : SOFIA_TOKEN },
    body: JSON.stringify(corpo),
  });
  return await r.json().catch(() => ({ ok: false, erro: "resposta inválida" }));
}

type ResultadoAgendamento =
  | { ok: true; when: string; aviso?: string }
  | { lotada: true; alternativas: string[]; motivo?: string }
  | { duplicado: true; existente: any }
  | { faltando: string[]; detalhe?: string }
  | { erro: true; detalhe?: string };

// Campos a mais do agendamento MANUAL (painel): decisão no cadastro duplicado
// (mãe x filha: "sobrescrever" | "novo") e tipo da aula ("circuito" = experimental
// do Circuito Slim, com serviço próprio). Vão iguais para a rota /api/book-sofia.
// nascimento (AAAA-MM-DD): o Fitily exige para marcar a experimental de lead nova (FIT-06).
// unidade (SOF-21): id da loja onde marcar, quando a SoFIA atende duas ou mais lojas.
type ExtraAgendamento = { acao_duplicado?: string; tipo?: string; nascimento?: string; unidade?: string };

// Registra um agendamento bem-sucedido num arquivo que o PAINEL consome para
// (a) auto-etiquetar o contato e (b) avisar no WhatsApp — configurável por tag.
const AGENDOU_FILE = path.join(BASE_DIR, "sofia-agendou.jsonl");
// Lê as regras da tag "alunas" (janela da recepção + número de aviso), gravadas
// pelo painel em sofia-alunas.json. Sem o arquivo, usa os padrões.
const ALUNAS_FILE = path.join(BASE_DIR, "sofia-alunas.json");
function lerAlunasCfg(): { ativo: boolean; janelaIni: string; janelaFim: string; recepcaoNumero: string; tag: string; tags: string[] } {
  const padrao = { ativo: true, janelaIni: "05:45", janelaFim: "16:30", recepcaoNumero: "", tag: "alunas", tags: ["alunas"] };
  try {
    const o = JSON.parse(fs.readFileSync(ALUNAS_FILE, "utf8")) || {};
    const cfg = { ...padrao, ...o };
    // Compat: config antiga tinha só "tag" (uma). Agora é uma LISTA "tags"
    // (aluna, ex-aluna, …). Sem "tags", deriva da "tag"; com "tags", ela manda.
    let tags = Array.isArray(o.tags) ? o.tags.map((t: any) => String(t || "").trim()).filter(Boolean) : [];
    if (!tags.length) tags = [String(cfg.tag || "alunas").trim() || "alunas"];
    cfg.tags = tags;
    cfg.tag = tags[0];
    return cfg;
  } catch { return padrao; }
}

// Avisa a recepção quando a SoFIA não consegue resolver sozinha (ex.: a aluna
// pediu remarcação mas não há reposição disponível). Usa a mesma fila de avisos
// que o listener já envia pelo WhatsApp.
// Contatos/tags são mantidos pelo painel; sobrescreva com CONTATOS_FILE se a
// sua instalação for diferente. Procura o contatos.json nos lugares onde ele costuma ficar (a Sofia roda de
// ChatBot/, mas o painel guarda o arquivo em Experimental/data/). Se nenhum
// existir, fica com o palpite padrão — temTagAluna trata a falta do arquivo.
// IMPORTANTE: BASE_DIR = SOFIA_DIR (ex.: /root/sofia-data), que NÃO é o
// repositório. O contatos.json é escrito pelo painel em <repo>/Experimental/data.
// Como a Sofia roda de <repo>/ChatBot, o caminho confiável é a partir de
// process.cwd() (a pasta ChatBot), não de BASE_DIR — foi por isso que a tag de
// aluna não era vista e a aluna era tratada como lead.
const CONTATOS_CANDIDATOS = [
  process.env.CONTATOS_FILE || "",
  path.resolve(process.cwd(), "..", "Experimental", "data", "contatos.json"),
  path.resolve(process.cwd(), "Experimental", "data", "contatos.json"),
  path.resolve(BASE_DIR, "..", "Experimental", "data", "contatos.json"),
  path.resolve(BASE_DIR, "..", "..", "Experimental", "data", "contatos.json"),
  path.resolve(BASE_DIR, "Experimental", "data", "contatos.json"),
  path.resolve(BASE_DIR, "data", "contatos.json"),
].filter(Boolean);
const CONTATOS_FILE = CONTATOS_CANDIDATOS.find((f) => { try { return fs.existsSync(f); } catch { return false; } })
  || CONTATOS_CANDIDATOS[CONTATOS_CANDIDATOS.length - 1];
try {
  const achou = fs.existsSync(CONTATOS_FILE);
  console.log(`📇 contatos.json: ${achou ? "usando " + CONTATOS_FILE : "NÃO ENCONTRADO (tags de aluna não funcionam). Defina CONTATOS_FILE no .env."}`);
} catch {}

// Compara etiquetas do jeito que a recepção escreve na vida real: a tag do
// painel pode vir como "0. Aluna", "Alunas", "aluna " ou "ALUNA". Tiramos
// acento, pontuação, numeração de ordenação ("0.", "FX-2.") e o plural, então
// todas essas grafias caem na MESMA chave. Sem isso, "0. Aluna" no contato não
// casava com "alunas" na configuração e a SoFIA tratava a aluna como lead.
function chaveTag(v: any): string {
  return String(v || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")   // sem acento
    .toLowerCase()
    .replace(/^\s*[a-z]{0,3}[-\s]?\d+[.)\-]\s*/, "")   // "0. ", "1) ", "FX-2. "
    .replace(/[^a-z0-9]+/g, "")                          // só letras/números
    .replace(/s$/, "");                                  // singular = plural
}

function temTagAluna(telefone: string): boolean {
  try {
    const cfg = lerAlunasCfg();
    const fonte = (cfg.tags && cfg.tags.length) ? cfg.tags : [cfg.tag || "alunas"];
    const alvos = new Set(fonte.map((t) => chaveTag(t)).filter(Boolean));
    if (!alvos.size) return false;
    const ult8 = String(telefone || "").replace(/\D/g, "").slice(-8);
    if (!ult8) return false;
    const bruto = JSON.parse(fs.readFileSync(CONTATOS_FILE, "utf8"));
    const lista: any[] = Array.isArray(bruto) ? bruto : Object.values(bruto || {});
    for (const c of lista) {
      const t = String(c?.tel || c?.telefone || "").replace(/\D/g, "");
      if (t && t.endsWith(ult8)) {
        // barra se o contato tem QUALQUER uma das etiquetas configuradas
        return (c?.tags || []).some((x: any) => alvos.has(chaveTag(x)));
      }
    }
  } catch { /* sem arquivo/contato = não é aluna */ }
  return false;
}

// ── Histórico do contato: ex-aluna / já fez aula experimental ─────────────
// As etiquetas vêm do painel (SoFIA → Configuração → "Ex-alunas e quem já fez
// experimental", gravadas em sofia-alunas.json). Sem configuração, vale o padrão
// "Ex Aluna" e "Fez aula Experimental" — comparados por chaveTag ("0. Ex Aluna",
// "FX 5. Fez experimental" etc. caem na mesma chave). Lista vazia = desligado.
// O contato (como está no contatos.json) pelos últimos 8 dígitos — null se não houver.
// Marcador de nome que a IA copia dos exemplos ("[Nome]"): nunca vai para a lead — Experimental/src/marcador-nome.js
export const semMarcadorDeNome: (texto: string, nome?: string) => string = marcadorNome.semMarcadorDeNome;
// Primeiro nome da lead nos Contatos do painel ("" se não houver ou for genérico, como "Contato 12").
// Nome todo em maiúsculas (vindo do EVO) fica só com a primeira maiúscula.
export function primeiroNomeDoContato(telefone: string): string {
  const n = String(contatoDoTelefone(telefone)?.nome || "").trim();
  if (!n || /^contato\s*\d*$/i.test(n)) return "";
  const p = n.split(/\s+/)[0] || "";
  return p && p === p.toUpperCase() ? p.charAt(0) + p.slice(1).toLowerCase() : p;
}
function contatoDoTelefone(telefone: string): any {
  try {
    const ult8 = String(telefone || "").replace(/\D/g, "").slice(-8);
    if (!ult8) return null;
    const bruto = JSON.parse(fs.readFileSync(CONTATOS_FILE, "utf8"));
    const lista: any[] = Array.isArray(bruto) ? bruto : Object.values(bruto || {});
    for (const c of lista) { const t = String(c?.tel || c?.telefone || "").replace(/\D/g, ""); if (t && t.endsWith(ult8)) return c; }
  } catch { /* sem arquivo/contato */ }
  return null;
}
function tagsDoContato(telefone: string): string[] {
  try {
    const ult8 = String(telefone || "").replace(/\D/g, "").slice(-8);
    if (!ult8) return [];
    const bruto = JSON.parse(fs.readFileSync(CONTATOS_FILE, "utf8"));
    const lista: any[] = Array.isArray(bruto) ? bruto : Object.values(bruto || {});
    for (const c of lista) {
      const t = String(c?.tel || c?.telefone || "").replace(/\D/g, "");
      if (t && t.endsWith(ult8)) return (c?.tags || []).map((x: any) => chaveTag(x)).filter(Boolean);
    }
  } catch { /* sem arquivo/contato */ }
  return [];
}
function listaTagsCfg(campo: "tagsExAluna" | "tagsFezExp", padrao: string[]): Set<string> {
  let lista = padrao;
  try {
    const o = JSON.parse(fs.readFileSync(ALUNAS_FILE, "utf8")) || {};
    if (Array.isArray(o[campo])) lista = o[campo].map((t: any) => String(t || "").trim()).filter(Boolean);
  } catch { /* sem arquivo → padrão */ }
  return new Set(lista.map((t) => chaveTag(t)).filter(Boolean));
}
// "exaluna" | "fezexp" | "" — ex-aluna vence quando tem as duas.
export function historicoDoContato(telefone: string): "exaluna" | "fezexp" | "" {
  const tags = tagsDoContato(telefone);
  if (!tags.length) return "";
  // Compara pelo FINAL da chave: "FX - 5. Fez experimental" vira "fx5fezexperimental"
  // (o prefixo com hífen não sai no chaveTag) e termina em "fezexperimental".
  const casa = (alvos: Set<string>) => tags.some((t) => [...alvos].some((a) => t === a || t.endsWith(a)));
  if (casa(listaTagsCfg("tagsExAluna", ["Ex Aluna"]))) return "exaluna";
  if (casa(listaTagsCfg("tagsFezExp", ["Fez aula Experimental", "Fez Experimental"]))) return "fezexp";
  return "";
}
function contextoHistorico(telefone: string): string {
  try {
    const h = historicoDoContato(telefone);
    if (h === "exaluna") return `

# CONTEXTO DESTA CONVERSA (vale ACIMA das seções SAUDAÇÃO INICIAL e VALORES)
- Esta pessoa JÁ FOI ALUNA do Studio (ex-aluna). Ela conhece o SlimFit e a nossa metodologia.
- NÃO se apresente como num primeiro contato, NÃO explique o que é o SlimFit nem a metodologia e NÃO pergunte se ela já conhece o Studio. Isso vale mesmo que a mensagem dela seja só "oi".
- Trate como um reencontro, com carinho (use o nome dela quando souber). Ex.: "Que bom falar com você de novo, [nome]! 💛"
- Responda o que ela perguntar (valores e promoção seguem a seção PREÇO E PROMOÇÃO). Se ela perguntar preço, dê o valor DIRETO — sem o "Studio de Personal exclusivo" e sem oferecer apresentar a metodologia (a regra da "1ª vez que o preço aparece" da seção VALORES não vale para ela).
- O convite é para ela VOLTAR a treinar: ofereça agendar uma *aula para ela retomar*. O agendamento é o mesmo da aula experimental (mesmas ferramentas e regras de horário e vaga) — só chame de "aula para você retomar/voltar", e não de "aula experimental para conhecer". O cadastro dela já existe: confirme nome completo e e-mail como de costume que o sistema reaproveita o cadastro.
- A etiqueta pode estar errada: se ela disser que NUNCA foi aluna daqui (ou que não é quem você pensa), acredite nela sem discutir — peça desculpas de forma leve ("Ah, me desculpa, confundi aqui! 😊") e siga o atendimento normal de primeiro contato (seção SAUDAÇÃO INICIAL e convite para a aula experimental gratuita). Não volte a tratá-la como ex-aluna nesta conversa.`;
    if (h === "fezexp") return `

# CONTEXTO DESTA CONVERSA (vale ACIMA das seções SAUDAÇÃO INICIAL e VALORES)
- Esta pessoa JÁ FEZ AULA EXPERIMENTAL aqui e ainda não fechou plano. Ela já conhece a nossa metodologia. A aula pode ter sido há muito tempo.
- NÃO se apresente como num primeiro contato, NÃO explique a metodologia de novo e NÃO ofereça "conhecer a metodologia". Isso vale mesmo que a mensagem dela seja só "oi".
- NUNCA pergunte como foi / o que ela achou da aula experimental — nem volte ao assunto da aula antiga. Se ELA comentar a aula, responda com carinho e siga.
- Trate como um reencontro, numa mensagem só (sem "tudo bem com você?" em balão separado), e convide para uma *aula para relembrar*: ela volta para sentir o treino de novo na prática. Ex.: "Que bom te ver de novo, [nome]! 💛 Que tal voltar para uma *aula para relembrar* e sentir o treino de novo na prática?"
- A *aula para relembrar* é *gratuita*, como a experimental. Chame sempre de "aula para relembrar" (não de "aula experimental"). O agendamento é o mesmo da aula experimental (mesmas ferramentas e regras de horário e vaga). O cadastro dela já existe: confirme nome completo e e-mail como de costume que o sistema reaproveita o cadastro.
- Se ela JÁ disse que quer marcar (ex.: "quero marcar", respondendo a uma campanha ou follow-up), vá DIRETO ao agendamento na mesma mensagem: "Que ótimo, [nome]! 💛 Qual dia e horário ficam melhor pra você?" — sem saudação longa e sem outras perguntas antes. Se ela está respondendo a uma mensagem do Studio (campanha ou follow-up, mostrada no CONTEXTO junto da mensagem dela), faça primeiro o que foi oferecido nela (ex.: enviar os horários).
- Fale da promoção vigente quando fizer sentido (valores e promoção seguem a seção PREÇO E PROMOÇÃO — só se a promoção estiver ativa hoje). Se ela perguntar preço, dê o valor DIRETO — sem o "Studio de Personal exclusivo" e sem oferecer apresentar a metodologia (a regra da "1ª vez que o preço aparece" da seção VALORES não vale para ela).
- A etiqueta pode estar errada: se ela disser que NUNCA fez aula experimental aqui, acredite nela sem discutir — peça desculpas de forma leve ("Ah, me desculpa, confundi aqui! 😊") e siga o atendimento normal de primeiro contato (apresentação, metodologia se ela quiser e convite para a aula experimental gratuita). Não volte a perguntar da aula anterior nesta conversa.`;
  } catch { /* sem contexto */ }
  return "";
}

// True quando o contato está marcado como "sem interesse" no painel. Usada para
// NÃO disparar follow-up de reengajamento a quem já disse que não quer — a tag
// vem escrita como "FX - 0. Sem interesse" (com prefixo de ordenação), então
// comparamos por conteúdo normalizado (sem acento/pontuação) contendo
// "seminteresse", em vez de igualdade exata de chave.
export function temTagSemInteresse(telefone: string): boolean {
  try {
    const ult8 = String(telefone || "").replace(/\D/g, "").slice(-8);
    if (!ult8) return false;
    const bruto = JSON.parse(fs.readFileSync(CONTATOS_FILE, "utf8"));
    const lista: any[] = Array.isArray(bruto) ? bruto : Object.values(bruto || {});
    const norm = (v: any) => String(v || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "");
    for (const c of lista) {
      const t = String(c?.tel || c?.telefone || "").replace(/\D/g, "");
      if (t && t.endsWith(ult8)) {
        return (c?.tags || []).some((x: any) => norm(x).includes("seminteresse"));
      }
    }
  } catch { /* sem arquivo/contato = trata como não marcado */ }
  return false;
}

// True quando a RECEPÇÃO está no expediente e o contato é aluna contratada —
// nesse caso a Sofia não responde (quem atende é a recepcionista).
// A janela pode virar a meia-noite (ex.: 17:00–07:00).
// Aviso anexado ao prompt quando o contato JÁ É ALUNA (tag do painel). Resolve o
// caso da aluna que manda só "oi": sem isso a Sofia se apresentaria como se fosse
// a primeira conversa dela com o Studio.
function contextoAluna(telefone: string): string {
  try {
    // A regra de aluna é controlada pelo interruptor "Ligado" (sofia-alunas.json).
    // Desligada (ex.: instância dos LEADS, número A) → nenhum tratamento de aluna:
    // esta instância trata todo mundo como lead/primeiro contato.
    if (!lerAlunasCfg().ativo) return "";
    if (!temTagAluna(telefone)) return "";
    return `

# CONTEXTO DESTA CONVERSA (vale ACIMA da seção SAUDAÇÃO INICIAL)
- Esta pessoa JÁ É ALUNA CONTRATADA do Studio — ela treina aqui. Não é lead.
- NÃO se apresente, NÃO explique o que é o SlimFit e NÃO pergunte "você já conhece
  a nossa metodologia?". Ela conhece. Isso vale mesmo que a mensagem dela seja só "oi".
- NÃO ofereça aula experimental gratuita nem tabela de preços por iniciativa própria.
- Cumprimente de forma breve e calorosa (use o nome dela quando souber) e pergunte
  como pode ajudar. Ex.: "Oi, [nome]! 😊 Como posso te ajudar?"
- Você NÃO consulta nem altera nada da aluna (aulas, horários, contrato, reposição, trancamento,
  remarcação). Isto vale ACIMA da seção ALUNAS CONTRATADAS do prompt, se ela falar de outra coisa.
- Se ela pedir para remarcar, desmarcar ou trocar de horário, ou perguntar das aulas dela, do
  contrato, de reposição ou de trancamento: chame chamar_recepcao, diga com carinho que a recepção
  vai chamá-la e mande o link do WhatsApp da recepção que a ferramenta devolver.
- Dúvidas gerais (endereço, estrutura, metodologia) você pode responder normalmente.`;
  } catch { return ""; }
}

// Injeta a DATA DE HOJE (relógio real do servidor, fuso de Brasília) no fim do
// prompt, recalculada a cada mensagem. Assim a SoFIA sabe o dia atual e consegue
// decidir sozinha se uma promoção com validade por mês/período está vigente —
// sem cron nem "job da meia-noite" (vira na hora que a próxima mensagem chega).
// Fica no FIM (junto do contexto de aluna) para não quebrar o cache do prompt.
// Promoção do prompt: lê "Nome:" e "Validade: de DD/MM/AAAA a DD/MM/AAAA" do bloco
// PROMOÇÃO e diz se está VIGENTE hoje. A SoFIA errava essa conta de datas (ou
// escolhia a frase do valor cheio) — agora o veredito vem pronto, calculado aqui.
function statusPromocao(prompt: string, hojeIso: string): { nome: string; de: string; ate: string; ativa: boolean } | null {
  try {
    const i = prompt.search(/^\s*PROMO[ÇC][ÃA]O\s*:/im);
    if (i < 0) return null;
    const bloco = prompt.slice(i, i + 3000);
    if (/^\s*PROMO[ÇC][ÃA]O\s*:\s*nenhuma/im.test(bloco)) return null;
    const v = /Validade\s*:[^\n]*?(\d{2})\/(\d{2})\/(\d{4})[^\n]*?(\d{2})\/(\d{2})\/(\d{4})/i.exec(bloco);
    if (!v) return null;
    const de = `${v[3]}-${v[2]}-${v[1]}`, ate = `${v[6]}-${v[5]}-${v[4]}`;
    const n = /Nome\s*:\s*\*?([^*\n]+)\*?/i.exec(bloco);
    return { nome: (n ? n[1] : "").trim(), de: `${v[1]}/${v[2]}/${v[3]}`, ate: `${v[4]}/${v[5]}/${v[6]}`, ativa: hojeIso >= de && hojeIso <= ate };
  } catch { return null; }
}

// Bueno, 02/12/2026: a lead escreveu "Olá! Gostaria de agendar uma aula gratuita!"
// às 23:13 e a SoFIA foi direto para a grade, sem boa noite nem apresentação — a regra
// do agendamento passou na frente da SAUDAÇÃO INICIAL, e a IA não sabia a hora.
export function cumprimentoDoPeriodo(agora = new Date()): { hora: string; cumprimento: string } {
  const hora = agora.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hour12: false });
  const h = parseInt(hora.slice(0, 2), 10);
  const cumprimento = h >= 5 && h < 12 ? "Bom dia" : h >= 12 && h < 18 ? "Boa tarde" : "Boa noite";
  return { hora, cumprimento };
}
export function lembreteAbertura(agora = new Date()): string {
  const { hora, cumprimento } = cumprimentoDoPeriodo(agora);
  return `[INÍCIO DA CONVERSA — agora são ${hora} (Brasília), então o cumprimento é *${cumprimento}*. Esta é a sua 1ª resposta: faça a ABERTURA da seção SAUDAÇÃO INICIAL antes de qualquer outra coisa — "${cumprimento}! 😊 Tudo bem com você?" + as boas-vindas e a sua apresentação — mesmo que ela já peça para agendar, pergunte preço ou mande uma dúvida. Só depois responda ao que ela trouxe (se ela quer agendar: a grade e a pergunta de dia/horário vêm na mesma resposta, depois da abertura).]\n\nMensagem dela agora: `;
}

function contextoData(prompt = ""): string {
  try {
    const opts = { timeZone: "America/Sao_Paulo" } as const;
    const data = new Date().toLocaleDateString("pt-BR", { ...opts, day: "2-digit", month: "2-digit", year: "numeric" });
    const diaSemana = new Date().toLocaleDateString("pt-BR", { ...opts, weekday: "long" });
    const mesAno = new Date().toLocaleDateString("pt-BR", { ...opts, month: "long", year: "numeric" });
    const hojeIso = new Date().toLocaleDateString("en-CA", opts);
    const p = statusPromocao(prompt, hojeIso);
    const linhaPromo = !p ? "" : p.ativa
      ? `\n- PROMOÇÃO HOJE: *ATIVA* — ${p.nome ? `*${p.nome}* ` : ""}(válida de ${p.de} a ${p.ate}). Já está calculado: NÃO refaça a conta de datas. Sempre que falar de preço/valores, use a FRASE DA PROMOÇÃO da seção PREÇO E PROMOÇÃO — é proibido responder só com "nossos planos começam em R$…" sem a promoção.`
      : `\n- PROMOÇÃO HOJE: *INATIVA* (${p.nome ? `${p.nome}, ` : ""}validade ${p.de} a ${p.ate}). Já está calculado: fale só o valor cheio e NUNCA mencione essa promoção, desconto ou vouchers.`;
    return `

# DATA DE HOJE (fonte da verdade para datas — vale acima de qualquer texto)
- Hoje é ${data} (${diaSemana}), horário de Brasília. Estamos em ${mesAno}.
- Use SEMPRE esta data para decidir se uma promoção com validade por mês/período está vigente. NUNCA suponha o mês por conta própria.${linhaPromo}`;
  } catch { return ""; }
}

// SOF-21: SoFIA de duas ou mais lojas — quais são, quando perguntar e a já escolhida.
function contextoUnidades(conversa: Conversa | null, telefone = ""): string {
  const lista = lerUnidades();
  if (lista.length < 2) return "";
  const nomes = lista.map((u) => `*${u.nome}*`).join(" e ");
  const esc = conversa?.unidade ? lista.find((u) => u.id === conversa.unidade) : null;
  // já agendou numa das lojas antes (etiqueta da unidade): a SoFIA confirma, não assume
  const antes = !esc && telefone ? lista.filter((u) => tagsDoContato(telefone).includes(chaveTag(u.tag))) : [];
  // decisão do dono (19/12/2026): pergunta a unidade logo após a apresentação — só para lead nova
  // (sem unidade escolhida, sem etiqueta de loja e que não é aluna contratada)
  // Só na PRIMEIRA resposta da SoFIA nesta conversa: depois, se ela não respondeu, a SoFIA pergunta
  // na hora de agendar ou de ver a grade/preços (a linha de baixo) — não repete a pergunta a cada mensagem.
  // campanha, follow-up e resposta da recepção também ficam como "sofia" na conversa, marcadas
  // ext — não contam. Conversa de antes desta versão (sem a marca) conta como já respondida: a
  // pergunta nunca sai no meio de uma conversa em andamento.
  const primeira = !(conversa?.transcricao || []).some((m) => m && m.autor === "sofia" && !m.ext);
  // tabela única: a pergunta da unidade não vale para os preços
  const unica = tabelaUnica();
  const quando = unica ? "ver a grade ou os horários" : "ver a grade, os horários ou a tabela de preços";
  const perguntarJa = primeira && !esc && !antes.length && !(telefone && temTagAluna(telefone));
  return `

# UNIDADES (esta SoFIA atende mais de uma loja)
- Você atende as unidades ${nomes}. Cada uma tem a sua grade, as suas vagas e a sua recepção.
${perguntarJa ? `- Na sua PRIMEIRA resposta, logo depois da apresentação (no fim da mesma mensagem), pergunte em qual unidade ela gostaria de ser atendida. Ex.: "Você gostaria de atendimento na ${lista.map((u) => u.nome).join(" ou na ")}?". Quando ela responder, chame escolher_unidade com a unidade dela. Se ela não responder e pedir outra coisa, atenda e pergunte de novo na hora de agendar ou de ${quando}.\n` : ""}- Passe 'unidade' em consultar_vaga, verificar_disponibilidade, solicitar_agendamento, enviar_midia, remarcar_experimental e desmarcar_experimental. Sem a unidade escolhida, pergunte antes de chamar a ferramenta (cada loja tem a sua grade${unica ? " e as suas vagas" : ", vagas e preços"}). Ex.: "Claro! Para qual unidade você quer ver a grade: ${lista.map((u) => u.nome).join(" ou ")}?".${unica ? `\n- A tabela de preços e os valores são os MESMOS em todas as unidades: siga as regras de preço do prompt e, quando for a hora da tabela, chame enviar_midia("precos") SEM perguntar a unidade — nunca diga que precisa da unidade para falar de preço ou enviar a tabela.` : ""}
- Se ela perguntar o endereço, informe o das unidades, conforme o prompt.${esc ? `\n- Nesta conversa ela já escolheu a unidade *${esc.nome}* — use essa, a não ser que ela diga que mudou.` : ""}${antes.length === 1 ? `\n- Ela já agendou antes na unidade *${antes[0].nome}*. Na hora de ver a grade ou agendar, confirme: "Vai ser na ${antes[0].nome} de novo?" — e passe a unidade que ela disser.` : ""}`;
}

function recepcaoAtendendo(telefone: string): boolean {
  try {
    const cfg = lerAlunasCfg();
    if (!cfg.ativo) { console.log(`(recepção) ${telefone}: regra desligada — SoFIA responde.`); return false; }
    const ehAluna = temTagAluna(telefone);
    if (!ehAluna) { console.log(`(recepção) ${telefone}: NÃO reconhecida (tags alvo="${(cfg.tags || [cfg.tag]).join(", ")}") — SoFIA responde.`); return false; }
    const agora = new Date().toLocaleTimeString("pt-BR", {
      timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hour12: false,
    });
    const m = (t: string) => { const p = String(t || "").split(":"); return (+p[0] || 0) * 60 + (+p[1] || 0); };
    const a = m(agora), ini = m(cfg.janelaIni), fim = m(cfg.janelaFim);
    const dentro = ini <= fim ? (a >= ini && a < fim) : (a >= ini || a < fim);
    if (dentro) console.log(`🎓 ${telefone}: aluna dentro do horário da recepção (${cfg.janelaIni}–${cfg.janelaFim}, agora ${agora}) — SoFIA não responde.`);
    else console.log(`(recepção) ${telefone}: aluna, mas FORA do horário (${cfg.janelaIni}–${cfg.janelaFim}, agora ${agora}) — SoFIA responde.`);
    return dentro;
  } catch (e: any) { console.log(`(recepção) ${telefone}: erro — ${e?.message || e}`); return false; }
}

// SOF-17: aluna pediu algo da conta dela → aviso para o WhatsApp da recepção (painel →
// SoFIA → Alunas contratadas). Devolve true se o aviso foi para a fila.
// desmarcarLead: lead pediu para desmarcar a experimental numa unidade no Fitily (FIT-06).
// SOF-21: o WhatsApp da recepção da loja `u`. A loja que não é a principal e está sem recepção
// cadastrada → "" (nunca a recepção da outra loja — decisão do dono: cada loja só recebe o dela).
function recepcaoDaLoja(u: Unidade | null | undefined, padrao: string): string {
  if (u && u.recepcao) return u.recepcao;
  if (u && !u.principal) { console.log(`⚠️  a unidade ${u.nome} está sem WhatsApp da recepção (SoFIA → Configuração → 🏬 Unidades) — aviso não enviado para outra loja.`); return ""; }
  return padrao;
}
function avisarRecepcao(telefoneAluna: string, assunto: string, desmarcarLead = false, avisoPronto = "", u?: Unidade | null): boolean {
  try {
    const cfg = lerAlunasCfg();
    // SOF-21: com duas lojas, o aviso vai para a recepção da loja escolhida (e diz qual é).
    const numero = recepcaoDaLoja(u, cfg.recepcaoNumero);
    if (!numero) { console.log("🎓 aluna pediu a recepção, mas não há WhatsApp da recepção no painel — sem aviso."); return false; }
    const tel = String(telefoneAluna || "").replace(/\D/g, "");
    const sobre = String(assunto || "").replace(/\s+/g, " ").trim().slice(0, 180) || "falar com a recepção";
    const aviso = avisoPronto ? avisoPronto : desmarcarLead
      ? `📅 *Lead pediu para desmarcar a aula experimental*\n\nContato: ${tel}\nAssunto: ${sobre}\n\nA SoFIA não desmarca no Fitily: desmarque lá. Ela disse à lead que a recepção cuida disso.`
      : `🎓 *Aluna precisa de atendimento*\n\nContato: ${tel}\nAssunto: ${sobre}\n\nA SoFIA disse que a recepção vai chamá-la e mandou o link do WhatsApp da recepção.`;
    const texto = u ? `${aviso}\n\n🏠 Unidade: *${u.nome}*` : aviso;
    fs.appendFileSync(AVISOS_OUT_FILE, JSON.stringify({ numero, texto, em: Date.now(), sobre: tel, motivo: "aluna" }) + "\n"); // sobre = de qual aluna (marca na conversa dela)
    console.log(`🎓 aviso de aluna enfileirado para ${numero} (contato ${tel}${u ? ", unidade " + u.id : ""}).`);
    return true;
  } catch (e: any) { console.log("⚠️  avisarRecepcao falhou:", e?.message ?? e); return false; }
}

// Link do WhatsApp da recepção que vai para a aluna (SOF-17): o mesmo que o prompt da
// loja já dá às leads (api.whatsapp.com/send?phone=… ou wa.me/…); sem ele, o número
// "WhatsApp da recepção" do painel. Vazio se não houver nenhum.
export function linkRecepcaoDe(prompt: string, recepcaoNumero: string): string {
  const m = /(?:api\.whatsapp\.com\/send\?phone=|wa\.me\/)\+?(\d{10,13})/.exec(String(prompt || ""));
  if (m) return `https://api.whatsapp.com/send?phone=${m[1]}`;
  const n = String(recepcaoNumero || "").replace(/\D/g, "");
  if (n.length >= 10 && n.length <= 13) return `https://api.whatsapp.com/send?phone=${n.length <= 11 ? "55" + n : n}`;
  return "";
}
function linkRecepcao(u?: Unidade | null): string {
  if (u && u.recepcao) return linkRecepcaoDe("", u.recepcao); // SOF-21: a recepção da loja escolhida
  if (u && !u.principal) return ""; // loja sem recepção cadastrada: nunca o link da outra loja
  try { return linkRecepcaoDe(carregarPrompt(), lerAlunasCfg().recepcaoNumero); } catch { return ""; }
}

// IND-02: o canal do agendamento é o de onde ele veio. O Cadastro Express entra na mesma
// fila que a SoFIA também consome; quando era a SoFIA que agendava, ele saía como "SoFIA"
// no Funil e a recepção era avisada do cadastro que ela mesma fez (Lago Norte, 09/12/2026).
export function canalDoAgendamento(origem: string): string {
  return String(origem || "").trim().toLowerCase() === "express" ? "express" : "sofia";
}
function registrarAgendamento(telefone: string, nome: string, when: string, canal: string = "sofia", unidade = "") {
  try {
    const tel = String(telefone || "").replace(/\D/g, "");
    if (!tel) return;
    const reg: Record<string, any> = { telefone: tel, nome: nome || "", when: when || "", canal, em: Date.now() };
    if (unidade) reg.unidade = unidade; // SOF-21: o painel de cada loja só trata os da loja dele
    fs.appendFileSync(AGENDOU_FILE, JSON.stringify(reg) + "\n", "utf8");
  } catch (e: any) { console.log("⚠️  registrarAgendamento falhou:", e?.message ?? e); }
}

// Caminho ÚNICO de agendamento no EVO (via o formulário). Devolve o resultado
// REAL para quem chamou — usado pela ferramenta solicitar_agendamento e pelo
// fallback automático. A aluna manda "dia"/"hora" em linguagem natural OU já
// vem "AAAA-MM-DD HH:MM"; o parse do Python resolve a data real.
async function bookNoEvo(telefone: string, nome: string, email: string, when: string, origem: string = "", extra: ExtraAgendamento = {}): Promise<ResultadoAgendamento> {
  // `origem` distingue a fonte do agendamento para o texto de confirmação:
  // "express" = Cadastro Express (texto próprio); vazio = formulário/SoFIA.
  const corpo: Record<string, string> = { nome, email, telefone, when, origem };
  if (extra.acao_duplicado) corpo.acao_duplicado = String(extra.acao_duplicado);
  if (extra.tipo === "circuito") corpo.tipo = "circuito";
  if (extra.nascimento && /^\d{4}-\d{2}-\d{2}$/.test(extra.nascimento)) corpo.nascimento = extra.nascimento;
  // Ex-aluna / já fez experimental agendando pela SoFIA: o cadastro já existe no
  // EVO — pede para reaproveitá-lo (o formulário só reaproveita se o nome bater;
  // nome diferente no mesmo telefone = outra pessoa → cadastro novo).
  if (!origem && historicoDoContato(telefone)) corpo.reusar_cadastro = "1";
  // SOF-21: SoFIA de duas lojas → o formulário (e o token) da loja escolhida. Sem unidade
  // (painel antigo, agendamento automático sem loja) fica a principal, como sempre.
  const lista = lerUnidades();
  const u = lista.length >= 2 ? (acharUnidade(extra.unidade, lista) || (extra.unidade ? null : lista.find((x) => x.principal)) || null) : null;
  // loja pedida que não existe aqui (painel com SOFIA_UNIDADE errado): NÃO marca na principal
  if (lista.length >= 2 && extra.unidade && !u) { console.log(`⚠️  agendamento com unidade desconhecida "${extra.unidade}" — não marquei.`); return { erro: true, detalhe: `A unidade "${extra.unidade}" não está nas unidades desta SoFIA (confira SOFIA_UNIDADE no .env do painel).` }; }
  // Esta SoFIA está atendendo UMA loja (arquivo de unidades incompleto ou mudou sem reiniciar), mas o
  // pedido diz outra loja (o painel dela): NÃO marca no formulário desta.
  if (lista.length < 2 && extra.unidade) {
    let idP = ""; try { idP = sofiaUnidades.idDaPrincipal((JSON.parse(fs.readFileSync(sofiaUnidades.arquivo(), "utf8")) || {}).unidades); } catch { /* sem arquivo = uma loja só */ }
    // subiu com duas lojas e o arquivo sumiu/estragou: a principal é a do início
    if (!idP) idP = (UNIDADES_INICIO.find((x) => x.principal) || { id: "" }).id;
    // reiniciou sem o arquivo: a loja desta SoFIA é a do Experimental/.env da pasta dela (SOFIA_UNIDADE)
    if (!idP) { try { const m = /^\s*SOFIA_UNIDADE\s*=\s*["']?([^"'\r\n#]+)/m.exec(fs.readFileSync(path.resolve(process.cwd(), "..", "Experimental", ".env"), "utf8")); if (m) idP = sofiaUnidades.normNome(m[1]).replace(/ /g, ""); } catch { /* sem .env */ } }
    const pedida = sofiaUnidades.normNome(extra.unidade).replace(/ /g, "");
    if (idP && pedida && pedida !== idP) { console.log(`⚠️  agendamento para a unidade "${extra.unidade}", mas esta SoFIA atende uma loja só agora — não marquei.`); return { erro: true, detalhe: `A SoFIA não está atendendo a unidade "${extra.unidade}" agora (confira as unidades em SoFIA → Configuração e reinicie a SoFIA).` }; }
  }
  const urlBook = u ? u.bookUrl : SOFIA_BOOK_URL, tokenBook = u ? u.token : SOFIA_TOKEN;
  let resp: any;
  try {
    resp = await comRetry(async () => {
      const r = await fetch(urlBook, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Sofia-Token": tokenBook },
        body: JSON.stringify(corpo),
      });
      // 5xx é temporário → deixa o comRetry tentar de novo. 4xx é definitivo.
      if (r.status >= 500) throw Object.assign(new Error(`EVO/serviço ${r.status}`), { status: r.status });
      return r;
    });
  } catch (e: any) {
    console.log("⚠️  Falha ao agendar no EVO (rede/serviço):", e?.message ?? e);
    return { erro: true, detalhe: e?.message };
  }

  const data: any = await resp.json().catch(() => ({}));

  if (resp.ok && data.ok) {
    console.log(`✅ AGENDADO NO EVO: ${nome} em ${data.when} (idProspect=${data.idProspect})`);
    registrarAgendamento(telefone, nome, data.when, canalDoAgendamento(origem), u ? u.id : ""); // avisa o painel (auto-tag + notificação; Express sem aviso)
    return data.aviso ? { ok: true, when: data.when, aviso: String(data.aviso) } : { ok: true, when: data.when };
  }
  // Cadastro de OUTRA pessoa com o mesmo telefone (mãe x filha): a tela do painel
  // pergunta "mesma pessoa" ou "outra pessoa" e reenvia com acao_duplicado.
  if (resp.status === 409 && data?.motivo === "cadastro_existente" && data?.existente) {
    return { duplicado: true, existente: data.existente };
  }
  // Fitily (FIT-06): faltou a data de nascimento/e-mail, ou o telefone é de aluna,
  // ex-aluna ou de outra pessoa (não é lotação: não oferece outros horários).
  if (resp.status === 422 && data?.motivo === "faltando") {
    return { faltando: Array.isArray(data.campos) ? data.campos.map(String) : ["nascimento"], detalhe: String(data.erro || "") };
  }
  if (resp.status === 409 && data?.motivo === "recusado_fitily") {
    console.log("⚠️  Fitily recusou o agendamento:", data?.recusa);
    return { erro: true, detalhe: String(data.erro || "") };
  }
  // Turma cheia/indisponível: o lead já ficou cadastrado no EVO; a Sofia oferece
  // as alternativas retornadas para a aluna escolher outro horário.
  if (resp.status === 409) {
    const alternativas = Array.isArray(data.alternativas) ? data.alternativas.filter(Boolean) : [];
    console.log(`⚠️  Sem vaga para ${nome}. Alternativas:`, alternativas);
    return { lotada: true, alternativas, motivo: String(data?.detalhe || "").slice(0, 300) };
  }
  console.log("⚠️  Falha ao agendar no EVO:", resp.status, data);
  return { erro: true, detalhe: data?.erro };
}

async function enviarParaSeuSistema(telefone: string, resumo: ResumoAgendamento, unidade = ""): Promise<ResultadoAgendamento> {
  return bookNoEvo(telefone, resumo.nome_completo, resumo.email, `${resumo.dia} às ${resumo.hora}`, "", { unidade });
}

// Agendamento MANUAL (atendente pelo painel): mesma rota do EVO que a SoFIA usa
// (cadastra + marca). Devolve o resultado real para o painel mostrar.
export async function agendarManual(telefone: string, nome: string, email: string, when: string, origem: string = "", extra: ExtraAgendamento = {}): Promise<ResultadoAgendamento> {
  const tel = String(telefone || "").replace(/\D/g, "");
  if (!tel) return { erro: true, detalhe: "telefone inválido" };
  // E-mail agora é OBRIGATÓRIO: o EVO passou a exigi-lo no cadastro do prospect.
  // O painel/rota já validam antes de enfileirar; reforçamos aqui por segurança.
  if (!String(nome || "").trim() || !String(when || "").trim()) return { erro: true, detalhe: "faltam nome ou data/horário" };
  // `origem` ("express" p/ Cadastro Express) segue até o outbox p/ escolher o texto.
  return bookNoEvo(tel, String(nome).trim(), String(email || "").trim(), String(when).trim(), String(origem || "").trim(), extra);
}

// ══════════════════════════════════════════════════════════════════════════
// 7) TESTES
// ══════════════════════════════════════════════════════════════════════════
async function testeAutomatico() {
  const ALUNA = "+5562911111111";
  const fala = async (t: string) => { console.log("\n👤", t); console.log("🤖", await responderComMemoria(ALUNA, t)); };
  await fala("Oi! Quero agendar uma aula experimental");
  await fala("Meu nome é Bruna Alves da Silva");
  await fala("meu email é BRUNA.MELO @gmail.com");
  await fala("pode ser quinta-feira às 9h30"); // os 4 campos fecham → deve disparar
}

async function chatInterativo() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const telefone = "+5562900000000";
  console.log('Chat com a Sofia (digite "sair" para encerrar)\n');
  while (true) {
    const msg = await rl.question("👤 Você: ");
    if (msg.trim().toLowerCase() === "sair") break;
    console.log("🤖 Sofia:", await responderComMemoria(telefone, msg), "\n");
  }
  rl.close();
}

// Só roda o teste/chat quando a sofia.ts é executada DIRETAMENTE (tsx sofia.ts).
// Quando é IMPORTADA (pelo sofia-listener.ts), não dispara nada.
const _ehEntrada = /(^|[\\/])sofia\.ts$/.test(process.argv[1] || "");
if (_ehEntrada) {
  if (process.argv.includes("--chat")) chatInterativo().catch(console.error);
  else testeAutomatico().catch(console.error);
}
