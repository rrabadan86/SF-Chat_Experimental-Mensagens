#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
FOTO DIÁRIA das alunas ativas (Indicadores → Alunas ativas).

Uma vez por dia (o robô chama de madrugada) lê no EVO a lista de clientes e grava
em data/alunas-ativas-historico.json, para o dia de hoje:
  ativas    = contrato vigente (active) + TRANCADAS (suspended) — trancada é ativa
  trancadas = quantas das ativas estão trancadas
  entraram  = ativas hoje que não estavam na foto anterior
  sairam    = estavam na foto anterior e hoje não estão mais
Rodar de novo no mesmo dia só atualiza o dia (não duplica). Só LÊ o EVO
(/api/v1/members, paginado — poucas chamadas).

Também RECONSTRÓI o histórico dia a dia pelos contratos de todas as clientes
(início, fim e cancelamento — a lista do EVO traz os contratos antigos das
ex-alunas). Validado no Bueno: as ativas de hoje reconstruídas batem com as
reais. Renovação com até 7 dias de atraso não conta como saída/retorno.
Vai em "reconstruido": { inicio, ativas[], entraram[], novas[], sairam[] }.

CONTRATOS IGNORADOS: CIRCUITO e VIP não contam — quem só tem esse contrato não
é aluna ativa. Padrão: nome com "circuito" ou "vip"; outra lista no .env:
ATIVAS_IGNORAR_CONTRATOS=circuito,vip,avulso (separado por vírgula).
Contrato NA FILA (renovação que ainda não começou) também não conta.

LISTA DE ALUNAS (para a tela mostrar quem são): "pessoas" { id: { n: nome,
iv: [[início, fim]…], c: contrato, t: trancada } }. A lista do EVO só traz o
1º nome; o nome completo das ativas vem do detalhe (no máx. --nomes por vez,
guardado em "nomes" — o EVO limita 40 chamadas/min).

Uso (na pasta agendamento_evo, com o .env da unidade):
    .venv/bin/python run_ativas_foto.py
"""
import argparse
import json
import os
import re
import sys
import unicodedata
from datetime import date, datetime, timezone, timedelta

try:
    from evo_agendamento import EvoClient
    from evo_agendamento import fitily
except Exception as e:  # pragma: no cover
    print(f"[ERRO] não consegui importar o pacote evo_agendamento: {e}")
    sys.exit(1)

ATIVOS = ("active", "suspended")  # trancada = ativa
IGNORAR = [x.strip() for x in os.getenv("ATIVAS_IGNORAR_CONTRATOS", "circuito,vip").split(",") if x.strip()]
ARQ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "data", "alunas-ativas-historico.json"))


def hoje_sp():
    return (datetime.now(timezone.utc) - timedelta(hours=3)).date().isoformat()


TOLERANCIA_DIAS = 7  # renovação atrasada até isso = continua aluna


def _d(s):
    try:
        return datetime.fromisoformat(str(s)[:19]).date()
    except Exception:
        return None


def _norm(s):
    return unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().lower()


def contratos_de(m):
    """Os contratos da pessoa, sem itens vazios que o EVO às vezes devolve na lista."""
    return [x for x in (m.get("memberships") or []) if isinstance(x, dict)]


def ignorado(x):
    """Contrato que não conta (ex.: circuito)."""
    n = _norm(x.get("name"))
    # começo de palavra: "vip" pega "VIP NOVO", mas não pega no meio de outra palavra
    return any(re.search(r"(?<![a-z0-9])" + re.escape(_norm(i)), n) for i in IGNORAR)


def _st(x):
    return str((x or {}).get("membershipStatus") or "").strip().lower()


def comprou_para_depois(m, hoje):
    """TAG-05 (decisão do dono, 22/12/2026): (contrato, início) do contrato que ela COMPROU e
    ainda não começou — já pagou, então já é aluna. None se não houver (ou se foi cancelado)."""
    def desistiu(x):
        """Cancelou ANTES de começar. Cancelamento marcado para depois do início ainda é aluna, e a
        data vazia do EVO ("0001-01-01") não é cancelamento."""
        c = _d(x.get("cancelDate"))
        return _st(x).startswith("cancel") or bool(c and c.year >= 2000 and c <= _d(x.get("startDate")))

    # aula experimental e diária também têm data futura, mas não são contrato de aluna
    fut = [x for x in contratos_de(m)
           if _d(x.get("startDate")) and _d(x.get("startDate")) > hoje
           and not ignorado(x) and not desistiu(x)
           and not re.search(r"experimental|\bdiaria\b|\bday use\b", _norm(x.get("name")))]
    if not fut:
        return None
    fut.sort(key=lambda x: str(x.get("startDate")))
    return [(fut[0].get("name") or "").strip(), str(fut[0].get("startDate"))[:10]]


def contrato_vigente(m, hoje):
    """(motivo, contrato, trancada, fila) de uma cliente com status ativo/trancado.
    motivo: "conta" | "ignorado" (só circuito) | "fila" (só contrato que ainda não
    começou — renovação na fila não é contrato vigente) | "sem" (nenhum vigente).
    fila = (nome, início) do próximo contrato na fila, se houver."""
    lst = contratos_de(m)
    if not lst:  # sem os contratos na lista: confia no status do EVO
        return "conta", "", _st(m) == "suspended", None

    def vale(x):
        ini, fim = _d(x.get("startDate")), _fim_efetivo(x)
        return bool(ini) and ini <= hoje and (fim is None or fim >= hoje or _st(x) in ATIVOS)

    futuros = sorted((x for x in lst if not ignorado(x) and _d(x.get("startDate")) and _d(x.get("startDate")) > hoje),
                     key=lambda x: str(x.get("startDate")))
    fila = ((futuros[0].get("name") or "").strip(), str(futuros[0].get("startDate"))[:10]) if futuros else None
    bons = [x for x in lst if not ignorado(x) and vale(x)]
    if not bons:
        ign = [x for x in lst if ignorado(x) and vale(x)]
        if ign:
            return "ignorado", (ign[0].get("name") or "").strip(), False, None
        return ("fila" if fila else "sem"), (fila[0] if fila else ""), False, None
    bons.sort(key=lambda x: str(x.get("startDate") or ""), reverse=True)
    c = bons[0]
    tranc = _st(m) == "suspended" or _st(c) == "suspended"
    return "conta", (c.get("name") or "").strip(), tranc, fila


def telefone_do_detalhe(d):
    """Celular do cadastro do EVO (detalhe da cliente). O formato varia: procura
    em "contacts" (tipo celular/telefone) e em campos com cell/phone/celular no
    nome. Devolve só dígitos (10 a 13) ou ""."""
    cands = []

    def dig(v):
        x = re.sub(r"\D", "", str(v or ""))
        return x if 10 <= len(x) <= 13 else ""

    for c in (d.get("contacts") or []) if isinstance(d, dict) else []:
        if not isinstance(c, dict):
            continue
        tipo = " ".join(str(c.get(k) or "") for k in ("contactType", "type", "description_type", "idContactType")).lower()
        val = c.get("description") or c.get("value") or c.get("contact") or ""
        if "@" in str(val):
            continue
        n = dig(str(c.get("ddi") or "") + str(val)) or dig(val)
        if n:
            cands.append((0 if re.search(r"cel|mobile|whats", tipo) else 1, n))

    def varrer(o, prof=0):
        if prof > 3:
            return
        if isinstance(o, dict):
            for k, v in o.items():
                if isinstance(v, (dict, list)):
                    varrer(v, prof + 1)
                elif re.search(r"cell|celular|mobile|phone|telefone|whats", str(k), re.I):
                    n = dig(v)
                    if n:
                        cands.append((0 if re.search(r"cell|celular|mobile|whats", str(k), re.I) else 2, n))
        elif isinstance(o, list):
            for v in o:
                varrer(v, prof + 1)

    varrer(d)
    if not cands:
        return ""
    cands.sort(key=lambda x: x[0])
    return cands[0][1]


def _fim_efetivo(m):
    fim = _d(m.get("endDate"))
    c = _d(m.get("cancelDate"))
    if c and (not fim or c < fim):
        fim = c
    return fim


def _rescindido(m):
    """Contrato encerrado ANTES do fim (cancelDate < endDate) = rescisão."""
    fim, c = _d(m.get("endDate")), _d(m.get("cancelDate"))
    return bool(c and (not fim or c < fim))


def reconstruir(rows, hoje, por_id=None):
    """Série diária de ativas / entraram / novas / saíram pelos contratos.
    `por_id` (opcional) recebe { id: [[início, fim]…] } de cada pessoa."""
    pessoas = []
    for m in rows:
        iv = []
        for x in contratos_de(m):
            if ignorado(x):
                continue
            ini, fim = _d(x.get("startDate")), _fim_efetivo(x)
            if not ini:
                continue
            if fim is None:
                fim = hoje
            if fim >= ini:
                iv.append([ini, fim])
        if not iv:
            continue
        iv.sort()
        junt = [iv[0]]
        for a, b in iv[1:]:
            if a <= junt[-1][1] + timedelta(days=TOLERANCIA_DIAS + 1):
                junt[-1][1] = max(junt[-1][1], b)
            else:
                junt.append([a, b])
        pessoas.append(junt)
        if por_id is not None and m.get("idMember") is not None:
            # [início, fim (ou hoje, se não tem), nome, fim REAL ("" = contrato sem data de fim),
            #  1 = RESCINDIDO (cancelado antes do fim) / 0]
            cs = sorted(([str(x.get("startDate"))[:10], (_fim_efetivo(x) or hoje).isoformat(), (x.get("name") or "").strip(),
                          (_fim_efetivo(x).isoformat() if _fim_efetivo(x) else ""), 1 if _rescindido(x) else 0]
                         for x in contratos_de(m) if not ignorado(x) and _d(x.get("startDate")) and _d(x.get("startDate")) <= hoje))
            por_id[str(m.get("idMember"))] = ([[a.isoformat(), b.isoformat()] for a, b in junt if a <= hoje], cs)
    if not pessoas:
        return None
    inicio = min(p[0][0] for p in pessoas)
    n = (hoje - inicio).days + 1
    delta, entr, novas, sai = [0] * (n + 1), [0] * n, [0] * n, [0] * n
    for junt in pessoas:
        for k, (a, b) in enumerate(junt):
            if a > hoje:
                continue
            ia, ib = (a - inicio).days, (min(b, hoje) - inicio).days
            delta[ia] += 1
            delta[ib + 1] -= 1
            entr[ia] += 1
            if k == 0:
                novas[ia] += 1
            if b < hoje:
                sai[ib + 1] += 1
    ativas, acc = [], 0
    for i in range(n):
        acc += delta[i]
        ativas.append(acc)
    return {"inicio": inicio.isoformat(), "ativas": ativas, "entraram": entr, "novas": novas, "sairam": sai,
            "tolerancia": TOLERANCIA_DIAS}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--nomes", type=int, default=150, help="no máx. quantos nomes completos buscar no EVO nesta vez")
    ap.add_argument("--tempo", type=int, default=150, help="no máx. quantos segundos gastar buscando nomes (padrão 150)")
    ap.add_argument("--fitily", action="store_true", help="ensaio: lê do Fitily mesmo antes da virada (exige --saida)")
    ap.add_argument("--saida", default="", help="grava a foto neste arquivo (o ensaio usa um arquivo à parte, nunca a foto real)")
    args = ap.parse_args()
    global ARQ
    if args.fitily and not args.saida:
        ap.error("--fitily só com --saida (a foto real não pode vir do Fitily antes da virada)")
    if args.saida:
        ARQ = os.path.abspath(args.saida)
    # Unidade que virou para o Fitily (FIT-02/FIT-07): as alunas vêm do Fitily, no formato
    # do EVO, e as contas abaixo são as mesmas. Nomes e celulares já vêm completos.
    no_fitily = fitily.ativo() or args.fitily
    evo = None if no_fitily else EvoClient()
    do_fitily = ({}, {})
    if no_fitily:
        _membros, _nomes_f, _tels_f = fitily.membros_como_evo(fitily.alunas("all"))
        do_fitily = (_nomes_f, _tels_f)
    ativas, trancadas, take, skip = set(), set(), 100, 0
    todos, info, so_ignorado, fora = [], {}, {}, {"fila": 0, "sem": 0}
    fora_ids = {}  # id → [motivo, contrato] de quem tem status ativo mas não conta (conferência da tag 0. Aluna, TAG-03)
    hoje = date.fromisoformat(hoje_sp())
    vistos = set()
    for _ in range(200):
        rows = (_membros[skip:skip + take] if no_fitily
                else evo._request("GET", "/api/v1/members", params={"take": take, "skip": skip}) or [])
        if not isinstance(rows, list) or not rows:
            break
        novos = [m for m in rows if str(m.get("idMember")) not in vistos]  # paginação pode repetir
        vistos.update(str(m.get("idMember")) for m in novos)
        todos.extend(novos)
        for m in novos:
            st = str(m.get("membershipStatus") or "").strip().lower()
            idm = m.get("idMember")
            if idm is not None and st in ATIVOS:
                motivo, contrato, tranc, fila = contrato_vigente(m, hoje)
                if motivo == "ignorado":
                    so_ignorado[contrato] = so_ignorado.get(contrato, 0) + 1
                if motivo != "conta":
                    fora[motivo] = fora.get(motivo, 0) + 1
                    fora_ids[str(idm)] = [motivo, contrato or ""]
                    continue
                ativas.add(str(idm))
                info[str(idm)] = (contrato, tranc, fila)
                if tranc:
                    trancadas.add(str(idm))
        if len(rows) < take:
            break
        skip += take
    if not ativas:
        print("[ERRO] o EVO não devolveu nenhuma aluna ativa — foto NÃO gravada (evita um zero falso).")
        sys.exit(1)

    try:
        with open(ARQ, encoding="utf-8") as f:
            h = json.load(f)
    except Exception:
        h = {}
    dias = h.get("dias") or {}
    dia = hoje_sp()
    ant = h.get("ultimo") or {}
    # compara com a última foto de OUTRO dia (rodar 2x no mesmo dia não zera o saldo)
    base = set(ant.get("ids") or []) if ant.get("dia") != dia else set(h.get("anterior", {}).get("ids") or [])
    if ant.get("dia") and ant.get("dia") != dia:
        h["anterior"] = ant
    entraram = len(ativas - base) if base else None
    sairam = len(base - ativas) if base else None
    dias[dia] = {"ativas": len(ativas), "trancadas": len(trancadas), "entraram": entraram, "sairam": sairam}
    h["dias"] = dict(sorted(dias.items()))
    h["ultimo"] = {"dia": dia, "ids": sorted(ativas)}
    # TAG-05: quem comprou um contrato que ainda vai começar (sem nenhum vigente) — a tag "0. Aluna"
    # entra já (a lista sai daqui, com nome e celular, para a leitura das alunas ativas)
    compradas = {}
    for m in todos:
        idm = m.get("idMember")
        if idm is None or str(idm) in ativas:
            continue
        cp = comprou_para_depois(m, hoje)
        if cp:
            compradas[str(idm)] = cp
    h["compradas"] = compradas
    h["ignorados"] = {"regra": IGNORAR, "so_ignorado": so_ignorado, "so_fila": fora["fila"], "sem_vigente": fora["sem"], "ids": fora_ids}
    por_id = {}
    try:
        rec = reconstruir(todos, date.fromisoformat(dia), por_id)
        if rec:
            h["reconstruido"] = rec
    except Exception as e:  # o histórico é um bônus: falha nele não perde a foto
        print(f"[aviso] reconstrução do histórico falhou: {e}")

    # Quem é cada uma (a tela lista as alunas de cada período). Grava antes de
    # buscar os nomes — se o EVO demorar, os números já ficam salvos.
    nomes = h.get("nomes") or {}
    tels = h.get("tels") or {}  # celular do cadastro de quem saiu (o job de saída dos grupos usa)
    nomes.update(do_fitily[0])
    tels.update(do_fitily[1])

    def montar_pessoas():
        pes = {}
        for m in todos:
            idm = m.get("idMember")
            if idm is None:
                continue
            k = str(idm)
            iv, cs = por_id.get(k) or ([], [])
            if not iv and k not in ativas and k not in compradas:
                continue
            p = {"n": nomes.get(k) or str(m.get("firstName") or "").strip() or f"id {k}", "iv": iv, "cs": cs}
            if k in nomes:
                p["nc"] = 1  # nome completo (do cadastro do EVO)
            if k in tels:
                p["tel"] = tels[k]
            if k in info:
                p["c"], p["t"] = info[k][0], info[k][1]
                if info[k][2]:
                    p["f"] = info[k][2]  # próximo contrato na fila (nome, início)
            # Para quem NÃO está ativa (saídas): renovou com contrato na fila? Tem
            # Circuito/VIP vigente? (o job de retirada dos grupos não mexe nelas)
            if k not in info:
                ms = m.get("memberships") or []
                fut = [x for x in ms if not ignorado(x) and _d(x.get("startDate")) and _d(x.get("startDate")) > hoje]
                if fut:
                    fut.sort(key=lambda x: str(x.get("startDate")))
                    p["fq"] = [(fut[0].get("name") or "").strip(), str(fut[0].get("startDate"))[:10]]
                if any(ignorado(x) and _d(x.get("startDate")) and _d(x.get("startDate")) <= hoje
                       and ((_fim_efetivo(x) or hoje) >= hoje) for x in ms):
                    p["cv"] = 1
            pes[k] = p
        return pes

    def gravar():
        h["nomes"] = nomes
        h["tels"] = {k: v for k, v in tels.items() if v}
        h["pessoas"] = montar_pessoas()
        os.makedirs(os.path.dirname(ARQ), exist_ok=True)
        tmp = ARQ + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(h, f, ensure_ascii=False)
        os.replace(tmp, ARQ)

    gravar()
    if no_fitily:   # o Fitily já trouxe nome completo e celular de todas: não há o que buscar
        rec = h.get("reconstruido") or {}
        print(f"foto de alunas ativas {dia} (Fitily): {len(ativas)} ativas ({len(trancadas)} trancadas)"
              + (f" · entraram {entraram} · saíram {sairam}" if base else ""))
        return
    # Nome completo: a lista do EVO só traz o 1º nome. Busca o detalhe — primeiro as
    # ativas, depois as ex-alunas que saíram mais recentemente — até --nomes ou --tempo.
    pes = h["pessoas"]
    fila = [k for k in pes if k not in nomes]
    fila = [k for k in fila if k in ativas or k in compradas] + sorted((k for k in fila if k not in ativas and k not in compradas),
                                                     key=lambda k: pes[k]["iv"][-1][1] if pes[k]["iv"] else "", reverse=True)
    buscados, falhas, t0 = 0, 0, datetime.now()
    for idm in fila:
        if buscados >= max(0, args.nomes) or (datetime.now() - t0).total_seconds() > args.tempo:
            break
        buscados += 1
        try:
            d = evo._request("GET", f"/api/v1/members/{int(idm)}") or {}
            nm = " ".join(x for x in (str(d.get("firstName") or "").strip(), str(d.get("lastName") or "").strip()) if x)
            if nm:
                nomes[idm] = nm
            t = telefone_do_detalhe(d)
            if t:
                tels[idm] = t
        except Exception:
            falhas += 1
            if falhas >= 3:  # EVO instável: fica para a próxima
                break
        if buscados % 25 == 0:
            gravar()
    gravar()
    # Celular de quem SAIU nos últimos 40 dias (o job "Saída — não renovou" usa):
    # busca o cadastro de quem ainda não tem telefone guardado (poucas por dia).
    corte = (hoje - timedelta(days=40)).isoformat()
    pes = h["pessoas"]
    # … e de quem está ATIVA com o contrato vencendo nos próximos 3 dias (aviso "vence hoje").
    ate3 = (hoje + timedelta(days=3)).isoformat()
    # (e de quem comprou um contrato que ainda vai começar: a tag "0. Aluna" casa pelo celular — TAG-05)
    sem_tel = [k for k in pes if k not in tels and k in compradas] + [k for k in pes if k not in tels and k not in compradas and pes[k]["iv"] and (
        (k not in ativas and pes[k]["iv"][-1][1] >= corte) or
        (k in ativas and any(c[3:4] and c[3] and hoje.isoformat() <= c[3] <= ate3 for c in pes[k].get("cs") or [])))]
    falhas_t = 0
    for idm in sem_tel[:80]:
        try:
            d = evo._request("GET", f"/api/v1/members/{int(idm)}") or {}
            tels[idm] = telefone_do_detalhe(d) or ""
            nm = " ".join(x for x in (str(d.get("firstName") or "").strip(), str(d.get("lastName") or "").strip()) if x)
            if nm and idm not in nomes:
                nomes[idm] = nm
        except Exception:
            falhas_t += 1
            if falhas_t >= 3:
                break
    if sem_tel:
        gravar()
    sem_nome_total = sum(1 for k in h["pessoas"] if k not in nomes)
    sem_nome = len(ativas - set(nomes))
    extra = f" · entraram {entraram} · saíram {sairam}" if base else " · primeira foto (entradas/saídas a partir de amanhã)"
    rec = h.get("reconstruido") or {}
    hist = f" · histórico desde {rec.get('inicio')} (hoje pelos contratos: {rec['ativas'][-1]})" if rec.get("ativas") else ""
    ign = sum(so_ignorado.values())
    ign = f" · {ign} ignorada(s) por só ter contrato {' ou '.join(IGNORAR)}" if ign else ""
    if fora["fila"]:
        ign += f" · {fora['fila']} fora por só ter contrato na fila (ainda não começou)"
    if compradas:
        ign += f" · {len(compradas)} comprou contrato que ainda vai começar (já recebem a tag de aluna)"
    nm = (f" · faltam {sem_nome} nomes completos de ativas" if sem_nome else "") + \
         (f" · {sem_nome_total} nomes de ex-alunas ainda por buscar (vêm aos poucos, de madrugada)" if sem_nome_total > sem_nome else "")
    print(f"foto de alunas ativas {dia}: {len(ativas)} ativas ({len(trancadas)} trancadas){ign}{extra}{hist}{nm}")


if __name__ == "__main__":
    main()
