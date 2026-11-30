# Configuração via variáveis de ambiente (.env).
# Nada de segredo fica no código: DNS/token do EVO e token do ZEE vêm do ambiente.
import os

# O python-dotenv é opcional: no VPS o robô (Node) já carrega o .env e passa as
# variáveis para o processo Python filho, então quando o pacote não está
# instalado (ex.: python3 do sistema sem dependências) seguimos com o ambiente
# que já veio pronto, em vez de quebrar na importação.
# FORM_ENV_FILE: .env de OUTRA pasta que vale primeiro (sobrepõe o .env daqui).
# Usado quando o formulário roda do repositório principal mas mantém o .env da
# instalação antiga (ex.: Bueno, que rodava de /root/sf-form-real).
_FORM_ENV_FILE = os.getenv("FORM_ENV_FILE", "").strip()
try:
    from dotenv import load_dotenv
    if _FORM_ENV_FILE and os.path.isfile(_FORM_ENV_FILE):
        load_dotenv(_FORM_ENV_FILE, override=True)
    load_dotenv()
except ModuleNotFoundError:
    # Sem o pacote python-dotenv: carrega o .env do robô na mão. Sobe a partir
    # deste arquivo procurando um .env (Experimental/.env) e aplica só o que
    # ainda não veio do ambiente (setdefault não sobrescreve o que o Node passou).
    def _apply_env_file(path):
        try:
            with open(path, encoding="utf-8") as f:
                for raw in f:
                    line = raw.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    k, v = line.split("=", 1)
                    k, v = k.strip(), v.strip()
                    if v[:1] in ('"', "'") and v[-1:] == v[:1]:
                        v = v[1:-1]                       # valor entre aspas
                    else:
                        v = v.split(" #", 1)[0].rstrip()  # tira comentário inline
                    os.environ.setdefault(k, v)
        except OSError:
            pass

    if _FORM_ENV_FILE and os.path.isfile(_FORM_ENV_FILE):
        _apply_env_file(_FORM_ENV_FILE)                   # aplicado antes → vale sobre o daqui
    _here = os.path.dirname(os.path.abspath(__file__))
    for _ in range(6):                                    # sobe até achar o .env
        _cand = os.path.join(_here, ".env")
        if os.path.isfile(_cand):
            _apply_env_file(_cand)
            break
        _here = os.path.dirname(_here)


def _clean(name: str, default: str = "") -> str:
    val = (os.getenv(name, default) or "").strip()
    # Blindagem: se alguém colou um comentário na mesma linha do .env
    # (ex.: "EVO_BRANCH_ID=    # obrigatório..."), o python-dotenv devolve o
    # comentário como valor. Tratamos um valor que começa com "#" como vazio.
    if val.startswith("#"):
        return default if not default.startswith("#") else ""
    return val


# ================= EVO =================
# Base URL oficial (campo servers[0].url do swagger). Note o "-api" no host.
EVO_BASE_URL = _clean("EVO_BASE_URL", "https://evo-integracao-api.w12app.com.br").rstrip("/")
# Autenticação Basic: usuário = DNS da academia, senha = Secret Key.
EVO_DNS = _clean("EVO_DNS")
EVO_TOKEN = _clean("EVO_TOKEN")
# Filial (opcional; obrigatório apenas em chaves multi-filial).
EVO_BRANCH_ID = _clean("EVO_BRANCH_ID")
EVO_DDI = _clean("EVO_DDI", "55")
# Sexo/genero fixado no cadastro do prospect. Studio exclusivo para MULHERES:
# todo agendamento registra a pessoa como Feminino. Ajustavel por env.
EVO_GENDER = _clean("EVO_GENDER", "F")
EVO_TIMEOUT = int(_clean("EVO_TIMEOUT", "30"))

# Padrões da aula experimental (usados quando não informados na chamada).
# Você pode identificar por NOME (activity/service) ou por ID (idActivity/idService).
EVO_ACTIVITY = _clean("EVO_ACTIVITY")          # nome da atividade, ex.: "SLIMFIT B"
EVO_SERVICE = _clean("EVO_SERVICE")            # nome do serviço "aula experimental"
EVO_ACTIVITY_ID = _clean("EVO_ACTIVITY_ID")    # id da atividade (alternativa ao nome)
EVO_SERVICE_ID = _clean("EVO_SERVICE_ID")      # id do serviço "aula experimental" (ex.: 128)

# Venda do serviço da aula experimental (normalmente gratuito).
EVO_SERVICE_VALUE = float(_clean("EVO_SERVICE_VALUE", "0") or "0")
# Forma de pagamento p/ a venda (EFormaPagamentoTotem).
# Padrão VAZIO = sem cobrança (aula grátis). O valor 1 exige cartão de crédito.
# Se o EVO pedir forma de pagamento, tente EVO_PAYMENT=3 (Dinheiro) ou 4.
EVO_PAYMENT = _clean("EVO_PAYMENT")

# Limite de aulas experimentais por horário/turma (ex.: 2). Se a turma já tiver
# esse número de experimentais ATIVAS marcadas, não deixa marcar outra (mesmo que
# ainda haja vaga normal). 0 = sem limite.
EVO_MAX_EXPERIMENTAIS = int(_clean("EVO_MAX_EXPERIMENTAIS", "2") or "0")

# O painel (SoFIA → Configuração) pode ajustar esse limite sem reiniciar: grava
# o número em Experimental/data/sofia-exp-limite.txt. Lemos o arquivo a cada
# chamada (barato) e, se existir e for válido, ele MANDA sobre o .env. Assim o
# Studio muda quantas experimentais cabem por turma direto pela telinha.
EXP_LIMITE_FILE = os.path.join(os.path.dirname(__file__), "..", "..", "..", "data", "sofia-exp-limite.txt")
def max_experimentais():
    try:
        with open(EXP_LIMITE_FILE, encoding="utf-8") as f:
            n = int((f.read() or "").strip())
            if n >= 0:
                return n
    except (OSError, ValueError):
        pass
    return EVO_MAX_EXPERIMENTAIS

# Quantos dias à frente a grade da experimental mostra (Cadastro Express, formulário e
# SoFIA — AGE-08). Padrão 14 (decisão do dono, 30/11/2026); o painel grava em
# Experimental/data/grade-dias.txt (vale antes do FORM_DAYS do .env). Lido a cada uso.
GRADE_DIAS_FILE = os.path.join(os.path.dirname(__file__), "..", "..", "..", "data", "grade-dias.txt")
GRADE_DIAS_PADRAO = 14
GRADE_DIAS_MAX = 30
def grade_dias():
    for fonte in ("arquivo", "env"):
        try:
            if fonte == "arquivo":
                with open(GRADE_DIAS_FILE, encoding="utf-8") as f:
                    v = (f.read() or "").strip()
            else:
                v = _clean("FORM_DAYS")
            n = int(v)
            if 1 <= n <= GRADE_DIAS_MAX:
                return n
        except (OSError, ValueError):
            pass
    return GRADE_DIAS_PADRAO

# Aula experimental do SLIMFIT: atividade e serviço no EVO. O painel grava em
# Experimental/data/slimfit-evo.json ({"atividade": ..., "servico": ...}; número = id,
# texto = nome) e vale ANTES do .env (EVO_ACTIVITY/_ID, EVO_SERVICE/_ID). Lido a cada
# uso: trocar pelo painel não pede reiniciar nada.
SLIMFIT_EVO_FILE = os.path.join(os.path.dirname(__file__), "..", "..", "..", "data", "slimfit-evo.json")
def _slimfit_painel():
    try:
        import json
        with open(SLIMFIT_EVO_FILE, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}

def _nome_ou_id(v):
    v = str(v or "").strip()
    if not v:
        return None
    return (None, v) if v.isdigit() else (v, None)

def slimfit_atividade():
    """(nome, id) da atividade SlimFit: o do painel, senão o do .env."""
    return _nome_ou_id(_slimfit_painel().get("atividade")) or (EVO_ACTIVITY or None, EVO_ACTIVITY_ID or None)

def slimfit_servico():
    """(nome, id) do serviço da aula experimental SlimFit: o do painel, senão o do .env."""
    return _nome_ou_id(_slimfit_painel().get("servico")) or (EVO_SERVICE or None, EVO_SERVICE_ID or None)

# Aula experimental do CIRCUITO SLIM (Cadastro Express): usa um serviço próprio no
# EVO (cada unidade tem o seu id — ex.: 316 no Lago Sul 2). O painel grava o id em
# Experimental/data/circuito-servico.txt (WhatsApp → Express); vale também
# EVO_CIRCUITO_SERVICE_ID no .env. Sem id configurado, não agenda circuito.
CIRCUITO_SERVICO_FILE = os.path.join(os.path.dirname(__file__), "..", "..", "..", "data", "circuito-servico.txt")
def circuito_service_id():
    try:
        with open(CIRCUITO_SERVICO_FILE, encoding="utf-8") as f:
            v = (f.read() or "").strip()
            if v.isdigit() and int(v) > 0:
                return int(v)
    except OSError:
        pass
    v = _clean("EVO_CIRCUITO_SERVICE_ID")
    return int(v) if v and str(v).isdigit() else None

# Antecedência mínima (em horas) para agendar a experimental em DIA ÚTIL. O painel
# grava em Experimental/data/sofia-antecedencia-horas.txt e a grade (available_slots)
# esconde os horários dentro dessa janela. Padrão 4h (mesma regra que a SoFIA usa).
ANTECEDENCIA_FILE = os.path.join(os.path.dirname(__file__), "..", "..", "..", "data", "sofia-antecedencia-horas.txt")
ANTECEDENCIA_PADRAO = 4.0
def antecedencia_horas():
    try:
        with open(ANTECEDENCIA_FILE, encoding="utf-8") as f:
            n = float((f.read() or "").strip().replace(",", "."))
            if n >= 0:
                return n
    except (OSError, ValueError):
        pass
    return ANTECEDENCIA_PADRAO

# Cache da grade do formulário (available_slots), em segundos. Evita refazer
# dezenas de chamadas ao EVO a cada visita/refresh do formulário (o que estourava
# o limite de 40 req/min → HTTP 429). 0 = desliga o cache.
FORM_SLOTS_TTL = int(_clean("FORM_SLOTS_TTL", "120") or "0")


# ================= ZEE =================
# A doc do ZEE não trazia o host base explícito; ajuste se necessário.
ZEE_BASE_URL = _clean("ZEE_BASE_URL", "https://magic.zee.tech/api/v1").rstrip("/")
ZEE_TOKEN = _clean("ZEE_TOKEN")
# Autenticação do ZEE: API key no header "z-api-key" (token cru, sem "Bearer").
# São os padrões corretos p/ o ZEE; sobrescreva só se mudar.
ZEE_AUTH_HEADER = _clean("ZEE_AUTH_HEADER", "z-api-key")
ZEE_AUTH_SCHEME = os.getenv("ZEE_AUTH_SCHEME", "").strip()
ZEE_TIMEOUT = int(_clean("ZEE_TIMEOUT", "30"))

# Tags do fluxo automático. ATENÇÃO: o GET /contact do ZEE devolve o NOME da tag
# (não o ID), então filtramos por nome. Para APLICAR a tag (set-contact-tag) usamos o ID.
ZEE_TAG_TODO = _clean("ZEE_TAG_TODO", "FX 3 - Agendou AE")     # nome (filtro)
ZEE_TAG_DONE = _clean("ZEE_TAG_DONE", "FX 4 - Feito")          # nome (filtro)
ZEE_TAG_DONE_ID = _clean("ZEE_TAG_DONE_ID", "a7cf28be-e50f-4a47-b6ed-7ab20d4245b7")  # id (aplicar)
# id da tag "FX 3 - Agendou AE" — depois de marcar "Feito", ela é REMOVIDA do contato.
# Deixe vazio para não remover (só adicionar "Feito", comportamento antigo).
ZEE_TAG_TODO_ID = _clean("ZEE_TAG_TODO_ID", "341fb893-a336-4f60-a675-5383969c7cf9")

# Chaves do metadata do contato de onde ler e-mail e horário escolhido (se a IA salvar lá).
ZEE_META_EMAIL_KEY = _clean("ZEE_META_EMAIL_KEY", "email")
ZEE_META_WHEN_KEY = _clean("ZEE_META_WHEN_KEY", "horario")

# =========== Confirmação para a ALUNA (deve sair pelo WhatsApp do Studio 8550-8065) ===========
# A API do ZEE só envia pelo número dela (996847251), então a confirmação NÃO vai pela ZEE.
# Canal:
#   "outbox" (padrão) = grava a confirmação num arquivo-fila; o bot do Studio (Edge/WhatsApp Web
#                        do 8550-8065) lê e envia. Reusa o sender que você já tem funcionando.
#   "zee"             = envia pela ZEE (sai do 996847251) — use só se quiser mesmo.
#   "off"             = não confirma.
STUDIO_CONFIRM_CHANNEL = _clean("STUDIO_CONFIRM_CHANNEL", "outbox").lower()
# Arquivo-fila (JSON Lines) lido pelo bot do Studio. Cada linha = uma confirmação a enviar.
# IMPORTANTE: o padrão é ABSOLUTO, ancorado na pasta "agendamento_evo" (um nível acima
# deste pacote). Assim o Python grava SEMPRE no mesmo arquivo que o bot Node lê, não
# importa de qual pasta a Tarefa Agendada ("Iniciar em") execute o script. Se fosse
# relativo, o arquivo cairia no diretório de trabalho do processo (ex.: System32) e a
# confirmação nunca chegaria ao WhatsApp.
_PKG_DIR = os.path.dirname(os.path.abspath(__file__))        # .../agendamento_evo/evo_agendamento
_BASE_DIR = os.path.dirname(_PKG_DIR)                         # .../agendamento_evo
STUDIO_OUTBOX_FILE = _clean("STUDIO_OUTBOX_FILE", os.path.join(_BASE_DIR, "confirmacoes_outbox.jsonl"))
# Placeholders da mensagem: {name} {quando}  (quando = "sexta-feira, 10/07 às 16:15")
ZEE_CONFIRM_TEMPLATE = os.getenv(
    "ZEE_CONFIRM_TEMPLATE",
    "Oie, {name}! 🎉 Tudo bem? Aqui é do *[NOME DA UNIDADE]*.\n\n"
    "Estou mandando essa mensagem para informar que a sua aula experimental está confirmada para *{quando}*.\n"
    "Qualquer dúvida que tiver, ou precisar remarcar a sua aula, pode me chamar por aqui.❤️\n\n"
    "*Endereço:* [ENDEREÇO DA UNIDADE]\n"
    "*Localização:* [LINK DO MAPA DA UNIDADE]\n\n"
    "Se possível, tente chegar 10 minutos antes para você conhecer o Studio e conversarmos! 💪\n"
    "Muito bem vinda ao #SlimFit - A Revolução do Treinamento Feminino! ❤️",
)

# =========== Alerta ao Studio (turma lotada / inexistente) — vai pela ZEE (996847251 -> Studio) ===========
ZEE_STUDIO_PHONE = _clean("ZEE_STUDIO_PHONE", "")  # destino do alerta (recepção) — SEM default; cada unidade põe o seu no .env
ZEE_STUDIO_NAME = _clean("ZEE_STUDIO_NAME", "Studio")
# Placeholders: {name} {phone} {turma} {alternatives}
ZEE_ALERT_LOTADA = os.getenv(
    "ZEE_ALERT_LOTADA",
    "⚠️ {name} ({phone}) tentou agendar numa turma LOTADA ({turma}). "
    "Entrar em contato para solução.{alternatives}",
)
ZEE_ALERT_INEXISTENTE = os.getenv(
    "ZEE_ALERT_INEXISTENTE",
    "⚠️ {name} ({phone}) tentou agendar numa turma INEXISTENTE ({turma}). "
    "Entrar em contato para solução.{alternatives}",
)
# Turma existe e tem vaga, mas o EVO ainda não libera agendar com essa antecedência.
# Cadastro e venda já foram feitos — só falta a recepção matricular manualmente.
ZEE_ALERT_FORA_JANELA = os.getenv(
    "ZEE_ALERT_FORA_JANELA",
    "⚠️ {name} ({phone}) quer a aula experimental em {turma}, mas o EVO ainda não "
    "libera o agendamento com essa antecedência. O cadastro e a venda JÁ foram feitos "
    "— só falta matricular manualmente quando abrir a janela.{alternatives}",
)
# Turma tem vaga normal, mas o horário já atingiu o limite de aulas experimentais.
ZEE_ALERT_EXPERIMENTAIS = os.getenv(
    "ZEE_ALERT_EXPERIMENTAIS",
    "⚠️ {name} ({phone}) gostaria de agendar uma aula experimental em {turma}, mas esse "
    "horário já tem 2 aulas experimentais marcadas. Entrar em contato para reagendamento."
    "{alternatives}",
)
