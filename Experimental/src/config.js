require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
require('./env-arquivo').preencherVazios(require('path').resolve(__dirname, '..', '.env')); // valor vazio no processo não esconde o do .env

// Login do EVO: vale SEMPRE o que está no .env (é o que o painel grava em
// "Credenciais"). O dotenv não sobrescreve variável que já existe no ambiente, e
// o "Reiniciar robô" do painel faz `pm2 restart --update-env` — que repassava ao
// robô a senha ANTIGA que o painel tinha carregado no boot dele. Resultado: senha
// trocada no EVO e o robô insistindo na velha (até estourar "excedeu tentativas").
try {
  const envArquivo = require('dotenv').parse(
    require('fs').readFileSync(require('path').resolve(__dirname, '..', '.env')));
  for (const k of ['EVO_EMAIL', 'EVO_PASSWORD']) if (envArquivo[k]) process.env[k] = envArquivo[k];
} catch (_) { /* sem .env legível → fica o que veio do ambiente */ }

function loginEvo(nome) {
  try {
    const v = require('dotenv').parse(require('fs').readFileSync(require('path').resolve(__dirname, '..', '.env')))[nome];
    if (v) return v;
  } catch (_) { /* sem .env legível → fica o que veio do ambiente */ }
  return process.env[nome];
}

// Cofre central de textos editáveis (padrão + edições do painel em data/mensagens.json).
const mensagens = require('./mensagens');

// Nome do Studio como aparece nas mensagens para a aluna. Cada franquia define o
// seu no .env (STUDIO_NOME); o padrão mantém a unidade original funcionando igual.
const STUDIO_NOME = process.env.STUDIO_NOME || 'Studio SlimFit';

// Minuto (0-59) em que ESTA unidade envia a grade ao formulário. Serve para
// ESCALONAR duas lojas no mesmo VPS (mesma conta EVO): cada uma empurra a grade
// num minuto diferente e elas NÃO estouram juntas o limite de 40 req/min do EVO.
// Padrão 0. Ex.: lagosul1 FORM_SLOTS_MINUTO=0 · lagosul2 FORM_SLOTS_MINUTO=15. NÃO use 30:
// o envio é no minuto E 30 min depois, então 0 e 30 caem nos mesmos minutos (:00/:30).
const FORM_SLOTS_MINUTO = (() => {
  const m = parseInt(process.env.FORM_SLOTS_MINUTO || '0', 10);
  return (Number.isFinite(m) && m >= 0 && m <= 59) ? m : 0;
})();

// Mapa professora → arquivo de áudio (pós-aula). O padrão é o da unidade original.
// Cada franquia pode sobrescrever no .env com AUDIO_MAP (um JSON), ex.:
//   AUDIO_MAP={"ana":"A-Ana-Pos","carla":"A-Carla-Pos"}
function mapaAudioPadrao() {
  return {
    taynara: 'A-Tay-Pós',
    luiza:   'A-Luiza-Pós',
    raissa:  'A-Raissa-Pós',
    beatriz: 'A-Bia-Pós',
    bia:     'A-Bia-Pós',
  };
}
function mapaAudio() {
  if (process.env.AUDIO_MAP) {
    try {
      return JSON.parse(process.env.AUDIO_MAP);
    } catch (e) {
      console.warn('⚠️  AUDIO_MAP inválido no .env (usando o mapa padrão):', e.message);
    }
  }
  return mapaAudioPadrao();
}

const config = {
  evo: {
    url: process.env.EVO_URL || 'https://slimfit.w12app.com.br',
    // Lidos do .env NA HORA de cada login (não só quando o robô liga): a senha
    // trocada no painel vale já no próximo job, sem reiniciar o robô.
    get email() { return loginEvo('EVO_EMAIL'); },
    get password() { return loginEvo('EVO_PASSWORD'); },
    loginPath: process.env.EVO_LOGIN_PATH || '#/acesso/slimfit/autenticacao',
    experimentalPath: process.env.EVO_EXPERIMENTAL_PATH || '#/app/slimfit/15/gerencial/aula-experimental',
  },

  puppeteer: {
    headless: process.env.HEADLESS !== 'false',
  },

  // As mensagens abaixo vêm do cofre central (src/mensagens.js), que aplica as
  // edições feitas no painel (data/mensagens.json) e, se não houver edição, usa
  // o texto padrão. Editar no painel vale já no próximo envio, sem reiniciar.

  // Mensagem para aulas de HOJE (enviada às 08:30). `aula` traz os campos da
  // turma (professor, date…) para as variáveis {professora} e {data}.
  messagesToday: (nome, horario, aula = {}) => mensagens.render('confirmacao_hoje', { nome, horario, professora: aula.professor || '', data: aula.date || '' }),

  // Mensagem para aulas de AMANHÃ (enviada às 15:30)
  messagesTomorrow: (nome, horario, aula = {}) => mensagens.render('confirmacao_amanha', { nome, horario, professora: aula.professor || '', data: aula.date || '' }),

  // Mensagem de follow-up pós aula experimental — para quem AINDA NÃO fechou
  messageFollowup: (nomeProfessora, nome) => mensagens.render('followup', { professora: nomeProfessora, nome: nome || '' }),

  // Mensagem de no-show (faltou na aula experimental) — convida a remarcar
  messageNoShow: (nome, horario) => mensagens.render('no_show', { nome, horario: horario ? ` (${horario})` : '' }),

  // Mensagem de follow-up para quem JÁ VIROU ALUNA (contrato preenchido)
  messageFollowupAluna: (nomeProfessora, nome) => mensagens.render('followup_aluna', { professora: nomeProfessora, nome: nome || '' }),

  // Áudios de follow-up (pasta e mapeamento professora → arquivo)
  audio: {
    dir: process.env.AUDIO_DIR || require('path').resolve(__dirname, '..', 'audios'),
    map: mapaAudio(),
  },

  // Cron schedules
  schedule: {
    morning:          '30 8 * * 1-6',   // 08:30 seg-sáb (confirmação hoje)
    afternoon:        '30 15 * * 0-5',  // 15:30 dom-sex (confirmação amanhã)
    renewal:          '30 14 * * *',    // 14:30 todos os dias (renovação: avisa quem vence em exatos 7 dias)
    semResposta1:     '0 11 * * 1-6',   // 11:00 seg-sáb (confirmação sem resposta: 2ª mensagem) — DESLIGADO até ligar no painel
    semResposta2:     '0 18 * * 0-5',   // 18:00 dom-sex (idem, para a confirmação de amanhã)
    semRespostaEquipe1: '30 6 * * 1-6', // 06:30 seg-sáb (lista no grupo da equipe de quem continua sem responder)
    semRespostaEquipe2: '0 13 * * 1-6', // 13:00 seg-sáb (idem)
    assinaturas:      '43 10 * * 1,3,5', // 10:43 seg/qua/sex (contrato sem assinatura: lembrete com o link) — DESLIGADO até ligar no painel
    venceHoje:        '17 9 * * 1-6',   // 09:17 seg-sáb (contrato vence hoje e não tem nada na fila) — DESLIGADO até ligar no painel
    sentimosFalta:    '37 10 * * 1',    // 10:37 segunda (ativas sem presença há 14+ dias: 1ª e 2ª mensagem) — DESLIGADO até ligar no painel
    saidaGrupos:      '47 9 * * 1-6',   // 09:47 seg-sáb (não renovou há 7 dias: retira dos grupos + mensagem) — DESLIGADO até ligar no painel
    followupMorning:  '30 10 * * 1-6',  // 10:30 seg-sáb (follow-up ontem manhã)
    followupAfternoon:'0 16 * * 1-6',   // 16:00 seg-sáb (follow-up ontem tarde)
    encerramentoManha: '45 10 * * 1-6', // 10:45 seg-sáb (encerramento: follow-up da manhã de ontem sem resposta) — DESLIGADO até ligar
    encerramentoTarde: '15 16 * * 1-6', // 16:15 seg-sáb (idem, follow-up da tarde)
    aniversariantes:  '0 8 * * *',      // 08:00 todos os dias (parabéns nos grupos)
    aniversarioEx:    '3 8 * * *',      // 08:03 todos os dias (parabéns direto p/ ex-alunas — reativação)
    planilhaAniv:     '0 14 * * *',     // 14:00 todos os dias (planilha de alunas + aniversários)
    aniversMesGrupo:  '30 5 28 * *',    // 05:30 todo dia 28 (lista de aniversariantes do mês no grupo da equipe)
    renovacoesMesGrupo: '7 9 28 * *',   // 09:07 todo dia 28 (contratos a vencer no mês seguinte no grupo da equipe)
    presentesPend:    '45 6 * * 1',     // 06:45 toda segunda (presentes de tempo de casa pendentes no grupo)
    resumoSemana:     '30 16 * * 5',    // 16:30 toda sexta (resumo da semana no grupo da equipe)
    ausentes10:       '10 6 * * 1',     // 06:10 toda segunda (alunas ausentes >10 dias no grupo da equipe)
    resumoDia:        '45 19 * * *',    // 19:45 todos os dias (resumo do dia das experimentais no grupo)
    noShowMorning:    '30 11 * * 1-6',  // 11:30 seg-sáb (faltas nas aulas da manhã → remarcar)
    boasVindas:       '7 10 * * *',     // 10:07 todos os dias (boas-vindas: aluna nova / voltou / renovou) — DESLIGADO até ligar
    indicacao30:      '22 11 * * 1-6',  // 11:22 seg-sáb (indicação: 30 dias de aluna) — DESLIGADO até ligar
    retomadaSofia:    '0 10 * * 1-6',   // 10:00 seg-sáb (retomada pelo Studio de quem parou de responder a SoFIA) — DESLIGADO até ligar
    noShowEncerraManha: '45 11 * * 1-6', // 11:45 seg-sáb (encerramento: falta da manhã de ontem sem resposta) — DESLIGADO até ligar
    noShowEncerraTarde: '50 19 * * 1-6', // 19:50 seg-sáb (idem, falta da tarde/noite)
    retomadaEncerra:  '30 10 * * 1-6',   // 10:30 seg-sáb (encerramento: retomada de ontem sem resposta) — DESLIGADO até ligar
    noShowAfternoon:  '30 19 * * 1-6',  // 19:30 seg-sáb (faltas nas aulas da tarde/noite → remarcar)
    slotsPushDia:     `${[FORM_SLOTS_MINUTO, (FORM_SLOTS_MINUTO + 30) % 60].sort((a, b) => a - b).join(',')} 7-21 * * *`,   // a cada 30 min, 07h-21h (grade fresca p/ pegar desmarcações da aluna no app; minuto escalonável p/ 2 lojas)
    slotsPushNoite:   `${FORM_SLOTS_MINUTO} 22,1,4 * * *`, // a cada ~3h de madrugada (22h, 01h, 04h) — alivia o pico do EVO
    circuitoConvoca:  '15 16 * * 3',    // 16:15 quarta (convocatória do Circuito de sábado, com a professora)
    circuitoLembrete: '15 16 * * 5',    // 16:15 sexta ("é amanhã!" no grupo Circuito Slim)
    agendadosManha:   '45 10 * * *',    // 10:45 todos os dias (envios agendados no painel — turno manhã)
    agendadosTarde:   '45 15 * * *',    // 15:45 todos os dias (envios agendados no painel — turno tarde)
    // 05:25 todo dia — foto das alunas ATIVAS (trancada conta) p/ Indicadores → Alunas ativas.
    ativasFoto: (process.env.ATIVAS_FOTO_CRON && process.env.ATIVAS_FOTO_CRON.trim().split(/\s+/).length === 5)
      ? process.env.ATIVAS_FOTO_CRON.trim()
      : '25 5 * * *',
    histExperimentais: (process.env.HIST_EXP_CRON && process.env.HIST_EXP_CRON.trim().split(/\s+/).length === 5)
      ? process.env.HIST_EXP_CRON.trim()
      : '20 2 * * *',                 // 02:20 todo dia — lê a agenda de experimentais (professora, presença, contrato) p/ Indicadores → Professoras
    comparecimento:   '0 16 * * 6',     // 16:00 sábado (cruza presença da semana no EVO → troca tags)
    inadimplentes:    '20 10 * * 1-6',  // 10:20 seg-sáb (recorrente + boleto VENCIDO há 2+ dias)
    inadimplentesHoje: '20 10 * * 1-6', // "boleto vence HOJE" — horário/dias PRÓPRIOS (independentes da cobrança acima), editáveis no painel
    // 05:40 todo dia — atualiza a grade de MATRÍCULAS FIXAS (página /grade), em horário calmo do EVO.
    // Escalonável por unidade com GRADE_FIXAS_CRON no .env (ex.: 2 lojas no mesmo servidor →
    // lagosul2 GRADE_FIXAS_CRON='47 5 * * *' pra rodar 7 min depois e não concorrer).
    gradeFixas: (process.env.GRADE_FIXAS_CRON && process.env.GRADE_FIXAS_CRON.trim().split(/\s+/).length === 5)
      ? process.env.GRADE_FIXAS_CRON.trim()
      : '40 5 * * *',
  },

  // Filtros de horário
  filters: {
    morning: { minTime: '12:00', maxTime: '23:59' },    // Hoje após 12h
    afternoon: { minTime: '00:00', maxTime: '11:30' },   // Amanhã até 11:30
  },
};

// BASE do app EVO (#/app/<tenant>/<branch>) desta unidade, derivada do
// experimentalPath (que já vem com o tenant/branch certos do .env). Os jobs que
// navegam POR DENTRO do EVO (segmentação, grade, faltantes, suspensões) devem
// montar as URLs a partir daqui — NUNCA fixar "slimfit/15" (isso era o Setor
// Bueno e fazia as outras unidades lerem os dados dele).
(function () {
  const m = /#\/app\/([^/]+)\/([^/]+)/.exec(config.evo.experimentalPath || '');
  config.evo.tenant = m ? m[1] : 'slimfit';
  config.evo.branch = m ? m[2] : '15';
  config.evo.appBase = `#/app/${config.evo.tenant}/${config.evo.branch}`;
})();

// Os áudios antigos de follow-up (pasta audios/ do repositório) são do SETOR BUENO
// (slimfit/15). Sem AUDIO_MAP no .env, o mapa padrão (Tay, Luiza, Raissa, Bia) só
// vale lá — antes valia em toda unidade (e a unidade nova "herdava" os áudios do
// Bueno, sem poder removê-los).
if (!process.env.AUDIO_MAP && !(config.evo.tenant === 'slimfit' && String(config.evo.branch) === '15')) {
  config.audio.map = {};
}

// Aplica os horários editados no painel (data/horarios.json) por cima dos
// padrões acima. Só afeta as chaves editáveis (as demais ficam intactas).
try {
  const horarios = require('./horarios');
  for (const k of Object.keys(config.schedule)) {
    config.schedule[k] = horarios.cronDe(k, config.schedule[k]);
  }
} catch (_) { /* sem overrides → usa os padrões */ }

// Nome do Studio (para banners/logs). Vem do .env (STUDIO_NOME); cada unidade
// define o seu, então os logs mostram o nome certo — nada de "Bueno" fixo.
config.STUDIO_NOME = STUDIO_NOME;
config.formSlotsMinuto = FORM_SLOTS_MINUTO;

// ===== Jobs DESLIGADOS por unidade (.env: JOBS_OFF=chave1,chave2) =============
// Algumas unidades não usam certos envios (ex.: o Lago Sul não faz Circuito nem
// "Presentes de tempo de casa"). Liste as chaves em JOBS_OFF para o robô NÃO
// agendar esses jobs e o painel mostrar que estão desativados. Chaves aceitas:
//   presentes · circuito_convocacao · circuito_lembrete  (ou "circuito" = os dois)
const _JOBS_LABEL = {
  presentes:           'Presentes de tempo de casa (grupo)',
  circuito_convocacao: 'Circuito — convocatória (quarta)',
  circuito_lembrete:   'Circuito — lembrete (sexta)',
  inadimplentes:       'Cobrança de inadimplentes',
  free_antecedencia:   'Planos FREE — desmarcação por antecedência',
};
config.jobsOff = new Set(
  String(process.env.JOBS_OFF || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
);
// true = o job DEVE rodar; false = desligado nesta unidade.
config.jobAtivo = (chave) => {
  const k = String(chave || '').toLowerCase();
  if (config.jobsOff.has(k)) return false;
  // atalho "circuito" desliga os dois do Circuito de uma vez
  if ((k === 'circuito_convocacao' || k === 'circuito_lembrete') && config.jobsOff.has('circuito')) return false;
  return true;
};
// Rótulos amigáveis dos jobs desligados — o painel usa para avisar na tela.
config.jobsDesativadosLabels = () => Object.keys(_JOBS_LABEL).filter(k => !config.jobAtivo(k)).map(k => _JOBS_LABEL[k]);

module.exports = config;
