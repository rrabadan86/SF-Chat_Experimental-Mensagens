#!/usr/bin/env bash
# ============================================================================
#  setup-novo-studio.sh — Provisiona UMA instância do sistema SlimFit num VPS
#  novo (modelo "um studio por VPS"). Não mexe em nada que já exista: só
#  instala dependências, cria as pastas de dados, monta os .env a partir dos
#  modelos (gerando segredos aleatórios) e — na fase --start — sobe o PM2.
#
#  USO (rode DE DENTRO da pasta Experimental/, após o git clone):
#    0) Ao rodar, o script JÁ ATUALIZA o código do Git sozinho (git pull --ff-only)
#       para instalar com as correções mais recentes. Se o próprio script mudou,
#       ele se reexecuta na versão nova. Desligue com --no-git-pull. (Best-effort:
#       se estiver offline/árvore suja, ele avisa e segue com o que está clonado.)
#    1) Preparação — instala tudo (sistema + deps) e monta os .env com segredos:
#         bash setup-novo-studio.sh --slug lagosul --studio "Studio SlimFit Lago Sul" --install-deps
#       (sem --install-deps, ele só instala as deps do projeto e assume que
#        Node/pm2/tsx/Chromium já existem.)
#    2) Edite os .env que ele apontar (EVO_DNS/EVO_TOKEN, ANTHROPIC_API_KEY, formulário…).
#    3) (opcional) Descubra os ids da aula no EVO — precisa do EVO já no .env:
#         bash setup-novo-studio.sh --slug lagosul --evo-ids
#    4) Confira se o .env está completo e coerente ANTES de subir:
#         bash setup-novo-studio.sh --slug lagosul --check
#    5) Subida — liga os processos e (com --domain) já configura o HTTPS via Caddy:
#         bash setup-novo-studio.sh --slug lagosul --start --domain painel-lagosul.exemplo.com
#
#  FLAGS: --slug (obrigatório) · --studio "Nome" · --install-deps · --evo-ids
#         --check · --domain <subdominio> · --port <n> · --evo-tenant <slug>
#         --evo-branch <n> · --start · --no-git-pull (não atualizar do Git)
#
#  TUDO DE UMA VEZ (sem editar .env à mão) — faz prep + --check + --start num comando:
#    bash setup-novo-studio.sh --tudo --slug lagosul --studio "Studio SlimFit Lago Sul" \
#       --install-deps --evo-tenant slimfitlagosul --evo-branch 22 --port 8080 \
#       --domain painel-lagosul.exemplo.com \
#       --evo-dns <dns> --evo-token <token> --evo-email <email> --evo-password <senha> \
#       --evo-activity "<atividade>" --evo-service "<servico>" --anthropic-key <chave>
#    Os segredos que você NÃO passar por flag, o script PERGUNTA no terminal (passo a
#    passo). O --tudo exige --domain. Segredos por flag:
#       --evo-dns --evo-token --evo-email --evo-password
#       --evo-activity --evo-service --anthropic-key --grupo-equipe
#    Ou todos num arquivo: --segredos <arquivo> (NOME=<base64> por linha; é apagado
#    depois de lido — é o que o painel "Nova loja" usa).
#
#  EVO POR UNIDADE: --evo-tenant e --evo-branch montam os caminhos que o robô usa
#  para LER o EVO (grade, faltantes, suspensões). Ache os dois na URL do EVO da
#  unidade: .../app/<tenant>/<branch>/... . Sem passar, cai no padrão da unidade
#  original (slimfit/15) — e a franquia lê os dados errados.
#
#  DUAS LOJAS NO MESMO SERVIDOR (mesmo franqueado): use DOIS clones do repo,
#  um por loja, cada um com --slug e --port diferentes. Ex.:
#     ~/slimfit-lagosul1  →  --slug lagosul1 --port 8080
#     ~/slimfit-lagosul2  →  --slug lagosul2 --port 8081
#  Assim cada loja tem seu SOFIA_DIR, seus processos PM2 (slug-prefixados),
#  seu painel (porta própria) e seus .env — 100% isolados no mesmo VPS.
#
#  Segurança: os .env NUNCA vão para o Git (estão no .gitignore). Este script
#  só ESCREVE .env se ele ainda não existir — nunca sobrescreve o seu.
# ============================================================================
set -euo pipefail

# ---- argumentos -----------------------------------------------------------
SLUG=""            # identificador curto do studio (nomes dos processos PM2)
STUDIO_NOME=""     # nome como aparece para a aluna
START=0            # --start liga os processos no PM2
INSTALL_DEPS=0     # --install-deps instala Node/pm2/tsx/chromium/python (apt)
EVO_IDS=0          # --evo-ids descobre os ids da aula no EVO (precisa do .env)
DOMAIN=""          # --domain <subdominio> gera + liga o Caddy (HTTPS) no --start
PAINEL_PORT=""     # --port <n> porta do painel (default 8080; use outra p/ 2ª loja)
FORM_PORT=""       # --form-port <n> porta do formulário (default = porta do painel + 10)
EVO_TENANT=""      # --evo-tenant <slug> identificador da rede no EVO (na URL; ex.: slimfit)
EVO_BRANCH=""      # --evo-branch <n> número da unidade no EVO (aparece no caminho; ex.: 15)
CHECK=0            # --check valida os .env preenchidos (antes do --start)
AUTO_PULL=1        # atualiza o repo do Git antes de preparar; --no-git-pull desliga
TUDO=0             # --tudo: preparação + --check + --start num comando só (pede/recebe os segredos)
EVO_DNS_IN=""      # --evo-dns      (ou perguntado no --tudo)
EVO_TOKEN_IN=""    # --evo-token
EVO_EMAIL_IN=""    # --evo-email
EVO_PASSWORD_IN="" # --evo-password
EVO_ACTIVITY_IN="" # --evo-activity (nome da atividade da experimental no EVO)
EVO_SERVICE_IN=""  # --evo-service  (nome do serviço da experimental no EVO)
EVO_ACTIVITY_ID_IN="" # --evo-activity-id (id da atividade, alternativa ao nome)
EVO_SERVICE_ID_IN=""  # --evo-service-id  (id do serviço, alternativa ao nome)
ANTHROPIC_IN=""    # --anthropic-key (chave da IA da SoFIA)
GRUPO_EQUIPE_IN="" # --grupo-equipe (nome EXATO do grupo da equipe no WhatsApp)
CIRCUITO_SERVICO_IN="" # só por --segredos: número do serviço da experimental do Circuito Slim no EVO
PAINEL_SENHA_IN="" # só por --segredos: a senha do painel que o dono escolheu no assistente "Nova loja"
FITILY=0           # --fitily: loja no Fitily (sistema de gestão), sem EVO — o padrão das lojas novas (decisão do dono, 14/12/2026)
FITILY_KEY_IN=""   # --fitily-key (ou FITILY_API_KEY no --segredos): chave da API do Fitily
SEGREDOS_ARQ=""    # --segredos <arquivo>: os segredos num arquivo (o painel "Nova loja" usa), apagado depois de lido
ORIG_ARGS=("$@")   # guardado p/ reexecutar após a auto-atualização do Git
while [ $# -gt 0 ]; do
  case "$1" in
    --slug)         SLUG="${2:-}"; shift 2 ;;
    --studio)       STUDIO_NOME="${2:-}"; shift 2 ;;
    --start)        START=1; shift ;;
    --install-deps) INSTALL_DEPS=1; shift ;;
    --evo-ids)      EVO_IDS=1; shift ;;
    --check)        CHECK=1; shift ;;
    --no-git-pull)  AUTO_PULL=0; shift ;;
    --domain)       DOMAIN="${2:-}"; shift 2 ;;
    --port)         PAINEL_PORT="${2:-}"; shift 2 ;;
    --form-port)    FORM_PORT="${2:-}"; shift 2 ;;
    --evo-tenant)   EVO_TENANT="${2:-}"; shift 2 ;;
    --evo-branch)   EVO_BRANCH="${2:-}"; shift 2 ;;
    --tudo)          TUDO=1; shift ;;
    --fitily)        FITILY=1; shift ;;
    --fitily-key)    FITILY_KEY_IN="${2:-}"; FITILY=1; shift 2 ;;
    --evo-dns)       EVO_DNS_IN="${2:-}"; shift 2 ;;
    --evo-token)     EVO_TOKEN_IN="${2:-}"; shift 2 ;;
    --evo-email)     EVO_EMAIL_IN="${2:-}"; shift 2 ;;
    --evo-password)  EVO_PASSWORD_IN="${2:-}"; shift 2 ;;
    --evo-activity)  EVO_ACTIVITY_IN="${2:-}"; shift 2 ;;
    --evo-service)   EVO_SERVICE_IN="${2:-}"; shift 2 ;;
    --evo-activity-id) EVO_ACTIVITY_ID_IN="${2:-}"; shift 2 ;;
    --evo-service-id)  EVO_SERVICE_ID_IN="${2:-}"; shift 2 ;;
    --anthropic-key) ANTHROPIC_IN="${2:-}"; shift 2 ;;
    --grupo-equipe)  GRUPO_EQUIPE_IN="${2:-}"; shift 2 ;;
    --segredos)      SEGREDOS_ARQ="${2:-}"; shift 2 ;;
    -h|--help)
      grep -E '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Argumento desconhecido: $1"; exit 1 ;;
  esac
done

[ -n "$SLUG" ] || { echo "❌ Faltou --slug (ex.: --slug lagosul)"; exit 1; }
echo "$SLUG" | grep -qE '^[a-z0-9][a-z0-9-]{1,30}$' \
  || { echo "❌ --slug deve ser minúsculo, sem espaço/acento (ex.: lagosul)"; exit 1; }
[ -n "$PAINEL_PORT" ] || PAINEL_PORT=8080
echo "$PAINEL_PORT" | grep -qE '^[0-9]{2,5}$' || { echo "❌ --port deve ser um número (ex.: --port 8081)"; exit 1; }
[ -n "$FORM_PORT" ] || FORM_PORT=$((PAINEL_PORT + 10))   # form na porta do painel + 10 (8080→8090)
echo "$FORM_PORT" | grep -qE '^[0-9]{2,5}$' || { echo "❌ --form-port deve ser um número (ex.: --form-port 8090)"; exit 1; }

# --tudo exige o domínio: sem ele o formulário/SoFIA ficam com URL placeholder (SEU-PAINEL)
# e o --check reprova. Passe --domain painel-<slug>.seudominio.com.
if [ "$TUDO" = "1" ] && [ -z "$DOMAIN" ]; then
  echo "❌ --tudo precisa de --domain (ex.: --domain painel-novaloja.seudominio.com)"; exit 1
fi

# EVO: identificador da rede (tenant) e número da unidade (branch). O robô loga no
# EVO pelo NAVEGADOR e lê a grade/faltantes/suspensões nesses caminhos — que embutem
# o tenant e o branch. Sem passar, cai no padrão da unidade ORIGINAL (slimfit/15) e a
# franquia lê os dados errados. Avisamos alto se ficar no default.
[ -n "$EVO_TENANT" ] || EVO_TENANT="slimfit"
[ -n "$EVO_BRANCH" ] || EVO_BRANCH="15"
if [ "$FITILY" != "1" ] && [ "$EVO_TENANT" = "slimfit" ] && [ "$EVO_BRANCH" = "15" ]; then
  echo "⚠️  --evo-tenant/--evo-branch no PADRÃO (slimfit/15 = Setor Bueno)."
  echo "    Se esta NÃO é a unidade original, passe os corretos, ex.: --evo-tenant slimfitlagosul --evo-branch 22"
  echo "    (você acha os dois na URL do EVO da unidade: .../app/<tenant>/<branch>/...)"
fi

# ---- caminhos -------------------------------------------------------------
EXP_DIR="$(cd "$(dirname "$0")" && pwd)"     # .../Experimental
REPO_DIR="$(cd "$EXP_DIR/.." && pwd)"        # raiz do repositório
CHATBOT_DIR="$REPO_DIR/ChatBot"

# ---- auto-atualização do Git (pega as correções mais recentes) ------------
# Numa loja NOVA a gente quer instalar já com o código mais atual do GitHub.
# Fazemos um "git pull --ff-only" ANTES de preparar. Best-effort: se não der
# (offline, árvore suja, sem upstream), avisa e SEGUE com o que já está clonado
# — nunca trava a instalação. Se o PRÓPRIO script mudou no pull, reexecuta com a
# versão nova (o SETUP_JA_ATUALIZOU evita repetir o pull no reexec).
# Desligue com --no-git-pull se quiser instalar exatamente o que está clonado.
if [ "$AUTO_PULL" = "1" ] && [ "${SETUP_JA_ATUALIZOU:-}" != "1" ] \
   && command -v git >/dev/null 2>&1 \
   && git -C "$REPO_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  RAMO="$(git -C "$REPO_DIR" rev-parse --abbrev-ref HEAD 2>/dev/null || echo '')"
  echo "🔄 Atualizando o código do Git (ramo: ${RAMO:-?})…"
  ANTES="$(git -C "$REPO_DIR" rev-parse HEAD 2>/dev/null || echo x)"
  if git -C "$REPO_DIR" pull --ff-only >/dev/null 2>&1; then
    DEPOIS="$(git -C "$REPO_DIR" rev-parse HEAD 2>/dev/null || echo y)"
    if [ "$ANTES" != "$DEPOIS" ]; then
      echo "   ✔ código atualizado — reexecutando com a versão nova…"
      exec env SETUP_JA_ATUALIZOU=1 bash "$0" ${ORIG_ARGS[@]+"${ORIG_ARGS[@]}"}
    fi
    echo "   ✔ já estava na versão mais recente."
  else
    echo "   ⚠️  não consegui atualizar sozinho (offline, árvore suja ou sem upstream)."
    echo "       Seguindo com o código já clonado. Para atualizar à mão:"
    echo "       git -C \"$REPO_DIR\" pull --ff-only"
  fi
fi
# ---- segredos por arquivo (--segredos) --------------------------------------
# Usado pelo painel "Nova loja": os segredos chegam num arquivo (modo 600), um por
# linha NOME=<base64>, em vez de irem na linha de comando (que aparece no "ps").
# Só os nomes conhecidos são aceitos; o valor nunca é executado. Lido DEPOIS da
# auto-atualização (o reexec precisa do arquivo) e apagado logo em seguida.
if [ -n "$SEGREDOS_ARQ" ]; then
  [ -f "$SEGREDOS_ARQ" ] || { echo "❌ --segredos: arquivo não encontrado"; exit 1; }
  while IFS= read -r _l || [ -n "$_l" ]; do
    case "$_l" in *=*) ;; *) continue ;; esac
    _k="${_l%%=*}"; _v="${_l#*=}"   # corta só no 1º "=" (o base64 pode terminar em "=")
    _d="$(printf '%s' "$_v" | base64 -d 2>/dev/null)" || { echo "❌ --segredos: valor ilegível em $_k"; rm -f "$SEGREDOS_ARQ"; exit 1; }
    case "$_k" in
      EVO_DNS) EVO_DNS_IN="$_d" ;; EVO_TOKEN) EVO_TOKEN_IN="$_d" ;;
      EVO_EMAIL) EVO_EMAIL_IN="$_d" ;; EVO_PASSWORD) EVO_PASSWORD_IN="$_d" ;;
      EVO_ACTIVITY) EVO_ACTIVITY_IN="$_d" ;; EVO_SERVICE) EVO_SERVICE_IN="$_d" ;;
      EVO_ACTIVITY_ID) EVO_ACTIVITY_ID_IN="$_d" ;; EVO_SERVICE_ID) EVO_SERVICE_ID_IN="$_d" ;;
      ANTHROPIC_API_KEY) ANTHROPIC_IN="$_d" ;; GRUPO_EQUIPE) GRUPO_EQUIPE_IN="$_d" ;;
      PAINEL_SENHA) PAINEL_SENHA_IN="$_d" ;;
      CIRCUITO_SERVICO) CIRCUITO_SERVICO_IN="$_d" ;;
      FITILY_API_KEY) FITILY_KEY_IN="$_d"; FITILY=1 ;;
      *) echo "⚠️  --segredos: nome desconhecido ignorado ($_k)" ;;
    esac
  done < "$SEGREDOS_ARQ"
  rm -f "$SEGREDOS_ARQ"; unset _l _k _v _d
  echo "🔐 Segredos lidos do arquivo (e o arquivo foi apagado)."
fi

SOFIA_DIR="${SOFIA_DIR:-$HOME/sofia-data-$SLUG}"   # dados vivos, FORA do repo

# Formulário (roda no PRÓPRIO VPS, sob /agendamentoexperimental). PADRÃO: roda do
# PRÓPRIO repositório (Experimental/src/agendamento_evo) — o mesmo código do resto,
# atualizado pelo slimfit-atualizar (tem o Circuito Slim etc.). O repo separado
# antigo (sf-formularioexperimental) ficou para trás; só é usado se você passar
# FORM_DIR=<outra pasta> no ambiente. O painel serve a subpasta via Caddy (wire_caddy).
FORM_REPO_URL="${FORM_REPO_URL:-https://github.com/rrabadan86/sf-formularioexperimental.git}"
FORM_DIR="${FORM_DIR:-$EXP_DIR/src/agendamento_evo}"
FORM_PREFIX="/agendamentoexperimental"

P_PAINEL="${SLUG}-painel"
P_EXP="${SLUG}-exp"
P_SOFIA="${SLUG}-sofia"
P_FORM="${SLUG}-form"

echo "──────────────────────────────────────────────────────────"
echo "  Studio: ${STUDIO_NOME:-($SLUG)}"
echo "  Repo:      $REPO_DIR"
echo "  SOFIA_DIR: $SOFIA_DIR"
echo "  Painel:    porta $PAINEL_PORT"
echo "  Formulário:porta $FORM_PORT · $FORM_DIR (sob $FORM_PREFIX)"
if [ "$FITILY" = "1" ]; then echo "  Gestão:    Fitily (sem EVO)"; else echo "  EVO:       tenant=$EVO_TENANT · branch=$EVO_BRANCH"; fi
echo "  Processos: $P_PAINEL · $P_EXP · $P_SOFIA · $P_FORM"
echo "──────────────────────────────────────────────────────────"

# gera um segredo aleatório (openssl, senão node)
segredo() {
  if command -v openssl >/dev/null 2>&1; then openssl rand -hex 24
  else node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"; fi
}

# roda um comando como root (sudo se não for root já)
_sudo() { if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }

# ---- segredos via flag / perguntados (modo --tudo) --------------------------
# set_env CHAVE VALOR ARQUIVO → grava/atualiza a chave no .env (só se VALOR não vazio).
set_env() {
  local k="$1" v="$2" f="$3" esc
  [ -n "$v" ] || return 0
  [ -f "$f" ] || return 0
  # Valor com "#", "$", aspas duplas ou crase vai entre aspas simples: sem elas, quem
  # lê o .env corta a senha no "#" (o robô entrava no EVO com meia senha).
  case "$v" in *[#\$\"\`]*) case "$v" in *\'*) ;; *) v="'$v'" ;; esac ;; esac
  esc=$(printf '%s' "$v" | sed -e 's/[\\|&]/\\&/g')
  if grep -qE "^$k=" "$f"; then sed -i "s|^$k=.*|$k=$esc|" "$f"
  else printf '%s=%s\n' "$k" "$v" >> "$f"; fi
}

# Pergunta no terminal cada segredo ainda vazio (passo a passo do --tudo).
prompt_secrets() {
  echo "📝 Credenciais desta unidade — Enter deixa em branco (dá p/ preencher depois no painel):"
  if [ "$FITILY" = "1" ]; then
    [ -n "$FITILY_KEY_IN" ]   || { read -r -s -p "   FITILY_API_KEY (chave da API do Fitily, ffk_…): " FITILY_KEY_IN || true; echo; }
    [ -n "$ANTHROPIC_IN" ]    || { read -r -s -p "   ANTHROPIC_API_KEY (chave da IA da SoFIA): " ANTHROPIC_IN || true; echo; }
    [ -n "$GRUPO_EQUIPE_IN" ] || read -r  -p "   GRUPO_EQUIPE (nome EXATO do grupo da equipe no WhatsApp; Enter p/ depois): " GRUPO_EQUIPE_IN || true
    return 0
  fi
  [ -n "$EVO_DNS_IN" ]      || read -r  -p "   EVO_DNS (DNS da integração EVO): " EVO_DNS_IN || true
  [ -n "$EVO_TOKEN_IN" ]    || read -r  -p "   EVO_TOKEN (secret key da API EVO): " EVO_TOKEN_IN || true
  [ -n "$EVO_EMAIL_IN" ]    || read -r  -p "   EVO_EMAIL (login do robô no EVO): " EVO_EMAIL_IN || true
  [ -n "$EVO_PASSWORD_IN" ] || { read -r -s -p "   EVO_PASSWORD (senha do EVO): " EVO_PASSWORD_IN || true; echo; }
  [ -n "$EVO_ACTIVITY_IN" ] || read -r  -p "   EVO_ACTIVITY (atividade da experimental; Enter p/ achar depois com --evo-ids): " EVO_ACTIVITY_IN || true
  [ -n "$EVO_SERVICE_IN" ]  || read -r  -p "   EVO_SERVICE (serviço da experimental; Enter p/ depois): " EVO_SERVICE_IN || true
  [ -n "$ANTHROPIC_IN" ]    || { read -r -s -p "   ANTHROPIC_API_KEY (chave da IA da SoFIA): " ANTHROPIC_IN || true; echo; }
  [ -n "$GRUPO_EQUIPE_IN" ] || read -r  -p "   GRUPO_EQUIPE (nome EXATO do grupo da equipe no WhatsApp; Enter p/ depois): " GRUPO_EQUIPE_IN || true
}

# Grava os segredos recebidos (flag/perguntados) nos .env já criados.
aplicar_segredos() {
  set_env EVO_DNS           "$EVO_DNS_IN"      "$EXP_DIR/.env"
  set_env EVO_TOKEN         "$EVO_TOKEN_IN"    "$EXP_DIR/.env"
  set_env EVO_EMAIL         "$EVO_EMAIL_IN"    "$EXP_DIR/.env"
  set_env EVO_PASSWORD      "$EVO_PASSWORD_IN" "$EXP_DIR/.env"
  set_env EVO_ACTIVITY      "$EVO_ACTIVITY_IN" "$EXP_DIR/.env"
  set_env EVO_SERVICE       "$EVO_SERVICE_IN"  "$EXP_DIR/.env"
  set_env EVO_ACTIVITY_ID   "$EVO_ACTIVITY_ID_IN" "$EXP_DIR/.env"
  set_env EVO_SERVICE_ID    "$EVO_SERVICE_ID_IN"  "$EXP_DIR/.env"
  set_env GRUPO_EQUIPE      "$GRUPO_EQUIPE_IN" "$EXP_DIR/.env"
  set_env ANTHROPIC_API_KEY "$ANTHROPIC_IN"    "$CHATBOT_DIR/.env"
  set_env PAINEL_SENHA      "$PAINEL_SENHA_IN" "$EXP_DIR/.env"   # escolhida no assistente (troca a sugerida)
  set_env FITILY_API_KEY    "$FITILY_KEY_IN"   "$EXP_DIR/.env"
  # Loja nova no Fitily: já nasce virada (FIT-02), sem simulação de migração (não há EVO).
  # Só cria se ainda não existir — nunca desfaz uma escolha feita no painel.
  if [ "$FITILY" = "1" ] && [ ! -f "$EXP_DIR/data/fonte-gestao.json" ]; then
    mkdir -p "$EXP_DIR/data"
    printf '{\n  "sistema": "fitily",\n  "origens": { "sofia": "", "formulario": "", "express": "" },\n  "desde": "%s",\n  "novaLoja": true\n}\n' "$(TZ=America/Sao_Paulo date +%F)" > "$EXP_DIR/data/fonte-gestao.json"
    echo "🔄 Loja no Fitily: sistema de gestão já marcado (escolha as origens das leads no painel)."
  fi
  # Circuito Slim: o painel e o formulário leem o serviço deste arquivo (WhatsApp → Express)
  if printf '%s' "$CIRCUITO_SERVICO_IN" | grep -qE '^[0-9]{1,9}$'; then
    mkdir -p "$EXP_DIR/data" && printf '%s' "$CIRCUITO_SERVICO_IN" > "$EXP_DIR/data/circuito-servico.txt"
  fi
  if [ -n "$DOMAIN" ]; then
    set_env FORM_CLOUD_URL "https://$DOMAIN$FORM_PREFIX"                "$EXP_DIR/.env"
    set_env SOFIA_BOOK_URL "https://$DOMAIN$FORM_PREFIX/api/book-sofia" "$CHATBOT_DIR/.env"
  fi
}

# ---- --install-deps: instala os pré-requisitos do sistema (apt/Debian/Ubuntu) --
install_system_deps() {
  echo "🧰 Instalando pré-requisitos do sistema (Node, pm2, tsx, Chromium, Xvfb, Python)…"
  command -v apt-get >/dev/null 2>&1 || {
    echo "   ❌ apt-get não encontrado — este instalador cobre Debian/Ubuntu."
    echo "      Instale à mão: Node 20+, git, chromium, python3-venv, e 'npm i -g pm2 tsx'."
    return 1
  }
  _sudo apt-get update -y
  # Node 20 via NodeSource se faltar node ou for < 18
  local nodemaj=0
  command -v node >/dev/null 2>&1 && nodemaj="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  if [ "${nodemaj:-0}" -lt 18 ]; then
    echo "   ⬇️  instalando Node 20 (NodeSource)…"
    if [ "$(id -u)" -eq 0 ]; then
      curl -fsSL https://deb.nodesource.com/setup_20.x | bash - || echo "   ⚠️  NodeSource falhou; tentando o node do apt"
    else
      curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - || echo "   ⚠️  NodeSource falhou; tentando o node do apt"
    fi
    _sudo apt-get install -y nodejs || true
  fi
  _sudo apt-get install -y git python3 python3-venv python3-pip || true
  _sudo apt-get install -y ffmpeg || echo "   ⚠️  não instalei o ffmpeg — os áudios das professoras enviados pelo painel só vão como voz em .ogg (apt install -y ffmpeg)."
  # Xvfb (tela virtual): o EVO (Angular) é INSTÁVEL em headless puro; a configuração
  # validada roda o robô com tela virtual (HEADLESS=false + xvfb-run). Sem isso os
  # jobs diários do EVO (faltantes, suspensões, presença, renovação) podem falhar.
  _sudo apt-get install -y xvfb || echo "   ⚠️  não instalei o Xvfb — instale à mão: apt install -y xvfb (o robô precisa dele p/ ler o EVO)."
  # cron: agenda o backup diário dos dados (data/ → backups/*.tar.gz). Sem ele a
  # pasta data/ (edições do painel) fica sem cópia de segurança.
  _sudo apt-get install -y cron 2>/dev/null || true
  _sudo systemctl enable --now cron 2>/dev/null || _sudo service cron start 2>/dev/null || true
  # Chromium: nome do pacote varia entre distros
  _sudo apt-get install -y chromium-browser 2>/dev/null || _sudo apt-get install -y chromium || \
    echo "   ⚠️  não instalei o Chromium automaticamente — ajuste CHROMIUM_PATH no .env depois."
  # ferramentas globais do Node
  command -v pm2 >/dev/null 2>&1 || _sudo npm i -g pm2 || npm i -g pm2 || true
  command -v tsx >/dev/null 2>&1 || _sudo npm i -g tsx || npm i -g tsx || true
  echo "   ✔ pré-requisitos prontos (o que faltou aparece com ⚠️ acima)."
}

# ---- --domain: gera o bloco do Caddy e (best-effort) liga o HTTPS ------------
wire_caddy() {
  local dom="$1"
  local porta; porta="$(grep -E '^PAINEL_PORT=' "$EXP_DIR/.env" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '[:space:]')"
  [ -n "$porta" ] || porta="$PAINEL_PORT"
  [ -n "$porta" ] || porta=8080
  local snippet="$EXP_DIR/caddy-$SLUG.caddy"
  # Bloco com a SUBPASTA do formulário (handle_path, com X-Forwarded-Prefix p/ os
  # links absolutos) + o catch-all do painel. Assim o form e o painel dividem o
  # mesmo domínio: <dom>/agendamentoexperimental → form ; resto → painel.
  {
    printf '%s {\n' "$dom"
    printf '    encode zstd gzip\n'
    printf '    handle_path %s* {\n' "$FORM_PREFIX"
    printf '        reverse_proxy 127.0.0.1:%s {\n' "$FORM_PORT"
    printf '            header_up X-Forwarded-Prefix %s\n' "$FORM_PREFIX"
    printf '        }\n    }\n'
    printf '    handle {\n        reverse_proxy 127.0.0.1:%s\n    }\n' "$porta"
    printf '}\n'
  } > "$snippet"
  echo "📝 Bloco do Caddy (form na subpasta + painel) gerado em: $snippet"
  # Instala o Caddy se faltar (precisamos dele p/ o HTTPS do --domain — independe de --install-deps).
  if ! command -v caddy >/dev/null 2>&1; then
    echo "   ⬇️  instalando Caddy…"
    _sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl || true
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | _sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg 2>/dev/null || true
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | _sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null 2>&1 || true
    _sudo apt-get update -y || true; _sudo apt-get install -y caddy || true
  fi
  _sudo systemctl enable --now caddy >/dev/null 2>&1 || true   # garante o serviço no ar
  # Liga o bloco desta unidade no /etc/caddy/Caddyfile automaticamente:
  if [ -f /etc/caddy/Caddyfile ]; then
    if _sudo grep -qF "$dom" /etc/caddy/Caddyfile 2>/dev/null; then
      echo "   ✔ o domínio já está no /etc/caddy/Caddyfile — nada a fazer."
    elif _sudo grep -q "reverse_proxy" /etc/caddy/Caddyfile 2>/dev/null; then
      # Já há config real (outra unidade no mesmo VPS) → ACRESCENTA o bloco desta.
      { echo ""; echo "# --- $SLUG (SlimFit) ---"; cat "$snippet"; } | _sudo tee -a /etc/caddy/Caddyfile >/dev/null \
        && echo "   ✔ bloco acrescentado ao /etc/caddy/Caddyfile"
    else
      # Só há o EXEMPLO padrão do pacote (sem reverse_proxy) → SUBSTITUI pelo bloco desta unidade.
      { echo "# --- $SLUG (SlimFit) ---"; cat "$snippet"; } | _sudo tee /etc/caddy/Caddyfile >/dev/null \
        && echo "   ✔ /etc/caddy/Caddyfile (padrão) substituído pelo bloco do $SLUG"
    fi
    if _sudo systemctl reload caddy 2>/dev/null || _sudo systemctl restart caddy 2>/dev/null; then
      echo "   ✔ Caddy recarregado — o HTTPS de $dom sobe sozinho assim que o DNS apontar pra este VPS."
    else
      echo "   ⚠️  não consegui recarregar o Caddy — rode à mão: sudo systemctl reload caddy"
    fi
  else
    echo "   ⚠️  Caddy não instalou (/etc/caddy/Caddyfile ausente). Instale à mão e use o bloco: $snippet"
  fi
  local ip4; ip4="$(curl -s -4 --max-time 5 ifconfig.me 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"
  echo "   🌐 Aponte o DNS de $dom para o IP deste VPS: ${ip4:-(rode: curl -s -4 ifconfig.me)}"
}

# ---- --evo-ids: descobre os ids da aula experimental no EVO ------------------
run_evo_ids() {
  local pydir="$EXP_DIR/src/agendamento_evo"
  [ -f "$EXP_DIR/.env" ] || { echo "❌ $EXP_DIR/.env não existe — rode a preparação e preencha o EVO antes."; exit 1; }
  local pybin; pybin="$(grep -E '^PYTHON_BIN=' "$EXP_DIR/.env" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '[:space:]')"
  [ -n "$pybin" ] && [ -x "$pybin" ] || pybin="$pydir/.venv/bin/python"
  [ -x "$pybin" ] || pybin="python3"
  echo "🔎 Consultando o EVO (serviços de aula experimental)…"
  echo "   (usa EVO_DNS/EVO_TOKEN do .env — preencha antes de rodar isto)"
  echo "──────────────────────────────────────────────────────────"
  ( cd "$pydir" && "$pybin" run_agendamento.py services ) || {
    echo "──────────────────────────────────────────────────────────"
    echo "❌ Falhou. Confira EVO_DNS/EVO_TOKEN no $EXP_DIR/.env e tente de novo."
    exit 1
  }
  echo "──────────────────────────────────────────────────────────"
  echo "👉 Copie o id do serviço/atividade para EVO_SERVICE_ID / EVO_ACTIVITY_ID no .env"
  echo "   (ou use os nomes em EVO_SERVICE / EVO_ACTIVITY). Depois: --start"
}

# ---- --check: valida os .env preenchidos ANTES de subir os processos ---------
# Lê um valor do .env: envget CHAVE ARQUIVO → devolve o valor (tira aspas/espaços).
envget() {
  grep -E "^$1=" "$2" 2>/dev/null | head -1 | cut -d= -f2- \
    | sed 's/[[:space:]]*$//' | sed 's/^["'\'']//;s/["'\'']$//'
}
run_check() {
  local EENV="$EXP_DIR/.env" CENV="$CHATBOT_DIR/.env"
  local problemas=0 avisos=0
  echo "🔍 Validando a configuração desta unidade ($SLUG) antes de subir…"
  echo "──────────────────────────────────────────────────────────"

  # 1) os dois .env têm que existir
  [ -f "$EENV" ] || { echo "❌ falta $EENV — rode a preparação primeiro."; problemas=1; }
  [ -f "$CENV" ] || { echo "❌ falta $CENV — rode a preparação primeiro."; problemas=1; }
  if [ "$problemas" = "1" ]; then
    echo "──────────────────────────────────────────────────────────"
    echo "❌ Verificação abortada: crie os .env com a fase de preparação."
    exit 1
  fi

  # helper: exige valor não-vazio numa chave; $1=chave $2=arquivo $3=por quê
  req() {
    local v; v="$(envget "$1" "$2")"
    if [ -z "$v" ]; then echo "   ❌ $1 vazio — $3"; problemas=1
    else echo "   ✔ $1"; fi
  }
  # helper: valor não pode ser o placeholder $3
  naoplaceholder() {
    local v; v="$(envget "$1" "$2")"
    if echo "$v" | grep -qF "$3"; then echo "   ❌ $1 ainda é o exemplo ($3) — troque pelo valor real."; problemas=1
    elif [ -z "$v" ]; then echo "   ❌ $1 vazio."; problemas=1
    else echo "   ✔ $1"; fi
  }

  echo "▸ Experimental/.env — robô + painel + agendamento:"
  req PAINEL_SENHA          "$EENV" "sem senha do painel ninguém entra."
  req PAINEL_SESSAO_SEGREDO "$EENV" "sem ele as sessões de login não assinam."
  req SOFIA_DIR             "$EENV" "sem a pasta de dados o painel não lê as conversas."
  naoplaceholder FORM_CLOUD_URL "$EENV" "SEU-PAINEL"
  req FORM_SLOTS_TOKEN      "$EENV" "sem ele o robô não envia a grade ao formulário."
  req FORM_OUTBOX_TOKEN     "$EENV" "sem ele o robô não puxa agendamentos/confirmações do form."
  # Loja no Fitily (flag, chave no .env ou fonte-gestao.json): o EVO não é exigido.
  local fit=0
  if [ "$FITILY" = "1" ] || [ -n "$(envget FITILY_API_KEY "$EENV")" ]; then fit=1
  elif grep -qE '"sistema"[[:space:]]*:[[:space:]]*"fitily"' "$EXP_DIR/data/fonte-gestao.json" 2>/dev/null; then fit=1; fi
  if [ "$fit" = "1" ]; then
    echo "  · Fitily (sistema de gestão):"
    req FITILY_API_KEY      "$EENV" "sem a chave o robô não lê o Fitily e o formulário/SoFIA não marcam a experimental."
  else
  echo "  · EVO (API — agendar):"
  req EVO_DNS               "$EENV" "sem o DNS do EVO o agendamento não acha a unidade."
  req EVO_TOKEN             "$EENV" "sem o token o EVO recusa a API."
  req EVO_BRANCH_ID         "$EENV" "número da unidade no EVO."
  echo "  · EVO (navegador — ler grade/faltantes/suspensões):"
  req EVO_EMAIL             "$EENV" "sem login o robô não lê o EVO (jobs diários falham)."
  req EVO_PASSWORD          "$EENV" "sem senha o robô não loga no EVO."
  fi
  # Grupo da equipe: opcional (dá p/ pôr no painel), mas sem ele os alertas internos somem.
  local ge; ge="$(envget GRUPO_EQUIPE "$EENV")"
  if [ -z "$ge" ]; then echo "   ⚠️  GRUPO_EQUIPE vazio — os alertas internos (aniversário/ausentes/resumo) só saem com o nome EXATO do grupo (aqui ou no painel)."; avisos=1
  else echo "   ✔ GRUPO_EQUIPE"; fi

  echo "▸ ChatBot/.env — SoFIA (IA no WhatsApp):"
  # Chave da IA: opcional na instalação (decisão do dono, 26/11/2026) — dá para pôr depois no
  # painel (SoFIA → Configuração → Credenciais); até lá a SoFIA não responde.
  local ia; ia="$(envget ANTHROPIC_API_KEY "$CENV")"
  if [ -z "$ia" ]; then echo "   ⚠️  ANTHROPIC_API_KEY vazio — a SoFIA só responde depois que a chave for posta no painel (SoFIA → Configuração → Credenciais)."; avisos=1
  else echo "   ✔ ANTHROPIC_API_KEY"; fi
  req SOFIA_DIR             "$CENV" "a SoFIA grava as conversas aqui."
  req SOFIA_TOKEN           "$CENV" "sem ele o formulário recusa o agendamento da SoFIA."
  naoplaceholder SOFIA_BOOK_URL "$CENV" "SEU-PAINEL"

  # 2) consistências entre os dois arquivos
  echo "▸ Consistência entre os dois .env:"
  local sdE sdC; sdE="$(envget SOFIA_DIR "$EENV")"; sdC="$(envget SOFIA_DIR "$CENV")"
  if [ -n "$sdE" ] && [ "$sdE" = "$sdC" ]; then echo "   ✔ SOFIA_DIR igual nos dois (painel e SoFIA leem a mesma pasta)"
  else echo "   ❌ SOFIA_DIR DIFERE entre os .env — o painel e a SoFIA vão ler pastas diferentes."; echo "        Experimental=$sdE  ·  ChatBot=$sdC"; problemas=1; fi
  local ntE ntC; ntE="$(envget NTFY_TOPIC "$EENV")"; ntC="$(envget NTFY_TOPIC "$CENV")"
  if [ -n "$ntE" ] && [ "$ntE" = "$ntC" ]; then echo "   ✔ NTFY_TOPIC igual nos dois (alertas do robô e da SoFIA no mesmo canal)"
  elif [ -n "$ntE" ] || [ -n "$ntC" ]; then echo "   ⚠️  NTFY_TOPIC diferente entre os .env — a SoFIA e o robô alertam em canais separados."; avisos=1; fi
  # o form vê os dois pela mesma URL? (host do SOFIA_BOOK_URL deve bater com FORM_CLOUD_URL)
  local fcu sbu; fcu="$(envget FORM_CLOUD_URL "$EENV")"; sbu="$(envget SOFIA_BOOK_URL "$CENV")"
  if [ -n "$fcu" ] && [ -n "$sbu" ]; then
    local hf hs; hf="$(echo "$fcu" | sed -E 's#^https?://##;s#/.*##')"; hs="$(echo "$sbu" | sed -E 's#^https?://##;s#/.*##')"
    if [ "$hf" = "$hs" ]; then echo "   ✔ FORM_CLOUD_URL e SOFIA_BOOK_URL apontam para o mesmo formulário ($hf)"
    else echo "   ⚠️  FORM_CLOUD_URL ($hf) e SOFIA_BOOK_URL ($hs) apontam para formulários diferentes — confira."; avisos=1; fi
  fi

  # 3) EVO no padrão da unidade original? (lê os *_PATH do .env, não as flags)
  local exp; exp="$(envget EVO_EXPERIMENTAL_PATH "$EENV")"
  if [ "$fit" = "1" ]; then :
  elif echo "$exp" | grep -qE '/slimfit/15/'; then
    echo "▸ EVO desta unidade (caminhos do robô):"
    echo "   ⚠️  EVO_EXPERIMENTAL_PATH ainda aponta para slimfit/15 (Setor Bueno original)."
    echo "        Se esta NÃO é a unidade original, refaça a preparação com --evo-tenant/--evo-branch corretos."
    avisos=1
  else echo "▸ EVO desta unidade (caminhos do robô):"; echo "   ✔ caminhos do EVO fora do padrão original ($exp)"; fi

  # 4) SOFIA_DIR existe em disco?
  if [ -n "$sdE" ] && [ ! -d "$sdE" ]; then
    echo "   ⚠️  a pasta SOFIA_DIR ($sdE) ainda não existe em disco — será criada no --start."
    avisos=1
  fi

  # 5) tela virtual: o EVO é instável em headless puro
  echo "▸ Navegador do robô (ler o EVO):"
  local hl; hl="$(envget HEADLESS "$EENV")"
  if [ "$hl" = "true" ]; then
    echo "   ⚠️  HEADLESS=true — o EVO (Angular) é instável em headless puro; o recomendado é HEADLESS=false + Xvfb."
    avisos=1
  else echo "   ✔ HEADLESS=$hl (roda com tela virtual)"; fi
  if command -v xvfb-run >/dev/null 2>&1; then echo "   ✔ Xvfb instalado (scheduler-vps.sh usa xvfb-run)"
  else echo "   ⚠️  Xvfb não encontrado — instale: apt install -y xvfb (o robô lê o EVO com tela virtual)."; avisos=1; fi

  echo "──────────────────────────────────────────────────────────"
  if [ "$problemas" = "1" ]; then
    echo "❌ Verificação REPROVADA. Corrija os ❌ acima e rode --check de novo antes de --start."
    exit 1
  elif [ "$avisos" = "1" ]; then
    echo "🟡 Verificação passou com AVISOS (⚠️). Revise os pontos acima — pode subir se forem esperados:"
    echo "     bash setup-novo-studio.sh --slug $SLUG --start --domain painel-$SLUG.SEU-DOMINIO"
    exit 0
  else
    echo "✅ Tudo certo! Pode subir os processos:"
    echo "     bash setup-novo-studio.sh --slug $SLUG --start --domain painel-$SLUG.SEU-DOMINIO"
    exit 0
  fi
}

# --tudo: no modo "tudo de uma vez", pergunta os segredos LOGO (antes das instalações
# demoradas), pra você preencher e deixar o resto rodar sozinho.
if [ "$TUDO" = "1" ] && [ -z "$SEGREDOS_ARQ" ]; then prompt_secrets; fi   # com --segredos (painel) não pergunta nada

# ---- --install-deps: instala os pré-requisitos ANTES de qualquer fase --------
if [ "$INSTALL_DEPS" = "1" ]; then install_system_deps || true; fi

# ---- --evo-ids: fase isolada de descoberta dos ids do EVO --------------------
if [ "$EVO_IDS" = "1" ]; then run_evo_ids; exit 0; fi

# ---- --check: fase isolada de validação dos .env (antes do --start) ----------
if [ "$CHECK" = "1" ]; then run_check; exit 0; fi

# ==========================================================================
#  FASE --start: só liga os processos (assume .env já preenchidos)
# ==========================================================================
if [ "$START" = "1" ]; then
  command -v pm2 >/dev/null 2>&1 || { echo "❌ pm2 não encontrado. Instale: npm i -g pm2"; exit 1; }
  [ -f "$EXP_DIR/.env" ]     || { echo "❌ $EXP_DIR/.env não existe — rode a fase de preparação antes."; exit 1; }
  [ -f "$CHATBOT_DIR/.env" ] || { echo "❌ $CHATBOT_DIR/.env não existe — rode a fase de preparação antes."; exit 1; }

  echo "▶️  Subindo/reiniciando os processos no PM2…"
  # Painel (porta do .env; Caddy faz o HTTPS por cima)
  pm2 delete "$P_PAINEL" >/dev/null 2>&1 || true
  ( cd "$EXP_DIR" && pm2 start src/painel-mensagens.js --name "$P_PAINEL" --time )
  # Agendador do robô (confirmações, follow-ups, push_slots). Sobe pelo
  # wrapper scheduler-vps.sh, que embrulha o node em xvfb-run (tela virtual) —
  # o EVO (Angular) é instável em headless puro, então rodamos com HEADLESS=false.
  chmod +x "$EXP_DIR/scheduler-vps.sh" 2>/dev/null || true
  pm2 delete "$P_EXP" >/dev/null 2>&1 || true
  # --kill-timeout 15000: dá 15s para o robô fechar o WhatsApp (client.destroy)
  # ANTES do pm2 mandar SIGKILL. Sem isso (padrão 1,6s) o Chromium é morto no meio
  # do fechamento e a sessão do WhatsApp não é gravada → pede QR a cada restart.
  ( cd "$EXP_DIR" && pm2 start ./scheduler-vps.sh --name "$P_EXP" --interpreter bash --time --kill-timeout 15000 )
  # SoFIA (chatbot no WhatsApp) — roda o script "listener" do package.json (tsx)
  pm2 delete "$P_SOFIA" >/dev/null 2>&1 || true
  # SOF-21 / NOV-04: loja que usa a SoFIA de outra loja deste servidor — a SoFIA desta
  # pasta não sobe (duas conexões na mesma sessão desfazem o WhatsApp da outra loja).
  if [ "$(envget SOFIA_COMPARTILHADA "$CHATBOT_DIR/.env")" = "1" ]; then
    echo "   🤝 SoFIA compartilhada com outra loja deste servidor — não subo a SoFIA desta pasta."
  else
    ( cd "$CHATBOT_DIR" && pm2 start npm --name "$P_SOFIA" --time --kill-timeout 15000 -- run listener )
  fi

  # Formulário (gunicorn, sob /agendamentoexperimental). O .env dele é montado a
  # partir do Experimental/.env já preenchido (EVO + tokens) + ChatBot/.env
  # (SOFIA_TOKEN) — sem digitar o EVO duas vezes. Só cria se ainda não existir.
  if [ -d "$FORM_DIR" ] && [ -x "$FORM_DIR/.venv/bin/gunicorn" ]; then
    if [ ! -f "$FORM_DIR/.env" ]; then
      echo "📝 Criando o .env do formulário ($FORM_DIR/.env) a partir do Experimental/.env…"
      {
        echo "# ===== Formulário — gerado pelo setup a partir do Experimental/.env ====="
        echo "EVO_BASE_URL=$(envget EVO_BASE_URL "$EXP_DIR/.env")"
        echo "EVO_DNS=$(envget EVO_DNS "$EXP_DIR/.env")"
        echo "EVO_TOKEN=$(envget EVO_TOKEN "$EXP_DIR/.env")"
        echo "EVO_BRANCH_ID=$(envget EVO_BRANCH_ID "$EXP_DIR/.env")"
        echo "EVO_ACTIVITY=$(envget EVO_ACTIVITY "$EXP_DIR/.env")"
        echo "EVO_SERVICE=$(envget EVO_SERVICE "$EXP_DIR/.env")"
        echo "EVO_ACTIVITY_ID=$(envget EVO_ACTIVITY_ID "$EXP_DIR/.env")"
        echo "EVO_SERVICE_ID=$(envget EVO_SERVICE_ID "$EXP_DIR/.env")"
        echo "FORM_SLOTS_TOKEN=$(envget FORM_SLOTS_TOKEN "$EXP_DIR/.env")"
        echo "FORM_OUTBOX_TOKEN=$(envget FORM_OUTBOX_TOKEN "$EXP_DIR/.env")"
        echo "SOFIA_TOKEN=$(envget SOFIA_TOKEN "$CHATBOT_DIR/.env")"
        echo "FORM_URL_PREFIX=$FORM_PREFIX"
        echo "FORM_UNIDADE=$(envget STUDIO_NOME "$EXP_DIR/.env")"
        echo "ZEE_STUDIO_PHONE=$(envget ZEE_STUDIO_PHONE "$EXP_DIR/.env")"
        # O formulário fica numa pasta própria (FORM_DIR), separada do painel. Apontar
        # o limite de experimentais para o arquivo que o PAINEL grava faz o controle
        # "Máx. experimentais por turma" (SoFIA → Configuração) valer no agendamento,
        # sem reiniciar. (0 = sem limite.)
        echo "SOFIA_EXP_LIMITE_FILE=$EXP_DIR/data/sofia-exp-limite.txt"
        [ -n "$DOMAIN" ] && echo "PAINEL_URL=https://$DOMAIN"
        echo "# Identidade da landing (preencha p/ a página não cair no Setor Bueno):"
        echo "# FORM_ENDERECO="
        echo "# FORM_MAPS_URL="
        echo "# FORM_WHATSAPP="
      } > "$FORM_DIR/.env"
      chmod 600 "$FORM_DIR/.env" 2>/dev/null || true
      echo "   ✔ .env do form criado (confira FORM_ENDERECO/FORM_MAPS_URL/FORM_WHATSAPP na landing)."
    else
      echo "⏭️  $FORM_DIR/.env já existe — mantido."
    fi
    pm2 delete "$P_FORM" >/dev/null 2>&1 || true
    # --interpreter: o gunicorn é um script PYTHON sem extensão. Sem apontar o
    # interpretador, pm2 novo (Node recente) tenta rodá-lo como módulo Node e quebra
    # com "SyntaxError: Unexpected identifier 'gunicorn'". Forçamos o python do venv.
    ( cd "$FORM_DIR" && pm2 start .venv/bin/gunicorn --name "$P_FORM" \
        --interpreter "$FORM_DIR/.venv/bin/python" --time -- \
        formulario_web.app:app --workers 1 --threads 8 --timeout 120 --bind "127.0.0.1:$FORM_PORT" )
    # Se veio --domain, aponta o robô e a SoFIA para a subpasta (fecha a automação).
    if [ -n "$DOMAIN" ]; then
      FURL="https://$DOMAIN$FORM_PREFIX"
      sed -i "s#^FORM_CLOUD_URL=.*#FORM_CLOUD_URL=$FURL#" "$EXP_DIR/.env" 2>/dev/null || true
      sed -i "s#^SOFIA_BOOK_URL=.*#SOFIA_BOOK_URL=$FURL/api/book-sofia#" "$CHATBOT_DIR/.env" 2>/dev/null || true
      echo "   ✔ FORM_CLOUD_URL/SOFIA_BOOK_URL apontados para $FURL"
    fi
  else
    echo "   ⚠️  formulário não instalado ($FORM_DIR sem venv/gunicorn) — rode a preparação de novo ou a Fase 5 à mão."
  fi

  pm2 save
  # Sem isto, quando o servidor reinicia nada volta (Asa Norte, 29/12/2026) — DEP-10.
  node "$REPO_DIR/scripts/inicio-automatico.js" || echo "   ⚠️  início automático não ligado — rode: pm2 startup  e depois: pm2 save"

  # ── Atalhos do servidor: slimfit-atualizar e slimfit-sofia (um por servidor) ──
  # Sem eles a loja nova não tinha o comando de atualizar (Sorocaba, 26/11/2026).
  [ -e /usr/local/bin/slimfit-atualizar ] || node "$REPO_DIR/scripts/atualizar.js" --instalar >/dev/null 2>&1 \
    && echo "   ✔ atalho slimfit-atualizar pronto" || echo "   ⚠️  não consegui criar o atalho (rode: node $REPO_DIR/scripts/atualizar.js --instalar)"
  [ -e /usr/local/bin/slimfit-sofia ] || node "$REPO_DIR/scripts/sofia.js" --instalar >/dev/null 2>&1 || true

  # ── Logs do PM2 com tamanho limitado (pm2-logrotate) ──────────────────────
  # Sem isso os logs crescem para sempre (meses de histórico). Um por servidor:
  # se já estiver instalado (ex.: 2ª loja no mesmo VPS), só reaplica os limites.
  if ! pm2 describe pm2-logrotate >/dev/null 2>&1; then
    pm2 install pm2-logrotate >/dev/null 2>&1 && echo "   ✔ pm2-logrotate instalado" || echo "   ⚠️  não consegui instalar o pm2-logrotate (rode: pm2 install pm2-logrotate)"
  fi
  pm2 set pm2-logrotate:max_size 20M >/dev/null 2>&1 || true
  pm2 set pm2-logrotate:retain 10 >/dev/null 2>&1 || true
  pm2 set pm2-logrotate:compress true >/dev/null 2>&1 || true

  # ── Backup diário dos dados (cron) ─────────────────────────────────────────
  # A pasta data/ (edições do painel: mensagens, horários, fotos, config) só existe
  # nesta VPS e NÃO vai para o Git. Agenda um backup diário (03:10) que compacta
  # data/ em backups/*.tar.gz (mantém as últimas BACKUP_MANTER cópias). É idempotente
  # e POR UNIDADE (marca "# sf-backup:<slug>"), então duas lojas no mesmo VPS convivem.
  if command -v crontab >/dev/null 2>&1; then
    mkdir -p "$EXP_DIR/logs"
    NODE_BIN="$(command -v node || echo /usr/bin/node)"
    MARCA="# sf-backup:$SLUG"
    if crontab -l 2>/dev/null | grep -Fq "$MARCA"; then
      echo "   ✔ cron de backup já configurado para '$SLUG'."
    else
      LINHA="10 3 * * * cd $EXP_DIR && $NODE_BIN src/backup-dados.js >> $EXP_DIR/logs/backup.log 2>&1 $MARCA"
      if ( crontab -l 2>/dev/null; echo "$LINHA" ) | crontab -; then
        echo "   ✔ backup diário dos dados agendado (03:10) no cron."
      else
        echo "   ⚠️  não consegui agendar o cron do backup — agende à mão (ver runbook)."
      fi
    fi
    # Primeiro backup imediato (best-effort): a pasta backups/ já nasce com 1 cópia.
    ( cd "$EXP_DIR" && "$NODE_BIN" src/backup-dados.js >/dev/null 2>&1 ) && echo "   ✔ primeiro backup gerado em backups/." || true
  else
    echo "   ⚠️  crontab não encontrado — backup diário NÃO agendado. Instale o cron e agende: 10 3 * * * cd $EXP_DIR && node src/backup-dados.js >> logs/backup.log 2>&1"
  fi

  # HTTPS automático (best-effort) quando passaram --domain
  if [ -n "$DOMAIN" ]; then wire_caddy "$DOMAIN"; fi

  echo
  echo "✅ Processos no ar. Próximos passos:"
  echo "   • ⚠️  TEXTOS PADRÃO são da unidade original (Setor Bueno) — troque ANTES de divulgar:"
  echo "        1) roteiro + imagens da SoFIA (painel: SoFIA → Configuração)"
  echo "        2) mensagens do robô no WhatsApp — confirmação/follow-up (painel: WhatsApp → Configuração)"
  echo "        3) confirmação do formulário (ZEE_CONFIRM_TEMPLATE no .env do formulário no VPS)"
  echo "        Sem isso, a aluna recebe o endereço e os contatos do Setor Bueno."
  echo "   • Leia os QRs dos 2 WhatsApp:  pm2 logs $P_EXP   e   pm2 logs $P_SOFIA"
  [ -n "$DOMAIN" ] || echo "   • Configure o HTTPS: rode com --domain <subdominio> (gera + liga o Caddy)."
  echo "   • Backup diário dos dados já agendado (03:10) — confira em Saúde → Servidor."
  echo "   • Acompanhe os envios em tempo real no painel: WhatsApp → Log"
  echo "       (cada linha tem '+ ver tudo' para abrir a mensagem inteira que foi enviada)."
  exit 0
fi

# ==========================================================================
#  FASE de preparação: dependências + pastas + .env com segredos
# ==========================================================================

echo "🔎 Conferindo pré-requisitos…"
falta=0
for bin in node npm git; do
  command -v "$bin" >/dev/null 2>&1 || { echo "   ❌ falta: $bin"; falta=1; }
done
command -v pm2 >/dev/null 2>&1 || echo "   ⚠️  pm2 não instalado (instale depois: npm i -g pm2)"
command -v tsx >/dev/null 2>&1 || command -v npx >/dev/null 2>&1 || echo "   ⚠️  tsx/npx não encontrados (a SoFIA usa: npm i -g tsx)"
CHROMIUM="$(command -v chromium-browser || command -v chromium || command -v google-chrome || true)"
[ -n "$CHROMIUM" ] && echo "   ✔ Chromium: $CHROMIUM" || echo "   ⚠️  Chromium não encontrado (o WhatsApp precisa; ajuste CHROMIUM_PATH no .env)"
command -v xvfb-run >/dev/null 2>&1 && echo "   ✔ Xvfb (tela virtual p/ o EVO)" || echo "   ⚠️  Xvfb não encontrado — o robô lê o EVO com tela virtual (instale: apt install -y xvfb)"
[ "$falta" = "0" ] || { echo "Instale os itens marcados ❌ e rode de novo."; exit 1; }

echo "📁 Criando a pasta de dados vivos (fora do repo): $SOFIA_DIR"
mkdir -p "$SOFIA_DIR"

# Semente do conteúdo da SoFIA: os modelos (sofia-*.default.txt) vivem no repo
# (ChatBot/), mas o "semear" do painel/listener procura no SOFIA_DIR. Copiamos os
# .default para lá (sem sobrescrever) para uma unidade NOVA já subir com o
# roteiro-modelo, as mídias e a extração — com os marcadores [ENTRE COLCHETES]
# prontos para o franqueado preencher no painel.
_semeou=0
for _d in "$CHATBOT_DIR"/sofia-*.default.txt; do
  [ -e "$_d" ] || continue
  _dest="$SOFIA_DIR/$(basename "$_d")"
  if [ ! -e "$_dest" ]; then cp "$_d" "$_dest" && _semeou=$((_semeou+1)); fi
done
[ "$_semeou" -gt 0 ] && echo "   ✔ modelos da SoFIA copiados para o SOFIA_DIR ($_semeou) — o roteiro/mídias sobem prontos p/ editar."

# Automações de tag (gatilho → tag) e trocas de tag por presença: a unidade NOVA já
# sobe com o conjunto de tags/automações pronto (basta o franqueado criar as tags
# correspondentes no CRM e preencher os números de aviso no painel).
#  - sofia-regras.json vive no SOFIA_DIR e NÃO tem fallback .default no runtime, então
#    copiamos o modelo já com o nome final (sem sobrescrever).
if [ -e "$CHATBOT_DIR/sofia-regras.default.json" ] && [ ! -e "$SOFIA_DIR/sofia-regras.json" ]; then
  cp "$CHATBOT_DIR/sofia-regras.default.json" "$SOFIA_DIR/sofia-regras.json" \
    && echo "   ✔ automações de tag (sofia-regras.json) semeadas no SOFIA_DIR."
fi
#  - Alunas / Ex-alunas automáticas (SoFIA → Tags) LIGADA na loja nova: a 1ª leitura das
#    alunas ativas já cadastra as alunas nos Contatos com "0. Aluna" (TAG-04; decisão do
#    dono, 30/11/2026). Loja que já existia não é tocada (só cria se o arquivo não existe).
if [ ! -e "$EXP_DIR/data/auto-tag-alunas.json" ]; then
  mkdir -p "$EXP_DIR/data"
  printf '%s' '{"on":true,"tagAluna":"0. Aluna","tagExAluna":"0. Ex Aluna"}' > "$EXP_DIR/data/auto-tag-alunas.json" \
    && echo "   ✔ alunas/ex-alunas automáticas ligadas (0. Aluna / 0. Ex Aluna)."
fi
#  - comparecimento.json vive em Experimental/data/ (fora do versionamento).
if [ -e "$CHATBOT_DIR/comparecimento.default.json" ] && [ ! -e "$EXP_DIR/data/comparecimento.json" ]; then
  mkdir -p "$EXP_DIR/data"
  cp "$CHATBOT_DIR/comparecimento.default.json" "$EXP_DIR/data/comparecimento.json" \
    && echo "   ✔ trocas de tag por presença (comparecimento.json) semeadas em data/."
fi

echo "📦 Instalando dependências (Experimental)…"
( cd "$EXP_DIR" && npm install --no-audit --no-fund )
echo "📦 Instalando dependências (ChatBot)…"
( cd "$CHATBOT_DIR" && npm install --no-audit --no-fund )

# Dependências Python (agendamento no EVO / push_slots — precisa do 'requests').
# Usa um venv isolado para não esbarrar no "externally-managed-environment" das
# distros novas. O PYTHON_BIN do .env aponta para esse venv.
PY_DIR="$EXP_DIR/src/agendamento_evo"
PYBIN="python3"
if command -v python3 >/dev/null 2>&1 && [ -f "$PY_DIR/requirements.txt" ]; then
  echo "🐍 Instalando dependências Python (agendamento) num venv…"
  if python3 -m venv "$PY_DIR/.venv" 2>/dev/null && [ -x "$PY_DIR/.venv/bin/pip" ]; then
    "$PY_DIR/.venv/bin/pip" install -q --upgrade pip >/dev/null 2>&1 || true
    if "$PY_DIR/.venv/bin/pip" install -q -r "$PY_DIR/requirements.txt"; then
      PYBIN="$PY_DIR/.venv/bin/python"
    else
      echo "   ⚠️  falha ao instalar deps Python — rode à mão: $PY_DIR/.venv/bin/pip install -r $PY_DIR/requirements.txt"
    fi
  else
    echo "   ⚠️  não consegui criar o venv (instale 'python3-venv'). O agendamento (push_slots) precisa do pacote 'requests'."
  fi
else
  echo "   ⚠️  python3 não encontrado — o agendamento (push_slots) não vai rodar."
fi

# ---- Formulário — venv (o .env é montado no --start) ----
# Padrão: o form é o do PRÓPRIO repo (FORM_DIR = $PY_DIR), cujo venv (com gunicorn,
# que está no requirements.txt) acabou de ser montado acima — nada a clonar.
if [ "$FORM_DIR" = "$PY_DIR" ]; then
  if [ -x "$PY_DIR/.venv/bin/gunicorn" ]; then
    echo "✅ Formulário: roda do próprio repositório ($PY_DIR) — venv pronto."
  else
    echo "🐍 Formulário: instalando o gunicorn no venv do repositório…"
    "$PY_DIR/.venv/bin/pip" install -q gunicorn >/dev/null 2>&1 || echo "   ⚠️  não instalei o gunicorn — rode: $PY_DIR/.venv/bin/pip install gunicorn"
  fi
# ---- (legado) Formulário em repo separado — clona + venv ----
# O form roda no PRÓPRIO VPS sob /agendamentoexperimental (ver Fase 5 do /implantacao).
# Aqui só clonamos e preparamos o venv; o .env dele é gerado no --start a partir do
# Experimental/.env já preenchido (evita digitar o EVO duas vezes).
elif command -v git >/dev/null 2>&1; then
  if [ -d "$FORM_DIR/.git" ]; then
    echo "⏭️  Formulário já clonado em $FORM_DIR — atualizando (git pull)…"
    ( cd "$FORM_DIR" && git pull --ff-only >/dev/null 2>&1 ) || echo "   ⚠️  não atualizei o form (siga com o que está)."
  else
    echo "📥 Clonando o formulário em $FORM_DIR…"
    git clone --depth 1 "$FORM_REPO_URL" "$FORM_DIR" || echo "   ⚠️  falha ao clonar o form ($FORM_REPO_URL) — clone à mão (Fase 5)."
  fi
  if [ -f "$FORM_DIR/requirements.txt" ] && command -v python3 >/dev/null 2>&1; then
    echo "🐍 Instalando dependências do formulário (venv)…"
    if python3 -m venv "$FORM_DIR/.venv" 2>/dev/null && [ -x "$FORM_DIR/.venv/bin/pip" ]; then
      "$FORM_DIR/.venv/bin/pip" install -q --upgrade pip >/dev/null 2>&1 || true
      "$FORM_DIR/.venv/bin/pip" install -q -r "$FORM_DIR/requirements.txt" \
        || echo "   ⚠️  falha nas deps do form — rode à mão: $FORM_DIR/.venv/bin/pip install -r $FORM_DIR/requirements.txt"
      "$FORM_DIR/.venv/bin/pip" install -q gunicorn >/dev/null 2>&1 || true
    else
      echo "   ⚠️  não consegui criar o venv do form (instale 'python3-venv')."
    fi
  fi
else
  echo "   ⚠️  git não encontrado — não clonei o formulário (faça a Fase 5 à mão)."
fi

# gera segredos uma vez só (reaproveitados nos dois .env quando fizer sentido)
SEG_PAINEL="$(segredo)"
TOK_FORM="$(segredo)"
TOK_OUTBOX="$(segredo)"
TOK_SOFIA="$(segredo)"
SENHA_SUGERIDA="$(segredo | cut -c1-16)"
# Tópico ntfy ÚNICO desta unidade — o MESMO no robô e na SoFIA (senão a SoFIA não
# alerta quando a sessão dela cai/trava). Gerado uma vez e usado nos dois .env.
NTFY_TOPIC_VAL="slimfit-alertas-$SLUG-$(segredo | cut -c1-6)"

# ---- Experimental/.env ----------------------------------------------------
if [ -f "$EXP_DIR/.env" ]; then
  echo "⏭️  $EXP_DIR/.env já existe — mantido como está (não sobrescrevo)."
else
  echo "📝 Criando $EXP_DIR/.env"
  cat > "$EXP_DIR/.env" <<EOF
# ===== Identidade =====
STUDIO_NOME=${STUDIO_NOME:-Studio SlimFit $SLUG}
# Apelido usado nos nomes dos processos PM2 ($SLUG-exp/$SLUG-painel/$SLUG-sofia).
# O painel usa isto p/ reiniciar/consultar o robô e a SoFIA DESTA unidade.
PM2_SLUG=$SLUG
# Envios que ESTA unidade NÃO usa (o robô não agenda; o painel mostra "desativado").
# Chaves: presentes, circuito_convocacao, circuito_lembrete (ou "circuito" = os dois),
#         inadimplentes, free_antecedencia (desmarcação dos planos FREE por antecedência).
# Ex.: JOBS_OFF=presentes,circuito_convocacao,circuito_lembrete
JOBS_OFF=
# Dias ANTES do vencimento para avisar a renovação (padrão 7; ex.: 30):
# RENOVACAO_DIAS_ANTES=7

# ===== Painel (HTTP interno; o HTTPS é do Caddy) =====
PAINEL_PORT=$PAINEL_PORT
PAINEL_HOST=127.0.0.1
PAINEL_USER=admin
PAINEL_SENHA=$SENHA_SUGERIDA
PAINEL_SESSAO_SEGREDO=$SEG_PAINEL
# Visual com o menu à esquerda (PAI-15). Apague a linha e reinicie o painel para voltar ao menu de abas:
PAINEL_MENU_LATERAL=1
# Duração da sessão de login, em dias (padrão 30):
# PAINEL_SESSAO_DIAS=30

# ===== Login com Google (opcional) — só ativa se preencher os DOIS =====
# Crie no Google Cloud (OAuth) e libere o domínio do painel. Só entram os
# e-mails já cadastrados em Perfis (o admin usa PAINEL_ADMIN_EMAIL abaixo).
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
# E-mail Google do admin do sistema (entra pelo Google como admin):
# PAINEL_ADMIN_EMAIL=

# ===== Onde vivem os dados da SoFIA (prompt/estado/pontes) =====
SOFIA_DIR=$SOFIA_DIR

# ===== Formulário (no próprio VPS, sob /agendamentoexperimental) desta unidade =====
# O formulário roda neste VPS (ver Fase 5 do /implantacao) e é servido sob a
# subpasta /agendamentoexperimental do domínio do painel. Troque SEU-PAINEL pelo
# domínio do painel desta unidade (o mesmo do --domain).
FORM_CLOUD_URL=https://SEU-PAINEL/agendamentoexperimental
# DUAS lojas no MESMO VPS? Escalone o minuto do envio da grade p/ não estourarem
# juntas o limite de 40 req/min do EVO. Ex.: loja 1 = 0, loja 2 = 15 (NÃO 30: o envio é no minuto
# e 30 min depois, então 0 e 30 caem juntos em :00/:30). (Só 1 loja: deixe 0.)
# FORM_SLOTS_MINUTO=0
# Token que o robô ENVIA a grade ao formulário (mesmo valor no form: FORM_SLOTS_TOKEN):
FORM_SLOTS_TOKEN=$TOK_FORM
# Token que o robô PUXA agendamentos/confirmações/indicadores do formulário
# (mesmo valor no form: FORM_OUTBOX_TOKEN) — SEM ele o form recusa (403) e nada volta:
FORM_OUTBOX_TOKEN=$TOK_OUTBOX

# ===== EVO (API W12 — usado pela SoFIA/formulário p/ AGENDAR) — [POR STUDIO] =====
EVO_BASE_URL=https://evo-integracao-api.w12app.com.br
EVO_DNS=
EVO_TOKEN=
EVO_BRANCH_ID=$EVO_BRANCH
EVO_ACTIVITY=
EVO_SERVICE=
# (ou por id) EVO_ACTIVITY_ID= / EVO_SERVICE_ID=

# ===== EVO (robô — login pelo NAVEGADOR p/ LER grade/faltantes/etc.) — [POR STUDIO] =====
# Sem EVO_EMAIL/EVO_PASSWORD o robô NÃO loga no EVO e os jobs diários (ausentes,
# renovação, presença, resumos) falham. Os caminhos abaixo já vêm montados com o
# tenant "$EVO_TENANT" e a unidade "$EVO_BRANCH" (das flags --evo-tenant/--evo-branch).
EVO_URL=https://$EVO_TENANT.w12app.com.br
EVO_EMAIL=
EVO_PASSWORD=
# 2FA do EVO (se a unidade tiver autenticador ligado): cole aqui o SEGREDO do
# autenticador (base32) que o robô usa p/ gerar o código sozinho nos jobs. Sem 2FA,
# deixe vazio. Também dá p/ digitar o código pelo painel (Saúde) — ver Fase 2.5.
EVO_TOTP_SECRET=
EVO_LOGIN_PATH="#/acesso/$EVO_TENANT/autenticacao"
EVO_EXPERIMENTAL_PATH="#/app/$EVO_TENANT/$EVO_BRANCH/gerencial/aula-experimental"
EVO_SUSPENSOES_HASH="#/app/$EVO_TENANT/$EVO_BRANCH/gerencial/suspensoes"
EVO_FALTANTES_HASH="#/app/$EVO_TENANT/$EVO_BRANCH/evo3/-CRM-Faltantes-Faltantes"

# ===== Grupos do WhatsApp (alertas internos da equipe) — [POR STUDIO] =====
# Nome EXATO do grupo no WhatsApp da unidade. Sem isto, os jobs de grupo
# (aniversário, ausentes, resumo do dia, circuito) procuram um grupo com o nome
# padrão e NÃO acham → os alertas internos não saem. Também dá para definir/mudar
# depois no painel (WhatsApp → Configuração → "Grupos do WhatsApp").
GRUPO_EQUIPE=
CIRCUITO_GRUPO=

# ===== Áudio de confirmação por professora (opcional) =====
# JSON professora(minúsculo, como no EVO) → arquivo em audios/. Ex.:
# AUDIO_MAP={"marina":"marina.ogg","paula":"paula.ogg"}
# AUDIO_MAP=

# ===== Alerta ao Studio (turma lotada) =====
ZEE_STUDIO_PHONE=

# ===== Vigia externo (watchdog) — processos DESTA unidade (nomes já corretos) =====
WATCHDOG_PROCS=$P_EXP,$P_PAINEL,$P_SOFIA,$P_FORM

# ===== Planilha de aniversários (opcional) — [POR STUDIO se for usar] =====
# GOOGLE_SA_KEY=$EXP_DIR/service-account.json
# SHEETS_ID=
# SHEETS_ABA=Aniversarios

# ===== WhatsApp / navegador =====
CHROMIUM_PATH=${CHROMIUM:-/usr/bin/chromium-browser}
# HEADLESS=false: o robô lê o EVO (Angular) com TELA VIRTUAL (Xvfb) — o wrapper
# scheduler-vps.sh já embrulha em xvfb-run. Headless puro é instável no EVO e os
# jobs diários podem falhar. Só mude para true se souber o que está fazendo.
HEADLESS=false
# WhatsApp roda bem headless (não precisa de tela) — deixe true p/ economizar.
WA_HEADLESS=true

# ===== Alertas (ntfy) — tópico secreto só desta unidade =====
NTFY_TOPIC=$NTFY_TOPIC_VAL
NTFY_URL=https://ntfy.sh

# ===== Python (venv do agendamento) =====
PYTHON_BIN=$PYBIN
EOF
fi

# ---- ChatBot/.env ---------------------------------------------------------
if [ -f "$CHATBOT_DIR/.env" ]; then
  echo "⏭️  $CHATBOT_DIR/.env já existe — mantido como está (não sobrescrevo)."
else
  echo "📝 Criando $CHATBOT_DIR/.env"
  cat > "$CHATBOT_DIR/.env" <<EOF
# ===== IA (Anthropic) — [POR STUDIO ou sua chave com controle de custo] =====
ANTHROPIC_API_KEY=

# ===== Mesma pasta de dados do painel (TEM que bater) =====
SOFIA_DIR=$SOFIA_DIR

# ===== Formulário desta unidade (a SoFIA agenda por aqui) =====
SOFIA_BOOK_URL=https://SEU-PAINEL/agendamentoexperimental/api/book-sofia
# Token que a SoFIA envia ao formulário (o MESMO valor no formulário):
SOFIA_TOKEN=$TOK_SOFIA

# ===== Alertas (ntfy) — MESMO tópico do robô, p/ a SoFIA avisar QR/queda/travamento =====
NTFY_TOPIC=$NTFY_TOPIC_VAL
NTFY_URL=https://ntfy.sh

# ===== Grade da SoFIA — RESERVA opcional (a grade vem do EVO automaticamente) =====
# A SoFIA descobre os horários da experimental DIRETO DO EVO (feed do formulário): cada
# unidade usa a SUA grade real, sem configurar nada e sempre em sincronia. Esta variável
# é só uma RESERVA, usada se o EVO não responder naquele instante. Pode deixar em branco.
# Se quiser uma reserva desta unidade (JSON: 0=domingo … 6=sábado):
# Ex.: SOFIA_GRADE={"1":["07:00","08:15"],"6":["08:30","09:45"]}
# SOFIA_GRADE=

# ===== Transcrição de áudio (opcional) — CONFIGURE PELO PAINEL =====
# Provedor (OpenAI/Groq), chave e liga/desliga ficam em SoFIA → Configuração →
# Credenciais da unidade → Transcrição. Ao escolher o provedor, o painel grava
# a chave + a TRANSCRICAO_URL + o TRANSCRICAO_MODELO certos aqui sozinho. Não
# precisa editar estas linhas à mão (Groq costuma sair de graça; OpenAI é paga).
# TRANSCRICAO_API_KEY=
# TRANSCRICAO_URL=
# TRANSCRICAO_MODELO=

# ===== WhatsApp / navegador da SoFIA =====
# USA O CHROMIUM DO SISTEMA. O empacotado do puppeteer (~/.cache/puppeteer) quebra
# por falta de libs (ex.: libnspr4.so → "Code: 127") e a SoFIA fica em loop de
# reconexão. Aponte para o mesmo Chromium do robô.
CHROMIUM_PATH=${CHROMIUM:-/usr/bin/chromium-browser}
WA_HEADLESS=true

# ===== CRM de contatos (tags de aluna) — arquivo do painel (Experimental/data) =====
# Sem isto a SoFIA avisa "contatos.json NÃO ENCONTRADO" e as tags não funcionam.
CONTATOS_FILE=$EXP_DIR/data/contatos.json
EOF
fi

# aplica os segredos recebidos por flag / perguntados (--tudo) nos .env recém-criados
aplicar_segredos

# --tudo: emenda --check e --start no MESMO comando (sem abrir o nano).
if [ "$TUDO" = "1" ]; then
  echo
  echo "▶️  --tudo: validando a configuração e subindo tudo…"
  # Repassa tenant/branch: sem eles o 2º passo cai no padrão (slimfit/15) e mostra um
  # aviso enganoso de "unidade original" (os .env já estão com os caminhos certos).
  if [ "$FITILY" = "1" ]; then MODO_ARGS=(--fitily); else MODO_ARGS=(--evo-tenant "$EVO_TENANT" --evo-branch "$EVO_BRANCH"); fi
  env SETUP_JA_ATUALIZOU=1 bash "$0" --slug "$SLUG" "${MODO_ARGS[@]}" --check || {
    echo "❌ Validação falhou — ajuste o que faltou e rode:"
    echo "     bash setup-novo-studio.sh --slug $SLUG ${MODO_ARGS[*]} --start --domain $DOMAIN"
    exit 1
  }
  exec env SETUP_JA_ATUALIZOU=1 bash "$0" --slug "$SLUG" --start "${MODO_ARGS[@]}" \
       --port "$PAINEL_PORT" --form-port "$FORM_PORT" ${DOMAIN:+--domain "$DOMAIN"}
fi

echo
echo "✅ Preparação concluída. AGORA edite os campos [POR STUDIO]:"
echo "   • $EXP_DIR/.env      → EVO_EMAIL + EVO_PASSWORD (login do robô no EVO — SEM eles os jobs diários falham),"
echo "                          EVO_DNS/EVO_TOKEN, EVO_ACTIVITY/SERVICE, FORM_CLOUD_URL, ZEE_STUDIO_PHONE"
echo "                          (confira EVO_URL e os *_PATH/*_HASH: tenant=$EVO_TENANT branch=$EVO_BRANCH),"
echo "                          GRUPO_EQUIPE (nome EXATO do grupo da equipe no WhatsApp — ou defina no painel)"
echo "   • $CHATBOT_DIR/.env  → ANTHROPIC_API_KEY, SOFIA_BOOK_URL"
echo "   • Confira que SOFIA_DIR é IGUAL nos dois arquivos."
echo "   • No .env do formulário ($FORM_DIR/.env, sob /agendamentoexperimental — o --start gera sozinho):"
echo "     use os MESMOS TRÊS tokens — FORM_SLOTS_TOKEN, FORM_OUTBOX_TOKEN e SOFIA_TOKEN"
echo "     (os valores gerados estão nos .env acima). Ver Fase 5 do /implantacao."
echo
echo "   💡 Caminho reverso (menos edição de .env): depois que o painel subir, dá para"
echo "      preencher pela tela — SoFIA → Configuração → 🔑 Credenciais da unidade (admin):"
echo "      EVO_EMAIL/EVO_PASSWORD (login do robô), ANTHROPIC_API_KEY e TRANSCRICAO_API_KEY,"
echo "      com botões de reiniciar. O que continua vindo do .env (estrutural): SOFIA_DIR,"
echo "      EVO_DNS/EVO_TOKEN, EVO_URL/*_PATH/*_HASH e os três tokens do formulário."
echo
if [ -n "$PAINEL_SENHA_IN" ]; then
  echo "   Senha do painel: a que você escolheu no assistente (usuário admin)."
else
  echo "   Segredos gerados (guarde a senha do painel):"
  echo "     PAINEL_SENHA (sugerida) = $SENHA_SUGERIDA"
fi
echo
echo "   Depois de preencher o EVO no .env, descubra os ids da aula (opcional):"
echo "     bash setup-novo-studio.sh --slug $SLUG --evo-ids"
echo
echo "   Confira se ficou tudo completo e coerente ANTES de subir:"
echo "     bash setup-novo-studio.sh --slug $SLUG --check"
echo
echo "   E para subir tudo (com HTTPS automático):"
echo "     bash setup-novo-studio.sh --slug $SLUG --start --domain painel-$SLUG.SEU-DOMINIO"
echo
echo "   ⚡ Atalho — fazer TUDO num comando só (sem editar .env à mão):"
echo "     bash setup-novo-studio.sh --tudo --slug $SLUG --studio \"${STUDIO_NOME:-Studio SlimFit $SLUG}\" \\"
echo "          --install-deps --evo-tenant $EVO_TENANT --evo-branch $EVO_BRANCH --port $PAINEL_PORT \\"
echo "          --domain painel-$SLUG.SEU-DOMINIO \\"
echo "          --evo-dns ... --evo-token ... --evo-email ... --evo-password ... --anthropic-key ..."
echo "     (Os segredos que você NÃO passar por flag, ele pergunta na hora.)"
