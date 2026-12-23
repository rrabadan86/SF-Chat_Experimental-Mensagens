/**
 * sofia-editor.js — lê/grava os arquivos da Sofia (o chatbot em ../../ChatBot),
 * para a aba "🤖 Sofia" do painel editar o prompt e as configs SEM tocar em
 * código e sem reiniciar (a Sofia lê os arquivos a cada conversa).
 *
 * Substitui o antigo ChatBot/editor.ts (telinha separada) — a mesma lógica de
 * seções (# ...), extração, mídias, estado on/off e pausa, agora no painel.
 *
 * A pasta da Sofia é configurável (SOFIA_DIR); o padrão é a pasta ChatBot do
 * mesmo repositório. Se ela não existir nesta máquina, disponivel() é false.
 */
const fs = require('fs');
const path = require('path');

const DIR = process.env.SOFIA_DIR || path.resolve(__dirname, '..', '..', 'ChatBot');
const F = {
  prompt: path.join(DIR, 'sofia-prompt.txt'),
  promptBak: path.join(DIR, 'sofia-prompt.bak.txt'),
  extracao: path.join(DIR, 'sofia-extracao.txt'),
  extracaoBak: path.join(DIR, 'sofia-extracao.bak.txt'),
  estado: path.join(DIR, 'sofia-estado.txt'),
  pausa: path.join(DIR, 'sofia-pausa-min.txt'),
  sessao: path.join(DIR, 'sofia-sessao-horas.txt'), // janela de memória da conversa (horas) — lida pela Sofia
  healthMin: path.join(DIR, 'sofia-health-min.txt'), // intervalo do health-check (min) — lido pelo listener
  agruparSeg: path.join(DIR, 'sofia-agrupar-seg.txt'), // debounce de mensagens (seg) — lido pelo listener
  quieto: path.join(DIR, 'sofia-quieto.json'), // janela do filtro "sem resposta do contato" (painel)
  inboxDias: path.join(DIR, 'sofia-inbox-dias.txt'), // retenção da inbox (dias; 0 = sempre) — lida pelo listener
  midias: path.join(DIR, 'sofia-midias.txt'),
  ritmo: path.join(DIR, 'sofia-ritmo.json'), // "jeito humano" (velocidade/pausas) — lido pelo listener
  waStatus: path.join(DIR, 'sofia-wa-status.json'), // publicado pelo listener da Sofia
  conversas: path.join(DIR, 'sofia-conversas.json'), // inbox — publicado pelo listener
  historico: path.join(DIR, 'sofia-historico.json'), // histórico de interações — publicado pelo listener
  agendou: path.join(DIR, 'sofia-agendou.jsonl'), // agendamentos concluídos — a SoFIA escreve, o painel consome
  avisos: path.join(DIR, 'sofia-avisos.jsonl'), // recados p/ um número — o painel escreve, o listener envia
  regras: path.join(DIR, 'sofia-regras.json'), // regras de automação por gatilho — painel escreve, listener lê
  eventos: path.join(DIR, 'sofia-eventos.jsonl'), // ações de automação — listener escreve, painel consome
  respostas: path.join(DIR, 'sofia-respostas.jsonl'), // fila de respostas do painel → listener envia
  agendarInbox: path.join(DIR, 'sofia-agendar-inbox.jsonl'), // pedidos de agendamento manual do painel → listener agenda no EVO
  agendarResult: path.join(DIR, 'sofia-agendar-result.json'), // resultado do agendamento manual por id → painel consulta
  humano: path.join(DIR, 'sofia-humano.json'), // conversas sob controle humano (Sofia não responde) — lido pela Sofia
  humanoLock: path.join(DIR, 'sofia-humano-lock.txt'), // minutos que uma conversa assumida fica travada p/ outros atendentes (e a Sofia fora) — painel escreve, sofia.ts lê
  humanoLog: path.join(DIR, 'sofia-humano-log.jsonl'), // histórico de assumir/devolver por conversa — mostrado no timeline do painel
  tagLog: path.join(DIR, 'sofia-tag-log.jsonl'), // histórico de tags aplicadas por automação (novo/palavra/ia/campanha/encerrou) — mostrado no timeline
  bloqueios: path.join(DIR, 'sofia-bloqueios.json'), // números bloqueados (Sofia ignora) — painel escreve, listener lê
  alunas: path.join(DIR, 'sofia-alunas.json'), // regras da tag 'alunas' (janela da recepcao + numero de aviso) — painel escreve, sofia.ts/listener leem
  naoResponder: path.join(DIR, 'sofia-nao-responder.json'), // números que a Sofia NUNCA responde sozinha (mas recebe e pode receber campanha) — painel escreve, sofia.ts lê
  modelo: path.join(DIR, 'sofia-modelo.json'), // modelo de IA (conversa/extração) — painel escreve, sofia.ts lê no boot
  transcricao: path.join(DIR, 'sofia-transcricao.txt'), // liga/desliga transcrição de áudio — painel escreve, listener lê
  followupCfg: path.join(DIR, 'sofia-followup-cfg.json'), // config do follow-up (ligado/tempo/instrução) — painel
  followup: path.join(DIR, 'sofia-followup.jsonl'), // fila de follow-ups a gerar+enviar — painel escreve, listener consome
  encerradas: path.join(DIR, 'sofia-encerradas.json'), // conversas encerradas à mão (cadeado) — painel escreve; sofia.ts/listener leem
  campanhas: path.join(DIR, 'campanhas.json'), // estado das campanhas — publicado pelo listener (painel só lê)
  campanhasInbox: path.join(DIR, 'campanhas-inbox.jsonl'), // pedidos do painel → listener (criar/controle/excluir/rascunho)
  campanhaRascunhos: path.join(DIR, 'campanha-rascunhos.json'), // frases geradas por instrução — listener escreve, painel lê
  lidStats: path.join(DIR, 'sofia-lid-stats.json'), // termômetro LID×telefone — listener escreve, painel (Saúde) lê
  custo: path.join(DIR, 'sofia-custo.jsonl'), // custo/tokens por turno — sofia.ts escreve, painel soma
  custoLimite: path.join(DIR, 'sofia-custo-limite.txt'), // alerta de gasto diário (US$; 0 = sem alerta) — painel
  avisoHumano: path.join(DIR, 'sofia-avisohumano.json'), // avisar nº quando a aluna pedir humano — painel escreve, sofia.ts lê
  atencao: path.join(DIR, 'sofia-atencao.json'), // conversas que pediram humano — sofia.ts marca, painel pinta/filtra e limpa
  msgsAnuncio: path.join(DIR, 'sofia-msgs-anuncio.txt'), // boas-vindas automáticas do anúncio (patrocinado) — a SoFIA NÃO se pausa ao vê-las. Painel escreve, listener lê.
};

// Padrões do "jeito humano" (mesmos do listener). O painel edita e o listener lê
// este arquivo a cada mensagem — muda sem reiniciar.
const RITMO_PADRAO = { humano: true, msPorChar: 45, delayMin: 1200, delayMax: 4500 };

function ler(p) { try { return fs.readFileSync(p, 'utf8'); } catch (_) { return ''; } }
function existe(p) { try { return fs.existsSync(p); } catch (_) { return false; } }

// Gravação ATÔMICA e à prova de dono: escreve num arquivo temporário e faz
// rename por cima do destino. O rename substitui o alvo mesmo que ele seja de
// OUTRO usuário (ex.: criado como root), desde que a PASTA seja gravável —
// resolve o caso em que sofia-prompt.txt não podia ser sobrescrito e o prompt
// "voltava para o original". Confere lendo de volta; lança erro claro se falhar.
function gravarArquivo(destino, conteudo) {
  const dir = path.dirname(destino);
  const tmp = path.join(dir, '.' + path.basename(destino) + '.tmp-' + process.pid + '-' + Date.now());
  try {
    fs.writeFileSync(tmp, conteudo, 'utf8');
    fs.renameSync(tmp, destino); // atômico; troca mesmo arquivo de outro dono (precisa dir gravável)
  } catch (e1) {
    // Plano B: apagar o alvo (precisa só de permissão na PASTA) e escrever direto.
    try { fs.rmSync(tmp, { force: true }); } catch (_) {}
    try { fs.rmSync(destino, { force: true }); fs.writeFileSync(destino, conteudo, 'utf8'); }
    catch (e2) {
      throw new Error('Não consegui gravar "' + path.basename(destino) + '": ' + (e2 && e2.message || e1 && e1.message) +
        '. Verifique as permissões da pasta da SoFIA (' + dir + ') — o usuário do painel precisa poder gravar nela.');
    }
  }
  // Confirma que o conteúdo REALMENTE ficou salvo (pega falha silenciosa/parcial).
  let lido = '';
  try { lido = fs.readFileSync(destino, 'utf8'); } catch (_) {}
  if (lido !== conteudo) {
    throw new Error('Gravei "' + path.basename(destino) + '" mas a releitura não bateu — provável problema de permissão/disco na pasta ' + dir + '.');
  }
}

// Semeadura: prompt/extração/mídias são editáveis pelo painel e ficam FORA do Git.
// O conteúdo base mora nos sofia-*.default.txt (versionados). Se o arquivo "vivo"
// sumir (clone novo ou git pull), recriamos a partir do .default — assim o painel
// nunca mostra vazio e o "git pull" e o painel nunca conflitam.
function comDefault(p) { return p.replace(/\.txt$/, '.default.txt'); }
function semear() {
  for (const vivo of [F.prompt, F.extracao, F.midias]) {
    try { const base = comDefault(vivo); if (!existe(vivo) && existe(base)) fs.copyFileSync(base, vivo); } catch (_) {}
  }
}
function disponivel() { semear(); return existe(DIR) && existe(F.prompt); }

// ── estado (on/off) e pausa (minutos de atendimento humano) ─────────────────
function estadoAtivo() { return ler(F.estado).trim().toLowerCase() !== 'off'; }
function gravarEstado(ativo) { gravarArquivo(F.estado, ativo ? 'on' : 'off'); }
function lerPausaMin() { const n = parseInt(ler(F.pausa).trim(), 10); return Number.isFinite(n) && n > 0 ? n : 30; }
function gravarPausaMin(n) { gravarArquivo(F.pausa, String(n)); }

// ── janela de sessão (memória da conversa), em HORAS ────────────────────────
// Padrão 12h (mesmo da Sofia). Depois desse tempo sem mensagens, a próxima
// mensagem começa uma conversa nova (a Sofia não lembra do que foi dito antes).
const SESSAO_HORAS_PADRAO = 12;
function lerSessaoHoras() {
  const n = parseFloat(ler(F.sessao).trim().replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 720) : SESSAO_HORAS_PADRAO;
}
function gravarSessaoHoras(h) {
  const n = parseFloat(String(h).replace(',', '.'));
  const val = Number.isFinite(n) && n > 0 ? Math.min(n, 720) : SESSAO_HORAS_PADRAO;
  gravarArquivo(F.sessao, String(val));
}

// ── filtro "sem resposta do contato" (só painel/Conversas) ──────────────────
// Duas janelas: `horas` = tempo mínimo de silêncio do contato (padrão 24h);
// `dias` = idade máxima da última mensagem dele (padrão 4 dias). Não afeta o
// robô — é só o filtro da inbox. Guardado como JSON.
const QUIETO_HORAS_PADRAO = 24, QUIETO_DIAS_PADRAO = 4;
function lerQuietoCfg() {
  let o = {}; try { o = JSON.parse(ler(F.quieto)) || {}; } catch (_) { o = {}; }
  const h = parseFloat(String(o.horas).replace(',', '.'));
  const d = parseFloat(String(o.dias).replace(',', '.'));
  return {
    horas: Number.isFinite(h) && h > 0 ? Math.min(h, 720) : QUIETO_HORAS_PADRAO,
    dias: Number.isFinite(d) && d > 0 ? Math.min(d, 60) : QUIETO_DIAS_PADRAO,
  };
}
function gravarQuietoCfg({ horas, dias } = {}) {
  const atual = lerQuietoCfg();
  const h = parseFloat(String(horas).replace(',', '.'));
  const d = parseFloat(String(dias).replace(',', '.'));
  const cfg = {
    horas: Number.isFinite(h) && h > 0 ? Math.min(h, 720) : atual.horas,
    dias: Number.isFinite(d) && d > 0 ? Math.min(d, 60) : atual.dias,
  };
  gravarArquivo(F.quieto, JSON.stringify(cfg));
  return cfg;
}

// ── retenção da inbox das Conversas, em DIAS (0 = nunca apagar) ──────────────
// Quanto tempo o painel guarda o histórico das conversas. Padrão 365 dias. O
// LISTENER lê este arquivo (sofia-inbox-dias.txt) e aplica na limpeza da inbox.
const INBOX_DIAS_PADRAO = 365;
function lerInboxDias() {
  const s = ler(F.inboxDias).trim();
  if (s === '') return INBOX_DIAS_PADRAO;
  const n = parseInt(s.replace(',', '.'), 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 36500) : INBOX_DIAS_PADRAO;
}
function gravarInboxDias(d) {
  const n = parseInt(String(d).replace(',', '.'), 10);
  const val = Number.isFinite(n) && n >= 0 ? Math.min(n, 36500) : INBOX_DIAS_PADRAO;
  gravarArquivo(F.inboxDias, String(val));
  return val;
}

// ── verificação de conexão (health-check), em MINUTOS ───────────────────────
// Padrão 3 min. 0 = desligado. Lido pelo listener a cada ciclo (muda sem reiniciar).
const HEALTH_MIN_PADRAO = 3;
function lerHealthMin() {
  const s = ler(F.healthMin).trim();
  if (s === '') return HEALTH_MIN_PADRAO;
  const n = parseFloat(s.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 120) : HEALTH_MIN_PADRAO;
}
function gravarHealthMin(m) {
  const n = parseFloat(String(m).replace(',', '.'));
  const val = Number.isFinite(n) && n >= 0 ? Math.min(n, 120) : HEALTH_MIN_PADRAO;
  gravarArquivo(F.healthMin, String(val));
}

// ── agrupamento de mensagens (debounce), em SEGUNDOS ────────────────────────
// Padrão 7s. 0 = responder na hora. Lido pelo listener a cada mensagem.
const AGRUPAR_SEG_PADRAO = 7;
function lerAgruparSeg() {
  const s = ler(F.agruparSeg).trim();
  if (s === '') return AGRUPAR_SEG_PADRAO;
  const n = parseFloat(s.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 120) : AGRUPAR_SEG_PADRAO;
}
function gravarAgruparSeg(s) {
  const n = parseFloat(String(s).replace(',', '.'));
  const val = Number.isFinite(n) && n >= 0 ? Math.min(n, 120) : AGRUPAR_SEG_PADRAO;
  gravarArquivo(F.agruparSeg, String(val));
}

// ── mídias (URLs de imagens de preços/grade) ────────────────────────────────
// SOF-21: no painel da loja que NÃO é a principal (SoFIA de duas lojas), as imagens e os links
// da grade e dos preços são os DESTA loja (sofia-unidades.json). Antes o painel da 2ª loja
// gravava nos da SoFIA principal e trocava a grade da outra loja (Asa Norte, 23/12/2026).
// → null (loja principal ou SoFIA de uma loja) | { unidade } (unidade null = não sei qual é esta loja)
function lojaDasMidias() {
  try { const m = require('./sofia-unidades').modoPainel(); if (m.compartilhada && !m.principal) return m; } catch (_) {}
  return null;
}
function lerMidias() {
  const d = { grade_imagem: '', grade_link: '', precos_imagem: '', precos_link: '' };
  const loja = lojaDasMidias();
  if (loja) {
    const u = loja.unidade && require('./sofia-unidades').paraEdicao().find((x) => x.id === loja.unidade.id);
    for (const k of Object.keys(d)) d[k] = String((u && u.midias && u.midias[k]) || '').trim();
    return d;
  }
  for (const l of ler(F.midias).split('\n')) {
    const i = l.indexOf('=');
    if (i > 0) { const k = l.slice(0, i).trim(); if (k in d) d[k] = l.slice(i + 1).trim(); }
  }
  return d;
}
function gravarMidias(m) {
  const loja = lojaDasMidias();
  if (loja) {
    if (!loja.unidade) throw new Error('Não sei qual é esta loja entre as unidades da SoFIA — as imagens não foram salvas.');
    require('./sofia-unidades').salvarMidiasDa(loja.unidade.id, m || {});
    return;
  }
  const txt = 'grade_imagem=' + (m.grade_imagem || '') + '\n'
    + 'grade_link=' + (m.grade_link || '') + '\n'
    + 'precos_imagem=' + (m.precos_imagem || '') + '\n'
    + 'precos_link=' + (m.precos_link || '') + '\n';
  gravarArquivo(F.midias, txt);
}
// Salva a imagem (dataURL base64 vinda do painel) em SOFIA_DIR/midias/<campo>.<ext>,
// SUBSTITUINDO a anterior (1 arquivo por campo), e grava o caminho no campo — a
// SoFIA anexa esse arquivo direto no WhatsApp (não precisa de URL pública).
function salvarMidiaImagem(campo, dataUrl) {
  const CAMPOS = ['precos_imagem', 'grade_imagem'];
  if (!CAMPOS.includes(campo)) throw new Error('Campo de imagem inválido.');
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(String(dataUrl || '').replace(/\s/g, ''));
  if (!m) throw new Error('Imagem inválida (envie um arquivo de imagem).');
  let ext = (m[1].split('/')[1] || 'jpg').toLowerCase().replace('jpeg', 'jpg');
  if (!/^[a-z0-9]+$/.test(ext)) ext = 'jpg';
  const loja = lojaDasMidias();
  if (loja && !loja.unidade) throw new Error('Não sei qual é esta loja entre as unidades da SoFIA — a imagem não foi salva.');
  const dir = path.join(DIR, loja ? 'midias-' + loja.unidade.id : 'midias');   // cada loja na sua pasta
  try { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  // remove versões anteriores desse campo (qualquer extensão) → substitui de verdade
  try { for (const f of fs.readdirSync(dir)) { if (f.startsWith(campo + '.')) { try { fs.unlinkSync(path.join(dir, f)); } catch (_) {} } } } catch (_) {}
  const arq = path.join(dir, campo + '.' + ext);
  fs.writeFileSync(arq, Buffer.from(m[2], 'base64'));
  const mid = lerMidias(); mid[campo] = arq; gravarMidias(mid);   // persiste já (sem depender do "Salvar")
  return arq;
}
// Caminho do arquivo local atual de um campo (para o preview). '' se o valor for
// uma URL colada (não um arquivo) ou não existir.
function caminhoMidiaLocal(campo) {
  try {
    const v = (lerMidias()[campo] || '').trim();
    if (v && !/^https?:\/\//i.test(v) && fs.existsSync(v)) return v;
  } catch (_) {}
  return '';
}

// ── Boas-vindas automáticas do anúncio (patrocinado) ────────────────────────
// Textos que o próprio anúncio (click-to-WhatsApp) envia como saudação. Como
// saem do número da SoFIA, ela achava que "um humano respondeu" e se pausava.
// Guardamos os textos aqui (um por linha); o listener ignora esses ao decidir
// se foi resposta manual. Painel escreve; listener lê.
function lerMsgsAnuncioTexto() {
  try { return ler(F.msgsAnuncio) || ''; } catch (_) { return ''; }
}
function gravarMsgsAnuncio(texto) {
  const linhas = String(texto || '').split('\n').map(l => l.trim()).filter(Boolean);
  gravarArquivo(F.msgsAnuncio, linhas.join('\n') + (linhas.length ? '\n' : ''));
  return linhas;
}

// ── ritmo ("jeito humano": velocidade de digitação e pausas) ────────────────
function inteiro(v, padrao) { const n = parseInt(v, 10); return Number.isFinite(n) ? n : padrao; }
function lerRitmo() {
  let o = {};
  try { const p = JSON.parse(ler(F.ritmo)); if (p && typeof p === 'object') o = p; } catch (_) {}
  const humano = (o.humano === undefined) ? RITMO_PADRAO.humano : (o.humano !== false);
  let msPorChar = Math.max(0, Math.min(500, inteiro(o.msPorChar, RITMO_PADRAO.msPorChar)));
  let delayMin = Math.max(0, Math.min(60000, inteiro(o.delayMin, RITMO_PADRAO.delayMin)));
  let delayMax = Math.max(0, Math.min(60000, inteiro(o.delayMax, RITMO_PADRAO.delayMax)));
  if (delayMax < delayMin) delayMax = delayMin; // coerência: máximo nunca menor que o mínimo
  return { humano, msPorChar, delayMin, delayMax };
}
function gravarRitmo(r) {
  const atual = lerRitmo();
  const novo = {
    humano: (r.humano === undefined) ? atual.humano : (r.humano !== false),
    msPorChar: Math.max(0, Math.min(500, inteiro(r.msPorChar, atual.msPorChar))),
    delayMin: Math.max(0, Math.min(60000, inteiro(r.delayMin, atual.delayMin))),
    delayMax: Math.max(0, Math.min(60000, inteiro(r.delayMax, atual.delayMax))),
  };
  if (novo.delayMax < novo.delayMin) novo.delayMax = novo.delayMin;
  gravarArquivo(F.ritmo, JSON.stringify(novo, null, 2));
}

// ── prompt em seções (linhas que começam com "# ") ──────────────────────────
function parseSecoes(texto) {
  const linhas = String(texto || '').replace(/\r\n/g, '\n').split('\n');
  const secoes = []; let atual = null; const intro = [];
  for (const l of linhas) {
    if (l.startsWith('# ')) { if (atual) secoes.push(atual); atual = { titulo: l.slice(2).trim(), corpo: '' }; }
    else if (atual) { atual.corpo += (atual.corpo ? '\n' : '') + l; }
    else { intro.push(l); }
  }
  if (atual) secoes.push(atual);
  const introTxt = intro.join('\n').trim();
  if (introTxt) secoes.unshift({ titulo: 'IDENTIDADE / ABERTURA', corpo: introTxt });
  return secoes;
}
function montarPrompt(secoes) {
  return secoes.map((s, i) => {
    const corpo = (s.corpo || '').replace(/\r\n/g, '\n').replace(/\s+$/, '');
    if (i === 0 && s.titulo === 'IDENTIDADE / ABERTURA') return corpo;
    return '# ' + s.titulo + '\n' + corpo;
  }).join('\n\n').trim() + '\n';
}

// Blindagem contra DUPLICAÇÃO de seção. Sintoma: uma seção aparecia duas vezes
// (a 1ª vazia). Causa: se o CORPO de uma seção contém uma linha começando com
// "# " (ex.: colaram o próprio cabeçalho "# TÍTULO" dentro do texto, em vez de
// só o conteúdo), o round-trip re-fatia isso numa seção nova. Aqui
// reconstruímos o texto, re-fatiamos com o MESMO parser e FUNDIMOS seções
// vizinhas de mesmo título (concatenando corpos, ignorando os vazios). Assim o
// save é idempotente E se autocorrige: um único save já limpa duplicatas antigas.
function _normTitulo(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
function normalizarSecoes(secoes) {
  const texto = (secoes || []).map(s => {
    const t = String(s.titulo || '').trim();
    const c = String(s.corpo || '');
    return (t ? '# ' + t + '\n' : '') + c;
  }).join('\n');
  const secs = parseSecoes(texto);
  const out = [];
  for (const s of secs) {
    const prev = out[out.length - 1];
    if (prev && _normTitulo(prev.titulo) === _normTitulo(s.titulo)) {
      prev.corpo = [prev.corpo, s.corpo].filter(x => x && x.trim()).join('\n');
    } else {
      out.push({ titulo: s.titulo, corpo: s.corpo });
    }
  }
  return out.filter(s => (s.titulo && s.titulo.trim()) || (s.corpo && s.corpo.trim()));
}

// ── Importar o prompt inteiro de um .txt (painel → "Importar prompt") ───────
// Prévia: compara seção por seção (pelo título, sem acento/caixa) com o atual.
function previaImportacao(texto) {
  const nc = (x) => String(x || '').replace(/\r\n/g, '\n').replace(/\s+$/, '').trim();
  const novo = normalizarSecoes(parseSecoes(texto));
  const atual = parseSecoes(ler(F.prompt));
  const mapA = new Map(atual.map(s => [_normTitulo(s.titulo), s]));
  const vistos = new Set();
  const out = [];
  for (const s of novo) {
    const k = _normTitulo(s.titulo); vistos.add(k);
    const a = mapA.get(k);
    out.push({ titulo: s.titulo, status: !a ? 'nova' : (nc(a.corpo) === nc(s.corpo) ? 'igual' : 'alterada') });
  }
  for (const a of atual) if (!vistos.has(_normTitulo(a.titulo))) out.push({ titulo: a.titulo, status: 'removida' });
  return { secoes: out, total: novo.length, valido: validarImport(novo) };
}
function validarImport(secs) {
  const p = montarPrompt(secs);
  if (secs.length < 3 || p.trim().length < 200) return 'O arquivo não parece um prompt da SoFIA: precisa ter as seções com linhas "# TÍTULO" (como o que o botão "Baixar prompt atual" gera).';
  return '';
}
// Grava o prompt importado (guarda o atual para o "Restaurar anterior").
function importarPrompt(texto) {
  const secs = normalizarSecoes(parseSecoes(texto));
  const erro = validarImport(secs);
  if (erro) throw new Error(erro);
  try { if (existe(F.prompt)) fs.copyFileSync(F.prompt, F.promptBak); } catch (_) {}
  try { if (existe(F.extracao)) fs.copyFileSync(F.extracao, F.extracaoBak); } catch (_) {} // restaurar volta ao estado de antes da importação
  gravarArquivo(F.prompt, montarPrompt(secs));
  return secs.length;
}

// Estado completo para a página.
function estado() {
  return {
    disponivel: disponivel(),
    dir: DIR,
    ativa: estadoAtivo(),
    pausaMin: lerPausaMin(),
    sessaoHoras: lerSessaoHoras(),
    healthMin: lerHealthMin(),
    agruparSeg: lerAgruparSeg(),
    quieto: lerQuietoCfg(),
    inboxDias: lerInboxDias(),
    followup: lerFollowupCfg(),
    modelos: lerModelos(),
    modelosValidos: MODELOS_VALIDOS,
    transcricaoOn: lerTranscricaoOn(),
    secoes: parseSecoes(ler(F.prompt)),
    extracao: ler(F.extracao),
    midias: lerMidias(),
    ritmo: lerRitmo(),
  };
}

// Salva tudo (com backup e validação mínima). Lança Error em caso de recusa.
function salvar({ secoes, extracao, pausaMin, sessaoHoras, healthMin, agruparSeg, quieto, inboxDias, followup, modelos, transcricaoOn, midias, ritmo }) {
  const promptMontado = montarPrompt(normalizarSecoes(secoes || []));
  const ext = String(extracao || '').trim();
  if (promptMontado.trim().length < 50 || ext.length < 30) {
    throw new Error('Algum campo essencial ficou curto demais — confira e tente de novo.');
  }
  try { if (existe(F.prompt)) fs.copyFileSync(F.prompt, F.promptBak); } catch (_) {}
  try { if (existe(F.extracao)) fs.copyFileSync(F.extracao, F.extracaoBak); } catch (_) {}
  gravarArquivo(F.prompt, promptMontado);   // atômico + confere a releitura
  gravarArquivo(F.extracao, ext);
  gravarPausaMin(Math.max(1, Math.min(1440, parseInt(pausaMin, 10) || 30)));
  if (sessaoHoras !== undefined) gravarSessaoHoras(sessaoHoras);
  if (healthMin !== undefined) gravarHealthMin(healthMin);
  if (agruparSeg !== undefined) gravarAgruparSeg(agruparSeg);
  if (quieto !== undefined) gravarQuietoCfg(quieto || {});
  if (inboxDias !== undefined) gravarInboxDias(inboxDias);
  if (followup !== undefined) gravarFollowupCfg(followup || {});
  if (modelos !== undefined) gravarModelos(modelos || {});
  if (transcricaoOn !== undefined) gravarTranscricaoOn(!!transcricaoOn);
  gravarMidias(midias || {});
  if (ritmo) gravarRitmo(ritmo);
}

function restaurar() {
  let ok = false;
  try { if (existe(F.promptBak)) { fs.copyFileSync(F.promptBak, F.prompt); ok = true; } } catch (_) {}
  try { if (existe(F.extracaoBak)) { fs.copyFileSync(F.extracaoBak, F.extracao); ok = true; } } catch (_) {}
  return ok;
}

// Conexão do WhatsApp da Sofia (publicada pelo listener em sofia-wa-status.json).
function waStatus() {
  try { const o = JSON.parse(ler(F.waStatus)); return (o && typeof o === 'object') ? o : {}; }
  catch (_) { return {}; }
}

// Inbox de conversas (publicado pelo listener). Devolve objeto { chave: {jid,nome,ultimaEm,msgs[]} }.
function conversas() {
  try { const o = JSON.parse(ler(F.conversas)); return (o && typeof o === 'object') ? o : {}; }
  catch (_) { return {}; }
}
// Histórico de interações (publicado pelo listener em sofia-historico.json).
// Devolve objeto { <chave>: { nome, sessoes:[{id,inicioEm,fimEm,nMsgs,status,resumo,resumoPronto}] } }.
function historico() {
  try { const o = JSON.parse(ler(F.historico)); return (o && typeof o === 'object') ? o : {}; }
  catch (_) { return {}; }
}
// Consome (lê e apaga) os agendamentos concluídos que a SoFIA registrou.
// Devolve um array de { telefone, nome, when, em }. Padrão atômico: renomeia
// o arquivo antes de ler, para não perder linhas gravadas nesse meio-tempo.
function consumirAgendamentos() {
  let tam = 0;
  try { tam = fs.statSync(F.agendou).size; } catch (_) { return []; }
  if (!tam) return [];
  const tmp = F.agendou + '.' + process.pid + '.' + Date.now() + '.proc';
  let linhas = [];
  try { fs.renameSync(F.agendou, tmp); linhas = fs.readFileSync(tmp, 'utf8').split('\n').map(l => l.trim()).filter(Boolean); fs.rmSync(tmp, { force: true }); }
  catch (_) { return []; }
  // SOF-21: SoFIA de duas lojas — cada painel trata os agendamentos da loja dele (etiqueta,
  // aviso, registro dos indicadores); os da outra loja voltam para o painel dela.
  const su = require('./sofia-unidades'), modo = su.modoPainel();
  const out = [], devolver = [];
  for (const l of linhas) {
    let ev; try { ev = JSON.parse(l); } catch (_) { continue; }
    if (su.eventoDaLoja(ev && ev.unidade, modo)) out.push(ev); else devolver.push(l);
  }
  if (devolver.length) { try { fs.appendFileSync(F.agendou, devolver.join('\n') + '\n', 'utf8'); } catch (_) {} }
  return out;
}
// Publica as regras de automação por gatilho para o listener detectar eventos
// (novo lead, palavra-chave, respondeu campanha, sessão encerrada). Só grava se
// mudou, para não ficar tocando o mtime (o listener relê quando muda).
let _regrasCache = null;
function gravarRegras(obj) {
  try {
    const json = JSON.stringify(obj || {});
    if (json === _regrasCache) return false;
    gravarArquivo(F.regras, json);
    _regrasCache = json;
    return true;
  } catch (_) { return false; }
}
// Consome (lê e apaga) as ações de automação que o listener detectou.
// Cada item: { telefone, nome, tag, avisarWpp, motivo, em }.
function consumirEventos() {
  let tam = 0;
  try { tam = fs.statSync(F.eventos).size; } catch (_) { return []; }
  if (!tam) return [];
  const tmp = F.eventos + '.' + process.pid + '.' + Date.now() + '.proc';
  let linhas = [];
  try { fs.renameSync(F.eventos, tmp); linhas = fs.readFileSync(tmp, 'utf8').split('\n').map(l => l.trim()).filter(Boolean); fs.rmSync(tmp, { force: true }); }
  catch (_) { return []; }
  const out = [];
  for (const l of linhas) { try { out.push(JSON.parse(l)); } catch (_) {} }
  return out;
}
// Enfileira um recado para o listener enviar por WhatsApp a um número.
// meta (opcional): { sobre: telefone da aluna, tag, motivo } — a SoFIA devolve no
// Log e o painel marca "🔔 Recepção avisada" na conversa dessa aluna.
function enfileirarAviso(numero, texto, meta) {
  const n = String(numero || '').replace(/\D/g, '');
  if (!n || !texto) return false;
  const m = meta || {};
  fs.appendFileSync(F.avisos, JSON.stringify({ numero: n, texto: String(texto), em: Date.now(), sobre: String(m.sobre || '').replace(/\D/g, ''), tag: String(m.tag || ''), motivo: String(m.motivo || ''), ...(m.canal ? { canal: String(m.canal) } : {}) }) + '\n', 'utf8');
  return true;
}

// Enfileira uma resposta do painel para o listener enviar (Parte 2 usa isto).
// porNome = usuário do painel que escreveu (atribuição na bolha e segurança).
function enfileirarResposta(chave, jid, texto, fotoArquivo, porNome) {
  const linha = JSON.stringify({ chave, jid, texto: String(texto || ''),
    fotoArquivo: fotoArquivo || '', porNome: String(porNome || ''), em: Date.now() }) + '\n';
  fs.appendFileSync(F.respostas, linha, 'utf8');
}

// Agendamento MANUAL (atendente pelo painel): enfileira o pedido; o listener agenda
// no EVO (mesma rota da SoFIA) e grava o resultado por id. Devolve o id p/ consulta.
function enfileirarAgendamento({ chave, telefone, nome, email, when, por, origem, acaoDuplicado, tipo, nascimento } = {}) {
  const id = String(Date.now()) + Math.random().toString(16).slice(2, 8);
  const linha = JSON.stringify({
    id,
    chave: String(chave || '').replace(/\D/g, ''),
    telefone: String(telefone || chave || '').replace(/\D/g, ''),
    nome: String(nome || '').trim(), email: String(email || '').trim(),
    when: String(when || '').trim(), por: String(por || '').trim(),
    // "express" = Cadastro Express (usa texto de confirmação próprio); vazio = agendar da conversa (texto padrão SoFIA/form).
    origem: String(origem || '').trim(),
    // decisão do usuário quando há cadastro de outra pessoa com o mesmo contato
    // (mãe x filha): "" (checar), "sobrescrever" ou "novo".
    acaoDuplicado: String(acaoDuplicado || '').trim(),
    // data de nascimento AAAA-MM-DD (opcional; o Fitily exige para lead nova — FIT-06)
    nascimento: /^\d{4}-\d{2}-\d{2}$/.test(String(nascimento || '')) ? String(nascimento) : '',
    // "circuito" = experimental do Circuito Slim (turmas de circuito + serviço próprio); vazio = SlimFit.
    tipo: tipo === 'circuito' ? 'circuito' : '', em: Date.now(),
    // SOF-21: SoFIA de duas lojas — a loja deste painel (SOFIA_UNIDADE no Experimental/.env); vazio = a de sempre.
    unidade: String(process.env.SOFIA_UNIDADE || '').trim(),
  }) + '\n';
  fs.appendFileSync(F.agendarInbox, linha, 'utf8');
  return id;
}
function lerAgendamentoResult(id) {
  try { const o = JSON.parse(fs.readFileSync(F.agendarResult, 'utf8')); return (o && typeof o === 'object') ? (o[id] || null) : null; }
  catch (_) { return null; }
}
// Consome (lê e apaga) os PEDIDOS de agendamento manual do Cadastro Express.
// Captura ATÔMICA (rename): se a SoFIA também estiver rodando, só um dos dois
// processa cada pedido — nunca agenda em dobro. Devolve um array de ops.
function consumirAgendarInbox() {
  let tam = 0;
  try { tam = fs.statSync(F.agendarInbox).size; } catch (_) { return []; }
  if (!tam) return [];
  const tmp = F.agendarInbox + '.' + process.pid + '.' + Date.now() + '.proc';
  let linhas = [];
  try { fs.renameSync(F.agendarInbox, tmp); linhas = fs.readFileSync(tmp, 'utf8').split('\n').map(l => l.trim()).filter(Boolean); fs.rmSync(tmp, { force: true }); }
  catch (_) { return []; }
  const out = [], devolver = [];
  // SOF-21: SoFIA de duas lojas — cada painel marca só os pedidos da loja dele (o formulário
  // dele); os da outra loja voltam para a fila (a SoFIA ou o outro painel marcam).
  const su = require('./sofia-unidades'), modo = su.modoPainel();
  for (const l of linhas) {
    let op; try { op = JSON.parse(l); } catch (_) { continue; }
    if (su.eventoDaLoja(op && op.unidade, modo, { estrito: true })) out.push(op); else devolver.push(l);
  }
  if (devolver.length) { try { fs.appendFileSync(F.agendarInbox, devolver.join('\n') + '\n', 'utf8'); } catch (_) {} }
  return out;
}
// Grava o resultado do agendamento por id (o painel consulta via lerAgendamentoResult).
// Mantém só os ~200 mais recentes para o arquivo não crescer.
// SOF-21: os painéis das duas lojas (e a SoFIA) gravam este arquivo — com a trava, um não apaga a mudança do outro
function gravarAgendarResultId(id, res) { return require('./trava-arquivo').comTrava(F.agendarResult, () => _gravarAgendarResultId(id, res)); }
function _gravarAgendarResultId(id, res) {
  let mapa = {};
  try { const o = JSON.parse(fs.readFileSync(F.agendarResult, 'utf8')); if (o && typeof o === 'object') mapa = o; } catch (_) {}
  mapa[String(id)] = Object.assign({}, res, { em: Date.now() });
  const ids = Object.keys(mapa).sort((a, b) => ((mapa[a] && mapa[a].em) || 0) - ((mapa[b] && mapa[b].em) || 0));
  while (ids.length > 200) { delete mapa[ids.shift()]; }
  // gravação atômica: o painel de cada loja e a SoFIA gravam aqui (SOF-21) — ler o arquivo pela
  // metade virava {} e apagava o resultado de outro agendamento
  try { const tmp = F.agendarResult + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(mapa), 'utf8'); fs.renameSync(tmp, F.agendarResult); } catch (_) {}
}
// Registra um agendamento concluído no feed que o painel consome p/ aplicar a tag
// "agendou" (mesmo arquivo que a SoFIA usa). Best-effort.
function registrarAgendou({ telefone, nome, when, canal, unidade } = {}) {
  try {
    const reg = { telefone: String(telefone || '').replace(/\D/g, ''), nome: String(nome || '').trim(), when: String(when || '').trim(), canal: String(canal || '').trim().toLowerCase(), em: Date.now() };
    const un = String(unidade || process.env.SOFIA_UNIDADE || '').trim(); // SOF-21: de qual loja é (o formulário desta loja grava sem dizer)
    if (un) reg.unidade = un;
    const linha = JSON.stringify(reg) + '\n';
    fs.appendFileSync(F.agendou, linha, 'utf8');
  } catch (_) {}
}

// Salva a foto anexada numa resposta manual (dataURL base64) em
// ChatBot/humano-fotos/<timestamp>.<ext> e devolve o caminho absoluto. O listener,
// na mesma máquina, envia a foto a partir desse caminho (igual às campanhas).
function salvarFotoResposta(dataUrl) {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(String(dataUrl || '').replace(/\s/g, ''));
  if (!m) throw new Error('Imagem inválida.');
  let ext = (m[1].split('/')[1] || 'jpg').toLowerCase().replace('jpeg', 'jpg');
  if (!/^[a-z0-9]+$/.test(ext)) ext = 'jpg';
  const dir = path.join(DIR, 'humano-fotos');
  try { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  const arq = path.join(dir, Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext);
  fs.writeFileSync(arq, Buffer.from(m[2], 'base64'));
  return arq;
}

// ── controle humano por conversa (interruptor no painel) ────────────────────
// { "<chave>": { por, em } }. Quando existe E ainda está dentro do tempo de trava
// (LOCK), a Sofia não responde AQUELA conversa e SÓ o atendente "por" pode escrever
// (os outros veem cadeado). Passado o tempo, a trava expira sozinha: a conversa
// volta 100% para a Sofia e outro atendente pode reassumir. Valor legado = número
// (só o instante) ainda é lido. As demais conversas seguem com a Sofia normalmente.
function lerHumano() {
  try { const o = JSON.parse(ler(F.humano)); return (o && typeof o === 'object') ? o : {}; }
  catch (_) { return {}; }
}
function _humEm(v) { return (v && typeof v === 'object') ? Number(v.em || 0) : Number(v || 0); }
function _humPor(v) { return (v && typeof v === 'object') ? String(v.por || '') : ''; }
// Minutos da trava de atendimento humano (configurável). Padrão: 60 (1 hora).
function lerHumanoLockMin() {
  try { const n = parseInt(String(ler(F.humanoLock)).trim(), 10); if (isFinite(n) && n > 0) return n; } catch (_) {}
  return 60;
}
function gravarHumanoLockMin(min) {
  const n = Math.max(1, Math.min(1440, parseInt(min, 10) || 60)); // 1 min … 24 h
  gravarArquivo(F.humanoLock, String(n));
  return n;
}
function _humLockMs() { return lerHumanoLockMin() * 60 * 1000; }
// A conversa está sob controle humano ATIVO agora? (assumida e dentro da trava)
function controleHumanoDe(chave) {
  const em = _humEm(lerHumano()[chave]);
  return em > 0 && (em + _humLockMs()) > Date.now();
}
// Quem assumiu + quando + se a trava ainda vale. null quando ninguém está no controle.
function humanoDono(chave) {
  const v = lerHumano()[chave];
  const em = _humEm(v);
  if (!(em > 0)) return null;
  const ativo = (em + _humLockMs()) > Date.now();
  return { por: _humPor(v), em, ativo };
}

// Comando painel → listener (ex.: desconectar o WhatsApp da Sofia). O listener lê,
// executa e apaga o arquivo. Gravado em sofia-comando.json (fora do Git).
function enviarComando(cmd, extra) {
  const arq = path.join(DIR, 'sofia-comando.json');
  const obj = Object.assign({ cmd: String(cmd || '') }, extra && typeof extra === 'object' ? extra : {}, { em: Date.now() });
  gravarArquivo(arq, JSON.stringify(obj)); // atômico: a SoFIA nunca lê o comando pela metade
}
// Status da importação de histórico (o listener escreve; o painel só lê).
function lerImportStatus() {
  try { const o = JSON.parse(fs.readFileSync(path.join(DIR, 'sofia-import-status.json'), 'utf8')); return (o && typeof o === 'object') ? o : null; }
  catch (_) { return null; }
}

// ── campanhas (envio em massa por tag, pela SoFIA) ──────────────────────────
// O painel cria a campanha e controla (iniciar/pausar/cancelar/excluir) gravando
// pedidos em campanhas-inbox.jsonl; o listener executa e publica o estado em
// campanhas.json (que o painel só lê).
function lerCampanhas() {
  try { const o = JSON.parse(ler(F.campanhas)); return Array.isArray(o) ? o : []; }
  catch (_) { return []; }
}
function opCampanha(obj) {
  const linha = JSON.stringify(Object.assign({ em: Date.now() }, obj)) + '\n';
  fs.appendFileSync(F.campanhasInbox, linha, 'utf8');
}
// Lê o rascunho de campanha gerado pela SoFIA (por id). { pronto:false } enquanto
// a SoFIA ainda está gerando; { pronto:true, texto } quando termina (texto vazio
// = a geração falhou, o painel avisa).
// Soma custo/tokens/nº agrupado por TIPO (conversa, gerador, resumo, tags,
// followup) num intervalo de dias locais. Alimenta a quebra "por tipo" da tela
// de Custo — mostra TUDO que gasta token, não só as conversas.
function lerCustoPorTipo(ini, fim) {
  let linhas = [];
  try { linhas = fs.readFileSync(F.custo, 'utf8').split('\n'); } catch (_) { return []; }
  if (linhas.length > 20000) linhas = linhas.slice(-20000);
  const dentro = (dia) => (!ini || dia >= ini) && (!fim || dia <= fim);
  const mapa = {};
  for (const l of linhas) {
    const s = l.trim(); if (!s) continue;
    let o; try { o = JSON.parse(s); } catch (_) { continue; }
    if (!dentro(_diaLocal(o.em))) continue;
    const tipo = String(o.tipo || 'conversa');
    if (!mapa[tipo]) mapa[tipo] = { tipo, usd: 0, inTok: 0, outTok: 0, n: 0 };
    const m = mapa[tipo];
    m.usd += o.usd || 0; m.inTok += o.inTok || 0; m.outTok += o.outTok || 0; m.n += 1;
  }
  return Object.values(mapa).sort((a, b) => b.usd - a.usd);
}

// Termômetro da migração LID do WhatsApp (escrito pelo listener). mapeados =
// quantos LIDs já tiveram o telefone descoberto; semTel = LIDs que nunca deram
// telefone (se crescer, é sinal de que o WhatsApp começou a esconder o número).
function lerLidStats() {
  try {
    const o = JSON.parse(ler(F.lidStats)); if (!o || typeof o !== 'object') return null;
    const r = { mapeados: +o.mapeados || 0, semTel: +o.semTel || 0, ultimoSemTelEm: +o.ultimoSemTelEm || 0, em: +o.em || 0, semTelBruto: +o.semTel || 0 };
    // Só conta LID de quem CONVERSOU de fato (tem conversa com mensagem da pessoa).
    // O listener anota também LIDs vistos de passagem (conversas antigas não lidas
    // do celular, mensagens que a equipe mandou pelo próprio aparelho...) — numa
    // unidade sem nenhum contato ainda, isso acendia o alerta à toa.
    if (Array.isArray(o.semTelLista)) {
      const convs = conversas();
      const porDig = new Map();
      for (const [k, c] of Object.entries(convs)) porDig.set(String(k).replace(/\D/g, ''), c);
      let n = 0, ult = 0;
      for (const lid of o.semTelLista) {
        const c = porDig.get(String(lid).replace(/\D/g, ''));
        const dela = (c && Array.isArray(c.msgs) ? c.msgs : []).filter(m => m && m.autor === 'aluna');
        if (!dela.length) continue;
        n++; for (const m of dela) if ((m.em || 0) > ult) ult = m.em;
      }
      r.semTel = n; r.ultimoSemTelEm = ult;
    }
    return r;
  } catch (_) { return null; }
}
function lerRascunhoCampanha(id) {
  if (!id) return { pronto: false };
  try {
    const o = JSON.parse(ler(F.campanhaRascunhos));
    const r = o && typeof o === 'object' ? o[id] : null;
    if (!r) return { pronto: false };
    const out = { pronto: true };
    if (typeof r.texto !== 'undefined') out.texto = String(r.texto || '');
    if (Array.isArray(r.variacoes)) out.variacoes = r.variacoes.map(x => String(x || ''));
    return out;
  } catch (_) { return { pronto: false }; }
}
// Salva a foto de uma campanha (dataURL base64) em ChatBot/campanha-fotos/<id>.<ext>
// e devolve o caminho absoluto (o listener, na mesma máquina, envia a partir dele).
function salvarFotoCampanha(id, dataUrl) {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(String(dataUrl || '').replace(/\s/g, ''));
  if (!m) throw new Error('Imagem inválida.');
  let ext = (m[1].split('/')[1] || 'jpg').toLowerCase().replace('jpeg', 'jpg');
  if (!/^[a-z0-9]+$/.test(ext)) ext = 'jpg';
  const dir = path.join(DIR, 'campanha-fotos');
  try { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  const arq = path.join(dir, String(id).replace(/[^\w.-]/g, '') + '.' + ext);
  fs.writeFileSync(arq, Buffer.from(m[2], 'base64'));
  return arq;
}
// ── Lista de bloqueio (Sofia ignora estes números, como o "Bloquear" do WhatsApp) ──
// Array de telefones (só dígitos). O painel escreve; o listener lê a cada mensagem.
function lerBloqueios() {
  try { const a = JSON.parse(ler(F.bloqueios)); return Array.isArray(a) ? a.map(x => String(x).replace(/\D/g, '')).filter(Boolean) : []; }
  catch (_) { return []; }
}
function estaBloqueado(tel) {
  const d = String(tel || '').replace(/\D/g, '');
  return !!d && lerBloqueios().indexOf(d) >= 0;
}
// SOF-21: os painéis das duas lojas gravam este arquivo — com a trava, um não apaga a mudança do outro
function setBloqueio(tel, ativo) { return require('./trava-arquivo').comTrava(F.bloqueios, () => _setBloqueio(tel, ativo)); }
function _setBloqueio(tel, ativo) {
  const d = String(tel || '').replace(/\D/g, '');
  if (!d) return false;
  let a = lerBloqueios().filter(x => x !== d);
  if (ativo) a.push(d);
  gravarArquivo(F.bloqueios, JSON.stringify(a));
  return !!ativo;
}

// ── Lista "NÃO RESPONDER" (silenciar): a Sofia recebe/etiqueta e pode mandar ──
// campanha, mas NUNCA responde sozinha estes números. Array de telefones (só
// dígitos). O painel escreve; o sofia.ts lê a cada mensagem/follow-up.
function lerNaoResponder() {
  try { const a = JSON.parse(ler(F.naoResponder)); return Array.isArray(a) ? a.map(x => String(x).replace(/\D/g, '')).filter(Boolean) : []; }
  catch (_) { return []; }
}
// Grava a lista inteira a partir de um texto livre (um número por linha, ou
// separados por vírgula/;). Normaliza p/ só dígitos, remove vazios e duplicados.
function gravarNaoResponder(texto) {
  const brutos = String(texto || '').split(/[\n,;]+/).map(s => String(s).replace(/\D/g, '')).filter(d => d.length >= 8);
  const unicos = Array.from(new Set(brutos));
  gravarArquivo(F.naoResponder, JSON.stringify(unicos));
  return unicos;
}
// ─── Regras da tag "alunas" (aluna contratada) ──────────────────────────────
// Durante o expediente da RECEPÇÃO a Sofia fica calada para quem tem a tag
// "alunas" (quem responde é a recepcionista). Fora dessa janela, a Sofia cobre.
// "recepcaoNumero" recebe o aviso quando a aluna precisa de atendimento humano
// (ex.: pediu remarcação e não tem reposição disponível).
const ALUNAS_PADRAO = { ativo: true, janelaIni: '05:45', janelaFim: '16:30', recepcaoNumero: '', tag: 'alunas', tags: ['alunas'] };
function lerAlunas() {
  let o = {};
  try { const p = JSON.parse(ler(F.alunas)); if (p && typeof p === 'object') o = p; } catch (_) {}
  const cfg = Object.assign({}, ALUNAS_PADRAO, o);
  // Compatibilidade: versões antigas gravavam só "tag" (uma). Agora usamos uma
  // LISTA "tags". Sem "tags", deriva da "tag" antiga; com "tags", ela manda.
  let tags = Array.isArray(o.tags) ? o.tags.map(t => String(t || '').trim()).filter(Boolean) : [];
  if (!tags.length) tags = [String(cfg.tag || 'alunas').trim() || 'alunas'];
  cfg.tags = Array.from(new Set(tags));
  cfg.tag = cfg.tags[0]; // espelho p/ leitores antigos
  return cfg;
}
function gravarAlunas(patch) {
  const hhmm = v => (/^\d{1,2}:\d{2}$/.test(String(v || '').trim()) ? String(v).trim().padStart(5, '0') : null);
  const at = lerAlunas();
  // Lista de tags que a SoFIA NÃO responde. Aceita array (patch.tags) ou, para
  // compatibilidade, uma única (patch.tag).
  let tags = at.tags;
  if (patch.tags !== undefined) {
    const arr = Array.isArray(patch.tags) ? patch.tags : [patch.tags];
    tags = Array.from(new Set(arr.map(t => String(t || '').trim()).filter(Boolean)));
  } else if (patch.tag !== undefined) {
    const one = String(patch.tag || '').trim();
    tags = one ? [one] : at.tags;
  }
  if (!tags.length) tags = ['alunas'];
  const novo = Object.assign({}, at, {
    ativo: patch.ativo !== undefined ? !!patch.ativo : at.ativo,
    janelaIni: hhmm(patch.janelaIni) || at.janelaIni,
    janelaFim: hhmm(patch.janelaFim) || at.janelaFim,
    recepcaoNumero: patch.recepcaoNumero !== undefined ? String(patch.recepcaoNumero || '').replace(/\D/g, '') : at.recepcaoNumero,
    // Guarda as tags COMO O STUDIO ESCREVEU (ex.: "0. Aluna") — quem compara
    // (sofia.ts) normaliza acento, numeração e plural, então a grafia não importa.
    tags,
    tag: tags[0], // espelho p/ leitores antigos (sofia.ts prefere "tags")
    // Ex-aluna / já fez experimental: a SoFIA trata como reencontro (sem apresentação
    // nem metodologia) e reaproveita o cadastro do EVO ao agendar. Lista vazia =
    // desligado; sem o campo, a SoFIA usa o padrão ("Ex Aluna" / "Fez Experimental").
    ...(patch.tagsExAluna !== undefined ? { tagsExAluna: Array.from(new Set([].concat(patch.tagsExAluna).map(t => String(t || '').trim()).filter(Boolean))) } : {}),
    ...(patch.tagsFezExp !== undefined ? { tagsFezExp: Array.from(new Set([].concat(patch.tagsFezExp).map(t => String(t || '').trim()).filter(Boolean))) } : {}),
    atualizadoEm: new Date().toISOString(),
  });
  gravarArquivo(F.alunas, JSON.stringify(novo, null, 2));
  return novo;
}
// A janela pode virar a meia-noite (ex.: 17:00–07:00). agora = "HH:MM".
function dentroJanelaRecepcao(agora, cfg) {
  const c = cfg || lerAlunas();
  const m = t => { const p = String(t || '').split(':'); return (+p[0] || 0) * 60 + (+p[1] || 0); };
  const a = m(agora), ini = m(c.janelaIni), fim = m(c.janelaFim);
  return ini <= fim ? (a >= ini && a < fim) : (a >= ini || a < fim);
}
function estaNaoResponder(tel) {
  const d = String(tel || '').replace(/\D/g, '');
  if (d.length < 8) return false;
  const a8 = d.slice(-8);
  return lerNaoResponder().some(x => x.slice(-8) === a8);
}

// ── Encerrar conversa à mão (como esperar o tempo da sessão, só que agora) ────
// Guarda { "<chave>": <em> } = instante do encerramento manual. Uma conversa é
// considerada "encerrada à mão" enquanto NÃO houver mensagem nova depois disso
// (ou seja, em >= ultimaEm da conversa). Assim, quando a aluna volta a escrever,
// deixa de estar encerrada SOZINHO — ninguém precisa apagar o registro. A SoFIA
// (sofia.ts) e o listener leem este arquivo; o painel é quem escreve.
function lerEncerradas() {
  try { const o = JSON.parse(ler(F.encerradas)); return (o && typeof o === 'object') ? o : {}; }
  catch (_) { return {}; }
}
// Valor em sofia-encerradas.json: número (legado, só o instante) OU objeto
// { em, por } — "por" = nome do perfil que encerrou à mão pelo painel.
function _encEm(v) { return (v && typeof v === 'object') ? Number(v.em || 0) : Number(v || 0); }
function _encPor(v) { return (v && typeof v === 'object') ? String(v.por || '') : ''; }
// Está encerrada à mão AGORA? (fechada e sem mensagem nova desde o fechamento)
function estaEncerrada(chave, ultimaEm) {
  const em = _encEm(lerEncerradas()[chave]);
  return em > 0 && em >= (Number(ultimaEm) || 0);
}
// Instante da última mensagem DA ALUNA (autor 'aluna') numa conversa. É este o
// marco que "reabre" um encerramento — a resposta que a própria SoFIA manda
// DEPOIS de encerrar (ex.: uma despedida) NÃO deve reabrir a conversa recém-
// fechada. Por isso o painel compara o encerramento com este instante, e não
// com o ultimaEm (que inclui a resposta da SoFIA). Cai no ultimaEm se não houver
// nenhuma mensagem da aluna no histórico publicado.
function ultimaAlunaEm(conv) {
  const msgs = (conv && Array.isArray(conv.msgs)) ? conv.msgs : [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i] && msgs[i].autor === 'aluna') return Number(msgs[i].em) || 0;
  }
  return Number(conv && conv.ultimaEm) || 0;
}
// { em, por } do encerramento manual (por='' quando desconhecido/legado).
function encerradaInfo(chave) {
  const v = lerEncerradas()[chave];
  return { em: _encEm(v), por: _encPor(v) };
}
// Marca (ou desmarca) o encerramento manual de UMA conversa, guardando quem
// encerrou. Poda registros com mais de 45 dias para o arquivo não crescer à toa.
// SOF-21: os painéis das duas lojas gravam este arquivo — com a trava, um não apaga a mudança do outro
function setEncerrada(chave, ativo, por) { return require('./trava-arquivo').comTrava(F.encerradas, () => _setEncerrada(chave, ativo, por)); }
function _setEncerrada(chave, ativo, por) {
  chave = String(chave || '').trim();
  if (!chave) return false;
  const o = lerEncerradas();
  const corte = Date.now() - 45 * 24 * 3600 * 1000;
  for (const k of Object.keys(o)) if (!(_encEm(o[k]) > corte)) delete o[k];
  if (ativo) o[chave] = { em: Date.now(), por: String(por || '').trim() }; else delete o[chave];
  gravarArquivo(F.encerradas, JSON.stringify(o));
  return !!ativo;
}

// ── Modelo de IA (conversa e extração) — lido pelo sofia.ts no boot ──────────
const MODELO_PADRAO = 'claude-sonnet-5';
// Lista fixa de modelos válidos (rótulo amigável + id). Menu suspenso no painel.
const MODELOS_VALIDOS = [
  { id: 'claude-sonnet-5', rot: 'Sonnet 5 — equilíbrio (qualidade alta · custo médio) · recomendado p/ conversa' },
  { id: 'claude-opus-5', rot: 'Opus 5 — qualidade máxima (mais caro e um pouco mais lento)' },
  { id: 'claude-haiku-4-5-20251001', rot: 'Haiku 4.5 — rápido e barato (qualidade um pouco menor) · ideal p/ extração' },
  // SOF-11: só para extração (resumos, tags, ficha, frases); não aparece na conversa.
  { id: 'claude-haiku-5-5', rot: 'Haiku 5.5 — o mais barato (≈10× menos que o Haiku 4.5) · só p/ extração', soExtracao: true },
];
function _modeloValido(m, qual) { return MODELOS_VALIDOS.some(x => x.id === m && !(qual === 'conversa' && x.soExtracao)) ? m : MODELO_PADRAO; }
function lerModelos() {
  let o = {};
  try { o = JSON.parse(ler(F.modelo)) || {}; } catch (_) { o = {}; }
  return { conversa: _modeloValido(o.conversa, 'conversa'), extracao: _modeloValido(o.extracao) };
}
function gravarModelos({ conversa, extracao }) {
  const cfg = { conversa: _modeloValido(conversa, 'conversa'), extracao: _modeloValido(extracao) };
  gravarArquivo(F.modelo, JSON.stringify(cfg));
  return cfg;
}
// Liga/desliga da transcrição de áudio (a chave fica no .env; isto só controla
// se usamos ou não). Padrão: ligado (se houver chave, transcreve).
function lerTranscricaoOn() { return ler(F.transcricao).trim().toLowerCase() !== 'off'; }
function gravarTranscricaoOn(on) { gravarArquivo(F.transcricao, on ? 'on' : 'off'); return !!on; }

// ── Follow-up (retomada de leads que esfriaram sem agendar) ──────────────────
const FOLLOWUP_INSTRUCAO_PADRAO = 'Escreva de forma elegante e madura — nosso público são mulheres exigentes e de alto padrão. NADA de gírias, diminutivos (ex.: "vaguinha") ou tom infantil. Retome o ponto onde a conversa parou: se já havia um dia/horário sendo tratado, proponha com naturalidade dar andamento ao agendamento naquele horário (ex.: "Podemos dar andamento ao seu agendamento para sexta às 14h?"); se não havia horário definido, faça um convite cordial para a aula experimental gratuita. Feche se colocando à disposição para qualquer dúvida. Uma ou duas frases, direta e acolhedora.';
// Valida um horário "HH:MM" (24h); devolve normalizado ("8:00" -> "08:00") ou o padrão.
function _hhmm(v, def) {
  const s = String(v == null ? '' : v).trim();
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(s)) return def;
  return s.length === 4 ? '0' + s : s;
}
function lerFollowupCfg() {
  let o = {};
  try { o = JSON.parse(ler(F.followupCfg)) || {}; } catch (_) { o = {}; }
  const horas = parseFloat(o.horas);
  const ligadoEm = parseInt(o.ligadoEm, 10);
  return {
    on: !!o.on,
    horas: (isFinite(horas) && horas > 0) ? horas : 24,
    instrucao: typeof o.instrucao === 'string' && o.instrucao.trim() ? o.instrucao : FOLLOWUP_INSTRUCAO_PADRAO,
    // Janela de horário em que É permitido enviar a retomada. Se o prazo vencer
    // fora dela (ex.: 19h50), a mensagem só sai no próximo horário permitido
    // (ex.: 8h do dia seguinte) — nunca de madrugada.
    janelaIni: _hhmm(o.janelaIni, '08:00'),
    janelaFim: _hhmm(o.janelaFim, '19:00'),
    // Instante em que foi LIGADO. O detector só considera leads cuja última
    // mensagem veio DEPOIS disso ("só daqui pra frente" — ignora o acúmulo).
    ligadoEm: isFinite(ligadoEm) && ligadoEm > 0 ? ligadoEm : 0,
    // Tags do CRM que NÃO recebem follow-up (ex.: "FX - 3. Agendou Aula Exp",
    // "FX - 2. Encerrado com Agendamento sem Presença"). Um contato com QUALQUER
    // uma delas fica de fora da retomada automática. Configurável no painel.
    tagsExcluir: Array.isArray(o.tagsExcluir) ? o.tagsExcluir.map(t => String(t || '').trim()).filter(Boolean) : [],
  };
}
function gravarFollowupCfg({ on, horas, instrucao, janelaIni, janelaFim, tagsExcluir }) {
  const h = Math.max(0.25, Math.min(720, parseFloat(horas) || 24)); // 15 min a 30 dias
  const atual = lerFollowupCfg();
  // Marca o corte "daqui pra frente" só na TRANSIÇÃO desligado→ligado; se já
  // estava ligado, mantém o corte original (salvar de novo não reabre o acúmulo).
  let ligadoEm = atual.ligadoEm;
  if (on && !atual.on) ligadoEm = Date.now();
  if (!on) ligadoEm = 0;
  const tex = Array.isArray(tagsExcluir)
    ? [...new Set(tagsExcluir.map(t => String(t || '').trim()).filter(Boolean))]
    : (tagsExcluir === undefined ? atual.tagsExcluir : []); // undefined = mantém o que já estava
  const cfg = { on: !!on, horas: h, instrucao: String(instrucao || '').trim() || FOLLOWUP_INSTRUCAO_PADRAO, janelaIni: _hhmm(janelaIni, '08:00'), janelaFim: _hhmm(janelaFim, '19:00'), ligadoEm, tagsExcluir: tex };
  gravarArquivo(F.followupCfg, JSON.stringify(cfg));
  return cfg;
}
// O painel enfileira um follow-up para a Sofia gerar (com IA) e enviar.
function enfileirarFollowup(tel, instrucao) {
  const d = String(tel || '').replace(/\D/g, '');
  if (!d) return false;
  fs.appendFileSync(F.followup, JSON.stringify({ tel: d, instrucao: String(instrucao || ''), em: Date.now() }) + '\n', 'utf8');
  return true;
}

// Assume (ativo=true, guardando quem e o instante — usado também para RENOVAR a
// trava a cada mensagem do dono) ou devolve à Sofia (ativo=false). Poda registros
// já expirados para o arquivo não crescer.
// SOF-21: os painéis das duas lojas (e a SoFIA) gravam este arquivo — com a trava, um não apaga a mudança do outro
function setControleHumano(chave, ativo, por) { return require('./trava-arquivo').comTrava(F.humano, () => _setControleHumano(chave, ativo, por)); }
function _setControleHumano(chave, ativo, por) {
  const o = lerHumano();
  const corteMs = _humLockMs();
  const agora = Date.now();
  // Poda registros expirados — e REGISTRA no histórico da conversa que a SoFIA
  // reassumiu sozinha (a trava venceu), para aparecer no timeline do painel.
  for (const k of Object.keys(o)) {
    if (!(_humEm(o[k]) + corteMs > agora)) {
      const dono = (o[k] && typeof o[k] === 'object') ? String(o[k].por || '') : '';
      registrarHumanoLog(k, 'devolver', dono, _humEm(o[k]) + corteMs, true); // devolvida por expiração
      delete o[k];
    }
  }
  const estavaAtivo = !!(o[chave] && _humEm(o[chave]) + corteMs > agora);
  if (ativo) o[chave] = { por: String(por || '').trim(), em: agora }; else delete o[chave];
  gravarArquivo(F.humano, JSON.stringify(o)); // atômico: a SoFIA lendo o arquivo pela metade voltaria a responder (SOF-01)
  // Marca a AÇÃO do atendente no histórico (assumir / devolver) — só nas transições.
  if (ativo && !estavaAtivo) registrarHumanoLog(chave, 'assumir', por, agora, false);
  else if (!ativo && estavaAtivo) registrarHumanoLog(chave, 'devolver', por, agora, false);
  return !!ativo;
}
// Histórico de controle humano (assumiu/devolveu) por conversa — mostrado no timeline
// do painel. Uma linha JSON por evento; o painel lê os últimos por chave.
function registrarHumanoLog(chave, acao, por, em, auto) {
  try {
    const d = String(chave || '').replace(/\D/g, '');
    if (!d) return;
    fs.appendFileSync(F.humanoLog, JSON.stringify({ chave: d, acao, por: String(por || '').trim(), em: Number(em) || Date.now(), auto: !!auto }) + '\n', 'utf8');
  } catch (_) { /* best-effort */ }
}
// Devolve os últimos eventos por conversa: { <chave-8díg>: [ {acao,por,em,auto}, ... ] }.
function lerHumanoLog() {
  const mapa = {};
  let linhas = [];
  try { linhas = fs.readFileSync(F.humanoLog, 'utf8').split('\n'); } catch (_) { return mapa; }
  if (linhas.length > 6000) linhas = linhas.slice(-6000); // performance
  for (const l of linhas) {
    const s = l.trim(); if (!s) continue;
    let o; try { o = JSON.parse(s); } catch (_) { continue; }
    const k8 = String(o.chave || '').replace(/\D/g, '').slice(-8);
    if (!k8) continue;
    (mapa[k8] = mapa[k8] || []).push({ acao: o.acao, por: o.por || '', em: Number(o.em) || 0, auto: !!o.auto });
  }
  for (const k in mapa) mapa[k] = mapa[k].slice(-12); // no máx 12 eventos por conversa
  return mapa;
}
// Histórico de TAGS aplicadas por automação por conversa — mostrado no timeline
// (marca o momento exato em que a SoFIA/automação etiquetou o contato, para
// diagnosticar depois). Uma linha JSON por evento; o painel lê os últimos por chave.
// motivo = origem da automação ('ia','palavra','campanha','novo','encerrou'...)
// ou 'manual' quando um atendente trocou à mão (aí `por` = usuário, `acao` =
// 'add' | 'remove'). A automação sempre adiciona (acao='add', por='').
function registrarTagLog(chave, tag, motivo, por, acao, em, canal) {
  try {
    const d = String(chave || '').replace(/\D/g, '');
    const t = String(tag || '').trim();
    if (!d || !t) return;
    const obj = { chave: d, tag: t, motivo: String(motivo || '').trim(), por: String(por || '').trim(), acao: (acao === 'remove' ? 'remove' : 'add'), em: Number(em) || Date.now() };
    const c = String(canal || '').trim().toLowerCase(); if (c) obj.canal = c; // canal do agendamento (sofia/formulario/express) — usado pelo Funil
    // SOF-21: de qual loja é o painel que mexeu (a etiqueta posta à mão conta no Funil dessa loja)
    const un = String(process.env.SOFIA_UNIDADE || '').trim(); if (un && obj.motivo === 'manual') obj.unidade = un;
    fs.appendFileSync(F.tagLog, JSON.stringify(obj) + '\n', 'utf8');
  } catch (_) { /* best-effort */ }
}
// Devolve os últimos eventos por conversa: { <chave-8díg>: [ {tag,motivo,por,acao,em,canal}, ... ] }.
// Por padrão lê só o FIM do arquivo (últimas 8000 linhas, 30 eventos por conversa):
// é o que a linha do tempo da conversa precisa, e ela é lida o tempo todo.
// `{ tudo: true }` lê o arquivo INTEIRO — para quem conta (agendou-registro.js): uma
// troca de etiqueta em lote em milhares de contatos enche as 8000 linhas de uma vez
// e, lendo só o fim, o histórico anterior "sumia" das contas.
function lerTagLog(opcoes) {
  const tudo = !!(opcoes && opcoes.tudo);
  const mapa = {};
  let linhas = [];
  try { linhas = fs.readFileSync(F.tagLog, 'utf8').split('\n'); } catch (_) { return mapa; }
  if (!tudo && linhas.length > 8000) linhas = linhas.slice(-8000); // performance
  for (const l of linhas) {
    const s = l.trim(); if (!s) continue;
    let o; try { o = JSON.parse(s); } catch (_) { continue; }
    const k8 = String(o.chave || '').replace(/\D/g, '').slice(-8);
    if (!k8) continue;
    (mapa[k8] = mapa[k8] || []).push({ tag: o.tag || '', motivo: o.motivo || '', por: o.por || '', acao: (o.acao === 'remove' ? 'remove' : 'add'), em: Number(o.em) || 0, canal: String(o.canal || '').trim().toLowerCase(), ...(o.unidade ? { unidade: String(o.unidade) } : {}) });
  }
  if (!tudo) for (const k in mapa) mapa[k] = mapa[k].slice(-30); // no máx 30 eventos por conversa
  return mapa;
}

// ── Custo da IA ─────────────────────────────────────────────────────────────
function lerCustoLimite() {
  try { const n = parseFloat(String(fs.readFileSync(F.custoLimite, 'utf8')).trim().replace(',', '.')); return (isFinite(n) && n >= 0) ? n : 0; } catch (_) { return 0; }
}
function gravarCustoLimite(v) {
  const n = Math.max(0, parseFloat(String(v).replace(',', '.')) || 0);
  fs.writeFileSync(F.custoLimite, String(n));
  return n;
}
function _diaLocal(iso) {
  try { return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); } catch (_) { return String(iso).slice(0, 10); }
}
// Soma custo/tokens por dia (fuso de São Paulo) a partir de sofia-custo.jsonl.
function lerCusto(dias) {
  dias = dias || 30;
  const vazio = { hoje: { usd: 0, inTok: 0, outTok: 0, convs: 0 }, porDia: [], total: { usd: 0, convs: 0 }, limite: lerCustoLimite(), temDado: false };
  let linhas = [];
  try { linhas = fs.readFileSync(F.custo, 'utf8').split('\n'); } catch (_) { return vazio; }
  if (linhas.length > 8000) linhas = linhas.slice(-8000); // performance: só o recente
  const hojeStr = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const mapa = {};
  for (const l of linhas) {
    const s = l.trim(); if (!s) continue;
    let o; try { o = JSON.parse(s); } catch (_) { continue; }
    const dia = _diaLocal(o.em);
    if (!mapa[dia]) mapa[dia] = { usd: 0, inTok: 0, outTok: 0, convs: 0 };
    mapa[dia].usd += o.usd || 0;
    mapa[dia].inTok += o.inTok || 0;
    mapa[dia].outTok += o.outTok || 0;
    if (o.tipo === 'conversa') mapa[dia].convs += 1;
  }
  const diasOrd = Object.keys(mapa).sort().reverse().slice(0, dias);
  const porDia = diasOrd.map(d => ({ dia: d, usd: mapa[d].usd, inTok: mapa[d].inTok, outTok: mapa[d].outTok, convs: mapa[d].convs }));
  const total = porDia.reduce((a, d) => ({ usd: a.usd + d.usd, convs: a.convs + d.convs }), { usd: 0, convs: 0 });
  const hoje = mapa[hojeStr] || { usd: 0, inTok: 0, outTok: 0, convs: 0 };
  return { hoje, porDia, total, limite: lerCustoLimite(), temDado: porDia.length > 0 };
}

// Gasto agrupado por CONVERSA (telefone) dentro de um intervalo de dias locais.
// ini/fim = 'YYYY-MM-DD' (fuso SP); ini vazio = sem limite inferior; fim vazio = hoje.
// Só contam as linhas de 'conversa' que já trazem o telefone (registradas após a
// ativação desse recurso). Retorna { linhas:[{tel,usd,inTok,outTok,turnos,ultimo}], semTel }.
function lerCustoPorConversa(ini, fim) {
  let linhas = [];
  try { linhas = fs.readFileSync(F.custo, 'utf8').split('\n'); } catch (_) { return { linhas: [], semTel: 0 }; }
  if (linhas.length > 20000) linhas = linhas.slice(-20000);
  const dentro = (dia) => (!ini || dia >= ini) && (!fim || dia <= fim);
  const mapa = {};
  let semTel = 0, comTel = 0;
  for (const l of linhas) {
    const s = l.trim(); if (!s) continue;
    let o; try { o = JSON.parse(s); } catch (_) { continue; }
    if (o.tipo && o.tipo !== 'conversa') continue;
    if (!dentro(_diaLocal(o.em))) continue;
    const tel = String(o.tel || '').replace(/\D/g, '');
    if (!tel) { if (o.usd) semTel += o.usd; continue; }
    comTel += 1;
    if (!mapa[tel]) mapa[tel] = { tel, usd: 0, inTok: 0, outTok: 0, turnos: 0, ultimo: '' };
    const m = mapa[tel];
    m.usd += o.usd || 0; m.inTok += o.inTok || 0; m.outTok += o.outTok || 0; m.turnos += 1;
    if (!m.ultimo || o.em > m.ultimo) m.ultimo = o.em;
  }
  const out = Object.values(mapa).sort((a, b) => b.usd - a.usd);
  return { linhas: out, semTel, comTel };
}

// ── "Precisa de humano" (avisar um número) ──────────────────────────────────
// Expressões-padrão (iguais às do sofia.ts) — servem para semear a caixa no painel.
const PALAVRAS_HUMANO_PADRAO = [
  'atendente', 'falar com uma pessoa', 'falar com um humano', 'falar com alguém',
  'falar com o responsável', 'falar com o gerente', 'quero falar com', 'quero conversar com',
  'me liga', 'liga pra mim', 'isso não ajuda', 'não entendi nada', 'péssimo atendimento',
  'que raiva', 'tô irritada', 'estou irritada', 'você é um robô', 'só robô', 'para de me mandar',
];
function lerAvisoHumano() {
  try {
    const o = JSON.parse(ler(F.avisoHumano));
    let palavras = [];
    if (Array.isArray(o.palavras)) palavras = o.palavras;
    else if (typeof o.palavras === 'string') palavras = o.palavras.split('\n');
    palavras = palavras.map(s => String(s || '').trim()).filter(Boolean);
    return { on: !!o.on, numero: String(o.numero || '').replace(/\D/g, ''), palavras };
  } catch (_) { return { on: false, numero: '', palavras: [] }; }
}
// Conversas que pediram atendimento humano (fundo vermelho + filtro).
function lerAtencao() {
  try { const o = JSON.parse(ler(F.atencao)); return (o && typeof o === 'object') ? o : {}; }
  catch (_) { return {}; }
}
// SOF-21: os painéis das duas lojas gravam este arquivo — com a trava, um não apaga a mudança do outro
function setAtencao(chave, ativo) { return require('./trava-arquivo').comTrava(F.atencao, () => _setAtencao(chave, ativo)); }
function _setAtencao(chave, ativo) {
  chave = String(chave || '').trim(); if (!chave) return false;
  const o = lerAtencao();
  const corte = Date.now() - 45 * 24 * 3600 * 1000;
  for (const k of Object.keys(o)) if (!(Number(o[k]) > corte)) delete o[k]; // poda antigos
  if (ativo) o[chave] = Date.now(); else delete o[chave];
  gravarArquivo(F.atencao, JSON.stringify(o));
  return !!ativo;
}
function gravarAvisoHumano(on, numero, palavras) {
  let arr = [];
  if (Array.isArray(palavras)) arr = palavras;
  else if (typeof palavras === 'string') arr = palavras.split('\n');
  arr = arr.map(s => String(s || '').trim()).filter(Boolean);
  const o = { on: !!on, numero: String(numero || '').replace(/\D/g, ''), palavras: arr };
  gravarArquivo(F.avisoHumano, JSON.stringify(o));
  return o;
}

// ── Ficha da lead (o que ela contou) para o Resumo do dia ──
// O painel pede a ficha de cada agendamento; a SoFIA gera e guarda em sofia-fichas.json.
function enfileirarPedidoFicha({ telefone, nome, quando }) {
  const t = String(telefone || '').replace(/\D/g, '');
  if (!t) return false;
  fs.appendFileSync(path.join(DIR, 'sofia-fichas-pedidos.jsonl'), JSON.stringify({ telefone: t, nome: String(nome || ''), quando: String(quando || ''), em: Date.now() }) + '\n', 'utf8');
  return true;
}
function lerFichas() {
  try { const o = JSON.parse(fs.readFileSync(path.join(DIR, 'sofia-fichas.json'), 'utf8')); return (o && typeof o === 'object') ? o : {}; } catch (_) { return {}; }
}

// ── Copiar configuração entre unidades (config-unidade.js) ──
function textoPrompt() { return ler(F.prompt); }
function textoExtracao() { return ler(F.extracao); }
function textoFollowupCfg() { return ler(F.followupCfg); }
// Grava textos crus (importação/desfazer). Guarda o .bak como o "Restaurar anterior" do painel.
function gravarTextosSofia({ prompt, extracao, followupCfg }) {
  if (typeof prompt === 'string' && prompt.trim()) { try { if (existe(F.prompt)) fs.copyFileSync(F.prompt, F.promptBak); } catch (_) {} gravarArquivo(F.prompt, prompt); }
  if (typeof extracao === 'string' && extracao.trim()) { try { if (existe(F.extracao)) fs.copyFileSync(F.extracao, F.extracaoBak); } catch (_) {} gravarArquivo(F.extracao, extracao); }
  if (typeof followupCfg === 'string' && followupCfg.trim()) gravarArquivo(F.followupCfg, followupCfg);
}

// ── Simulador ("Testar a SoFIA"): o painel enfileira, o listener responde sem enviar nada.
const SIM_IN = path.join(DIR, 'sofia-simulador.jsonl');
const SIM_RES = path.join(DIR, 'sofia-simulador-res.json');
// secoes (opcional) = rascunho do editor (titulo/corpo) → o teste usa esse texto em vez do salvo.
function enfileirarSimulacao({ sessao, texto, secoes }) {
  const id = 'sim' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const linha = { id, sessao: String(sessao || '').slice(0, 60), texto: String(texto || '').slice(0, 2000), em: Date.now() };
  if (Array.isArray(secoes) && secoes.length) linha.prompt = montarPrompt(normalizarSecoes(secoes));
  fs.appendFileSync(SIM_IN, JSON.stringify(linha) + '\n', 'utf8');
  return id;
}
function lerSimulacao(id) {
  try { const m = JSON.parse(fs.readFileSync(SIM_RES, 'utf8')) || {}; return m[id] || null; } catch (_) { return null; }
}

// SOF-20: fotos de perfil do WhatsApp que a SoFIA baixa (sofia-listener.ts) — índice e arquivo.
function fotosPerfil() { try { return JSON.parse(fs.readFileSync(path.join(DIR, 'sofia-fotos-perfil.json'), 'utf8')) || {}; } catch (_) { return {}; } }
function arquivoFotoPerfil(chave) { return path.join(DIR, 'fotos-perfil', String(chave || '').replace(/[^0-9A-Za-z@._-]/g, '_') + '.jpg'); }

module.exports = {
  fotosPerfil, arquivoFotoPerfil,
  DIR, // pasta de dados da SoFIA (SOFIA_DIR) — usada pelo aquecimento (SOF-12)
  enfileirarPedidoFicha, lerFichas, enfileirarSimulacao, lerSimulacao, textoPrompt, textoExtracao, textoFollowupCfg, gravarTextosSofia,
  disponivel, estado, salvar, restaurar, estadoAtivo, gravarEstado, previaImportacao, importarPrompt,
  lerCusto, lerCustoPorConversa, lerCustoPorTipo, lerCustoLimite, gravarCustoLimite, lerAvisoHumano, gravarAvisoHumano, PALAVRAS_HUMANO_PADRAO, lerAtencao, setAtencao,
  lerPausaMin, gravarPausaMin, lerSessaoHoras, gravarSessaoHoras, lerHealthMin, gravarHealthMin, lerAgruparSeg, gravarAgruparSeg, lerQuietoCfg, gravarQuietoCfg, lerInboxDias, gravarInboxDias, lerRitmo, gravarRitmo, waStatus,
  conversas, historico, consumirAgendamentos, gravarRegras, consumirEventos, enfileirarAviso, enfileirarResposta, enfileirarAgendamento, lerAgendamentoResult, consumirAgendarInbox, gravarAgendarResultId, registrarAgendou, salvarFotoResposta, lerHumano, controleHumanoDe, humanoDono, lerHumanoLockMin, gravarHumanoLockMin, setControleHumano, lerHumanoLog, registrarTagLog, lerTagLog, lerBloqueios, estaBloqueado, setBloqueio, lerNaoResponder, gravarNaoResponder, estaNaoResponder, lerAlunas, gravarAlunas, dentroJanelaRecepcao, lerEncerradas, estaEncerrada, ultimaAlunaEm, encerradaInfo, setEncerrada, lerFollowupCfg, gravarFollowupCfg, enfileirarFollowup, lerModelos, gravarModelos, MODELOS_VALIDOS, lerTranscricaoOn, gravarTranscricaoOn, enviarComando, lerImportStatus,
  lerCampanhas, opCampanha, lerRascunhoCampanha, lerLidStats, salvarFotoCampanha, salvarMidiaImagem, caminhoMidiaLocal, lerMidias, gravarMidias, lerMsgsAnuncioTexto, gravarMsgsAnuncio, DIR, ARQUIVOS: F,
};
