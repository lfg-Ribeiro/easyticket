# Backup diário do banco (Supabase) — configuração, download e restauração

O workflow [`.github/workflows/supabase-backup.yml`](../.github/workflows/supabase-backup.yml) faz,
todo dia às **03:17 (Brasília)** e sempre que você mandar rodar:

```
pg_dump  →  gzip  →  gpg (AES-256, senha simétrica)  →  artefato do GitHub Actions (30 dias)
```

- O arquivo sai **criptografado**: sem a senha (`BACKUP_PASSPHRASE`) ele não serve para nada.
- O job confere se o dump terminou inteiro (linha final do `pg_dump`) antes de criptografar e
  publica um resumo (tamanho, SHA-256, versão) na página da execução.
- Sem os segredos cadastrados o job termina **verde com um aviso** — não falha todo dia.
- O dump em texto puro só existe dentro da máquina temporária do GitHub e é apagado (`shred`)
  logo depois de criptografado.

## O que entra no backup

| Entra | Fica de fora |
| --- | --- |
| Schema `public` inteiro (tabelas, dados, funções, policies de RLS, grants/revokes) | Schemas internos do Supabase (`extensions`, `graphql`, `realtime`, `vault`, `pgsodium`, `supabase_functions`, `net`, `cron`…) — a plataforma recria |
| `auth` (contas: e-mail, hash da senha, identidades) | Tokens de sessão (`auth.sessions`, `auth.refresh_tokens`…) e o log de auditoria — depois de uma restauração, cada pessoa só entra de novo |
| `storage` (configuração dos buckets e a lista de arquivos) | **Os arquivos do Storage** (capas dos eventos): ficam no armazenamento do Supabase, não no banco — ver "Limites" |
| Histórico de migrations (`supabase_migrations`) | Segredos das Edge Functions (ficam no painel do Supabase) |

Os grants e revokes vão junto de propósito: sem eles, uma restauração devolveria a `anon` o acesso
a funções que hoje são fechadas (ex.: `reserve_order_items`, `get_sales_by_day`).

> **LGPD:** o backup tem dados pessoais (nome, e-mail, CPF, telefone dos compradores). Por isso:
> criptografia forte, retenção curta (30 dias), repositório **privado** e a senha guardada fora
> do GitHub. Quem tem acesso de leitura ao repositório consegue baixar os artefatos — mas não
> abri-los sem a senha.

## 1. Cadastrar os segredos (uma vez)

No GitHub: **repositório → Settings → Secrets and variables → Actions → New repository secret**.

### `SUPABASE_DB_URL`

1. Supabase → seu projeto → botão **Connect** (topo da página).
2. Escolha **Session pooler** (não use "Direct connection": o endereço direto só tem IPv6, e as
   máquinas do GitHub Actions só têm IPv4; também não use o *Transaction pooler*, porta 6543 —
   o `pg_dump` precisa do modo sessão).
3. Copie a URI, no formato:
   `postgresql://postgres.<ref-do-projeto>:<SENHA>@aws-0-<região>.pooler.supabase.com:5432/postgres`
4. Troque `<SENHA>` pela senha do banco (Project Settings → Database → *Reset database password*
   se você não souber). Se a senha tiver caracteres especiais (`@`, `:`, `/`, `#`, `%`…),
   escreva-os codificados (`@` → `%40`, `#` → `%23`…) ou gere uma senha só com letras e números.

### `BACKUP_PASSPHRASE`

Uma senha longa e aleatória, por exemplo:

```bash
openssl rand -base64 32
```

Guarde-a num gerenciador de senhas **antes** de cadastrar. Se ela se perder, os backups ficam
ilegíveis para sempre (não há recuperação). O job avisa se ela tiver menos de 24 caracteres.

## 2. Rodar e baixar

- **Manual:** Actions → *Backup diário do Supabase* → **Run workflow**.
- **Automático:** todo dia às 06:17 UTC.
- **Baixar:** abra a execução → seção **Artifacts** → `supabase-backup-<id>` (um .zip com o
  `easyticket-supabase-<data>.sql.gz.gpg` e o `.sha256`). Cada artefato some sozinho em 30 dias.

Custos: cada execução leva ~1–3 minutos. Em repositório privado no plano Free do GitHub isso fica
bem abaixo dos 2.000 minutos/mês; em repositório público não há cobrança. (O GitHub desativa
workflows agendados de repositórios **públicos** sem atividade por 60 dias.)

## 3. Abrir um backup

```bash
# 1) confere a integridade do arquivo baixado
sha256sum -c easyticket-supabase-<data>.sql.gz.gpg.sha256

# 2) descriptografa (pede a BACKUP_PASSPHRASE)
gpg --decrypt --output backup.sql.gz easyticket-supabase-<data>.sql.gz.gpg

# 3) descompacta
gunzip backup.sql.gz      # → backup.sql (SQL puro, legível)
```

No Windows, use o Git Bash (já traz `gpg`, `gunzip` e `sha256sum`) ou o WSL.

## 4. Teste de restauração (faça 1x por mês — leva ~15 min)

Backup que nunca foi restaurado não é backup. O teste restaura num PostgreSQL descartável no seu
computador (Docker) e confere as contagens com a produção.

1. Veja a versão do servidor na 2ª linha útil do arquivo (`-- Dumped from database version 15.x`
   ou `17.x`) e suba um PostgreSQL da **mesma versão principal**:

   ```bash
   docker run --rm -d --name et-restore -e POSTGRES_PASSWORD=teste -p 54329:5432 postgres:17
   export PGURL="postgresql://postgres:teste@localhost:54329/postgres"
   ```

2. Crie os papéis que o Supabase tem e um PostgreSQL "puro" não tem:

   ```bash
   psql "$PGURL" <<'SQL'
   create role anon nologin;
   create role authenticated nologin;
   create role service_role nologin bypassrls;
   create role authenticator noinherit login;
   create role supabase_admin nologin;
   create role supabase_auth_admin nologin;
   create role supabase_storage_admin nologin;
   create role dashboard_user nologin;
   create database restore_test;
   SQL
   ```

3. Restaure e guarde os erros num arquivo:

   ```bash
   psql "postgresql://postgres:teste@localhost:54329/restore_test" -v ON_ERROR_STOP=0 \
     -f backup.sql > restore.out 2> restore-errors.log
   ```

   Erros sobre objetos exclusivos do Supabase (funções do `auth`/`storage` que dependem de
   extensões da plataforma) podem aparecer e não atrapalham o teste. **Não** pode haver erro em
   `public.*`.

4. Compare com a produção (rode a mesma consulta no SQL Editor do Supabase):

   ```sql
   select 'events' t, count(*) from public.events
   union all select 'orders', count(*) from public.orders
   union all select 'tickets', count(*) from public.tickets
   union all select 'ticket_batches', count(*) from public.ticket_batches
   union all select 'profiles', count(*) from public.profiles
   union all select 'auth.users', count(*) from auth.users
   union all select 'policies', count(*) from pg_policies where schemaname = 'public';
   ```

   As contagens devem bater com a produção na hora do backup.

5. Limpe: `docker stop et-restore` e apague `backup.sql*` (tem dados pessoais).

Este roteiro foi ensaiado ponta a ponta (dump com os mesmos parâmetros do workflow → gzip → gpg →
descriptografar → restaurar num PostgreSQL limpo): zero erros em `public`, mesmas contagens e os
mesmos grants/revokes das funções.

## 5. Recuperação de verdade (desastre)

Se o projeto do Supabase for perdido:

1. Crie um projeto novo (mesma região) e anote a URL e as chaves.
2. Restaure o `backup.sql` nele pelo SQL Editor ou `psql` (conexão *Session pooler* do projeto
   novo). Os schemas internos já existem no projeto novo — erros de "already exists" em
   `auth`/`storage` são esperados; confira que `public` e os dados de `auth.users` entraram.
   O guia oficial do Supabase para restaurar dumps em outro projeto:
   <https://supabase.com/docs/guides/platform/migrating-within-supabase>.
3. Refaça o que não está no banco: deploy das Edge Functions e seus segredos (Asaas, Resend…),
   URL do webhook no Asaas, URLs de redirecionamento do Auth, e as variáveis
   `VITE_SUPABASE_URL`/`VITE_SUPABASE_PUBLISHABLE_KEY` no host do site (Cloudflare Pages/Vercel).
4. Suba de novo as imagens do Storage (ver abaixo).

## Limites conhecidos

- **Arquivos do Storage** (capas de eventos) não estão no dump. Para um piloto, guardar as artes
  originais fora do Supabase já resolve; uma cópia automática do bucket pode entrar num bloco
  futuro.
- Backup **lógico diário**: em um desastre, perde-se o que aconteceu desde o último backup (até
  ~24 h). Point-in-time recovery só nos planos pagos do Supabase.
- Se o projeto do Supabase estiver pausado ou a senha do banco mudar, o job falha e o GitHub
  avisa por e-mail — atualize o segredo `SUPABASE_DB_URL`.
