# drizzle/ — descontinuado (somente histórico)

> **Não crie migrations novas aqui.** Desde o Bloco 1 (dezembro/2026) a fonte única do schema é
> [`supabase/migrations/`](../supabase/migrations).

## Por quê

As migrations desta pasta foram aplicadas em produção pelo `drizzle-kit` (via Lovable,
`LOVABLE_DB_MIGRATION_URL`), **fora** de `supabase/migrations/`. Resultado: um banco novo
(staging, ambiente local, outro projeto Supabase) montado só com `supabase/migrations/` ficava
sem a tabela `event_organizers`, sem os papéis `admin`/`validator`, sem as colunas do Meta Pixel
etc. — e os testes SQL precisavam de um "drift shim" para imitar produção.

## O que foi feito

Cada arquivo daqui ganhou um **espelho idempotente** em `supabase/migrations/`, com o timestamp
do `meta/_journal.json` (a data em que rodou em produção), para cair na mesma posição da história:

| drizzle/migrations                              | supabase/migrations                                         |
| ----------------------------------------------- | ----------------------------------------------------------- |
| `0000_add_admin_validator_roles.sql`            | `20261001182359_drizzle_0000_admin_validator_roles.sql`     |
| `0001_event_organizers.sql`                     | `20261006173810_drizzle_0001_event_organizers.sql`          |
| `0002_organizer_read_only.sql`                  | `20261104130343_drizzle_0002_organizer_read_only.sql`       |
| `0003_add_show_remaining_tickets_to_events.sql` | `20261110224714_drizzle_0003_show_remaining_tickets.sql`    |
| `0004_meta_ads_tracking.sql`                    | `20261125204020_drizzle_0004_meta_ads_tracking.sql`         |

- Em **produção** os espelhos não mudam nada (tudo já existe). Não precisam ser executados; se
  forem (por engano ou por `supabase db push --include-all`), são no-op — inclusive não desfazem
  o que migrations posteriores mudaram (cortesias, multi-setor). Para registrar no histórico da
  CLI sem executar: `supabase migration repair --status applied 20261001182359 20261006173810 20261104130343 20261110224714 20261125204020`.
- Em **banco novo** eles recriam exatamente o que o drizzle criou.
- `supabase/tests/migrations-consolidation.test.mjs` prova as duas coisas: compara o schema de um
  banco montado só com `supabase/migrations/` com o de um banco "de produção" (onde rodam os
  arquivos originais desta pasta) e roda os espelhos de novo para conferir que nada muda.

Os arquivos originais ficam aqui só como registro do que foi aplicado — não edite nem apague
(o journal é o que o `drizzle-kit` usa para saber o que já rodou).

## Se aparecer uma migration nova aqui

Se alguma ferramenta (ex.: Lovable) gerar um arquivo novo em `drizzle/migrations/`:

1. crie o espelho em `supabase/migrations/<AAAAMMDDHHMMSS>_drizzle_<NNNN>_<nome>.sql`, com o
   timestamp do `when` do journal (UTC) e conteúdo idempotente (`IF NOT EXISTS`,
   `DROP POLICY IF EXISTS` + `CREATE POLICY`, `CREATE OR REPLACE`);
2. rode os testes SQL (`npm i --no-save @electric-sql/pglite` e
   `node supabase/tests/migrations-consolidation.test.mjs`) — o teste falha se um item do journal
   ficar sem espelho ou se o espelho não reproduzir o original.
