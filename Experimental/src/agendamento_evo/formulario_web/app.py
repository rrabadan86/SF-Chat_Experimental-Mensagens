"""Servidor do formulário de aula experimental (para hospedar no Render).

Fluxo:
  1. A página (index.html) mostra os campos + a grade de 10 dias (GET /api/slots).
  2. A aluna escolhe uma turma com vaga (ocupation <= 7) e envia (POST /api/book).
  3. O servidor cadastra + vende + matricula no EVO (reusa o pacote evo_agendamento)
     e enfileira a confirmação numa "outbox" na nuvem.
  4. O PC do Studio puxa essa outbox (GET /api/outbox/pending) e envia a confirmação
     pelo WhatsApp do Studio (8550-8065) — mesmo esquema de sempre.

Segredos (EVO_DNS, EVO_TOKEN, etc.) vêm de variáveis de ambiente (no Render, em
"Environment"). A chave do EVO NUNCA vai para o navegador.
"""
import hmac
import json
import os
import re
import threading
import time
import unicodedata
import uuid
from datetime import datetime, timedelta, timezone

from flask import Flask, jsonify, make_response, redirect, request, send_from_directory

from evo_agendamento import EvoClient, TurmaLotadaError, available_slots, book_experimental
from evo_agendamento import config
from evo_agendamento import fitily
from evo_agendamento.orchestrator import _confirm_message, turma_fechada
from evo_agendamento.util import br_phone_with_9, only_digits, session_has_room_normal
from evo_agendamento.evo_client import _evo_cellphone_variants, _prospect_bate_telefone

BASE = os.path.dirname(os.path.abspath(__file__))
app = Flask(__name__, static_folder=os.path.join(BASE, "static"), static_url_path="/static")

# ---- configuração via ambiente ----
def _senha_ok(recebida, certa):
    """AGE-06: senha das rotas internas. Sem senha configurada, a rota fica fechada."""
    return bool(certa) and hmac.compare_digest(str(recebida or "").encode("utf-8"), certa.encode("utf-8"))


def _lista(v):
    return v if isinstance(v, list) else []


def _texto(v):
    """Campo de texto: número vira texto; lista, objeto ou vazio viram "" (davam erro 500)."""
    if isinstance(v, bool) or not isinstance(v, (str, int, float)):
        return ""
    return str(v)


def _corpo():
    """O JSON recebido, sempre como dicionário (número, texto ou lista viram {}: davam erro 500)."""
    d = request.get_json(silent=True)
    return d if isinstance(d, dict) else {}


def _form_days():
    """Janela de dias visível (AGE-08): painel → FORM_DAYS do .env → 14. Lida a cada pedido."""
    return config.grade_dias()
FORM_MAX_OCUPACAO = int(os.getenv("FORM_MAX_OCUPACAO", "7"))  # turma com >7 fica indisponível
# token que o PC usa para puxar a outbox (defina o MESMO valor no PC e no Render):
OUTBOX_TOKEN = os.getenv("FORM_OUTBOX_TOKEN", "")
OUTBOX_FILE = os.getenv("FORM_OUTBOX_FILE", "web_outbox.jsonl")
# indicadores (acessos/agendamentos) que o VPS puxa e persiste:
IND_FILE = os.getenv("FORM_IND_FILE", "web_indicadores.jsonl")
# log de auditoria de TODO agendamento feito pelo formulário: guarda os dados
# completos que a pessoa digitou (nome, CPF, telefone, e-mail, nascimento), o
# horário, e se o cadastro no EVO foi criado, reaproveitado ou atualizado. Serve
# para conferir "o que entrou pelo formulário" quando o cadastro do EVO veio
# incompleto (ex.: cadastro antigo). Disco efêmero da Render não é problema: o
# VPS puxa (GET /api/bookings/pending) e persiste do lado dele.
BOOKINGS_FILE = os.getenv("FORM_BOOKINGS_FILE", "web_bookings.jsonl")

# User-Agents de robos (previews de link, monitores, scripts) que NAO sao gente:
# NAO inclui "instagram" de proposito — quem abre pelo navegador DENTRO do app do
# Instagram tem "Instagram" no UA e e uma pessoa real (nosso publico principal).
_BOT_UA = re.compile(
    r"bot|crawl|spider|preview|facebookexternalhit|meta-externalagent|whatsapp|telegram|slack|"
    r"discord|embedly|curl|wget|python-requests|okhttp|go-http|headless|phantom|puppeteer|"
    r"playwright|lighthouse|monitor|uptime|pingdom|statuscake|http-client|axios|node-fetch|"
    r"scrapy|semrush|ahrefs|bingpreview|skypeuripreview|vkshare|redditbot",
    re.I)

def _eh_bot(ua):
    ua = (ua or "").strip()
    if not ua:
        return True  # sem User-Agent = quase sempre robo/script
    return bool(_BOT_UA.search(ua))
# token compartilhado com a Sofia (WhatsApp). Defina no Render em Environment.
SOFIA_TOKEN = os.getenv("SOFIA_TOKEN", "")
# mensagem quando a pessoa já tem aula experimental (1 por pessoa):
BLOCK_MSG = os.getenv(
    "FORM_BLOCK_MSG",
    "Vimos que você já tem uma aula experimental com a gente 😊 Para agendar uma nova, "
    "fale com a Sofia no WhatsApp (é só tocar no botão verde aqui embaixo).",
)

_lock = threading.Lock()


# =================== outbox da nuvem (fila de confirmações) ===================
def _outbox_append(row):
    with _lock:
        with open(OUTBOX_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")


def _outbox_read_all():
    if not os.path.exists(OUTBOX_FILE):
        return []
    with open(OUTBOX_FILE, encoding="utf-8") as f:
        out = []
        for line in f:
            line = line.strip()
            if line:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass
        return out


def _outbox_ack(keys):
    keys = set(keys or [])
    with _lock:
        rows = _outbox_read_all()
        for r in rows:
            if _row_key(r) in keys:
                r["status"] = "sent"
        with open(OUTBOX_FILE, "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")


def _row_key(row):
    return f"{row.get('contactId')}|{row.get('when')}|{row.get('ts')}"


def _phones_match(a, b):
    """Compara dois telefones de forma tolerante (com/sem 9, com/sem DDI)."""
    da, db = only_digits(a), only_digits(b)
    if not da or not db:
        return False
    return da == db or da[-8:] == db[-8:]


def _outbox_remarcado(phone, new_when):
    """REMARCAÇÃO: sobrescreve na fila (outbox) as confirmações PENDENTES desse
    telefone com o NOVO horário/mensagem — para o bot do Studio não enviar a
    confirmação do horário ANTIGO. Se não houver nenhuma pendente (já foi enviada),
    enfileira uma NOVA confirmação com o novo horário, para a lead ser avisada da
    mudança. Retorna (sobrescritas, nova_enfileirada)."""
    with _lock:
        rows = _outbox_read_all()
        nome = None
        sobrescritas = 0
        for r in rows:
            if _phones_match(r.get("phone"), phone):
                if r.get("name"):
                    nome = r["name"]           # guarda o nome mais recente conhecido
                if r.get("status") == "pending":
                    r["when"] = new_when
                    r["message"] = _confirm_message(r.get("name"), new_when)
                    r["ts"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
                    sobrescritas += 1
        nova = False
        if sobrescritas == 0 and nome:
            rows.append({
                "ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "contactId": "remarca-" + only_digits(phone),
                "name": nome, "phone": br_phone_with_9(phone),
                "when": new_when, "message": _confirm_message(nome, new_when),
                "status": "pending", "origem": "remarcacao",
            })
            nova = True
        with open(OUTBOX_FILE, "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return sobrescritas, nova


def _outbox_cancelar_pending(phone):
    """DESMARCAÇÃO (cancelamento puro): tira da fila as confirmações PENDENTES desse
    telefone (status -> 'canceled'), para o bot não enviar a confirmação de uma aula
    que foi cancelada. Retorna quantas foram canceladas."""
    n = 0
    with _lock:
        rows = _outbox_read_all()
        for r in rows:
            if r.get("status") == "pending" and _phones_match(r.get("phone"), phone):
                r["status"] = "canceled"
                n += 1
        with open(OUTBOX_FILE, "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return n


# =================== indicadores (acessos / agendamentos) ====================
# Buffer leve que o VPS puxa (GET /api/ind/pending) e confirma (POST /api/ind/ack).
# Cada evento: {id, tipo: 'acesso'|'agendou', ts, origem}. Disco efemero da Render
# nao e problema: o VPS puxa a cada ~2 min e persiste do lado dele.
def _hora_de(when):
    m = re.search(r"(\d{1,2}:\d{2})", str(when or ""))
    return m.group(1) if m else ""


def _ind_append(tipo, origem="", extra=None):
    try:
        ev = {
            "id": uuid.uuid4().hex[:12],
            "tipo": tipo,
            "ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "origem": (origem or "")[:40],
        }
        if extra:
            ev.update(extra)
        with _lock:
            with open(IND_FILE, "a", encoding="utf-8") as f:
                f.write(json.dumps(ev, ensure_ascii=False) + "\n")
    except Exception:
        app.logger.exception("falha ao registrar indicador")


def _ind_read_all():
    if not os.path.exists(IND_FILE):
        return []
    with open(IND_FILE, encoding="utf-8") as f:
        out = []
        for line in f:
            line = line.strip()
            if line:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass
        return out


def _ind_remove(ids):
    ids = set(ids or [])
    with _lock:
        rows = [r for r in _ind_read_all() if r.get("id") not in ids]
        with open(IND_FILE, "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")


# =================== log de agendamentos (auditoria) =========================
# Uma linha por agendamento concluído pelo formulário, com os dados completos
# que a pessoa digitou. O VPS puxa (GET /api/bookings/pending) e confirma
# (POST /api/bookings/ack), guardando o histórico definitivo do lado dele.
def _booking_append(row):
    try:
        row = {"id": uuid.uuid4().hex[:12],
               "ts": datetime.now(timezone.utc).isoformat(timespec="seconds"), **row}
        with _lock:
            with open(BOOKINGS_FILE, "a", encoding="utf-8") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
    except Exception:
        app.logger.exception("falha ao registrar o log de agendamento")


def _booking_read_all():
    if not os.path.exists(BOOKINGS_FILE):
        return []
    with open(BOOKINGS_FILE, encoding="utf-8") as f:
        out = []
        for line in f:
            line = line.strip()
            if line:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass
        return out


def _booking_remove(ids):
    ids = set(ids or [])
    with _lock:
        rows = [r for r in _booking_read_all() if r.get("id") not in ids]
        with open(BOOKINGS_FILE, "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")


def _ja_tem_experimental(evo, id_prospect):
    """True se o prospect já tem o serviço da aula experimental vendido (por id ou nome)."""
    sid = str(config.slimfit_servico()[1] or "")
    for s in (evo.prospect_services(id_prospect) or []):
        if sid and str(s.get("idService")) == sid:
            return True
        if "experimental" in (s.get("nameService") or "").lower():
            return True
    return False


def _ja_fez_experimental_fitily(cpf, email, telefone):
    """AGE-01 na unidade do Fitily (FIT-06): o log do painel + os agendamentos ainda não puxados."""
    try:
        pendentes = _booking_read_all()
    except Exception:
        pendentes = []
    return fitily.ja_fez_experimental(cpf, email, telefone, pendentes)


# =============================== validações ==================================
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _cpf_valido(cpf: str) -> bool:
    """Validação oficial do CPF (dígitos verificadores)."""
    c = only_digits(cpf)
    if len(c) != 11 or c == c[0] * 11:
        return False
    for tam in (9, 10):
        soma = sum(int(c[i]) * ((tam + 1) - i) for i in range(tam))
        dv = (soma * 10) % 11
        if dv == 10:
            dv = 0
        if dv != int(c[tam]):
            return False
    return True


def _valida(dados):
    erros = {}
    nome = _texto(dados.get("nome")).strip()
    if len(nome.split()) < 2:
        erros["nome"] = "Informe o nome completo."
    cpf = only_digits(dados.get("cpf"))
    if len(cpf) != 11:
        erros["cpf"] = "CPF deve ter 11 dígitos."
    elif not _cpf_valido(cpf):
        # Antes bastava ter 11 dígitos: um número inventado passava aqui e o EVO
        # descartava o campo em silêncio, deixando o cadastro sem CPF. Agora
        # avisamos na hora, em vez de perder o dado.
        erros["cpf"] = "CPF inválido. Confira os números."
    tel = only_digits(dados.get("telefone"))
    if tel.startswith("55") and len(tel) > 11:
        tel = tel[2:]                      # tolera quem digita o 55 na frente
    if len(tel) != 11 or tel[2] != "9":
        # Todo celular brasileiro tem 11 dígitos (DDD + 9 + 8) desde 2016. Antes
        # aceitávamos 10 dígitos e um ajuste automático inseria o 9 — um número
        # digitado com 1 dígito a menos virava OUTRO número, válido na aparência
        # e inexistente no WhatsApp (a confirmação nunca chegava). Melhor avisar.
        erros["telefone"] = "Celular deve ter 11 dígitos com DDD (ex.: 62 99999-9999)."
    email = _texto(dados.get("email")).strip().lower()
    if not _EMAIL_RE.match(email):
        erros["email"] = "E-mail inválido."
    nasc = _texto(dados.get("nascimento")).strip()   # yyyy-MM-dd (input date)
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", nasc):
        erros["nascimento"] = "Data de nascimento inválida."
    if not (dados.get("idConfiguration") and dados.get("activityDate")):
        erros["turma"] = "Escolha uma turma."
    return erros, {"nome": nome, "cpf": cpf, "telefone": tel, "email": email, "nascimento": nasc}


# ================================= rotas =====================================
# Identidade da unidade na landing do formulário — vem do .env/Render, então o
# MESMO código serve qualquer unidade. Sem definir, cai no padrão Setor Bueno
# (retrocompatível: a unidade original não muda). Placeholders %%...%% no index.html.
def _url_prefix():
    """Prefixo de URL quando o form é servido sob uma subpasta (ex.: atrás do
    Caddy em /agendamentoexperimental). Vem do header X-Forwarded-Prefix (setado
    pelo proxy) ou do env FORM_URL_PREFIX. Vazio = servido na raiz. Sem barra final."""
    try:
        p = request.headers.get("X-Forwarded-Prefix", "")
    except Exception:
        p = ""
    if not p:
        p = os.getenv("FORM_URL_PREFIX", "")
    return "/" + p.strip("/") if p.strip("/") else ""


def _index_html():
    with open(os.path.join(BASE, "templates", "index.html"), encoding="utf-8") as f:
        html = f.read()
    subs = {
        "%%BASE%%": _url_prefix(),
        "%%UNIDADE%%": os.getenv("FORM_UNIDADE", "Setor Bueno"),
        "%%ENDERECO%%": os.getenv("FORM_ENDERECO", "R. C-235, 846, Setor Bueno, Goiânia-GO, 74280-130."),
        "%%MAPS%%": os.getenv("FORM_MAPS_URL", "https://goo.gl/maps/LFBZhkzbCZ5wJ99f6"),
        "%%WA_FONE%%": (os.getenv("FORM_WHATSAPP", "") or "5562996847251").replace("+", "").replace(" ", ""),
    }
    for k, v in subs.items():
        html = html.replace(k, v)
    return html


@app.get("/")
def index():
    resp = make_response(_index_html())
    resp.headers["Content-Type"] = "text/html; charset=utf-8"
    if not _eh_bot(request.headers.get("User-Agent")):
        # Cookie por visitante (pessoa) — persiste 1 ano. Assim "pessoas" < "acessos"
        # (varios F5 da mesma pessoa contam como 1 pessoa).
        vid = request.cookies.get("sfv")
        novo = not vid
        if novo:
            vid = uuid.uuid4().hex
        _ind_append("acesso", request.args.get("origem") or request.args.get("utm_source") or "", {"vid": vid})
        if novo:
            resp.set_cookie("sfv", vid, max_age=60 * 60 * 24 * 365, samesite="Lax")
    return resp


def _doc_sem_cache(nome):
    """Serve uma página de doc SEM cache — assim toda atualização (deploy) aparece
    na hora, sem o navegador segurar a versão antiga."""
    resp = make_response(send_from_directory(os.path.join(BASE, "templates"), nome))
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    resp.headers["Expires"] = "0"
    return resp


@app.get("/manual")
def manual():
    """Manual/proposta comercial do robô (página estática para divulgação)."""
    return _doc_sem_cache("manual.html")


@app.get("/implantacao")
def implantacao():
    """Guia de implantação do robô para novas franquias (página estática)."""
    return _doc_sem_cache("implantacao.html")


@app.get("/apresentacao")
def apresentacao():
    """Roteiro da reunião de apresentação com interessados (página estática, não indexada)."""
    return _doc_sem_cache("apresentacao.html")


# Endereço do painel do Studio (hospedado à parte, no VPS). Configurável por
# ambiente; o padrão aponta para o painel atual.
PAINEL_URL = os.getenv("PAINEL_URL", "https://painelsfbueno.duckdns.org/")


@app.get("/admin")
def admin():
    """Atalho: leva do formulário (Render) direto para o painel do Studio (VPS)."""
    return redirect(PAINEL_URL, code=302)


@app.get("/cadastro")
def cadastro():
    """Formulário que a franquia preenche com os dados da unidade (página estática)."""
    return send_from_directory(os.path.join(BASE, "templates"), "cadastro.html")


# ============ cache "stale-while-revalidate" da grade de horários ============
# Calcular a grade faz DEZENAS de chamadas ao EVO (lento na carga fria). Para o
# formulário nunca travar em "Carregando horários...", servimos a última grade
# do cache NA HORA e recalculamos em segundo plano quando ela envelhece. As
# REGRAS não mudam (o cálculo é o mesmo); e o /api/book revalida o horário ao
# vivo no EVO na hora de marcar, então mostrar uma grade com poucos segundos de
# idade é seguro (vaga/experimentais/ocupação continuam valendo no agendamento).
FORM_SLOTS_TTL = float(os.getenv("FORM_SLOTS_TTL", "120"))  # segundos de "frescor"
# A grade é carregada EM PARTES (4 dias, depois +5 de cada vez — até _form_days()).
# Motivo: cada horário disponível custa 1 consulta ao EVO e a cota é 40/min;
# pedir os 10 dias de uma vez passava de 40 chamadas, o EVO freava e a request
# estourava o timeout de 120s do gunicorn ("Falha de conexão"). Em partes, cada
# pedido fica bem abaixo do limite e responde em segundos.
FORM_FIRST_DAYS = int(os.getenv("FORM_FIRST_DAYS", "4"))
# MODO "SÓ-PUSH": quando ligado, o formulário NUNCA calcula a grade ao vivo —
# serve só a grade que o VPS empurra (POST /api/slots/push). Sem grade fresca,
# devolve "warming" na hora (rápido) e espera o VPS reenviar (auto-recuperação
# a cada 2 min). Por que isto existe: no free tier da Render, quando DUAS lojas
# dividem a MESMA conta EVO, o cálculo local do form disputa a cota de 40/min com
# o push do VPS → HTTP 429 e a grade "aparece e some". Ligando isto, só o VPS
# toca o EVO (escalonado por FORM_SLOTS_MINUTO) e o form nunca briga pela cota.
# Deixe DESLIGADO (padrão) em loja única, onde o cálculo local é a reserva útil.
FORM_PUSH_ONLY = os.getenv("FORM_PUSH_ONLY", "0") not in ("0", "false", "False", "")
# Um cache por tamanho de janela: {days: {"exp":..., "data":..., ...}}
_slots_cache_por_dias = {}
_slots_cache = {"exp": 0.0, "data": None, "refreshing": False, "error": None}
_slots_cache_lock = threading.Lock()


def _cache_de(days):
    c = _slots_cache_por_dias.get(days)
    if c is None:
        c = {"exp": 0.0, "data": None, "refreshing": False, "error": None}
        _slots_cache_por_dias[days] = c
    return c


# Só UM cálculo da grade por vez no processo inteiro. Sem isso, cada visitante
# dispara dezenas de chamadas ao EVO em paralelo e estoura o limite de 40
# req/min (HTTP 429) — foi o que aconteceu com o anúncio trazendo várias
# pessoas ao mesmo tempo. Quem chegar durante um cálculo espera e aproveita o
# resultado dele, em vez de abrir outro.
_compute_lock = threading.Lock()


def _compute_slots(days):
    # use_cache=True de propósito: o cache interno do orchestrator é a segunda
    # trava contra o 429 (não desligar).
    # Timeout do EVO mais curto SÓ no formulário: uma chamada travada falha em
    # ~15s (em vez de segurar 30s), então a grade degrada rápido em vez de
    # empurrar o cálculo para além do timeout do gunicorn. FORM_EVO_TIMEOUT=0
    # usa o padrão global (EVO_TIMEOUT).
    # Unidade no Fitily (FIT-02): a grade vem de lá. Não abrir o EVO — loja que já
    # nasceu no Fitily não tem EVO_DNS/EVO_TOKEN e a tela ficava em "Preparando…".
    if fitily.ativo():
        return available_slots(days=days, max_ocupacao=FORM_MAX_OCUPACAO)
    _to = int(os.getenv("FORM_EVO_TIMEOUT", "15") or 0) or None
    return available_slots(days=days, max_ocupacao=FORM_MAX_OCUPACAO,
                           evo=EvoClient(timeout=_to))


def _refresh_slots_bg(days):
    """Dispara UM recálculo em segundo plano (ignora se já houver um rodando)."""
    c = _cache_de(days)
    with _slots_cache_lock:
        if c["refreshing"]:
            return
        c["refreshing"] = True

    def _worker():
        try:
            with _compute_lock:           # nunca em paralelo com outro cálculo
                data = _compute_slots(days)
            c["data"] = data
            c["exp"] = time.monotonic() + FORM_SLOTS_TTL
            c["error"] = None
        except Exception as e:
            # Guarda o erro para /api/slots poder mostrar (senão fica "vazio" mudo).
            c["error"] = f"{type(e).__name__}: {e}"
            app.logger.exception("Falha ao recalcular a grade (background)")
        finally:
            c["refreshing"] = False

    threading.Thread(target=_worker, name=f"slots-refresh-{days}", daemon=True).start()


def _get_slots_cached(days):
    """NUNCA bloqueia a request. O cálculo da grade faz dezenas de chamadas ao
    EVO e pode levar 1-2 min quando o EVO está lento — se fizermos isso enquanto
    a aluna espera, a página fica "Carregando horários..." por minutos e o worker
    do gunicorn pode ser morto (WORKER TIMEOUT). Então:
      - grade fresca  → devolve na hora;
      - grade velha   → devolve a velha e recalcula ao fundo;
      - grade fria    → dispara o cálculo ao fundo e devolve None (a página mostra
                        "preparando..." e tenta de novo em segundos).
    O aquecedor abaixo mantém a 1ª janela quase sempre quente, então na prática a
    aluna vê os horários na hora."""
    c = _cache_de(days)
    data = c["data"]
    if data is not None and c["exp"] > time.monotonic():
        return data                       # fresco → instantâneo
    _refresh_slots_bg(days)               # velho ou frio → recalcula ao fundo
    return data                           # devolve o que tem (pode ser None = aquecendo)


# Aquece a 1ª janela já no boot (em segundo plano; não bloqueia o 1º request).
# Em modo só-push, NÃO aquece: quem alimenta a grade é o VPS (evita disputar a
# cota do EVO com o push logo no boot, quando duas lojas sobem juntas).
if not FORM_PUSH_ONLY:
    _refresh_slots_bg(min(FORM_FIRST_DAYS, _form_days()))


def _warmer_loop():
    """Mantém a grade da 1ª janela sempre quente, para a aluna quase nunca pegar
    o cálculo frio. Recalcula um pouco antes de o cache expirar."""
    dias_warm = min(FORM_FIRST_DAYS, _form_days())
    intervalo = max(30.0, FORM_SLOTS_TTL - 20)
    while True:
        try:
            # Se o VPS está enviando a grade pronta, a Render NÃO calcula nada
            # (evita competir pela cota de 40/min do EVO com o VPS). Só aquece
            # localmente como reserva quando não há grade enviada fresca.
            if not _pushed_fresh():
                _refresh_slots_bg(dias_warm)
        except Exception:
            app.logger.exception("Aquecedor da grade falhou")
        time.sleep(intervalo)


# (O start do aquecedor da grade foi movido para DEPOIS da definição de
#  _pushed_fresh — logo abaixo — para evitar um NameError de corrida no boot,
#  quando o thread rodava antes de o módulo terminar de carregar.)


# ============ grade enviada pelo VPS (VPS-push) — via instantânea ============
# Calcular a grade faz 1 chamada /detail por horário: rápido no VPS (sempre
# ligado e perto do EVO), lento na Render free. Então o VPS calcula a grade
# pronta e ENVIA para cá (POST /api/slots/push); o /api/slots serve essa grade
# NA HORA, sem tocar no EVO. Se a grade enviada envelhecer (o VPS parou de
# enviar), caímos automaticamente no cálculo local (warming) como reserva.
SLOTS_PUSH_TOKEN = os.getenv("FORM_SLOTS_TOKEN", "")
# Validade da grade empurrada pelo VPS. Precisa ser MAIOR que o intervalo entre
# os pushes, senão a grade "vence" entre um push e outro e o form cai no cálculo
# local (lento). O VPS empurra a cada 60 min (dia) e a cada ~3h (madrugada), então
# 4h cobre com folga (inclusive um push que falhe). A grade fica levemente "velha"
# no display, mas o /api/book revalida a vaga ao vivo — nada é agendado errado.
SLOTS_PUSH_TTL = float(os.getenv("FORM_PUSH_TTL", "14400"))   # 4h de validade
_PUSH_FILE = os.getenv("FORM_PUSH_FILE", "slots_pushed.json")
_pushed = {"ts": 0.0, "slots": None}


def _pushed_load():
    try:
        with open(_PUSH_FILE, encoding="utf-8") as f:
            d = json.load(f)
        _pushed["slots"] = d.get("slots")
        _pushed["ts"] = float(d.get("ts") or 0)
    except (OSError, ValueError):
        pass


_pushed_load()


def _pushed_fresh():
    return (_pushed["slots"] is not None and SLOTS_PUSH_TTL > 0
            and (time.time() - _pushed["ts"]) < SLOTS_PUSH_TTL)


# Aquecedor da grade: iniciado AQUI, já com _pushed_fresh definida (evita o
# NameError de corrida quando o thread rodava antes de o módulo terminar o import).
if not FORM_PUSH_ONLY and os.getenv("FORM_WARMER", "1") not in ("0", "false", "False"):
    threading.Thread(target=_warmer_loop, name="slots-warmer", daemon=True).start()


def _agora_brasilia():
    """Horário de Brasília — robusto para o formulário, que roda em UTC na Render.
    A grade vem em horário LOCAL do Studio (Brasília); comparar com um "agora" em
    UTC escondia ~3h de horários ainda válidos. Brasil não tem horário de verão
    desde 2019 → UTC-3 fixo (usa zoneinfo quando disponível)."""
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo("America/Sao_Paulo"))
    except Exception:
        return datetime.now(timezone.utc) - timedelta(hours=3)


def _pushed_slice(days):
    """Fatia a grade enviada (janela cheia) para os próximos `days` dias e tira
    horários que já passaram."""
    now_br = _agora_brasilia()
    corte = (now_br.replace(hour=0, minute=0, second=0, microsecond=0)
             + timedelta(days=days)).strftime("%Y-%m-%d")
    agora = now_br.strftime("%Y-%m-%d %H:%M")
    return [s for s in (_pushed["slots"] or [])
            if s.get("activityDate", "") >= agora and s.get("date", "") < corte]


def _agrupa_por_dia(slots):
    dias = {}
    for s in slots:
        dias.setdefault(s["date"], []).append({
            "idConfiguration": s["idConfiguration"],
            "activityDate": s["activityDate"],
            "time": s["time"],
            "activity": s["activity"],
            "disponivel": s["disponivel"],
            "freeSpots": s["freeSpots"],
        })
    return dias


@app.post("/api/slots/push")
def api_slots_push():
    """O VPS envia a grade pronta para cá. Protegido por FORM_SLOTS_TOKEN."""
    if not _senha_ok(request.args.get("token"), SLOTS_PUSH_TOKEN):
        return jsonify({"ok": False, "erro": "não autorizado"}), 401
    body = _corpo()
    slots = body.get("slots")
    if not isinstance(slots, list):
        return jsonify({"ok": False, "erro": "campo 'slots' (lista) obrigatório"}), 400
    _pushed["slots"] = slots
    _pushed["ts"] = time.time()
    try:
        with open(_PUSH_FILE, "w", encoding="utf-8") as f:
            json.dump({"ts": _pushed["ts"], "slots": slots}, f, ensure_ascii=False)
    except OSError:
        app.logger.exception("Falha ao gravar a grade enviada")
    return jsonify({"ok": True, "recebidos": len(slots), "ts": _pushed["ts"]})


@app.get("/api/diag-evo")
def api_diag_evo():
    """Cronometra UMA chamada ao EVO (list_schedule) para medir a latência real
    do servidor até a API do EVO. Só diagnóstico — não altera nada. Exige a senha da SoFIA
    (AGE-06; decisão do dono, 23/12/2026): aberta, qualquer pessoa prendia o formulário."""
    if not _senha_ok(request.headers.get("X-Sofia-Token"), SOFIA_TOKEN):
        return jsonify({"ok": False, "erro": "não autorizado"}), 401
    from datetime import datetime as _dt
    t0 = time.monotonic()
    try:
        raw = EvoClient().list_schedule(_agora_brasilia().replace(tzinfo=None), show_full_week=True) or []
        dt_ms = int((time.monotonic() - t0) * 1000)
        ids = {}
        for s in raw[:400]:
            k = f"{s.get('idActivity')}|{s.get('name')}"
            ids[k] = ids.get(k, 0) + 1
        return jsonify({"ok": True, "ms": dt_ms, "turmas": len(raw), "atividades": ids})
    except Exception as e:
        return jsonify({"ok": False, "ms": int((time.monotonic() - t0) * 1000),
                        "erro": f"{type(e).__name__}: {e}"}), 502


@app.get("/api/slots")
def api_slots():
    """Grade agrupada por dia, com flag de disponibilidade.

    ?days=N → carrega só os próximos N dias (padrão FORM_FIRST_DAYS). A tela
    pede 4, depois 8, depois 10, para cada pedido caber na cota do EVO."""
    try:
        days = int(request.args.get("days") or FORM_FIRST_DAYS)
    except (TypeError, ValueError):
        days = FORM_FIRST_DAYS
    days = max(1, min(days, _form_days()))     # nunca além da janela configurada

    # 1) Prioridade: grade enviada pelo VPS (instantânea, sem tocar no EVO).
    if _pushed_fresh():
        dias = _agrupa_por_dia(_pushed_slice(days))
        return jsonify({"ok": True, "dias": dias, "maxOcupacao": FORM_MAX_OCUPACAO,
                        "days": days, "maxDays": _form_days(),
                        "temMais": days < _form_days(), "fonte": "vps"})

    # 1b) Modo só-push: NÃO calcula ao vivo. Sem grade fresca do VPS, devolve
    # "warming" na hora (rápido, sem tocar no EVO) e deixa o VPS reenviar
    # (auto-recuperação a cada 2 min). Assim o form nunca disputa a cota de
    # 40/min do EVO com o push — fim do 429 e do "aparece e some".
    if FORM_PUSH_ONLY:
        return jsonify({"ok": True, "dias": {}, "warming": True,
                        "days": days, "maxDays": _form_days(),
                        "temMais": days < _form_days(), "fonte": "push-only"})

    # 2) Reserva: cálculo local (com "warming") se o VPS não estiver enviando.
    try:
        slots = _get_slots_cached(days)
    except Exception:
        app.logger.exception("Falha ao listar grade")
        slots = _cache_de(days).get("data")

    if slots is None:
        # Grade ainda "aquecendo" (o cálculo roda em segundo plano). Responde JÁ,
        # sem prender a request; a página tenta de novo em instantes. Isso evita
        # o "Carregando..." infinito e o WORKER TIMEOUT.
        c = _cache_de(days)
        return jsonify({"ok": True, "dias": {}, "warming": True,
                        "days": days, "maxDays": _form_days(),
                        "temMais": days < _form_days(),
                        "_debug": {"error": c.get("error"), "refreshing": c.get("refreshing")}})

    dias = _agrupa_por_dia(slots)
    resp = {"ok": True, "dias": dias, "maxOcupacao": FORM_MAX_OCUPACAO,
            "days": days, "maxDays": _form_days(), "temMais": days < _form_days()}
    # Se veio vazio, expõe o motivo (erro do cálculo ou ainda aquecendo) para
    # diagnóstico — assim o /api/slots deixa de ser "vazio mudo".
    if not dias:
        c = _cache_de(days)
        resp["_debug"] = {
            "error": c.get("error"),
            "refreshing": c.get("refreshing"),
            "has_data": c.get("data") is not None,
        }
    return jsonify(resp)


@app.post("/api/book")
def api_book():
    dados = _corpo()
    erros, limpo = _valida(dados)
    if erros:
        return jsonify({"ok": False, "erros": erros}), 400

    id_config = dados.get("idConfiguration")
    activity_date = dados.get("activityDate")   # "yyyy-MM-dd HH:mm"

    no_fitily = fitily.ativo()            # unidade que já virou (FIT-02)
    evo = None if no_fitily else EvoClient()

    # limite: 1 aula experimental por pessoa. Se já foi vendido o serviço da
    # experimental para esse e-mail, telefone OU CPF, bloqueia (sem cadastrar nem vender).
    try:
        if no_fitily:
            if _ja_fez_experimental_fitily(limpo["cpf"], limpo["email"], limpo["telefone"]):
                return jsonify({"ok": False, "bloqueio": "ja_tem_experimental", "erro": BLOCK_MSG}), 409
        else:
            idp = evo.find_prospect_id(email=limpo["email"], phone=limpo["telefone"], document=limpo["cpf"])
            if idp and _ja_tem_experimental(evo, idp):
                return jsonify({"ok": False, "bloqueio": "ja_tem_experimental", "erro": BLOCK_MSG}), 409
    except Exception:
        app.logger.exception("Falha ao checar experimental existente (libero o agendamento)")

    # cadastro + venda + matrícula no EVO. A vaga do horário escolhido é revalidada
    # DENTRO do book_experimental (ele já busca a turma daquele horário e aplica o
    # teto de ocupação via max_ocupacao) — bem mais rápido que recalcular a grade
    # inteira aqui, que deixava o envio ~1 min. Se lotou/passou do teto/não existe
    # mais, ele levanta TurmaLotadaError (tratado abaixo).
    try:
        res = book_experimental(
            name=limpo["nome"], when=activity_date, email=limpo["email"],
            phone=limpo["telefone"], document=limpo["cpf"], birthday=limpo["nascimento"],
            max_ocupacao=FORM_MAX_OCUPACAO,
            evo=evo, canal="formulario",
        )
    except TurmaLotadaError:
        return jsonify({"ok": False, "erro": "Esse horário acabou de lotar. Escolha outro, por favor."}), 409
    except fitily.FitilyRecusa as e:
        # Página pública: não mostra o nome de quem já tem o telefone (FIT-06).
        msg = ("Esse telefone já está cadastrado para outra pessoa. Use o seu telefone ou fale com a recepção."
               if e.motivo == "outra_pessoa" else
               "Você já está cadastrada na unidade. Fale com a recepção para marcar a sua aula.")
        return jsonify({"ok": False, "bloqueio": e.motivo, "erro": msg}), 409
    except Exception as e:
        app.logger.exception("Falha no agendamento")
        return jsonify({"ok": False, "erro": f"Não consegui concluir o agendamento: {e}"}), 500

    # log de auditoria: guarda os dados COMPLETOS que a pessoa digitou + o que o
    # EVO fez com o cadastro (criou novo, reaproveitou antigo, e se conseguiu
    # atualizar os dados nesse reaproveitamento). É aqui que se confere o CPF/
    # e-mail/telefone/nascimento quando o cadastro do EVO veio incompleto.
    try:
        _booking_append({
            "nome": limpo["nome"], "cpf": limpo["cpf"],
            "telefone": br_phone_with_9(limpo["telefone"]),
            "email": limpo["email"], "nascimento": limpo["nascimento"],
            "when": res.when, "activity": res.activity,
            "origem": _texto(dados.get("origem"))[:40],
            "idProspect": res.id_prospect,
            # cadastro_novo=True → o EVO criou um cadastro do zero.
            # cadastro_novo=False → já existia (cadastro antigo); "atualizacao"
            # diz se conseguimos completar os dados dele agora.
            "cadastro_novo": res.prospect_created,
            "atualizacao": res.prospect_updated,
        })
    except Exception:
        app.logger.exception("Agendou mas falhou ao registrar o log de agendamento")

    # enfileira a confirmação p/ o PC enviar pelo WhatsApp do Studio
    try:
        msg = _confirm_message(limpo["nome"], res.when)
        _outbox_append({
            "ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "contactId": "form-" + limpo["cpf"],
            "name": limpo["nome"], "phone": br_phone_with_9(limpo["telefone"]),
            "when": res.when, "message": msg, "status": "pending",
        })
    except Exception:
        app.logger.exception("Agendou mas falhou ao enfileirar a confirmação")

    try:
        _ind_append("agendou", _corpo().get("origem", ""),
                    {"hora": _hora_de(res.when)})
    except Exception:
        pass
    return jsonify({"ok": True, "when": res.when, "idProspect": res.id_prospect,
                    "activity": res.activity})


@app.get("/api/ind/pending")
def api_ind_pending():
    if not _senha_ok(request.args.get("token"), OUTBOX_TOKEN):
        return jsonify({"ok": False, "erro": "nao autorizado"}), 401
    return jsonify({"ok": True, "eventos": _ind_read_all()})


@app.post("/api/ind/ack")
def api_ind_ack():
    if not _senha_ok(request.args.get("token"), OUTBOX_TOKEN):
        return jsonify({"ok": False, "erro": "nao autorizado"}), 401
    ids = _lista(_corpo().get("ids"))
    _ind_remove(ids)
    return jsonify({"ok": True, "removidos": len(ids)})


@app.get("/api/bookings/pending")
def api_bookings_pending():
    """Log completo dos agendamentos do formulário (o VPS puxa e persiste)."""
    if not _senha_ok(request.args.get("token"), OUTBOX_TOKEN):
        return jsonify({"ok": False, "erro": "nao autorizado"}), 401
    return jsonify({"ok": True, "rows": _booking_read_all()})


@app.post("/api/bookings/ack")
def api_bookings_ack():
    if not _senha_ok(request.args.get("token"), OUTBOX_TOKEN):
        return jsonify({"ok": False, "erro": "nao autorizado"}), 401
    ids = _lista(_corpo().get("ids"))
    _booking_remove(ids)
    return jsonify({"ok": True, "removidos": len(ids)})


@app.get("/api/outbox/pending")
def api_outbox_pending():
    if not _senha_ok(request.args.get("token"), OUTBOX_TOKEN):
        return jsonify({"ok": False, "erro": "não autorizado"}), 401
    pend = [r for r in _outbox_read_all() if r.get("status") == "pending"]
    return jsonify({"ok": True, "rows": pend})


@app.post("/api/outbox/ack")
def api_outbox_ack():
    if not _senha_ok(request.args.get("token"), OUTBOX_TOKEN):
        return jsonify({"ok": False, "erro": "não autorizado"}), 401
    keys = _lista(_corpo().get("keys"))
    _outbox_ack(keys)
    return jsonify({"ok": True, "acked": len(keys)})


@app.get("/health")
def health():
    return jsonify({"ok": True})


# ─────────────────────────────────────────────────────────────────────────
#  Helpers compartilhados por desmarcar/remarcar experimental
# ─────────────────────────────────────────────────────────────────────────
def _hora_turma(t):
    """Extrai 'HH:MM' de uma turma da grade (startTime/time/hour)."""
    s = str(t.get("startTime") or t.get("time") or t.get("hour") or "")
    m = re.search(r"(\d{1,2}:\d{2})", s)
    return m.group(1) if m else ""


def _achar_exp_ativa(evo, id_prospect, data, horario=""):
    """Varre as turmas do dia e acha a matrícula EXPERIMENTAL ATIVA do prospect
    (idProspect preenchido, sem idMember, não cancelada). Se veio horário, tenta
    as turmas daquele horário primeiro. Retorna (achado|None, turmas_checadas)."""
    try:
        turmas = evo.list_schedule(data, show_full_week=False, only_availables=False) or []
    except Exception:
        turmas = []
    if horario:
        turmas = sorted(turmas, key=lambda t: 0 if _hora_turma(t) == horario else 1)

    checadas = 0
    for t in turmas:
        idc = t.get("idConfiguration")
        if not idc:
            continue
        checadas += 1
        try:
            det = evo.schedule_detail(id_configuration=idc, activity_date=data) or {}
        except Exception:
            continue
        for en in (det.get("enrollments") or []):
            mesmo = str(en.get("idProspect") or "") == str(id_prospect)
            ativa = (en.get("status") != 2 and not en.get("justifiedAbsence")
                     and not en.get("removed") and not en.get("suspended"))
            if mesmo and not en.get("idMember") and ativa:
                return {
                    "idConfiguration": idc,
                    "activityDate": data,
                    "horario": _hora_turma(t),
                    "idActivitySession": en.get("idActivitySession") or det.get("idActivitySession"),
                    "status": en.get("status"),
                }, checadas
    return None, checadas


def _achar_turma_do_horario(evo, data, horario):
    """Acha o idConfiguration da turma que roda naquele dia+horário (HH:MM).
    Retorna (turma|None). Usa a grade completa (não só as com vaga)."""
    try:
        turmas = evo.list_schedule(data, show_full_week=False, only_availables=False) or []
    except Exception:
        turmas = []
    for t in turmas:
        if _hora_turma(t) == horario and t.get("idConfiguration"):
            return t
    return None


# ─────────────────────────────────────────────────────────────────────────
#  DESMARCAR aula experimental de LEAD (idProspect) — a SoFIA usa quando a lead
#  avisa que não pode ir. simular:true (padrão) só acha a matrícula. Cancela via
#  change-status (status=2 = falta justificada, reversível).
# ─────────────────────────────────────────────────────────────────────────
@app.post("/api/desmarcar-experimental")
def api_desmarcar_experimental():
    if not _senha_ok(request.headers.get("X-Sofia-Token"), SOFIA_TOKEN):
        return jsonify({"ok": False, "erro": "não autorizado"}), 401
    d = _corpo()
    telefone = only_digits(d.get("telefone"))
    data = _texto(d.get("data")).strip()[:10]      # yyyy-MM-dd
    horario = _texto(d.get("horario")).strip()     # HH:MM (opcional, filtra a turma)
    simular = d.get("simular", True)
    if not isinstance(simular, bool):
        simular = str(simular).lower() not in ("false", "0", "nao", "não")
    if not telefone or not data:
        return jsonify({"ok": False, "erro": "telefone e data (yyyy-MM-dd) obrigatórios"}), 400
    if fitily.ativo():
        # O Fitily não tem (ainda) como desmarcar pela integração: a recepção desmarca (FIT-06).
        return jsonify({"ok": False, "motivo": "desmarcar_pela_recepcao",
                        "nota": "No sistema desta unidade a SoFIA não desmarca: a recepção foi avisada e "
                                "desmarca. Diga isso à lead com carinho e, se ela quiser outro dia, use "
                                "remarcar_experimental (a troca de horário funciona)."}), 200

    evo = EvoClient()
    try:
        id_prospect = evo.find_prospect_id(phone=telefone)
    except Exception as e:
        return jsonify({"ok": False, "erro": f"falha ao buscar prospect: {e}"}), 200
    if not id_prospect:
        return jsonify({"ok": False, "motivo": "prospect_nao_encontrado"}), 200

    achado, checadas = _achar_exp_ativa(evo, id_prospect, data, horario)
    if not achado:
        return jsonify({"ok": False, "motivo": "sem_experimental_ativa_nesse_dia",
                        "idProspect": id_prospect, "turmas_checadas": checadas}), 200

    if simular:
        return jsonify({"ok": True, "simulado": True, "idProspect": id_prospect,
                        "achado": achado}), 200

    try:
        r = evo.change_session_status(status=2, id_prospect=id_prospect,
                                      id_configuration=achado["idConfiguration"],
                                      activity_date=data)
    except Exception as e:
        return jsonify({"ok": False, "erro": f"falha ao cancelar no EVO: {e}",
                        "idProspect": id_prospect, "achado": achado}), 200

    outbox_canceladas = 0
    try:
        outbox_canceladas = _outbox_cancelar_pending(telefone)
    except Exception:
        app.logger.exception("desmarcar: falha ao cancelar a confirmação na fila")

    return jsonify({"ok": True, "cancelado": True, "idProspect": id_prospect,
                    "achado": achado, "outbox_canceladas": outbox_canceladas,
                    "evo": r}), 200


# ─────────────────────────────────────────────────────────────────────────
#  REMARCAR aula experimental de LEAD (ATÔMICO) — desmarca a antiga E matricula
#  na nova numa ÚNICA chamada. Pré-checa a turma nova (existe/aberta/com vaga)
#  ANTES de desmarcar. Ordem: desmarca (gera reposição) → matricula; se a
#  matrícula falhar, REVERTE o cancelamento (status=0).
# ─────────────────────────────────────────────────────────────────────────
@app.post("/api/remarcar-experimental")
def api_remarcar_experimental():
    if not _senha_ok(request.headers.get("X-Sofia-Token"), SOFIA_TOKEN):
        return jsonify({"ok": False, "erro": "não autorizado"}), 401
    d = _corpo()
    telefone = only_digits(d.get("telefone"))
    data_antiga = _texto(d.get("data_antiga") or d.get("data")).strip()[:10]
    horario_antigo = _texto(d.get("horario_antigo") or d.get("horario")).strip()
    data_nova = _texto(d.get("data_nova")).strip()[:10]
    horario_novo = _texto(d.get("horario_novo") or d.get("horario_nova")).strip()
    simular = d.get("simular", True)
    if not isinstance(simular, bool):
        simular = str(simular).lower() not in ("false", "0", "nao", "não")
    if not telefone or not data_antiga or not data_nova or not horario_novo:
        return jsonify({"ok": False, "erro": "telefone, data_antiga, data_nova e "
                                             "horario_novo (HH:MM) obrigatórios"}), 400
    if fitily.ativo():
        return _remarcar_fitily(telefone, data_nova, horario_novo, simular)

    evo = EvoClient()
    try:
        id_prospect = evo.find_prospect_id(phone=telefone)
    except Exception as e:
        return jsonify({"ok": False, "erro": f"falha ao buscar prospect: {e}"}), 200
    if not id_prospect:
        return jsonify({"ok": False, "motivo": "prospect_nao_encontrado"}), 200

    achado, checadas = _achar_exp_ativa(evo, id_prospect, data_antiga, horario_antigo)
    if not achado:
        return jsonify({"ok": False, "motivo": "sem_experimental_ativa_no_dia_antigo",
                        "idProspect": id_prospect, "turmas_checadas": checadas}), 200

    turma_nova = _achar_turma_do_horario(evo, data_nova, horario_novo)
    if not turma_nova:
        return jsonify({"ok": False, "motivo": "turma_nova_nao_encontrada",
                        "idProspect": id_prospect, "achado": achado,
                        "data_nova": data_nova, "horario_novo": horario_novo}), 200
    idc_nova = turma_nova.get("idConfiguration")
    nova = {"idConfiguration": idc_nova, "activityDate": data_nova,
            "horario": _hora_turma(turma_nova)}

    if turma_fechada(turma_nova):
        return jsonify({"ok": False, "motivo": "turma_nova_fechada",
                        "idProspect": id_prospect, "de": achado, "para": nova}), 200
    if not session_has_room_normal(turma_nova):
        return jsonify({"ok": False, "motivo": "turma_nova_lotada",
                        "idProspect": id_prospect, "de": achado, "para": nova}), 200

    if simular:
        return jsonify({"ok": True, "simulado": True, "idProspect": id_prospect,
                        "desmarcar": achado, "marcar": nova}), 200

    try:
        evo.change_session_status(status=2, id_prospect=id_prospect,
                                  id_configuration=achado["idConfiguration"],
                                  activity_date=data_antiga)
    except Exception as e:
        return jsonify({"ok": False, "motivo": "falha_ao_desmarcar", "erro": f"{e}",
                        "idProspect": id_prospect, "de": achado, "para": nova}), 200

    try:
        r_enroll = evo.enroll_schedule(idc_nova, data_nova, id_prospect=id_prospect,
                                       origin="sofia-remarcacao")
    except Exception as e:
        antiga_revertida = False
        try:
            evo.change_session_status(status=0, id_prospect=id_prospect,
                                      id_configuration=achado["idConfiguration"],
                                      activity_date=data_antiga)
            antiga_revertida = True
        except Exception:
            pass
        return jsonify({"ok": False, "motivo": "falha_ao_marcar_nova", "erro": f"{e}",
                        "idProspect": id_prospect, "de": achado, "para": nova,
                        "antiga_revertida": antiga_revertida}), 200

    outbox_sobrescritas = 0
    outbox_nova = False
    try:
        outbox_sobrescritas, outbox_nova = _outbox_remarcado(telefone,
                                                             f"{data_nova} {horario_novo}")
    except Exception:
        app.logger.exception("remarcar: falha ao ajustar a confirmação na fila")

    return jsonify({"ok": True, "remarcado": True, "desmarcado": True,
                    "idProspect": id_prospect, "de": achado, "para": nova,
                    "outbox_sobrescritas": outbox_sobrescritas,
                    "outbox_nova": outbox_nova, "evo_enroll": r_enroll}), 200


def _remarcar_fitily(telefone, data_nova, horario_novo, simular):
    """Remarcar no Fitily = marcar de novo a MESMA lead (o Fitily troca a aula antiga
    pela nova numa operação só; se a nova não der, a antiga continua). FIT-06."""
    try:
        c = fitily.contato(telefone)
    except fitily.FitilyErro as e:
        return jsonify({"ok": False, "erro": f"falha ao consultar o Fitily: {e}"}), 200
    if c.get("kind") != "lead" or not c.get("id"):
        return jsonify({"ok": False, "motivo": "prospect_nao_encontrado"}), 200
    quando = f"{data_nova} {horario_novo[:5]}"
    if simular:
        try:
            aula = fitily._sessao_do_horario(datetime.strptime(quando, "%Y-%m-%d %H:%M"), False)
        except (ValueError, fitily.FitilyErro) as e:
            return jsonify({"ok": False, "erro": f"{e}"}), 200
        if not aula:
            return jsonify({"ok": False, "motivo": "turma_nova_nao_encontrada", "idProspect": c["id"]}), 200
        if not aula["disponivel"]:
            return jsonify({"ok": False, "motivo": "turma_nova_lotada", "idProspect": c["id"]}), 200
        return jsonify({"ok": True, "simulado": True, "idProspect": c["id"],
                        "marcar": {"idConfiguration": aula["idConfiguration"], "activityDate": data_nova,
                                   "horario": aula["time"]}}), 200
    try:
        res = fitily.marcar(c.get("name") or "", quando, phone=telefone, canal="sofia", mesma_pessoa=True)
    except TurmaLotadaError as e:
        motivo = "turma_nova_nao_encontrada" if "não há turma" in (e.reason or "") else "turma_nova_lotada"
        return jsonify({"ok": False, "motivo": motivo, "idProspect": c["id"],
                        "alternativas": [a.get("when") for a in (e.alternatives or [])][:5]}), 200
    except fitily.FitilyErro as e:
        return jsonify({"ok": False, "motivo": "falha_ao_marcar_nova", "erro": f"{e}", "idProspect": c["id"]}), 200
    outbox_sobrescritas, outbox_nova = 0, False
    try:
        outbox_sobrescritas, outbox_nova = _outbox_remarcado(telefone, res.when)
    except Exception:
        app.logger.exception("remarcar/Fitily: falha ao ajustar a confirmação na fila")
    return jsonify({"ok": True, "remarcado": True, "desmarcado": True, "idProspect": c["id"],
                    "para": {"idConfiguration": res.id_configuration, "activityDate": data_nova,
                             "horario": res.when[-5:]},
                    "outbox_sobrescritas": outbox_sobrescritas, "outbox_nova": outbox_nova}), 200


# ─────────────────────────────────────────────────────────────────────────
#  Detecção de "cadastro de outra pessoa" (mãe x filha com o mesmo contato)
# ─────────────────────────────────────────────────────────────────────────
def _nome_norm(s):
    """Normaliza para comparar nomes: sem acento, minúsculo, espaços colapsados."""
    s = unicodedata.normalize("NFD", str(s or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return " ".join(s.lower().split())


def _nome_do_prospect(p):
    n = (p.get("name") or p.get("firstName") or "").strip()
    ln = (p.get("lastName") or "").strip()
    full = (n + " " + ln).strip()
    return full or (p.get("fullName") or "").strip()


def _prospects_por_contato(evo, email, phone):
    """Todos os prospects que batem por e-mail OU telefone (com/sem o 9), sem repetir."""
    out, seen = [], set()
    try:
        if email:
            for p in (evo.find_prospects(email=email) or []):
                pid = p.get("idProspect")
                if pid and pid not in seen:
                    seen.add(pid); out.append(p)
        if phone:
            for tel in _evo_cellphone_variants(phone, config.EVO_DDI):
                for p in (evo.find_prospects(phone=tel, normalize_phone=False) or []):
                    pid = p.get("idProspect")
                    if pid and pid not in seen:
                        seen.add(pid); out.append(p)
    except Exception:
        app.logger.exception("book-sofia: falha ao buscar prospects por contato")
    return out


def _prospect_conflitante(evo, email, phone, nome):
    """Retorna o 1º prospect existente cujo NOME difere do informado (ex.: mãe x
    filha com o mesmo e-mail/telefone). None se não houver conflito real — se o
    nome for o mesmo (ou um contiver o outro), é a mesma pessoa reagendando."""
    alvo = _nome_norm(nome)
    if not alvo:
        return None
    for p in _prospects_por_contato(evo, email, phone):
        pn = _nome_norm(_nome_do_prospect(p))
        if pn and pn != alvo and pn not in alvo and alvo not in pn:
            return {
                "idProspect": p.get("idProspect"),
                "nome": _nome_do_prospect(p),
                "email": p.get("email") or "",
                "telefone": p.get("cellphone") or p.get("phone") or "",
            }
    return None


def _dup_por_telefone(evo, phone):
    """Critério de duplicado = TELEFONE. Retorna o 1º prospect existente cujo
    telefone REALMENTE bate (confere o retorno porque o EVO às vezes ignora o filtro
    e devolve uma lista genérica), independentemente do nome. None se não houver."""
    if not phone:
        return None
    for tel in _evo_cellphone_variants(phone, config.EVO_DDI):
        for p in (evo.find_prospects(phone=tel, normalize_phone=False) or []):
            if p.get("idProspect") and _prospect_bate_telefone(p, tel):
                return {
                    "idProspect": p.get("idProspect"),
                    "nome": _nome_do_prospect(p),
                    "email": p.get("email") or "",
                    "telefone": p.get("cellphone") or p.get("phone") or "",
                }
    return None


def _book_sofia_fitily(nome, email, telefone, when, nascimento, origem, acao, circuito):
    """/api/book-sofia na unidade que já virou para o Fitily (FIT-02, FIT-06).

    No Fitily um telefone é UMA pessoa: marcar de novo com ele troca a aula dela.
    - Operador (Express/painel): telefone já de uma lead → 409 cadastro_existente (a tela
      pergunta). "sobrescrever" = é a mesma pessoa (marca nela); "novo" = outra pessoa →
      só marca se o primeiro nome bater (senão recusa: use o telefone dela).
    - SoFIA sozinha: marca na lead do telefone só se o primeiro nome bater.
    Aluna e ex-aluna: recusa (a recepção marca). Falta nascimento/e-mail: 422 faltando."""
    operador = origem in ("express", "painel")
    if operador and acao not in ("sobrescrever", "novo"):
        try:
            c = fitily.contato(telefone)
        except fitily.FitilyErro as e:
            return jsonify({"ok": False, "erro": f"não consegui consultar o Fitily: {e}"}), 502
        if c.get("kind") == "lead":
            return jsonify({"ok": False, "motivo": "cadastro_existente", "existente": {
                "idProspect": c.get("id"), "nome": c.get("name") or "", "email": "",
                "telefone": br_phone_with_9(telefone)}}), 409
    try:
        res = book_experimental(name=nome, when=when, email=email, phone=telefone,
                                birthday=nascimento or None, circuito=circuito,
                                canal="express" if operador else "sofia",
                                mesma_pessoa=(operador and acao == "sobrescrever"))
    except TurmaLotadaError as e:
        app.logger.warning("book-sofia/Fitily (%s): não agendou %s — %s", origem or "sofia", when, e)
        return jsonify({"ok": False, "motivo": "sem_vaga", "detalhe": str(e),
                        "alternativas": [a.get("when") for a in (e.alternatives or [])][:5]}), 409
    except fitily.FitilyFaltaDado as e:
        return jsonify({"ok": False, "motivo": "faltando", "campos": e.campos, "erro": str(e)}), 422
    except fitily.FitilyRecusa as e:
        return jsonify({"ok": False, "motivo": "recusado_fitily", "recusa": e.motivo, "erro": str(e),
                        "existente": e.existente}), 409
    except Exception as e:
        # Nunca 5xx aqui: quem chama repete o 5xx, e repetir o POST pode marcar de novo.
        app.logger.exception("book-sofia/Fitily: falha no agendamento")
        return jsonify({"ok": False, "erro": f"não consegui agendar no Fitily: {e}"}), 422

    try:
        _booking_append({
            "nome": nome, "cpf": "", "telefone": br_phone_with_9(telefone),
            "email": email, "nascimento": nascimento,
            "when": res.when, "activity": res.activity, "origem": "sofia",
            "idProspect": res.id_prospect, "cadastro_novo": res.prospect_created,
            "atualizacao": res.prospect_updated, "sistema": "fitily",
        })
    except Exception:
        app.logger.exception("Sofia/Fitily: agendou mas falhou ao registrar o log")
    try:
        _outbox_append({
            "ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "contactId": "sofia-" + (telefone or ""),
            "name": nome, "phone": br_phone_with_9(telefone),
            "when": res.when, "message": _confirm_message(nome, res.when), "status": "pending",
            **({"origem": origem} if origem else {}),
        })
    except Exception:
        app.logger.exception("Sofia/Fitily: agendou mas falhou ao enfileirar a confirmação")
    resp = {"ok": True, "when": res.when, "idProspect": res.id_prospect, "activity": res.activity}
    if (res.prospect_updated or {}).get("substituiu_aula_anterior"):
        resp["aviso"] = "Agendado. Ela tinha outra aula experimental marcada no Fitily: ficou só esta nova."
    return jsonify(resp)


@app.post("/api/book-sofia")
def api_book_sofia():
    # 1) Autenticação simples por token compartilhado (só a Sofia conhece).
    if not _senha_ok(request.headers.get("X-Sofia-Token"), SOFIA_TOKEN):
        return jsonify({"ok": False, "erro": "não autorizado"}), 401

    dados = _corpo()
    nome = _texto(dados.get("nome")).strip()
    email = _texto(dados.get("email")).strip().lower()
    telefone = only_digits(dados.get("telefone"))
    when = _texto(dados.get("when")).strip()   # "quinta-feira às 16:30" ou "2026-07-30 16:30"
    # origem: "express" (Cadastro Express) ganha texto de confirmação próprio no
    # bot do Studio; vazio = fluxo SoFIA/formulário (texto padrão). Vai junto na
    # OUTBOX para o enviador escolher o modelo certo.
    origem = _texto(dados.get("origem")).strip().lower()
    if origem not in ("express", "painel"):
        origem = ""
    # tipo "circuito": experimental do CIRCUITO SLIM (turmas de circuito + serviço
    # próprio, id por unidade). Só o operador (Express) escolhe isso.
    circuito = _texto(dados.get("tipo")).strip().lower() == "circuito" and origem in ("express", "painel")

    # 2) Validação mínima (sem CPF/nascimento — fluxo leve do WhatsApp).
    if len(nome.split()) < 2:
        return jsonify({"ok": False, "erro": "nome incompleto"}), 400
    # E-mail é OBRIGATÓRIO: o EVO passou a exigi-lo no cadastro do prospect.
    if not email or "@" not in email:
        return jsonify({"ok": False, "erro": "email obrigatório"}), 400
    if not when:
        return jsonify({"ok": False, "erro": "horário não informado"}), 400
    # Data de nascimento (opcional; o Fitily exige para lead nova — FIT-06).
    nascimento = _texto(dados.get("nascimento")).strip()[:10]
    if nascimento and not re.match(r"^\d{4}-\d{2}-\d{2}$", nascimento):
        return jsonify({"ok": False, "erro": "data de nascimento inválida (use AAAA-MM-DD)"}), 400

    # 2b) Cadastro de OUTRA pessoa com o mesmo e-mail/telefone? (clássico: mãe x
    #     filha). Só age quando o NOME difere do cadastro encontrado. A tela decide
    #     via "acao_duplicado": "sobrescrever" (reusa/atualiza o existente) ou
    #     "novo" (cria um cadastro à parte).
    acao = _texto(dados.get("acao_duplicado")).strip().lower()
    OPERADOR = {"express", "painel"}
    if fitily.ativo():
        return _book_sofia_fitily(nome, email, telefone, when, nascimento, origem, acao, circuito)
    evo = EvoClient()
    # Critério de duplicado = TELEFONE (regra do Studio). Dois fluxos:
    #  • OPERADOR no painel (Cadastro Express e widget da conversa): se já existe
    #    cadastro com esse telefone, PARA e PERGUNTA (409) — a tela decide
    #    "sobrescrever" (atualiza o existente) ou "novo" (cria à parte).
    #  • SoFIA SOZINHA na conversa (sem operador, origem vazia/"sofia"): NUNCA
    #    sobrescreve — sempre cria um cadastro novo.
    if origem in OPERADOR:
        if acao not in ("sobrescrever", "novo"):
            dup = _dup_por_telefone(evo, telefone)
            if dup:
                return jsonify({"ok": False, "motivo": "cadastro_existente", "existente": dup}), 409
        forcar_novo = (acao == "novo")
    else:
        # SoFIA autônoma: sempre cria novo (não reaproveita/atualiza cadastro alheio)…
        forcar_novo = True
        # …EXCETO ex-aluna / quem já fez experimental (a SoFIA manda reusar_cadastro
        # pelas tags do painel): o cadastro já existe no EVO e só falta vender a aula.
        # Reaproveita SÓ se o primeiro nome do cadastro achado pelo telefone bater com
        # o informado — nome diferente no mesmo telefone é outra pessoa (mãe x filha).
        if _texto(dados.get("reusar_cadastro")).strip() in ("1", "true", "sim"):
            try:
                dup = _dup_por_telefone(evo, telefone)
            except Exception:  # leitura falhou → segue criando novo (como antes)
                dup = None
            def _pn(v):
                v = unicodedata.normalize("NFD", str(v or "")).encode("ascii", "ignore").decode().lower().split()
                return v[0] if v else ""
            if dup and _pn(dup.get("nome")) and _pn(dup.get("nome")) == _pn(nome):
                forcar_novo = False
                app.logger.info("book-sofia: reaproveitando o cadastro %s (%s) de quem já é ex-aluna/fez experimental",
                                dup.get("idProspect"), dup.get("nome"))
    # Para "criar novo": guarda os ids já existentes, p/ detectar se o EVO "mesclou"
    # (não aceitou e-mail/telefone duplicado e devolveu o cadastro antigo).
    ids_antes = set()
    if forcar_novo:
        ids_antes = {str(p.get("idProspect")) for p in _prospects_por_contato(evo, email, telefone) if p.get("idProspect")}

    # 3) Agenda no EVO reusando TODA a sua lógica (cadastro + venda + matrícula,
    #    deduplicação, limite de experimentais, etc.). CPF/nascimento ficam de fora.
    try:
        res = book_experimental(name=nome, when=when, email=email, phone=telefone,
                                forcar_novo=forcar_novo, reuse_por="phone", evo=evo, circuito=circuito)
    except TurmaLotadaError as e:
        # Turma cheia / inexistente / fora de janela: o lead JÁ foi cadastrado no EVO.
        # Devolvemos as alternativas para a Sofia oferecer outro horário à aluna.
        app.logger.warning("book-sofia (%s): não agendou %s — %s", origem or "sofia", when, e)
        return jsonify({
            "ok": False,
            "motivo": "sem_vaga",
            "detalhe": str(e),
            "alternativas": [a.get("when") for a in (e.alternatives or [])][:5],
        }), 409
    except Exception as e:
        app.logger.exception("Sofia: falha no agendamento")
        # Recusa do EVO (HTTP 4xx: sem direito à atividade, venda já feita, dado
        # inválido…) é DEFINITIVA: devolve 422 para quem chamou NÃO repetir — repetir
        # revendia o serviço ("Amount of sale of this plan already achieved").
        definitivo = " -> HTTP 4" in str(e)
        return jsonify({"ok": False, "erro": f"não consegui agendar: {e}"}), (422 if definitivo else 500)

    # 3b) Log de auditoria (mesmo do formulário). No fluxo da Sofia não há
    #     CPF/nascimento, mas registramos o que veio + o que o EVO fez com o
    #     cadastro (novo/reaproveitado/atualizado).
    try:
        _booking_append({
            "nome": nome, "cpf": "", "telefone": br_phone_with_9(telefone),
            "email": email, "nascimento": "",
            "when": res.when, "activity": res.activity, "origem": "sofia",
            "idProspect": res.id_prospect,
            "cadastro_novo": res.prospect_created,
            "atualizacao": res.prospect_updated,
        })
    except Exception:
        app.logger.exception("Sofia: agendou mas falhou ao registrar o log")

    # 4) Enfileira a confirmação na OUTBOX — o bot do Studio (8550-8065) vai ler
    #    essa fila e enviar a mensagem para a aluna, igual ao fluxo do formulário.
    try:
        msg = _confirm_message(nome, res.when)
        _outbox_append({
            "ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "contactId": "sofia-" + (telefone or ""),
            "name": nome, "phone": br_phone_with_9(telefone),
            "when": res.when, "message": msg, "status": "pending",
            # "express" → o robô usa o texto/flyer PRÓPRIO do Cadastro Express
            # (enviar_confirmacoes.js: ehExpress). Sem isso o Express saía com o
            # texto genérico do formulário.
            **({"origem": origem} if origem else {}),
        })
    except Exception:
        app.logger.exception("Sofia: agendou mas falhou ao enfileirar a confirmação")

    # 5) Sucesso: a aula foi agendada no EVO.
    resp = {
        "ok": True,
        "when": res.when,               # "2026-07-30 16:30" (data real resolvida)
        "idProspect": res.id_prospect,
        "activity": res.activity,
    }
    # "Criar novo" mas o EVO devolveu um id que já existia = ele não separa cadastros
    # com o mesmo e-mail/telefone. Agendou, mas ficou no cadastro existente.
    if forcar_novo and str(res.id_prospect) in ids_antes:
        resp["aviso"] = ("Agendado, mas ficou no cadastro existente — o EVO não separa "
                         "dois cadastros com o mesmo e-mail/telefone. Para um cadastro "
                         "próprio, use um e-mail diferente.")
    return jsonify(resp)

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "8000")), debug=True)
