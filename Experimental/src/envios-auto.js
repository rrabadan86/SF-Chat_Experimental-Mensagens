'use strict';
/**
 * Envios automáticos que falharam ou não rodaram (PAI-13): a MESMA lista no cartão
 * "Envios automáticos" da Saúde e no topo do Log de envios de hoje, com o mesmo
 * botão ▶️ Rodar agora. Fonte: data/jobs-disparos.json (jobs-batimento.js).
 */

const TIT_EXTRA = {
  aniversMesGrupo: 'Aniversariantes do mês (grupo da equipe)', renovacoesMesGrupo: 'Contratos a vencer no mês (grupo da equipe)',
  presentesPend: 'Presentes de tempo de casa pendentes', ausentes10: 'Ausentes há mais de 10 dias (grupo)',
  histExperimentais: 'Histórico de experimentais (professoras)', ativasFoto: 'Alunas ativas (leitura do EVO)',
  gradeFixas: 'Grade de fixas', slotsPushDia: 'Horários do formulário (dia)', slotsPushNoite: 'Horários do formulário (noite)',
  pagamentoSync: 'Pagamento dos professores (leitura do EVO)', freeAntecedencia: 'Planos FREE — antecedência',
};

// ▶️ Rodar agora: horário do envio → job manual do robô (o mesmo do "↻ Rodar de novo" do Log).
// seguro=false: rodar de novo pode mandar outra vez para quem já recebeu → pede confirmação.
const RODAR = {
  morning: ['confirmacaoHoje', false], afternoon: ['confirmacaoAmanha', false], followupMorning: ['followupMorning', false], followupAfternoon: ['followupAfternoon', false],
  noShowMorning: ['noShowMorning', false], noShowAfternoon: ['noShowAfternoon', false], aniversariantes: ['aniversariantes', false], aniversarioEx: ['aniversarioEx', false],
  renewal: ['renovacao', false], resumoDia: ['resumoDia', false], venceHoje: ['venceHoje', true], assinaturas: ['assinaturas', true], saidaGrupos: ['saidaGrupos', true],
  sentimosFalta: ['sentimosFalta', true], ausentes10: ['ausentes', false], inadimplentes: ['inadimplentes', true], inadimplentesHoje: ['inadimplentesHoje', true], freeAntecedencia: ['freeAntecedencia', true],
  encerramentoManha: ['encerramento', true], encerramentoTarde: ['encerramento', true], noShowEncerraManha: ['encerramento', true], noShowEncerraTarde: ['encerramento', true], retomadaEncerra: ['encerramento', true],
  semResposta1: ['semResposta', true], semResposta2: ['semResposta', true], semRespostaEquipe1: ['semRespostaEquipe', true], semRespostaEquipe2: ['semRespostaEquipe', true],
  slotsPushDia: ['slotsPush', true], slotsPushNoite: ['slotsPush', true], gradeFixas: ['gradeFixas', true], ativasFoto: ['ativasFoto', true],
  circuitoConvoca: ['circuitoConvoca', false], circuitoLembrete: ['circuitoLembrete', false],
  histExperimentais: ['historicoExperimentais', true], planilhaAniv: ['planilha', true], retomadaSofia: ['retomada', true], boasVindas: ['boasVindas', true], indicacao30: ['indicacao', true],
};

const escPadrao = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dh = (ms) => { try { return new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', ''); } catch (_) { return ''; } };

const SCRIPT_RODAR = `<script>function sdRodar(btn,job,seguro,chave){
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
}</script>`;

/**
 * Monta a situação dos envios ligados. Sem `sit` lê do robô; `ativo(chave)` diz se o
 * envio está ligado. Devolve null quando o robô ainda não registrou nada.
 */
function envioProblemas(opts = {}) {
  const esc = opts.esc || escPadrao;
  let sit = opts.sit;
  if (sit === undefined) { try { sit = require('./jobs-batimento').situacao(); } catch (_) { sit = null; } }
  if (!sit) return null;
  let titulos = opts.titulos;
  if (!titulos) { try { titulos = Object.fromEntries(require('./horarios').CATALOGO.map(j => [j.chave, j.titulo])); } catch (_) { titulos = {}; } }
  let ativo = opts.ativo;
  if (!ativo) { try { const ja = require('./jobs-ativos'); ativo = (k) => ja.ativo(k); } catch (_) { ativo = () => true; } }
  // Loja no Fitily (FIT-07): "leitura do EVO" vira "leitura do Fitily" (o job lê de lá).
  let noFitily = opts.noFitily;
  if (noFitily === undefined) { try { noFitily = require('./fonte-robo').ehFitily(); } catch (_) { noFitily = false; } }
  const nomeDe = (k) => { const n = titulos[k] || TIT_EXTRA[k] || k; return noFitily ? n.replace(/\(leitura do EVO\)/, '(leitura do Fitily)') : n; };
  const itens = sit.itens.filter(i => { try { return ativo(i.chave); } catch (_) { return true; } })
    .sort((x, y) => nomeDe(x.chave).localeCompare(nomeDe(y.chave), 'pt-BR'));
  const falhas = itens.filter(i => i.estado === 'falhou'), perdidos = itens.filter(i => i.estado === 'perdeu');
  const cor = falhas.length ? 'erro' : perdidos.length ? 'warn' : 'ok';
  const pill = falhas.length ? `🔴 ${falhas.length} com falha` : perdidos.length ? `🟡 ${perdidos.length} não rodou` : '🟢 Em dia';
  // curto: na tabela (cabe no celular) — botão menor e o resultado embaixo dele.
  const btnRodar = (i, curto) => { const r = RODAR[i.chave]; if (!r) return ''; const on = `onclick="sdRodar(this,'${r[0]}',${r[1] ? 'true' : 'false'},'${esc(i.chave)}')"`;
    return curto ? `<button type="button" class="ui-btn sec" style="padding:2px 8px;font-size:.74rem" title="Rodar agora" ${on}>▶️ Rodar</button><span class="sd-muted sd-rodar-msg" style="display:block;font-size:.74rem;white-space:normal"></span>`
      : ` <button type="button" class="ui-btn sec" style="padding:3px 10px;font-size:.78rem;margin-left:6px" ${on}>▶️ Rodar agora</button><span class="sd-muted sd-rodar-msg" style="margin-left:6px"></span>`; };
  const linhaProb = (i) => (i.estado === 'falhou'
    ? `🔴 <b>${esc(nomeDe(i.chave))}</b> — falhou em ${dh(i.falha.em)}: <span class="sd-muted">${esc(i.falha.msg)}</span>`
    : `🟡 <b>${esc(nomeDe(i.chave))}</b> — deveria ter rodado em <b>${dh(i.previsto)}</b> e não rodou${i.disparo ? ` <span class="sd-muted">(último disparo: ${dh(i.disparo)})</span>` : ''}`) + btnRodar(i);
  const problemas = [...falhas, ...perdidos].map(linhaProb);
  const nota = problemas.length
    ? '<span class="sd-muted">"Não rodou" = o robô estava fora do ar, travado ou reiniciou depois do horário. <b>▶️ Rodar agora</b> pede ao robô para rodar o envio na hora (o resultado aparece ao lado e no <a href="/hoje">Log</a>). Falhas somem daqui no próximo horário do envio (ou depois de 24h).</span>' + SCRIPT_RODAR
    : '';
  const resumo = `${itens.length} envio(s) ligado(s) conferido(s): ${itens.length - falhas.length - perdidos.length} em dia${perdidos.length ? `, <b>${perdidos.length} não rodou</b>` : ''}${falhas.length ? `, <b>${falhas.length} falhou</b>` : ''}.`;
  // PAI-13: o ▶️ Rodar agora aparece em TODA linha da tabela (não só quando falhou),
  // para forçar um envio na hora — ex.: depois de atualizar o robô (decisão do dono, 14/12/2026).
  const tabela = itens.map(i => `<tr><td>${i.estado === 'falhou' ? '🔴' : i.estado === 'perdeu' ? '🟡' : i.estado === 'aguardando' ? '⚪' : '🟢'} ${esc(nomeDe(i.chave))}</td><td class="sd-muted">${i.previsto ? dh(i.previsto) : '—'}</td><td class="sd-muted">${i.disparo ? dh(i.disparo) : 'ainda não'}</td><td>${btnRodar(i, true)}</td></tr>`).join('');
  const todos = `<details><summary class="sd-muted" style="cursor:pointer">Ver todos os horários</summary><div><table style="width:100%;font-size:.84rem;margin-top:6px"><tr><th style="text-align:left">Envio</th><th style="text-align:left">Último horário previsto</th><th style="text-align:left">Último disparo</th><th></th></tr>${tabela}</table></div><span class="sd-muted">Conferindo desde ${dh(sit.desde)} · robô iniciado em ${dh(sit.boot)}. <b>▶️ Rodar</b> pede ao robô para rodar o envio na hora (o resultado aparece embaixo do botão e no <a href="/hoje">Log</a>).</span>${problemas.length ? '' : SCRIPT_RODAR}</details>`;
  return { itens, falhas, perdidos, cor, pill, resumo, problemas, nota, todos };
}

module.exports = { envioProblemas, TIT_EXTRA, RODAR };
