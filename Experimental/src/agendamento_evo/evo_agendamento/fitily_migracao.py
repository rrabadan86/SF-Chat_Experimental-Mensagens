"""fitily_migracao.py — leva para o Fitily as aulas experimentais FUTURAS marcadas no EVO
(FIT-08, decisão do dono em 13/12/2026), na virada da loja.

De onde vêm os dados (nada é lido do EVO aqui):
- data/experimentais-historico.json — a agenda de experimentais que o robô lê do EVO toda
  noite (hoje + 7 dias): quem tem aula, dia e hora;
- data/bookings.json — o nosso log dos agendamentos feitos pelo formulário, pela SoFIA e
  pelo Cadastro Express: telefone, e-mail e data de nascimento da pessoa. Agendamento do
  log com horário futuro que a última leitura do EVO ainda não pegou também entra.

- o cadastro da pessoa no EVO (SÓ LEITURA, pela API), só para quem marcou direto no EVO e
  por isso não está no nosso log: telefone, e-mail e nascimento pelo número do EVO da agenda
  (ex.: "431770P" = cadastro de lead; sem o P = cliente), conferindo o primeiro nome. Essa
  leitura é feita na simulação antes da virada e guardada junto com a agenda.

Cada aula vira uma linha com a situação:
  vai          — dá para marcar no Fitily (simulação) / marcada (migrada);
  ja_no_fitily — o Fitily já tem essa pessoa nessa aula;
  sem_dados    — não achamos o telefone nem no nosso log nem no cadastro do EVO: a recepção marca;
  sem_email    — o Fitily exige e-mail para lead nova e não temos: a recepção marca;
  sem_turma    — o Fitily não tem aula nesse dia e horário;
  recusada     — o telefone é de aluna/ex-aluna ou de outra pessoa no Fitily (FIT-06);
  erro         — o Fitily recusou na hora (a mensagem dele vai junto).
Lead nova sem data de nascimento entra com 01/01/2000 (NASC_PADRAO) e fica na lista
"Nascimento a confirmar"; o robô não manda aniversário para essa data (fitily-alunas.js).

Só a função `rodar(executar=True)` grava no Fitily, e só POST /trial-bookings (FIT-01/06).
Quem já foi migrada (data/fitily-migracao-exp.json) não é marcada de novo.

A agenda do EVO precisa ser guardada ANTES da virada: depois dela o "Histórico de experimentais"
passa a ler o Fitily e troca os dias futuros do arquivo. Por isso a simulação feita com a loja
ainda no EVO guarda uma cópia (data/fitily-migracao-agenda-evo.json), e depois da virada a
simulação e a migração usam essa cópia. Sem cópia, "Migrar agora" não roda.
"""
import json
import os
import re
import unicodedata
from datetime import datetime

from . import fitily
from .util import agora_brasilia, br_phone_with_9, only_digits

NASC_PADRAO = "2000-01-01"
HIST_FILE = os.path.join(fitily.DATA_DIR, "experimentais-historico.json")
RESULTADO_FILE = os.path.join(fitily.DATA_DIR, "fitily-migracao-exp.json")
AGENDA_FILE = os.path.join(fitily.DATA_DIR, "fitily-migracao-agenda-evo.json")
NOTA = "Migrada do EVO na virada para o Fitily"


def _ler_json(arq, padrao):
    try:
        with open(arq, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return padrao


def _gravar_json(arq, obj):
    tmp = arq + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, arq)


def _norm(s):
    s = unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return " ".join(s.split())


def _primeiro(s):
    p = _norm(s).split()
    return p[0] if p else ""


def _situacao_evo(status):
    """Mesma regra de experimentais-hist.js (situacao)."""
    s = _norm(status)
    if "presen" in s or "realizad" in s:
        return "veio"
    if "falta" in s or "justificad" in s or "ausent" in s:
        return "faltou"
    if "cancel" in s:
        return "cancelada"
    return "agendada"


def _canal(origem):
    o = _norm(origem)
    if o in ("sofia", "express"):
        return o
    if o == "painel":
        return "express"
    return "formulario"


def chave_linha(dia, hora, nome):
    return f"{dia}|{hora}|{_norm(nome)}"


def aulas_do_evo(hist, bookings, agora):
    """As experimentais futuras, juntando a agenda lida do EVO com o nosso log."""
    hoje = agora.strftime("%Y-%m-%d")
    agora_txt = agora.strftime("%Y-%m-%d %H:%M")
    futuros = []
    for b in bookings if isinstance(bookings, list) else []:
        w = str((b or {}).get("when") or "")[:16]
        if len(w) == 16 and w > agora_txt:
            futuros.append(b)

    def achar_booking(dia, hora, nome, ident):
        quando = f"{dia} {hora}"
        for b in futuros:
            if str(b.get("when") or "")[:16] != quando:
                continue
            if ident and str(b.get("idProspect") or "") == ident:
                return b
            if _primeiro(b.get("nome")) and _primeiro(b.get("nome")) == _primeiro(nome):
                return b
        return None

    linhas, usados = [], set()
    aulas = ((hist or {}).get("aulas") or {}).values()
    for a in sorted(aulas, key=lambda x: (x.get("dia") or "", x.get("hora") or "")):
        dia, hora = str(a.get("dia") or ""), str(a.get("hora") or "").strip()[:5]
        if dia < hoje or len(hora) != 5 or f"{dia} {hora}" <= agora_txt:
            continue
        if _situacao_evo(a.get("status")) != "agendada":
            continue
        b = achar_booking(dia, hora, a.get("nome"), str(a.get("id") or ""))
        if b:
            usados.add(id(b))
        l = _linha(dia, hora, a.get("nome") or (b or {}).get("nome"), b, "evo")
        l["evoId"] = str(a.get("id") or "").strip()
        linhas.append(l)
    # Agendados pelo nosso sistema depois da última leitura do EVO
    for b in futuros:
        if id(b) in usados:
            continue
        w = str(b.get("when"))[:16]
        dia, hora = w[:10], w[11:16]
        if any(l["dia"] == dia and l["hora"] == hora and _primeiro(l["nome"]) == _primeiro(b.get("nome")) for l in linhas):
            continue
        linhas.append(_linha(dia, hora, b.get("nome"), b, "log"))
    linhas.sort(key=lambda l: (l["dia"], l["hora"], _norm(l["nome"])))
    return linhas


def _linha(dia, hora, nome, b, fonte):
    b = b or {}
    nasc = str(b.get("nascimento") or "").strip()[:10]
    if len(nasc) == 10 and nasc[2] == "/":                 # DD/MM/AAAA → AAAA-MM-DD
        nasc = f"{nasc[6:10]}-{nasc[3:5]}-{nasc[0:2]}"
    return {
        "chave": chave_linha(dia, hora, nome),
        "dia": dia, "hora": hora, "nome": " ".join(str(nome or "").split()),
        "telefone": only_digits(b.get("telefone")),
        "email": str(b.get("email") or "").strip().lower(),
        "nascimento": nasc if len(nasc) == 10 and nasc[4] == "-" else "",
        "circuito": "circuito" in _norm(b.get("activity")),
        "canal": _canal(b.get("origem")) if b else "",
        "fonte": fonte,
    }


def _tel_local(v):
    """Só dígitos, sem o 55 e com o 9 do celular (o mesmo formato do nosso log)."""
    d = only_digits(v)
    if d.startswith("55") and len(d) in (12, 13):
        d = d[2:]
    return br_phone_with_9(d) if 10 <= len(d) <= 11 else ""


def _tel_do_registro(reg):
    for k in ("cellphone", "cellPhone", "mobile", "phone", "telephone"):
        t = _tel_local(reg.get(k))
        if t:
            return t
    for c in reg.get("contacts") or []:
        if not isinstance(c, dict):
            continue
        val = str(c.get("description") or c.get("value") or c.get("contact") or "")
        if "@" in val:
            continue
        t = _tel_local(str(c.get("ddi") or "") + val) or _tel_local(val)
        if t:
            return t
    return ""


def _email_do_registro(reg):
    e = str(reg.get("email") or "").strip().lower()
    if "@" in e:
        return e
    for c in reg.get("contacts") or []:
        val = str((c or {}).get("description") or (c or {}).get("value") or "").strip().lower()
        if "@" in val:
            return val
    return ""


def contato_no_evo(evo_id, nome, evo, diag=None):
    """Telefone, e-mail e nascimento do cadastro do EVO (SÓ LEITURA). Devolve o dicionário
    com "busca" = o que aconteceu (vai para a tela quando não achou). Confere o primeiro
    nome: cadastro de outra pessoa não é usado. `diag` (lista) recebe o formato da resposta,
    sem os valores, para o comando --diag-evo."""
    m = re.match(r"^(\d+)([A-Za-z]*)$", str(evo_id or "").strip())
    if not m:
        return {"busca": "a agenda não tem o número do EVO dessa pessoa"}
    if evo is None:
        return {"busca": "a integração do EVO (API) não está configurada"}
    num, suf = m.group(1), m.group(2).upper()

    def _lead():
        # 1º: a lista de leads filtrada pelo número; 2º: o cadastro direto (/prospects/{id})
        regs = evo._request("GET", "/api/v1/prospects", params={"idProspect": int(num), "take": 5}) or []
        regs = regs if isinstance(regs, list) else []
        r = next((x for x in regs if isinstance(x, dict) and str(x.get("idProspect")) == num), None)
        if diag is not None:
            diag.append({"id": evo_id, "rota": "/api/v1/prospects?idProspect=", "itens": len(regs),
                         "idsVindos": [str((x or {}).get("idProspect")) for x in regs[:5]],
                         "campos": sorted((regs[0] or {}).keys()) if regs and isinstance(regs[0], dict) else []})
        if r is None:
            try:
                d = evo._request("GET", f"/api/v1/prospects/{int(num)}")
            except Exception as e:  # noqa: BLE001 — a rota pode não existir: fica o "não devolveu"
                d = None
                if diag is not None:
                    diag.append({"id": evo_id, "rota": "/api/v1/prospects/{id}", "erro": str(e)[:120]})
            d = d[0] if isinstance(d, list) and d else d
            if isinstance(d, dict) and str(d.get("idProspect") or num) == num:
                r = d
        return r

    def _cliente():
        r = evo._request("GET", f"/api/v1/members/{int(num)}")
        r = r[0] if isinstance(r, list) and r else r
        if diag is not None:
            diag.append({"id": evo_id, "rota": "/api/v1/members/{id}", "itens": 1 if isinstance(r, dict) else 0,
                         "campos": sorted(r.keys()) if isinstance(r, dict) else []})
        return r if isinstance(r, dict) else None

    if suf == "P":
        reg = _lead()
    else:
        # Sem o "P" pode ser cliente ou lead (no Guará a agenda mostra o número da lead sem o P)
        try:
            reg = _cliente()
        except Exception:  # noqa: BLE001 — "Member not found": tenta como lead
            reg = None
        if reg is None:
            reg = _lead()
    if not isinstance(reg, dict):
        return {"busca": f"o EVO não devolveu o cadastro {evo_id}"}
    nome_evo = reg.get("name") or reg.get("firstName") or ""
    if not _primeiro(nome_evo) or _primeiro(nome_evo) != _primeiro(nome):
        return {"busca": f"o cadastro {evo_id} do EVO é de outro nome"}
    nasc = str(reg.get("birthday") or reg.get("birthDate") or reg.get("dateOfBirth") or "")[:10]
    tel = _tel_do_registro(reg)
    return {"telefone": tel, "email": _email_do_registro(reg),
            "nascimento": nasc if re.match(r"^\d{4}-\d{2}-\d{2}$", nasc) and nasc > "1900" else "",
            "busca": "" if tel else f"o cadastro {evo_id} do EVO não tem celular"}


def completar_pelo_evo(linhas, evo, contatos, erro_evo="", diag=None):
    """Preenche quem não tem telefone (ou e-mail) com o cadastro do EVO. `contatos` (evoId → dados) é a
    memória guardada com a agenda: o que já está nela não é lido de novo."""
    for l in linhas:
        if (l["telefone"] and l["email"]) or not l.get("evoId"):
            if not l["telefone"] and not l.get("evoId"):
                l["buscaEvo"] = "a agenda não tem o número do EVO dessa pessoa"
            continue
        if l["evoId"] not in contatos and (evo is not None or erro_evo):
            try:
                contatos[l["evoId"]] = contato_no_evo(l["evoId"], l["nome"], evo, diag) if evo is not None \
                    else {"busca": erro_evo}
            except Exception as e:  # noqa: BLE001 — EVO fora do ar: a pessoa fica para a recepção
                contatos[l["evoId"]] = {"busca": f"erro ao ler o EVO: {str(e)[:120]}"}
        c = contatos.get(l["evoId"]) or {}
        if not l["telefone"] and c.get("telefone"):
            l.update(telefone=c["telefone"], canal=l["canal"] or "formulario", fonte="evo+cadastro")
        if l["telefone"] and c:
            l.update(email=l["email"] or c.get("email") or "", nascimento=l["nascimento"] or c.get("nascimento") or "")
        if not l["telefone"] or not l["email"]:
            l["buscaEvo"] = c.get("busca") or ""
    return linhas


def _ja_no_fitily(linha, trials_do_dia):
    tel = only_digits(linha["telefone"])[-8:]
    for t in trials_do_dia:
        if t.get("status") != "booked" or str(t.get("startTime") or "")[:5] != linha["hora"]:
            continue
        p = t.get("person") or {}
        if tel and only_digits(p.get("phoneE164"))[-8:] == tel:
            return True
        if _primeiro(p.get("name")) and _primeiro(p.get("name")) == _primeiro(linha["nome"]):
            return True
    return False


def avaliar(linha, sessao=None, cache=None):
    """Situação da linha sem gravar nada: lê /schedule, /trials e /contacts."""
    cache = cache if cache is not None else {}
    out = dict(linha)
    if not linha["telefone"]:
        porque = f" (EVO: {linha['buscaEvo']})" if linha.get("buscaEvo") else ""
        out.update(situacao="sem_dados", motivo=f"Sem telefone no nosso registro nem no cadastro do EVO{porque}. A recepção marca no Fitily.")
        return out
    dia = linha["dia"]
    d = datetime.strptime(dia, "%Y-%m-%d").date()
    k_aulas = ("aulas", dia, bool(linha["circuito"]))
    if k_aulas not in cache:
        cache[k_aulas] = fitily._itens(d, d, linha["circuito"], agora=datetime.strptime(dia, "%Y-%m-%d"),
                                       sessao=sessao, filtrar_antecedencia=False)
    if ("trials", dia) not in cache:
        cache[("trials", dia)] = fitily._ler("/trials", {"from": dia, "to": dia}, sessao).get("items") or []
    if _ja_no_fitily(linha, cache[("trials", dia)]):
        out.update(situacao="ja_no_fitily", motivo="O Fitily já tem essa pessoa nessa aula.")
        return out
    aula = next((a for a in cache[k_aulas] if a["time"] == linha["hora"]), None)
    if not aula:
        out.update(situacao="sem_turma", motivo=f"O Fitily não tem aula {'de Circuito ' if linha['circuito'] else ''}em {dia[8:10]}/{dia[5:7]} às {linha['hora']}.")
        return out
    out["sessionId"] = aula["idConfiguration"]
    try:
        c = fitily.conferir_telefone(linha["telefone"], linha["nome"], sessao=sessao)
    except fitily.FitilyRecusa as e:
        out.update(situacao="recusada", motivo=str(e))
        return out
    out["leadId"] = c.get("id") if c.get("kind") == "lead" else ""
    if not out["leadId"] and not linha["email"]:
        porque = f" (EVO: {linha['buscaEvo']})" if linha.get("buscaEvo") else ""
        out.update(situacao="sem_email", motivo=f"Lead nova no Fitily precisa de e-mail, e não temos o dela{porque}. A recepção marca no Fitily.")
        return out
    out["nascimentoPadrao"] = not out["leadId"] and not linha["nascimento"]
    out.update(situacao="vai", motivo="")
    return out


def _marcar(l, sessao=None):
    """POST /trial-bookings da linha avaliada como "vai" (a única gravação, FIT-06).
    Lead que já existe no Fitily vai pelo leadId; se o cadastro dela no Fitily não tem
    e-mail ou nascimento, o Fitily pede (BOOKING_CONTACT_REQUIRED) e a gente manda de novo
    com o e-mail e o nascimento (01/01/2000 quando não temos — fica em "Nascimento a confirmar")."""
    corpo = {"sessionId": l["sessionId"], "notes": NOTA}
    if l.get("leadId"):
        corpo["leadId"] = l["leadId"]
        if l["email"]:
            corpo["email"] = l["email"]
        if l["nascimento"]:
            corpo["birthDate"] = l["nascimento"]
    else:
        origem = fitily.origem_do_canal(l.get("canal") or "formulario")
        if not origem:
            raise fitily.FitilyErro("A origem das leads não foi escolhida no painel (Sistema de gestão).")
        nasc = l["nascimento"] or NASC_PADRAO
        corpo.update(email=l["email"], birthDate=nasc)
        corpo["lead"] = {"name": l["nome"], "phone": l["telefone"], "email": l["email"],
                         "birthDate": nasc, "leadSourceId": origem}
    st, j = fitily._pedido("POST", "/trial-bookings", corpo=corpo, sessao=sessao)
    e = (j or {}).get("error") or {}
    if st not in (200, 201) and str(e.get("code") or "") == "BOOKING_CONTACT_REQUIRED" and l.get("leadId") \
            and l["email"] and "birthDate" not in corpo:
        corpo["birthDate"] = NASC_PADRAO
        l["nascimentoPadrao"] = True
        st, j = fitily._pedido("POST", "/trial-bookings", corpo=corpo, sessao=sessao)
        e = (j or {}).get("error") or {}
    if st in (200, 201):
        return (j.get("booking") or {}).get("bookingId") or "ok"
    if str(e.get("code") or "") == "ALREADY_BOOKED":
        return "ja_marcada"
    raise fitily.FitilyErro(e.get("message") or f"O Fitily respondeu HTTP {st}.", st, e.get("code"))


def _mascara(tel):
    t = only_digits(tel)
    return ("…" + t[-4:]) if len(t) >= 4 else ""


def _evo_cliente():
    """(cliente, erro): sem a integração do EVO, segue só com o nosso log e diz o porquê."""
    try:
        from .evo_client import EvoClient
        return EvoClient(), ""
    except Exception as e:  # noqa: BLE001
        return None, f"a integração do EVO (API) não abriu: {str(e)[:120]}"


def rodar(executar=False, agora=None, sessao=None, evo=None, diag=None):
    """Simula (padrão) ou migra. Grava o resultado em data/fitily-migracao-exp.json."""
    agora = agora or agora_brasilia()
    if not fitily._chave():
        return {"ok": False, "erro": "Salve a chave do Fitily antes de migrar."}
    if executar and not fitily.ativo():
        return {"ok": False, "erro": "Vire a loja para o Fitily antes de migrar as experimentais."}
    contatos = {}
    if fitily.ativo():
        hist = _ler_json(AGENDA_FILE, {})
        contatos = dict(hist.get("contatos") or {})
        if not hist.get("aulas"):
            if executar:
                return {"ok": False, "erro": "Não há a agenda do EVO guardada: ela é guardada pelo \"Simular\" feito antes da virada. "
                                            "Volte a loja para o EVO, rode o \"Histórico de experimentais\", simule e vire de novo."}
            hist = _ler_json(HIST_FILE, {})
    else:
        hist = _ler_json(HIST_FILE, {})
    bookings = _ler_json(fitily.BOOKINGS_FILE, [])
    linhas = aulas_do_evo(hist, bookings, agora)
    if not fitily.ativo():
        # antes da virada: busca no cadastro do EVO quem não está no nosso log e guarda junto com a agenda
        if any(not (l["telefone"] and l["email"]) for l in linhas):
            cli, erro = (evo, "") if evo is not None else _evo_cliente()
            completar_pelo_evo(linhas, cli, contatos, erro, diag)
        _gravar_json(AGENDA_FILE, {"guardadaEm": agora.isoformat(), "aulas": (hist or {}).get("aulas") or {},
                                   "status": (hist or {}).get("status") or {}, "contatos": contatos})
    else:
        completar_pelo_evo(linhas, None, contatos)   # depois da virada: só o que foi guardado
    anterior = _ler_json(RESULTADO_FILE, {})
    feitas = {i["chave"]: i for i in (anterior.get("itens") or []) if i.get("situacao") == "migrada"}
    cache, itens = {}, []
    for l in linhas:
        if l["chave"] in feitas:
            itens.append(feitas[l["chave"]])
            continue
        try:
            a = avaliar(l, sessao, cache)
        except fitily.FitilyErro as e:
            a = dict(l, situacao="erro", motivo=str(e))
        if executar and a["situacao"] == "vai":
            try:
                r = _marcar(a, sessao)
                a.update(situacao="migrada", motivo="", bookingId=r if r not in ("ok", "ja_marcada") else "", em=agora.isoformat())
            except fitily.FitilyErro as e:
                if e.codigo == "BOOKING_CONTACT_REQUIRED" and not a["email"]:
                    a.update(situacao="sem_email", motivo="O cadastro dela no Fitily não tem e-mail e nós também não temos. A recepção marca no Fitily.")
                else:
                    a.update(situacao="erro", motivo=str(e))
        itens.append(a)
    # o que fica no arquivo e na tela: sem e-mail e com o telefone mascarado (DAD-03)
    limpos = []
    for a in itens:
        x = {k: a.get(k) for k in ("chave", "dia", "hora", "nome", "situacao", "motivo", "circuito", "fonte",
                                   "nascimentoPadrao", "bookingId", "em")}
        x["telefone"] = a.get("telefone") if len(str(a.get("telefone") or "")) <= 5 else _mascara(a.get("telefone"))
        limpos.append(x)
    tot = {}
    for x in limpos:
        tot[x["situacao"]] = tot.get(x["situacao"], 0) + 1
    res = {"ok": True, "executado": bool(executar), "em": agora.isoformat(), "totais": tot, "itens": limpos,
           "leituraEvo": ((hist or {}).get("status") or {}).get("fim"),
           "agendaGuardada": (hist or {}).get("guardadaEm") or (agora.isoformat() if not fitily.ativo() else None)}
    _gravar_json(RESULTADO_FILE, res)
    return res
