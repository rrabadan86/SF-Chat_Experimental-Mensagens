#!/usr/bin/env node
/**
 * Confere o prompt de uma loja da SoFIA contra as regras da SoFIA (`.claude/rules/sofia.md`)
 * e contra ele mesmo, ANTES de o dono colar no painel. Só lê o arquivo; não muda nada.
 *
 *   node scripts/revisar-prompt.js caminho/do/prompt.txt
 *
 * Saída: lista ✗ (corrigir antes de colar) / ⚠ (conferir) / ✓, com a linha.
 * Sai com 1 se houver ✗. Usado pela skill `revisar-prompt-sofia`.
 */
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');

// Ferramentas que a SoFIA tem de verdade (lidas de ChatBot/sofia.ts).
function ferramentasDaSofia() {
  const ts = fs.readFileSync(path.join(REPO, 'ChatBot', 'sofia.ts'), 'utf8');
  return new Set([...ts.matchAll(/=\s*tool\(\s*"([a-z_]+)"/g)].map(m => m[1]));
}

// Palavras terminadas em -inho/-inha que NÃO são diminutivo.
const NAO_DIMINUTIVO = new Set(['caminho', 'caminhos', 'carinho', 'sozinho', 'sozinha', 'sozinhos', 'sozinhas', 'vizinho', 'vizinha', 'vizinhos', 'vizinhas',
  'linha', 'linhas', 'minha', 'minhas', 'cozinha', 'rainha', 'vinho', 'ninho', 'espinho', 'marinho', 'padrinho', 'madrinha', 'farinha', 'galinha',
  'sardinha', 'adivinha', 'adivinho', 'mesquinho', 'definha', 'tinha', 'tinham', 'vinha', 'vinham', 'convinha', 'continha', 'detinha', 'mantinha', 'mantinham', 'obtinha', 'sustinha', 'advinha']);

function revisar(texto, ferramentas) {
  const linhas = String(texto).replace(/\r/g, '').split('\n');
  const achados = []; // { tipo: '✗' | '⚠' | '✓', linha, msg }
  const add = (tipo, linha, msg) => achados.push({ tipo, linha, msg });

  // Seções (# TÍTULO) — para saber onde está cada linha
  let secao = '';
  const secaoDa = [];
  for (const l of linhas) { if (/^#\s+/.test(l)) secao = l.replace(/^#\s+/, '').trim(); secaoDa.push(secao); }
  const secoes = [...new Set(secaoDa.filter(Boolean))];
  const ehSecaoPreco = s => /PRE[ÇC]O|VALOR|PROMO/i.test(s);

  // 1. Ferramentas citadas que não existem
  const citadas = new Map();
  linhas.forEach((l, i) => { for (const m of l.matchAll(/\b([a-z]+(?:_[a-z]+)+)\(/g)) if (!citadas.has(m[1])) citadas.set(m[1], i + 1); });
  for (const [nome, ln] of citadas) if (!ferramentas.has(nome)) add('✗', ln, `cita a ferramenta "${nome}", que a SoFIA não tem (as que existem: ${[...ferramentas].sort().join(', ')})`);

  // 2. Abertura (SOF-14): o exemplo "Seja muito bem-vinda ao …" é o que a SoFIA usa se a IA pular a abertura
  const bv = /Seja muito bem-vinda ao [^\n"]*/.exec(texto);
  if (bv) add('✓', linhas.findIndex(l => l.includes(bv[0])) + 1, `abertura: se a IA pular, a SoFIA põe na frente "${bv[0].trim()}" (SOF-14)`);
  else add('⚠', 0, 'sem o exemplo "Seja muito bem-vinda ao …": se a IA pular a abertura, entra o texto genérico "Seja muito bem-vinda ao SlimFit! Sou a Sofia 💛" (SOF-14)');

  // 3. Valores (R$) fora da seção de preço/promoção
  const temSecaoPreco = secoes.some(ehSecaoPreco);
  linhas.forEach((l, i) => { if (/R\$\s?\d/.test(l) && temSecaoPreco && !ehSecaoPreco(secaoDa[i])) add('⚠', i + 1, `valor em R$ fora da seção de preço/promoção ("${secaoDa[i] || 'sem seção'}"): ao mudar o preço, este fica velho`); });
  if (!temSecaoPreco) add('⚠', 0, 'sem uma seção de PREÇO/VALORES/PROMOÇÃO: o preço fica espalhado e difícil de trocar');

  // 4. Duração em minutos (o fato fixo é "até 1 hora")
  linhas.forEach((l, i) => { if (/\b\d{2}\s?min(utos)?\b/i.test(l) && !/PROIBIDO|nada de|nunca/i.test(l) && !/minutos? (antes|depois|de antecedência)/i.test(l)) add('⚠', i + 1, `cita minutos ("${(l.match(/\b\d{2}\s?min(utos)?\b/i) || [''])[0]}"): a duração do treino é sempre "até 1 hora"`); });

  // 5. Diminutivos, quando o próprio prompt proíbe
  if (/diminutiv/i.test(texto)) {
    linhas.forEach((l, i) => {
      if (/diminutiv|\(não [a-zç]+inh[oa]\)|NUNCA|PROIBIDO|não diga/i.test(l)) return; // a linha da própria regra ou uma proibição
      const ach = [...l.toLowerCase().matchAll(/\b([a-zà-ú]+inh[oa]s?)\b/g)].map(m => m[1]).filter(w => !NAO_DIMINUTIVO.has(w));
      if (ach.length) add('⚠', i + 1, `diminutivo (${[...new Set(ach)].join(', ')}) — o próprio prompt proíbe diminutivos; a IA copia os exemplos`);
    });
  }

  // 6. Mais de um "!" num exemplo, quando o prompt limita a um por mensagem
  if (/no máximo um ponto de exclama/i.test(texto)) {
    linhas.forEach((l, i) => { const n = (l.match(/!/g) || []).length; if (n >= 2 && /["“]/.test(l)) add('⚠', i + 1, `exemplo com ${n} pontos de exclamação — o prompt pede no máximo um por mensagem`); });
  }

  // 7. Links: um WhatsApp da recepção só; formulário com ?origem=sofia; grade sempre pela ferramenta
  const zaps = new Map();
  linhas.forEach((l, i) => { for (const m of l.matchAll(/(?:api\.whatsapp\.com\/send\?phone=|wa\.me\/)(\d{10,13})/g)) if (!zaps.has(m[1])) zaps.set(m[1], i + 1); });
  if (zaps.size > 1) add('✗', [...zaps.values()][1], `mais de um WhatsApp da recepção (${[...zaps.keys()].join(' e ')}): use um só`);
  else if (zaps.size === 1) add('✓', [...zaps.values()][0], `WhatsApp da recepção: ${[...zaps.keys()][0]} (o mesmo em todo o prompt)`);
  else add('⚠', 0, 'sem link do WhatsApp da recepção: a aluna contratada (SOF-17) e o erro de agendamento ficam sem para onde ir');
  linhas.forEach((l, i) => { for (const m of l.matchAll(/https?:\/\/\S*agendamentoexperimental\S*/g)) if (!/origem=sofia/.test(m[0])) add('⚠', i + 1, 'link do formulário sem "?origem=sofia": o agendamento por esse link não conta para a SoFIA no Funil'); });
  linhas.forEach((l, i) => { if (/midia-publica\?c=grade/.test(l)) add('⚠', i + 1, 'link da grade digitado: a SoFIA deve mandar a grade pela ferramenta enviar_midia("grade") (o link digitado fica velho)'); });

  // 8. Regras da SoFIA que o prompt precisa acompanhar
  if (/solicitar_agendamento/.test(texto) && !/mesma resposta/i.test(texto)) add('⚠', 0, 'não diz para agendar NA MESMA resposta em que tiver horário + nome + e-mail (SOF-15)');
  const indAntes = linhas.findIndex(l => /indica[çc][ãa]o|indicou|por indicação/i.test(l) && /antes de (agendar|marcar)/i.test(l) && !/depois|NÃO|nunca|proibido|nem a de/i.test(l));
  if (indAntes >= 0) add('✗', indAntes + 1, 'pede a indicação ANTES de agendar — a pergunta de indicação vem só DEPOIS do ok (SOF-15)');
  if (!/mais de uma pessoa|telefone[^\n]*outra pessoa|outra pessoa[^\n]*telefone/i.test(texto)) add('⚠', 0, 'não fala de marcar mais de uma pessoa (mãe e filha): a ferramenta já pede o telefone da outra pessoa, mas vale a linha no prompt (SOF-18)');
  if (!/chamar_recepcao/.test(texto)) add('⚠', 0, 'não cita chamar_recepcao: aluna contratada que pede algo da conta dela deve ir para a recepção (SOF-17; a instrução também vai no contexto de aluna)');
  linhas.forEach((l, i) => { if (/(pergunt|quer saber)[^\n]{0,40}(como foi|o que achou)[^\n]{0,20}aula/i.test(l) && !/NUNCA|não pergunt/i.test(l)) add('✗', i + 1, 'pergunta como foi a aula antiga — quem já fez experimental não recebe essa pergunta (SOF-13)'); });
  if (!/enviar_midia\(\s*"grade"\s*\)/.test(texto)) add('⚠', 0, 'não manda a grade com enviar_midia("grade") antes de perguntar o horário');

  // 9. Promoção vencida
  const val = /Validade:[^\n]*?(\d{2})\/(\d{2})\/(\d{4})[^\n]*?(\d{2})\/(\d{2})\/(\d{4})/.exec(texto);
  if (val) {
    const fim = new Date(`${val[6]}-${val[5]}-${val[4]}T23:59:59-03:00`);
    const ln = linhas.findIndex(l => l.includes(val[0].split('\n')[0])) + 1;
    if (fim < new Date()) add('⚠', ln, `a promoção venceu em ${val[4]}/${val[5]}/${val[6]}: a SoFIA não vai oferecer (confira se é para trocar)`);
    else add('✓', ln, `promoção valendo até ${val[4]}/${val[5]}/${val[6]}`);
  }

  if (!achados.some(a => a.tipo !== '✓')) add('✓', 0, 'nada a corrigir');
  return achados;
}

module.exports = { revisar, ferramentasDaSofia };

if (require.main === module) {
  const arq = process.argv[2];
  if (!arq) { console.error('uso: node scripts/revisar-prompt.js caminho/do/prompt.txt'); process.exit(2); }
  const achados = revisar(fs.readFileSync(arq, 'utf8'), ferramentasDaSofia());
  const ordem = { '✗': 0, '⚠': 1, '✓': 2 };
  achados.sort((a, b) => ordem[a.tipo] - ordem[b.tipo] || a.linha - b.linha);
  console.log(`## Revisão do prompt: ${path.basename(arq)}\n`);
  for (const a of achados) console.log(`- ${a.tipo} ${a.linha ? `linha ${a.linha}: ` : ''}${a.msg}`);
  const n = t => achados.filter(a => a.tipo === t).length;
  console.log(`\n${n('✗')} para corrigir · ${n('⚠')} para conferir · ${n('✓')} ok`);
  process.exit(n('✗') ? 1 : 0);
}
