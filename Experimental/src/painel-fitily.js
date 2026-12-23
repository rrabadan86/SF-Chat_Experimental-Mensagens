/**
 * painel-fitily.js — tela WhatsApp → Configuração → 🔄 Sistema de gestão (só admin).
 * Migração EVO → Fitily, etapa 1: salvar a chave do Fitily, testar a conexão, ver a
 * comparação EVO × Fitily e escolher a origem das leads no Fitily. O sistema em uso
 * continua sendo o EVO (FIT-02). Rotas em painel-mensagens.js (/wa/fitily*).
 */
const api = require('./fitily-api');
const fonte = require('./fonte-gestao');
const comparacao = require('./fitily-comparar');
const ensaio = require('./fitily-ensaio');
const assinaturas = require('./fitily-assinaturas-evo');
const E = require('./painel-estado');
const { esc, infoI, chrome, uiTopo } = require('./painel-base');
const { uiTabela, jsonScript } = require('./painel-componentes');

const quando = (ms) => ms ? new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const diaBR = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? `${m[3]}/${m[2]}` : esc(d); };
const reais = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const SIT = { agendada: '⏳ agendada', veio: '✅ veio', faltou: '❌ faltou', cancelada: '🚫 cancelada' };
const MIGR_ARQ = require('path').resolve(__dirname, '..', 'data', 'fitily-migracao-exp.json');
const SIT_MIGR = { vai: '✅ vai para o Fitily', migrada: '✅ migrada', ja_no_fitily: '✅ já estava no Fitily', sem_dados: '📞 recepção marca (sem telefone)', sem_email: '✉️ recepção marca (sem e-mail)', sem_turma: '⚠️ sem aula no Fitily', recusada: '🚫 não pode marcar', erro: '❌ erro' };
function ultimaMigracao() { try { return JSON.parse(require('fs').readFileSync(MIGR_ARQ, 'utf8')) || null; } catch (_) { return null; } }

// Cartão pequeno na Configuração do WhatsApp (só admin), que leva à tela.
function cardLink() {
  const sess = E._navSess || { admin: true };
  if (!sess.admin) return '';
  const tem = !!api.chave();
  const ult = comparacao.ultima();
  const emFitily = fonte.sistema() === 'fitily';
  const selo = emFitily ? `<span class="sd-pill sd-ok" style="margin-left:auto">🟢 no Fitily desde ${esc(diaBR(fonte.ler().desde))}</span>`
    : tem ? '<span class="sd-pill sd-ok" style="margin-left:auto">🟢 Fitily ligado (comparando)</span>' : '<span class="sd-pill sd-warn" style="margin-left:auto">⚪ só EVO</span>';
  return `<div class="card" id="cardFitily"><div class="chead" style="margin-bottom:2px"><h2 style="font-size:.98rem">🔄 Sistema de gestão: EVO e Fitily</h2>${selo}</div>
    <p class="quando" style="margin:2px 0 8px">Migração para o Fitily: chave da API, comparação diária com o EVO e origem das leads.${ult && ult.em ? ' Última comparação: ' + esc(quando(ult.em)) + '.' : ''}</p>
    <a class="ui-btn" href="/wa/fitily">Abrir</a></div>`;
}

function blocoNumeros(r) {
  const a = r.alunas || {}, x = r.experimentais || {}, c = r.cobrancas || {}, au = r.aulas || {};
  const st = (n, l, info) => `<div class="stat"><div class="n">${n == null ? '—' : esc(n)}</div><div class="l">${l} ${infoI(info)}</div></div>`;
  return `<div class="stats">
    ${st((a.evo || {}).total, 'ativas no EVO', 'Alunas ativas da última foto do EVO (05:25), o mesmo número de Indicadores → Alunas ativas. Circuito e VIP não contam. Foto de ' + esc(diaBR((a.evo || {}).dia) || '—') + '.')}
    ${st((a.fitily || {}).total, 'ativas no Fitily', 'Alunas ativas ou trancadas no Fitily com contrato SlimFit valendo hoje (Circuito e VIP não contam), pelo mesmo critério do EVO. O Fitily tem ' + esc((a.fitily || {}).pessoas || 0) + ' pessoas cadastradas no total.')}
    ${st(a.emAmbos, 'ativas nos dois', 'Alunas que estão ativas no EVO e no Fitily (o Fitily guarda o mesmo número de cadastro do EVO, então a conferência é exata).')}
    ${st(x.evo, 'experimentais no EVO', 'Aulas experimentais de ' + esc(diaBR(x.de)) + ' a ' + esc(diaBR(x.ate)) + ' no histórico lido do EVO toda noite.')}
    ${st(x.fitily, 'experimentais no Fitily', 'Aulas experimentais do mesmo período no Fitily.')}
    ${st(c.vencidas, 'mensalidades vencidas no Fitily', 'Mensalidades com vencimento de ' + esc(diaBR(c.de)) + ' em diante que o Fitily marca como vencidas: ' + esc(reais(c.vencidasCents)) + '. A cobrança do robô ainda lê o EVO.')}
    ${st(au.total, 'aulas nos próximos 7 dias', 'Aulas na grade do Fitily de ' + esc(diaBR(au.de)) + ' a ' + esc(diaBR(au.ate)) + (au.circuito ? ', ' + esc(au.circuito) + ' de Circuito.' : '.'))}
  </div>`;
}

function listas(r) {
  const a = r.alunas || {}, x = r.experimentais || {};
  const det = (id, tit, n, corpo, aberto) => `<details class="acc-sec" id="${id}"${aberto ? ' open' : ''}><summary>${tit} <small>· ${n}</small></summary><div class="card">${corpo}</div></details>`;
  const tabAl = (id, linhas, colExtra) => uiTabela({ id, linhas, busca: 'Buscar aluna…', vazio: 'Nenhuma diferença. 🎉', ordem: { chave: 'nome' },
    colunas: [
      { chave: 'nome', titulo: 'Aluna', celular: 'titulo' },
      { chave: 'id', titulo: 'Nº no EVO', info: 'Número do cadastro no EVO (o Fitily guarda o mesmo).' },
      ...colExtra,
    ] });
  const tabExp = (id, linhas, cols) => uiTabela({ id, linhas, busca: 'Buscar…', vazio: 'Nenhuma diferença. 🎉', ordem: { chave: 'dia' },
    colunas: [
      { chave: 'dia', titulo: 'Dia' }, { chave: 'hora', titulo: 'Hora' }, { chave: 'nome', titulo: 'Pessoa', celular: 'titulo' }, ...cols,
    ] });
  const linhaExp = (e) => ({ dia: { valor: e.dia, html: diaBR(e.dia) }, hora: e.hora, nome: e.nome, situacao: SIT[e.situacao] || e.situacao, evo: SIT[e.evo] || e.evo, fitily: SIT[e.fitily] || e.fitily });
  return det('fiSoEvo', '🟠 Ativas no EVO que não estão ativas no Fitily', (a.soEvo || []).length,
    tabAl('tbFiSoEvo', (a.soEvo || []).map(p => ({ nome: p.nome, id: p.id, fitily: p.fitily })),
      [{ chave: 'fitily', titulo: 'No Fitily', info: 'Como a aluna aparece no Fitily hoje.' }]), (a.soEvo || []).length > 0)
    + det('fiSoFit', '🔵 Ativas no Fitily que não estão ativas no EVO', (a.soFitily || []).length,
      tabAl('tbFiSoFit', (a.soFitily || []).map(p => ({ nome: p.nome, id: p.id, plano: p.plano, evo: p.evo })),
        [{ chave: 'plano', titulo: 'Plano no Fitily', info: 'Contrato SlimFit valendo hoje no Fitily.' }, { chave: 'evo', titulo: 'No EVO', info: 'Por que não entrou na conta: não está nas ativas da foto do EVO, ou foi cadastrada direto no Fitily (sem número do EVO).' }]))
    + det('fiExpEvo', '🟠 Experimentais só no EVO', (x.soEvo || []).length,
      tabExp('tbFiExpEvo', (x.soEvo || []).map(linhaExp), [{ chave: 'situacao', titulo: 'No EVO', info: 'Situação da aula no EVO.' }]))
    + det('fiExpFit', '🔵 Experimentais só no Fitily', (x.soFitily || []).length,
      tabExp('tbFiExpFit', (x.soFitily || []).map(linhaExp), [{ chave: 'situacao', titulo: 'No Fitily', info: 'Situação da aula no Fitily.' }]))
    + det('fiExpSit', '⚠️ Experimentais com situação diferente', (x.situacaoDiferente || []).length,
      tabExp('tbFiExpSit', (x.situacaoDiferente || []).map(linhaExp), [{ chave: 'evo', titulo: 'No EVO', info: 'Situação no EVO.' }, { chave: 'fitily', titulo: 'No Fitily', info: 'Situação no Fitily.' }]));
}

// Ensaio (FIT-07): quem o robô avisaria hoje se a loja já estivesse no Fitily.
function cardEnsaio(tem) {
  const r = ensaio.ultimo();
  const nomes = Object.fromEntries(ensaio.ENVIOS);
  const st = (k, l) => `<div class="stat"><div class="n">${esc((r.totais || {})[k] || 0)}</div><div class="l">${esc(l)} ${infoI('Quantas pessoas receberiam este envio hoje, pela leitura do Fitily. É só um ensaio: nada foi enviado.')}</div></div>`;
  const tabela = r && r.em ? uiTabela({ id: 'tbFiEnsaio', linhas: (r.itens || []).map(i => ({ envio: nomes[i.envio] || i.envio, nome: i.nome, detalhe: i.detalhe, celular: i.celular === null ? 'vai para o grupo' : i.celular ? '✅' : '⚠️ sem celular' })),
    busca: 'Buscar pessoa ou envio…', vazio: 'Ninguém receberia mensagem hoje.', ordem: { chave: 'envio' },
    colunas: [
      { chave: 'envio', titulo: 'Envio', info: 'Qual mensagem do robô (ou lista da equipe) a pessoa receberia.' },
      { chave: 'nome', titulo: 'Pessoa', celular: 'titulo', info: 'Nome como está no Fitily.' },
      { chave: 'detalhe', titulo: 'Detalhe', info: 'Horário da aula, contrato que vence, última presença ou parcela vencida.' },
      { chave: 'celular', titulo: 'Celular', info: 'Se o Fitily tem o celular da pessoa. Sem celular, o robô não consegue mandar.' },
    ] }) : '';
  return `<div class="card" id="cardFiEnsaio">
    <div class="chead" style="margin-bottom:2px"><h2 style="font-size:.98rem">🧪 Ensaio do robô no Fitily ${infoI('Lê o Fitily com as mesmas listas que o robô vai usar depois da virada e mostra quem receberia cada mensagem hoje. <b>Não envia nada</b> e não muda nada no Fitily nem no EVO. Serve para conferir antes de ligar a loja no Fitily. A cobrança pelo robô fica desligada na loja Fitily (a baixa dos pagamentos é manual), e o "boleto vence hoje", o bloqueio do app e a antecedência do FREE não rodam na loja Fitily. O lembrete de contrato sem assinatura vale só para contrato feito no Fitily depois da virada. Ausentes e "Sentimos sua falta" usam a última presença do Fitily (que já traz o histórico do EVO). Ficam de fora os envios que dependem só das conversas do WhatsApp (2ª confirmação, encerramento, retomada), que não mudam com o Fitily.')}</h2>
      <button type="button" class="ui-btn" id="fiEnsBtn" onclick="fiEnsaio()" style="margin-left:auto"${tem ? '' : ' disabled'}>Fazer ensaio</button></div>
    ${r && r.em ? `<p class="quando" style="margin:2px 0 0">Último ensaio: <b>${esc(quando(r.em))}</b>. Nada foi enviado.</p>` : `<p class="vazio" style="margin:6px 0 0">${tem ? 'Ainda não ensaiou. Clique em "Fazer ensaio".' : 'Salve a chave do Fitily para ensaiar.'}</p>`}
    ${r && (r.erros || []).length ? `<div class="aviso err" style="margin:10px 0 0">⚠️ Parte do ensaio não deu certo: ${(r.erros || []).map(e => esc((nomes[e.envio] || e.envio) + ': ' + e.erro)).join(' · ')}</div>` : ''}
    ${r && (r.avisos || []).length ? `<div class="aviso" style="margin:10px 0 0">${(r.avisos || []).map(a => 'ℹ️ ' + esc(a)).join('<br>')}</div>` : ''}
    <p class="quando" id="fiEnsMsg" style="margin:8px 0 0"></p>
  </div>
  ${r && r.em ? `<div class="stats">${ensaio.ENVIOS.map(([k, l]) => st(k, l)).join('')}</div><div class="card">${tabela}</div>` : ''}`;
}

// FIT-02: virada desta loja (só admin). Para o Fitily: chave + origens dos 3 canais.
function cardVirada(tem, cfg) {
  const emFitily = fonte.sistema() === 'fitily';
  const origensOk = fonte.CANAIS.every(([c]) => cfg.origens[c]);
  const ens = ensaio.ultimo();
  const item = (ok, txt) => `<li style="margin:4px 0">${ok ? '✅' : '⬜'} ${txt}</li>`;
  if (emFitily) return `<div class="card" id="cardFiVirada">
    <div class="chead" style="margin-bottom:2px"><h2 style="font-size:.98rem">🚀 Esta loja está no Fitily ${infoI('Desde a virada, o robô, a SoFIA, o formulário e o Cadastro Express leem e marcam no Fitily. Cobrança pelo robô, "boleto vence hoje", bloqueio do app, antecedência do FREE, grade de fixas e pagamento dos professores não rodam na loja Fitily (FIT-07). Voltar para o EVO só faz sentido enquanto o EVO desta loja existir.')}</h2><span class="sd-pill sd-ok" style="margin-left:auto">desde ${esc(diaBR(cfg.desde))}</span></div>
    <p class="quando" style="margin:2px 0 8px">Leitura e agendamento pelo Fitily desde <b>${esc(diaBR(cfg.desde))}</b>.</p>
    <button type="button" class="ui-btn sec" onclick="fiVirar('evo')">Voltar para o EVO</button>
    <p class="quando" id="fiVirMsg" style="margin:8px 0 0"></p></div>`;
  const mig = ultimaMigracao();
  const simulado = !!(mig && mig.agendaGuardada);
  const pode = tem && origensOk && simulado;
  return `<div class="card" id="cardFiVirada">
    <div class="chead" style="margin-bottom:2px"><h2 style="font-size:.98rem">🚀 Virar esta loja para o Fitily ${infoI('Depois da virada, o robô, a SoFIA, o formulário e o Cadastro Express passam a ler e marcar no Fitily — nada mais no EVO. Faça à noite, fora do horário de envio. Em seguida, migre as experimentais (cartão abaixo). Dá para voltar para o EVO enquanto o EVO da loja existir.')}</h2><span class="sd-pill sd-warn" style="margin-left:auto">no EVO</span></div>
    <ul style="margin:4px 0 10px;padding-left:4px;list-style:none">
      ${item(tem, 'Chave do Fitily salva')}
      ${item(origensOk, 'Origem das leads escolhida para SoFIA, formulário e Express')}
      ${item(!!(ens && ens.em), 'Ensaio do robô conferido' + (ens && ens.em ? ' (' + esc(quando(ens.em)) + ')' : ' (recomendado)'))}
      ${item(simulado, 'Experimentais simuladas (guarda a agenda do EVO para a migração)' + (simulado ? ' (' + esc(quando(Date.parse(mig.agendaGuardada))) + ')' : ''))}
    </ul>
    <button type="button" class="save" style="padding:8px 18px" onclick="fiVirar('fitily')"${pode ? '' : ' disabled'}>Virar para o Fitily</button>
    <p class="quando" id="fiVirMsg" style="margin:8px 0 0"></p></div>`;
}

// FIT-08: experimentais futuras do EVO → Fitily (simular / migrar).
function cardMigracao(tem) {
  const emFitily = fonte.sistema() === 'fitily';
  const m = ultimaMigracao();
  const itens = (m && m.itens) || [];
  const nascPadrao = itens.filter(i => i.situacao === 'migrada' && i.nascimentoPadrao);
  const recepcao = itens.filter(i => ['sem_dados', 'sem_email', 'sem_turma', 'recusada', 'erro'].includes(i.situacao));
  const tab = (id, linhas, vazio) => uiTabela({ id, linhas: linhas.map(i => ({ dia: { valor: i.dia + ' ' + i.hora, html: diaBR(i.dia) + ' ' + esc(i.hora) }, nome: i.nome, tel: i.telefone || '', situacao: SIT_MIGR[i.situacao] || i.situacao, motivo: i.motivo || (i.nascimentoPadrao ? 'Lead nova sem data de nascimento: entra com 01/01/2000.' : '') })),
    busca: 'Buscar pessoa…', vazio, ordem: { chave: 'dia' },
    colunas: [
      { chave: 'dia', titulo: 'Aula', info: 'Dia e horário da aula experimental.' },
      { chave: 'nome', titulo: 'Pessoa', celular: 'titulo' },
      { chave: 'tel', titulo: 'Telefone', info: 'Só o fim do número.' },
      { chave: 'situacao', titulo: 'Situação', info: 'O que acontece (ou aconteceu) com esta aula na migração.' },
      { chave: 'motivo', titulo: 'Observação', info: 'Por que a recepção precisa agir, ou o aviso da data de nascimento padrão.' },
    ] });
  const t = (m && m.totais) || {};
  return `<div class="card" id="cardFiMigr">
    <div class="chead" style="margin-bottom:2px"><h2 style="font-size:.98rem">📦 Migrar as experimentais do EVO ${infoI('Leva para o Fitily as aulas experimentais já marcadas no EVO de agora em diante (a agenda que o robô leu do EVO esta noite, mais os agendamentos do formulário, da SoFIA e do Express). Telefone, e-mail e nascimento vêm do nosso registro de agendamentos; de quem marcou direto no EVO, do cadastro do EVO (só leitura, no Simular antes da virada). Lead nova sem data de nascimento entra com <b>01/01/2000</b> e fica na lista "Nascimento a confirmar" — o robô não manda parabéns nessa data. Sem telefone, lead nova sem e-mail, aula que não existe no Fitily e telefone de aluna ou de outra pessoa ficam para a recepção. Simular não grava nada; Migrar só marca no Fitily (não mexe no EVO) e não marca duas vezes.')}</h2></div>
    <p class="quando" style="margin:2px 0 8px">${emFitily
      ? (m && m.agendaGuardada ? `Usa a agenda do EVO guardada em <b>${esc(quando(Date.parse(m.agendaGuardada)))}</b>, antes da virada.` : '⚠️ A agenda do EVO não foi guardada antes da virada: volte para o EVO, rode o "Histórico de experimentais", simule e vire de novo.')
      : 'Antes de virar: rode o "Histórico de experimentais" em Envios automáticos (lê o EVO de novo) e clique em Simular — a simulação guarda a agenda do EVO que a migração vai usar depois da virada.'}</p>
    <div class="ui-linha"><button type="button" class="ui-btn sec" id="fiMigSim" onclick="fiMigrar(false)"${tem ? '' : ' disabled'}>Simular</button>
      <button type="button" class="save" id="fiMigExe" style="padding:8px 18px" onclick="fiMigrar(true)"${tem && emFitily && m && m.em ? '' : ' disabled'}>Migrar agora</button>
      ${emFitily ? '' : '<span class="quando" style="margin:0">"Migrar agora" libera depois da virada.</span>'}</div>
    <p class="quando" id="fiMigMsg" style="margin:8px 0 0"></p>
    ${m && m.em ? `<p class="quando" style="margin:8px 0 0">${m.executado ? 'Última migração' : 'Última simulação'}: <b>${esc(quando(Date.parse(m.em)))}</b> · ${esc(itens.length)} aulas · ${Object.entries(t).map(([k, n]) => esc((SIT_MIGR[k] || k) + ': ' + n)).join(' · ')}</p>` : ''}
  </div>
  ${m && m.em ? `<details class="acc-sec" id="fiMigTodas"${recepcao.length ? '' : ' open'}><summary>📋 Todas as aulas <small>· ${esc(itens.length)}</small></summary><div class="card">${tab('tbFiMig', itens, 'Nenhuma experimental futura no EVO.')}</div></details>
  <details class="acc-sec" id="fiMigRecep"${recepcao.length ? ' open' : ''}><summary>🙋 A recepção marca no Fitily <small>· ${esc(recepcao.length)}</small></summary><div class="card">${tab('tbFiMigRec', recepcao, 'Nada para a recepção. 🎉')}</div></details>
  <details class="acc-sec" id="fiMigNasc"${nascPadrao.length ? ' open' : ''}><summary>🎂 Nascimento a confirmar <small>· ${esc(nascPadrao.length)}</small></summary><div class="card"><p class="quando" style="margin:0 0 8px">Entraram no Fitily com 01/01/2000. Pergunte a data no dia da aula e corrija no cadastro do Fitily.</p>${tab('tbFiMigNasc', nascPadrao, 'Ninguém com a data padrão.')}</div></details>` : ''}`;
}

// FIT-09: assinaturas do EVO × Fitily — lista para a recepção marcar à mão no Fitily.
function cardAssinaturas(tem) {
  const r = assinaturas.ultima();
  const itens = (r && r.itens) || [];
  const t = (r && r.totais) || {};
  const simNao = (v) => v === null ? '—' : (v ? '✅ sim' : '❌ não');
  const tab = (id, lista, vazio) => uiTabela({ id, busca: 'Buscar aluna…', vazio, ordem: { chave: 'nome' },
    linhas: lista.map(i => ({ nome: i.nome, plano: i.plano, fim: { valor: i.fim, html: diaBR(i.fim) }, evo: simNao(i.assinadoEvo), fitily: i.fitily, obs: i.obs || '' })),
    colunas: [
      { chave: 'nome', titulo: 'Aluna', celular: 'titulo' },
      { chave: 'plano', titulo: 'Plano', info: 'Contrato valendo hoje no EVO.' },
      { chave: 'fim', titulo: 'Fim', info: 'Fim do contrato no EVO.' },
      { chave: 'evo', titulo: 'Assinado no EVO', info: 'O que a API do EVO informa (campo de assinatura do contrato).' },
      { chave: 'fitily', titulo: 'No Fitily', info: 'Situação da assinatura do mesmo contrato no Fitily.' },
      { chave: 'obs', titulo: 'Observação', info: 'Por que conferir à mão.' },
    ] });
  const baixar = (k) => `<a class="ui-btn sec" style="text-decoration:none" href="/wa/fitily/assinaturas.csv?lista=${k}" download>⬇️ Baixar planilha</a>`;
  const secao = (k, aberta, vazio) => `<details class="acc-sec" id="fiAss-${k}"${aberta ? ' open' : ''}><summary>${esc(assinaturas.LISTAS[k])} <small>· ${esc(t[k] || 0)}</small></summary><div class="card">${(t[k] || 0) ? `<div class="ui-linha" style="margin:0 0 8px">${baixar(k)}</div>` : ''}${tab('tbFiAss-' + k, itens.filter(i => i.lista === k), vazio)}</div></details>`;
  return `<div class="card" id="cardFiAss">
    <div class="chead" style="margin-bottom:2px"><h2 style="font-size:.98rem">✍️ Assinaturas: EVO × Fitily ${infoI('Na migração os contratos foram para o Fitily sem a assinatura: quem assinou no EVO aparece como pendente lá. A integração do Fitily não consegue marcar contrato como assinado, então a recepção marca à mão, seguindo a lista "Assinou no EVO". Só lê o EVO e o Fitily: não envia nada nem grava em nenhum dos dois. Contratos valendo hoje de quem está ativa no EVO.')}</h2>
      <button type="button" class="save" id="fiAssBtn" style="margin-left:auto;padding:6px 14px" onclick="fiAssinaturas()"${tem ? '' : ' disabled'}>Comparar assinaturas</button></div>
    ${r && r.em ? `<p class="quando" style="margin:2px 0 0">Última comparação: <b>${esc(quando(Date.parse(r.em)))}</b> · ${esc(itens.length)} contratos de ${esc(r.ativasEvo || 0)} ativas no EVO.</p>` : `<p class="vazio" style="margin:6px 0 0">${tem ? 'Ainda não comparou. Clique em "Comparar assinaturas".' : 'Salve a chave do Fitily para comparar.'}</p>`}
    ${r && r.ok === false && r.erro ? `<div class="aviso err" style="margin:10px 0 0">⚠️ A última tentativa${r.erroEm ? ' (' + esc(quando(Date.parse(r.erroEm))) + ')' : ''} não deu certo: ${esc(r.erro)}</div>` : ''}
    <p class="quando" id="fiAssMsg" style="margin:8px 0 0"></p>
  </div>
  ${r && r.em ? secao('marcar', true, 'Ninguém para marcar. 🎉') + secao('naoAssinou', false, 'Todas assinaram no EVO.') + secao('conferir', false, 'Nada para conferir.') + secao('ok', false, 'Nenhum contrato assinado nos dois ainda.') : ''}`;
}

function pagina() {
  const tem = !!api.chave();
  const cfg = fonte.ler();
  const r = comparacao.ultima();
  const selo = tem ? '<span class="sd-pill sd-ok">🟢 configurada</span>' : '<span class="sd-pill sd-warn">⚪ não configurada</span>';

  const topo = uiTopo({
    titulo: '🔄 Sistema de gestão',
    sub: fonte.sistema() === 'fitily'
      ? `Sistema em uso nesta unidade: <b>Fitily</b>, desde ${esc(diaBR(cfg.desde))}. O robô, a SoFIA, o formulário e o Cadastro Express leem e marcam no Fitily.`
      : 'Sistema em uso nesta unidade: <b>EVO</b>. O Fitily está em <b>modo comparação</b>: o painel lê o Fitily e mostra onde ele não bate com o EVO, sem mudar nada no robô, na SoFIA ou no formulário. Quando estiver tudo conferido, vire a loja no cartão "Virar esta loja para o Fitily".',
    acoes: '<a class="ui-btn sec" href="/?view=config">← Configuração</a>',
  });

  const cardChave = `<div class="card" id="cardFiChave">
    <div class="chead" style="margin-bottom:2px"><h2 style="font-size:.98rem">🔑 Chave da API do Fitily ${infoI('A gerente cria a chave no Fitily, em <b>Ferramentas → Integrações</b> (com leitura e escrita). Cada unidade tem a sua. Depois de salva, a chave nunca mais aparece na tela; para trocar, cole a nova. Fica guardada só no servidor desta unidade.')}</h2><span style="margin-left:auto">${selo}</span></div>
    <p class="quando" style="margin:2px 0 8px">${tem ? 'A chave está salva. Use "Testar conexão" para conferir.' : 'Cole aqui a chave que começa com <code>ffk_</code>.'}</p>
    <form id="fiChaveForm" onsubmit="fiSalvarChave(event)" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <input id="fiChave" name="fiChave" type="password" autocomplete="off" spellcheck="false" placeholder="${tem ? 'colar uma chave nova' : 'ffk_…'}" style="flex:1;min-width:200px;max-width:420px">
      <button type="submit" class="save" id="fiChaveBtn" style="padding:8px 18px">Salvar chave</button>
      <button type="button" class="ui-btn sec" id="fiTestarBtn" onclick="fiTestar()"${tem ? '' : ' disabled'}>Testar conexão</button>
    </form>
    <p class="quando" id="fiChaveMsg" style="margin:8px 0 0"></p>
  </div>`;

  const cardComp = `<div class="card" id="cardFiComp">
    <div class="chead" style="margin-bottom:2px"><h2 style="font-size:.98rem">🔍 Comparação EVO × Fitily ${infoI('Todo dia às 06:20 (depois da foto das alunas ativas do EVO) o robô lê o Fitily e compara. Só lê: não envia mensagem e não muda nada no Fitily nem no EVO. O botão "Comparar agora" faz o mesmo na hora. Depois da virada a comparação diária não roda mais (o EVO deixa de ser atualizado); o botão continua.')}</h2>
      <button type="button" class="ui-btn" id="fiCompBtn" onclick="fiComparar()" style="margin-left:auto"${tem ? '' : ' disabled'}>Comparar agora</button></div>
    ${r && r.em ? `<p class="quando" style="margin:2px 0 0">Última comparação: <b>${esc(quando(r.em))}</b>.</p>` : `<p class="vazio" style="margin:6px 0 0">${tem ? 'Ainda não comparou. Clique em "Comparar agora".' : 'Salve a chave do Fitily para começar a comparar.'}</p>`}
    ${r && r.ok === false && r.erro ? `<div class="aviso err" style="margin:10px 0 0">⚠️ A última tentativa (${esc(quando(r.erroEm))}) não deu certo: ${esc(r.erro)}${r.em ? ' Os números abaixo são da comparação anterior.' : ''}</div>` : ''}
    <p class="quando" id="fiCompMsg" style="margin:8px 0 0"></p>
  </div>
  ${r && r.em ? blocoNumeros(r) + listas(r) : ''}`;

  const opcoes = cfg.origensLista;
  const sel = (canal, rot) => `<label style="display:flex;flex-direction:column;gap:4px;flex:1 1 200px;min-width:0"><span class="quando" style="margin:0">${esc(rot)}</span>
    <select id="fo-${canal}" name="${canal}"${opcoes.length ? '' : ' disabled'}><option value="">— escolher —</option>${opcoes.map(o => `<option value="${esc(o.id)}"${cfg.origens[canal] === o.id ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`;
  const cardOrig = `<div class="card" id="cardFiOrig">
    <div class="chead" style="margin-bottom:2px"><h2 style="font-size:.98rem">🏷️ Origem das leads no Fitily ${infoI('O Fitily pede uma origem para cada lead cadastrada. Ela serve só para os relatórios do Fitily: o funil e os indicadores do painel continuam com as nossas origens. Dá para trocar quando quiser. Vale quando o agendamento passar a ser feito no Fitily (próxima etapa).')}</h2></div>
    ${opcoes.length ? '' : '<p class="vazio" style="margin:6px 0 8px">Clique em "Testar conexão" para trazer a lista de origens do Fitily.</p>'}
    <form id="fiOrigForm" onsubmit="fiSalvarOrigens(event)">
      <div style="display:flex;gap:10px;flex-wrap:wrap">${fonte.CANAIS.map(([c, rot]) => sel(c, rot)).join('')}</div>
      <button type="submit" class="save" style="margin-top:10px;padding:8px 18px"${opcoes.length ? '' : ' disabled'}>Salvar origens</button>
    </form>
  </div>`;

  const script = `<script>
  function fiMsg(id,txt,ok){ var m=document.getElementById(id); if(!m) return; m.style.color=ok?'var(--ok)':''; m.textContent=txt; }
  async function fiPost(url,dados){ var r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(dados||{})}); return r.json(); }
  async function fiSalvarChave(ev){
    ev.preventDefault();
    var f=document.getElementById('fiChaveForm'), inp=document.getElementById('fiChave'), btn=document.getElementById('fiChaveBtn');
    if(!(inp.value||'').trim()){ inp.focus(); return; }
    btn.disabled=true; fiMsg('fiChaveMsg','Salvando e testando…');
    try{ var d=await fiPost('/wa/fitily/chave',{chave:inp.value}); if(!sfSalvou(d,f)){ fiMsg('fiChaveMsg',''); return; }
      inp.value=''; fiMsg('fiChaveMsg','✅ Chave salva e testada: '+d.resumo,true); setTimeout(function(){ location.reload(); },1500);
    }catch(e){ fiMsg('fiChaveMsg',''); sfErroSalvar('Não consegui salvar: '+(e.message||'erro de rede'),{campo:'fiChave',form:f}); }
    finally{ btn.disabled=false; }
  }
  async function fiTestar(){
    var b=document.getElementById('fiTestarBtn'); b.disabled=true; fiMsg('fiChaveMsg','Testando…');
    try{ var d=await fiPost('/wa/fitily/testar'); if(!sfSalvou(d)){ fiMsg('fiChaveMsg',''); return; } fiMsg('fiChaveMsg','✅ '+d.resumo,true); setTimeout(function(){ location.reload(); },1500); }
    catch(e){ fiMsg('fiChaveMsg',''); sfErroSalvar('Não consegui testar: '+(e.message||'erro de rede')); }
    finally{ b.disabled=false; }
  }
  async function fiComparar(){
    var b=document.getElementById('fiCompBtn'); b.disabled=true; fiMsg('fiCompMsg','Lendo o Fitily e comparando… (pode levar alguns segundos)');
    try{ var d=await fiPost('/wa/fitily/comparar'); if(!sfSalvou(d)){ fiMsg('fiCompMsg',''); return; } location.reload(); }
    catch(e){ fiMsg('fiCompMsg',''); sfErroSalvar('Não consegui comparar: '+(e.message||'erro de rede')); }
    finally{ b.disabled=false; }
  }
  async function fiAssinaturas(){
    var b=document.getElementById('fiAssBtn'); b.disabled=true; fiMsg('fiAssMsg','Lendo o EVO e o Fitily… (pode levar até 1 minuto; nada é gravado)');
    try{ var d=await fiPost('/wa/fitily/assinaturas'); if(!sfSalvou(d)){ fiMsg('fiAssMsg',''); return; } location.reload(); }
    catch(e){ fiMsg('fiAssMsg',''); sfErroSalvar('Não consegui comparar: '+(e.message||'erro de rede')); }
    finally{ b.disabled=false; }
  }
  window.fiAssinaturas=fiAssinaturas;
  async function fiEnsaio(){
    var b=document.getElementById('fiEnsBtn'); b.disabled=true; fiMsg('fiEnsMsg','Lendo o Fitily… (nada será enviado)');
    try{ var d=await fiPost('/wa/fitily/ensaio'); if(!sfSalvou(d)){ fiMsg('fiEnsMsg',''); return; } location.reload(); }
    catch(e){ fiMsg('fiEnsMsg',''); sfErroSalvar('Não consegui fazer o ensaio: '+(e.message||'erro de rede')); }
    finally{ b.disabled=false; }
  }
  async function fiVirar(para){
    var txt = para==='fitily'
      ? 'Virar esta loja para o Fitily agora?\\n\\nO robô, a SoFIA, o formulário e o Cadastro Express passam a ler e marcar no Fitily. Faça fora do horário de envio. Depois, migre as experimentais.'
      : 'Voltar esta loja para o EVO?\\n\\nO robô, a SoFIA, o formulário e o Cadastro Express voltam a ler e marcar no EVO.';
    if(!confirm(txt)) return;
    fiMsg('fiVirMsg', para==='fitily' ? 'Virando…' : 'Voltando…');
    try{ var d=await fiPost('/wa/fitily/virada',{para:para}); if(!sfSalvou(d)){ fiMsg('fiVirMsg',''); return; } location.reload(); }
    catch(e){ fiMsg('fiVirMsg',''); sfErroSalvar('Não consegui: '+(e.message||'erro de rede')); }
  }
  async function fiMigrar(executar){
    if(executar && !confirm('Marcar no Fitily as experimentais da simulação que estão como "vai para o Fitily"?\\n\\nNão mexe no EVO e não marca ninguém duas vezes.')) return;
    var b=document.getElementById(executar?'fiMigExe':'fiMigSim'); b.disabled=true;
    fiMsg('fiMigMsg', executar ? 'Migrando… (pode levar alguns minutos)' : 'Simulando… (nada será gravado)');
    try{ var d=await fiPost('/wa/fitily/migrar',{executar:!!executar}); if(!sfSalvou(d)){ fiMsg('fiMigMsg',''); return; } location.reload(); }
    catch(e){ fiMsg('fiMigMsg',''); sfErroSalvar('Não consegui: '+(e.message||'erro de rede')); }
    finally{ b.disabled=false; }
  }
  async function fiSalvarOrigens(ev){
    ev.preventDefault(); var f=document.getElementById('fiOrigForm'); var dados={};
    ${jsonScript(fonte.CANAIS.map(c => c[0]))}.forEach(function(c){ var s=document.getElementById('fo-'+c); dados[c]=s?s.value:''; });
    try{ var d=await fiPost('/wa/fitily/origens',dados); if(!sfSalvou(d,f)) return; location.reload(); }
    catch(e){ sfErroSalvar('Não consegui salvar: '+(e.message||'erro de rede'),{form:f}); }
  }
  </script>`;

  const subnav = require('./painel-whatsapp').subnavMensagens('config'); // (aqui: o painel-whatsapp também usa este arquivo)
  const corpo = `<div class="wrap">${subnav}${topo}${cardVirada(tem, cfg)}${cardMigracao(tem)}${cardAssinaturas(tem)}${cardChave}${cardComp}${cardEnsaio(tem)}${cardOrig}</div>${script}`;
  return chrome({ tab: 'Sistema de gestão', h1: 'Sistema de gestão — EVO e Fitily', p: 'Migração para o Fitily: chave, comparação com o EVO e origem das leads.' }, 'msg', corpo);
}

module.exports = { pagina, cardLink, blocoNumeros, listas, cardEnsaio, cardVirada, cardMigracao, cardAssinaturas };
