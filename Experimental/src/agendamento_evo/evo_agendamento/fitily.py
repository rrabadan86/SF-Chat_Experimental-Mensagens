"""fitily.py — aula experimental pelo Fitily (etapa 2B da migração EVO → Fitily).

Grade de horários e marcação da experimental no Fitily, no MESMO formato que o
orquestrador do EVO devolve, para o formulário, a SoFIA e o Cadastro Express não
mudarem nada quando a unidade virar.

- FIT-02: só vale quando a virada for liberada (`VIRADA_LIBERADA`, igual ao
  `fonte-gestao.js`) E a unidade estiver em "fitily" (data/fonte-gestao.json).
  Até lá, `ativo()` é False e nada aqui é chamado.
- FIT-06: a única gravação no Fitily é POST /trial-bookings (marcar a experimental).
  Antes de marcar, confere o telefone em /contacts: no Fitily um telefone é UMA
  pessoa e marcar de novo com o mesmo telefone SUBSTITUI a aula dela — então nome
  diferente (mãe x filha) não marca; aluna e ex-aluna também não (o Fitily recusa).
- FIT-03: até 4 pedidos por segundo, um de cada vez; 429 tenta de novo (o POST só
  no 429, que o Fitily não processou); a grade lê de 14 em 14 dias.
- FIT-05: a origem da lead vem do canal (SoFIA, formulário, Express), escolhida no painel.

A chave (FITILY_API_KEY) é relida do .env do robô a cada pedido (FIT-01) e nunca
aparece em mensagem nem em log.
"""
import json
import os
import threading
import time
import unicodedata
from datetime import datetime, timedelta

import requests

from . import config
from .util import agora_brasilia, br_phone_with_9, only_digits, parse_when

VIRADA_LIBERADA = True  # mesmo valor do fonte-gestao.js (o teste confere os dois)

_AQUI = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(_AQUI, "..", "..", "..", "data")
FONTE_FILE = os.path.join(DATA_DIR, "fonte-gestao.json")
BOOKINGS_FILE = os.path.join(DATA_DIR, "bookings.json")   # log do painel (pull-bookings.js)
ENV_ROBO = os.path.join(_AQUI, "..", "..", "..", ".env")
PREFIXO = "/v1/integrations"
INTERVALO = 0.25            # FIT-03: 4 pedidos por segundo
TENTATIVAS = 3
BLOCO_GRADE = 14            # /schedule aceita até 14 dias por pedido
TIPO_SLIMFIT, TIPO_CIRCUITO = "SLIMFIT", "CIRCUITO"
NOTA_CANAL = {"sofia": "Agendado pela SoFIA (WhatsApp)",
              "formulario": "Agendado pelo formulário do site",
              "express": "Agendado pelo Cadastro Express (painel)"}


# ─────────────────────────── quem está valendo ───────────────────────────
def _fonte():
    try:
        with open(FONTE_FILE, encoding="utf-8") as f:
            o = json.load(f)
        return o if isinstance(o, dict) else {}
    except (OSError, ValueError):
        return {}


def sistema():
    """'evo' ou 'fitily'. Enquanto a virada não for liberada, é sempre 'evo' (FIT-02)."""
    if not VIRADA_LIBERADA:
        return "evo"
    return "fitily" if _fonte().get("sistema") == "fitily" else "evo"


def ativo():
    return sistema() == "fitily"


def origem_do_canal(canal):
    return str(((_fonte().get("origens") or {}).get(canal) or "")).strip()


# ──────────────────────────────── erros ────────────────────────────────
class FitilyErro(RuntimeError):
    """Erro do Fitily, com a mensagem em português para quem atende."""

    def __init__(self, msg, status=None, codigo=None, detalhes=None):
        super().__init__(msg)
        self.status, self.codigo, self.detalhes = status, codigo, detalhes


class FitilyRecusa(FitilyErro):
    """Não dá para marcar experimental para esse telefone (motivo: 'aluna', 'ex_aluna'
    ou 'outra_pessoa'). `existente` traz o nome que o Fitily tem para o telefone."""

    def __init__(self, motivo, msg, existente=None):
        super().__init__(msg, codigo=motivo)
        self.motivo, self.existente = motivo, existente or {}


class FitilyFaltaDado(FitilyErro):
    """O Fitily exige e-mail e data de nascimento para marcar."""

    def __init__(self, msg, campos):
        super().__init__(msg, codigo="BOOKING_CONTACT_REQUIRED")
        self.campos = campos


# ─────────────────────────────── ligação ───────────────────────────────
def _chave():
    """FITILY_API_KEY do .env do robô (relida a cada uso); senão a do ambiente."""
    try:
        with open(ENV_ROBO, encoding="utf-8") as f:
            for raw in f:
                linha = raw.strip()
                if linha.startswith("FITILY_API_KEY=") or linha.startswith("export FITILY_API_KEY="):
                    v = linha.split("=", 1)[1].strip()
                    if v[:1] in ('"', "'") and v[-1:] == v[:1]:
                        v = v[1:-1]
                    if v:
                        return v
    except OSError:
        pass
    return (os.getenv("FITILY_API_KEY") or "").strip()


def _base():
    return (os.getenv("FITILY_API_URL") or "https://api.fitily.com.br").rstrip("/") + PREFIXO


_fila = threading.Lock()
_ultimo = [0.0]


def _pedido(metodo, rota, params=None, corpo=None, sessao=None):
    """Um pedido ao Fitily, um de cada vez e com 0,25 s de intervalo (FIT-03).
    Devolve (status, json). Erro de rede/5xx no GET e 429 em qualquer pedido tentam
    de novo; o POST não repete em erro de rede (não sabemos se o Fitily gravou)."""
    chave = _chave()
    if not chave:
        raise FitilyErro("A chave do Fitily não está salva (WhatsApp → Configuração → Sistema de gestão).")
    http = sessao or requests
    cab = {"Authorization": "Bearer " + chave, "Accept": "application/json"}
    ultimo_erro = None
    for tentativa in range(TENTATIVAS):
        with _fila:
            espera = INTERVALO - (time.monotonic() - _ultimo[0])
            if espera > 0:
                time.sleep(espera)
            try:
                r = http.request(metodo, _base() + rota, params=params, json=corpo, headers=cab, timeout=30)
            except requests.RequestException as e:
                r, ultimo_erro = None, e
            _ultimo[0] = time.monotonic()
        if r is None:
            if metodo != "GET":
                raise FitilyErro("Não consegui falar com o Fitily (rede). Confira no Fitily se a aula foi marcada.")
            time.sleep(1 + tentativa)
            continue
        if r.status_code == 429 or (r.status_code >= 500 and metodo == "GET"):
            try:
                pausa = float(r.headers.get("Retry-After") or 0)
            except ValueError:
                pausa = 0
            time.sleep(min(max(pausa, 1 + tentativa), 10))
            ultimo_erro = f"HTTP {r.status_code}"
            continue
        try:
            j = r.json()
        except ValueError:
            j = {}
        return r.status_code, j
    raise FitilyErro(f"O Fitily não respondeu depois de {TENTATIVAS} tentativas ({ultimo_erro}).")


def _ler(rota, params=None, sessao=None):
    st, j = _pedido("GET", rota, params=params, sessao=sessao)
    if st == 401:
        raise FitilyErro("O Fitily recusou a chave (confira em WhatsApp → Configuração → Sistema de gestão).", st)
    if st >= 400:
        e = (j or {}).get("error") or {}
        raise FitilyErro(e.get("message") or f"O Fitily respondeu HTTP {st}.", st, e.get("code"))
    return j or {}


# ─────────────────────────────── grade ───────────────────────────────
def _dt(data, hora):
    return datetime.strptime(f"{data} {str(hora)[:5]}", "%Y-%m-%d %H:%M")


def _antecedencia_ok(alvo, agora):
    return (alvo - agora).total_seconds() / 3600.0 >= config.antecedencia_horas()


def _experimentais_por_aula(de, ate, sessao=None):
    """Quantas experimentais marcadas (status booked) há em cada aula (sessionId)."""
    j = _ler("/trials", {"from": de.isoformat(), "to": ate.isoformat()}, sessao)
    cont = {}
    for t in j.get("items") or []:
        if t.get("status") == "booked":
            cont[t.get("sessionId")] = cont.get(t.get("sessionId"), 0) + 1
    return cont


def _itens(de, ate, circuito=False, agora=None, sessao=None, filtrar_antecedencia=True):
    """Aulas de `de` a `ate` (datas, inclusive) no formato da grade do EVO."""
    agora = agora or agora_brasilia()
    tipo = TIPO_CIRCUITO if circuito else TIPO_SLIMFIT
    aulas, d = [], de
    while d <= ate:
        fim = min(ate, d + timedelta(days=BLOCO_GRADE - 1))
        aulas += _ler("/schedule", {"from": d.isoformat(), "to": fim.isoformat()}, sessao).get("items") or []
        d = fim + timedelta(days=1)
    lim = 0 if circuito else config.max_experimentais()   # AGE-03: só nas turmas SlimFit
    exps = _experimentais_por_aula(de, ate, sessao) if lim else {}
    out, vistos = [], set()
    for s in aulas:
        if str(s.get("classTypeCode") or "").upper() != tipo or s.get("sessionId") in vistos:
            continue
        try:
            dt = _dt(s["date"], s["startTime"])
        except (KeyError, ValueError):
            continue
        if dt < agora or (filtrar_antecedencia and not _antecedencia_ok(dt, agora)):
            continue
        vistos.add(s.get("sessionId"))
        cap, livres = s.get("capacity"), s.get("freeSeats")
        livres = max(int(livres or 0), 0)
        disponivel = bool(s.get("bookable", True)) and not s.get("started") and livres > 0
        n_exp = exps.get(s.get("sessionId"), 0) if lim else None
        if disponivel and lim and n_exp >= lim:
            disponivel = False
        out.append({
            "idConfiguration": s.get("sessionId"),
            "activityDate": dt.strftime("%Y-%m-%d %H:%M"),
            "date": dt.strftime("%Y-%m-%d"),
            "time": dt.strftime("%H:%M"),
            "weekday": dt.weekday(),
            "activity": s.get("classTypeName") or tipo,
            "capacity": cap,
            "ocupation": (cap - livres) if isinstance(cap, int) else None,
            "freeSpots": livres,
            "experimentais": n_exp,
            "disponivel": disponivel,
        })
    out.sort(key=lambda x: x["activityDate"])
    return out


def slots(days=None, circuito=False, now=None, sessao=None):
    """Grade da experimental nos próximos `days` dias (AGE-08), igual a available_slots."""
    agora = now or agora_brasilia()
    days = days or config.grade_dias()
    de = agora.date()
    return _itens(de, de + timedelta(days=days - 1), circuito, agora, sessao)


# ─────────────────────────────── marcar ───────────────────────────────
def _primeiro_nome(v):
    v = unicodedata.normalize("NFD", str(v or "")).encode("ascii", "ignore").decode().lower().split()
    return v[0] if v else ""


def contato(telefone, sessao=None):
    """O que o Fitily tem para esse telefone: {kind: lead|aluna|ex_aluna|none, id, name, ...}."""
    tel = only_digits(telefone)
    if len(tel) < 8:
        return {"kind": "none"}
    return _ler("/contacts", {"phone": tel}, sessao)


def conferir_telefone(telefone, nome, mesma_pessoa=False, sessao=None):
    """FIT-06: barra antes de marcar. Devolve o contato (lead da mesma pessoa ou none)."""
    c = contato(telefone, sessao)
    kind = c.get("kind")
    if kind == "aluna":
        raise FitilyRecusa("aluna", "Esse telefone é de uma aluna no Fitily: a recepção cuida da aula dela.",
                           {"nome": c.get("name") or ""})
    if kind == "ex_aluna":
        raise FitilyRecusa("ex_aluna", "Esse telefone é de uma ex-aluna no Fitily, que não deixa marcar "
                           "aula experimental para ex-aluna: a recepção marca a aula.", {"nome": c.get("name") or ""})
    if kind == "lead" and not mesma_pessoa:
        a, b = _primeiro_nome(c.get("name")), _primeiro_nome(nome)
        if a and b and a != b:
            raise FitilyRecusa("outra_pessoa",
                               f"Esse telefone já é de {c.get('name')} no Fitily. Lá cada telefone é uma pessoa: "
                               "marcar com ele trocaria a aula dela. Use o telefone da própria pessoa.",
                               {"id": c.get("id"), "nome": c.get("name") or "", "telefone": only_digits(telefone)})
    return c


def _sessao_do_horario(alvo, circuito, sessao=None):
    """A aula do horário pedido (ou None) — lida sem o filtro de antecedência."""
    d = alvo.date()
    for it in _itens(d, d, circuito, agora=alvo - timedelta(seconds=1), sessao=sessao, filtrar_antecedencia=False):
        if it["activityDate"] == alvo.strftime("%Y-%m-%d %H:%M"):
            return it
    return None


def _alternativas(circuito, sessao=None, limite=5):
    try:
        return [{"when": s["activityDate"], "activity": s["activity"], "idConfiguration": s["idConfiguration"],
                 "freeSpots": s["freeSpots"]} for s in slots(circuito=circuito, sessao=sessao) if s["disponivel"]][:limite]
    except FitilyErro:
        return []


# Lead sem data de nascimento quando o Fitily exige (BOOKING_CONTACT_REQUIRED): entra com
# 01/01/2000 e fica na lista "Nascimento a confirmar" do resumo do dia — sem o nascimento o
# Fitily também não gera o link do PAR-Q (FIT-10). O robô ignora essa data (sem parabéns).
# (decisão do dono, 15/12/2026)
NASC_PADRAO = "2000-01-01"
NASC_ARQ = os.path.join(DATA_DIR, "fitily-nascimento-a-confirmar.json")


def _anotar_nasc_padrao(nome, canal):
    try:
        try:
            with open(NASC_ARQ, encoding="utf-8") as f:
                o = json.load(f)
        except Exception:
            o = {}
        itens = [x for x in (o.get("itens") or []) if isinstance(x, dict)][-200:]
        itens.append({"dia": agora_brasilia().strftime("%Y-%m-%d"), "nome": str(nome or "")[:80], "canal": canal})
        os.makedirs(DATA_DIR, exist_ok=True)
        tmp = NASC_ARQ + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"itens": itens}, f, ensure_ascii=False, indent=1)
        os.replace(tmp, NASC_ARQ)
    except Exception:
        pass  # a lista é só aviso; nunca atrapalha o agendamento


def marcar(name, when, email=None, phone=None, birthday=None, canal="sofia", circuito=False,
           mesma_pessoa=False, sessao=None, _nasc_padrao=False):
    """Marca a experimental no Fitily. Mesmo retorno do book_experimental (BookingResult);
    turma cheia/inexistente → TurmaLotadaError com alternativas."""
    from .orchestrator import BookingResult, TurmaLotadaError  # evita import circular

    alvo = parse_when(when)
    quando = alvo.strftime("%Y-%m-%d %H:%M")
    tel = only_digits(phone)
    if not tel:
        raise FitilyErro("Sem telefone não dá para marcar no Fitily (o telefone identifica a pessoa).")
    nome = " ".join(str(name or "").split())

    if alvo < agora_brasilia():
        raise TurmaLotadaError(quando, _alternativas(circuito, sessao), "esse horário já passou")
    aula = _sessao_do_horario(alvo, circuito, sessao)
    if not aula:
        raise TurmaLotadaError(quando, _alternativas(circuito, sessao), "não há turma nesse horário")
    if not aula["disponivel"]:
        motivo = "limite de experimentais da turma" if aula["freeSpots"] else "sem vaga"
        raise TurmaLotadaError(quando, _alternativas(circuito, sessao), motivo)

    c = conferir_telefone(tel, nome, mesma_pessoa, sessao)
    corpo = {"sessionId": aula["idConfiguration"], "notes": NOTA_CANAL.get(canal, "")[:500] or None}
    if email:
        corpo["email"] = str(email).strip().lower()
    if birthday:
        corpo["birthDate"] = str(birthday)[:10]
    if c.get("kind") == "lead" and c.get("id"):
        corpo["leadId"] = c["id"]
    else:
        origem = origem_do_canal(canal)
        if not origem:
            raise FitilyErro("A origem das leads deste canal não foi escolhida no painel "
                             "(WhatsApp → Configuração → Sistema de gestão).")
        lead = {"name": nome, "phone": tel, "leadSourceId": origem}
        if email:
            lead["email"] = corpo["email"]
        if birthday:
            lead["birthDate"] = corpo["birthDate"]
        corpo["lead"] = lead
    corpo = {k: v for k, v in corpo.items() if v is not None}

    st, j = _pedido("POST", "/trial-bookings", corpo=corpo, sessao=sessao)
    if st in (200, 201):
        if _nasc_padrao:
            _anotar_nasc_padrao(nome, canal)
        b = j.get("booking") or {}
        when_ok = f"{b.get('date') or aula['date']} {str(b.get('startTime') or aula['time'])[:5]}"
        return BookingResult(
            id_prospect=j.get("leadId"), prospect_created=not j.get("leadReused"),
            id_configuration=b.get("sessionId") or aula["idConfiguration"], when=when_ok,
            activity=aula["activity"], service="Fitily", sold=False, enrolled=True,
            prospect_updated={"fitily": True, "substituiu_aula_anterior": bool(j.get("replacedPrevious"))},
        )
    e = (j or {}).get("error") or {}
    cod, msg = str(e.get("code") or ""), e.get("message") or f"O Fitily respondeu HTTP {st}."
    if cod == "BOOKING_CONTACT_REQUIRED" and email and not birthday and not _nasc_padrao:
        return marcar(name, when, email, phone, NASC_PADRAO, canal, circuito, mesma_pessoa, sessao, _nasc_padrao=True)
    if cod == "BOOKING_CONTACT_REQUIRED":
        faltam = [x for x, v in (("email", email), ("nascimento", birthday)) if not v] or ["email", "nascimento"]
        raise FitilyFaltaDado(msg, faltam)
    if cod == "CONTACT_NOT_A_LEAD":
        kind = ((j.get("details") or {}).get("kind")) or "aluna"
        raise FitilyRecusa(kind if kind in ("aluna", "ex_aluna") else "aluna", msg)
    if st == 404 or any(p in cod for p in ("FULL", "SEAT", "CAPACITY", "STARTED", "NOT_BOOKABLE", "PAST")):
        raise TurmaLotadaError(quando, _alternativas(circuito, sessao), msg)
    raise FitilyErro(msg, st, cod)


# ───────────────────── AGE-01: uma experimental por pessoa ─────────────────────
def ja_fez_experimental(cpf, email, telefone, pendentes=(), sessao=None):
    """AGE-01 na unidade do Fitily: o CPF não vai para o Fitily, então a conferência é
    no NOSSO log de agendamentos (data/bookings.json do painel + `pendentes`, os que o
    painel ainda não puxou): mesmo CPF, e-mail ou telefone = já fez. Depois, pelo
    telefone, o Fitily: lead que já está em experimental também conta."""
    def _tel(v):
        return br_phone_with_9(v)[-10:]
    cpf, email, tel = only_digits(cpf), (email or "").strip().lower(), _tel(telefone)
    linhas = list(pendentes or [])
    try:
        with open(BOOKINGS_FILE, encoding="utf-8") as f:
            o = json.load(f)
        linhas += o if isinstance(o, list) else []
    except (OSError, ValueError):
        pass
    for r in linhas:
        if not isinstance(r, dict):
            continue
        if cpf and only_digits(r.get("cpf")) == cpf:
            return True
        if email and str(r.get("email") or "").strip().lower() == email:
            return True
        if len(tel) >= 10 and _tel(r.get("telefone")) == tel:
            return True
    c = contato(telefone, sessao)
    return c.get("kind") == "lead" and str(c.get("status") or "").lower() == "experimental"


# ───────────────────── alunas (foto das ativas — FIT-07) ─────────────────────
def alunas(status="all", sessao=None, max_paginas=200):
    """Todas as alunas do Fitily (/students), página por página até o fim (FIT-03)."""
    out, cursor = [], ""
    for _ in range(max_paginas):
        params = {"status": status, "limit": 200}
        if cursor:
            params["cursor"] = cursor
        j = _ler("/students", params, sessao)
        out += j.get("items") or []
        cursor = j.get("nextCursor")
        if not cursor:
            return out
    raise FitilyErro("O Fitily devolveu páginas demais de alunas.")


_STATUS_EVO = {"ativa": "active", "trancada": "suspended"}


def chave_pessoa(a):
    """Id da pessoa nos nossos arquivos: o número do EVO de quem veio da migração (o
    histórico, as tags e os envios já usam esse número); quem é nova no Fitily, o id de lá."""
    return str(a.get("evoId")) if a.get("evoId") not in (None, "") else str(a.get("id"))


def membros_como_evo(itens):
    """Alunas do Fitily no formato da lista /members do EVO, para a foto das ativas
    (run_ativas_foto.py) fazer as mesmas contas. Devolve (membros, nomes, telefones)."""
    membros, nomes, tels = [], {}, {}
    hoje = agora_brasilia().date().isoformat()
    for a in itens or []:
        k = chave_pessoa(a)
        st = _STATUS_EVO.get(a.get("personStatus"), "inactive")
        ms = []
        for c in a.get("contracts") or []:
            canc = str(c.get("cancelledAt") or "")[:10]
            fim = str(c.get("endDate") or "")[:10]
            # Status do contrato como o EVO dava: cancelado, encerrado (já venceu) ou o da pessoa.
            stc = "canceled" if canc else ("finished" if fim and fim < hoje else st)
            ms.append({"name": c.get("planName") or "", "startDate": c.get("startDate"),
                       "endDate": c.get("endDate"), "cancelDate": canc or None, "membershipStatus": stc})
        nome = " ".join(str(a.get("name") or "").split())
        membros.append({"idMember": k, "firstName": nome.split(" ")[0] if nome else "",
                        "membershipStatus": st, "memberships": ms})
        if nome:
            nomes[k] = nome
        t = only_digits(a.get("phoneE164") or a.get("phone"))
        if t:
            tels[k] = t
    return membros, nomes, tels
