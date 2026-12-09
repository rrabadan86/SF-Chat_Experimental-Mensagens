"""Grade da aula experimental do CIRCUITO SLIM (Cadastro Express do painel).

A grade do SlimFit vai pronta para o formulário (push_slots.py); a do circuito é
pedida pelo painel só quando a recepção escolhe "Circuito Slim" — poucas chamadas
ao EVO (uma por semana). Imprime JSON: {"dias": {"AAAA-MM-DD": [{time, freeSpots,
disponivel, ...}]}} — o mesmo formato do /api/slots do formulário.

Uso (na pasta agendamento_evo):  .venv/bin/python slots_circuito.py [dias]
"""
import json
import sys

from evo_agendamento import available_slots


def main():
    days = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 10
    slots = available_slots(days=days, use_cache=False, circuito=True)
    dias = {}
    for s in slots:
        dias.setdefault(s["date"], []).append({
            "idConfiguration": s["idConfiguration"], "activityDate": s["activityDate"], "time": s["time"],
            "activity": s["activity"], "disponivel": s["disponivel"], "freeSpots": s["freeSpots"],
        })
    out = {"ok": True, "dias": dias}
    from evo_agendamento import fitily
    if fitily.ativo():   # FIT-07: na loja Fitily a grade já veio de lá; a conferência do serviço é do EVO
        print(json.dumps(out, ensure_ascii=False))
        return
    # Serviço do circuito que não libera nenhuma turma de circuito: explica à recepção.
    try:
        from evo_agendamento import config, EvoClient
        from evo_agendamento.orchestrator import atividades_do_servico
        sid = config.circuito_service_id()
        evo = EvoClient()
        servs = evo.list_services() or []
        svc = next((x for x in servs if str(x.get("idService")) == str(sid)), None)
        if svc and svc.get("inactive"):
            # Serviço configurado está INATIVO no EVO (ex.: 316 antigo no Lago Sul 2):
            # sugere os serviços de experimental do circuito que estão ativos.
            ativos = [f"{x.get('idService')} · {x.get('nameService')}" for x in servs
                      if x.get("experimentalClass") and not x.get("inactive") and "circuito" in str(x.get("nameService") or "").lower()]
            out["aviso"] = (f"O serviço {sid} ({svc.get('nameService')}) está INATIVO no EVO. "
                            + (f"Use um ativo: {' · '.join(ativos)}." if ativos else "Ative-o no EVO ou informe outro serviço."))
            print(json.dumps(out, ensure_ascii=False))
            return
        ids, nomes, grupos = atividades_do_servico(evo, sid)
        if ids is not None and not slots:
            out["aviso"] = (f"O serviço {sid} (experimental do circuito) libera o grupo "
                            f"{', '.join(grupos) or '—'}, mas nenhuma turma desse grupo tem horário. "
                            "No EVO, inclua o grupo das turmas do circuito (ex.: Circuito Slim Adm) no serviço.")
    except Exception:
        pass
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
