/**
 * painel-indicadores.js — telas de Indicadores (Indicadores, Funil, Grade, Alunas ativas, Resumos, Professoras, Saúde).
 * Separado do painel-mensagens.js (que ficou com o servidor e as rotas), sem
 * mudança de lógica.
 */
const fs = require('fs');
const path = require('path');
const waStatus = require('./wa-status');
const indicadores = require('./indicadores');
const histExp = require('./experimentais-hist');
const bookings = require('./bookings');
const autoTagAlunas = require('./auto-tag-alunas');
const origens = require('./origens');
const sofia = require('./sofia-editor');
const agRegistro = require('./agendou-registro');
const contatos = require('./contatos');
const config = require('./config');
const ativasDados = require('./ativas-dados');
const finResumo = require('./financeiro-resumo');
const E = require('./painel-estado');
const {
  uiChips, uiTopo, esc, uiBarra, fmtData, chrome, fmtTel, podeFunil, PAGAMENTO_ATIVO, uiDatas, UI_SIT, fuLerJson, FU_AGENDOU_CANAL_FILE, lerCompCfg, FU_AGENDOU_AULA_FILE, uiPessoa, uiTrilho, PM2_EXP, PM2_SOFIA, lerJsonData, infoI,
} = require('./painel-base');
const { uiTabela } = require('./painel-componentes');
const { hojeSP } = require('./relogio');

// ── Página: Indicadores do formulário ───────────────────────────────────────
function paginaIndicadores(dias, aviso) {
  const janelas = [[1, 'Hoje'], [7, '7 dias'], [30, '30 dias'], [0, 'Tudo']];
  const jan = janelas.some(([d]) => d === dias) ? dias : 7;
  const r = indicadores.resumo(jan);

  const segs = uiChips('Período', janelas.map(([d, l]) => [`/indicadores?dias=${d}`, l, d === jan]));

  // Barras por dia (mais recente primeiro), escala pelo maior nº de PESSOAS.
  const maxP = Math.max(1, ...r.porDia.map(d => d.pessoas));
  const fmtDia = s => { const p = String(s).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}` : s; };
  const barras = r.porDia.filter(d => d.pessoas || d.agendamentos).map(d => uiBarra({
    rot: fmtDia(d.dia), n: d.pessoas, max: maxP, texto: '',
    valor: `${d.pessoas} <small>pessoa${d.pessoas === 1 ? '' : 's'}</small> · <span style="color:var(--ok)">${d.agendamentos}</span> <small>agend.</small>`,
  })).join('');

  const maxA = Math.max(1, ...r.horariosAula.map(a => a.n));
  const aulaHtml = r.horariosAula.slice(0, 12).map(a => uiBarra({ rot: esc(a.hora), n: a.n, max: maxA, cor: 'var(--ok)', texto: '' })).join('');

  // Heatmap (gráfico único): acessos por dia da semana × hora. Cor teal cresce
  // com o nº de acessos; célula vazia fica cinza-clara. Tooltip no hover.
  const DIAS_HM = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const DIAS_LONG = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const hmMax = Math.max(1, r.mapaMax || 0);
  const temMapa = (r.mapaCalor || []).some(row => row.some(v => v > 0));
  const celCor = (n, max) => {
    const ratio = n / max;
    const alpha = (0.16 + 0.84 * ratio).toFixed(3);
    const cor = ratio > 0.5 ? '#fff' : 'var(--teal-esc)';
    return `background:rgba(14,110,107,${alpha});color:${cor}`;
  };
  // Insight: célula de pico (dia + hora) — transforma o gráfico em ação.
  let pkWd = -1, pkH = -1, pkN = 0;
  for (let wd = 0; wd < 7; wd++) for (let h = 0; h < 24; h++) { const n = (r.mapaCalor[wd] || [])[h] || 0; if (n > pkN) { pkN = n; pkWd = wd; pkH = h; } }
  const insight = pkN > 0
    ? `<div class="hm-insight">💡 Pico de acessos: <b>${DIAS_LONG[pkWd]} às ${pkH}h</b> (${pkN} acesso${pkN === 1 ? '' : 's'}). Bom horário para postar e disparar campanhas.</div>`
    : '';
  // Grade completa (desktop): 7 × 24.
  let hmHead = '<div class="hm-corner"></div>';
  for (let h = 0; h < 24; h++) hmHead += `<div class="hm-hlbl">${h}</div>`;
  let hmRows = '';
  for (let wd = 0; wd < 7; wd++) {
    let cells = '';
    for (let h = 0; h < 24; h++) {
      const n = (r.mapaCalor[wd] || [])[h] || 0;
      if (!n) { cells += '<div class="hm-cell hm-zero"></div>'; continue; }
      cells += `<div class="hm-cell" style="${celCor(n, hmMax)}" title="${DIAS_HM[wd]} ${h}h · ${n} acesso${n === 1 ? '' : 's'}">${n}</div>`;
    }
    hmRows += `<div class="hm-daylbl">${DIAS_HM[wd]}</div>${cells}`;
  }
  // Grade compacta (mobile): 7 × 4 faixas do dia (madrugada/manhã/tarde/noite).
  const FAIXAS = [['Madrugada', 0, 6], ['Manhã', 6, 12], ['Tarde', 12, 18], ['Noite', 18, 24]];
  const mapaFaixa = r.mapaCalor.map(row => FAIXAS.map(([, ini, fim]) => { let s = 0; for (let h = ini; h < fim; h++) s += row[h] || 0; return s; }));
  const faixaMax = Math.max(1, ...mapaFaixa.map(row => Math.max(...row)));
  let cmpHead = '<div class="hm-corner"></div>' + FAIXAS.map(([rot]) => `<div class="hm-flbl">${rot}</div>`).join('');
  let cmpRows = '';
  for (let wd = 0; wd < 7; wd++) {
    let cells = '';
    for (let fi = 0; fi < 4; fi++) {
      const n = mapaFaixa[wd][fi];
      if (!n) { cells += '<div class="hm-cell hm-zero"></div>'; continue; }
      cells += `<div class="hm-cell" style="${celCor(n, faixaMax)}" title="${DIAS_HM[wd]} · ${FAIXAS[fi][0]} · ${n} acesso${n === 1 ? '' : 's'}">${n}</div>`;
    }
    cmpRows += `<div class="hm-daylbl">${DIAS_HM[wd]}</div>${cells}`;
  }
  const heatHtml = temMapa
    ? `${insight}
       <div class="hm-scroll hm-full"><div class="hm-grid">${hmHead}${hmRows}</div></div>
       <div class="hm-compact"><div class="hm-grid-cmp">${cmpHead}${cmpRows}</div></div>
       <div class="hm-leg"><span>menos</span><span class="hm-leg-bar"></span><span>mais</span><span class="hm-leg-hint">— passe o mouse numa célula para ver o dia, a hora e o total</span></div>`
    : '<div class="vazio">Sem acessos no período.</div>';

  // Gerador de links por origem: um link etiquetado por canal + botão "Copiar".
  const FORM_BASE = (process.env.FORM_CLOUD_URL || '').replace(/\/+$/, '');
  let CANAIS = []; try { CANAIS = origens.listar(); } catch (_) {}
  // Casa os contadores já registrados (r.porOrigem) com cada canal, sem diferenciar maiúsculas.
  const origMap = {};
  (r.porOrigem || []).forEach(o => { origMap[String(o.origem || '').trim().toLowerCase()] = o; });
  const usados = new Set(CANAIS.map(c => c.slug));
  const semTag = origMap['(sem etiqueta)'] || null;
  const outras = (r.porOrigem || []).filter(o => {
    const k = String(o.origem || '').trim().toLowerCase();
    return k && k !== '(sem etiqueta)' && !usados.has(k);
  });

  const cardCanal = c => {
    const o = origMap[c.slug] || { acessos: 0, agendamentos: 0 };
    const url = `${FORM_BASE}/?origem=${c.slug}`;
    const cont = (o.acessos || o.agendamentos)
      ? `<b style="color:var(--teal-esc)">${o.acessos}</b> acesso${o.acessos === 1 ? '' : 's'} · <span style="color:var(--coral-esc)">${o.agendamentos} agend.</span>`
      : `<span style="color:var(--cinza)">ainda sem acessos</span>`;
    return `<div class="card" style="display:flex;flex-direction:column;gap:9px">
      <div style="display:flex;align-items:flex-start;gap:8px">
        <div style="flex:1;min-width:0">
          <div style="font-weight:700">${esc(c.rot)}</div>
          <div class="quando" style="margin:2px 0 0">${esc(c.desc || '')}</div>
        </div>
        <form method="POST" action="/origens/excluir" style="margin:0;flex:none" onsubmit="return confirm('Excluir o canal “${esc(c.rot)}”? (os acessos já registrados continuam no histórico)')">
          <input type="hidden" name="slug" value="${esc(c.slug)}">
          <button type="submit" class="tagbtn rm" title="Excluir canal" style="width:auto">🗑️</button>
        </form>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <code style="flex:1 1 220px;min-width:0;background:var(--bg);border:1px solid var(--linha);border-radius:8px;padding:8px 10px;font-size:var(--fs-sm);word-break:break-all">${esc(url)}</code>
        <button type="button" class="save" style="flex:none" onclick="copiarLink(this,'${esc(url)}')">📋 Copiar</button>
      </div>
      <div class="quando" style="margin:0">${cont}</div>
    </div>`;
  };

  const outrasHtml = outras.length ? `
    <div class="sec-t">Outras etiquetas registradas</div>
    <div class="card">
      ${outras.map(o => `<div class="jobrow"><div class="jn">${esc(o.origem)}</div><div class="jc">${o.acessos} acesso${o.acessos === 1 ? '' : 's'} · <span style="color:var(--coral-esc)">${o.agendamentos} agend.</span></div></div>`).join('')}
    </div>` : '';

  const semTagHtml = (semTag && (semTag.acessos || semTag.agendamentos)) ? `
    <div class="card" style="border-style:dashed">
      <p class="quando" style="margin:0">Além desses, <b>${semTag.acessos} acesso${semTag.acessos === 1 ? '' : 's'}</b> chegaram por um endereço <b>sem etiqueta</b> — entram como “Direto ou app”. Trocar os links já divulgados pelos de cima faz esses acessos passarem a aparecer por canal.</p>
    </div>` : '';

  const origemBloco = `
    <details class="acc-sec">
      <summary class="sec-t" style="cursor:pointer;padding:4px 0">Gerador de links por origem <small style="font-weight:400;color:var(--cinza)">(${CANAIS.length} cana${CANAIS.length === 1 ? 'l' : 'is'} — clique para abrir)</small></summary>
    <div class="card" style="border-style:dashed">
      <p class="quando" style="margin:0">De onde vem cada pessoa? Use um <b>link diferente em cada lugar</b> — Instagram, WhatsApp, indicação, anúncio. Quem acessar por ele já entra etiquetado e a conversão de cada canal aparece aqui embaixo. Copie o link do canal e use no lugar do link comum.</p>
    </div>
    ${CANAIS.map(cardCanal).join('')}
    <details class="card"><summary style="cursor:pointer;font-weight:700">＋ Criar canal</summary>
      <form method="POST" action="/origens/criar" style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
        <div style="flex:1;min-width:160px"><label style="margin:0 0 4px">Nome do canal</label><input type="text" name="rot" placeholder="ex.: Facebook, Panfleto, TikTok" required></div>
        <div style="flex:2;min-width:180px"><label style="margin:0 0 4px">Descrição <small style="color:var(--cinza)">(opcional)</small></label><input type="text" name="desc" placeholder="onde você vai usar este link"></div>
        <button type="submit" class="save" style="padding:9px 16px">Criar</button>
      </form>
      <p class="quando" style="margin:8px 0 0">O link vira <code>…/?origem=&lt;nome&gt;</code> (sem acento/espaço). Os 4 canais iniciais também podem ser excluídos.</p>
    </details>
    ${semTagHtml}
    ${outrasHtml}
    </details>`;

  // Log completo dos agendamentos (dados da aluna). Mostra os mais recentes; o
  // conteúdo completo fica num <details> para não pesar a página.
  let LOG = []; try { LOG = bookings.listar(300); } catch (_) {}
  const fmtQuando = ts => { try { const d = new Date(ts); return isNaN(d) ? esc(ts || '—') : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (_) { return esc(ts || '—'); } };
  const cadCelula = b => {
    if (b.cadastroNovo) return '<span class="pill" style="border-color:var(--teal)">cadastro novo</span>';
    const a = b.atualizacao;
    let extra = '';
    if (a && a.ok === true) extra = ' <span class="pill" style="border-color:var(--teal)">✓ dados atualizados</span>';
    else if (a && a.ok === false) extra = ' <span class="pill" style="border-color:var(--coral)" title="' + esc(String(a.erro || '')) + '">⚠ não atualizado</span>';
    return '<span class="pill" style="border-color:var(--linha)">já existia</span>' + extra;
  };
  const logRows = LOG.map(b => `<tr>
      <td style="white-space:nowrap">${fmtQuando(b.ts)}</td>
      <td>${esc(b.nome || '—')}</td>
      <td style="white-space:nowrap">${esc(fmtTel ? fmtTel(b.telefone) : b.telefone)}</td>
      <td style="white-space:nowrap">${esc(b.cpf || '—')}</td>
      <td>${esc(b.email || '—')}</td>
      <td style="white-space:nowrap">${esc(b.nascimento || '—')}</td>
      <td style="white-space:nowrap">${esc(b.when || '—')}</td>
      <td>${esc(b.origem || '—')}</td>
      <td>${cadCelula(b)}</td>
    </tr>`).join('');
  const logBloco = `
    <div class="sec-t">Agendamentos pelo formulário (dados completos)</div>
    <details class="card"${LOG.length ? '' : ' open'}>
      <summary style="cursor:pointer;font-weight:700">${LOG.length ? `Ver os ${LOG.length} agendamento${LOG.length === 1 ? '' : 's'} registrado${LOG.length === 1 ? '' : 's'}` : 'Nenhum agendamento registrado ainda'}</summary>
      <p class="quando" style="margin:10px 0">Tudo o que a aluna digitou no formulário (nome, CPF, telefone, e-mail e nascimento), o horário da aula e o que o EVO fez com o cadastro. Serve para conferir os dados quando o cadastro do EVO veio incompleto (ex.: cadastro antigo). Atualiza a cada ~2 min.</p>
      ${LOG.length ? `<div><table class="logtab">
        <thead><tr><th>Quando</th><th>Nome</th><th>Telefone</th><th>CPF</th><th>E-mail</th><th>Nascimento</th><th>Aula</th><th>Origem</th><th>Cadastro no EVO</th></tr></thead>
        <tbody>${logRows}</tbody></table></div>` : '<div class="vazio">Assim que alguém agendar pelo formulário, os dados aparecem aqui.</div>'}
    </details>`;

  // Quebra do funil "de onde vieram": nome amigável do canal (usa o rótulo do
  // Gerador de links quando existe; senão a própria etiqueta) e mini-pílulas com
  // a contagem por origem. `campo` = 'pessoas' (visitantes) ou 'agendamentos'.
  const rotDe = {}; CANAIS.forEach(c => { rotDe[c.slug] = c.rot; });
  const nomeOrigem = k => {
    const kl = String(k || '').trim().toLowerCase();
    if (kl === '(sem etiqueta)') return 'Direto/app';
    return rotDe[kl] || k;
  };
  const funilPorOrigem = (campo) => {
    const its = (r.porOrigem || []).filter(o => o[campo] > 0).sort((a, b) => b[campo] - a[campo]);
    if (!its.length) return '';
    const tot = its.reduce((s, o) => s + o[campo], 0) || 1;
    const rows = its.map(o => uiBarra({ fino: true, rot: `<span title="${esc(nomeOrigem(o.origem))}">${esc(nomeOrigem(o.origem))}</span>`, n: o[campo], max: tot, cor: campo === 'agendamentos' ? 'var(--ok)' : 'var(--teal)', texto: '' })).join('');
    return `<div style="padding:0 0 6px 22px">${rows}</div>`;
  };
  const funilPessoasOrig = funilPorOrigem('pessoas');
  const funilAgendOrig = funilPorOrigem('agendamentos');

  const corpo = `<div class="wrap">
    ${subnavIndicadores('formulario')}
    ${uiTopo({
      titulo: 'Formulário de agendamento',
      sub: 'Quem abriu o link de agendamento, quantas agendaram a aula experimental, quando acessam e de onde vieram.',
      linhas: [segs, aviso ? `<div class="ui-nota erro">${esc(aviso)}</div>` : ''],
    })}
    <div class="stats">
      <div class="stat tot"><div class="n">${r.pessoas}</div><div class="l">👥 pessoas</div></div>
      <div class="stat"><div class="n">${r.acessos}</div><div class="l">aberturas (acessos)</div></div>
      <div class="stat ok"><div class="n">${r.agendamentos}</div><div class="l">agendaram</div></div>
      <div class="stat"><div class="n">${String(r.conversao).replace('.', ',')}%</div><div class="l">conversão (por pessoa)</div></div>
    </div>
    <div class="ui-secoes">
    <div class="sec-t">Funil</div>
    <div class="card">
      ${r.pessoas ? uiBarra({ rot: 'Visitaram', n: r.pessoas, max: r.pessoas })
        + funilPessoasOrig
        + uiBarra({ rot: 'Agendaram', n: r.agendamentos, max: r.pessoas, cor: 'var(--ok)' })
        + funilAgendOrig
        + uiBarra({ rot: 'Não agendaram', n: r.naoAgendaram, max: r.pessoas, cor: 'var(--faint)' })
        + `<p class="quando" style="margin:10px 0 0">👀 <b>${r.acessos}</b> abertura${r.acessos === 1 ? '' : 's'} da página no período — a mesma pessoa pode abrir mais de uma vez. Embaixo de cada etapa: de onde vieram (link por origem).</p>`
        : '<div class="vazio">Ninguém abriu o formulário neste período.</div>'}
    </div>
    <div class="sec-t">Por dia (pessoas ▮ · agendamentos)</div>
    <div class="card">${barras || '<div class="vazio">Sem dados ainda neste período. Os números aparecem conforme as pessoas acessam o formulário.</div>'}</div>

    <div class="sec-t">Quando acessam &nbsp;·&nbsp; dia da semana × hora</div>
    <div class="card">
      <p class="quando" style="margin:0 0 12px">Cada quadradinho é um <b>dia + hora</b>. Quanto mais escuro, <b>mais acessos</b> — assim dá pra ver o pico real (ex.: <b>terça às 19h</b>), não só o melhor dia e a melhor hora separados.</p>
      ${heatHtml}
    </div>

    <div class="sec-t">Horários de aula mais escolhidos</div>
    <div class="card">
      ${aulaHtml || '<div class="vazio">Ainda sem agendamentos com horário registrado neste período — passa a contar a partir dos próximos agendamentos.</div>'}
    </div>
    ${origemBloco}
    ${logBloco}
    </div>
    <details class="ui-rodape"><summary>ⓘ Como estes números são calculados</summary><p>Coletado do formulário a cada ~2 min. ${r.primeiroDia ? `Desde ${esc(fmtData(r.primeiroDia))}.` : 'Ainda começando a coletar.'}</p></details>
  </div>
  <style>
  .logtab{width:100%;border-collapse:collapse;font-size:var(--fs-sm,.85rem)}
  .logtab th,.logtab td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--linha)}
  .logtab th{color:var(--cinza);font-weight:700;white-space:nowrap}
  .logtab tbody tr:hover{background:var(--bg)}
  </style>
  <script>
  function copiarLink(btn, url){
    var ok=function(){var t=btn.textContent;btn.textContent='✅ Copiado';btn.disabled=true;setTimeout(function(){btn.textContent=t;btn.disabled=false;},1500);};
    if(navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(url).then(ok).catch(function(){fallback();});
    } else { fallback(); }
    function fallback(){
      try{var ta=document.createElement('textarea');ta.value=url;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.focus();ta.select();document.execCommand('copy');document.body.removeChild(ta);ok();}
      catch(e){window.prompt('Copie o link:',url);}
    }
  }
  </script>`;
  return chrome({ tab: 'Formulário', h1: 'Formulário', p: 'Acessos, agendamentos e taxa de conversão do formulário de agendamento.' }, 'ind', corpo);
}
function subnavIndicadores(view) {
  const sess = E._navSess || { admin: true, telas: [] };
  const pode = k => sess.admin || (sess.telas || []).includes(k);
  let its = '';
  if (podeFunil(sess)) its += `<a href="/funil"${view === 'funil' ? ' class="on"' : ''}>Funil</a>`;
  if (pode('ind')) its += `<a href="/indicadores"${view === 'formulario' ? ' class="on"' : ''}>Formulário</a>`;
  if (pode('professoras')) its += `<a href="/professoras"${view === 'professoras' ? ' class="on"' : ''}>Professoras</a>`;
  if (pode('ativas')) its += `<a href="/ativas"${view === 'ativas' ? ' class="on"' : ''}>Alunas ativas</a>`;
  if (pode('grade')) its += `<a href="/grade"${view === 'grade' ? ' class="on"' : ''}>Grade</a>`;
  if (pode('metas')) its += `<a href="/metas"${view === 'metas' ? ' class="on"' : ''}>Metas</a>`;
  if (PAGAMENTO_ATIVO && pode('pagamento')) its += `<a href="/pagamento"${view === 'pagamento' ? ' class="on"' : ''}>💰 Pagamento</a>`;
  // O Dicionário aparece para quem vê qualquer tela de Indicadores.
  if (its) its += `<a href="/dicionario"${view === 'dicionario' ? ' class="on"' : ''}>Dicionário</a>`;
  return IND_CSS + (its ? `<div class="subtabs">${its}</div>` : '');
}

// ── Indicadores: peças de layout comuns às 4 subabas ─────────────────────────
// Todas seguem a mesma ordem: subabas → cartão de topo (título, ações, período,
// filtros) → números (.stats) → seções recolhíveis (.sec-t) → nota de rodapé.
const IND_CSS = '';
function _gradeSnapshot(off) {
  off = parseInt(off, 10) || 0;
  const base = (off === 0) ? 'grade-fixas.json' : `grade-fixas.s${off}.json`;
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', base), 'utf8')); }
  catch (_) { return null; }
}
function paginaGrade(off) {
  off = Math.max(-2, Math.min(2, parseInt(off, 10) || 0));
  const escH = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // nome normalizado (sem acento, minúsculo) para a busca de aluna
  const nrmFx = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  // R$ com separador de milhar (sem depender de toLocaleString/ICU no servidor)
  const fmtBRL = (v) => (v == null) ? '—' : ('R$ ' + String(Math.round(Number(v))).replace(/\B(?=(\d{3})+(?!\d))/g, '.'));
  const snap = _gradeSnapshot(off);
  const g = E._gradeGerando;
  // navegação de semanas: ‹ ‹ -2 … 0 … +2 › ›. Rótulo = período da semana vista.
  const semLabel = (off === 0) ? 'Esta semana' : (off === -1 ? 'Semana passada' : off === 1 ? 'Próxima semana' : (off < 0 ? `${-off} semanas atrás` : `Em ${off} semanas`));
  const navSem = (() => {
    const btn = (o, txt, tit) => (o < -2 || o > 2)
      ? `<span class="gr-wk-b off">${txt}</span>`
      : `<a class="gr-wk-b" href="/grade?semana=${o}" title="${tit}">${txt}</a>`;
    const per = snap ? `${(snap.inicio || '').split('-').reverse().slice(0, 2).join('/')}–${(snap.fim || '').split('-').reverse().slice(0, 2).join('/')}` : '';
    return `<div class="gr-wk">${btn(off - 1, '‹', 'semana anterior')}<span class="gr-wk-lbl">${semLabel}${per ? ` · ${per}` : ''}</span>${btn(off + 1, '›', 'próxima semana')}</div>`;
  })();
  const WD = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const fmtDia = (d) => { const p = String(d || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] : (d || ''); };
  const tierOf = (t) => {
    const cap = t.capacity, nf = t.nFixas, vagas = t.vagas;
    if (cap == null) return { k: 'nd', txt: nf + ' fixas', tip: nf + ' matrículas fixas' };
    const base = `Vaga de matrícula fixa: ${nf} de ${cap} ocupadas`;
    if (nf >= cap || vagas === 0) return { k: 'cheia', txt: 'lotada', tip: `${base}. Lotada — sem vaga para nova aluna fixa.` };
    if (vagas <= 2) return { k: 'quase', txt: vagas + (vagas === 1 ? ' vaga' : ' vagas'), tip: `${base}. ${vagas} ${vagas === 1 ? 'vaga livre' : 'vagas livres'} para nova matrícula fixa (quase cheia).` };
    return { k: 'livre', txt: vagas + ' vagas', tip: `${base}. ${vagas} vagas livres para nova matrícula fixa.` };
  };
  const icPres = { foi: '✓', faltou: '✗', justif: '⚠', trancada: '🔒' };
  const titPres = { foi: 'foi à aula', faltou: 'faltou (sem justificar)', justif: 'falta justificada', trancada: 'trancada/suspensa' };
  // todos os nomes da turma (fixa + reposição + FREE), normalizados → busca
  const fxData = (t) => escH([].concat((t.fixas || []).map(x => (x && x.nome != null) ? x.nome : x),
    t.reposicao || [], t.free || []).map(nrmFx).join('|'));
  const conteudo = (t) => {
    const cap = t.capacity, nf = t.nFixas;
    const nReal = (t.nReal != null) ? t.nReal : nf;
    const nRepo = t.nRepo || 0, nFree = t.nFree || 0;
    const occF = Math.max(0, nReal - nRepo - nFree);     // fixas que de fato ocuparam
    const pctF = (cap && cap > 0) ? Math.min(100, Math.round(occF / cap * 100)) : 0;
    const pctR = (cap && cap > 0) ? Math.max(0, Math.min(100 - pctF, Math.round((nRepo + nFree) / cap * 100))) : 0;
    const titBar = `Ocupação real da aula (de ${cap}): verde = ${occF} fixa(s) presente(s); listrado azul = ${nRepo + nFree} reposição/FREE. Total na aula: ${nReal}.`;
    const bar = (cap != null)
      ? `<div class="gr-bar" title="${escH(titBar)}"><span class="fx" style="width:${pctF}%"></span><span class="rp" style="width:${pctR}%"></span></div>`
      : '';
    const prof = t.professora ? `<div class="gr-prof" title="Professora da turma">${escH(t.professora)}</div>` : '';
    const extraNum = ` · <span class="gr-real">${nReal} presença</span>`;
    const titDet = `Fixas = ${nf} matrícula(s) fixa(s) da turma (vaga de matrícula). Presença = ${nReal} na aula = quem de fato ocupou a vaga (fixas presentes + reposição + FREE). Clique para ver os nomes.`;
    const liFix = (t.fixas || []).map(x => {
      const nome = (x && x.nome != null) ? x.nome : x, p = x && x.pres;
      const ic = p ? `<span class="pres pres-${p}" title="${titPres[p] || ''}">${icPres[p] || ''}</span>` : '';
      const tk = (x && x.ticket != null) ? `<span class="gr-tk" title="${escH(x.plano || '')}">${fmtBRL(x.ticket)}/mês</span>` : '';
      return `<li>${ic}${escH(nome)}${tk}</li>`;
    }).join('');
    const cab = (t.aconteceu && t.presentes != null)
      ? ` · <span class="pres-foi">${t.presentes} ${t.presentes === 1 ? 'foi' : 'foram'}</span>${t.faltas ? ` · <span class="pres-faltou">${t.faltas} ${t.faltas === 1 ? 'faltou' : 'faltaram'}</span>` : ''}`
      : '';
    const grpFix = `<div class="gr-grp"><div class="gr-grp-t">Fixas (${nf})${cab}</div><ul>${liFix || '<li class="gr-vazio2">sem fixas</li>'}</ul></div>`;
    const grpRepo = (t.reposicao || []).length ? `<div class="gr-grp"><div class="gr-grp-t gr-grp-repo">↻ Reposição (${t.reposicao.length})</div><ul>${t.reposicao.map(n => `<li>${escH(n)}</li>`).join('')}</ul></div>` : '';
    const grpFree = (t.free || []).length ? `<div class="gr-grp"><div class="gr-grp-t gr-grp-free">◇ FREE (${t.free.length})</div><ul>${t.free.map(n => `<li>${escH(n)}</li>`).join('')}</ul></div>` : '';
    const det = `<details class="gr-det"><summary title="${escH(titDet)}"><span class="gr-so-cel">👥 ${nf} fixas · </span><span class="gr-real">${nReal} presença</span><span class="gr-ver"> · ver</span></summary>${grpFix}${grpRepo}${grpFree}</details>`;
    return { bar, prof, det };
  };

  let corpo, diaIni0 = '';
  if (!snap || !Array.isArray(snap.turmas) || !snap.turmas.length) {
    corpo = `<div class="gr-wk-center">${navSem}</div><div class="card" style="text-align:center;padding:34px 20px">
      <div style="font-size:1.6rem;margin-bottom:6px">📋</div>
      <p style="margin:0 0 4px;font-weight:600">${off === 0 ? 'Nenhuma grade gerada ainda.' : 'Esta semana ainda não foi gerada.'}</p>
      <p class="quando" style="margin:0">${off === 0
        ? 'Clique em <b>💰 Atualizar tudo</b> para montar a grade e calcular o TKM e os recebimentos a partir do EVO.<br>Na primeira vez demora alguns minutos (lê a matrícula e o contrato de cada aluna).'
        : 'Clique em <b>🔄 Atualizar grade</b> para gerar esta semana (reaproveita o TKM e os recebimentos — rápido).'}</p>
    </div>`;
  } else {
    const turmas = snap.turmas, r = snap.resumo || {};
    // KPIs
    const alunasFixas = (r.alunas_fixas != null) ? r.alunas_fixas : null;
    const ocupPct = (r.ocupacao_pct != null) ? r.ocupacao_pct : null;
    const presPct = (r.presenca_pct != null) ? r.presenca_pct : null;
    const tkmMed = (r.tkm_medio != null) ? r.tkm_medio : null;
    const fatMes = (r.fatura_mes != null) ? r.fatura_mes : null;
    const semCont = Array.isArray(r.sem_contrato) ? r.sem_contrato : [];
    const fatIt = Array.isArray(r.fatura_itens) ? r.fatura_itens : [];
    // Total de alunas ATIVAS: do EVO (status=1) quando o financeiro rodou — mesma
    // fonte das fixas, evita o >100%. Senão, cai pra contagem da tag "0. Aluna" no CRM.
    let totalAlunas = (r.ativas != null) ? r.ativas : null;
    if (totalAlunas == null) {
      try {
        const tagAl = (autoTagAlunas.ler().tagAluna || '0. Aluna');
        const nrm = (s) => String(s || '').trim().toLowerCase();
        const found = contatos.tagsDistintas().find(x => nrm(x.tag) === nrm(tagAl));
        if (found) totalAlunas = found.n;
      } catch (_) {}
    }
    const pctAlunasFixas = (totalAlunas && alunasFixas != null) ? Math.min(100, Math.round(alunasFixas / totalAlunas * 100)) : null;
    const porProf = Array.isArray(snap.por_professora) ? snap.por_professora : [];
    const profTier = (pc) => (pc == null ? 'nd' : (pc >= 90 ? 'cheia' : (pc >= 70 ? 'quase' : 'livre')));
    // DESKTOP — grade semanal (colunas = dias; linhas = horários)
    const diaPorWd = {};
    for (const t of turmas) if (!(t.weekday in diaPorWd)) diaPorWd[t.weekday] = t.data;
    const wds = [0, 1, 2, 3, 4, 5, 6].filter(w => w in diaPorWd);
    const horas = [...new Set(turmas.map(t => t.hora))].sort();
    const cel = {};
    for (const t of turmas) cel[t.hora + '|' + t.weekday] = t;
    const th = wds.map(w => `<th>${WD[w]}<span class="gr-th-d">${fmtDia(diaPorWd[w])}</span></th>`).join('');
    const linhas = horas.map(h => {
      const tds = wds.map(w => {
        const t = cel[h + '|' + w];
        if (!t) return '<td class="gr-empty"></td>';
        const ti = tierOf(t), c = conteudo(t);
        return `<td class="gr-cel t-${ti.k}" data-fx="${fxData(t)}" data-prof="${nrmFx(t.professora || '')}"><div class="gr-topo" title="${escH(ti.tip || '')}">${t.capacity != null ? `<b class="gr-n">${t.nFixas}<span>/${t.capacity}</span></b>` : ''}<span class="gr-vg">${ti.txt}</span></div>${c.bar}${c.prof}${c.det}</td>`;
      }).join('');
      return `<tr><th class="h">${escH(h)}</th>${tds}</tr>`;
    }).join('');
    const desk = `<div class="gr-desk gr-wrap"><table class="gr"><thead><tr><th class="h">Horário</th>${th}</tr></thead><tbody>${linhas}</tbody></table></div>`;
    // MOBILE — lista por dia (as turmas já vêm ordenadas por data/hora)
    const byDay = []; const idxD = {};
    for (const t of turmas) { if (!(t.data in idxD)) { idxD[t.data] = []; byDay.push([t.data, t.weekday, idxD[t.data]]); } idxD[t.data].push(t); }
    const mob = `<div class="gr-mob">` + byDay.map(([data, wd, arr]) => {
      const items = arr.map(t => {
        const ti = tierOf(t), c = conteudo(t);
        return `<div class="gr-item t-${ti.k}" data-fx="${fxData(t)}" data-prof="${nrmFx(t.professora || '')}"><div class="gr-item-h"><span class="gr-hora">${escH(t.hora)}</span><span class="gr-vg" title="${escH(ti.tip || '')}">${ti.txt}</span></div>${c.prof}${c.bar}${c.det}</div>`;
      }).join('');
      return `<div class="gr-day" data-dia="${escH(data)}"><div class="gr-day-h">${WD[wd]} · ${fmtDia(data)}</div>${items}</div>`;
    }).join('') + `</div>`;
    // Celular e tablet: um dia por vez (começa em hoje; outra semana começa no 1º dia). "Todos" mostra a semana.
    const hoje = hojeSP(), dias = byDay.map(x => x[0]);
    const diaIni = off === 0 ? (dias.includes(hoje) ? hoje : '') : (dias[0] || '');
    diaIni0 = diaIni;
    const escolheDia = `<div class="gr-dias" role="group" aria-label="Dia da semana">${byDay.map(([data, wd]) => `<button type="button" data-dia="${escH(data)}" aria-pressed="${data === diaIni}">${WD[wd]}<small>${data === hoje ? 'hoje' : fmtDia(data)}</small></button>`).join('')}<button type="button" data-dia="" aria-pressed="${!diaIni}">Todos<small>semana</small></button></div>`;

    const profRows = porProf.length ? porProf.map(p => {
      const tier = profTier(p.pct);
      const presPc = (p.pres_pct != null) ? p.pres_pct : null;
      const linhaFix = `<div class="gr-prof-ln">
        <span class="gr-prof-cap">Fixas</span>
        <div class="gr-prof-bar"><span class="t-${tier}" style="width:${p.pct != null ? Math.min(100, p.pct) : 0}%"></span></div>
        <span class="gr-prof-pc t-${tier}">${p.pct != null ? p.pct + '%' : '—'}</span>
      </div>`;
      const linhaPres = `<div class="gr-prof-ln">
        <span class="gr-prof-cap">Presença</span>
        <div class="gr-prof-bar"><span class="prez" style="width:${presPc != null ? Math.min(100, presPc) : 0}%"></span></div>
        <span class="gr-prof-pc prez">${presPc != null ? presPc + '%' : '—'}</span>
      </div>`;
      return `<div class="gr-prof-row" data-prof="${nrmFx(p.professora || '')}">
        <div class="gr-prof-nm">${escH(p.professora)}<span class="gr-prof-sub">${p.turmas} turma${p.turmas === 1 ? '' : 's'} · ${p.fixas}/${p.vagas} vagas fixas${p.pres_turmas ? ` · ${p.pres_turmas} realizada${p.pres_turmas === 1 ? '' : 's'}` : ''}</span></div>
        <div class="gr-prof-bars">${linhaFix}${linhaPres}</div>
      </div>`;
    }).join('') : '<p class="quando" style="margin:0">Clique em <b>🔄 Atualizar</b> para gerar a ocupação por professora.</p>';

    // Modal do FATURAMENTO (lançamentos do mês) e do TKM (ativas sem contrato)
    const sitLbl = (s) => { s = String(s || '').toLowerCase();
      if (s === 'pago' || s.indexOf('receiv') >= 0) return 'pago';
      if (s === 'vencido' || s.indexOf('expir') >= 0 || s.indexOf('over') >= 0) return 'vencido';
      if (s === 'a receber' || s.indexOf('open') >= 0 || s.indexOf('pend') >= 0 || s.indexOf('provision') >= 0) return 'a receber';
      return s || '—'; };
    const sitFin = (it) => { const l = sitLbl(it.sit); return it.prov && l !== 'pago' ? 'cartão a cair' : l; };
    const fatTabela = () => uiTabela({ id: 'grFat', busca: 'Buscar aluna, contrato ou situação', porPagina: 20, vazio: 'Sem lançamentos no mês.', colunas: [
      { chave: 'aluna', titulo: 'Aluna', celular: 'titulo', info: 'Aluna do lançamento no EVO.' },
      { chave: 'contrato', titulo: 'Contrato', info: 'Plano ou serviço que gerou a cobrança.' },
      { chave: 'venc', titulo: 'Vence', info: 'Dia do vencimento no EVO.' },
      { chave: 'valor', titulo: 'Cobrado', num: true, info: 'Valor do lançamento.' },
      { chave: 'pago', titulo: 'Pago', num: true, info: 'Quanto já foi pago. “—” = nada ainda.' },
      { chave: 'sit', titulo: 'Situação', info: 'Pago, a receber, vencido ou cartão a cair (pago no cartão, que a operadora ainda vai repassar).' },
    ], linhas: fatIt.map(it => ({
      aluna: it.aluna, contrato: it.contrato || '',
      venc: { valor: it.venc || '', html: escH(fmtDia(it.venc)) },
      valor: { valor: Number(it.valor) || 0, html: fmtBRL(it.valor) },
      pago: { valor: it.pago != null ? Number(it.pago) : -1, html: it.pago != null ? fmtBRL(it.pago) : '—' },
      sit: { valor: sitFin(it), html: `<span class="gr-sit">${escH(sitFin(it))}</span>` },
    })) });
    const fatTotPago = fatIt.reduce((a, it) => a + (Number(it.pago) || 0), 0);
    // Previsto × recebido × em atraso (os mesmos números das Metas e do fechamento do mês).
    const fin = finResumo.resumir(fatIt, String(snap.financeiro_em || '').slice(0, 10));
    const fmtPctFin = (v) => v == null ? '—' : String(v).replace('.', ',') + '%';
    const mFat = (fatMes == null) ? '' : `<div class="gr-ov" id="ov-fat" onclick="if(event.target===this)fecharM('fat')"><div class="gr-md">
      <div class="gr-md-h"><b>Recebimentos do mês</b><span>${r.fatura_n || 0} lançamentos</span><button type="button" onclick="fecharM('fat')" aria-label="Fechar">✕</button></div>
      <div class="gr-md-b gr-md-fat">${fatTabela()}</div>
      <div class="gr-md-foot"><span>Total do mês: cobrado ${fmtBRL(fatMes)} · pago ${fmtBRL(fatTotPago)}</span></div>
      <div class="gr-md-foot"><span>Previsto ${fmtBRL(fin.previsto)}</span><span>recebido ${fmtBRL(fin.recebido)} · em atraso ${fmtBRL(fin.atraso)}${fin.aCair ? ` · cartão a cair ${fmtBRL(fin.aCair)}` : ''} · a vencer ${fmtBRL(fin.aVencer)}</span></div></div></div>`;
    const scRows = semCont.map(x => `<tr><td>${escH(x.nome)}${x.trancada ? ' <span class="gr-trc">🔒 trancada</span>' : ''}</td><td>${escH(x.plano || '—')}</td></tr>`).join('');
    const mTkm = (tkmMed == null) ? '' : `<div class="gr-ov" id="ov-tkm" onclick="if(event.target===this)fecharM('tkm')"><div class="gr-md" style="max-width:520px">
      <div class="gr-md-h"><b>Ativas sem valor de contrato</b><span>${semCont.length} de ${r.ativas || 0}</span><button type="button" onclick="fecharM('tkm')" aria-label="Fechar">✕</button></div>
      <div class="gr-md-b"><table class="gr-md-t"><thead><tr><th>Aluna</th><th>Plano</th></tr></thead><tbody>${scRows || '<tr><td colspan="2" class="gr-md-vz">Todas as ativas têm valor de contrato 🎉</td></tr>'}</tbody></table></div>
      <p class="gr-md-nota">Ficam fora da média do TKM — <b>trancada</b> (plano congelado) ou contrato sem venda casável no EVO. <b>VIP/cortesia</b> (R$ 0) já são excluídas da base de alunas.</p></div></div>`;

    // As turmas vêm primeiro; os números ficam embaixo, e dinheiro e professoras começam recolhidos (decisão do dono, 23/11/2026).
    const numeros = `<div class="gr-kpis"><div class="stats">
      <div class="stat" title="Ocupação por matrículas fixas = fixas ÷ vagas (sem sábado/escala). Mede quanto da agenda já está vendida."><div class="n">${ocupPct != null ? ocupPct + '%' : '—'}</div><div class="l">taxa de ocupação FIXAS</div><div class="gr-sub">${ocupPct == null ? 'atualize a grade' : (r.ocupacao_vagas ? `${r.ocupacao_fixas}/${r.ocupacao_vagas} vagas · sem sáb` : '')}</div></div>
      <div class="stat prez" title="Presença real média = quem de fato ocupou a aula (fixas presentes + reposição + FREE) ÷ vagas, só nas aulas já realizadas da semana. Sem sábado (escala)."><div class="n">${presPct != null ? presPct + '%' : '—'}</div><div class="l">presença na turma</div><div class="gr-sub">${presPct == null ? 'aulas já realizadas' : (r.presenca_vagas ? `${r.presenca_real}/${r.presenca_vagas} vagas · realizadas` : '')}</div></div>
      <div class="stat" title="Alunas com matrícula FIXA (recorrente) em alguma turma da semana, e o quanto representam das alunas ativas do EVO."><div class="n">${alunasFixas != null ? alunasFixas : '—'}</div><div class="l">alunas fixas</div><div class="gr-sub">${alunasFixas == null ? 'atualize a grade' : (pctAlunasFixas != null ? `${pctAlunasFixas}% de ${totalAlunas} alunas` : (r.fixas != null ? `${r.fixas} matrículas fixas` : ''))}</div></div>
      <div class="stat tot" title="Total de turmas na semana (Seg a Sáb)."><div class="n">${r.turmas != null ? r.turmas : turmas.length}</div><div class="l">turmas</div></div>
    </div></div>
    <div class="ui-secoes">
    ${(tkmMed != null || fatMes != null) ? `<div class="sec-t" data-fechado>Dinheiro do mês</div>
    <div class="card"><div class="stats">
      ${fatMes != null ? `<div class="stat fat gr-click" onclick="abrirM('fat')" title="Tudo o que VENCE neste mês (todas as alunas), pago ou não — é a previsão, não o que entrou. Clique para ver linha a linha."><div class="n">${fmtBRL(fin.previsto)}</div><div class="l">previsto para receber no mês</div><div class="gr-sub">${r.fatura_n ? `${r.fatura_n} lançamentos · ` : ''}a vencer ${fmtBRL(fin.aVencer)}${fin.aCair ? ` · cartão a cair ${fmtBRL(fin.aCair)}` : ''} <span class="gr-md-hint">▸ ver lista</span></div></div>
      <div class="stat fat gr-click" onclick="abrirM('fat')" title="O que já CAIU de fato até a última leitura do EVO (cartão que a operadora ainda vai repassar não conta)."><div class="n">${fmtBRL(fin.recebido)}</div><div class="l">recebido no mês</div><div class="gr-sub">${fin.previsto ? Math.round(fin.recebido * 100 / fin.previsto) + '% do previsto' : ''}</div></div>
      <div class="stat fat gr-click${fin.atraso ? ' alerta' : ''}" onclick="abrirM('fat')" title="Venceu e não foi pago. Inadimplência = em atraso ÷ tudo o que já venceu no mês (pago + em atraso). O que ainda vai vencer e o cartão a cair ficam fora da conta."><div class="n">${fmtBRL(fin.atraso)}</div><div class="l">em atraso</div><div class="gr-sub">${fin.nAtraso ? `${fin.nAtraso} lançamento${fin.nAtraso === 1 ? '' : 's'} · ` : ''}inadimplência <b>${fmtPctFin(fin.inadPct)}</b></div></div>` : ''}
      ${tkmMed != null ? `<div class="stat tkm gr-click" onclick="abrirM('tkm')" title="Ticket médio mensal = média do valor mensalizado do contrato vigente de cada aluna ativa (valor do contrato ÷ meses de duração). Inclui trancadas; exclui VIP/cortesia. Clique para ver quem está sem valor de contrato."><div class="n">${fmtBRL(tkmMed)}</div><div class="l">TKM médio</div><div class="gr-sub">contrato mensalizado · ${r.tkm_alunas || 0}${r.ativas ? ` de ${r.ativas}` : ''} ativas${r.trancadas ? ` · ${r.trancadas} trancada${r.trancadas === 1 ? '' : 's'}` : ''}${semCont.length ? ` <span class="gr-md-hint">▸ ${semCont.length} sem contrato</span>` : ''}</div></div>` : ''}
    </div></div>` : ''}
    <div class="sec-t" data-fechado>Ocupação &amp; presença por professora</div>
    <p class="quando gr-leg-prof"><span><i style="background:var(--teal)"></i>vagas fixas vendidas</span><span><i style="background:#9db8b6"></i>presença real</span>${infoI('<b>Fixas</b> = matrículas fixas ÷ vagas (quanto da agenda dela está vendida). <b>Presença</b> = quem de fato ocupou a aula (fixas presentes + reposição + FREE) ÷ vagas, só nas aulas já realizadas. Sem sábado (escala).')}</p>
    <div class="card" style="padding:10px 15px">${profRows}</div>
    </div>`;
    corpo = `<div class="gr-search">
      ${(() => {
        const nomes = [...new Set(turmas.map(t => t.professora).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt'));
        if (!nomes.length) return '';
        const ops = ['<option value="">👩‍🏫 Todas as professoras</option>']
          .concat(nomes.map(p => `<option value="${escH(nrmFx(p))}">${escH(p)}</option>`)).join('');
        return `<select id="grProf" class="gr-sel" title="Filtrar a grade e o card por professora">${ops}</select>`;
      })()}
      <input id="grBusca" type="search" placeholder="🔍 Buscar aluna — ver em quais turmas ela está (fixa, repô ou FREE)" autocomplete="off">
      <span id="grBuscaInfo" class="gr-busca-info"></span>
    </div>
    <div class="gr-wk-center">${navSem}</div>
    ${escolheDia}
    <div id="grVazio" class="card vazio" style="display:none">Nenhuma turma neste dia com esse filtro.</div>
    ${desk}${mob}
    <p class="quando" style="display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;margin:4px 0 8px">
      <span>Período <b>${fmtDia(snap.inicio)}–${fmtDia(snap.fim)}</b></span>
      <span class="gr-fresh">🕒 grade gerada <b>${escH(snap.gerado_em || '')}</b></span>
      <span class="gr-fresh gr-fresh-fin">${snap.financeiro_em ? `💰 TKM/recebimentos de <b>${escH(snap.financeiro_em)}</b>` : '💰 TKM/recebimentos: clique “Atualizar tudo”'}</span>
      <span class="gr-leg"><i><b class="lg-livre"></b>vaga matríc.</i><i><b class="lg-quase"></b>quase (1-2)</i><i><b class="lg-cheia"></b>lotada</i><i><b class="lg-repo"></b>repô/FREE</i></span>
    </p>
    ${numeros}${mFat}${mTkm}`;
  }

  const corpoWrap = `<div class="wrap">
    ${subnavIndicadores('grade')}
    <style>
    .gr-top{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap;margin:4px 0 2px}
    .gr-btns{display:flex;gap:8px;flex-wrap:wrap}
    #btnAt{white-space:nowrap}
    .gr-btns-wrap{display:flex;flex-direction:column;gap:8px;align-items:flex-end}
    .gr-wk{display:flex;align-items:center;gap:5px}
    .gr-wk-b{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border:1px solid var(--linha);border-radius:8px;color:var(--teal);font-weight:800;text-decoration:none;font-size:1.15rem;line-height:1;background:var(--card)}
    .gr-wk-b:hover{background:var(--teal-soft);border-color:var(--teal)}
    .gr-wk-b.off{opacity:.35;pointer-events:none;color:var(--faint)}
    .gr-wk-lbl{font-size:var(--fs-xs);font-weight:700;color:var(--cinza);min-width:140px;text-align:center;font-variant-numeric:tabular-nums}
    .gr-wk-center{display:flex;justify-content:center;margin:10px 0 6px}
    .gr-fresh{display:inline-flex;align-items:center;gap:5px;color:var(--teal-esc);background:var(--teal-soft);border:1px solid var(--teal);border-radius:999px;padding:3px 11px;font-size:var(--fs-xs);font-weight:600}
    .gr-fresh b{font-weight:800;font-variant-numeric:tabular-nums}
    .gr-fresh-fin{color:#9a6b00;background:#fdf5e6;border-color:#e9d8ac}
    .gr-leg{display:inline-flex;gap:12px;align-items:center;flex-wrap:wrap}
    .gr-leg i{display:inline-flex;align-items:center;gap:5px;font-style:normal;color:var(--cinza);font-weight:600;font-size:var(--fs-xs)}
    .gr-leg b{width:10px;height:10px;border-radius:3px;display:inline-block}
    .lg-livre{background:var(--ok)}.lg-quase{background:var(--warn)}.lg-cheia{background:var(--erro)}
    .lg-repo{background:#5b7cc2;opacity:.75;background-image:repeating-linear-gradient(45deg,transparent,transparent 2px,rgba(255,255,255,.6) 2px,rgba(255,255,255,.6) 4px)}
    .gr-vg{display:inline-block;font-size:var(--fs-xs);font-weight:800;border-radius:999px;padding:3px 10px;border:1px solid transparent;white-space:nowrap}
    .t-livre .gr-vg{background:var(--ok-bg);color:var(--ok);border-color:var(--ok-bd)}
    .t-quase .gr-vg{background:var(--warn-bg);color:var(--warn);border-color:var(--warn-bd)}
    .t-cheia .gr-vg{background:var(--erro-bg);color:var(--erro);border-color:var(--erro-bd)}
    .t-nd .gr-vg{background:var(--linha-soft);color:var(--cinza)}
    .gr-bar{height:6px;border-radius:3px;background:var(--linha-soft);margin:7px 0 6px;overflow:hidden;display:flex}
    .gr-bar span{display:block;height:100%}
    .t-livre .gr-bar .fx{background:var(--ok)}.t-quase .gr-bar .fx{background:var(--warn)}.t-cheia .gr-bar .fx{background:var(--erro)}.t-nd .gr-bar .fx{background:var(--faint)}
    .gr-bar .rp{background:#5b7cc2;opacity:.62;background-image:repeating-linear-gradient(45deg,transparent,transparent 2px,rgba(255,255,255,.5) 2px,rgba(255,255,255,.5) 4px)}
    .gr-real{color:#3f5e9e;font-weight:800}
    /* grupos no "expandir": fixas (com presença ✓/✗/⚠), reposição, FREE */
    .gr-grp{margin-top:7px}.gr-grp:first-child{margin-top:3px}
    .gr-grp-t{font-size:var(--fs-xs);font-weight:800;color:var(--tinta);margin-bottom:1px}
    .gr-grp-repo{color:#3f5e9e}.gr-grp-free{color:var(--warn)}
    .gr-grp ul{margin:1px 0 0;padding-left:16px}
    .gr-grp li{font-size:var(--fs-xs);color:var(--tinta);line-height:1.5}
    .pres{display:inline-block;width:1.15em;font-weight:800;margin-left:-2px}
    .pres-foi{color:var(--ok)}.pres-faltou{color:var(--erro)}.pres-justif{color:var(--warn)}.pres-trancada{color:var(--cinza);font-size:.82em}
    .gr-vazio2{color:var(--faint);list-style:none;margin-left:-16px}
    .gr-th-d{display:block;font-size:.64rem;font-weight:600;opacity:.82;letter-spacing:0;text-transform:none;margin-top:1px}
    .gr-prof{font-size:var(--fs-xs);color:var(--cinza);margin-bottom:3px}
    .gr-det summary{cursor:pointer;font-size:var(--fs-xs);font-weight:700;color:var(--tinta);list-style:none;user-select:none}
    .gr-det summary::-webkit-details-marker{display:none}
    .gr-det summary:hover{color:var(--teal)}
    .gr-det ul{margin:5px 0 0;padding-left:16px}
    .gr-det li{font-size:var(--fs-xs);color:var(--tinta);line-height:1.45}
    .gr-semf{font-size:var(--fs-xs);color:var(--faint)}
    /* nesta página a grade precisa de mais largura (Seg→Sáb) do que o padrão 900px */
    .wrap{max-width:1080px}
    /* desktop: grade semanal (colunas = dia da semana; a estrutura fixa vale toda semana) */
    /* sem rolagem própria (VIS-02): as colunas dividem a largura e o cabeçalho dos dias gruda abaixo do menu */
    .gr-wrap{border:1px solid var(--linha);border-radius:14px;background:var(--card);box-shadow:0 1px 2px rgba(16,24,40,.04)}
    table.gr{border-collapse:separate;border-spacing:0;width:100%;table-layout:fixed}
    table.gr th.h{width:76px}
    table.gr th,table.gr td{border-bottom:1px solid var(--linha-soft);border-right:1px solid var(--linha-soft)}
    table.gr thead th{background:var(--teal);color:#fff;font-size:var(--fs-xs);font-weight:700;letter-spacing:.03em;text-transform:uppercase;padding:9px 8px;position:sticky;top:calc(var(--topbar-h,58px) + 41px);z-index:3;text-align:center}
    table.gr th.h{background:var(--teal-soft);color:var(--teal-esc);font-weight:700;white-space:nowrap;text-align:center;font-size:var(--fs-sm);position:sticky;left:0;z-index:2;padding:8px 10px;font-variant-numeric:tabular-nums}
    table.gr thead th.h{z-index:4}
    .gr-cel{vertical-align:top;padding:8px 10px;background:var(--card);overflow-wrap:anywhere}
    .gr-topo{flex-wrap:wrap}
    .gr-cel.t-quase{background:#fdfaf2}.gr-cel.t-cheia{background:#fcf2f1}
    td.gr-empty{background:#fafafa}
    /* mobile: lista por dia */
    .gr-mob{display:none}
    .gr-day{margin:16px 0 8px}
    .gr-day-h{font-weight:700;font-size:var(--fs-sm);color:var(--teal-esc);background:var(--teal-soft);border-radius:999px;padding:5px 14px;display:inline-block;font-variant-numeric:tabular-nums}
    .gr-item{background:var(--card);border:1px solid var(--linha);border-left-width:4px;border-radius:12px;padding:11px 13px;margin:8px 0;box-shadow:0 1px 2px rgba(16,24,40,.04)}
    .gr-item.t-livre{border-left-color:var(--ok)}.gr-item.t-quase{border-left-color:var(--warn)}.gr-item.t-cheia{border-left-color:var(--erro)}.gr-item.t-nd{border-left-color:var(--linha)}
    .gr-item-h{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .gr-hora{font-weight:800;font-size:1.04rem;color:var(--tinta);font-variant-numeric:tabular-nums}
    /* busca de aluna */
    .gr-search{display:flex;align-items:center;gap:10px;margin:6px 0 10px;flex-wrap:wrap}
    .gr-search input{flex:1 1 300px;max-width:480px;border:1px solid #dcdcdc;border-radius:10px;padding:10px 12px;font-size:var(--fs-body);font-family:inherit;background:#fff}
    .gr-search input:focus{outline:none;border-color:var(--teal);box-shadow:0 0 0 3px rgba(14,110,107,.16)}
    .gr-sel{border:1px solid #dcdcdc;border-radius:10px;padding:10px 12px;font-size:var(--fs-body);font-family:inherit;background:#fff;color:var(--tinta);max-width:280px;cursor:pointer}
    .gr-sel:focus{outline:none;border-color:var(--teal);box-shadow:0 0 0 3px rgba(14,110,107,.16)}
    /* filtro por professora: esconde linhas/células/itens que não são dela */
    .gr-prof-hide{display:none !important}
    td.gr-cel.gr-off{background:#fafafa}
    td.gr-cel.gr-off>*{visibility:hidden}
    .gr-busca-info{font-size:var(--fs-xs);color:var(--cinza);font-weight:700;white-space:nowrap}
    .gr-dim{opacity:.24;transition:opacity .12s}
    .gr-cel.gr-hit{box-shadow:inset 0 0 0 2px var(--teal)}
    .gr-item.gr-hit{outline:2px solid var(--teal);outline-offset:-2px}
    .gr-liht{background:var(--ok-bg);border-radius:4px;padding:0 3px;font-weight:800}
    /* KPI: subtexto abaixo do número */
    .gr-sub{font-size:.66rem;color:var(--cinza);margin-top:4px;font-weight:600;line-height:1.3}
    /* ocupação & presença por professora */
    .gr-prof-row{display:flex;align-items:center;gap:14px;padding:9px 0;border-top:1px solid var(--linha-soft)}
    .gr-prof-row:first-child{border-top:0}
    .gr-prof-nm{flex:1 1 38%;min-width:0;font-weight:700;font-size:var(--fs-sm);color:var(--tinta);display:flex;flex-direction:column}
    .gr-prof-sub{font-weight:500;font-size:var(--fs-xs);color:var(--cinza);margin-top:1px}
    .gr-prof-bars{flex:1 1 56%;display:flex;flex-direction:column;gap:5px;min-width:160px}
    .gr-prof-ln{display:flex;align-items:center;gap:8px}
    .gr-prof-cap{flex:none;width:58px;font-size:var(--fs-xs);font-weight:700;color:var(--cinza);text-transform:uppercase;letter-spacing:.02em}
    .gr-prof-bar{flex:1 1 auto;height:8px;border-radius:5px;background:var(--linha-soft);overflow:hidden;min-width:56px}
    .gr-prof-bar span{display:block;height:100%;border-radius:5px;background:var(--teal)}
    .gr-prof-bar span.t-livre{background:var(--ok)}.gr-prof-bar span.t-quase{background:var(--warn)}.gr-prof-bar span.t-cheia{background:var(--erro)}
    .gr-prof-bar span.prez{background:#5b7cc2}
    .gr-prof-pc{flex:none;width:44px;text-align:right;font-weight:800;font-size:var(--fs-sm);font-variant-numeric:tabular-nums;color:var(--tinta)}
    .gr-prof-pc.t-livre{color:var(--ok)}.gr-prof-pc.t-quase{color:var(--warn)}.gr-prof-pc.t-cheia{color:var(--erro)}
    .gr-prof-pc.prez{color:#3f5e9e}
    /* KPI presença na turma + financeiro (TKM / faturamento) */
    .stat.prez .n{color:#3f5e9e}
    .stat.tkm .n{color:var(--teal)}
    .stat.fat .n{color:#9a6b00}
    /* Leiaute 11/2026: indicadores em dois grupos, cor só onde pede ação (quase cheia / lotada) */
    .stat.prez .n,.stat.tkm .n,.stat.fat .n{color:var(--tinta)}
    .gr-kpis{display:flex;flex-wrap:wrap;gap:14px;margin:14px 0}
    .gr-kpis>.stats{flex:1 1 100%;margin:0}
    .gr-leg-prof{display:flex;flex-wrap:wrap;gap:4px 16px;align-items:center;margin:0 0 6px}
    .gr-leg-prof i{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:6px}
    .gr-prof-bar span.t-livre,.gr-prof-bar span.t-quase,.gr-prof-bar span.t-cheia{background:var(--teal)}
    .gr-prof-bar span.prez{background:#9db8b6}
    .gr-prof-pc.t-livre,.gr-prof-pc.t-quase,.gr-prof-pc.t-cheia{color:var(--tinta)}.gr-prof-pc.prez{color:var(--cinza);font-weight:600}
    @media(min-width:761px){.gr-prof-bars{flex-direction:row;gap:22px}.gr-prof-ln{flex:1}.gr-prof-cap{display:none}}
    table.gr thead th{background:var(--card);color:var(--cinza);border-bottom:1px solid var(--linha)}
    table.gr th.h{background:var(--card)}
    .gr-topo{display:flex;justify-content:space-between;align-items:baseline;gap:6px}
    .gr-n{font-size:.98rem;font-weight:700;font-variant-numeric:tabular-nums}.gr-n span{font-weight:500;font-size:.74rem;color:var(--faint)}
    .t-cheia .gr-n{color:var(--erro)}
    .t-livre .gr-vg,.t-nd .gr-vg{background:transparent;border-color:transparent;color:var(--faint);padding:0;font-weight:600}
    .t-quase .gr-vg,.t-cheia .gr-vg{padding:1px 8px}
    .t-livre .gr-bar .fx{background:var(--teal)}
    .gr-cel.t-quase{background:var(--card)}
    td.gr-cel .gr-so-cel{display:none}
    .gr-det>summary .gr-ver{color:var(--faint)}
    td.gr-cel .gr-det summary{font-weight:500;color:var(--cinza)}td.gr-cel .gr-real{color:var(--cinza);font-weight:600}
    .stat[title]:not(.gr-click){cursor:help}
    /* valor mensal por aluna no expandir */
    .gr-tk{margin-left:7px;font-size:.66rem;font-weight:700;color:var(--teal);font-variant-numeric:tabular-nums}
    /* KPIs clicáveis + modais (faturamento / sem contrato) */
    .gr-click{cursor:pointer;transition:border-color .12s,box-shadow .12s}
    .gr-click:hover{border-color:var(--teal);box-shadow:0 2px 10px rgba(14,110,107,.14)}
    .gr-md-hint{display:inline-block;color:var(--teal);font-weight:800;white-space:nowrap}
    .gr-ov{display:none;position:fixed;inset:0;background:rgba(16,24,40,.5);z-index:120;align-items:flex-start;justify-content:center;padding:36px 14px;overflow:auto}
    .gr-ov.open{display:flex}
    .gr-md{background:var(--card);border:1px solid var(--linha);border-radius:16px;width:100%;max-width:740px;box-shadow:0 18px 50px rgba(16,24,40,.35);display:flex;flex-direction:column;max-height:86vh}
    .gr-md-h{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid var(--linha)}
    .gr-md-h b{font-size:1rem;color:var(--tinta)}
    .gr-md-h span{color:var(--cinza);font-size:var(--fs-xs);font-weight:700}
    .gr-md-h button{margin-left:auto;border:none;background:var(--linha-soft);color:var(--tinta);border-radius:9px;width:32px;height:32px;padding:0;cursor:pointer;font-size:1rem;line-height:1}
    .gr-md-h button:hover{background:var(--erro-bg);color:var(--erro)}
    .gr-md-b{overflow:auto}
    .gr-md-t{width:100%;border-collapse:collapse;font-size:var(--fs-sm)}
    .gr-md-t th{position:sticky;top:0;background:var(--teal-soft);color:var(--teal-esc);text-align:left;padding:9px 16px;font-size:var(--fs-xs);font-weight:800;text-transform:uppercase;letter-spacing:.03em;z-index:1}
    .gr-md-t th.v,.gr-md-t td.v{text-align:right;font-variant-numeric:tabular-nums}
    .gr-md-t td{padding:8px 16px;border-top:1px solid var(--linha-soft);color:var(--tinta)}
    .gr-md-t td.v{font-weight:700}
    .gr-md-t tbody tr:hover{background:var(--teal-soft)}
    .gr-md-vz{color:var(--faint);text-align:center;padding:20px}
    .gr-sit{font-size:var(--fs-xs);font-weight:700;color:var(--cinza)}
    .gr-md-fat{padding:12px 16px}
    .gr-md-foot{display:flex;flex-wrap:wrap;gap:4px 16px;justify-content:space-between;padding:12px 18px;border-top:1px solid var(--linha);font-weight:700;font-size:var(--fs-sm);color:var(--tinta)}
    .gr-md-nota{margin:0;padding:12px 18px;color:var(--cinza);font-size:var(--fs-xs);border-top:1px solid var(--linha-soft)}
    .gr-trc{font-size:.66rem;font-weight:700;color:var(--cinza)}
    /* dia da semana (celular e tablet) */
    .gr-dias{display:none}
    .gr-dias button{flex:1 1 72px;display:flex;flex-direction:column;align-items:center;gap:1px;min-height:48px;padding:6px 4px;border:1px solid var(--linha);border-radius:10px;background:var(--card);color:var(--tinta);font-size:var(--fs-sm)}
    .gr-dias small{font-size:var(--fs-xs);font-weight:500;color:var(--cinza)}
    .gr-dias button[aria-pressed=true]{background:var(--teal);border-color:var(--teal);color:var(--card)}
    .gr-dias button[aria-pressed=true] small{color:var(--card)}
    .gr-dia-hide{display:none!important}
    @media(max-width:960px){
      .gr-desk{display:none}.gr-mob{display:block}
      .gr-dias{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 6px}
      .gr-item{overflow-wrap:anywhere}
    }
    @media(min-width:641px) and (max-width:960px){
      .gr-day{display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:start}
      .gr-day-h{grid-column:1/-1;justify-self:start}
      .gr-item{margin:0}
    }
    @media(max-width:640px){.gr-search>*{flex:1 1 100%!important;max-width:none!important}.gr-md-h{flex-wrap:wrap}}
    </style>
    ${uiTopo({
      titulo: 'Grade de matrículas fixas',
      sub: 'Vagas de matrícula fixa e presença real de cada turma, na semana.',
      acoes: `<button id="btnAt" class="ui-btn" onclick="atualizar('/grade/atualizar')"${g ? ' disabled' : ''} title="Atualiza a grade da semana vista (presença/ocupação) reaproveitando o TKM/recebimentos da última geração completa. Rápido — poucas chamadas ao EVO.">${g ? '⏳ gerando…' : '🔄 Atualizar grade'}</button>
        <button id="btnAtTudo" class="ui-btn sec" onclick="atualizar('/grade/atualizar-tudo')"${g ? ' disabled' : ''} title="Recalcula também o TKM e os recebimentos lendo o contrato de cada aluna no EVO. Mais demorado (vários minutos).">💰 Atualizar tudo</button>`,
    })}
    <div id="aviso" class="aviso" style="display:${g ? 'block' : 'none'}">⏳ Gerando a grade a partir do EVO… pode levar alguns minutos. A página recarrega sozinha ao terminar.</div>
    ${corpo}
    <details class="ui-rodape"><summary>ⓘ Como ler a grade</summary><p>Visão da <b>semana</b>. O selo é a <b>vaga de matrícula</b> (fixas, contadas mesmo faltando); a <b>presença</b> é a ocupação real da aula (fixas presentes + reposição/FREE — falta, falta justificada e trancado liberam a vaga). Clique numa turma para ver os nomes: <b>✓ foi</b> · <b>✗ faltou</b> · <b>⚠ falta justificada</b> · <b>🔒 trancada</b>. O <b>sábado</b> não entra na taxa de ocupação (escala).</p></details>
    <script>
      var gerando = ${g ? 'true' : 'false'};
      var grSemana = ${off};
      function atualizar(path){var b=document.getElementById('btnAt'),b2=document.getElementById('btnAtTudo');
        b.disabled=true;b2.disabled=true;b.textContent='⏳ gerando…';document.getElementById('aviso').style.display='block';
        fetch(path+'?semana='+grSemana,{method:'POST'}).then(function(r){return r.json();}).then(function(){gerando=true;setTimeout(poll,4000);}).catch(function(){b.disabled=false;b2.disabled=false;b.textContent='🔄 Atualizar grade';});}
      function poll(){fetch('/grade/status',{cache:'no-store'}).then(function(r){return r.json();}).then(function(s){if(s.gerando){setTimeout(poll,4000);}else{location.reload();}}).catch(function(){setTimeout(poll,5000);});}
      if(gerando) setTimeout(poll,4000);
      // Modais do faturamento / TKM (ativas sem contrato)
      function abrirM(id){var e=document.getElementById('ov-'+id);if(e)e.classList.add('open');}
      function fecharM(id){var e=document.getElementById('ov-'+id);if(e)e.classList.remove('open');}
      document.addEventListener('keydown',function(e){if(e.key==='Escape'){fecharM('fat');fecharM('tkm');}});
      // Filtro por PROFESSORA: mostra só as turmas dela na grade e a linha dela no card.
      (function(){
        var sel=document.getElementById('grProf'); if(!sel) return;
        function qa(s){return [].slice.call(document.querySelectorAll(s));}
        function aplicar(){
          var v=sel.value;
          qa('td.gr-cel[data-prof]').forEach(function(td){ td.classList.toggle('gr-off', !!v && td.getAttribute('data-prof')!==v); });
          qa('table.gr tbody tr').forEach(function(tr){
            var tem=[].slice.call(tr.querySelectorAll('td.gr-cel[data-prof]')).some(function(td){ return !v||td.getAttribute('data-prof')===v; });
            tr.classList.toggle('gr-prof-hide', !!v && !tem);
          });
          qa('.gr-item[data-prof]').forEach(function(it){ it.classList.toggle('gr-prof-hide', !!v && it.getAttribute('data-prof')!==v); });
          qa('.gr-day').forEach(function(d){
            var vis=[].slice.call(d.querySelectorAll('.gr-item[data-prof]')).some(function(it){ return !it.classList.contains('gr-prof-hide'); });
            d.classList.toggle('gr-prof-hide', !!v && !vis);
          });
          qa('.gr-prof-row[data-prof]').forEach(function(r){ r.classList.toggle('gr-prof-hide', !!v && r.getAttribute('data-prof')!==v); });
        }
        sel.addEventListener('change', aplicar);
      })();
      // Dia da semana (celular e tablet). Com busca ou professora escolhida, vale a semana inteira —
      // senão a turma procurada poderia estar num dia escondido.
      var grDia=${JSON.stringify(diaIni0)};
      function grMostraDia(){
        var q=document.getElementById('grBusca'), p=document.getElementById('grProf');
        var semana=!grDia || (q && q.value.trim().length>=2) || (p && p.value);
        var vis=0;
        [].forEach.call(document.querySelectorAll('.gr-day'),function(d){ var m=semana||d.getAttribute('data-dia')===grDia; d.classList.toggle('gr-dia-hide',!m); if(m&&!d.classList.contains('gr-prof-hide')) vis++; });
        [].forEach.call(document.querySelectorAll('.gr-dias button'),function(b){ b.setAttribute('aria-pressed', String(b.getAttribute('data-dia')===(semana?'':grDia))); });
        var v=document.getElementById('grVazio'); if(v) v.style.display=vis?'none':'';
      }
      [].forEach.call(document.querySelectorAll('.gr-dias button'),function(b){ b.addEventListener('click',function(){
        grDia=b.getAttribute('data-dia');
        // escolher um dia sai da busca e da professora (senão o toque não mudaria nada)
        var q=document.getElementById('grBusca'), p=document.getElementById('grProf');
        if(grDia){ if(q && q.value){ q.value=''; q.dispatchEvent(new Event('input')); } if(p && p.value){ p.value=''; p.dispatchEvent(new Event('change')); } }
        grMostraDia(); }); });
      ['input','change'].forEach(function(ev){ document.addEventListener(ev,function(e){ if(e.target && (e.target.id==='grBusca'||e.target.id==='grProf')) setTimeout(grMostraDia,0); }); });
      grMostraDia();
      // Busca de aluna: destaca as turmas em que ela é fixa e esmaece as demais.
      (function(){
        var inp=document.getElementById('grBusca'); if(!inp) return;
        var info=document.getElementById('grBuscaInfo');
        var cells=[].slice.call(document.querySelectorAll('[data-fx]'));
        function nrm(s){return String(s||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase().trim();}
        function run(){
          var q=nrm(inp.value);
          if(q.length<2){
            cells.forEach(function(c){ c.classList.remove('gr-dim','gr-hit'); var d=c.querySelector('details'); if(d) d.open=false; [].forEach.call(c.querySelectorAll('li'),function(li){li.classList.remove('gr-liht');}); });
            info.textContent = q.length===1 ? 'digite ao menos 2 letras' : '';
            return;
          }
          var n=0;
          cells.forEach(function(c){
            var fx=c.getAttribute('data-fx')||'';
            var hit = fx.split('|').some(function(x){ return x && x.indexOf(q)>=0; });
            c.classList.toggle('gr-hit',hit); c.classList.toggle('gr-dim',!hit);
            var d=c.querySelector('details'); if(d) d.open=hit;
            [].forEach.call(c.querySelectorAll('li'),function(li){ li.classList.toggle('gr-liht', hit && nrm(li.textContent).indexOf(q)>=0); });
            if(hit && c.offsetParent!==null) n++;
          });
          info.textContent = n ? (n+' turma'+(n===1?'':'s')) : 'nenhuma turma encontrada';
        }
        inp.addEventListener('input', run);
      })();
    </script>
  </div>`;
  return chrome({ tab: 'Grade' }, 'grade', corpoWrap);
}

// ── Página: SoFIA → Funil ───────────────────────────────────────────────────
// Conversas → Agendaram → Não agendaram, por período. "Agendou" = telefone na
// lista de quem agendou pela SoFIA (sofia-agendaram.json) OU contato com uma tag
// de gatilho 'agendou'. A data da conversa é a última atividade dela na inbox.
function paginaSofiaFunil(params) {
  params = params || {};
  const janelas = [['hoje', 'Hoje'], ['7', '7 dias'], ['30', '30 dias'], ['0', 'Tudo']];
  const custom = !!(params.de || params.ate);
  const per = custom ? '' : (['hoje', '7', '30', '0'].includes(params.per) ? params.per : '7');
  const hojeStr = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const menosDias = (base, n) => { const d = new Date(base + 'T12:00:00'); d.setDate(d.getDate() - n); return d.toLocaleDateString('en-CA'); };
  let iniD = '', fimD = hojeStr, rotulo = '';
  if (custom) { iniD = params.de || ''; fimD = params.ate || hojeStr; rotulo = `${params.de || 'início'} até ${fimD}`; }
  else if (per === 'hoje') { iniD = hojeStr; rotulo = 'hoje'; }
  else if (per === '7') { iniD = menosDias(hojeStr, 6); rotulo = 'últimos 7 dias'; }
  else if (per === '30') { iniD = menosDias(hojeStr, 29); rotulo = 'últimos 30 dias'; }
  else { iniD = ''; rotulo = 'todo o período'; }
  const diaDe = (ms) => { try { return new Date(Number(ms)).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); } catch (_) { return ''; } };
  const dentro = (dia) => dia && (!iniD || dia >= iniD) && (!fimD || dia <= fimD);
  // O mesmo recorte em milissegundos (Brasília), para testar cada evento sem formatar a data.
  const msDia = (dia, fim) => { const t = Date.parse(dia + (fim ? 'T23:59:59.999-03:00' : 'T00:00:00-03:00')); return isNaN(t) ? null : t; };
  const iniMs = iniD ? msDia(iniD, false) : null, fimMs = fimD ? msDia(fimD, true) : null;
  const dentroMs = (ms) => { ms = Number(ms) || 0; return ms > 0 && (iniMs == null || ms >= iniMs) && (fimMs == null || ms <= fimMs); };
  let inbox = {}; try { inbox = sofia.conversas() || {}; } catch (_) {}
  // Canal por telefone (últimos 8) — FALLBACK. O canal confiável vem do evento de
  // agendamento no tagLog (abaixo); este mapa por telefone só é usado quando o
  // evento não tem canal gravado (agendamentos de antes dessa melhoria).
  let canalMap = {}; try { const m = fuLerJson(FU_AGENDOU_CANAL_FILE, {}); if (m && typeof m === 'object' && !Array.isArray(m)) canalMap = m; } catch (_) {}
  // Todos os agendamentos, por pessoa (registro próprio + histórico de etiquetas
  // inteiro + última aula marcada) — ver agendou-registro.js.
  let agReg = { pessoas: {}, semData: [], inicio: 0 }; try { agReg = agRegistro.tudo() || agReg; } catch (_) {}
  const agPessoas = agReg.pessoas;
  // "Tudo" diz desde quando há registro (antes disso não há o que contar).
  if (!custom && per === '0' && agReg.inicio) rotulo = 'desde ' + new Date(agReg.inicio).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  let contatosMap = {}; try { contatosMap = contatos.carregar() || {}; } catch (_) {}
  const last8 = (k) => String(k).replace(/\D/g, '').slice(-8);
  const canalDe = (k) => String(canalMap[last8(k)] || '').trim();
  // Nome: usa o da conversa; se vier vazio, busca no CRM (tolerante ao 9º dígito).
  // Nome: prefere o do CRM (quem vira aluna ganha o nome COMPLETO do EVO); se não
  // houver, o da conversa (perfil do WhatsApp).
  const nomeDe = (k, c) => {
    try { const r = contatos.acharPorTel(k, contatosMap); if (r && r.contato && r.contato.nome) return String(r.contato.nome).trim(); } catch (_) {}
    const n = (c && c.nome || '').trim(); if (n) return n;
    return last8(k);
  };
  // Instante + CANAL do agendamento DENTRO do período: o último agendamento da
  // pessoa QUE CAIU NO PERÍODO. Conta por DATA DO AGENDAMENTO e usa o canal DAQUELE
  // agendamento. Quem agendou no período e remarcou DEPOIS continua contando aqui
  // (antes sumia: só valia o último de todos, e o número de um período antigo
  // encolhia com o tempo). `ultimo` = este é também o agendamento mais recente dela.
  const agNoIntervalo = (k, cabe) => {
    const evs = agPessoas[last8(k)] || [];
    let e = null;
    for (const x of evs) if (cabe(x.em)) e = x; // em ordem de data: fica o último que cabe
    if (!e) return null;
    // Tag de "agendou" posta À MÃO em Contatos (na ficha ou em lote): não
    // veio de um agendamento do sistema — mostra como "Manual" e por quem.
    return { em: e.em, canal: e.manual ? 'manual' : e.canal, por: e.manual ? e.por : '', ultimo: e === evs[evs.length - 1], when: e.when || '' };
  };
  const agendouEmNoPeriodo = (k) => agNoIntervalo(k, dentroMs);
  const rotCanal = (c, por) => c === 'manual' ? `✍️ Tag posta à mão${por ? ' por ' + esc(por) : ''}` : ({ sofia: '🤖 SoFIA', formulario: '📲 Formulário', express: '🏪 Express' }[c] || '— sem canal');
  // Canal escolhido no filtro: todos | sofia | formulario | express.
  const canalSel = ['sofia', 'formulario', 'express'].includes(params.canal) ? params.canal : 'todos';
  // Conversas reais com a SoFIA no período (a pessoa escreveu) — base do funil da SoFIA.
  // Resposta automática do WhatsApp da pessoa (tipo 'automatica') não conta como conversa.
  const conversou = (c) => Array.isArray(c && c.msgs) && c.msgs.some(m => m && m.autor === 'aluna' && m.tipo !== 'automatica');
  const inbox8 = {};
  // "Conversaram" = pessoas que ESCREVERAM para a SoFIA no período: mensagem dela
  // na conversa, ou interação aberta por ela no histórico (o histórico guarda mais
  // tempo que a conversa). Antes valia a data da ÚLTIMA mensagem da conversa — de
  // qualquer autor —, então um follow-up da SoFIA mudava a pessoa de período e a
  // "% das conversas" comparava grupos diferentes.
  const escreveu = new Set();
  for (const k in inbox) {
    const c = inbox[k] || {};
    inbox8[last8(k)] = { k, c };
    if (Array.isArray(c.msgs) && c.msgs.some(m => m && m.autor === 'aluna' && m.tipo !== 'automatica' && dentroMs(m.em))) escreveu.add(last8(k));
  }
  try { const hi = sofia.historico() || {}; for (const k in hi) if (((hi[k] && hi[k].sessoes) || []).some(x => x && dentroMs(x.inicioEm))) escreveu.add(last8(k)); } catch (_) {}
  const cont8 = {};
  for (const t in contatosMap) { const l = last8(t); if (l && !cont8[l]) cont8[l] = t; }
  // Agendamentos do período, de QUALQUER canal: cada agendamento (SoFIA, Formulário
  // ou Express) é anotado na hora, com o canal (agendou-registro.js).
  const todosAg = [];
  // Quem foi EXCLUÍDO da aba Contatos (ex.: testes) sai do funil — o histórico
  // de tags continua guardado, mas não conta mais. (Se o CRM não carregar, não filtra.)
  const temCrm = Object.keys(cont8).length > 0;
  // Em "Tudo" entram também os agendamentos de que não sobrou a data (a pessoa está
  // na lista de quem agendou, mas não há registro de quando) — num período com data
  // de início não dá para saber se cabem.
  const semDataAg = (!custom && per === '0') ? agReg.semData : [];
  for (const l8 of [...Object.keys(agPessoas), ...semDataAg.map(x => x.l8)]) {
    const ag = agPessoas[l8] ? agendouEmNoPeriodo(l8) : { em: 0, canal: (semDataAg.find(x => x.l8 === l8) || {}).canal || '', por: '', ultimo: true, when: '', semData: true };
    if (!ag) continue;
    if (temCrm && !cont8[l8]) continue;
    const ib = inbox8[l8];
    const canal = ag.canal || canalDe(l8) || (ib && conversou(ib.c) ? 'sofia' : '');
    const tel = (ib && ib.k) || cont8[l8] || l8;
    todosAg.push({ nome: nomeDe(tel, ib && ib.c), canal, por: canal === 'manual' ? ag.por : '', em: ag.em, tel, ultimo: ag.ultimo, when: ag.when || '', semData: !!ag.semData });
    // quem agendou pela SoFIA no período conversou no período (garante que a etapa
    // de baixo do funil esteja sempre contida na de cima)
    if (canal === 'sofia') escreveu.add(l8);
  }
  // Quem foi excluído de Contatos (testes) também sai das conversas.
  if (temCrm) for (const l8 of [...escreveu]) if (!cont8[l8]) escreveu.delete(l8);
  const convs = escreveu.size;
  const porCanal = { sofia: 0, formulario: 0, express: 0, manual: 0, outro: 0 };
  for (const d of todosAg) porCanal[porCanal[d.canal] != null ? d.canal : 'outro']++;
  const detAg = canalSel === 'todos' ? todosAg : todosAg.filter(d => d.canal === canalSel);
  const agend = detAg.length;
  const agSofia = porCanal.sofia;
  // Comparação com o período ANTERIOR de mesmo tamanho (7 dias × os 7 anteriores…):
  // conta o que o funil mostraria no fim daquele período — o último agendamento de cada
  // pessoa até aquela data. Só aparece quando o registro de agendamentos cobre o período todo
  // (senão "0 antes" seria falta de registro, não queda de verdade).
  let agAntes = null;
  if (iniD && fimD) {
    try {
      const nDias = Math.round((new Date(fimD + 'T12:00:00') - new Date(iniD + 'T12:00:00')) / 86400e3) + 1;
      const pFim = menosDias(iniD, 1), pIni = menosDias(iniD, nDias);
      const primeiro = agReg.inicio || Infinity; let n = 0;
      if (nDias >= 1 && nDias <= 366 && primeiro !== Infinity && diaDe(primeiro) <= pIni) {
        const pIniMs = msDia(pIni, false), pFimMs = msDia(pFim, true);
        for (const l8 in agPessoas) {
          if (temCrm && !cont8[l8]) continue;
          const ag = agNoIntervalo(l8, (ms) => ms >= pIniMs && ms <= pFimMs);
          if (!ag) continue;
          const ib = inbox8[l8];
          const c = ag.canal || canalDe(l8) || (ib && conversou(ib.c) ? 'sofia' : '');
          if (canalSel === 'todos' || c === canalSel) n++;
        }
        agAntes = { n, nDias };
      }
    } catch (_) { agAntes = null; }
  }
  const fuAntesRot = agAntes ? (agAntes.nDias === 1 ? (per === 'hoje' ? 'ontem' : 'no dia anterior') : `nos ${agAntes.nDias} dias anteriores`) : '';
  const fuDelta = !agAntes ? '' : `<br><span class="fu-delta">${agend > agAntes.n ? `<b style="color:var(--ok)">▲ ${agend - agAntes.n}</b> a mais que ${fuAntesRot}` : agend < agAntes.n ? `<b style="color:var(--erro)">▼ ${agAntes.n - agend}</b> a menos que ${fuAntesRot}` : `igual a${agAntes.nDias === 1 && per === 'hoje' ? ' ontem' : 'o período anterior'}`} <span style="color:var(--faint)">(${agAntes.n})</span></span>`;
  // Filtro Formulário: a etapa de cima é quem VISITOU o link de agendamento no
  // período (pessoas únicas, os mesmos números da subaba Formulário).
  let visitas = 0;
  if (canalSel === 'formulario') {
    try {
      const vids = new Set(); let semVid = 0;
      for (const e of indicadores.carregar()) { if (e.tipo !== 'acesso' || !dentro(e.dia)) continue; if (e.vid) vids.add(e.vid); else semVid++; }
      visitas = vids.size + semVid;
    } catch (_) {}
  }
  // Etapa de cima do funil: conversas (SoFIA) ou visitas (Formulário). Nos outros filtros, não há.
  const topo = canalSel === 'sofia' ? { n: convs, rot: 'Conversaram', stat: 'conversaram', de: 'de quem conversou', vazio: 'Ninguém escreveu para a SoFIA no período.' }
    : (canalSel === 'formulario' && visitas) ? { n: Math.max(visitas, porCanal.formulario), rot: 'Visitaram o formulário', stat: 'visitaram o formulário', de: 'de quem visitou' } : null;
  const naoAg = topo ? Math.max(0, topo.n - (canalSel === 'sofia' ? agSofia : porCanal.formulario)) : 0;
  const conv = topo && topo.n ? Math.round(((canalSel === 'sofia' ? agSofia : porCanal.formulario) / topo.n) * 1000) / 10 : 0;
  // Depois do agendamento: fez a aula? fechou contrato? Lido das TAGS atuais do
  // contato — "Presença da experimental" troca para Fez aula / Sem presença (lendo
  // o EVO) e a sincronização de alunas põe "0. Aluna" em quem tem contrato ativo.
  // Quem fechou conta também como "fez a aula" (a tag de aluna pode ter tirado a de presença).
  let compCfg = {}; try { compCfg = lerCompCfg(); } catch (_) {}
  let atCfg = {}; try { atCfg = autoTagAlunas.ler(); } catch (_) {}
  const tFez = String(compCfg.tagCompareceu || '').trim(), tFaltou = String(compCfg.tagFaltou || '').trim(), tAluna = String(atCfg.tagAluna || '0. Aluna').trim();
  // Link do perfil da aluna no EVO (contratos) — o código vem da sincronização de alunas.
  const EVO_LINK = (process.env.EVO_LINK_URL || 'https://evo5.w12app.com.br').replace(/\/+$/, '');
  // Ficha da pessoa na aba Contatos (busca pelos 8 últimos dígitos: tolera o 9º dígito).
  const linkContato = (tel) => tel ? '/sofia?view=contatos&q=' + last8(tel) : '';
  const linkEvo = (id) => id ? `${EVO_LINK}/${config.evo.appBase}/clientes/cadastro/${id}//perfil` : '';
  const situacaoDe = (d) => {
    let tags = [];
    try { const r = contatos.acharPorTel(d.tel, contatosMap); tags = (r && r.contato && r.contato.tags) || []; d.evo = linkEvo(r && r.contato && r.contato.idEvo); } catch (_) {}
    if (tAluna && tags.includes(tAluna)) return 'fechou';
    if (tFez && tags.includes(tFez)) return 'fez';
    if (tFaltou && tags.includes(tFaltou)) return 'faltou';
    return 'aguardando';
  };
  // Aula de cada agendamento: dia/hora que ela marcou (gravado no agendamento) e a
  // experimental no EVO (professora, presença, contrato) — casada pelo nome.
  let aulaMap = {}; try { const m = fuLerJson(FU_AGENDOU_AULA_FILE, {}); if (m && typeof m === 'object' && !Array.isArray(m)) aulaMap = m; } catch (_) {}
  let idxExp = new Map(); try { idxExp = histExp.indicePorNome(); } catch (_) {}
  // "2026-11-05 08:15" / "05/11/2026 08:15" → { dia: '2026-11-05', hora: '08:15' } ({} se não der).
  const quandoDe = (w) => {
    const t = String(w || '').trim(); let m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(t))) return { dia: `${m[1]}-${m[2]}-${m[3]}`, hora: m[4] ? `${m[4].padStart(2, '0')}:${m[5]}` : '' };
    if ((m = /^(\d{2})\/(\d{2})\/(\d{4})(?:\D+(\d{1,2})[:h](\d{2}))?/.exec(t))) return { dia: `${m[3]}-${m[2]}-${m[1]}`, hora: m[4] ? `${m[4].padStart(2, '0')}:${m[5]}` : '' };
    return {};
  };
  for (const d of detAg) {
    // Dia/hora da aula: o que foi gravado NAQUELE agendamento; sem isso, o último
    // dia/hora gravado para o telefone, se for do mesmo agendamento (até 3 dias).
    const am = aulaMap[last8(d.tel)];
    if (!d.when && !d.semData && am && am.when && Math.abs((am.em || 0) - d.em) < 3 * 86400000) d.when = am.when;
    // Dia/hora que ela marcou (quando foi gravado): ajuda a achar a aula no EVO
    // mesmo com o nome diferente (ex.: CRM "Luciana Carvalho" × EVO com o nome todo).
    const quando = quandoDe(d.when);
    try { d.exp = histExp.acharAula(idxExp, d.nome, d.semData ? '' : diaDe(d.em), quando.dia ? quando : null); } catch (_) {}
  }
  let fez = 0, fechou = 0, faltou = 0, aguardando = 0, semreg = 0;
  const hojeFu = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const somaDiasFu = (dia, n) => { const x = new Date(dia + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  for (const d of detAg) {
    d.sit = situacaoDe(d);
    // Agendamento ANTIGO de quem remarcou depois: as tags de hoje (presença e
    // contrato) falam da aula nova e contam no agendamento novo. Aqui vale só a
    // presença da aula DESTE agendamento, quando o EVO tem.
    if (d.ultimo === false) {
      const sv = d.exp && d.exp.dia && d.exp.dia < hojeFu ? histExp.situacao(d.exp.status) : '';
      d.sit = sv === 'veio' ? 'fez' : sv === 'faltou' ? 'faltou' : 'aguardando';
    }
    // A tag não mudou (o job de presença só pareia pelo TELEFONE e só olha os
    // últimos dias), mas a aula já passou: usa a presença do histórico do EVO.
    // Sem presença lançada no EVO → continua aguardando, com um aviso na linha.
    if (d.sit === 'aguardando' && d.exp && d.exp.dia && d.exp.dia < hojeFu) {
      const s = histExp.situacao(d.exp.status);
      if (s === 'veio') d.sit = 'fez';
      else if (s === 'faltou') d.sit = 'faltou';
      else d.semPresenca = true;
    }
    // Agendou há mais de 14 dias, a aula que ela marcou (se gravada) já passou e
    // não há experimental dela no EVO perto do agendamento: avisa na linha. (O
    // histórico só conhece até 7 dias à frente — antes de 14 dias a aula pode
    // simplesmente ainda não ter sido lida.)
    // A aula que ela marcou (gravada no agendamento) já passou e não está no EVO
    // também conta, mesmo antes dos 14 dias.
    if (d.sit === 'aguardando' && !d.exp) {
      const diaAula = quandoDe(d.when).dia;
      if (d.semData || (diaAula ? diaAula < hojeFu : hojeFu > somaDiasFu(diaDe(d.em), 14))) d.semAulaEvo = true;
    }
    // "Aguardando" é só quem ainda VAI fazer a aula. A aula já passou sem presença
    // no EVO, ou a experimental não está no EVO → "Sem registro" (barra própria).
    if (d.sit === 'aguardando' && (d.semPresenca || d.semAulaEvo)) d.sit = 'semreg';
    // fechou só circuito/VIP → conta como "fez a aula", não como contrato fechado
    if (d.sit === 'fechou' && d.exp && contratoIgnorado(d.exp.contrato)) d.sit = 'fez';
    if (d.sit === 'fechou') { fechou++; fez++; }
    else if (d.sit === 'fez') fez++;
    else if (d.sit === 'faltou') faltou++;
    else if (d.sit === 'semreg') semreg++;
    else aguardando++;
  }
  // Só os números (sem montar a página): usado pelas Metas, pelo fechamento do mês e pelos testes.
  // (primeiroEvento = começo do registro de agendamentos: antes dele, "0 agendaram" é falta de registro)
  if (params._numeros) params._primeiroEvento = agReg.inicio || 0;
  // Leads atendidas no período (para o custo por lead): quem agendou, por qualquer
  // canal, + quem escreveu para a SoFIA e NÃO é aluna hoje (aluna tirando dúvida não é lead).
  if (params._numeros) {
    const ls = new Set(todosAg.map(d => last8(d.tel)));
    for (const l8 of escreveu) {
      if (ls.has(l8)) continue;
      let tags = []; try { const r = contatos.acharPorTel(cont8[l8] || l8, contatosMap); tags = (r && r.contato && r.contato.tags) || []; } catch (_) {}
      if (!(tAluna && tags.includes(tAluna))) ls.add(l8);
    }
    params._leads = ls.size;
  }
  if (params._numeros) return { primeiroEvento: params._primeiroEvento, leads: params._leads, conversaram: convs, agendaram: agend, porCanal, fez, faltou, fechou, aguardando, semRegistro: semreg, jaTeveAula: fez + faltou, comparecimentoPct: fez + faltou ? Math.round(fez * 1000 / (fez + faltou)) / 10 : null, pessoas: detAg.map(d => ({ tel: d.tel, canal: d.canal, sit: d.sit, em: d.em })) };
  const pct = (n, d) => d ? String(Math.round(n * 1000 / d) / 10).replace('.', ',') + '%' : '—';
  // Comparecimento: só entra na conta quem JÁ TEVE a aula (fez ou faltou). Quem
  // ainda vai fazer e quem está sem registro no EVO não puxam o % para baixo.
  const jaTeve = fez + faltou;
  const compTxt = jaTeve ? `${pct(fez, jaTeve).replace(/,0%$/, '%')} de quem já teve a aula` : '';
  const FU_FILTROS = { agendou: () => true, fez: (s) => s === 'fez' || s === 'fechou', fechou: (s) => s === 'fechou', faltou: (s) => s === 'faltou', aguardando: (s) => s === 'aguardando', semreg: (s) => s === 'semreg' };
  const FU_ROT = { agendou: 'agendaram', fez: 'fizeram a aula', fechou: 'fecharam contrato', faltou: 'faltaram', aguardando: 'ainda aguardando', semreg: 'sem registro no EVO' };
  const SIT = { fechou: ['💰 fechou contrato', 'var(--ok)'], fez: ['✅ fez a aula', 'var(--teal-esc)'], faltou: ['❌ faltou', 'var(--erro)'], aguardando: ['⏳ aguardando', 'var(--cinza)'], semreg: ['❔ sem registro', 'var(--warn)'] };
  // filtro (opcional): passar o mouse mostra os nomes; clicar abre a lista só com eles.
  const FU_DADOS = {};
  for (const f of Object.keys(FU_FILTROS)) FU_DADOS[f] = detAg.filter(d => FU_FILTROS[f](d.sit)).sort((a, b) => b.em - a.em).map(d => ({ n: d.nome, u: d.evo || '', c: linkContato(d.tel), k: d.canal || '', s: d.sit || '' }));
  const fuNum = (n, f) => n ? `<a href="#fuDet" class="fu-pop-alvo" data-filtro="${f}" onclick="fuFiltrar('${f}');return false" style="font-weight:700;color:var(--teal-esc)">${n}</a>` : `<b>${n}</b>`;
  // Trilho da barra com o % (da primeira barra do funil = largura da barra) escrito
  // DENTRO da cor; se a barra for estreita demais para caber, o % vai logo depois dela.
  // extra (opcional): uma segunda taxa, da etapa anterior (ex.: "25% de quem fez a aula").
  // Barras do funil (peça padrão uiBarra). Com filtro: passar o mouse mostra os nomes; clicar filtra a lista.
  // extra (opcional): uma segunda taxa, da etapa anterior (ex.: "25% de quem fez a aula").
  const barra = (rot, n, max, cor, filtro, extra) => uiBarra({ rot, n, max, cor, extra, cls: filtro ? 'fu-bar fu-pop-alvo' : '', attrs: filtro ? ` data-filtro="${filtro}" onclick="fuFiltrar('${filtro}')"` : '' });
  const qCanal = canalSel === 'todos' ? '' : `&canal=${canalSel}`;
  const qPer = custom ? `&de=${encodeURIComponent(params.de || '')}&ate=${encodeURIComponent(params.ate || '')}` : `&per=${per}`;
  const segs = uiChips('Período', janelas.map(([v, l]) => [`/funil?per=${v}${qCanal}`, l, !custom && per === v]));
  const CANAIS_ROT = [['todos', 'Todos', todosAg.length], ['sofia', '🤖 SoFIA', porCanal.sofia], ['formulario', '📲 Formulário', porCanal.formulario], ['express', '🏪 Express', porCanal.express]];
  const segsCanal = uiChips('Canal', CANAIS_ROT.map(([v, l, n]) => [`/funil?${qPer.slice(1)}${v === 'todos' ? '' : '&canal=' + v}`, l, canalSel === v, n]));
  const rotSel = { todos: 'todos os canais', sofia: 'SoFIA', formulario: 'Formulário', express: 'Cadastro Express' }[canalSel];
  // Link para a subaba Formulário (detalhes), no mesmo período quando dá.
  const sessF = E._navSess || { admin: true, telas: [] };
  const podeVerInd = sessF.admin || (sessF.telas || []).includes('ind');
  const diasInd = custom ? 7 : ({ hoje: 1, '7': 7, '30': 30, '0': 0 }[per]);
  // Lista de quem agendou no período (com canal) + os Express que ficaram de fora —
  // ajuda a conferir quem contou e por quê.
  const fmtDtCurta = (ms) => { try { return new Date(Number(ms)).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
  const DS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  // "2026-10-31 07:00" / "31/10/2026 07:00" → "sex 31/10 às 07:00" (outro formato: como veio).
  const fmtWhen = (w) => {
    const t = String(w || '').trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(t), y, mo, da, hh, mi;
    if (m) [, y, mo, da, hh, mi] = m;
    else if ((m = /^(\d{2})\/(\d{2})\/(\d{4})\D+(\d{1,2})[:h](\d{2})/.exec(t))) [, da, mo, y, hh, mi] = m;
    else return esc(t);
    const dw = new Date(`${y}-${mo}-${da}T12:00:00`).getDay();
    return `${DS[dw] || ''} ${da}/${mo} às ${String(hh).padStart(2, '0')}:${mi}`;
  };
  const fmtAulaExp = (a) => { const dw = new Date(a.dia + 'T12:00:00').getDay(); const p = a.dia.split('-'); return `${DS[dw]} ${p[2]}/${p[1]}${a.hora ? ' às ' + esc(a.hora) : ''}`; };
  const linhaDet = (d) => {
    const ex = d.exp;
    const aula = d.when ? fmtWhen(d.when) : (ex ? fmtAulaExp(ex) : '');
    return uiPessoa({
      nome: d.nome, href: d.tel ? linkContato(d.tel) : '', sit: d.sit, evo: d.evo,
      attrs: d.sit ? ` data-sit="${d.sit}"` : '',
      meta: [
        d.semData ? `📅 Agendou <span style="color:var(--faint)">— data não registrada</span>` : `📅 Agendou <b>${esc(fmtDtCurta(d.em))}</b>`,
        rotCanal(d.canal, d.por),
        aula ? `🏋️ Aula <b>${aula}</b>` : '',
        ex && ex.prof ? `👩‍🏫 <b>${esc(ex.prof)}</b>` : '',
        d.semPresenca ? `<span style="color:var(--warn)">⚠️ A aula já passou e a presença não foi lançada no EVO</span>` : '',
        d.semAulaEvo ? `<span style="color:var(--warn)">⚠️ Não achei esta experimental no EVO (desmarcada, ou marcada com outro nome)</span>` : '',
        d.sit === 'fechou' && ex && ex.contrato ? `📄 ${esc(ex.contrato)}` : '',
      ],
    });
  };
  // Situação de quem agendou (ao lado do funil): fez (inclui quem fechou) + faltou + aguardando + sem registro = agendaram.
  const fuSitItens = [['fez', 'Fizeram a aula', fez, 'var(--teal)'], ['faltou', 'Faltaram', faltou, 'var(--erro)'], ['aguardando', 'Aguardando a aula', aguardando, '#c9c9cf'], ['semreg', 'Sem registro no EVO', semreg, 'var(--warn)']].filter(x => x[2] || x[0] !== 'semreg');
  const fuSitBox = agend ? `<div class="fu-sit"><div class="fu-sit-t">Situação de quem agendou</div>
      <div class="fu-sit-bar">${fuSitItens.filter(x => x[2]).map(([, , n, c]) => `<i style="flex:${n};background:${c}"></i>`).join('')}</div>
      ${fuSitItens.map(([f, r, n, c]) => `<div class="fu-sit-l"><span><i style="background:${c}"></i>${r}</span>${fuNum(n, f)}</div>`).join('')}
      ${semreg ? '<p class="quando" style="margin:8px 0 0">Sem registro: a aula já passou sem presença lançada, ou a experimental não está no EVO.</p>' : ''}</div>` : '';
  const detalheHtml = detAg.length ? `<div class="sec-t">Quem agendou no período <small style="font-weight:600;color:var(--cinza)">(${detAg.length}${canalSel === 'todos' ? '' : ' · ' + rotSel})</small></div>
    <div class="card" id="fuDet"><div id="fuFiltroInfo" class="ui-nota" style="margin:0 0 6px;display:none"></div><div class="ip-lista">${detAg.sort((a, b) => b.em - a.em).map(linhaDet).join('')}</div></div>` : '';
  // ── Por que não agendaram (SoFIA): motivo que a IA dá quando a conversa encerra ──
  // Conta a ÚLTIMA conversa encerrada de cada pessoa no período; quem agendou depois
  // dela, alunas e quem não é cliente ficam de fora.
  let motivosHtml = '';
  if (canalSel === 'todos' || canalSel === 'sofia') {
    const MOTIVOS = [['preco', '💰 Preço / valor'], ['horario', '🕐 Horário não serve'], ['distancia', '📍 Distância / localização'], ['pensando', '🤔 Vai pensar'], ['saude', '🩹 Saúde / liberação médica'], ['sumiu', '👻 Parou de responder'], ['outro', '❔ Outro']];
    let hist = {}; try { hist = sofia.historico() || {}; } catch (_) {}
    const porMot = {}; let nMot = 0, semMot = 0;
    const dm = (ms) => { try { return new Date(ms).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }); } catch (_) { return ''; } };
    for (const k in hist) {
      const ses = (hist[k] && Array.isArray(hist[k].sessoes)) ? hist[k].sessoes : [];
      let alvo = null;
      for (const se of ses) if (se && se.status === 'encerrada' && se.fimEm && dentro(diaDe(se.fimEm)) && (!alvo || se.fimEm > alvo.fimEm)) alvo = se;
      if (!alvo) continue;
      const l8 = last8(k);
      if (temCrm && !cont8[l8]) continue; // excluída de Contatos (ex.: teste)
      const agendouDepois = (agPessoas[l8] || []).some(e => e.em >= (alvo.inicioEm || 0) - 3600e3);
      if (agendouDepois) continue;
      let tagsC = []; try { const r = contatos.acharPorTel(k, contatosMap); tagsC = (r && r.contato && r.contato.tags) || []; } catch (_) {}
      if (tAluna && tagsC.includes(tAluna)) continue; // já é aluna
      const mo = String(alvo.motivo || '');
      if (!mo) { if (alvo.resumoPronto) semMot++; continue; }
      if (mo === 'agendou' || mo === 'aluna' || mo === 'nao_lead') continue;
      const chave = MOTIVOS.some(x => x[0] === mo) ? mo : 'outro';
      (porMot[chave] = porMot[chave] || []).push({ nome: nomeDe(k, inbox[k] || (inbox8[l8] && inbox8[l8].c)), tel: k, resumo: String(alvo.resumo || ''), em: alvo.fimEm });
      nMot++;
    }
    const ord = MOTIVOS.filter(([c]) => porMot[c] && porMot[c].length).sort((x, y) => porMot[y[0]].length - porMot[x[0]].length);
    const barrasMot = ord.map(([c, rot]) => uiBarra({ rot: esc(rot), n: porMot[c].length, max: nMot, cor: 'var(--coral-esc)', attrs: ` onclick="var d=document.getElementById('mot-${c}');if(d){d.open=true;d.scrollIntoView({behavior:'smooth',block:'nearest'});}"` })).join('');
    const listas = ord.map(([c, rot]) => `<details id="mot-${c}" class="mot-det"><summary>${esc(rot)} <span class="quando" style="margin:0">(${porMot[c].length})</span></summary>`
      + porMot[c].sort((a, b) => b.em - a.em).slice(0, 60).map(p => `<div class="mot-p"><a href="${linkContato(p.tel)}"><b>${esc(p.nome)}</b></a> <span class="quando" style="margin:0">${dm(p.em)}</span>${p.resumo ? `<div class="quando" style="margin:2px 0 0">${esc(p.resumo.slice(0, 260))}${p.resumo.length > 260 ? '…' : ''}</div>` : ''}</div>`).join('')
      + (porMot[c].length > 60 ? `<div class="quando">…e mais ${porMot[c].length - 60}.</div>` : '') + '</details>').join('');
    if (!nMot) motivosHtml = `<div class="card fu-mot0"><b>Por que não agendaram</b><span class="quando" style="margin:0">${semMot ? `Nenhuma conversa classificada neste período ainda (${semMot} encerraram antes desta função existir).` : 'Nenhuma conversa encerrada sem agendamento neste período.'}</span></div>`;
    else motivosHtml = `<div class="sec-t">Por que não agendaram <small style="font-weight:600;color:var(--cinza)">(conversas com a SoFIA · ${esc(rotulo)})</small></div>
    <div class="card">
      ${nMot ? barrasMot + `<div style="margin-top:10px">${listas}</div>` : `<div class="vazio">${semMot ? 'Nenhuma conversa classificada neste período ainda.' : 'Sem conversas encerradas sem agendamento neste período.'}</div>`}
      <p class="quando" style="margin:10px 0 0">A SoFIA classifica o motivo quando a conversa encerra (junto do resumo). Conta a última conversa de cada pessoa no período; quem agendou depois, alunas e quem não é cliente (fornecedor, engano) ficam de fora. Clique numa barra para ver as pessoas e o resumo.${semMot ? ` <b>${semMot}</b> conversa(s) do período encerraram antes desta função existir e não têm motivo.` : ''}</p>
      <style>.mot-det{border-top:1px solid var(--linha-soft);padding:6px 0}.mot-det>summary{cursor:pointer;font-weight:700}.mot-p{padding:6px 0 6px 14px;border-bottom:1px dashed var(--linha-soft)}.mot-p a{color:var(--teal-esc);text-decoration:none}.mot-p a:hover{text-decoration:underline}.mot-p:last-child{border-bottom:0}</style>
    </div>`;
  }
  const corpo = `<div class="wrap">
    ${subnavIndicadores('funil')}
    ${uiTopo({
      titulo: 'Funil de agendamentos',
      sub: 'Quem agendou a aula experimental pela SoFIA, pelo Formulário ou pelo Cadastro Express — e quantas fizeram a aula e fecharam contrato.',
      linhas: [segs, segsCanal, uiDatas({ action: '/funil', de: params.de, ate: params.ate, extra: canalSel === 'todos' ? '' : `<input type="hidden" name="canal" value="${canalSel}">`, limpar: custom ? `/funil?per=7${qCanal}` : '' })],
    })}
    <div class="stats">
      ${topo ? `<div class="stat tot"><div class="n">${topo.n}</div><div class="l">${topo.stat} · ${esc(rotulo)}</div></div>
      <div class="stat"><div class="n">${agend}</div><div class="l">agendaram · <b style="color:var(--coral-esc)">${String(conv).replace('.', ',')}%</b> ${topo.de}${fuDelta}</div></div>`
      : `<div class="stat"><div class="n">${agend}</div><div class="l">agendaram · ${esc(rotulo)}${canalSel === 'todos' ? `<br><span style="font-size:.72rem">🤖 ${porCanal.sofia} · 📲 ${porCanal.formulario} · 🏪 ${porCanal.express}${porCanal.manual ? ` · ✍️ ${porCanal.manual} à mão` : ''}${porCanal.outro ? ` · ${porCanal.outro} sem canal` : ''}</span>` : ''}${fuDelta}</div></div>`}
      <div class="stat"><div class="n">${fez}</div><div class="l">fizeram a aula${compTxt ? ' · ' + compTxt : ''}${aguardando ? `<br><span style="font-size:.72rem">${aguardando} ainda ${aguardando === 1 ? 'vai' : 'vão'} fazer</span>` : ''}</div></div>
      <div class="stat ok"><div class="n">${fechou}</div><div class="l">fecharam contrato · ${pct(fechou, fez)} de quem fez</div></div>
    </div>
    <div class="ui-secoes">
    <div class="sec-t">Funil</div>
    <div class="card">
      <div class="fu-2col"><div class="fu-etapas">
      ${topo
        ? (topo.n ? barra(topo.rot, topo.n, topo.n, 'var(--teal-esc)') + barra('Agendaram', agend, topo.n, 'var(--teal)', agend ? 'agendou' : '') + barra('Fizeram a aula', fez, topo.n, '#3f8f8a', fez ? 'fez' : '', compTxt) + barra('Fecharam contrato', fechou, topo.n, 'var(--ok)', fechou ? 'fechou' : '', fez ? `${pct(fechou, fez).replace(/,0%$/, '%')} de quem fez<span class="fu-l">&nbsp;a aula</span>` : '') + barra('Não agendaram', naoAg, topo.n, 'var(--cinza)')
          : `<div class="vazio">${topo.vazio}</div>`)
        : (agend ? barra('Agendaram', agend, agend, 'var(--teal)', 'agendou') + barra('Fizeram a aula', fez, agend, '#3f8f8a', fez ? 'fez' : '', compTxt) + barra('Fecharam contrato', fechou, agend, 'var(--ok)', fechou ? 'fechou' : '', fez ? `${pct(fechou, fez).replace(/,0%$/, '%')} de quem fez<span class="fu-l">&nbsp;a aula</span>` : '')
          : `<div class="vazio">Ninguém agendou ${canalSel === 'todos' ? '' : 'pelo ' + rotSel + ' '}neste período.</div>`)}
      ${agend ? '<p class="quando fu-dica" style="margin:10px 0 0;color:var(--faint)">Passe o mouse numa barra para ver os nomes; clique para filtrar a lista.</p>' : ''}
      </div>${fuSitBox}</div>
      ${(!compCfg.on || !atCfg.on) ? `<p class="quando" style="margin:8px 0 0;color:var(--warn)">⚠️ ${!compCfg.on ? '“Presença da experimental” está desligada (SoFIA → Tags) — sem ela, ninguém sai de “aguardando”. ' : ''}${!atCfg.on ? '“Alunas / Ex-alunas automáticas” está desligado (SoFIA → Tags) — sem ele, o fechamento de contrato não aparece.' : ''}</p>` : ''}
      ${canalSel === 'formulario' && podeVerInd ? `<p style="margin:12px 0 0;text-align:right"><a href="/indicadores?dias=${diasInd}" class="ui-btn sec" style="display:inline-block;white-space:normal;text-align:center">Ver detalhes do formulário (por dia, horários de pico, origens e links) →</a></p>` : ''}
    </div>
    ${motivosHtml}
    ${detalheHtml}
    </div>
    <style>
      #fuPop{position:absolute;z-index:80;display:none;width:340px;max-width:calc(100vw - 16px);max-height:380px;overflow:auto;background:var(--card);border:1px solid var(--linha);border-radius:14px;box-shadow:0 14px 36px -12px rgba(16,24,40,.35);font-size:.84rem}
      #fuPop .fp-t{position:sticky;top:0;z-index:1;display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:11px 14px 9px;background:var(--card);border-bottom:1px solid var(--linha)}
      #fuPop .fp-t b{font-weight:800;color:var(--tinta);font-size:.9rem}
      #fuPop .fp-t span{color:var(--cinza);font-size:.76rem;font-weight:600}
      #fuPop .fp-g{padding:4px 14px 6px}
      #fuPop .fp-g + .fp-g{border-top:1px solid var(--linha-soft)}
      #fuPop .fp-gt{display:flex;justify-content:space-between;align-items:center;margin:6px 0 2px;font-size:.7rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--cinza)}
      #fuPop .fp-gt em{font-style:normal;background:var(--linha-soft);border-radius:999px;padding:1px 8px;color:var(--tinta);letter-spacing:0}
      #fuPop .fp-r{display:flex;align-items:center;gap:8px;padding:5px 0;min-width:0}
      #fuPop .fp-n{flex:1;min-width:0;font-weight:600;color:var(--tinta);text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #fuPop a.fp-n:hover{color:var(--teal-esc);text-decoration:underline}
      #fuPop .ip-pill{font-size:.66rem;padding:1px 7px}
      #fuPop .ip-evo{font-size:.7rem;padding:2px 8px}
      #fuPop .fp-d{padding:8px 14px 10px;border-top:1px solid var(--linha);color:var(--faint);font-size:.74rem}
      /* celular: o nome da etapa vai para cima da barra — a barra usa a largura toda */
      @media(max-width:600px){.fu-l{display:none}}
      @media(hover:none){.fu-dica{display:none}}
      .fu-mot0{display:flex;justify-content:space-between;align-items:baseline;gap:6px 18px;flex-wrap:wrap}
      .fu-2col{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:0 28px;align-items:start}
      .fu-sit{border-left:1px solid var(--linha-soft);padding-left:28px}
      .fu-sit-t{font-weight:700;font-size:.9rem;margin-bottom:10px}
      .fu-sit-bar{display:flex;gap:2px;height:10px;border-radius:99px;overflow:hidden;margin-bottom:10px}
      .fu-sit-l{display:flex;justify-content:space-between;align-items:center;padding:5px 0;font-size:.86rem}
      .fu-sit-l i{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:8px}
      @media(max-width:760px){.fu-2col{grid-template-columns:1fr}.fu-sit{border-left:0;padding-left:0;border-top:1px solid var(--linha-soft);margin-top:14px;padding-top:14px}}
    </style>
    <script>
    var FU_ROT=${JSON.stringify(FU_ROT)};
    var FU_SIT=${JSON.stringify({ fechou: UI_SIT.fechou, fez: UI_SIT.fez, faltou: UI_SIT.faltou, aguardando: UI_SIT.aguardando, semreg: UI_SIT.semreg })};
    var FU_CANAIS=[['sofia','🤖 SoFIA'],['formulario','📲 Formulário'],['express','🏪 Express'],['manual','✍️ Tag posta à mão'],['','Sem canal']];
    var FU_DADOS=${JSON.stringify(FU_DADOS).replace(/</g, '\\u003c')};
    // Passar o mouse numa barra (ou num número do resumo) abre a lista com o nome
    // completo e o link do perfil no EVO; dá para mover o mouse até ela e clicar.
    (function(){
      var pop=document.createElement('div'); pop.id='fuPop'; document.body.appendChild(pop);
      var t=null, esc=function(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); };
      function esconder(){ t=setTimeout(function(){ pop.style.display='none'; },250); }
      function mostrar(el){
        clearTimeout(t);
        var f=el.getAttribute('data-filtro'), l=FU_DADOS[f]||[]; if(!l.length) return;
        // Agrupado por canal; a etiqueta de situação só aparece onde ela varia
        // (em "fecharam", "faltaram" e "aguardando" todas são iguais).
        var comSit=(f==='agendou'||f==='fez'), max=30;
        var linha=function(x){
          var nome=x.c?'<a class="fp-n" href="'+esc(x.c)+'" title="Abrir em Contatos">'+esc(x.n)+'</a>':'<span class="fp-n">'+esc(x.n)+'</span>';
          var sit=comSit&&FU_SIT[x.s]?'<span class="ip-pill ip-'+x.s+'">'+FU_SIT[x.s]+'</span>':'';
          var evo=x.u?'<a class="ip-evo" href="'+esc(x.u)+'" target="_blank" rel="noopener" title="Abrir no EVO">EVO ↗</a>':'';
          return '<div class="fp-r">'+nome+sit+evo+'</div>';
        };
        var grupos=FU_CANAIS.map(function(c){
          var g=l.filter(function(x){ return c[0] ? x.k===c[0] : !(x.k==='sofia'||x.k==='formulario'||x.k==='express'||x.k==='manual'); });
          if(!g.length) return '';
          var vis=g.slice(0,max);
          return '<div class="fp-g"><div class="fp-gt">'+c[1]+'<em>'+g.length+'</em></div>'+vis.map(linha).join('')+(vis.length<g.length?'<div class="fp-r" style="color:var(--faint)">…e mais '+(g.length-vis.length)+' — clique na barra para ver todas</div>':'')+'</div>';
        }).join('');
        pop.innerHTML='<div class="fp-t"><b>'+esc(FU_ROT[f].charAt(0).toUpperCase()+FU_ROT[f].slice(1))+'</b><span>'+l.length+(l.length===1?' pessoa':' pessoas')+'</span></div>'+grupos
          +'<div class="fp-d">Clique no nome para abrir em Contatos · clique na barra para filtrar a lista abaixo.</div>';
        var r=el.getBoundingClientRect(); pop.style.display='block';
        var left=Math.min(r.left+window.scrollX+(el.classList.contains('fu-bar')?150:0), window.scrollX+document.documentElement.clientWidth-pop.offsetWidth-12);
        pop.style.left=Math.max(window.scrollX+8,left)+'px'; pop.style.top=(r.bottom+window.scrollY+4)+'px';
      }
      [].forEach.call(document.querySelectorAll('.fu-pop-alvo'),function(el){ el.addEventListener('mouseenter',function(){ mostrar(el); }); el.addEventListener('mouseleave',esconder); });
      pop.addEventListener('mouseenter',function(){ clearTimeout(t); }); pop.addEventListener('mouseleave',esconder);
    })();
    function fuFiltrar(f){
      var det=document.getElementById('fuDet'); if(!det) return;
      var acc=det.closest('details'); if(acc) acc.open=true;
      var ok={agendou:function(){return true},fez:function(s){return s==='fez'||s==='fechou'},fechou:function(s){return s==='fechou'},faltou:function(s){return s==='faltou'},aguardando:function(s){return s==='aguardando'},semreg:function(s){return s==='semreg'}}[f]||function(){return true};
      var n=0; [].forEach.call(det.querySelectorAll('[data-sit]'),function(r){ var v=!f||ok(r.getAttribute('data-sit')); r.style.display=v?'':'none'; if(v) n++; });
      var exp=document.getElementById('fuExp'); if(exp) exp.style.display=(f&&f!=='agendou')?'none':'';
      var info=document.getElementById('fuFiltroInfo');
      if(f&&f!=='agendou'){ info.style.display='block'; info.innerHTML='Mostrando: <b>'+FU_ROT[f]+'</b> ('+n+') · <a href="#" onclick="fuFiltrar(\\'\\');return false" style="color:inherit;font-weight:700">mostrar todas</a>'; }
      else info.style.display='none';
      (acc||det).scrollIntoView({behavior:'smooth',block:'start'});
    }
    </script>
    <details class="ui-rodape"><summary>ⓘ Como estes números são calculados</summary><p>Conta quem agendou <b>dentro do período</b> (pela data do agendamento), por canal: <b>SoFIA</b> (conversa no WhatsApp), <b>Formulário</b> (link de agendamento) e <b>Cadastro Express</b> (feito pela recepção). Quem agendou e <b>remarcou depois</b> conta nos dois períodos, uma vez em cada. No filtro SoFIA, a base é <b>quem escreveu para a SoFIA no período</b> (não vale mensagem só da SoFIA); no Formulário, as <b>pessoas que abriram o link</b> de agendamento. <b>Fez a aula</b> vem da “Presença da experimental” (lê o EVO e troca a tag); o <b>% de comparecimento</b> é fez ÷ (fez + faltou) — quem ainda vai fazer a aula não entra na conta e <b>fechou contrato</b> = ganhou a tag <b>${esc(tAluna)}</b> (aluna com contrato ativo no EVO).</p></details>
  </div>`;
  return chrome({ tab: 'Funil' }, 'funil', corpo);
}
const { MESES_CURTO, MESES_LONGO, rotuloPeriodo, contratoIgnorado } = ativasDados;
const lerAtivasHist = ativasDados.ler, ativasSerie = ativasDados.serie, ativasPeriodos = ativasDados.periodos, ativasMesAteDia = ativasDados.mesAteDia, ativasEmRenovacao = ativasDados.emRenovacao;

// Lista de alunas de um recorte: ativas num dia (fim de cada mês, ou hoje), ou quem
// entrou / saiu num mês ou período. Filtros no servidor (tipo, mês, contrato, nome)
// e páginas de 50. Usa "pessoas" (intervalos e contratos de cada uma) do run_ativas_foto.py.
const ATIVAS_POR_PAG = 50;
function paginaAtivasLista(params) {
  const h = lerAtivasHist();
  const serie = ativasSerie(h.reconstruido);
  const hojeIso = serie.length ? serie[serie.length - 1].dia : '';
  const iso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '';
  const tipo = ['entraram', 'sairam'].includes(params.tipo) ? params.tipo : 'ativas';
  const meses = serie.length ? ativasPeriodos(serie, 'mes') : [];
  const mesSel = meses.find(m => m.k === params.m);
  let dia = iso(params.dia) && iso(params.dia) <= hojeIso ? params.dia : hojeIso;
  let de = iso(params.de) || '', ate = iso(params.ate) || '';
  if (mesSel) { dia = mesSel.ate; de = mesSel.de; ate = mesSel.ate; }
  else if (tipo !== 'ativas' && (!de || !ate)) { const ult = meses[meses.length - 1]; de = ult ? ult.de : hojeIso; ate = ult ? ult.ate : hojeIso; }
  // qual opção do seletor de mês está valendo
  const mesDoRecorte = tipo === 'ativas'
    ? (dia === hojeIso ? 'hoje' : (meses.find(m => m.ate === dia) || {}).k)
    : (meses.find(m => m.de === de && m.ate === ate) || {}).k;
  const fmtD = (d) => { const p = String(d || '').split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : ''; };
  const maisUm = (d) => new Date(new Date(d + 'T12:00:00Z').getTime() + 86400000).toISOString().slice(0, 10);
  const pessoas = h.pessoas || {};
  const voltarUrl = params.voltar && /^\/ativas(\?|$)/.test(params.voltar) ? params.voltar : '/ativas';
  const voltar = `<a class="ui-btn sec" href="${esc(voltarUrl)}">← Voltar</a>`;
  const nomeMes = (k) => { const m = meses.find(x => x.k === k); return m ? rotuloPeriodo(m, 'mes', true) : ''; };
  const titulo = tipo === 'ativas'
    ? (dia === hojeIso ? 'Alunas ativas hoje' : mesDoRecorte ? `Alunas ativas no fim de ${nomeMes(mesDoRecorte)}` : `Alunas ativas em ${fmtD(dia)}`)
    : `${tipo === 'entraram' ? 'Entraram' : 'Saíram'} ${mesDoRecorte ? 'em ' + nomeMes(mesDoRecorte) : de === ate ? 'em ' + fmtD(de) : `de ${fmtD(de)} a ${fmtD(ate)}`}`;
  const ign = h.ignorados || {};
  const regra = (ign.regra || []).map(r => `<b>${esc(String(r).toUpperCase())}</b>`).join(' ou ');
  const nIgn = Object.values(ign.so_ignorado || {}).reduce((a, b) => a + b, 0);
  const atualHoje = tipo === 'ativas' && dia === hojeIso;
  const notaIgn = regra ? `<p class="quando" style="margin:0">Não contam: contratos ${regra}${atualHoje && nIgn ? ` (${nIgn} pessoa${nIgn === 1 ? '' : 's'} hoje)` : ''} e renovação ainda na fila${atualHoje && ign.so_fila ? ` (${ign.so_fila} hoje)` : ''}.</p>` : '';
  const topo = (linhas) => uiTopo({ titulo, sub: 'Toque no nome para abrir o contato; <b>EVO ↗</b> abre o cadastro.', acoes: voltar, linhas });
  if (!serie.length || !h.pessoas) {
    return chrome({ tab: 'Alunas ativas' }, 'ativas', `<div class="wrap">${subnavIndicadores('ativas')}${topo([])}
      <div class="card"><div class="vazio">A lista de alunas aparece depois da próxima atualização. Volte e clique em <b>Atualizar agora</b>.</div></div></div>`);
  }
  // nome/telefone do CRM pelo id do EVO
  const porEvo = {};
  try { for (const [tel, c] of Object.entries(contatos.carregar() || {})) if (c && c.idEvo) porEvo[String(c.idEvo)] = { nome: c.nome, tel }; } catch (_) {}
  const EVO_LINK = (process.env.EVO_LINK_URL || 'https://evo5.w12app.com.br').replace(/\/+$/, '');
  // contrato que valia numa data (o mais recente que já tinha começado)
  const contratoEm = (p, d) => {
    const cs = (p.cs || []).filter(c => c[0] <= d);
    const vig = cs.filter(c => c[1] >= d);
    const c = (vig.length ? vig : cs)[(vig.length ? vig : cs).length - 1];
    return (c && c[2]) || (atualHoje ? p.c : '') || '';
  };
  const todos = [];
  for (const [id, p] of Object.entries(pessoas)) {
    const iv = p.iv || [];
    if (tipo === 'ativas') {
      const k = iv.findIndex(([a, b]) => a <= dia && dia <= b);
      if (k < 0) continue;
      todos.push({ id, p, data: iv[k][0], nova: k === 0, contrato: atualHoje && p.c ? p.c : contratoEm(p, dia) });
    } else {
      iv.forEach(([a, b], k) => {
        if (tipo === 'entraram' && a >= de && a <= ate) todos.push({ id, p, data: a, nova: k === 0, contrato: contratoEm(p, a) });
        if (tipo === 'sairam' && b < hojeIso && maisUm(b) >= de && maisUm(b) <= ate) todos.push({ id, p, data: b, contrato: contratoEm(p, b) });
      });
    }
  }
  // nome: o completo do EVO > o do CRM > o 1º nome
  const nomeDe = (x) => (x.p.nc && x.p.n) || (porEvo[x.id] && porEvo[x.id].nome) || x.p.n || ('id ' + x.id);
  todos.forEach(x => { x.nome = nomeDe(x); x.c = x.contrato || 'sem contrato'; });
  todos.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const nNome = {}; for (const x of todos) { const k = x.nome.toLowerCase(); nNome[k] = (nNome[k] || 0) + 1; }
  const porContrato = {};
  for (const x of todos) porContrato[x.c] = (porContrato[x.c] || 0) + 1;
  const contrOrd = Object.entries(porContrato).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const cSel = porContrato[params.c] ? params.c : '';
  const normQ = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const q = String(params.q || '').trim().slice(0, 60);
  const lista = todos.filter(x => (!cSel || x.c === cSel) && (!q || normQ(x.nome).includes(normQ(q))));
  const paginas = Math.max(1, Math.ceil(lista.length / ATIVAS_POR_PAG));
  const pag = Math.min(paginas, Math.max(1, parseInt(params.p, 10) || 1));
  const naPag = lista.slice((pag - 1) * ATIVAS_POR_PAG, pag * ATIVAS_POR_PAG);

  // link mantendo o recorte atual
  const base = { tipo, m: mesDoRecorte && mesDoRecorte !== 'hoje' ? mesDoRecorte : '', dia: mesDoRecorte ? '' : (tipo === 'ativas' ? dia : ''), de: !mesDoRecorte && tipo !== 'ativas' ? de : '', ate: !mesDoRecorte && tipo !== 'ativas' ? ate : '', c: cSel, q, voltar: voltarUrl };
  const url = (over) => { const o = Object.assign({}, base, over); return '/ativas/lista?' + Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&'); };

  // ── filtros ──
  const optMes = (tipo === 'ativas' ? [`<option value="hoje"${mesDoRecorte === 'hoje' ? ' selected' : ''}>Hoje</option>`] : [])
    .concat(mesDoRecorte ? [] : [`<option value="" selected>${tipo === 'ativas' ? fmtD(dia) : `${fmtD(de)} a ${fmtD(ate)}`}</option>`])
    .concat(meses.slice().reverse().map(m => `<option value="${m.k}"${m.k === mesDoRecorte ? ' selected' : ''}>${rotuloPeriodo(m, 'mes', true)}${m.k === meses[meses.length - 1].k && tipo === 'ativas' ? ' (até hoje)' : ''}</option>`)).join('');
  const optContr = `<option value="">Todos os contratos (${todos.length})</option>` + contrOrd.map(([c, n]) => `<option value="${esc(c)}"${c === cSel ? ' selected' : ''}>${esc(c)} (${n})</option>`).join('');
  const ocultos = (mesDoRecorte ? '' : (tipo === 'ativas' ? `<input type="hidden" name="dia" value="${dia}">` : `<input type="hidden" name="de" value="${de}"><input type="hidden" name="ate" value="${ate}">`))
    + `<input type="hidden" name="voltar" value="${esc(voltarUrl)}">`;
  const filtros = `<form method="GET" action="/ativas/lista" class="al-filtros">
      <label><span class="ui-lbl">Ver</span><select name="tipo" onchange="this.form.submit()">
        <option value="ativas"${tipo === 'ativas' ? ' selected' : ''}>Alunas ativas</option>
        <option value="entraram"${tipo === 'entraram' ? ' selected' : ''}>Quem entrou</option>
        <option value="sairam"${tipo === 'sairam' ? ' selected' : ''}>Quem saiu</option></select></label>
      <label><span class="ui-lbl">${tipo === 'ativas' ? 'Quando' : 'Mês'}</span><select name="m" onchange="this.form.submit()">${optMes}</select></label>
      <label class="al-f-larg"><span class="ui-lbl">Contrato</span><select name="c" onchange="this.form.submit()">${optContr}</select></label>
      <label class="al-f-larg"><span class="ui-lbl">Nome</span><span class="al-busca"><input type="search" name="q" value="${esc(q)}" placeholder="Buscar pelo nome…"><button class="ui-btn" type="submit">Buscar</button></span></label>
      ${ocultos}
    </form>`;

  // ── resumo ──
  const nTranc = atualHoje ? lista.filter(x => x.p.t).length : 0;
  const nNovas = lista.filter(x => x.nova).length;
  const resumo = `<div class="al-resumo"><span><b>${lista.length}</b> aluna${lista.length === 1 ? '' : 's'}${cSel || q ? ` <span class="quando" style="margin:0">de ${todos.length}</span>` : ''}</span>
      ${nTranc ? `<span>🔒 <b>${nTranc}</b> trancada${nTranc === 1 ? '' : 's'}</span>` : ''}
      ${tipo === 'entraram' ? `<span><b>${nNovas}</b> nova${nNovas === 1 ? '' : 's'}</span><span><b>${lista.length - nNovas}</b> ${lista.length - nNovas === 1 ? 'voltou' : 'voltaram'}</span>` : ''}
      ${cSel || q ? `<a href="${esc(url({ c: '', q: '' }))}" class="ui-btn sec" style="padding:4px 12px">Limpar filtros</a>` : ''}</div>`;

  // ── tabela ──
  const colData = tipo === 'ativas' ? 'Aluna desde' : tipo === 'entraram' ? 'Entrou em' : 'Último dia';
  const linhas = naPag.map(x => {
    const ct = porEvo[x.id];
    const href = ct ? '/sofia?view=contatos&q=' + String(ct.tel).replace(/\D/g, '').slice(-8) : '';
    const tags = [
      atualHoje && x.p.t ? '<span class="ip-pill ip-aguardando">🔒 Trancada</span>' : '',
      tipo === 'entraram' ? (x.nova ? '<span class="ip-pill ip-fechou">Nova</span>' : '<span class="ip-pill ip-aguardando">Voltou</span>') : '',
    ].join('');
    const sub = [
      atualHoje && Array.isArray(x.p.f) ? `⏭️ Renovação na fila a partir de ${fmtD(x.p.f[1])}` : '',
      nNome[x.nome.toLowerCase()] > 1 ? `Cadastro EVO nº ${esc(x.id)}` : '',
    ].filter(Boolean).join(' · ');
    return `<tr>
        <td class="al-nome">${href ? `<a href="${esc(href)}" title="Abrir em Contatos">${esc(x.nome)}</a>` : `<span>${esc(x.nome)}</span>`}${tags}${sub ? `<div class="al-sub">${sub}</div>` : ''}</td>
        <td class="al-contr">${esc(x.contrato || '—')}</td>
        <td class="al-data"><span class="al-rot">${colData} </span>${fmtD(x.data)}</td>
        <td class="al-evo"><a class="ip-evo" href="${esc(`${EVO_LINK}/${config.evo.appBase}/clientes/cadastro/${x.id}//perfil`)}" target="_blank" rel="noopener">EVO ↗</a></td>
      </tr>`;
  }).join('');
  const nums = []; for (let i = 1; i <= paginas; i++) if (i === 1 || i === paginas || Math.abs(i - pag) <= 2) nums.push(i); else if (nums[nums.length - 1] !== '…') nums.push('…');
  const paginacao = paginas > 1 ? `<nav class="al-pag" aria-label="Páginas">
      ${pag > 1 ? `<a class="ui-btn sec" href="${esc(url({ p: pag - 1 }))}">← Anterior</a>` : '<span class="ui-btn sec" aria-disabled="true">← Anterior</span>'}
      <span class="al-nums">${nums.map(n => n === '…' ? '<span class="quando" style="margin:0">…</span>' : n === pag ? `<b aria-current="page">${n}</b>` : `<a href="${esc(url({ p: n }))}">${n}</a>`).join('')}</span>
      ${pag < paginas ? `<a class="ui-btn sec" href="${esc(url({ p: pag + 1 }))}">Próxima →</a>` : '<span class="ui-btn sec" aria-disabled="true">Próxima →</span>'}
    </nav>
    <p class="quando" style="margin:6px 0 0;text-align:center">${(pag - 1) * ATIVAS_POR_PAG + 1}–${Math.min(pag * ATIVAS_POR_PAG, lista.length)} de ${lista.length}</p>` : '';
  const semNome = todos.filter(x => !x.p.nc && !porEvo[x.id]).length;
  const corpo = `<div class="wrap">${subnavIndicadores('ativas')}
    ${topo([filtros, notaIgn].filter(Boolean))}
    <div class="card">
      ${resumo}
      ${lista.length ? `<div><table class="ui-tab al-tab"><thead><tr><th>Aluna</th><th>Contrato</th><th>${colData}</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>${paginacao}`
        : `<div class="vazio">Ninguém ${cSel || q ? 'com esse filtro' : 'neste recorte'}.</div>`}
      ${semNome ? `<p class="quando" style="margin:10px 0 0">${semNome} nome${semNome === 1 ? '' : 's'} ainda só com o 1º nome — o nome completo vem do EVO aos poucos (a cada <b>Atualizar agora</b> e de madrugada).</p>` : ''}
    </div></div>`;
  return chrome({ tab: 'Alunas ativas' }, 'ativas', corpo);
}

// ── Indicadores → Alunas ativas → Resumo mensal no WhatsApp ───────────────────
// Configura o envio automático (resumo-mensal.js, rodado pelo robô), mostra a
// prévia (texto + imagem) e permite mandar agora.
function paginaResumoMensal(params, aviso) {
  const rm = require('./resumo-mensal');
  const cfg = rm.lerCfg();
  const h = lerAtivasHist();
  const meses = ativasPeriodos(ativasSerie(h.reconstruido), 'mes');
  const padrao = rm.mesAnterior(rm.agoraSP().dia.slice(0, 7));
  const mes = meses.some(m => m.k === params.mes) ? params.mes : (meses.some(m => m.k === padrao) ? padrao : (meses.length ? meses[meses.length - 1].k : ''));
  let d = null; try { d = mes ? rm.dadosDoMes(mes, cfg) : null; } catch (e) { console.log('[resumo mensal] prévia falhou:', e.message); }
  const fmtQ = (ms) => { try { return new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
  const proxEnvio = (() => {
    const a = rm.agoraSP(); const [y, m] = a.dia.split('-').map(Number);
    const jaEsteMes = a.d > cfg.dia || (a.d === cfg.dia && a.hora >= cfg.hora) || cfg.enviados[rm.mesAnterior(a.dia.slice(0, 7))];
    const ym = jaEsteMes ? (m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`) : `${y}-${String(m).padStart(2, '0')}`;
    return `dia ${String(cfg.dia).padStart(2, '0')}/${ym.slice(5)}/${ym.slice(0, 4)} às ${cfg.hora} (resumo de ${rm.nomeMes(rm.mesAnterior(ym))})`;
  })();
  const ult = cfg.ultimo;
  const status = !cfg.ativo ? '<div class="ui-nota"><span>Envio automático <b>desligado</b>. Ligue abaixo e salve.</span></div>'
    : !cfg.grupos.length ? '<div class="ui-nota warn"><span>Ligado, mas <b>sem grupo</b> — escreva o nome do grupo abaixo.</span></div>'
    : `<div class="ui-nota ok"><span>✅ Ligado. Próximo envio: <b>${esc(proxEnvio)}</b>, em ${cfg.grupos.map(g => `<b>${esc(g)}</b>`).join(', ')}.</span></div>`;
  const ultHtml = ult ? `<div class="ui-nota ${ult.ok ? '' : 'erro'}"><span>${ult.ok ? '📤' : '⚠️'} Último envio${ult.teste ? ' (manual)' : ''}: ${esc(fmtQ(ult.em))} — resumo de ${esc(rm.nomeMes(ult.mes))}. ${esc(ult.msg || '')}</span></div>` : '';
  const sw = `<label class="envsw rm-sw ${cfg.ativo ? 'on' : 'off'}"><span class="envsw-txt">${cfg.ativo ? 'Ativado' : 'Desligado'}</span>
      <input type="checkbox" name="ativo" value="1"${cfg.ativo ? ' checked' : ''} onchange="var l=this.parentNode;l.className='envsw rm-sw '+(this.checked?'on':'off');l.firstElementChild.textContent=this.checked?'Ativado':'Desligado'">
      <span class="envsw-track"><span class="envsw-thumb"></span></span></label>`;
  const optDia = Array.from({ length: 28 }, (_, i) => i + 1).map(n => `<option value="${n}"${n === cfg.dia ? ' selected' : ''}>dia ${n}</option>`).join('');
  const optMes = meses.slice().reverse().slice(0, 24).map(m => `<option value="${m.k}"${m.k === mes ? ' selected' : ''}>${rm.nomeMes(m.k)}</option>`).join('');
  const corpo = `<div class="wrap">${subnavIndicadores('ativas')}
    ${uiTopo({ titulo: 'Resumos no WhatsApp', sub: 'Resumo do <b>mês</b>: todo mês, no dia e horário escolhidos, o robô manda nos grupos o resumo do mês que fechou: alunas ativas comparadas com o mês anterior (entradas e saídas) e com o mesmo mês do ano anterior — em texto e numa imagem. Usa os números atualizados no dia (leitura das 05:25); se ainda não houver, relê o EVO antes.', acoes: '<a class="ui-btn sec" href="/ativas">← Alunas ativas</a>', linhas: [uiChips('Resumo', [['/ativas/resumo', 'Mensal', true], ['/ativas/resumo?t=semana', 'Semanal', false]]), aviso || '', status, ultHtml].filter(Boolean) })}
    <form method="POST" action="/ativas/resumo/salvar" class="card rm-form">
      <div class="rm-cab"><b>Envio automático</b>${sw}</div>
      <label class="rm-campo"><span class="ui-lbl">Grupo(s) do WhatsApp</span>
        <textarea name="grupos" rows="3" placeholder="Nome do grupo, exatamente como aparece no WhatsApp (um por linha)">${esc(cfg.grupos.join('\n'))}</textarea>
        <small class="quando" style="margin:0">Até 5 grupos, um por linha. O WhatsApp do robô precisa estar no grupo.</small></label>
      <div class="rm-linha">
        <label class="rm-campo"><span class="ui-lbl">Dia do mês</span><select name="dia">${optDia}</select></label>
        <label class="rm-campo"><span class="ui-lbl">Horário</span><input type="time" name="hora" value="${esc(cfg.hora)}"></label>
      </div>
      <label class="chk"><input type="checkbox" name="experimentais" value="1"${cfg.experimentais ? ' checked' : ''}> <span>Incluir as <b>aulas experimentais</b> do mês (vieram, fecharam e conversão)</span></label>
      <label class="chk"><input type="checkbox" name="nomesSaida" value="1"${cfg.nomesSaida ? ' checked' : ''}> <span>Incluir os <b>nomes de quem saiu</b> (para a equipe tentar recuperar) — atenção a quem está no grupo</span></label>
      <div class="rm-btns"><button class="ui-btn" type="submit">Salvar</button></div>
    </form>
    <div class="sec-t">Prévia</div>
    <div class="card">
      <form method="GET" action="/ativas/resumo" class="ui-linha" style="margin:0 0 12px"><span class="ui-lbl">Mês</span><select name="mes" onchange="this.form.submit()" style="width:auto">${optMes}</select>
        <span class="quando" style="margin:0">Salve antes de ver a prévia, se mudou as opções.</span></form>
      ${d ? `<div class="rm-prev">
        <div class="rm-img"><iframe src="/ativas/resumo/imagem?mes=${esc(mes)}" title="Imagem do resumo" loading="lazy" scrolling="no"></iframe></div>
        <pre class="rm-txt">${esc(rm.texto(d))}</pre>
      </div>
      <form method="POST" action="/ativas/resumo/enviar" class="ui-linha" style="margin:14px 0 0" onsubmit="return confirm('Enviar agora o resumo de ${esc(rm.nomeMes(mes))} em: ${esc(cfg.grupos.join(', ') || '(nenhum grupo)')}?')">
        <input type="hidden" name="mes" value="${esc(mes)}">
        <button class="ui-btn" type="submit"${cfg.grupos.length ? '' : ' disabled title="Escreva o nome do grupo e salve"'}>📤 Enviar agora nos grupos</button>
        <span class="quando" style="margin:0">O robô gera a imagem e envia em cerca de 1 minuto (se os números ainda não foram atualizados hoje, relê o EVO antes: mais 1–3 min). Não muda o envio automático.</span>
      </form>` : '<div class="vazio">Ainda sem histórico de alunas ativas. Em <b>Alunas ativas</b>, clique em <b>Atualizar agora</b>.</div>'}
    </div>
    <script>(function(){ function ajusta(){ document.querySelectorAll('.rm-img').forEach(function(c){ c.style.setProperty('--rm-esc', (c.clientWidth/1080).toFixed(4)); }); } ajusta(); window.addEventListener('resize', ajusta); })();</script>
    <p class="ui-rodape">O texto vai como <b>legenda da imagem</b> (uma mensagem só); se a lista de quem saiu deixar o texto longo demais para legenda, ela vai numa 2ª mensagem. No texto aparecem em <b>negrito</b> os trechos entre *asteriscos* (formato do WhatsApp). Se o robô estiver desligado no horário, ele envia quando voltar (até 3 dias depois). Se falhar (ex.: nome do grupo errado), tenta de novo em 1 hora, até 4 vezes.</p>
  </div>`;
  return chrome({ tab: 'Resumo mensal' }, 'ativas', corpo);
}

// ── … → Resumos no WhatsApp → Semanal ────────────────────────────────────────
// Resumo da semana no grupo da equipe (resumo-semanal.js). Liga/desliga e
// dias/horário são os do job resumoSemana (os mesmos de WhatsApp → Outros envios).
function paginaResumoSemanal(params, aviso) {
  const rs = require('./resumo-semanal');
  const rmx = require('./resumo-mensal');
  const cfg = rs.lerCfg();
  const ontem = rmx.somaDias(rmx.agoraSP().dia, -1);
  const semanas = Array.from({ length: 8 }, (_, i) => rmx.somaDias(ontem, -7 * i));
  const ate = semanas.includes(params.ate) ? params.ate : ontem;
  let d = null; try { d = rs.dadosDaSemana(ate, cfg); } catch (e) { console.log('[resumo semanal] prévia falhou:', e.message); }
  const fmtQ = (ms) => { try { return new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
  const diasTxt = (cfg.dias || []).map(x => rs.DIAS_LONGO[x]).join(', ').replace(/, ([^,]+)$/, ' e $1');
  const ult = cfg.ultimo;
  const status = !cfg.ativo ? '<div class="ui-nota"><span>Envio automático <b>desligado</b>. Ligue abaixo e salve.</span></div>'
    : !cfg.grupos.length ? '<div class="ui-nota warn"><span>Ligado, mas <b>sem grupo</b> — escreva o nome do grupo abaixo.</span></div>'
    : `<div class="ui-nota ok"><span>✅ Ligado: envia <b>${esc(diasTxt)}</b> às <b>${esc(cfg.hora)}</b> (semana = 7 dias até a véspera), em ${cfg.grupos.map(g => `<b>${esc(g)}</b>`).join(', ')}.</span></div>`;
  const ultHtml = ult ? `<div class="ui-nota ${ult.ok ? '' : 'erro'}"><span>${ult.ok ? '📤' : '⚠️'} Último envio${ult.teste ? ' (manual)' : ''}: ${esc(fmtQ(ult.em))}. ${esc(ult.msg || '')}</span></div>` : '';
  const sw = `<label class="envsw rm-sw ${cfg.ativo ? 'on' : 'off'}"><span class="envsw-txt">${cfg.ativo ? 'Ativado' : 'Desligado'}</span>
      <input type="checkbox" name="ativo" value="1"${cfg.ativo ? ' checked' : ''} onchange="var l=this.parentNode;l.className='envsw rm-sw '+(this.checked?'on':'off');l.firstElementChild.textContent=this.checked?'Ativado':'Desligado'">
      <span class="envsw-track"><span class="envsw-thumb"></span></span></label>`;
  const chkDia = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((n, i) => `<label class="rm-dia"><input type="checkbox" name="dias" value="${i}"${(cfg.dias || []).includes(i) ? ' checked' : ''}><span>${n}</span></label>`).join('');
  const fmtD = (x) => { const p = String(x).split('-'); return `${p[2]}/${p[1]}`; };
  const optSem = semanas.map(s => `<option value="${s}"${s === ate ? ' selected' : ''}>${fmtD(rmx.somaDias(s, -6))} a ${fmtD(s)}${s === ontem ? ' (a mais recente)' : ''}</option>`).join('');
  const corpo = `<div class="wrap">${subnavIndicadores('ativas')}
    ${uiTopo({ titulo: 'Resumos no WhatsApp', sub: 'Resumo da <b>semana</b> no grupo da equipe: agendamentos por canal, aulas experimentais (vieram, faltaram, fecharam), por professora, alunas ativas e quem veio e ainda não fechou — em texto (como legenda) e numa imagem. Não abre mais o EVO no navegador: usa o que o robô já leu.', acoes: '<a class="ui-btn sec" href="/ativas">← Alunas ativas</a>',
      linhas: [uiChips('Resumo', [['/ativas/resumo', 'Mensal', false], ['/ativas/resumo?t=semana', 'Semanal', true]]), aviso || '', status, ultHtml].filter(Boolean) })}
    <form method="POST" action="/ativas/resumo/semana/salvar" class="card rm-form">
      <div class="rm-cab"><b>Envio automático</b>${sw}</div>
      <label class="rm-campo"><span class="ui-lbl">Grupo(s) do WhatsApp</span>
        <textarea name="grupos" rows="2" placeholder="Nome do grupo, exatamente como aparece no WhatsApp (um por linha)">${esc(cfg.grupos.join('\n'))}</textarea></label>
      <div class="rm-campo"><span class="ui-lbl">Dias</span><div class="rm-dias">${chkDia}</div></div>
      <label class="rm-campo" style="max-width:220px"><span class="ui-lbl">Horário</span><input type="time" name="hora" value="${esc(cfg.hora)}"></label>
      <label class="chk"><input type="checkbox" name="porProfessora" value="1"${cfg.porProfessora ? ' checked' : ''}> <span>Incluir <b>por professora</b> (quantas fecharam de quem veio)</span></label>
      <label class="chk"><input type="checkbox" name="ativas" value="1"${cfg.ativas ? ' checked' : ''}> <span>Incluir <b>alunas ativas</b> (entradas e saídas na semana × semana anterior)</span></label>
      <label class="chk"><input type="checkbox" name="pendentes" value="1"${cfg.pendentes ? ' checked' : ''}> <span>Incluir <b>quem veio e ainda não fechou</b> (nomes, para a recepção ligar)</span></label>
      <div class="rm-btns"><button class="ui-btn" type="submit">Salvar</button></div>
      <p class="quando" style="margin:0">Liga/desliga e dias/horário são os mesmos de <b>WhatsApp → Outros envios → Resumo da semana</b>. Mudanças valem sem reiniciar o robô.</p>
    </form>
    <div class="sec-t">Prévia</div>
    <div class="card">
      <form method="GET" action="/ativas/resumo" class="ui-linha" style="margin:0 0 12px"><input type="hidden" name="t" value="semana"><span class="ui-lbl">Semana</span><select name="ate" onchange="this.form.submit()" style="width:auto">${optSem}</select>
        <span class="quando" style="margin:0">Salve antes de ver a prévia, se mudou as opções.</span></form>
      ${d && !d.vazio ? `<div class="rm-prev">
        <div class="rm-img"><iframe src="/ativas/resumo/imagem-semana?ate=${esc(ate)}" title="Imagem do resumo da semana" loading="lazy" scrolling="no"></iframe></div>
        <pre class="rm-txt">${esc(rs.texto(d))}</pre>
      </div>
      <form method="POST" action="/ativas/resumo/semana/enviar" class="ui-linha" style="margin:14px 0 0" onsubmit="return confirm('Enviar agora o resumo da semana em: ${esc(cfg.grupos.join(', ') || '(nenhum grupo)')}?')">
        <input type="hidden" name="ate" value="${esc(ate)}">
        <button class="ui-btn" type="submit"${cfg.grupos.length ? '' : ' disabled title="Escreva o nome do grupo e salve"'}>📤 Enviar agora nos grupos</button>
        <span class="quando" style="margin:0">Chega em cerca de 1 minuto. Não muda o envio automático.</span>
      </form>` : '<div class="vazio">Nenhum agendamento nem aula experimental nesta semana — nada a enviar.</div>'}
    </div>
    <script>(function(){ function ajusta(){ document.querySelectorAll('.rm-img').forEach(function(c){ c.style.setProperty('--rm-esc', (c.clientWidth/1080).toFixed(4)); }); } ajusta(); window.addEventListener('resize', ajusta); })();</script>
    <p class="ui-rodape">A <b>semana</b> são os 7 dias que terminam na véspera do envio (a presença do dia ainda não foi lida no EVO). <b>Agendaram</b> = agendamentos feitos na semana (SoFIA, Formulário, Express), como no Funil; <b>aulas</b> = experimentais com data na semana, com a regra da tela Professoras. O texto vai como legenda da imagem; se a lista de quem não fechou for longa, ela vai numa 2ª mensagem. Semana sem nenhum agendamento nem aula não é enviada.</p>
  </div>`;
  return chrome({ tab: 'Resumo da semana' }, 'ativas', corpo);
}

function paginaAtivas(params) {
  params = params || {};
  const h = lerAtivasHist();
  const serie = ativasSerie(h.reconstruido);
  const vis = params.vis === 'semana' ? 'semana' : 'mes';
  const opcoesRange = vis === 'mes' ? [['12', '12 meses'], ['24', '24 meses'], ['0', 'Tudo']] : [['13', '3 meses'], ['26', '6 meses'], ['52', '1 ano']];
  const range = opcoesRange.some(([v]) => v === params.r) ? params.r : opcoesRange[0][0];
  const fmtN = (n) => String(n);
  const fmtPct = (v) => v == null || !isFinite(v) ? '—' : String(Math.round(v * 10) / 10).replace('.', ',') + '%';
  const sinal = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n);
  const ultimo = h.ultimo && h.ultimo.dia;
  const fotoHoje = ultimo && h.dias && h.dias[ultimo];
  const btnAtualizar = `<form method="POST" action="/ativas/atualizar" style="margin:0"><button class="ui-btn sec" type="submit"${E._ativasGerando ? ' disabled' : ''}>${E._ativasGerando ? '⏳ Calculando…' : '🔄 Atualizar agora'}</button></form>`;
  const avisoCalc = E._ativasGerando ? '<div class="ui-nota">⏳ Calculando no EVO… os números ficam prontos em ~1 minuto; os nomes completos, em até 3. Atualize a página (F5).</div>'
    : (E._ativasUltimo && !E._ativasUltimo.ok && Date.now() - E._ativasUltimo.fim < 6 * 3600e3) ? `<div class="ui-nota erro">⚠️ O último cálculo falhou: ${esc(E._ativasUltimo.msg)}</div>` : '';
  const topoBase = (linhas) => uiTopo({
    titulo: 'Alunas ativas',
    sub: 'Quantas alunas têm contrato vigente — <b>trancada conta como ativa</b> — mês a mês ou semana a semana, quem entrou, quem saiu e a comparação com o mesmo período do ano anterior.',
    acoes: `<div class="ui-acoes"><a class="ui-btn sec" href="/ativas/resumo">📤 Resumos no WhatsApp</a>${btnAtualizar}</div>`, linhas: (linhas || []).concat(avisoCalc ? [avisoCalc] : []),
  });
  if (!serie.length) {
    return chrome({ tab: 'Alunas ativas' }, 'ativas', `<div class="wrap">${subnavIndicadores('ativas')}${topoBase([])}
      <div class="card"><div class="vazio">${E._ativasGerando ? 'Calculando o histórico no EVO… atualize a página em 1 minuto.' : 'Ainda sem histórico. Clique em <b>Atualizar agora</b> (leva de 1 a 3 minutos) ou espere a atualização das 05:25.'}</div></div></div>`);
  }

  const periodos = ativasPeriodos(serie, vis);
  const n = range === '0' ? periodos.length : Math.min(periodos.length, parseInt(range, 10));
  const vistos = periodos.slice(-n);
  const atual = periodos[periodos.length - 1];
  const hoje = serie[serie.length - 1];

  // ── comparação entre dois meses ──
  const meses = ativasPeriodos(serie, 'mes');
  const okMes = (k) => meses.some(m => m.k === k);
  const mA = okMes(params.a) ? params.a : meses[meses.length - 1].k;
  const anoAnt = (+mA.slice(0, 4) - 1) + mA.slice(4);
  const mB = okMes(params.b) ? params.b : (okMes(anoAnt) ? anoAnt : meses[0].k);
  const PA = meses.find(m => m.k === mA), PB = meses.find(m => m.k === mB);
  const diaria = (k) => { const v = Array(31).fill(null); for (const p of serie) if (p.dia.slice(0, 7) === k) v[+p.dia.slice(8) - 1] = p.a; return v; };
  const optsMes = (sel) => meses.slice().reverse().map(m => `<option value="${m.k}"${m.k === sel ? ' selected' : ''}>${rotuloPeriodo(m, 'mes', true)}</option>`).join('');
  const taxa = (p) => p.ini ? p.s * 100 / p.ini : null;
  const tile = (rot, va, vb, fmt, menorMelhor) => {
    const d = (va == null || vb == null) ? null : va - vb;
    const bom = d == null || d === 0 ? null : (menorMelhor ? d < 0 : d > 0);
    return `<div class="stat"><div class="l" style="margin:0 0 6px">${rot}</div><div class="n" style="color:var(--tinta)">${fmt(va)}</div>
      <div class="l">${rotB}: <b>${fmt(vb)}</b>${d == null ? '' : ` · <b style="color:${bom == null ? 'var(--cinza)' : bom ? 'var(--ok)' : 'var(--erro)'}">${fmt === fmtPct ? (d > 0 ? '+' : '') + String(Math.round(d * 10) / 10).replace('.', ',') + ' p.p.' : sinal(d)}</b>`}</div></div>`;
  };
  const mesAtual = mA === meses[meses.length - 1].k;
  // Comparação justa: se um dos dois é o mês em andamento, os dois contam só do
  // dia 1 até o dia de hoje (mês pela metade × mês cheio fazia o atual parecer
  // melhor em saídas e pior em entradas do que realmente está).
  const ultK = meses[meses.length - 1].k;
  const diaCorte = (mA !== mB && (mA === ultK || mB === ultK)) ? +hoje.dia.slice(8) : 0;
  const CA = diaCorte ? (ativasMesAteDia(serie, mA, diaCorte) || PA) : PA;
  const CB = diaCorte ? (ativasMesAteDia(serie, mB, diaCorte) || PB) : PB;
  const rotB = esc(rotuloPeriodo(PB, 'mes', true)) + (diaCorte ? ` até dia ${+CB.ate.slice(8)}` : '');
  // Saídas ainda dentro da tolerância de renovação (podem deixar de ser saída).
  const tolRen = (h.reconstruido && h.reconstruido.tolerancia) || 7;
  const emRen = ativasEmRenovacao(h.pessoas, hoje.dia, tolRen);
  const emRenDe = (p) => emRen.filter(x => x.saiu >= p.de && x.saiu <= p.ate).length;
  const renAtual = emRenDe(atual);
  // ── Retenção: por que saíram e quanto tempo ficam (pelos contratos de cada uma) ──
  const motivos = ativasDados.motivosSaida(h.pessoas, hoje.dia, tolRen);
  const perm = ativasDados.permanencia(h.pessoas, hoje.dia, 12, tolRen);
  const safras = ativasDados.safras(h.pessoas, hoje.dia, 15);
  const mesesMot = meses.slice(-12).reverse().filter(m => motivos[m.k]);
  const totMot = mesesMot.reduce((a, m) => ({ n: a.n + motivos[m.k].naoRenovou, r: a.r + motivos[m.k].rescindiu }), { n: 0, r: 0 });
  const linhasMot = mesesMot.map(m => { const x = motivos[m.k], t = x.naoRenovou + x.rescindiu; return `<tr>
      <td><b>${esc(rotuloPeriodo(m, 'mes', true))}</b></td>
      <td class="num">${t}</td>
      <td class="num">${x.naoRenovou}</td>
      <td class="num">${x.rescindiu}</td>
      <td><div class="al-tx"><span class="al-tx-b"><i style="width:${t ? Math.round(x.rescindiu * 100 / t) : 0}%"></i></span><span>${t ? fmtPct(x.rescindiu * 100 / t) : '—'}</span></div></td>
    </tr>`; }).join('');
  const celSafra = (v, n) => v == null ? '<td class="num" style="color:var(--faint)">—</td>'
    : `<td class="num"><span class="al-saf" style="background:rgba(0,145,138,${(0.08 + 0.5 * (n ? v / n : 0)).toFixed(2)})"><b>${n ? Math.round(v * 100 / n) : 0}%</b> <small>${v}</small></span></td>`;
  const linhasSaf = safras.map(x => `<tr><td><b>${esc(rotuloPeriodo(x, 'mes', true))}</b></td><td class="num">${x.n}</td>${celSafra(x.r3, x.n)}${celSafra(x.r6, x.n)}${celSafra(x.r12, x.n)}</tr>`).join('');
  const fmtMeses = (v) => v == null ? '—' : (v >= 24 ? String(Math.round(v / 1.2) / 10).replace('.', ',') + ' anos' : String(v).replace('.', ',') + (v === 1 ? ' mês' : ' meses'));
  const retencaoHtml = (h.pessoas && Object.keys(h.pessoas).length) ? `
    <div class="sec-t" data-fechado>Retenção <small style="font-weight:600;color:var(--cinza)">(por que saíram e quanto tempo ficam)</small></div>
    <div class="card">
      <h4 class="al-sub">Por que saíram <small>não renovou × cancelou antes do fim</small></h4>
      ${linhasMot ? `<div class="stats" style="margin:0 0 12px">
        <div class="stat"><div class="n">${totMot.n}</div><div class="l">não renovaram em 12 meses${infoI('O contrato <b>chegou ao fim</b> e ela não fez outro em até ' + tolRen + ' dias.')}</div></div>
        <div class="stat"><div class="n">${totMot.r}</div><div class="l">cancelaram antes do fim em 12 meses${infoI('<b>Rescisão</b>: o contrato foi cancelado no EVO antes da data de término.')}</div></div>
        <div class="stat"><div class="n">${fmtMeses(perm.medianaSaidas)}</div><div class="l">ficou quem saiu${infoI('Tempo <b>mediano</b> como aluna de quem saiu nos últimos 12 meses (' + perm.saidas + ' saídas): metade ficou mais, metade ficou menos.')}</div></div>
        <div class="stat"><div class="n">${fmtMeses(perm.medianaAtivas)}</div><div class="l">de casa têm as ativas${infoI('Tempo <b>mediano</b> desde que as ' + perm.ativas + ' ativas de hoje começaram (ou voltaram).')}</div></div>
      </div>
      <table class="ui-tab"><thead><tr><th>Mês</th><th class="num">Saíram</th><th class="num">Não renovou</th><th class="num">Cancelou</th><th>% cancelou</th></tr></thead><tbody>${linhasMot}</tbody></table>
      <p class="quando" style="margin:10px 0 0">Conta só as saídas já definitivas (fora dos ${tolRen} dias de tolerância) — por isso o mês em andamento pode mostrar menos que o “saíram” do topo.</p>`
      : '<div class="vazio">Sem saídas registradas nos últimos meses.</div>'}
      <h4 class="al-sub" style="margin-top:22px">Permanência por safra <small>de quem começou em cada mês, quantas continuavam</small></h4>
      ${linhasSaf ? `<table class="ui-tab"><thead><tr><th>Começaram em</th><th class="num">Alunas novas${infoI('Quem fez o <b>primeiro contrato</b> naquele mês.')}</th><th class="num">Ativas após 3 meses</th><th class="num">Após 6 meses</th><th class="num">Após 12 meses</th></tr></thead><tbody>${linhasSaf}</tbody></table>
      <p class="quando" style="margin:10px 0 0">“—” = a safra ainda não completou esse tempo. Quem saiu e voltou conta como ativa no dia medido. Safra pequena oscila muito: olhe o número ao lado do %.</p>`
      : '<div class="vazio">Ainda sem alunas novas no histórico para montar as safras.</div>'}
    </div>` : '';
  const voltarQ = encodeURIComponent(`/ativas?vis=${vis}&r=${range}`);
  const lnk = (q, html, titulo) => `<a href="/ativas/lista?${q}&voltar=${voltarQ}" title="${esc(titulo || 'Ver as alunas')}" class="al-lnk">${html}</a>`;
  const qPer = (tipo, p) => `tipo=${tipo}&de=${p.de}&ate=${p.ate}`;

  const TAXA_ALTA = 15; // % de saída a partir do qual a linha ganha destaque
  const linhasTab = vistos.slice().reverse().map(p => { const tx = taxa(p); return `<tr>
      <td>${lnk(vis === 'mes' ? `tipo=ativas&m=${p.k}` : `tipo=ativas&dia=${p.ate}`, `<b>${esc(rotuloPeriodo(p, vis, true))}</b>`, 'Ver as alunas ativas')}${p === atual ? ' <span class="quando" style="margin:0">(até hoje)</span>' : ''}</td>
      <td class="num so-pc" style="color:var(--cinza)">${p.ini}</td>
      <td class="num">${p.e ? lnk(qPer('entraram', p), `+${p.e}`, 'Ver quem entrou') : '+0'}</td>
      <td class="quando so-pc" style="margin:0;white-space:nowrap">${p.n} nova${p.n === 1 ? '' : 's'} · ${p.e - p.n} ${p.e - p.n === 1 ? 'voltou' : 'voltaram'}</td>
      <td class="num">${p.s ? lnk(qPer('sairam', p), `−${p.s}`, 'Ver quem saiu') : '−0'}${p === atual && renAtual ? `<div class="quando" style="margin:0;font-size:.7rem;white-space:nowrap">${renAtual} em renovação</div>` : ''}</td>
      <td class="num">${lnk(`tipo=ativas&dia=${p.ate}`, `<b>${p.fim}</b>`, 'Ver as alunas ativas neste dia')}</td>
      <td class="num"><b style="color:${p.fim > p.ini ? 'var(--ok)' : p.fim < p.ini ? 'var(--erro)' : 'var(--cinza)'}">${sinal(p.fim - p.ini)}</b></td>
      <td class="so-pc"><div class="al-tx${tx != null && tx >= TAXA_ALTA ? ' alta' : ''}"><span class="al-tx-b"><i style="width:${Math.min(100, (tx || 0) * 4)}%"></i></span><span>${fmtPct(tx)}</span></div></td>
    </tr>`; }).join('');

  const dadosEvol = { rotulos: vistos.map(p => rotuloPeriodo(p, vis, false)), longos: vistos.map(p => rotuloPeriodo(p, vis, true) + (p === atual ? ' (até hoje)' : '')),
    series: [{ nome: 'Ativas', cor: '#00918a', valores: vistos.map(p => p.fim) }],
    extra: vistos.map(p => `+${p.e} entraram · −${p.s} saíram`), area: true };
  const dadosComp = { rotulos: Array.from({ length: 31 }, (_, i) => String(i + 1)), longos: Array.from({ length: 31 }, (_, i) => 'dia ' + (i + 1)),
    series: [{ nome: rotuloPeriodo(PA, 'mes', true), cor: '#00918a', valores: diaria(mA) }, { nome: rotuloPeriodo(PB, 'mes', true), cor: '#c2660f', valores: diaria(mB) }] };
  const js = (o) => JSON.stringify(o).replace(/</g, '\\u003c');

  // 🔎 Conferência com a tag "0. Aluna" (conferencia-tag-aluna.js; só lê)
  let tagAl = '0. Aluna'; try { tagAl = String(autoTagAlunas.ler().tagAluna || tagAl).trim(); } catch (_) {}
  let conf = { pronta: false }; try { conf = require('./conferencia-tag-aluna').conferir({ hist: h, mapa: contatos.carregar(), tagAluna: tagAl }); } catch (_) {}
  const confLista = (id, itens, comTel) => uiTabela({ id, busca: 'Buscar nome', porPagina: 10, vazio: 'Ninguém.', colunas: [
    { chave: 'nome', titulo: 'Nome', celular: 'titulo', info: comTel ? 'Nome do contato no CRM.' : 'Nome da aluna no EVO.' },
    ...(comTel ? [{ chave: 'tel', titulo: 'Telefone', info: 'Telefone do contato no CRM (é por ele que a tag é dada).' }] : []),
    { chave: 'motivo', titulo: 'Motivo provável', ordenar: false, info: 'Por que ela está num e não no outro, pelo que o sistema sabe (contrato, telefone, data).' },
  ], linhas: itens.map(x => ({ nome: x.nome, tel: comTel ? fmtTel(x.tel) : '', motivo: x.motivo })) });
  // Quadro próprio (fora das seções recolhíveis): com 5+ seções a tela vira "índice" no celular.
  const confHtml = !conf.pronta ? '' : `<details class="card cf-det" id="conf-tag"><summary class="cf-sum">🔎 Conferência com a tag “${esc(tagAl)}” <small style="font-weight:600;color:var(--cinza)">(${conf.soTag.length + conf.soRelatorio.length ? conf.soTag.length + conf.soRelatorio.length + ' diferença(s)' : 'batem'})</small></summary>
    <div style="margin-top:8px">
      <p class="quando" style="margin:0 0 8px">Relatório: <b>${conf.relatorio}</b> aluna(s) ativa(s)${conf.dia ? ` (leitura de ${esc(conf.dia.split('-').reverse().join('/'))})` : ''} · Tag “${esc(tagAl)}”: <b>${conf.tag}</b> contato(s).${infoI('Os dois são contados de jeitos diferentes. O <b>relatório</b> conta <b>pessoas</b> pelos contratos do EVO e não conta VIP nem Circuito. A <b>tag</b> vem da segmentação de alunas ativas do EVO (lida às 03:30), conta <b>contatos</b> do CRM pelo telefone, mantém VIP e tira quem é só de Circuito. Aqui aparece quem está num e não no outro, com o motivo provável — só leitura, não muda nada.')}</p>
      ${conf.soTag.length + conf.soRelatorio.length === 0 ? '<p style="margin:0">✅ As duas listas batem.</p>' : `
      <h3 class="cf-t">Com a tag e fora do relatório (${conf.soTag.length})</h3>
      ${confLista('cfSoTag', conf.soTag, true)}
      <h3 class="cf-t">No relatório e sem a tag (${conf.soRelatorio.length})</h3>
      ${confLista('cfSoRel', conf.soRelatorio, false)}`}
    </div></details>`;
  const corpo = `<div class="wrap">
    ${subnavIndicadores('ativas')}
    ${topoBase([
      uiChips('Ver por', [['/ativas?vis=mes', 'Mês', vis === 'mes'], ['/ativas?vis=semana', 'Semana', vis === 'semana']]),
      uiChips('Período', opcoesRange.map(([v, l]) => [`/ativas?vis=${vis}&r=${v}`, l, range === v])),
    ])}
    <div class="stats">
      <a class="stat tot stat-link" href="/ativas/lista?voltar=${voltarQ}"><div class="n">${hoje.a}</div><div class="l">alunas ativas hoje${fotoHoje && fotoHoje.trancadas ? ` · ${fotoHoje.trancadas} trancada${fotoHoje.trancadas === 1 ? '' : 's'}` : ''} · <u>ver lista</u></div></a>
      <a class="stat stat-link" href="/ativas/lista?${qPer('entraram', atual)}&voltar=${voltarQ}"><div class="n">+${atual.e}</div><div class="l">entraram ${vis === 'mes' ? 'neste mês' : 'nesta semana'} · <u>ver</u></div></a>
      <a class="stat stat-link" href="/ativas/lista?${qPer('sairam', atual)}&voltar=${voltarQ}"><div class="n">−${atual.s}</div><div class="l">saíram ${vis === 'mes' ? 'neste mês' : 'nesta semana'} · <u>ver</u>${renAtual ? `<br><span style="font-size:.72rem" title="O contrato venceu há até ${tolRen} dias. Se renovarem nesse prazo, deixam de contar como saída.">${renAtual} ainda ${renAtual === 1 ? 'pode' : 'podem'} renovar</span>` : ''}</div></a>
      <div class="stat ${hoje.a - atual.ini >= 0 ? 'ok' : 'err alerta'}"><div class="n">${sinal(hoje.a - atual.ini)}</div><div class="l">saldo ${vis === 'mes' ? 'do mês' : 'da semana'}</div></div>
    </div>
    <div class="ui-secoes">
    <div class="sec-t">Evolução <small style="font-weight:600;color:var(--cinza)">(alunas ativas no fim de cada ${vis === 'mes' ? 'mês' : 'semana'})</small></div>
    <div class="card"><div class="ui-graf" data-graf="evol"></div></div>
    <div class="sec-t">${vis === 'mes' ? 'Mês a mês' : 'Semana a semana'}</div>
    <div class="card">
      <table class="ui-tab"><thead><tr><th>${vis === 'mes' ? 'Mês' : 'Semana de'}</th><th class="num so-pc">Início${infoI('Alunas ativas quando o período <b>começou</b> (o fechamento do período anterior).')}</th><th class="num">Entraram${infoI('Contratos que <b>começaram</b> no período: alunas novas + as que <b>voltaram</b> depois de sair.')}</th><th class="so-pc"></th><th class="num">Saíram${infoI('Alunas que <b>perderam o contrato ativo</b> no período (venceu sem renovar ou cancelou).')}</th><th class="num">Fim${infoI('Alunas ativas no <b>último dia</b> do período (no período atual, hoje).')}</th><th class="num">Variação${infoI('<b>Fim − Início</b>: quanto a base cresceu ou encolheu.')}</th><th class="so-pc">Taxa de saída${infoI('<b>Saíram ÷ Início</b>: de cada 100 alunas que havia no começo, quantas saíram.')}</th></tr></thead><tbody>${linhasTab}</tbody></table>
    </div>
    ${retencaoHtml}
    <div class="sec-t" data-fechado>Comparar dois meses</div>
    <div class="card">
      <form method="GET" action="/ativas" class="ui-linha" style="margin:0 0 6px">
        <input type="hidden" name="vis" value="${vis}"><input type="hidden" name="r" value="${range}">
        <select name="a" onchange="this.form.submit()" aria-label="Mês" style="width:auto">${optsMes(mA)}</select>
        <span class="quando" style="margin:0">comparado com</span>
        <select name="b" onchange="this.form.submit()" aria-label="Mês de comparação" style="width:auto">${optsMes(mB)}</select>
      </form>
      ${diaCorte ? `<div class="ui-nota" style="margin:8px 0 0"><span>⚖️ <b>${esc(rotuloPeriodo(meses[meses.length - 1], 'mes', true))} ainda não fechou</b>: os dois meses contam só do <b>dia 1 ao dia ${diaCorte}</b>, para a comparação ser justa.</span></div>` : ''}
      <div class="stats" style="margin:10px 0">
        ${tile(diaCorte ? `Ativas no dia ${+CA.ate.slice(8)} de ${esc(rotuloPeriodo(PA, 'mes', true))}` : `Ativas no fim de ${esc(rotuloPeriodo(PA, 'mes', true))}`, CA.fim, CB.fim, fmtN, false)}
        ${tile('Entraram', CA.e, CB.e, fmtN, false)}
        ${tile('Saíram', CA.s, CB.s, fmtN, true)}
        ${tile('Taxa de saída', taxa(CA), taxa(CB), fmtPct, true)}
      </div>
      <div class="ui-graf" data-graf="comp"></div>
      <p class="quando" style="margin:8px 0 0">Alunas ativas em cada dia do mês.${mesAtual ? ' O mês atual vai até hoje.' : ''}</p>
    </div>
    </div>
    ${confHtml}
    <details class="ui-rodape"><summary>ⓘ Como estes números são calculados</summary><p><b>Ativa</b> = contrato vigente no EVO; <b>trancada conta</b>; contrato ${((h.ignorados && h.ignorados.regra) || ['circuito', 'vip']).map(r => esc(String(r).toUpperCase())).join(' ou ')} e renovação ainda na fila <b>não contam</b>. Calculado pelos contratos (início, fim e cancelamento) de todas as clientes, inclusive ex-alunas — por isso dá para comparar com o passado. Renovação com até ${(h.reconstruido && h.reconstruido.tolerancia) || 7} dias de atraso não conta como saída — por isso quem venceu nos últimos dias aparece como <b>“ainda pode renovar”</b>: já conta como saída, mas sai da conta se renovar no prazo. <b>Nova</b> = primeiro contrato; <b>voltou</b> = ex-aluna que voltou. <b>Taxa de saída</b> = saíram ÷ ativas no início. Atualizado todo dia às 05:25${ultimo ? ` (última: ${esc(fmtData(ultimo))})` : ''}.</p></details>
  </div>
  <style>
    .cf-sum{cursor:pointer;font-weight:700}
    .cf-t{font-size:.9rem;margin:12px 0 4px}
    .ui-graf{position:relative;width:100%}
    .ui-graf svg{display:block;width:100%;overflow:visible}
    .ui-graf .gt{position:absolute;pointer-events:none;background:var(--card);border:1px solid var(--linha);border-radius:10px;box-shadow:0 8px 24px -10px rgba(16,24,40,.35);padding:8px 10px;font-size:.8rem;min-width:150px;display:none;z-index:5}
    .ui-graf .gt .r{display:flex;align-items:center;gap:8px;margin-top:3px}
    .ui-graf .gt .k{width:14px;height:2px;border-radius:2px;flex:none}
    .ui-graf .gt b{font-variant-numeric:tabular-nums;color:var(--tinta)}
    .ui-graf .lg{display:flex;gap:16px;flex-wrap:wrap;font-size:.8rem;color:var(--cinza);margin:0 0 6px}
    .ui-graf .lg span{display:inline-flex;align-items:center;gap:6px}
    .ui-graf .lg i{width:16px;height:2px;border-radius:2px;display:inline-block}
  </style>
  <script>
  var DADOS={evol:${js(dadosEvol)},comp:${js(dadosComp)}};
  // Gráfico de linha desenhado na largura real (legível no celular) + cursor que
  // segue o mouse/dedo e mostra os valores de todas as séries naquele ponto.
  function grafLinha(el, d){
    var W=el.clientWidth||600, H=W<520?220:260, L=36, R=W<520?40:52, T=14, B=26, NS='http://www.w3.org/2000/svg';
    var n=d.rotulos.length, todos=[]; d.series.forEach(function(s){ s.valores.forEach(function(v){ if(v!=null) todos.push(v); }); });
    if(!todos.length){ el.textContent='Sem dados.'; return; }
    var mn=Math.min.apply(null,todos), mx=Math.max.apply(null,todos), span=Math.max(4,mx-mn);
    var passo=[1,2,5,10,20,25,50,100,200,500].find(function(p){ return span/p<=4; })||1000;
    var y0=Math.max(0,Math.floor((mn-span*.15)/passo)*passo), y1=Math.ceil((mx+span*.1)/passo)*passo; if(y1===y0) y1=y0+passo;
    var X=function(i){ return n<2?(L+W-R)/2:L+i*(W-L-R)/(n-1); }, Y=function(v){ return T+(y1-v)/(y1-y0)*(H-T-B); };
    el.innerHTML='';
    if(d.series.length>1){ var lg=document.createElement('div'); lg.className='lg'; d.series.forEach(function(s){ var sp=document.createElement('span'), k=document.createElement('i'); k.style.background=s.cor; sp.appendChild(k); sp.appendChild(document.createTextNode(s.nome)); lg.appendChild(sp); }); el.appendChild(lg); }
    var svg=document.createElementNS(NS,'svg'); svg.setAttribute('viewBox','0 0 '+W+' '+H); svg.setAttribute('height',H); svg.setAttribute('role','img');
    svg.setAttribute('aria-label', d.series.map(function(s){ var u=null; s.valores.forEach(function(v){ if(v!=null) u=v; }); return s.nome+': '+u; }).join('; '));
    function add(tag, at){ var e=document.createElementNS(NS,tag); for(var k in at) e.setAttribute(k,at[k]); svg.appendChild(e); return e; }
    for(var v=y0; v<=y1; v+=passo){ add('line',{x1:L,x2:W-R,y1:Y(v),y2:Y(v),stroke:'#eeeef0','stroke-width':1}); var t=add('text',{x:L-8,y:Y(v)+4,'text-anchor':'end','font-size':11,fill:'#6e6e73'}); t.textContent=v; }
    var cada=Math.max(1,Math.ceil(n/(W<520?6:12)));
    for(var i=0;i<n;i++){ if(i%cada && i!==n-1) continue; var tx=add('text',{x:X(i),y:H-8,'text-anchor':'middle','font-size':11,fill:'#6e6e73'}); tx.textContent=d.rotulos[i]; }
    d.series.forEach(function(s){
      var pts=[]; s.valores.forEach(function(v,i){ if(v!=null) pts.push([X(i),Y(v),v]); }); if(!pts.length) return;
      var dd=pts.map(function(p,i){ return (i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1); }).join(' ');
      if(d.area && d.series.length===1) add('path',{d:dd+' L'+pts[pts.length-1][0].toFixed(1)+' '+(H-B)+' L'+pts[0][0].toFixed(1)+' '+(H-B)+' Z',fill:s.cor,'fill-opacity':.1});
      add('path',{d:dd,fill:'none',stroke:s.cor,'stroke-width':2,'stroke-linejoin':'round','stroke-linecap':'round'});
      var u=pts[pts.length-1]; add('circle',{cx:u[0],cy:u[1],r:4.5,fill:s.cor,stroke:'#fff','stroke-width':2});
      var lb=add('text',{x:u[0]+8,y:u[1]+4,'font-size':12,'font-weight':700,fill:'#1d1d1f'}); lb.textContent=u[2];
    });
    var cruz=add('line',{x1:0,x2:0,y1:T,y2:H-B,stroke:'#9a9aa0','stroke-width':1,visibility:'hidden'});
    el.appendChild(svg);
    var tip=document.createElement('div'); tip.className='gt'; el.appendChild(tip);
    function mostra(cx){
      var r=svg.getBoundingClientRect(), x=(cx-r.left)*W/r.width, i=n<2?0:Math.round((x-L)/((W-L-R)/(n-1))); i=Math.max(0,Math.min(n-1,i));
      cruz.setAttribute('x1',X(i)); cruz.setAttribute('x2',X(i)); cruz.setAttribute('visibility','visible');
      tip.innerHTML=''; var tt=document.createElement('div'); tt.style.cssText='font-weight:700;margin-bottom:2px'; tt.textContent=d.longos[i]; tip.appendChild(tt);
      d.series.forEach(function(s){ var row=document.createElement('div'); row.className='r'; var k=document.createElement('span'); k.className='k'; k.style.background=s.cor; var b=document.createElement('b'); b.textContent=s.valores[i]==null?'—':s.valores[i]; var nm=document.createElement('span'); nm.style.color='#6e6e73'; nm.textContent=s.nome; row.appendChild(k); row.appendChild(b); row.appendChild(nm); tip.appendChild(row); });
      if(d.extra){ var ex=document.createElement('div'); ex.style.cssText='margin-top:4px;color:#6e6e73'; ex.textContent=d.extra[i]; tip.appendChild(ex); }
      tip.style.display='block'; var px=X(i)*r.width/W, lw=tip.offsetWidth; tip.style.left=Math.max(0,Math.min(r.width-lw, px+12 + (px+12+lw>r.width ? -lw-24 : 0)))+'px'; tip.style.top=(r.top-el.getBoundingClientRect().top+8)+'px';
    }
    svg.addEventListener('pointermove',function(e){ mostra(e.clientX); });
    svg.addEventListener('pointerleave',function(){ tip.style.display='none'; cruz.setAttribute('visibility','hidden'); });
  }
  function desenhar(){ [].forEach.call(document.querySelectorAll('.ui-graf[data-graf]'),function(el){ if(el.offsetParent!==null) grafLinha(el, DADOS[el.getAttribute('data-graf')]); }); }
  desenhar(); var tr; window.addEventListener('resize',function(){ clearTimeout(tr); tr=setTimeout(desenhar,150); });
  document.addEventListener('toggle',function(e){ if(e.target.tagName==='DETAILS' && e.target.open) desenhar(); },true);
  </script>`;
  return chrome({ tab: 'Alunas ativas' }, 'ativas', corpo);
}

function paginaProfessoras(params) {
  params = params || {};
  const h = histExp.ler();
  const hojeStr = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const menosDias = (n) => { const d = new Date(hojeStr + 'T12:00:00'); d.setDate(d.getDate() - n); return d.toLocaleDateString('en-CA'); };
  const custom = !!(params.de || params.ate);
  const per = custom ? '' : (['30', '90', 'ano', '0'].includes(params.per) ? params.per : '30');
  let iniD = '', fimD = hojeStr, rotulo = '';
  if (custom) { iniD = params.de || ''; fimD = params.ate || hojeStr; rotulo = `${params.de || 'início'} até ${fimD}`; }
  else if (per === '30') { iniD = menosDias(29); rotulo = 'últimos 30 dias'; }
  else if (per === '90') { iniD = menosDias(89); rotulo = 'últimos 90 dias'; }
  else if (per === 'ano') { iniD = hojeStr.slice(0, 4) + '-01-01'; rotulo = 'em ' + hojeStr.slice(0, 4); }
  else rotulo = 'todo o histórico';
  const dentro = (dia) => dia && (!iniD || dia >= iniD) && (!fimD || dia <= fimD);

  // Cada aluna do EVO ↔ contato do CRM (pelo nome inteiro; ou 1º + último nome se
  // for uma pessoa só). Do contato vêm: a tag de aluna (fechou depois que a linha
  // saiu da janela relida no EVO), o link de Contatos e quando/onde agendou.
  let tAluna = '0. Aluna'; try { tAluna = String(autoTagAlunas.ler().tagAluna || tAluna).trim(); } catch (_) {}
  let cs = {}; try { cs = contatos.carregar() || {}; } catch (_) {}
  const porNome = new Map();
  for (const t in cs) { const c = cs[t]; if (!c || !c.nome) continue; histExp.chavesNome(c.nome).forEach((k, i) => { const kk = (i ? '~' : '=') + k; (porNome.get(kk) || porNome.set(kk, new Set()).get(kk)).add(t); }); }
  const acharContato = (nome) => {
    const ks = histExp.chavesNome(nome);
    let set = ks.length ? porNome.get('=' + ks[0]) : null;
    if (!set && ks[1]) set = porNome.get('~' + ks[1]);
    if (!set || set.size !== 1) return null;
    const tel = [...set][0];
    return { tel, c: cs[tel] };
  };
  let agPessoas = {}; try { agPessoas = agRegistro.porPessoa() || {}; } catch (_) {}
  // Último agendamento ANTES ou no dia da aula → { em, canal }.
  const agendouAntes = (tel, dia) => {
    let ult = null;
    for (const e of (agPessoas[String(tel).replace(/\D/g, '').slice(-8)] || [])) {
      const d = new Date(e.em).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
      if (d <= dia) ult = { em: e.em, canal: e.canal }; // em ordem de data: fica o último
    }
    return ult;
  };

  // Contratos de cada cliente no EVO (gravados pela tela Alunas ativas, sem
  // circuito/VIP): mostram QUAL contrato ela fechou depois da aula e pegam quem
  // JÁ ERA aluna (contrato vigente antes da aula, lançada como experimental).
  const pessoasEvo = (() => { try { return lerAtivasHist().pessoas || null; } catch (_) { return null; } })();
  const evoPorNome = new Map();
  if (pessoasEvo) for (const [id, pe] of Object.entries(pessoasEvo)) {
    if (!pe || !pe.n || (!pe.nc && !/\s/.test(pe.n.trim()))) continue; // só o 1º nome não identifica ninguém
    histExp.chavesNome(pe.n).forEach((k, i) => { const kk = (i ? '~' : '=') + k; (evoPorNome.get(kk) || evoPorNome.set(kk, new Set()).get(kk)).add(id); });
  }
  const acharEvo = (nome, ct) => {
    const id = ct && ct.c && ct.c.idEvo ? String(ct.c.idEvo) : '';
    if (id && pessoasEvo[id]) return { id, pe: pessoasEvo[id] };
    const ks = histExp.chavesNome(nome);
    let set = ks.length ? evoPorNome.get('=' + ks[0]) : null;
    if (!set && ks[1]) set = evoPorNome.get('~' + ks[1]);
    if (!set || set.size !== 1) return id ? { id, pe: null } : null;
    const k = [...set][0];
    return { id: k, pe: pessoasEvo[k] };
  };
  const somaDias = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  // → { sit: 'fechou' | 'jaaluna' | null (segue a presença), contrato, idEvo }
  const resultado = (a, sit, ct) => {
    const agendaOk = !!a.contrato && !contratoIgnorado(a.contrato);
    const ev = pessoasEvo ? acharEvo(a.nome, ct) : null;
    if (ev && ev.pe && (ev.pe.cs || []).length) {
      const cs = ev.pe.cs, D = a.dia, tol = somaDias(D, -3);
      const antes = cs.find(c => c[0] < tol && c[1] >= D);       // contrato rodando no dia da aula
      if (antes) return { sit: 'jaaluna', contrato: antes[2], idEvo: ev.id };
      const novo = cs.find(c => c[0] >= tol && c[0] <= somaDias(D, 120)); // começou depois da aula
      if (novo && sit === 'veio') return { sit: 'fechou', contrato: novo[2], idEvo: ev.id };
      return { sit: sit === 'veio' && agendaOk ? 'fechou' : null, contrato: sit === 'veio' && agendaOk ? a.contrato : '', idEvo: ev.id };
    }
    if (ev && pessoasEvo) {
      // está no EVO mas nunca teve contrato do método: só a agenda decide
      return { sit: sit === 'veio' && agendaOk ? 'fechou' : null, contrato: sit === 'veio' && agendaOk ? a.contrato : '', idEvo: ev.id };
    }
    // sem histórico de contratos: agenda do EVO ou a tag de aluna no CRM
    const fechou = sit === 'veio' && !contratoIgnorado(a.contrato) && (!!a.contrato || !!(ct && ct.c && (ct.c.tags || []).includes(tAluna)));
    return { sit: fechou ? 'fechou' : null, contrato: fechou ? a.contrato : '', idEvo: '' };
  };

  // Professora lançada como aluna na agenda de experimentais (ex.: testando a aula):
  // quem tem o nome de uma professora não entra na lista nem na conta.
  const chavesProf = new Set();
  for (const a of Object.values(h.aulas)) if (a.prof) histExp.chavesNome(a.prof).forEach(k => chavesProf.add(k));
  const profsCompletos = [...new Set(Object.values(h.aulas).map(a => (histExp.chavesNome(a.prof)[0] || '')).filter(k => k.includes(' ')))];
  const ehProfessora = (nome) => {
    const ks = histExp.chavesNome(nome);
    if (!ks.length || !ks[0].includes(' ')) return false; // só o 1º nome não basta
    return ks.some(k => chavesProf.has(k)) || profsCompletos.some(pk => pk.startsWith(ks[0] + ' ') || ks[0].startsWith(pk + ' '));
  };
  let profComoAluna = 0;

  const SEM = '— sem professora';
  const profs = {}, horas = {};
  const tot = { exp: 0, veio: 0, faltou: 0, agendada: 0, fechou: 0, jaaluna: 0 };
  for (const a of Object.values(h.aulas)) {
    if (!dentro(a.dia)) continue;
    const sit = histExp.situacao(a.status);
    if (sit === 'cancelada') continue;
    if (ehProfessora(a.nome)) { profComoAluna++; continue; }
    const ct = acharContato(a.nome);
    const res = resultado(a, sit, ct);
    const fechou = res.sit === 'fechou';
    const p = a.prof || SEM;
    // já era aluna (contrato vigente no dia — ex.: aula de evento): não é
    // experimental de verdade — não aparece nem entra na conta
    if (res.sit === 'jaaluna') { tot.jaaluna++; continue; }
    const r = profs[p] || (profs[p] = { prof: p, exp: 0, veio: 0, faltou: 0, agendada: 0, fechou: 0, alunas: [] });
    const idEvo = res.idEvo || (ct && ct.c ? ct.c.idEvo : '');
    r.alunas.push({ nome: a.nome, dia: a.dia, hora: a.hora, sit: res.sit || sit, contrato: res.contrato, tel: ct ? ct.tel : '', idEvo });
    r.exp++; r[sit]++; if (fechou) r.fechou++;
    tot.exp++; tot[sit]++; if (fechou) tot.fechou++;
    if (sit === 'veio' && a.hora) {
      const hr = horas[a.hora] || (horas[a.hora] = { hora: a.hora, veio: 0, fechou: 0, profs: {} });
      hr.veio++; if (fechou) hr.fechou++; hr.profs[p] = (hr.profs[p] || 0) + 1;
    }
  }
  const POUCAS = 5; // menos que isso de aulas feitas: o % ainda não diz muito
  const taxa = (n, d) => d ? Math.round(n * 1000 / d) / 10 : null;
  const fmtPct = (v) => v == null ? '—' : String(v).replace('.', ',').replace(/,0$/, '') + '%';
  const lista = Object.values(profs).sort((a, b) => (b.veio >= POUCAS) - (a.veio >= POUCAS) || (taxa(b.fechou, b.veio) || 0) - (taxa(a.fechou, a.veio) || 0) || b.veio - a.veio);
  const fmtDia = (d) => { const p = String(d).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}` : d; };
  const DS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const fmtAula = (x) => `${DS[new Date(x.dia + 'T12:00:00').getDay()]} ${fmtDia(x.dia)}${x.hora ? ' às ' + esc(x.hora) : ''}`;
  const fmtDtCurta = (ms) => { try { return new Date(Number(ms)).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
  const ROT_CANAL = { sofia: '🤖 SoFIA', formulario: '📲 Formulário', express: '🏪 Express' };
  const EVO_LINK = (process.env.EVO_LINK_URL || 'https://evo5.w12app.com.br').replace(/\/+$/, '');
  const ordemSit = { fechou: 0, veio: 1, faltou: 2, agendada: 3, jaaluna: 4 };

  const barraConv = (r) => uiTrilho(r.fechou, r.veio, { cor: r.veio < POUCAS ? 'var(--faint)' : 'var(--ok)' });
  const linhaAluna = (x) => {
    const ag = x.tel ? agendouAntes(x.tel, x.dia) : null;
    return uiPessoa({
      nome: x.nome, sit: x.sit,
      href: x.tel ? '/sofia?view=contatos&q=' + String(x.tel).replace(/\D/g, '').slice(-8) : '/sofia?view=contatos&q=' + encodeURIComponent(x.nome),
      evo: x.idEvo ? `${EVO_LINK}/${config.evo.appBase}/clientes/cadastro/${x.idEvo}//perfil` : '',
      meta: [
        ag ? `📅 Agendou <b>${esc(fmtDtCurta(ag.em))}</b>` : '',
        ag && ROT_CANAL[ag.canal] ? ROT_CANAL[ag.canal] : '',
        `🏋️ Aula <b>${fmtAula(x)}</b>`,
        x.contrato ? `📄 ${esc(x.contrato)}` : '',
      ],
    });
  };
  const linhaProf = (r) => {
    const poucas = r.veio < POUCAS;
    const alunas = r.alunas.sort((a, b) => ordemSit[a.sit] - ordemSit[b.sit] || b.dia.localeCompare(a.dia)).map(linhaAluna).join('');
    return `<details class="pf-item">
      <summary class="pf-row">
        <span class="pf-nome"><span class="pf-seta">▸</span>${esc(r.prof)}${poucas ? ' <span class="pf-poucas">poucas aulas</span>' : ''}</span>
        ${barraConv(r)}
        <span class="pf-nums"><b>${r.fechou}</b> de <b>${r.veio}</b> <span>fecharam</span></span>
      </summary>
      <div class="pf-det">
        <div class="pf-resumo"><span>📋 <b>${r.exp}</b> experimenta${r.exp === 1 ? 'l' : 'is'}</span><span>✅ <b>${r.veio}</b> vieram</span><span>❌ <b>${r.faltou}</b> faltaram</span>${r.agendada ? `<span>⏳ <b>${r.agendada}</b> agendada${r.agendada === 1 ? '' : 's'}</span>` : ''}<span>presença <b>${fmtPct(taxa(r.veio, r.veio + r.faltou))}</b></span><span>💰 <b>${r.fechou}</b> fecharam</span></div>
        <div class="ip-lista">${alunas}</div>
      </div>
    </details>`;
  };
  const horasLista = Object.values(horas).sort((a, b) => a.hora.localeCompare(b.hora));
  const tabHoras = horasLista.length ? `<div class="card"><table class="pf-tab"><thead><tr><th>Horário</th><th>Vieram${infoI('Experimentais <b>feitas</b> neste horário (a aluna compareceu).')}</th><th>Fecharam${infoI('Das que vieram, quantas <b>fecharam contrato</b> depois da aula.')}</th><th>Conversão${infoI('<b>Fecharam ÷ Vieram</b>. Com menos de 5 aulas o número fica cinza: ainda é pouco para concluir.')}</th><th>Professoras</th></tr></thead><tbody>${horasLista.map(x => `<tr><td><b>${esc(x.hora)}</b></td><td>${x.veio}</td><td>${x.fechou}</td><td><b style="color:${x.veio < POUCAS ? 'var(--cinza)' : 'var(--ok)'}">${fmtPct(taxa(x.fechou, x.veio))}</b></td><td class="quando">${Object.entries(x.profs).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${esc(p === SEM ? 'sem professora' : p.split(' ')[0])} (${n})`).join(', ')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="card"><div class="vazio">Sem aulas feitas no período.</div></div>';

  // Situação da leitura no EVO.
  const st = h.status || {};
  const lidos = Object.keys(h.lidos || {}).sort();
  const rodando = st.estado === 'executando' && Date.now() - (st.inicio || 0) < 60 * 60 * 1000;
  const fmtQuando = (ms) => { try { return new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
  const fmtBR = (iso) => { const p = String(iso).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : iso; };
  const situacaoLeitura = rodando ? `⏳ Lendo a agenda no EVO agora (começou ${esc(fmtQuando(st.inicio))}) — leva uns 15 a 20 min. Atualize a página depois.`
    : st.estado === 'erro' ? `⚠️ A última leitura falhou (${esc(fmtQuando(st.fim))}): ${esc(st.msg || '')}`
    : lidos.length ? `📚 Histórico de <b>${esc(fmtBR(lidos[0]))}</b> até <b>${esc(fmtBR(lidos[lidos.length - 1]))}</b>${st.fim ? ` · última leitura ${esc(fmtQuando(st.fim))}` : ''}. O robô relê a agenda toda madrugada.`
    : 'Ainda sem dados. Toda madrugada o robô copia a agenda de experimentais do EVO. Para não esperar, clique em “Ler agora no EVO”.';
  const btnAtualizar = `<form method="POST" action="/professoras/atualizar" style="margin:0"><button class="ui-btn sec" type="submit" ${rodando ? 'disabled' : ''}>🔄 Ler agora no EVO</button></form>`;
  // Até onde buscar para trás (padrão 90 dias): 60 dias antigos por madrugada; "Ler agora" adianta 30.
  const desde = h.cfg.desde || '';
  const pend = histExp.antigosPendentes(h).length;
  const inicioPadrao = menosDias(histExp.HISTORICO_PADRAO - 1);
  const noites = Math.ceil(pend / 60);
  const blocoDesde = `<form method="POST" action="/professoras/desde" class="ui-linha ui-datas"><span class="ui-lbl">Histórico</span>
      <span class="ate">buscar no EVO desde</span><input type="date" name="desde" value="${esc(desde || inicioPadrao)}" max="${esc(hojeStr)}" min="2020-01-01" aria-label="Buscar desde">
      <button class="ui-btn sec" type="submit">Salvar</button>
      <span class="quando">${pend ? `Faltam <b>${pend}</b> dia${pend === 1 ? '' : 's'} antigo${pend === 1 ? '' : 's'} — o robô lê 60 por madrugada (≈ ${noites} noite${noites === 1 ? '' : 's'}); “Ler agora” adianta 30.` : `Completo desde ${esc(fmtBR(desde || inicioPadrao))}.`}</span></form>`;

  const corpo = `<div class="wrap">
    ${subnavIndicadores('professoras')}
    ${uiTopo({
      titulo: 'Conversão por professora',
      sub: 'Das alunas que fizeram a aula experimental com cada professora, quantas fecharam contrato. Vem da agenda de experimentais do EVO.',
      acoes: btnAtualizar,
      linhas: [
        uiChips('Período', [['30', '30 dias'], ['90', '90 dias'], ['ano', hojeStr.slice(0, 4)], ['0', 'Tudo']].map(([v, l]) => [`/professoras?per=${v}`, l, !custom && per === v])),
        uiDatas({ action: '/professoras', de: params.de, ate: params.ate, limpar: custom ? '/professoras' : '' }),
        // A leitura só aparece no topo quando pede atenção (erro ou lendo agora); o resto fica em "Leitura do EVO", no fim.
        (st.estado === 'erro' || rodando) ? `<div class="ui-nota${st.estado === 'erro' && !rodando ? ' erro' : ''}"><span>${situacaoLeitura}</span></div>` : '',
      ],
    })}
    ${tot.exp ? `<div class="stats">
      <div class="stat tot"><div class="n">${tot.exp}</div><div class="l">experimentais · ${esc(rotulo)}</div></div>
      <div class="stat"><div class="n">${tot.veio}</div><div class="l">vieram · presença ${fmtPct(taxa(tot.veio, tot.veio + tot.faltou))}</div></div>
      <div class="stat ok"><div class="n">${tot.fechou}</div><div class="l">fecharam contrato</div></div>
      <div class="stat"><div class="n">${fmtPct(taxa(tot.fechou, tot.veio))}</div><div class="l">conversão do Studio (de quem veio)</div></div>
    </div>
    <div class="ui-secoes">
    <div class="sec-t">Por professora</div>
    <div class="card">
      ${lista.map(linhaProf).join('')}
      <p class="quando" style="margin:12px 0 0">A barra é a <b>conversão</b>: de quem fez a aula com ela, quantas fecharam. Clique na professora para ver as alunas. Em cinza: menos de ${POUCAS} aulas no período — o % ainda muda muito com uma aluna a mais ou a menos.</p>
    </div>
    <div class="sec-t">Por horário da aula</div>
    ${tabHoras}
    </div>
    <details class="ui-rodape"><summary>⚙️ Leitura do EVO e histórico</summary><div style="margin-top:10px;display:flex;flex-direction:column;gap:10px">${blocoDesde}<div class="ui-nota"><span>${situacaoLeitura}</span></div></div></details>
    <details class="ui-rodape"><summary>ⓘ Como estes números são calculados</summary><p>A conversão não depende só da professora: horário, quem atendeu na recepção e preço também pesam. Use o número para conversar, não para julgar. <b>Fechou</b> = começou um contrato no EVO depois da aula (até 120 dias; pelos contratos lidos em Alunas ativas) ou “Nome do contrato” preenchido na agenda de experimentais${pessoasEvo ? '' : `, ou a aluna já tem a tag <b>${esc(tAluna)}</b>`}. Contratos ${esc(String(process.env.ATIVAS_IGNORAR_CONTRATOS || 'circuito,vip').toUpperCase().split(',').join(' e '))} não contam. Quem <b>já era aluna</b> no dia da aula (contrato vigente — ex.: aula de evento) não aparece nem entra na conta. Aulas canceladas não entram, nem professora lançada como aluna${profComoAluna ? ` (${profComoAluna} no período)` : ''}.</p></details>`
    : `<div class="card"><div class="vazio">${lidos.length ? 'Nenhuma aula experimental registrada neste período.' : 'Ainda sem histórico. Clique em “Ler agora no EVO” ou espere a leitura desta madrugada.'}</div></div>`}
    <style>
      .pf-item{border-bottom:1px solid var(--linha-soft)}
      .pf-item:last-of-type{border-bottom:0}
      .pf-row{display:flex;align-items:center;gap:14px;padding:12px 6px;cursor:pointer;list-style:none;border-radius:10px}
      .pf-row::-webkit-details-marker{display:none}
      .pf-row:hover{background:var(--linha-soft)}
      .pf-row:focus{outline:none}
      .pf-row:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
      .pf-seta{display:inline-block;width:14px;color:var(--teal);font-weight:900;transition:transform .15s}
      .pf-item[open] .pf-seta{transform:rotate(90deg)}
      .pf-nome{width:200px;flex:none;font-weight:700;color:var(--tinta);font-size:.92rem}
      .pf-poucas{display:inline-block;font-size:.66rem;font-weight:700;color:var(--cinza);border:1px solid var(--linha);border-radius:999px;padding:1px 7px;margin-left:4px;vertical-align:middle}
      .pf-nums{width:150px;flex:none;text-align:right;font-variant-numeric:tabular-nums;font-size:.86rem;color:var(--tinta)}
      .pf-nums span{color:var(--cinza)}
      .pf-det{margin:0 6px 12px 20px;padding:4px 14px;border-left:3px solid var(--teal-soft)}
      .pf-resumo{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:.8rem;color:var(--cinza);padding:6px 0 8px;border-bottom:1px solid var(--linha-soft)}
      .pf-resumo b{color:var(--tinta)}
      .pf-tab{width:100%;border-collapse:collapse;font-size:.86rem;font-variant-numeric:tabular-nums}
      .pf-tab th{text-align:left;font-size:.74rem;color:var(--cinza);font-weight:700;padding:6px 8px;border-bottom:1px solid var(--linha)}
      .pf-tab td{padding:7px 8px;border-bottom:1px solid var(--linha-soft)}
      @media(max-width:600px){.pf-row{flex-wrap:wrap;row-gap:6px}.pf-nome{width:100%}.pf-nums{width:auto}.pf-det{margin-left:6px;padding:4px 8px}}
    </style>
  </div>`;
  return chrome({ tab: 'Professoras' }, 'professoras', corpo);
}

// ── Página: Saúde do sistema (admin) ────────────────────────────────────────
// Reúne num só lugar o estado de cada serviço: robô, SoFIA, painel e
// formulário — cada um com um selo (OK / atenção / problema) e quando foi visto.
function fmtIdadeSaude(ts) {
  if (!ts) return { txt: 'sem registro', min: Infinity };
  const ms = Date.now() - new Date(ts).getTime();
  if (!isFinite(ms) || ms < 0) return { txt: 'agora mesmo', min: 0 };
  const min = Math.round(ms / 60000);
  if (min < 1) return { txt: 'agora mesmo', min: 0 };
  if (min < 60) return { txt: 'há ' + min + ' min', min };
  if (min < 1440) return { txt: 'há ' + Math.round(min / 60) + 'h', min };
  return { txt: 'há ' + Math.round(min / 1440) + ' dia' + (min < 2880 ? '' : 's'), min };
}
function paginaSaude(list, extra = {}) {
  const proc = (n) => {
    if (!Array.isArray(list)) return null;
    const p = list.find(x => x && x.name === n);
    if (!p) return { existe: false };
    const e = p.pm2_env || {};
    return { existe: true, online: e.status === 'online', status: e.status || '?', restarts: e.restart_time || 0, uptime: e.pm_uptime ? Date.now() - e.pm_uptime : 0 };
  };
  const upTxt = (ms) => { if (!ms || ms < 0) return '—'; const h = ms / 3600000; return h < 1 ? Math.round(ms / 60000) + ' min' : (h < 48 ? h.toFixed(1) + 'h' : Math.round(h / 24) + ' dias'); };
  const procLinha = (pr) => !pr ? '<span class="sd-muted">não consegui consultar o PM2 (pm2 jlist)</span>'
    : !pr.existe ? '<span class="sd-muted">não aparece no PM2 — rode <code>pm2 resurrect</code></span>'
      : `processo <b>${pr.online ? 'online' : pr.status}</b> · no ar há ${upTxt(pr.uptime)} · ${pr.restarts} reinício${pr.restarts === 1 ? '' : 's'}`;
  const procCor = (pr) => (!pr || !pr.existe || !pr.online) ? 'erro' : 'ok';

  // Cada cartão fica registrado (nome, cor, linhas) para a tela montar o resumo do topo,
  // subir o que pede atenção e mostrar o que funciona em lista compacta.
  const sdItens = [];
  const card = (nome, cor, pill, linhas) => {
    const ls = linhas.filter(Boolean);
    const html = `<div class="card sd-card">
      <div class="sd-top"><h3>${esc(nome)}</h3><span class="sd-pill sd-${cor}">${pill}</span></div>
      ${ls.map(l => `<div class="sd-line">${l}</div>`).join('')}
    </div>`;
    sdItens.push({ nome, cor, pill, linhas: ls, html });
    return html;
  };
  const pior = (a, b) => (a === 'erro' || b === 'erro') ? 'erro' : ((a === 'warn' || b === 'warn') ? 'warn' : 'ok');
  const pillTxt = { ok: '🟢 OK', warn: '🟡 Atenção', erro: '🔴 Problema' };

  // Robô de mensagens (slimfit-exp) + WhatsApp do robô.
  const pExp = proc(PM2_EXP);
  const waR = (() => { try { return waStatus.get() || {}; } catch (_) { return {}; } })();
  const waRid = fmtIdadeSaude(waR.atualizadoEm);
  const waRcor = waR.estado === 'conectado' ? 'ok' : (waR.estado === 'qr' || waR.estado === 'desconectado') ? 'erro' : 'warn';
  const corExp = pior(procCor(pExp), procCor(pExp) === 'ok' ? waRcor : 'ok');
  const cardExp = card('Robô de mensagens', corExp, pillTxt[corExp], [
    procLinha(pExp),
    `WhatsApp do robô: <b>${esc(waR.estado || 'sem informação')}</b> <span class="sd-muted">(atualizado ${waRid.txt})</span>`,
  ]);

  // SoFIA (sofia-listener) + WhatsApp da SoFIA.
  const pSof = proc(PM2_SOFIA);
  const waS = (() => { try { return sofia.waStatus() || {}; } catch (_) { return {}; } })();
  const waSid = fmtIdadeSaude(waS.atualizadoEm);
  const waScor = waS.estado === 'conectado' ? 'ok' : (waS.estado === 'qr' || waS.estado === 'desconectado') ? 'erro' : 'warn';
  const corSof = pior(procCor(pSof), procCor(pSof) === 'ok' ? waScor : 'ok');
  const cardSof = card('SoFIA (chatbot)', corSof, pillTxt[corSof], [
    procLinha(pSof),
    `WhatsApp da SoFIA: <b>${esc(waS.estado || 'sem informação')}</b> <span class="sd-muted">(atualizado ${waSid.txt})</span>`,
  ]);

  // (O próprio painel não entra aqui: se estivesse fora do ar, esta página nem
  // carregaria — então mostrá-lo seria redundante.)

  // Formulário (Render) — não dá para medir o Render daqui; usamos o último
  // acesso registrado como sinal de vida do fluxo.
  let ultAcesso = null; try { const rr = indicadores.resumo(0); ultAcesso = rr.ultimoAcesso || null; } catch (_) {}
  const fId = fmtIdadeSaude(ultAcesso);
  // Grade viva no formulário (checada com timeout curto na rota /saude).
  const grade = extra.grade || null;
  const gradeLinha = !grade ? '<span class="sd-muted">Grade: não verificada nesta carga.</span>'
    : grade.timeout ? '<span class="sd-muted">Grade: não deu para verificar agora (o formulário pode estar “dormindo” no Render).</span>'
      : grade.presente ? '✅ Grade do VPS <b>presente</b> no formulário.'
        : grade.respondeu ? `⚠️ Formulário respondeu, mas <b>sem a grade do VPS</b> (fonte: ${esc(grade.fonte || 'nenhuma')}) — o VPS reenvia sozinho em até 2 min.`
          : '<span class="sd-muted">Grade: o formulário não respondeu.</span>';
  const corForm = (grade && grade.respondeu && !grade.presente) ? 'warn' : 'ok';
  const cardForm = card('Formulário de agendamento', corForm, corForm === 'warn' ? '🟡 Atenção' : '🟢 Publicado', [
    'Hospedado no Render (deploy automático pelo GitHub).',
    gradeLinha,
    ultAcesso ? `Último acesso registrado <b>${fId.txt}</b>.` : '<span class="sd-muted">ainda sem acessos registrados no período.</span>',
    '<span class="sd-muted">Obs.: o status do servidor do Render é consultado no painel do Render, não aqui.</span>',
  ]);

  // Termômetro da migração LID do WhatsApp (número × LID). Fica verde enquanto
  // todo LID atendido tem o telefone recuperável; amarelo se aparecerem LIDs sem
  // telefone (sinal de que o WhatsApp começou a esconder o número).
  let lidS = null; try { lidS = sofia.lerLidStats(); } catch (_) {}
  // Atenção só quando os LIDs sem telefone CRESCEM (5+ e algum nas últimas 2 semanas).
  // Um caso isolado (ex.: 1 entre centenas) é normal e não acende o alerta.
  const LID_ALERTA = 5;
  const lidRecente = !!(lidS && lidS.ultimoSemTelEm && Date.now() - lidS.ultimoSemTelEm < 14 * 86400000);
  const corLid = (lidS && lidS.semTel >= LID_ALERTA && lidRecente) ? 'warn' : 'ok';
  const lidId = (lidS && lidS.ultimoSemTelEm) ? fmtIdadeSaude(lidS.ultimoSemTelEm) : null;
  const cardLid = card('Identidade WhatsApp (número × LID)', corLid, corLid === 'warn' ? '🟡 Atenção' : '🟢 OK', [
    lidS ? `📇 Contatos com telefone <b>recuperado a partir do LID</b>: <b>${lidS.mapeados}</b>.` : '<span class="sd-muted">ainda sem dados — a SoFIA registra conforme atende.</span>',
    lidS && lidS.semTel > 0 && corLid === 'ok'
      ? `ℹ️ ${lidS.semTel} LID${lidS.semTel === 1 ? '' : 's'} sem telefone recuperável${lidId ? ` <span class="sd-muted">(último ${lidId.txt})</span>` : ''} — ${lidS.semTel < LID_ALERTA ? 'caso isolado' : 'nenhum nas últimas 2 semanas'}, não preocupa. O alerta acende com ${LID_ALERTA}+ casos e algum recente.`
      : lidS && lidS.semTel > 0
      ? `⚠️ LIDs <b>sem telefone recuperável</b>: <b>${lidS.semTel}</b>${lidId ? ` <span class="sd-muted">(último ${lidId.txt})</span>` : ''}. Se este número <b>crescer</b>, é sinal de que o WhatsApp começou a esconder o telefone no 1‑a‑1.`
      : (lidS ? '✅ Todo LID atendido teve o telefone recuperado.' : ''),
    '<span class="sd-muted">A SoFIA já lê e envia com o formato LID; aqui é só o termômetro dessa transição.</span>',
  ]);

  // ── EVO — login / 2FA ────────────────────────────────────────────────────
  let totp = false; try { totp = !!require('./evo-totp').segredo(); } catch (_) {}
  const painelFb = String(process.env.EVO_2FA_PAINEL || '').toLowerCase() === 'true' || totp;
  // Só é "código pendente" se o robô está esperando AGORA: o pedido tem uma janela
  // (expiraEm). Arquivo velho/expirado é resquício (ex.: teste antigo) → não alarma.
  let pend2fa = false;
  try {
    const evott = require('./evo-totp');
    if (fs.existsSync(evott.PEDIDO_FILE)) {
      const ped = JSON.parse(fs.readFileSync(evott.PEDIDO_FILE, 'utf8'));
      pend2fa = !!(ped && ped.expiraEm && ped.expiraEm > Date.now());
    }
  } catch (_) {}
  const corEvo = pend2fa ? 'erro' : 'ok';
  const cardEvo = card('EVO — login / 2FA', corEvo, pend2fa ? '🔴 Ação necessária' : (totp ? '🟢 Automático' : (painelFb ? '🟡 Manual' : '🟢 OK')), [
    pend2fa
      ? '⚠️ <b>O robô está pedindo o código do EVO</b> — abra <b>WhatsApp → Configuração</b> e informe o código que chegou por e-mail.'
      : totp ? '2FA <b>automático</b> (autenticador/TOTP) configurado — o robô resolve sozinho, inclusive nos jobs de madrugada.'
        : painelFb ? '2FA <b>pelo painel</b> (sem autenticador): quando o EVO pedir, informe o código em WhatsApp → Configuração.'
          : '2FA <b>não configurado</b> — ok se o EVO desta unidade ainda não exige MFA.',
  ]);

  // ── Servidor (disco + backup) ────────────────────────────────────────────
  let disco = null;
  try { const st = fs.statfsSync(path.resolve(__dirname, '..')); const free = st.bavail * st.bsize, tot = st.blocks * st.bsize; if (tot > 0) disco = { pct: free / tot, freeGB: free / 1e9 }; } catch (_) {}
  let bkp = null;
  try {
    const dir = path.resolve(__dirname, '..', 'backups');
    const arr = fs.readdirSync(dir).filter(f => f.endsWith('.tar.gz')).map(f => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m);
    if (arr.length) bkp = { quando: arr[0].m, n: arr.length };
  } catch (_) {}
  const discoCor = !disco ? 'warn' : (disco.pct < 0.10 ? 'erro' : disco.pct < 0.20 ? 'warn' : 'ok');
  const diasBkp = bkp ? (Date.now() - bkp.quando) / 86400000 : Infinity;
  const bkpCor = !bkp ? 'warn' : (diasBkp > 2 ? 'warn' : 'ok');
  const corServ = pior(discoCor, bkpCor);
  const bId = bkp ? fmtIdadeSaude(bkp.quando) : null;
  const cardServ = card('Servidor', corServ, pillTxt[corServ], [
    disco ? `💾 Disco livre: <b>${(disco.pct * 100).toFixed(0)}%</b> (${disco.freeGB.toFixed(1)} GB)${disco.pct < 0.20 ? ' — <b>atenção</b>, libere espaço (caches/backups antigos).' : '.'}` : '<span class="sd-muted">💾 Não consegui medir o disco.</span>',
    bkp ? `🗄️ Último backup dos dados <b>${bId.txt}</b> (${bkp.n} cópia${bkp.n === 1 ? '' : 's'} guardada${bkp.n === 1 ? '' : 's'}).${diasBkp > 2 ? ' <b>Faz mais de 2 dias</b> — confira o cron do backup.' : ''}` : '<span class="sd-muted">🗄️ Sem backup em <code>backups/</code> — configure o cron do <code>backup-dados.js</code>.</span>',
  ]);

  // ── Envios automáticos: cada job agendado rodou no horário? falhou? ─────
  // O robô registra cada disparo/falha em data/jobs-disparos.json (jobs-batimento.js).
  const TIT_EXTRA = {
    aniversMesGrupo: 'Aniversariantes do mês (grupo da equipe)', renovacoesMesGrupo: 'Contratos a vencer no mês (grupo da equipe)',
    presentesPend: 'Presentes de tempo de casa pendentes', ausentes10: 'Ausentes há mais de 10 dias (grupo)',
    histExperimentais: 'Histórico de experimentais (professoras)', ativasFoto: 'Alunas ativas (leitura do EVO)',
    gradeFixas: 'Grade de fixas', slotsPushDia: 'Horários do formulário (dia)', slotsPushNoite: 'Horários do formulário (noite)',
    pagamentoSync: 'Pagamento dos professores (leitura do EVO)', freeAntecedencia: 'Planos FREE — antecedência',
  };
  let corJobs = 'ok', cardJobs = '';
  try {
    const titulos = Object.fromEntries(require('./horarios').CATALOGO.map(j => [j.chave, j.titulo]));
    const jobsAtv = require('./jobs-ativos');
    const sit = require('./jobs-batimento').situacao();
    const dh = (ms) => { try { return new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ''); } catch (_) { return ''; } };
    if (!sit) {
      corJobs = 'warn';
      cardJobs = card('Envios automáticos', 'warn', '🟡 Sem dados', ['<span class="sd-muted">O robô ainda não registrou os horários dos envios. Depois de atualizar, reinicie o robô (<code>slimfit-atualizar</code> já faz isso).</span>']);
    } else {
      const nomeDe = (k) => titulos[k] || TIT_EXTRA[k] || k;
      const itens = sit.itens.filter(i => { try { return jobsAtv.ativo(i.chave); } catch (_) { return true; } })
        .sort((x, y) => nomeDe(x.chave).localeCompare(nomeDe(y.chave), 'pt-BR'));
      const falhas = itens.filter(i => i.estado === 'falhou'), perdidos = itens.filter(i => i.estado === 'perdeu');
      corJobs = falhas.length ? 'erro' : perdidos.length ? 'warn' : 'ok';
      const pill = falhas.length ? `🔴 ${falhas.length} com falha` : perdidos.length ? `🟡 ${perdidos.length} não rodou` : '🟢 Em dia';
      // ▶️ Rodar agora: horário do envio → job manual do robô (o mesmo do "↻ Rodar de novo" do Log).
      // seguro=false: rodar de novo pode mandar outra vez para quem já recebeu → pede confirmação.
      const RODAR = {
        morning: ['confirmacaoHoje', false], afternoon: ['confirmacaoAmanha', false], followupMorning: ['followupMorning', false], followupAfternoon: ['followupAfternoon', false],
        noShowMorning: ['noShowMorning', false], noShowAfternoon: ['noShowAfternoon', false], aniversariantes: ['aniversariantes', false], aniversarioEx: ['aniversarioEx', false],
        renewal: ['renovacao', false], resumoDia: ['resumoDia', false], venceHoje: ['venceHoje', true], assinaturas: ['assinaturas', true], saidaGrupos: ['saidaGrupos', true],
        sentimosFalta: ['sentimosFalta', true], inadimplentes: ['inadimplentes', true], inadimplentesHoje: ['inadimplentesHoje', true], freeAntecedencia: ['freeAntecedencia', true],
        encerramentoManha: ['encerramento', true], encerramentoTarde: ['encerramento', true], noShowEncerraManha: ['encerramento', true], noShowEncerraTarde: ['encerramento', true], retomadaEncerra: ['encerramento', true],
        semResposta1: ['semResposta', true], semResposta2: ['semResposta', true], semRespostaEquipe1: ['semRespostaEquipe', true], semRespostaEquipe2: ['semRespostaEquipe', true],
        slotsPushDia: ['slotsPush', true], slotsPushNoite: ['slotsPush', true], gradeFixas: ['gradeFixas', true], ativasFoto: ['ativasFoto', true],
        histExperimentais: ['historicoExperimentais', true], planilhaAniv: ['planilha', true], retomadaSofia: ['retomada', true], boasVindas: ['boasVindas', true], indicacao30: ['indicacao', true],
      };
      const btnRodar = (i) => { const r = RODAR[i.chave]; return r ? ` <button type="button" class="ui-btn sec" style="padding:3px 10px;font-size:.78rem;margin-left:6px" onclick="sdRodar(this,'${r[0]}',${r[1] ? 'true' : 'false'},'${esc(i.chave)}')">▶️ Rodar agora</button><span class="sd-muted sd-rodar-msg" style="margin-left:6px"></span>` : ''; };
      const linhaProb = (i) => (i.estado === 'falhou'
        ? `🔴 <b>${esc(nomeDe(i.chave))}</b> — falhou em ${dh(i.falha.em)}: <span class="sd-muted">${esc(i.falha.msg)}</span>`
        : `🟡 <b>${esc(nomeDe(i.chave))}</b> — deveria ter rodado em <b>${dh(i.previsto)}</b> e não rodou${i.disparo ? ` <span class="sd-muted">(último disparo: ${dh(i.disparo)})</span>` : ''}`) + btnRodar(i);
      const tabela = itens.map(i => `<tr><td>${i.estado === 'falhou' ? '🔴' : i.estado === 'perdeu' ? '🟡' : i.estado === 'aguardando' ? '⚪' : '🟢'} ${esc(nomeDe(i.chave))}</td><td class="sd-muted">${i.previsto ? dh(i.previsto) : '—'}</td><td class="sd-muted">${i.disparo ? dh(i.disparo) : 'ainda não'}</td></tr>`).join('');
      cardJobs = card('Envios automáticos', corJobs, pill, [
        `${itens.length} envio(s) ligado(s) conferido(s): ${itens.length - falhas.length - perdidos.length} em dia${perdidos.length ? `, <b>${perdidos.length} não rodou</b>` : ''}${falhas.length ? `, <b>${falhas.length} falhou</b>` : ''}.`,
        ...falhas.map(linhaProb), ...perdidos.map(linhaProb),
        (falhas.length || perdidos.length) ? '<span class="sd-muted">"Não rodou" = o robô estava fora do ar, travado ou reiniciou depois do horário. <b>▶️ Rodar agora</b> pede ao robô para rodar o envio na hora (o resultado aparece ao lado e no <a href="/hoje">Log</a>). Falhas somem do cartão no próximo horário do envio (ou depois de 24h).</span>'
          + `<script>function sdRodar(btn,job,seguro,chave){
              if(!seguro && !confirm('Este envio pode mandar de novo para quem já recebeu hoje. Rodar mesmo assim?')) return;
              var m=btn.nextElementSibling; btn.disabled=true; m.textContent='⏳ pedido enviado ao robô…';
              fetch('/hoje/rodar-job',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({job:job,chave:chave||''})}).then(function(r){return r.json();}).then(function(j){
                if(!j.ok){ btn.disabled=false; m.textContent='❌ '+(j.erro||'falhou'); return; }
                var ini=Date.now();(function poll(){ fetch('/hoje/rodar-job/status?id='+encodeURIComponent(j.id),{cache:'no-store'}).then(function(r){return r.json();}).then(function(s){
                  if(s.estado==='ok'){ m.textContent='✅ rodou'+(s.msg?' — '+s.msg:''); return; }
                  if(s.estado==='erro'){ btn.disabled=false; m.textContent='❌ '+(s.msg||'falhou'); return; }
                  if(Date.now()-ini>1500000){ btn.disabled=false; m.textContent='⚠️ sem resposta do robô'; return; }
                  m.textContent=s.estado==='esperando'?'⏳ '+(s.msg||'esperando a vez'):s.estado==='rodando'?'⏳ rodando…':'⏳ na fila do robô…'; setTimeout(poll,4000);
                }).catch(function(){ setTimeout(poll,6000); }); })();
              }).catch(function(){ btn.disabled=false; m.textContent='❌ erro de rede'; });
            }</script>` : '',
        `<details><summary class="sd-muted" style="cursor:pointer">Ver todos os horários</summary><div><table style="width:100%;font-size:.84rem;margin-top:6px"><tr><th style="text-align:left">Envio</th><th style="text-align:left">Último horário previsto</th><th style="text-align:left">Último disparo</th></tr>${tabela}</table></div><span class="sd-muted">Conferindo desde ${dh(sit.desde)} · robô iniciado em ${dh(sit.boot)}.</span></details>`,
      ]);
    }
  } catch (_) { cardJobs = ''; corJobs = 'ok'; }
  cardJobs = cardJobs.replace('class="card sd-card"', 'class="card sd-card" style="grid-column:1/-1"'); // cartão largo (lista de envios)

  // ── Versão do sistema: ver o que há de novo e atualizar pelo painel (só admin) ──
  let cardVersao = '';
  if ((E._navSess || { admin: true }).admin) {
    let v = {}, st = { estado: 'nunca' };
    try { const at = require('./atualizacao-painel'); v = at.ultimaVerificacao() || {}; st = at.status(); } catch (_) {}
    const dhv = (ms) => { try { return new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ''); } catch (_) { return ''; } };
    const novas = Array.isArray(v.novas) ? v.novas : [];
    const corV = st.estado === 'erro' || st.estado === 'travada' ? 'warn' : novas.length ? 'warn' : 'ok';
    const pillV = st.estado === 'rodando' ? '⏳ Atualizando' : novas.length ? `🟡 ${novas.length} novidade(s)` : v.verificadoEm ? '🟢 Atualizado' : '⚪ Não verificado';
    const listaNovas = novas.length ? `<div style="margin:4px 0 0"><b>O que vem na nova versão:</b><ul style="margin:4px 0 0;padding-left:18px">${novas.slice(0, 15).map(n => `<li>${n.pr ? `<b>PR #${n.pr}</b> — ` : ''}${esc(n.titulo)} <span class="sd-muted">(${dhv(n.em)})</span></li>`).join('')}${novas.length > 15 ? `<li class="sd-muted">… e mais ${novas.length - 15}</li>` : ''}</ul></div>` : '';
    const ultAtual = st.estado !== 'nunca' ? `<span class="sd-muted">Última atualização pelo painel${st.soPainel ? ' (só o painel)' : ''}: ${dhv(st.inicio)}${st.por ? ' por ' + esc(st.por) : ''} — ${st.estado === 'ok' ? '✅ concluída' : st.estado === 'erro' ? '❌ terminou com problema' : st.estado === 'travada' ? '⚠️ não terminou' : '⏳ em andamento'}</span>` : '';
    cardVersao = card('Versão do sistema', corV, pillV, [
      v.atual ? `Versão instalada: <b>${v.atual.pr ? `PR #${v.atual.pr} · ` : ''}${dhv(v.atual.em)}</b> <span class="sd-muted">— ${esc(v.atual.titulo || '')}</span>` : '<span class="sd-muted">Não consegui ler a versão instalada.</span>',
      v.verificadoEm ? (novas.length ? `<b>Há ${novas.length} atualização(ões) nova(s)</b> <span class="sd-muted">(verificado ${dhv(v.verificadoEm)})</span>` + listaNovas : `✅ Está na versão mais nova <span class="sd-muted">(verificado ${dhv(v.verificadoEm)})</span>`) : '<span class="sd-muted">Ainda não verificado — clique em "Verificar atualizações".</span>',
      v.emTeste ? `<span class="sd-muted">⏳ ${v.emTeste} atualização(ões) ainda no teste automático do GitHub — só entram aqui depois de aprovadas.</span>` : '',
      `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button type="button" class="ui-btn sec" onclick="svVerificar(this)">🔍 Verificar atualizações</button>
        <button type="button" class="ui-btn sec" id="svBtnPainel" onclick="svAtualizar(this, true)"${st.estado === 'rodando' ? ' disabled' : ''}>🖥️ Atualizar só o painel</button>
        <button type="button" class="ui-btn" id="svBtnAtu" onclick="svAtualizar(this)"${st.estado === 'rodando' ? ' disabled' : ''}>⬆️ Atualizar agora</button>
        <span id="svMsg" class="sd-muted"></span></div>
       <span class="sd-muted"><b>Atualizar só o painel</b> = <code>slimfit-atualizar --painel</code>: baixa a versão nova e reinicia só os painéis (robô e SoFIA seguem; pode a qualquer hora). Serve para mudança de tela; o que for do robô, da SoFIA ou do formulário só passa a valer no próximo <b>Atualizar agora</b>.<br><b>Atualizar agora</b> = <code>slimfit-atualizar</code>: reinicia o painel, o robô e a SoFIA de <b>todas as unidades deste servidor</b> (1 a 2 minutos; envios que estiverem rodando são interrompidos — evite os horários de envio).</span>`,
      ultAtual,
      `<pre id="svLog" style="display:${st.estado !== 'nunca' && st.log ? 'block' : 'none'};max-height:320px;overflow:auto;background:var(--bg);border:1px solid var(--linha);border-radius:10px;padding:10px;font-size:.76rem;white-space:pre-wrap;margin:0">${esc(st.log || '')}</pre>
      <script>
      function svVerificar(btn){ var m=document.getElementById('svMsg'); btn.disabled=true; m.textContent='⏳ consultando o GitHub…';
        fetch('/sistema/versao/verificar',{method:'POST'}).then(function(r){return r.json();}).then(function(j){ if(!j.ok){ btn.disabled=false; m.textContent='❌ '+(j.erro||'falhou'); return; } location.reload(); }).catch(function(){ btn.disabled=false; m.textContent='❌ erro de rede'; }); }
      function svAtualizar(btn, soPainel){ if(!confirm(soPainel ? 'Atualizar só o painel? Baixa a versão nova e reinicia só os painéis deste servidor (alguns segundos). O robô e a SoFIA continuam rodando.' : 'Atualizar agora? O painel, o robô e a SoFIA de todas as unidades deste servidor vão reiniciar (1 a 2 minutos).')) return;
        var m=document.getElementById('svMsg'); btn.disabled=true; m.textContent='⏳ iniciando…';
        fetch('/sistema/atualizar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({painel:!!soPainel})}).then(function(r){return r.json();}).then(function(j){ if(!j.ok){ btn.disabled=false; m.textContent='❌ '+(j.erro||'falhou'); return; } svAcompanhar(); }).catch(function(){ btn.disabled=false; m.textContent='❌ erro de rede'; }); }
      function svAcompanhar(){ var m=document.getElementById('svMsg'), lg=document.getElementById('svLog'), ini=Date.now(), falhas=0;
        (function poll(){ fetch('/sistema/atualizar/status',{cache:'no-store'}).then(function(r){return r.json();}).then(function(s){ falhas=0;
          if(s.log){ lg.style.display='block'; lg.textContent=s.log; lg.scrollTop=lg.scrollHeight; }
          if(s.estado==='ok'){ m.textContent='✅ Tudo atualizado e no ar — recarregando…'; setTimeout(function(){ location.reload(); },3000); return; }
          if(s.estado==='erro'){ m.textContent='❌ Terminou com problema — veja o registro abaixo.'; document.getElementById('svBtnAtu').disabled=false; document.getElementById('svBtnPainel').disabled=false; return; }
          if(s.estado==='travada'){ m.textContent='⚠️ Não terminou em 20 min — confira no servidor.'; return; }
          m.textContent='⏳ atualizando… (o painel reinicia no meio — normal)'; setTimeout(poll,2500);
        }).catch(function(){ falhas++; m.textContent='⏳ painel reiniciando… aguarde'; if(Date.now()-ini<1200000) setTimeout(poll,3000); }); })(); }
      ${st.estado === 'rodando' ? 'svAcompanhar();' : ''}
      </script>`,
    ]).replace('class="card sd-card"', 'class="card sd-card" style="grid-column:1/-1"');
  }

  E._saudeCor = { cor: [corExp, corSof, corEvo, corForm, corServ, corLid, corJobs].reduce(pior, 'ok'), em: Date.now() };
  // Resumo no topo + o que pede atenção primeiro (vermelho antes de amarelo); o resto em lista compacta.
  const sdDaTela = [cardExp, cardSof, cardEvo, cardForm, cardServ, cardLid, cardJobs]
    .map(h => { const i = h && sdItens.find(x => x.html === h || h.includes(`<h3>${esc(x.nome)}</h3>`)); return i ? { ...i, html: h } : null; }).filter(Boolean); // (alguns cartões ganham estilo depois de montados — acha pelo título)
  const sdAtencao = sdDaTela.filter(i => i.cor === 'erro').concat(sdDaTela.filter(i => i.cor === 'warn'));
  const sdOk = sdDaTela.filter(i => i.cor === 'ok');
  const nErro = sdAtencao.filter(i => i.cor === 'erro').length, nAt = sdAtencao.length;
  const sdCorGeral = nErro ? 'erro' : nAt ? 'warn' : 'ok';
  const sdResumo = `<div class="sd-resumo sd-r-${sdCorGeral}"><div class="sd-r-ic">${nErro ? '🔴' : nAt ? '⚠️' : '✅'}</div><div>
      <div class="sd-r-t">${!nAt ? 'Tudo funcionando' : nErro ? `${nErro} ${nErro === 1 ? 'problema' : 'problemas'}${nAt > nErro ? ` e ${nAt - nErro} ${nAt - nErro === 1 ? 'ponto de atenção' : 'pontos de atenção'}` : ''}` : `${nAt} ${nAt === 1 ? 'ponto pede atenção' : 'pontos pedem atenção'}`}</div>
      <div class="sd-r-s">${!nAt ? `Os ${sdOk.length} itens conferidos estão em dia.` : `${sdAtencao.map(i => esc(i.nome)).join(' · ')}${sdOk.length ? ` — ${sdOk.length === 1 ? 'o outro item está' : `os outros ${sdOk.length} itens estão`} em dia.` : ''}`}</div></div></div>`;
  const sdLinha = (i) => i.linhas.length > 1
    ? `<details class="sd-row"><summary><i></i><b>${esc(i.nome)}</b><span class="sd-row-r">${i.linhas[0]}</span><span class="sd-row-v">detalhes</span></summary><div class="sd-det">${i.linhas.slice(1).map(l => `<div class="sd-line">${l}</div>`).join('')}</div></details>`
    : `<div class="sd-row"><div class="sd-row-s"><i></i><b>${esc(i.nome)}</b><span class="sd-row-r">${i.linhas[0] || ''}</span></div></div>`;
  const corpo = `<div class="wrap">
    ${uiTopo({ titulo: 'Saúde do sistema', sub: 'Cada parte da automação, com o que pede atenção primeiro.', acoes: '<a href="/saude" class="ui-btn sec">↻ Atualizar</a>' })}
    ${sdResumo}
    ${sdAtencao.length ? `<div class="sd-tit">Pedem atenção</div><div class="sd-grid">${sdAtencao.map(i => i.html).join('')}</div>` : ''}
    ${sdOk.length ? `<div class="sd-tit">Funcionando <small>${sdOk.length} ${sdOk.length === 1 ? 'item' : 'itens'}</small></div><div class="sd-lista">${sdOk.map(sdLinha).join('')}</div>` : ''}
    ${cardVersao ? `<div class="sd-grid" style="margin-top:14px">${cardVersao}</div>` : ''}
  </div>`;
  return chrome({ tab: 'Saúde', h1: 'Saúde', p: 'Estado de robô, SoFIA, painel e formulário.' }, 'saude', corpo);
}

module.exports = {
  paginaIndicadores, subnavIndicadores, IND_CSS, _gradeSnapshot, paginaGrade, paginaSofiaFunil, MESES_CURTO, MESES_LONGO, rotuloPeriodo, contratoIgnorado, lerAtivasHist, ativasSerie, ativasPeriodos, ATIVAS_POR_PAG, paginaAtivasLista, paginaResumoMensal, paginaResumoSemanal, paginaAtivas, paginaProfessoras, fmtIdadeSaude, paginaSaude,
};
