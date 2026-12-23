"""Testes offline (sem rede): validam util e o fluxo real (cadastro -> venda -> matrícula).

Rode:  python -m tests.test_offline   (ou:  pytest tests/ )
"""
import os

# Credenciais fake só para o EvoClient construir sem erro.
os.environ.setdefault("EVO_DNS", "academia-teste")
os.environ.setdefault("EVO_TOKEN", "secret-teste")

from evo_agendamento import EvoClient, TurmaLotadaError, book_experimental  # noqa: E402
from datetime import datetime  # noqa: E402

from evo_agendamento.util import (  # noqa: E402
    extract_email, fmt_date_evo, fmt_datetime_evo, only_digits, parse_datetime,
    parse_when, parse_when_ptbr, same_slot, session_free_general, session_free_spots,
    session_has_room, session_has_room_normal, split_name,
)


class _FakeResp:
    def __init__(self, status=200, payload=None):
        self.status_code = status
        self.ok = 200 <= status < 300
        self._payload = payload if payload is not None else {}
        self.content = b"x"
        self.text = str(payload)

    def json(self):
        return self._payload


def _session(date, start, occ, cap, idcfg, idact=122, name="SLIMFIT B"):
    return {"activityDate": f"{date}T00:00:00", "startTime": start, "idActivity": idact,
            "name": name, "idConfiguration": idcfg, "ocupation": occ, "capacity": cap,
            "allowExperimentalClass": False}


def _client_with(routes):
    """Cria um EvoClient com session.request roteado por (method, path)."""
    evo = EvoClient()
    calls = []

    def fake_request(method, url, params=None, json=None, auth=None, timeout=None, headers=None):
        path = url.replace(evo.base_url, "")
        calls.append({"method": method, "path": path, "params": params, "json": json})
        key = (method, path)
        if key not in routes:
            raise AssertionError(f"Chamada inesperada: {method} {path}")
        payload = routes[key]
        return _FakeResp(200, payload() if callable(payload) else payload)

    evo.session.request = fake_request
    return evo, calls


def test_util():
    assert only_digits("(62) 99999-8888") == "62999998888"
    assert split_name("Maria da Silva") == ("Maria", "da Silva")
    assert split_name("Maria") == ("Maria", None)
    assert fmt_datetime_evo("2026-07-10 19:00") == "2026-07-10 19:00"
    assert fmt_datetime_evo("10/07/2026 19:00") == "2026-07-10 19:00"
    assert fmt_date_evo("2026-07-10 19:00") == "2026-07-10"
    assert extract_email("meu email eh maria@ex.com, ok?") == "maria@ex.com"
    assert parse_datetime("2026-07-10").year == 2026
    print("test_util OK")


def test_parse_when_ptbr():
    # sexta-feira 2026-07-03 10:00 como "agora"
    now = datetime(2026, 7, 3, 10, 0)

    d = parse_when_ptbr("segunda às 8h15", now)
    assert d.weekday() == 0 and (d.hour, d.minute) == (8, 15) and d > now
    assert d == datetime(2026, 7, 6, 8, 15)              # próxima segunda

    d = parse_when_ptbr("terça 19:30", now)
    assert d.weekday() == 1 and (d.hour, d.minute) == (19, 30)

    d = parse_when_ptbr("quinta-feira 09h30", now)
    assert d.weekday() == 3 and (d.hour, d.minute) == (9, 30)

    d = parse_when_ptbr("amanhã 07:00", now)
    assert d == datetime(2026, 7, 4, 7, 0)

    d = parse_when_ptbr("dia 17 às 8h", now)
    assert d == datetime(2026, 7, 17, 8, 0)

    # dia já passado no mês -> vai pro mês seguinte
    d = parse_when_ptbr("dia 1 às 20h", now)
    assert d == datetime(2026, 8, 1, 20, 0)

    # mesmo dia da semana, mas hora já passou hoje -> semana que vem
    d = parse_when_ptbr("sexta 08h00", now)
    assert d == datetime(2026, 7, 10, 8, 0)

    # sem hora -> erro (não dá pra agendar)
    try:
        parse_when_ptbr("segunda que vem", now)
        raise AssertionError("deveria exigir hora")
    except ValueError:
        pass

    # parse_when também aceita formato estruturado
    assert parse_when("2026-07-10 16:15") == datetime(2026, 7, 10, 16, 15)
    print("test_parse_when_ptbr OK")


def test_capacity_helpers():
    cheia = _session("2026-07-10", "19:00", 9, 9, 1)
    com_vaga = _session("2026-07-10", "20:00", 5, 9, 2)
    # Vaga "normal" (por capacidade), que é o caso do Studio:
    assert session_free_general(cheia) == 0 and not session_has_room_normal(cheia)
    assert session_free_general(com_vaga) == 4 and session_has_room_normal(com_vaga)
    # Vaga "experimental" (por flag) — flag desligado aqui, então sem vaga:
    assert session_free_spots(com_vaga) == 4 and not session_has_room(com_vaga)
    assert same_slot(com_vaga, "2026-07-10 20:00")
    assert not same_slot(com_vaga, "2026-07-10 19:00")
    print("test_capacity_helpers OK")


def test_book_flow_sells_and_enrolls():
    schedule = [_session("2026-07-10", "19:00", 5, 9, 100)]   # tem vaga
    evo, calls = _client_with({
        ("GET", "/api/v1/activities/schedule"): schedule,
        ("GET", "/api/v1/prospects"): [],                      # não existe -> cria
        ("POST", "/api/v1/prospects"): {"idProspect": 4242},
        ("POST", "/api/v1/sales"): {"idProspect": 4242},
        ("POST", "/api/v1/activities/schedule/enroll"): {"result": "ok"},
    })

    result = book_experimental(
        name="Maria da Silva", when="2026-07-10 19:00",
        email="maria@ex.com", phone="(62) 99999-8888",
        id_activity=122, id_service=128, branch_id=7, evo=evo,
    )

    # vendeu o serviço 128 para o prospect criado, com filial
    sale = next(c for c in calls if c["path"] == "/api/v1/sales")
    assert sale["json"]["idService"] == 128
    assert sale["json"]["idProspect"] == 4242
    assert sale["json"]["idBranch"] == 7
    assert "payment" not in sale["json"]          # EVO_PAYMENT vazio = sem cobrança

    # matriculou na turma certa (idConfiguration + data), pelo prospect
    enroll = next(c for c in calls if c["path"] == "/api/v1/activities/schedule/enroll")
    assert enroll["params"]["idConfiguration"] == 100
    assert enroll["params"]["activityDate"] == "2026-07-10"
    assert enroll["params"]["idProspect"] == 4242

    assert result.id_prospect == 4242 and result.prospect_created is True
    assert result.sold is True and result.enrolled is True
    assert result.id_configuration == 100
    print("test_book_flow_sells_and_enrolls OK")


def test_book_reuses_existing_prospect():
    schedule = [_session("2026-07-10", "19:00", 1, 9, 100)]
    evo, calls = _client_with({
        ("GET", "/api/v1/activities/schedule"): schedule,
        ("GET", "/api/v1/prospects"): [{"idProspect": 555, "email": "ana@ex.com"}],   # já existe (o e-mail precisa bater)
        ("POST", "/api/v1/sales"): {},
        ("POST", "/api/v1/activities/schedule/enroll"): {},
    })
    result = book_experimental(
        name="Ana", when="2026-07-10 19:00", email="ana@ex.com",
        id_activity=122, id_service=128, evo=evo,
    )
    assert result.id_prospect == 555 and result.prospect_created is False
    assert not any(c["method"] == "POST" and c["path"] == "/api/v1/prospects" for c in calls)
    print("test_book_reuses_existing_prospect OK")


def test_book_raises_when_full_with_alternatives():
    schedule = [
        _session("2026-07-10", "19:00", 9, 9, 100),   # cheia (horário escolhido)
        _session("2026-07-10", "20:00", 3, 9, 101),   # tem vaga (alternativa)
    ]
    evo, calls = _client_with({("GET", "/api/v1/activities/schedule"): schedule,
                                 # o cadastro da lead é registrado ANTES de checar a turma (fica no EVO mesmo lotada)
                                 ("GET", "/api/v1/prospects"): [],
                                 ("POST", "/api/v1/prospects"): {"idProspect": 777}})
    try:
        book_experimental(name="Maria", when="2026-07-10 19:00",
                          id_activity=122, id_service=128, evo=evo)
        raise AssertionError("Deveria ter levantado TurmaLotadaError")
    except TurmaLotadaError as e:
        assert e.alternatives and e.alternatives[0]["when"] == "2026-07-10 20:00"
        assert e.alternatives[0]["freeSpots"] == 6
    # cadastra a lead, mas NÃO vende nem matricula
    assert not any(c["path"] in ("/api/v1/sales", "/api/v1/activities/schedule/enroll") for c in calls)
    print("test_book_raises_when_full_with_alternatives OK")


def test_book_raises_when_no_session_at_time():
    schedule = [_session("2026-07-10", "20:00", 3, 9, 101)]   # só tem 20:00
    evo, _ = _client_with({("GET", "/api/v1/activities/schedule"): schedule,
                                 # o cadastro da lead é registrado ANTES de checar a turma (fica no EVO mesmo lotada)
                                 ("GET", "/api/v1/prospects"): [],
                                 ("POST", "/api/v1/prospects"): {"idProspect": 777}})
    try:
        book_experimental(name="Maria", when="2026-07-10 19:00",
                          id_activity=122, id_service=128, evo=evo)
        raise AssertionError("Deveria ter levantado TurmaLotadaError")
    except TurmaLotadaError as e:
        assert "não há turma" in e.reason
        assert e.alternatives[0]["when"] == "2026-07-10 20:00"
    print("test_book_raises_when_no_session_at_time OK")


def test_book_fora_da_janela_mostra_o_texto_do_evo():
    """EVO recusa por antecedência: vira "fora da janela" COM o texto do EVO (diz a janela)."""
    from evo_agendamento.evo_client import EvoError
    schedule = [_session("2026-07-10", "19:00", 3, 9, 100)]
    evo, calls = _client_with({("GET", "/api/v1/activities/schedule"): schedule,
                               ("GET", "/api/v1/prospects"): [],
                               ("POST", "/api/v1/prospects"): {"idProspect": 777},
                               ("POST", "/api/v1/sales"): {}})

    def recusa(*a, **k):
        raise EvoError("EVO POST /api/v1/activities/schedule/enroll -> HTTP 400: Out of booking hours (24h)")
    evo.enroll_schedule = recusa
    try:
        book_experimental(name="Maria", when="2026-07-10 19:00", id_activity=122, id_service=128, evo=evo)
        raise AssertionError("Deveria ter levantado TurmaLotadaError")
    except TurmaLotadaError as e:
        assert e.reason.startswith("fora da janela de agendamento"), e.reason
        assert "Out of booking hours (24h)" in e.reason, e.reason
        assert not e.alternatives
    print("test_book_fora_da_janela_mostra_o_texto_do_evo OK")


def test_notify_studio_full_builds_message():
    from evo_agendamento.orchestrator import notify_studio_full

    sent = {}

    class FakeZee:
        def notify_phone(self, phone, text, name=None):
            sent.update(phone=phone, text=text, name=name)
            return {"statusCode": 0}

    # turma lotada
    ok = notify_studio_full(
        FakeZee(), name="Maria da Silva", phone="62999998888", when="2026-07-10 19:00",
        alternatives=[{"when": "2026-07-11 19:00", "freeSpots": 2}], reason="sem vaga",
        studio_phone="5562985508065",
    )
    assert ok is True and sent["phone"] == "5562985508065"
    for token in ("Maria da Silva", "62999998888", "19:00", "LOTADA", "2026-07-11 19:00"):
        assert token in sent["text"]

    # turma inexistente -> template diferente
    notify_studio_full(FakeZee(), name="Ana", phone="61", when="2026-07-10 19:00",
                       reason="não há turma nesse horário", studio_phone="556299")
    assert "INEXISTENTE" in sent["text"]
    print("test_notify_studio_full_builds_message OK")


def test_notify_studio_skips_without_phone():
    from evo_agendamento import config
    from evo_agendamento.orchestrator import notify_studio_full

    class FakeZee:
        def notify_phone(self, *a, **k):
            raise AssertionError("não deveria enviar sem studio_phone")

    original = config.ZEE_STUDIO_PHONE
    config.ZEE_STUDIO_PHONE = ""
    try:
        assert notify_studio_full(FakeZee(), name="X", phone="1",
                                  when="2026-07-10 19:00", studio_phone="") is False
    finally:
        config.ZEE_STUDIO_PHONE = original
    print("test_notify_studio_skips_without_phone OK")


class _FakeZee:
    def __init__(self, contacts):
        self.contacts = contacts
        self.tagged = []
        self.notified = []
        self.messages = []

    def list_threads(self, **kw):
        return [{"contactId": cid} for cid in self.contacts]

    def get_contact(self, contact_id=None, phone=None):
        return self.contacts.get(contact_id)

    def get_summary(self, cid, **kw):
        return None

    def set_contact_tag(self, contact_id, tags, override=False):
        self.tagged.append((contact_id, tags))

    def notify_phone(self, phone, text, name=None):
        self.notified.append(phone)

    def send_message(self, contact_id, text):
        self.messages.append((contact_id, text))


def test_process_pending_loop():
    from datetime import datetime as _dt

    from evo_agendamento import config as cfg
    from evo_agendamento import process_pending

    TODO = "FX 3 - Agendou AE"      # o GET /contact devolve o NOME da tag
    DONE = "FX 4 - Feito"
    DONE_ID = "a7cf28be-e50f-4a47-b6ed-7ab20d4245b7"   # set-contact-tag usa o ID

    contacts = {
        # agenda: tem TODO, sem DONE, com horário
        "c1": {"id": "c1", "name": "Maria Silva", "phone": "5562999990000",
               "tags": [TODO], "metadata": {"email": "m@x.com", "horario": "2026-07-06 08:15"}},
        # ignora: não tem a tag TODO
        "c2": {"id": "c2", "name": "Ana", "tags": ["outra"], "metadata": {}},
        # pula: já tem DONE
        "c3": {"id": "c3", "name": "Ju", "tags": [TODO, DONE],
               "metadata": {"horario": "2026-07-06 08:15"}},
        # skipped: falta horário
        "c4": {"id": "c4", "name": "Bia", "tags": [TODO], "metadata": {"email": "b@x.com"}},
    }

    evo, _ = _client_with({
        ("GET", "/api/v1/activities/schedule"): [_session("2026-07-06", "08:15", 4, 9, 777)],
        ("GET", "/api/v1/prospects"): [],
        ("POST", "/api/v1/prospects"): {"idProspect": 1},
        ("POST", "/api/v1/sales"): {},
        ("POST", "/api/v1/activities/schedule/enroll"): {},
    })
    zee = _FakeZee(contacts)

    original = cfg.EVO_SERVICE_ID
    original_ch = cfg.STUDIO_CONFIRM_CHANNEL
    cfg.EVO_SERVICE_ID = "128"
    cfg.STUDIO_CONFIRM_CHANNEL = "zee"   # no teste, confirma pela ZEE p/ inspecionar a msg
    try:
        res = process_pending(zee=zee, evo=evo, todo_tag=TODO, done_tag=DONE,
                              done_tag_id=DONE_ID, now=_dt(2026, 7, 3, 10, 0))
    finally:
        cfg.EVO_SERVICE_ID = original
        cfg.STUDIO_CONFIRM_CHANNEL = original_ch

    # só a c1 foi agendada
    assert [p["contactId"] for p in res["processed"]] == ["c1"]
    assert res["processed"][0]["idProspect"] == 1
    # marcou a tag "feito" (pelo ID) na c1
    assert ("c1", DONE_ID) in zee.tagged
    # enviou a confirmação pra aluna (c1), com o horário amigável
    assert zee.messages and zee.messages[0][0] == "c1"
    assert "08:15" in zee.messages[0][1]
    # c4 caiu em skipped (sem horário); c2 e c3 nem entram
    assert [s["contactId"] for s in res["skipped"]] == ["c4"]
    assert not any(t[0] in ("c2", "c3") for t in zee.tagged)
    print("test_process_pending_loop OK")


def test_confirm_outbox_writes_queue():
    import json as _json
    import tempfile

    from evo_agendamento import config as cfg
    from evo_agendamento.orchestrator import _confirm_aluna

    tmp = tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False, encoding="utf-8")
    tmp.close()
    o_ch, o_file = cfg.STUDIO_CONFIRM_CHANNEL, cfg.STUDIO_OUTBOX_FILE
    cfg.STUDIO_CONFIRM_CHANNEL = "outbox"
    cfg.STUDIO_OUTBOX_FILE = tmp.name
    try:
        canal = _confirm_aluna(zee=None, cid="c1", name="Juliana Exemplo",
                               phone="(62) 9999-0001", when="2026-07-10 16:15")
        assert canal == "outbox"
        with open(tmp.name, encoding="utf-8") as f:
            row = _json.loads(f.readline())
        assert row["phone"] == "62999990001"          # só dígitos
        assert row["status"] == "pending"
        assert "16:15" in row["message"] and cfg.ZEE_STUDIO_NAME in row["message"]   # nome do Studio vem do .env de cada unidade
    finally:
        cfg.STUDIO_CONFIRM_CHANNEL, cfg.STUDIO_OUTBOX_FILE = o_ch, o_file
        os.unlink(tmp.name)
    print("test_confirm_outbox_writes_queue OK")


def test_booking_data_from_summary_json():
    from evo_agendamento.orchestrator import booking_data_from_contact

    contact = {"id": "x", "phone": "556284301644", "displayName": "Bruna 🌸",
               "name": None, "metadata": None}
    # resumo do ZEE já no formato JSON (com cerca de código, pra testar a limpeza)
    summary = ('```json\n{"nome_completo": "Bruna Alves da Silva", '
               '"email": "bruna@exemplo.com", "dia": "segunda-feira", '
               '"hora": "16:15", "resumo": "quer aula experimental"}\n```')
    d = booking_data_from_contact(contact, summary)
    assert d["name"] == "Bruna Alves da Silva"
    assert d["email"] == "bruna@exemplo.com"
    assert d["phone"] == "556284301644"
    assert d["when"] == "segunda-feira 16:15"
    # e o when é interpretável para uma data real
    assert parse_when(d["when"], datetime(2026, 7, 3, 10, 0)) == datetime(2026, 7, 6, 16, 15)

    # resumo em texto solto (sem JSON) -> fallback, sem horário
    d2 = booking_data_from_contact(contact, "O usuário deseja agendar uma aula...")
    assert d2["when"] is None
    print("test_booking_data_from_summary_json OK")


def test_slimfit_evo_painel_vale_antes_do_env():
    """AGE-07: atividade/serviço do SlimFit salvos no painel valem antes do .env."""
    from evo_agendamento import config as cfg
    import json, tempfile
    orig = (cfg.SLIMFIT_EVO_FILE, cfg.EVO_ACTIVITY, cfg.EVO_ACTIVITY_ID, cfg.EVO_SERVICE, cfg.EVO_SERVICE_ID)
    d = tempfile.mkdtemp(prefix="sf-")
    try:
        cfg.SLIMFIT_EVO_FILE = os.path.join(d, "slimfit-evo.json")
        cfg.EVO_ACTIVITY, cfg.EVO_ACTIVITY_ID, cfg.EVO_SERVICE, cfg.EVO_SERVICE_ID = "SLIMFIT", None, None, "128"
        # sem o arquivo: vale o .env
        assert cfg.slimfit_atividade() == ("SLIMFIT", None)
        assert cfg.slimfit_servico() == (None, "128")
        # com o arquivo: número = id, texto = nome; campo vazio segue o .env
        with open(cfg.SLIMFIT_EVO_FILE, "w", encoding="utf-8") as f:
            json.dump({"atividade": "45", "servico": ""}, f)
        assert cfg.slimfit_atividade() == (None, "45")
        assert cfg.slimfit_servico() == (None, "128")
        with open(cfg.SLIMFIT_EVO_FILE, "w", encoding="utf-8") as f:
            json.dump({"atividade": "SLIMFIT B", "servico": "Aula Experimental"}, f)
        assert cfg.slimfit_atividade() == ("SLIMFIT B", None)
        assert cfg.slimfit_servico() == ("Aula Experimental", None)
        # arquivo estragado: volta para o .env, sem quebrar
        with open(cfg.SLIMFIT_EVO_FILE, "w", encoding="utf-8") as f:
            f.write("{quebrado")
        assert cfg.slimfit_atividade() == ("SLIMFIT", None)
    finally:
        cfg.SLIMFIT_EVO_FILE, cfg.EVO_ACTIVITY, cfg.EVO_ACTIVITY_ID, cfg.EVO_SERVICE, cfg.EVO_SERVICE_ID = orig
        import shutil
        shutil.rmtree(d, ignore_errors=True)


def test_push_slots_nao_envia_grade_vazia():
    """AGE-07: grade vazia (atividade que não bate com o EVO) não apaga a do formulário;
    à mão, os scripts leem também o .env do robô sem passar por cima do ambiente."""
    import importlib, tempfile, shutil
    import env_robo
    d = tempfile.mkdtemp(prefix="sf-")
    salvo = {k: os.environ.get(k) for k in ("FORM_CLOUD_URL", "FORM_SLOTS_TOKEN", "SF_TESTE_A", "SF_TESTE_B")}
    try:
        arq = os.path.join(d, ".env")
        with open(arq, "w", encoding="utf-8") as f:
            f.write("SF_TESTE_A=do-robo\nSF_TESTE_B='com aspas'\n# comentario\n")
        os.environ["SF_TESTE_A"] = "do-ambiente"
        os.environ.pop("SF_TESTE_B", None)
        env_robo.carregar(arq)
        assert os.environ["SF_TESTE_A"] == "do-ambiente", "o que o robô/painel passam continua valendo"
        assert os.environ["SF_TESTE_B"] == "com aspas"

        os.environ["FORM_CLOUD_URL"] = "https://exemplo.invalid/form"
        os.environ["FORM_SLOTS_TOKEN"] = "exemplo"
        import push_slots
        push_slots = importlib.reload(push_slots)
        enviados = []
        class _R:
            ok, status_code, text = True, 200, "{}"
        post_original = push_slots.requests.post
        push_slots.requests.post = lambda *a, **k: enviados.append(k.get("json")) or _R()
        push_slots.available_slots = lambda **k: []
        assert push_slots.main() == 4 and enviados == [], "0 horários: não envia"
        push_slots.available_slots = lambda **k: [{"date": "2026-11-27", "time": "08:40"}]
        assert push_slots.main() == 0 and len(enviados) == 1 and len(enviados[0]["slots"]) == 1
        push_slots.requests.post = post_original
    finally:
        for k, v in salvo.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        shutil.rmtree(d, ignore_errors=True)


def test_grade_dias_painel_env_padrao():
    """AGE-08: dias à frente da grade — painel (arquivo) → FORM_DAYS do .env → 14; fora de 1..30 é ignorado."""
    import tempfile, shutil
    from evo_agendamento import config as cfg
    orig_arq, orig_env = cfg.GRADE_DIAS_FILE, os.environ.get("FORM_DAYS")
    d = tempfile.mkdtemp(prefix="sf-")
    try:
        cfg.GRADE_DIAS_FILE = os.path.join(d, "grade-dias.txt")
        os.environ.pop("FORM_DAYS", None)
        assert cfg.grade_dias() == 14, "padrão (decisão do dono, 30/11/2026)"
        os.environ["FORM_DAYS"] = "10"
        assert cfg.grade_dias() == 10, "o .env vale sem o painel"
        for v, esperado in (("21", 21), ("0", 10), ("99", 10), ("abc", 10)):
            with open(cfg.GRADE_DIAS_FILE, "w", encoding="utf-8") as f:
                f.write(v)
            assert cfg.grade_dias() == esperado, (v, cfg.grade_dias())
    finally:
        cfg.GRADE_DIAS_FILE = orig_arq
        if orig_env is None:
            os.environ.pop("FORM_DAYS", None)
        else:
            os.environ["FORM_DAYS"] = orig_env
        shutil.rmtree(d, ignore_errors=True)


def test_clean_ignores_inline_comment():
    from evo_agendamento.config import _clean
    os.environ["_X_TEST_BRANCH"] = "            # obrigatório só em chave multi-filial"
    assert _clean("_X_TEST_BRANCH") == ""
    os.environ["_X_TEST_BRANCH"] = "7"
    assert _clean("_X_TEST_BRANCH") == "7"
    del os.environ["_X_TEST_BRANCH"]
    print("test_clean_ignores_inline_comment OK")


# ───────────────────────── Fitily (etapa 2B da migração) ─────────────────────────
class _FitResp:
    def __init__(self, status, payload):
        self.status_code, self._p, self.headers = status, payload, {}

    def json(self):
        return self._p


class _FitSessao:
    """Fitily de mentira: responde por (método, rota) e guarda os pedidos."""

    def __init__(self, rotas):
        self.rotas, self.pedidos = rotas, []

    def request(self, metodo, url, params=None, json=None, headers=None, timeout=None):
        rota = url.split("/v1/integrations", 1)[1]
        self.pedidos.append({"metodo": metodo, "rota": rota, "params": params, "json": json})
        r = self.rotas.get((metodo, rota))
        if r is None:
            raise AssertionError(f"Pedido inesperado ao Fitily: {metodo} {rota}")
        st, payload = r(params, json) if callable(r) else r
        return _FitResp(st, payload)


def _fit_preparar(tmp, sistema="fitily"):
    from evo_agendamento import fitily, config
    import json as _j
    fitily.INTERVALO = 0
    fitily.ENV_ROBO = os.path.join(tmp, ".env-nao-existe")
    fitily.FONTE_FILE = os.path.join(tmp, "fonte-gestao.json")
    fitily.BOOKINGS_FILE = os.path.join(tmp, "bookings.json")
    fitily.DATA_DIR = tmp
    fitily.NASC_ARQ = os.path.join(tmp, "fitily-nascimento-a-confirmar.json")
    os.environ["FITILY_API_KEY"] = "ffk_exemplo1"
    with open(fitily.FONTE_FILE, "w", encoding="utf-8") as f:
        _j.dump({"sistema": sistema, "origens": {"sofia": "instagram", "formulario": "site", "express": "walk-in"}}, f)
    config.max_experimentais = lambda: 2
    config.antecedencia_horas = lambda: 4
    return fitily


def _fit_aula(data, hora, livres=5, tipo="SLIMFIT", sid=None, **extra):
    return dict({"sessionId": sid or f"{data}#{hora}", "date": data, "startTime": hora, "classTypeCode": tipo,
                 "classTypeName": "SlimFit" if tipo == "SLIMFIT" else "Circuito", "capacity": 8,
                 "freeSeats": livres, "started": False, "bookable": True}, **extra)


def _fit_rotas(aulas, trials=(), contato=None, post=None):
    return {
        ("GET", "/schedule"): (200, {"items": list(aulas)}),
        ("GET", "/trials"): (200, {"items": list(trials)}),
        ("GET", "/contacts"): (200, contato or {"kind": "none", "id": None, "name": None, "status": None,
                                                "personStatus": None}),
        ("POST", "/trial-bookings"): post or (lambda q, b: (201, {"leadId": "L1", "leadReused": False,
                                                                 "replacedPrevious": False,
                                                                 "booking": {"sessionId": b["sessionId"]}})),
    }


def test_fit02_virada_python_igual_ao_painel():
    """FIT-02: a trava da virada é a mesma no Python e no fonte-gestao.js; travada, vale o EVO."""
    import re, tempfile, shutil
    from evo_agendamento import fitily
    js = open(os.path.join(os.path.dirname(__file__), "..", "..", "fonte-gestao.js"), encoding="utf-8").read()
    m = re.search(r"const VIRADA_LIBERADA = (true|false)", js)
    assert m and (m.group(1) == "true") == fitily.VIRADA_LIBERADA
    tmp = tempfile.mkdtemp(prefix="sf-")
    try:
        fitily = _fit_preparar(tmp)
        antes = fitily.VIRADA_LIBERADA
        fitily.VIRADA_LIBERADA = False
        assert fitily.sistema() == "evo" and not fitily.ativo()   # arquivo diz fitily, mas a trava manda
        fitily.VIRADA_LIBERADA = True
        assert fitily.ativo()
        fitily.VIRADA_LIBERADA = antes
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("test_fit02_virada_python_igual_ao_painel OK")


def test_fit06_grade_do_fitily_no_formato_do_evo():
    """FIT-06: grade do Fitily no formato da do EVO — só a turma pedida, antecedência, lotada,
    limite de experimentais (AGE-03, só SlimFit) e leitura de 14 em 14 dias (FIT-03)."""
    import tempfile, shutil
    tmp = tempfile.mkdtemp(prefix="sf-")
    try:
        fitily = _fit_preparar(tmp)
        aulas = [_fit_aula("2030-01-10", "06:00"),                   # antes da antecedência (agora 05:00)
                 _fit_aula("2030-01-10", "12:00"),
                 _fit_aula("2030-01-10", "18:00", livres=0),         # lotada
                 _fit_aula("2030-01-11", "07:00"),                   # 2 experimentais = limite
                 _fit_aula("2030-01-11", "19:00", tipo="CIRCUITO")]
        trials = [{"sessionId": "2030-01-11#07:00", "status": "booked"}] * 2 + \
                 [{"sessionId": "2030-01-10#12:00", "status": "cancelled"}]
        ses = _FitSessao(_fit_rotas(aulas, trials))
        g = fitily.slots(days=20, now=datetime(2030, 1, 10, 5, 0), sessao=ses)
        assert [x["activityDate"] for x in g] == ["2030-01-10 12:00", "2030-01-10 18:00", "2030-01-11 07:00"]
        assert [x["disponivel"] for x in g] == [True, False, False]
        assert g[0]["idConfiguration"] == "2030-01-10#12:00" and g[0]["freeSpots"] == 5 and g[0]["ocupation"] == 3
        assert g[0]["experimentais"] == 0 and g[2]["experimentais"] == 2
        blocos = [(p["params"]["from"], p["params"]["to"]) for p in ses.pedidos if p["rota"] == "/schedule"]
        assert blocos == [("2030-01-10", "2030-01-23"), ("2030-01-24", "2030-01-29")]
        assert all(p["metodo"] == "GET" for p in ses.pedidos)
        c = fitily.slots(days=3, circuito=True, now=datetime(2030, 1, 10, 5, 0), sessao=_FitSessao(_fit_rotas(aulas)))
        assert [x["activityDate"] for x in c] == ["2030-01-11 19:00"] and c[0]["experimentais"] is None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("test_fit06_grade_do_fitily_no_formato_do_evo OK")


def test_fit06_marcar_lead_nova_com_origem_do_canal():
    """FIT-06/FIT-05: lead nova vai com a origem do canal, e-mail e nascimento; volta como BookingResult."""
    import tempfile, shutil
    tmp = tempfile.mkdtemp(prefix="sf-")
    try:
        fitily = _fit_preparar(tmp)
        ses = _FitSessao(_fit_rotas([_fit_aula("2030-01-10", "12:00")]))
        r = fitily.marcar("Ana Maria Souza", "2030-01-10 12:00", email="Ana@Ex.com", phone="(61) 99999-0001",
                          birthday="1990-05-10", canal="formulario", sessao=ses)
        assert r.id_prospect == "L1" and r.prospect_created and r.when == "2030-01-10 12:00" and r.enrolled
        post = [p for p in ses.pedidos if p["metodo"] == "POST"]
        assert len(post) == 1 and post[0]["rota"] == "/trial-bookings"
        b = post[0]["json"]
        assert b["sessionId"] == "2030-01-10#12:00"
        assert b["lead"] == {"name": "Ana Maria Souza", "phone": "61999990001", "leadSourceId": "site",
                             "email": "ana@ex.com", "birthDate": "1990-05-10"}
        # Sem a origem do canal escolhida no painel: não marca.
        import json as _j
        _j.dump({"sistema": "fitily", "origens": {}}, open(fitily.FONTE_FILE, "w"))
        ses2 = _FitSessao(_fit_rotas([_fit_aula("2030-01-10", "12:00")]))
        try:
            fitily.marcar("Ana Maria", "2030-01-10 12:00", phone="61999990001", canal="sofia", sessao=ses2)
            raise AssertionError("devia recusar sem origem")
        except fitily.FitilyErro as e:
            assert "origem" in str(e)
        assert not [p for p in ses2.pedidos if p["metodo"] == "POST"]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("test_fit06_marcar_lead_nova_com_origem_do_canal OK")


def test_fit06_telefone_de_outra_pessoa_aluna_e_ex_aluna_nao_marca():
    """FIT-06: no Fitily um telefone é uma pessoa — nome diferente, aluna e ex-aluna não marcam
    (nenhum POST); mesma pessoa (ou o operador confirmou) marca na lead existente."""
    import tempfile, shutil
    tmp = tempfile.mkdtemp(prefix="sf-")
    try:
        fitily = _fit_preparar(tmp)
        aulas = [_fit_aula("2030-01-10", "12:00")]
        mae = {"kind": "lead", "id": "LM", "name": "Márcia Lima", "status": "experimental", "personStatus": None}
        for contato, motivo in ((mae, "outra_pessoa"),
                                ({"kind": "aluna", "id": "A", "name": "Beatriz", "status": None, "personStatus": "ativa"}, "aluna"),
                                ({"kind": "ex_aluna", "id": "E", "name": "Beatriz", "status": None, "personStatus": "ex_aluna"}, "ex_aluna")):
            ses = _FitSessao(_fit_rotas(aulas, contato=contato))
            try:
                fitily.marcar("Beatriz Lima", "2030-01-10 12:00", phone="61999990002", sessao=ses)
                raise AssertionError("devia recusar: " + motivo)
            except fitily.FitilyRecusa as e:
                assert e.motivo == motivo, (e.motivo, motivo)
            assert not [p for p in ses.pedidos if p["metodo"] == "POST"]
        # mesma pessoa (primeiro nome igual, sem acento) → marca na lead dela
        ses = _FitSessao(_fit_rotas(aulas, contato=mae))
        fitily.marcar("Marcia Lima Souza", "2030-01-10 12:00", phone="61999990002", sessao=ses)
        assert [p["json"].get("leadId") for p in ses.pedidos if p["metodo"] == "POST"] == ["LM"]
        # operador confirmou "mesma pessoa" com outro nome → marca na lead existente
        ses = _FitSessao(_fit_rotas(aulas, contato=mae))
        fitily.marcar("Beatriz Lima", "2030-01-10 12:00", phone="61999990002", mesma_pessoa=True, sessao=ses)
        assert [p["json"].get("leadId") for p in ses.pedidos if p["metodo"] == "POST"] == ["LM"]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("test_fit06_telefone_de_outra_pessoa_aluna_e_ex_aluna_nao_marca OK")


def test_fit06_respostas_do_fitily():
    """FIT-06: turma inexistente/lotada → TurmaLotadaError com alternativas (AGE-05); falta
    nascimento → FitilyFaltaDado; 429 tenta de novo (FIT-03); erro de rede no POST não repete."""
    import tempfile, shutil
    import requests as _rq
    from evo_agendamento import TurmaLotadaError
    tmp = tempfile.mkdtemp(prefix="sf-")
    try:
        fitily = _fit_preparar(tmp)
        fitily.agora_brasilia = lambda: datetime(2030, 1, 10, 5, 0)
        aulas = [_fit_aula("2030-01-10", "12:00"), _fit_aula("2030-01-10", "18:00", livres=0)]
        for hora in ("03:17", "18:00"):
            ses = _FitSessao(_fit_rotas(aulas))
            try:
                fitily.marcar("Ana Souza", f"2030-01-10 {hora}", phone="61999990003", sessao=ses)
                raise AssertionError("devia dar lotada")
            except TurmaLotadaError as e:
                assert [a["when"] for a in e.alternatives] == ["2030-01-10 12:00"]
            assert not [p for p in ses.pedidos if p["metodo"] == "POST"]
        # Sem nascimento (FIT-10, decisão do dono 15/12/2026): entra com 01/01/2000 e vai
        # para a lista "Nascimento a confirmar"; sem e-mail continua pedindo o e-mail.
        corpos = []
        def falta(q, b):
            corpos.append(b)
            if not (b.get("birthDate") or (b.get("lead") or {}).get("birthDate")):
                return (422, {"error": {"code": "BOOKING_CONTACT_REQUIRED", "message": "Informe e-mail e data de nascimento para agendar."}})
            return (201, {"leadId": "L8", "leadReused": False, "booking": {}})
        r = fitily.marcar("Ana Souza", "2030-01-10 12:00", email="a@ex.com", phone="61999990003",
                          sessao=_FitSessao(_fit_rotas(aulas, post=falta)))
        assert r.id_prospect == "L8" and len(corpos) == 2
        assert corpos[1]["birthDate"] == "2000-01-01" and corpos[1]["lead"]["birthDate"] == "2000-01-01"
        import json as _j
        anot = _j.load(open(fitily.NASC_ARQ))["itens"]
        assert [x["nome"] for x in anot] == ["Ana Souza"] and "61999990003" not in open(fitily.NASC_ARQ).read()
        try:
            fitily.marcar("Ana Souza", "2030-01-10 12:00", phone="61999990003",
                          sessao=_FitSessao(_fit_rotas(aulas, post=lambda q, b: (422, {"error": {"code": "BOOKING_CONTACT_REQUIRED", "message": "x"}}))))
            raise AssertionError("devia faltar e-mail")
        except fitily.FitilyFaltaDado as e:
            assert e.campos == ["email", "nascimento"] or "email" in e.campos
        n = {"post": 0}
        def limite(q, b):
            n["post"] += 1
            return (429, {}) if n["post"] == 1 else (201, {"leadId": "L9", "leadReused": True, "booking": {}})
        fitily.time.sleep = lambda s: None
        r = fitily.marcar("Ana Souza", "2030-01-10 12:00", phone="61999990003",
                          sessao=_FitSessao(_fit_rotas(aulas, post=limite)))
        assert n["post"] == 2 and r.id_prospect == "L9" and not r.prospect_created
        def rede(q, b):
            n["post"] += 1
            raise _rq.ConnectionError("caiu")
        n["post"] = 0
        try:
            fitily.marcar("Ana Souza", "2030-01-10 12:00", phone="61999990003",
                          sessao=_FitSessao(_fit_rotas(aulas, post=rede)))
            raise AssertionError("devia dar erro de rede")
        except fitily.FitilyErro:
            pass
        assert n["post"] == 1
    finally:
        fitily.agora_brasilia = __import__("evo_agendamento.util", fromlist=["x"]).agora_brasilia
        fitily.time.sleep = __import__("time").sleep
        shutil.rmtree(tmp, ignore_errors=True)
    print("test_fit06_respostas_do_fitily OK")


def test_fit06_age01_no_fitily_pelo_nosso_log():
    """FIT-06/AGE-01: na unidade do Fitily, uma experimental por pessoa é conferida no nosso log
    (CPF, e-mail ou telefone) e, pelo telefone, no Fitily (lead já em experimental)."""
    import tempfile, shutil, json as _j
    tmp = tempfile.mkdtemp(prefix="sf-")
    try:
        fitily = _fit_preparar(tmp)
        _j.dump([{"cpf": "529.982.247-25", "email": "x@ex.com", "telefone": "5561999990004"}],
                open(fitily.BOOKINGS_FILE, "w"))
        nada = _FitSessao(_fit_rotas([]))
        assert fitily.ja_fez_experimental("52998224725", "", "", sessao=nada)
        assert fitily.ja_fez_experimental("", "X@ex.com", "", sessao=nada)
        assert fitily.ja_fez_experimental("", "", "(61) 99999-0004", sessao=nada)
        assert fitily.ja_fez_experimental("", "", "", [{"email": "p@ex.com"}], sessao=nada) is False
        assert fitily.ja_fez_experimental("", "p@ex.com", "", [{"email": "p@ex.com"}], sessao=nada)
        exp = _FitSessao(_fit_rotas([], contato={"kind": "lead", "id": "L", "name": "Ana", "status": "experimental",
                                                  "personStatus": None}))
        assert fitily.ja_fez_experimental("", "", "61999990005", sessao=exp)
        assert not fitily.ja_fez_experimental("", "", "61999990005", sessao=_FitSessao(_fit_rotas([])))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("test_fit06_age01_no_fitily_pelo_nosso_log OK")


def test_fit06_orquestrador_usa_o_fitily_so_depois_da_virada():
    """FIT-02/FIT-06: book_experimental e available_slots vão para o Fitily só com a virada liberada."""
    import tempfile, shutil
    from evo_agendamento import orchestrator
    tmp = tempfile.mkdtemp(prefix="sf-")
    try:
        fitily = _fit_preparar(tmp)
        chamadas = []
        orig_m, orig_s, antes = fitily.marcar, fitily.slots, fitily.VIRADA_LIBERADA
        fitily.marcar = lambda *a, **k: chamadas.append(("marcar", k.get("canal"), k.get("mesma_pessoa"))) or "R"
        fitily.slots = lambda **k: chamadas.append(("slots", k.get("circuito"))) or []
        fitily.VIRADA_LIBERADA = True
        assert orchestrator.book_experimental("Ana Souza", "2030-01-10 12:00", phone="61999990006",
                                              canal="express", mesma_pessoa=True) == "R"
        assert orchestrator.available_slots(days=3, circuito=True) == []
        assert chamadas == [("marcar", "express", True), ("slots", True)]
        fitily.VIRADA_LIBERADA = False
        evo, calls = _client_with({})
        try:
            orchestrator.available_slots(evo=evo, days=1, use_cache=False)
        except AssertionError:
            pass                                         # foi ao EVO (chamada inesperada no fake)
        assert len(chamadas) == 2
    finally:
        fitily.marcar, fitily.slots, fitily.VIRADA_LIBERADA = orig_m, orig_s, antes
        shutil.rmtree(tmp, ignore_errors=True)
    print("test_fit06_orquestrador_usa_o_fitily_so_depois_da_virada OK")


def test_fit06_grade_do_formulario_em_loja_que_nasceu_no_fitily():
    """FIT-06: loja sem EVO (nem EVO_DNS/EVO_TOKEN) calcula a grade do formulário pelo Fitily, sem abrir o EVO."""
    try:
        import flask  # noqa: F401
    except ImportError:
        print("test_fit06_grade_do_formulario_em_loja_que_nasceu_no_fitily PULADO (sem flask)")
        return
    import importlib
    os.environ["FORM_WARMER"] = "0"
    app = importlib.import_module("formulario_web.app")
    from evo_agendamento import fitily
    ant = fitily.ativo, fitily.slots, app.EvoClient
    chamou_evo = []

    def _evo(*a, **k):
        chamou_evo.append(1)
        raise RuntimeError("EVO_DNS e EVO_TOKEN são obrigatórios (Basic auth).")
    try:
        app.EvoClient = _evo
        fitily.slots = lambda **k: [{"date": "2026-12-28", "time": "07:00", "disponivel": True}]
        fitily.ativo = lambda: True
        assert app._compute_slots(4)[0]["time"] == "07:00" and not chamou_evo
        fitily.ativo = lambda: False              # loja no EVO: continua abrindo o EVO
        try:
            app._compute_slots(4)
            raise AssertionError("devia ter usado o EVO")
        except RuntimeError:
            assert chamou_evo == [1]
    finally:
        fitily.ativo, fitily.slots, app.EvoClient = ant
    print("test_fit06_grade_do_formulario_em_loja_que_nasceu_no_fitily OK")


def test_fit07_foto_das_ativas_pelo_fitily_no_formato_do_evo():
    """FIT-07: as alunas do Fitily viram a lista /members do EVO e passam pelas mesmas contas
    da foto das ativas: id = número do EVO (ou o do Fitily), trancada conta, ex-aluna não,
    contrato cancelado ou vencido não vale, só Circuito fica de fora."""
    from datetime import date
    from evo_agendamento import fitily
    import run_ativas_foto as foto
    hoje = date.today()
    ini, fim = (hoje.replace(day=1)).isoformat(), date(hoje.year + 1, 12, 31).isoformat()
    itens = [
        {"id": "F1", "evoId": 501, "name": "Ana  Lima", "phoneE164": "+5561999990001", "personStatus": "ativa",
         "contracts": [{"planName": "SLIMFIT 3X", "startDate": ini, "endDate": fim}]},
        {"id": "F2", "evoId": None, "name": "Bia Nova", "phoneE164": "+5561999990002", "personStatus": "trancada",
         "contracts": [{"planName": "SLIMFIT 2X", "startDate": ini, "endDate": fim}]},
        {"id": "F3", "evoId": 503, "name": "Carla Ex", "personStatus": "ex_aluna",
         "contracts": [{"planName": "SLIMFIT 2X", "startDate": "2025-01-01", "endDate": "2025-06-30"}]},
        {"id": "F4", "evoId": 504, "name": "Dani Circuito", "personStatus": "ativa",
         "contracts": [{"planName": "CIRCUITO SLIM", "startDate": ini, "endDate": fim}]},
        {"id": "F5", "evoId": 505, "name": "Eva Cancelou", "personStatus": "ativa",
         "contracts": [{"planName": "SLIMFIT 3X", "startDate": ini, "endDate": fim, "cancelledAt": ini}]},
    ]
    membros, nomes, tels = fitily.membros_como_evo(itens)
    ids = [m["idMember"] for m in membros]
    assert ids == ["501", "F2", "503", "504", "505"], ids
    assert nomes["501"] == "Ana Lima" and tels["F2"] == "5561999990002" and "503" not in tels
    por = {m["idMember"]: m for m in membros}
    assert por["F2"]["membershipStatus"] == "suspended" and por["503"]["membershipStatus"] == "inactive"
    assert por["503"]["memberships"][0]["membershipStatus"] == "finished"
    assert por["505"]["memberships"][0]["membershipStatus"] == "canceled"
    assert foto.contrato_vigente(por["501"], hoje)[0] == "conta"
    mot, _c, tranc, _f = foto.contrato_vigente(por["F2"], hoje)
    assert mot == "conta" and tranc
    assert foto.contrato_vigente(por["504"], hoje)[0] == "ignorado"
    assert foto.contrato_vigente(por["505"], hoje)[0] == "sem"
    print("test_fit07_foto_das_ativas_pelo_fitily_no_formato_do_evo OK")


def test_fit07_ensaio_foto_do_fitily_so_no_arquivo_a_parte():
    """FIT-07: o ensaio lê a foto das ativas do Fitily antes da virada, mas só num arquivo
    à parte (--saida); sem --saida o --fitily é recusado (a foto real continua do EVO)."""
    import sys, tempfile, shutil, json as _json
    from datetime import date
    from evo_agendamento import fitily
    import run_ativas_foto as foto
    hoje = date.today()
    ini, fim = (hoje.replace(day=1)).isoformat(), date(hoje.year + 1, 12, 31).isoformat()
    itens = [{"id": "F1", "evoId": 501, "name": "Ana Lima", "phoneE164": "+5561999990001", "personStatus": "ativa",
              "contracts": [{"planName": "SLIMFIT 3X", "startDate": ini, "endDate": fim}]}]
    arq_real, argv, alunas = foto.ARQ, sys.argv, fitily.alunas
    pasta = tempfile.mkdtemp(prefix="sf-")
    try:
        fitily.alunas = lambda *_a, **_k: itens
        sys.argv = ["run_ativas_foto.py", "--fitily"]
        try:
            foto.main(); assert False, "--fitily sem --saida deveria ser recusado"
        except SystemExit as e:
            assert e.code != 0
        saida = os.path.join(pasta, "foto.json")
        sys.argv = ["run_ativas_foto.py", "--fitily", "--saida", saida]
        foto.main()
        h = _json.load(open(saida, encoding="utf-8"))
        assert h["ultimo"]["ids"] == ["501"], h["ultimo"]
        assert os.listdir(pasta) == ["foto.json"]
    finally:
        foto.ARQ, sys.argv, fitily.alunas = arq_real, argv, alunas
        shutil.rmtree(pasta, ignore_errors=True)
    print("test_fit07_ensaio_foto_do_fitily_so_no_arquivo_a_parte OK")


def test_fit07_grade_do_circuito_no_express_sem_evo():
    """FIT-07: na loja Fitily a grade do Circuito do Express vem do Fitily e o script não abre o EVO."""
    import io, contextlib, json as _json
    import slots_circuito
    from evo_agendamento import fitily
    import evo_agendamento
    ant_at, ant_sl, ant_evo = fitily.ativo, slots_circuito.available_slots, evo_agendamento.EvoClient
    chamou_evo = []
    try:
        fitily.ativo = lambda: True
        slots_circuito.available_slots = lambda **k: [{"date": "2026-12-12", "idConfiguration": "s1", "activityDate": "2026-12-12 09:45",
                                                       "time": "09:45", "activity": "Circuito", "disponivel": True, "freeSpots": 5}]
        evo_agendamento.EvoClient = lambda *a, **k: chamou_evo.append(1)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            slots_circuito.main()
        out = _json.loads(buf.getvalue().strip().splitlines()[-1])
        assert out["dias"]["2026-12-12"][0]["time"] == "09:45" and "aviso" not in out and not chamou_evo
    finally:
        fitily.ativo, slots_circuito.available_slots, evo_agendamento.EvoClient = ant_at, ant_sl, ant_evo
    print("test_fit07_grade_do_circuito_no_express_sem_evo OK")



def test_fit08_migracao_das_experimentais_futuras():
    """FIT-08: leva ao Fitily as experimentais futuras do EVO; simular não grava; nascimento padrão 01/01/2000;
    sem telefone ou sem e-mail fica para a recepção; rodar de novo não marca em dobro."""
    import tempfile, shutil, json as _j
    from datetime import datetime
    tmp = tempfile.mkdtemp(prefix="sf-")
    try:
        fitily = _fit_preparar(tmp, sistema="evo")
        from evo_agendamento import fitily_migracao as mig
        mig.HIST_FILE = os.path.join(tmp, "experimentais-historico.json")
        mig.RESULTADO_FILE = os.path.join(tmp, "fitily-migracao-exp.json")
        mig.AGENDA_FILE = os.path.join(tmp, "fitily-migracao-agenda-evo.json")
        aulas = {
            "1": {"dia": "2030-01-10", "hora": "12:00", "nome": "Ana Teste", "id": "11", "status": "Agendada"},
            "2": {"dia": "2030-01-10", "hora": "12:00", "nome": "Bia Exemplo", "id": "12P", "status": "Agendada"},
            "6": {"dia": "2030-01-10", "hora": "12:00", "nome": "Gabi Outra", "id": "16P", "status": "Agendada"},
            "7": {"dia": "2030-01-10", "hora": "12:00", "nome": "Helena Cliente", "id": "17", "status": "Agendada"},
            "3": {"dia": "2030-01-10", "hora": "12:00", "nome": "Carla Modelo", "id": "13P", "status": "Agendada"},
            "8": {"dia": "2030-01-10", "hora": "12:00", "nome": "Iris Semmail", "id": "18P", "status": "Agendada"},
            "9": {"dia": "2030-01-10", "hora": "12:00", "nome": "Joana Semp", "id": "19", "status": "Agendada"},
            "4": {"dia": "2030-01-10", "hora": "12:00", "nome": "Dora Cancelou", "id": "14", "status": "Cancelada"},
            "5": {"dia": "2030-01-08", "hora": "12:00", "nome": "Eva Passada", "id": "15", "status": "Agendada"},
        }
        with open(mig.HIST_FILE, "w", encoding="utf-8") as f:
            _j.dump({"aulas": aulas, "status": {"fim": "2030-01-09T02:30:00"}}, f)
        with open(fitily.BOOKINGS_FILE, "w", encoding="utf-8") as f:
            _j.dump([
                {"nome": "Ana Teste", "telefone": "61 99999-1111", "email": "ana@exemplo.com", "nascimento": "",
                 "when": "2030-01-10 12:00", "activity": "SlimFit", "origem": "sofia", "idProspect": "11"},
                {"nome": "Carla Modelo", "telefone": "61 99999-3333", "email": "", "nascimento": "05/03/1990",
                 "when": "2030-01-10 12:00", "activity": "SlimFit", "origem": "formulario", "idProspect": "13"},
                {"nome": "Iris Semmail", "telefone": "61 99999-8888", "email": "", "nascimento": "",
                 "when": "2030-01-10 12:00", "activity": "SlimFit", "origem": "sofia", "idProspect": "18"},
                {"nome": "Fabi Depois", "telefone": "61 99999-6666", "email": "fabi@exemplo.com", "nascimento": "07/08/1995",
                 "when": "2030-01-10 12:00", "activity": "SlimFit", "origem": "express"},
            ], f)
        agora = datetime(2030, 1, 9, 10, 0)

        class _EvoFalso:   # cadastro do EVO: só leitura
            def __init__(self):
                self.pedidos = []

            def _request(self, metodo, rota, params=None, json=None):
                assert metodo == "GET", "a migração só lê o EVO"
                self.pedidos.append(rota)
                if rota == "/api/v1/prospects":
                    return {12: [{"idProspect": 12, "name": "Bia", "cellphone": "(61) 98888-2222", "ddi": "55",
                                  "email": "Bia@Exemplo.com", "birthday": "1992-04-05T00:00:00"}],
                            16: [{"idProspect": 16, "name": "Pessoa Diferente", "cellphone": "61977776666"}],
                            18: [{"idProspect": 18, "name": "Iris", "cellphone": "61999998888", "email": "iris@exemplo.com"}]}.get(params["idProspect"], [])
                if rota == "/api/v1/members/19":
                    raise RuntimeError("EVO GET /api/v1/members/19 -> HTTP 400: Member not found")
                if rota == "/api/v1/prospects/19":
                    return {"idProspect": 19, "name": "Joana", "cellphone": "61955554444", "email": "joana@exemplo.com"}
                if rota.startswith("/api/v1/prospects/"):
                    raise RuntimeError("HTTP 404")
                if rota == "/api/v1/members/17":
                    return {"name": "Helena", "contacts": [{"contactType": "Celular", "ddi": "55", "description": "61966665555"},
                                                           {"contactType": "E-mail", "description": "helena@exemplo.com"}]}
                return None
        evo = _EvoFalso()

        ses = _FitSessao(_fit_rotas([_fit_aula("2030-01-10", "12:00")]))
        r = mig.rodar(executar=False, agora=agora, sessao=ses, evo=evo)
        assert r["ok"] and not r["executado"]
        lidos = len(evo.pedidos)
        assert "/api/v1/members/11" not in evo.pedidos, "quem tem telefone e e-mail no log não é procurada no EVO"
        assert not [p for p in ses.pedidos if p["metodo"] != "GET"], "simular não grava no Fitily"
        sit = {i["nome"]: i for i in r["itens"]}
        assert set(sit) == {"Ana Teste", "Bia Exemplo", "Carla Modelo", "Fabi Depois", "Gabi Outra",
                            "Helena Cliente", "Iris Semmail", "Joana Semp"}   # cancelada e passada fora
        assert sit["Ana Teste"]["situacao"] == "vai" and sit["Ana Teste"]["nascimentoPadrao"]
        assert sit["Bia Exemplo"]["situacao"] == "vai" and not sit["Bia Exemplo"]["nascimentoPadrao"]   # achada no EVO
        assert sit["Gabi Outra"]["situacao"] == "sem_dados"   # o nome do cadastro não bate: não usa
        assert "outro nome" in sit["Gabi Outra"]["motivo"]      # a tela diz por que não achou
        assert sit["Helena Cliente"]["situacao"] == "vai"
        assert sit["Iris Semmail"]["situacao"] == "vai"     # e-mail achado no EVO
        assert sit["Carla Modelo"]["situacao"] == "sem_email"   # nem no EVO
        assert sit["Joana Semp"]["situacao"] == "vai"   # número sem P que é de lead: acha em /prospects/{id}
        assert sit["Carla Modelo"]["situacao"] == "sem_email"
        assert sit["Fabi Depois"]["situacao"] == "vai" and not sit["Fabi Depois"]["nascimentoPadrao"]
        assert sit["Fabi Depois"]["fonte"] == "log"
        txt = open(mig.RESULTADO_FILE, encoding="utf-8").read()
        assert "ana@exemplo.com" not in txt and "999991111" not in txt and "…1111" in txt   # DAD-03

        # antes da virada não migra
        assert not mig.rodar(executar=True, agora=agora, sessao=ses)["ok"]

        # virada: o histórico passa a ler o Fitily e perde a agenda do EVO; a migração usa a cópia guardada
        with open(fitily.FONTE_FILE, "w", encoding="utf-8") as f:
            _j.dump({"sistema": "fitily", "origens": {"sofia": "instagram", "formulario": "site", "express": "walk-in"}}, f)
        with open(mig.HIST_FILE, "w", encoding="utf-8") as f:
            _j.dump({"aulas": {}}, f)
        agenda, mig.AGENDA_FILE = mig.AGENDA_FILE, os.path.join(tmp, "nao-existe.json")
        r0 = mig.rodar(executar=True, agora=agora, sessao=ses)
        assert not r0["ok"] and "agenda do EVO" in r0["erro"], "sem a cópia guardada, não migra"
        mig.AGENDA_FILE = agenda

        ses = _FitSessao(_fit_rotas([_fit_aula("2030-01-10", "12:00")]))
        r = mig.rodar(executar=True, agora=agora, sessao=ses)
        posts = [p["json"] for p in ses.pedidos if p["metodo"] == "POST"]
        assert len(posts) == 6 and r["totais"].get("migrada") == 6, r["totais"]
        assert len(evo.pedidos) == lidos, "depois da virada não lê o EVO: usa o que foi guardado"
        bia = next(p for p in posts if p["lead"]["name"] == "Bia Exemplo")
        assert bia["lead"]["phone"] == "61988882222" and bia["lead"]["email"] == "bia@exemplo.com"
        assert bia["lead"]["birthDate"] == "1992-04-05"
        hel = next(p for p in posts if p["lead"]["name"] == "Helena Cliente")
        assert hel["lead"]["phone"] == "61966665555" and hel["lead"]["email"] == "helena@exemplo.com"
        ana = next(p for p in posts if p["lead"]["name"] == "Ana Teste")
        assert ana["lead"]["birthDate"] == mig.NASC_PADRAO and ana["lead"]["leadSourceId"] == "instagram"
        assert ana["notes"] == mig.NOTA
        fabi = next(p for p in posts if p["lead"]["name"] == "Fabi Depois")
        assert fabi["lead"]["birthDate"] == "1995-08-07" and fabi["lead"]["leadSourceId"] == "walk-in"

        ses = _FitSessao(_fit_rotas([_fit_aula("2030-01-10", "12:00")]))
        r = mig.rodar(executar=True, agora=agora, sessao=ses)
        assert not [p for p in ses.pedidos if p["metodo"] == "POST"], "rodar de novo não marca em dobro"
        assert r["totais"].get("migrada") == 6
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("test_fit08_migracao_das_experimentais_futuras OK")


def test_fit08_lead_que_ja_existe_no_fitily_sem_nascimento():
    """FIT-08: lead que já existe no Fitily sem nascimento: o Fitily pede o dado e a migração manda
    de novo com o e-mail e 01/01/2000 (fica em "Nascimento a confirmar"); sem e-mail, vai para a recepção."""
    import tempfile, shutil, json as _j
    from datetime import datetime
    from evo_agendamento import fitily_migracao as mig
    tmp = tempfile.mkdtemp(prefix="sf-")
    try:
        fitily = _fit_preparar(tmp)
        l = {"chave": "k", "dia": "2030-01-10", "hora": "12:00", "nome": "Ana Teste", "telefone": "61999991111",
             "email": "ana@exemplo.com", "nascimento": "", "circuito": False, "canal": "sofia", "fonte": "evo",
             "sessionId": "2030-01-10#12:00", "leadId": "L9", "situacao": "vai"}

        def post(q, b):
            if not b.get("birthDate") or not b.get("email"):
                return 422, {"error": {"code": "BOOKING_CONTACT_REQUIRED", "message": "Informe e-mail e data de nascimento para agendar."}}
            return 201, {"leadId": "L9", "booking": {"sessionId": b["sessionId"], "bookingId": "B1"}}
        ses = _FitSessao(_fit_rotas([], post=post))
        assert mig._marcar(dict(l), ses) == "B1"
        posts = [p["json"] for p in ses.pedidos if p["metodo"] == "POST"]
        assert len(posts) == 2 and posts[1]["birthDate"] == mig.NASC_PADRAO and posts[1]["leadId"] == "L9"
        assert "lead" not in posts[1], "lead que já existe vai pelo leadId"

        sem = dict(l, email="")
        try:
            mig._marcar(sem, _FitSessao(_fit_rotas([], post=post)))
            assert False, "sem e-mail não marca"
        except fitily.FitilyErro as e:
            assert e.codigo == "BOOKING_CONTACT_REQUIRED"
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print("test_fit08_lead_que_ja_existe_no_fitily_sem_nascimento OK")


def test_formulario_pedido_estranho_nao_derruba():
    """Corpo que não é o esperado (número, lista, campo com o tipo errado) dá recusa clara, nunca erro 500."""
    import importlib, shutil, tempfile, threading
    try:
        import flask  # noqa: F401
    except ImportError:
        print("test_formulario_pedido_estranho_nao_derruba PULADO (sem o flask)")
        return
    tmp, pasta, iniciar = tempfile.mkdtemp(prefix="sf-form-"), os.getcwd(), threading.Thread.start
    threading.Thread.start = lambda self: None   # sem o aquecedor da grade: nada de rede no teste
    try:
        app = importlib.import_module("formulario_web.app")
        os.chdir(tmp)                            # os arquivos do formulário são relativos à pasta
        assert app._texto(None) == "" and app._texto([1]) == "" and app._texto(5) == "5" and app._texto(" a ") == " a "
        cli = app.app.test_client()
        for corpo in ("5", "null", "[1]", '"x"', '{"nome":5,"email":[],"telefone":{},"nascimento":true}'):
            r = cli.post("/api/book", data=corpo, content_type="application/json")
            assert r.status_code == 400, (corpo, r.status_code)
    finally:
        threading.Thread.start = iniciar
        os.chdir(pasta)
        shutil.rmtree(tmp, ignore_errors=True)
    print("test_formulario_pedido_estranho_nao_derruba OK")


def test_age06_rotas_internas_do_formulario_exigem_senha():
    """AGE-06: toda rota /api que não é pública recusa sem senha, com senha errada e quando a senha
    não está configurada — sem consultar o EVO. O diagnóstico do EVO entrou aqui em 23/12/2026."""
    import importlib, secrets, threading
    try:
        import flask  # noqa: F401
    except ImportError:
        print("test_age06_rotas_internas_do_formulario_exigem_senha PULADO (sem o flask)")
        return
    iniciar = threading.Thread.start
    threading.Thread.start = lambda self: None   # sem o aquecedor da grade: nada de rede no teste
    try:
        app = importlib.import_module("formulario_web.app")
    finally:
        threading.Thread.start = iniciar
    senhas, evo, chamadas = ("SOFIA_TOKEN", "OUTBOX_TOKEN", "SLOTS_PUSH_TOKEN"), app.EvoClient, []
    antes = {k: getattr(app, k) for k in senhas}

    class EvoFalso:
        def list_schedule(self, *a, **k):
            chamadas.append(1)
            return [{"idActivity": 1, "name": "SlimFit"}]

    publicas = {"/api/slots", "/api/book"}
    rotas = [(r.rule, m) for r in app.app.url_map.iter_rules() if r.rule.startswith("/api/")
             for m in sorted(r.methods - {"HEAD", "OPTIONS"})]
    internas = [x for x in rotas if x[0] not in publicas]
    assert ("/api/diag-evo", "GET") in internas and len(internas) >= 9, rotas
    sorteada = secrets.token_hex(12)
    app.EvoClient = EvoFalso
    try:
        cli = app.app.test_client()
        for certa in ("", sorteada):
            for k in senhas:
                setattr(app, k, certa)
            for rota, metodo in internas:
                for dada in (None, "", "errada", "sen\u00e7a"):
                    r = cli.open(rota, method=metodo, json={} if metodo == "POST" else None,
                                 query_string={"token": dada} if dada is not None else None,
                                 headers={"X-Sofia-Token": dada.encode("utf-8").decode("latin-1")} if dada is not None else None)
                    assert r.status_code == 401, (rota, metodo, dada, r.status_code)
        assert not chamadas, "recusada não pode consultar o EVO"
        r = cli.get("/api/diag-evo", headers={"X-Sofia-Token": sorteada})
        assert r.status_code == 200 and r.get_json()["turmas"] == 1 and len(chamadas) == 1
    finally:
        app.EvoClient = evo
        for k, v in antes.items():
            setattr(app, k, v)
    print("test_age06_rotas_internas_do_formulario_exigem_senha OK")


def test_tag05_comprou_contrato_para_depois():
    """TAG-05 (decisão do dono, 22/12/2026): quem COMPROU um contrato que ainda vai começar já
    pagou — entra na lista "compradas" da foto (com nome e celular) e recebe a tag de aluna."""
    from datetime import date, timedelta
    import run_ativas_foto as foto
    hoje = date(2026, 12, 22)
    jan, fev = (hoje + timedelta(days=14)).isoformat(), (hoje + timedelta(days=400)).isoformat()
    nova = {"idMember": 701, "membershipStatus": "inactive", "memberships": [
        {"name": "SLIMFIT 3X ANUAL", "startDate": jan, "endDate": fev, "membershipStatus": "active"}]}
    assert foto.comprou_para_depois(nova, hoje) == ["SLIMFIT 3X ANUAL", jan]
    cancelada = {"idMember": 702, "memberships": [
        {"name": "SLIMFIT 2X", "startDate": jan, "endDate": fev, "cancelDate": hoje.isoformat()}]}
    assert foto.comprou_para_depois(cancelada, hoje) is None, "comprou e cancelou: não é aluna"
    circuito = {"idMember": 703, "memberships": [{"name": "CIRCUITO SLIM", "startDate": jan, "endDate": fev}]}
    assert foto.comprou_para_depois(circuito, hoje) is None, "só Circuito não é aluna (TAG-03)"
    for nome in ("AULA EXPERIMENTAL", "Diária", "DAY USE"):
        x = {"idMember": 705, "memberships": [{"name": nome, "startDate": jan, "endDate": fev}, None]}
        assert foto.comprou_para_depois(x, hoje) is None, nome + " não é contrato de aluna"
    for st, canc, vale in (("Cancelado", None, False), ("active", "0001-01-01T00:00:00", True), ("active", fev, True)):
        x = {"idMember": 706, "memberships": [{"name": "SLIMFIT 2X", "startDate": jan, "endDate": fev, "membershipStatus": st, "cancelDate": canc}]}
        assert bool(foto.comprou_para_depois(x, hoje)) is vale, (st, canc)
    antiga = {"idMember": 704, "memberships": [{"name": "SLIMFIT 2X", "startDate": "2025-01-01", "endDate": "2025-06-30"}]}
    assert foto.comprou_para_depois(antiga, hoje) is None, "ex-aluna sem contrato novo"
    # a foto inteira (dados do Fitily no formato do EVO, num arquivo à parte): a que comprou para
    # janeiro entra em "compradas" e nas pessoas com o celular — é por ele que a tag casa
    import sys, tempfile, shutil, json as _json
    from evo_agendamento import fitily
    hj = date.today()
    ini, fim = hj.replace(day=1).isoformat(), date(hj.year + 1, 12, 31).isoformat()
    depois = (hj + timedelta(days=20)).isoformat()
    itens = [{"id": "F1", "evoId": 501, "name": "Ana Lima", "phoneE164": "+5561999990001", "personStatus": "ativa",
              "contracts": [{"planName": "SLIMFIT 3X", "startDate": ini, "endDate": fim}]},
             {"id": "F9", "evoId": 509, "name": "Clara Comprou", "phoneE164": "+5562999990009", "personStatus": "ativa",
              "contracts": [{"planName": "SLIMFIT 2X", "startDate": depois, "endDate": fim}]}]
    arq_real, argv, alunas = foto.ARQ, sys.argv, fitily.alunas
    pasta = tempfile.mkdtemp(prefix="sf-")
    try:
        fitily.alunas = lambda *_a, **_k: itens
        saida = os.path.join(pasta, "foto.json")
        sys.argv = ["run_ativas_foto.py", "--fitily", "--saida", saida]
        foto.main()
        h = _json.load(open(saida, encoding="utf-8"))
        assert h["ultimo"]["ids"] == ["501"], "quem comprou para depois não entra nas ativas do relatório"
        assert h["compradas"] == {"509": ["SLIMFIT 2X", depois]}, h.get("compradas")
        assert h["pessoas"]["509"]["tel"] == "5562999990009", h["pessoas"].get("509")
    finally:
        foto.ARQ, sys.argv, fitily.alunas = arq_real, argv, alunas
        shutil.rmtree(pasta, ignore_errors=True)
    print("test_tag05_comprou_contrato_para_depois OK")


if __name__ == "__main__":
    test_util()
    test_parse_when_ptbr()
    test_capacity_helpers()
    test_book_flow_sells_and_enrolls()
    test_book_reuses_existing_prospect()
    test_book_raises_when_full_with_alternatives()
    test_book_raises_when_no_session_at_time()
    test_book_fora_da_janela_mostra_o_texto_do_evo()
    test_notify_studio_full_builds_message()
    test_notify_studio_skips_without_phone()
    test_process_pending_loop()
    test_confirm_outbox_writes_queue()
    test_booking_data_from_summary_json()
    test_grade_dias_painel_env_padrao()
    test_clean_ignores_inline_comment()
    test_slimfit_evo_painel_vale_antes_do_env()
    test_push_slots_nao_envia_grade_vazia()
    test_fit02_virada_python_igual_ao_painel()
    test_fit06_grade_do_fitily_no_formato_do_evo()
    test_fit06_marcar_lead_nova_com_origem_do_canal()
    test_fit06_telefone_de_outra_pessoa_aluna_e_ex_aluna_nao_marca()
    test_fit06_respostas_do_fitily()
    test_fit06_age01_no_fitily_pelo_nosso_log()
    test_fit06_orquestrador_usa_o_fitily_so_depois_da_virada()
    test_fit06_grade_do_formulario_em_loja_que_nasceu_no_fitily()
    test_fit07_foto_das_ativas_pelo_fitily_no_formato_do_evo()
    test_fit07_grade_do_circuito_no_express_sem_evo()
    test_fit07_ensaio_foto_do_fitily_so_no_arquivo_a_parte()
    test_fit08_migracao_das_experimentais_futuras()
    test_fit08_lead_que_ja_existe_no_fitily_sem_nascimento()
    test_formulario_pedido_estranho_nao_derruba()
    test_age06_rotas_internas_do_formulario_exigem_senha()
    test_tag05_comprou_contrato_para_depois()
    print("\nTodos os testes offline passaram. ✅")
