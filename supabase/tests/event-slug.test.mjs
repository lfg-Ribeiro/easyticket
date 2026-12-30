// Testes SQL dos links personalizados de evento (events.slug) — ver helpers/pglite.mjs para como rodar.
import fs from "node:fs";
import path from "node:path";
import { MIGRATIONS_DIR, SUPABASE_DEFAULT_PRIVS, applyMigrations, as, newDb } from "./helpers/pglite.mjs";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("  ✓", name); } else { fail++; console.log("  ✗", name, extra); } };
async function err(fn) { try { await fn(); return null; } catch (e) { return { code: e.code, message: String(e.message) }; } }

const MIGRATION = "20261202120000_add_event_slug.sql";
const sqlOf = (f) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8");

// --- Banco "legado": as migrations anteriores à do slug (eventos já existentes sem slug).
//     As posteriores entram depois do backfill — algumas usam events.slug (ex.: 20261230120000). ---
const db = await newDb();
await db.exec(SUPABASE_DEFAULT_PRIVS);
const base = await applyMigrations(db, MIGRATIONS_DIR, { only: (f) => f < "20261118" });
if (base.length) throw new Error(JSON.stringify(base));
const before = await applyMigrations(db, MIGRATIONS_DIR, { only: (f) => f >= "20261118" && f < MIGRATION });
ok("migrations anteriores aplicam", before.length === 0, JSON.stringify(before));

const q = (sql, p) => db.query(sql, p);
const user = async (email) => (await q("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [email])).rows[0].id;
const creator = await user("creator@x.com");
const other = await user("other@x.com");
const mk = async (owner, title, { slug = null, published = true, createdAt = null } = {}) => (await q(
  `insert into public.events (organizer_id, title, event_date, event_time, location, venue, published ${slug !== null ? ", slug" : ""})
   values ($1,$2,'2026-12-01','22:00','Foz','Arena',$3 ${slug !== null ? ", $4" : ""}) returning id`,
  slug !== null ? [owner, title, published, slug] : [owner, title, published])).rows[0].id;

// eventos legados: criados ANTES da coluna existir (sem trigger de slug)
console.log("\n== Backfill");
const legacyA = (await q("insert into public.events (organizer_id, title, event_date, event_time, location, venue, created_at) values ($1,'Festa Antiga','2026-12-01','22:00','Foz','Arena','2026-01-01') returning id", [creator])).rows[0].id;
const legacyB = (await q("insert into public.events (organizer_id, title, event_date, event_time, location, venue, created_at) values ($1,'Festa Antiga','2026-12-02','22:00','Foz','Arena','2026-01-02') returning id", [creator])).rows[0].id;
const legacyC = (await q("insert into public.events (organizer_id, title, event_date, event_time, location, venue, created_at) values ($1,'Festa Antiga','2026-12-03','22:00','Foz','Arena','2026-01-03') returning id", [other])).rows[0].id;
const legacyD = (await q("insert into public.events (organizer_id, title, event_date, event_time, location, venue, published, deleted_at) values ($1,'Pul Pari Ursanos','2026-12-04','22:00','Foz','Arena', false, now()) returning id", [other])).rows[0].id;
const updatedBefore = (await q("select id, updated_at from public.events")).rows;
await new Promise((r) => setTimeout(r, 20));

const applied = await applyMigrations(db, MIGRATIONS_DIR, { only: (f) => f === MIGRATION });
ok("migration do slug aplica sem erro", applied.length === 0, JSON.stringify(applied));
const slugOf = async (id) => (await q("select slug from public.events where id=$1", [id])).rows[0].slug;
ok("backfill: 1º evento recebe o slug base", (await slugOf(legacyA)) === "festa_antiga");
ok("backfill: colisões ganham -2, -3 (na ordem de criação)", (await slugOf(legacyB)) === "festa_antiga-2" && (await slugOf(legacyC)) === "festa_antiga-3");
ok("backfill: evento excluído também recebe slug (link nunca reaproveitado)", (await slugOf(legacyD)) === "pul_pari_ursanos");
const updatedAfter = (await q("select id, updated_at from public.events")).rows;
ok("backfill não altera updated_at dos eventos", updatedBefore.every((b) => updatedAfter.find((a) => a.id === b.id).updated_at.getTime() === b.updated_at.getTime()));
ok("o trigger de updated_at voltou a funcionar", await (async () => {
  const t0 = (await q("select updated_at from public.events where id=$1", [legacyA])).rows[0].updated_at.getTime();
  await new Promise((r) => setTimeout(r, 15));
  await q("update public.events set venue='Arena 2' where id=$1", [legacyA]);
  return (await q("select updated_at from public.events where id=$1", [legacyA])).rows[0].updated_at.getTime() > t0;
})());

const later = await applyMigrations(db, MIGRATIONS_DIR, { only: (f) => f > MIGRATION });
ok("migrations posteriores aplicam por cima", later.length === 0, JSON.stringify(later));

console.log("\n== Idempotência");
const again = await applyMigrations(db, MIGRATIONS_DIR, { only: (f) => f === MIGRATION });
ok("rodar a migration de novo não dá erro", again.length === 0, JSON.stringify(again));
ok("…nem muda os slugs", (await slugOf(legacyA)) === "festa_antiga" && (await slugOf(legacyB)) === "festa_antiga-2");
ok("trigger e índice únicos existem uma vez só", Number((await q("select count(*) n from pg_trigger where tgname='trg_set_event_slug' and not tgisinternal")).rows[0].n) === 1 &&
  Number((await q("select count(*) n from pg_indexes where indexname='events_slug_lower_unique'")).rows[0].n) === 1);

console.log("\n== slugify_event_title");
const slugify = async (s) => (await q("select public.slugify_event_title($1) s", [s])).rows[0].s;
for (const [input, expected] of [
  ["Pul Pari Ursanos", "pul_pari_ursanos"],
  ["Atlética Engenharia — Calourada 2026!", "atletica_engenharia_calourada_2026"],
  ["São João: Edição Especial", "sao_joao_edicao_especial"],
  ["Ação & Reação", "acao_reacao"],
  ["Pão de Açúcar Çà Ñandú", "pao_de_acucar_ca_nandu"],
  ["  --Foo__Bar--  ", "foo_bar"],
  ["a-b", "a-b"],
  ["a - b", "a_b"],
  ["Festival 2026 (Verão)", "festival_2026_verao"],
  ["MAIÚSCULAS E minúsculas", "maiusculas_e_minusculas"],
  ["!!!", ""],
  ["", ""],
]) ok(`"${input}" -> "${expected}"`, (await slugify(input)) === expected, await slugify(input));
const long = await slugify("palavra ".repeat(40));
ok("limita a 80 caracteres, sem separador no fim", long.length <= 80 && !/[_-]$/.test(long), long);
ok("função é IMMUTABLE (pode ser usada em índices)", (await q("select provolatile from pg_proc where proname='slugify_event_title'")).rows[0].provolatile === "i");

console.log("\n== Trigger: INSERT");
const e1 = await mk(creator, "Minha Festa");
ok("sem slug: gera a partir do título", (await slugOf(e1)) === "minha_festa");
const e2 = await mk(creator, "Minha Festa");
const e3 = await mk(creator, "Minha  Festa!!");
ok("colisão automática vira -2, -3 (nunca falha)", (await slugOf(e2)) === "minha_festa-2" && (await slugOf(e3)) === "minha_festa-3");
const hidden = await mk(other, "Segredo", { published: false });
const eHidden2 = await mk(creator, "Segredo");
ok("colisão com evento NÃO publicado de outro produtor também é detectada (SECURITY DEFINER)", (await slugOf(hidden)) === "segredo" && (await slugOf(eHidden2)) === "segredo-2");
// Desde a consolidação do drizzle (Bloco 1) o banco de teste tem a 0002 de produção: produtor é
// somente leitura e quem cria evento é admin/master — o teste usa um admin, como no app.
ok("produtor (organizer) NÃO cria evento sob RLS (somente leitura, como em produção)", await (async () => {
  await q("insert into public.user_roles (user_id, role) values ($1,'organizer') on conflict do nothing", [creator]);
  const e = await err(() => as(db, { sub: creator, email: "creator@x.com", role: "authenticated" }, () =>
    q("insert into public.events (organizer_id, title, event_date, event_time, location, venue) values ($1,'Bloqueado','2026-12-01','22:00','Foz','Arena') returning slug", [creator])));
  return e?.code === "42501";
})());
ok("sob RLS de admin (quem cria eventos), o insert automático continua funcionando", await (async () => {
  const admin = await user("admin@x.com");
  await q("insert into public.user_roles (user_id, role) values ($1,'admin') on conflict do nothing", [admin]);
  const r = await as(db, { sub: admin, email: "admin@x.com", role: "authenticated" }, () =>
    q("insert into public.events (organizer_id, title, event_date, event_time, location, venue) values ($1,'Segredo','2026-12-01','22:00','Foz','Arena') returning slug", [admin]));
  return r.rows[0].slug === "segredo-3";
})());
ok("título só com símbolos cai em 'evento'", (await slugOf(await mk(creator, "!!!"))) === "evento");

const eManual = await mk(creator, "Qualquer Título", { slug: "Minha Nova Festa!!" });
ok("slug informado é sanitizado, e o título é ignorado", (await slugOf(eManual)) === "minha_nova_festa");

const dup = await err(() => mk(creator, "Outro", { slug: "minha_nova_festa" }));
ok("slug informado que já existe => 23505 (o app mostra o erro no campo)", dup?.code === "23505" && /events_slug_lower_unique/.test(dup.message), JSON.stringify(dup));
const dupCase = await err(() => mk(creator, "Outro", { slug: "MINHA_Nova_FESTA" }));
ok("duplicata com outra caixa de letras também é recusada", dupCase?.code === "23505");
ok("slug informado vazio ou só símbolos cai no título", (await slugOf(await mk(creator, "Festa do Sol", { slug: "   " }))) === "festa_do_sol" && (await slugOf(await mk(creator, "Festa da Lua", { slug: "@@@" }))) === "festa_da_lua");
ok("slug com formato de UUID ganha prefixo e_", (await slugOf(await mk(creator, "X", { slug: "123e4567-e89b-12d3-a456-426614174000" }))) === "e_123e4567-e89b-12d3-a456-426614174000");
ok("título com formato de UUID também", (await slugOf(await mk(creator, "123e4567-e89b-12d3-a456-426614174111"))) === "e_123e4567-e89b-12d3-a456-426614174111");
ok("constraint recusa formato inválido mesmo sem o trigger", await (async () => {
  await q("alter table public.events disable trigger trg_set_event_slug");
  const bad = await err(() => q("update public.events set slug='Com Espaço' where id=$1", [e1]));
  const uuidLike = await err(() => q("update public.events set slug='123e4567-e89b-12d3-a456-426614174222' where id=$1", [e1]));
  await q("alter table public.events enable trigger trg_set_event_slug");
  return bad?.code === "23514" && uuidLike?.code === "23514";
})());

console.log("\n== Trigger: UPDATE");
const eu = await mk(creator, "Festa Mutável");
ok("mudar o título NÃO muda o slug (links divulgados continuam valendo)", await (async () => {
  await q("update public.events set title='Outro Nome Total' where id=$1", [eu]);
  return (await slugOf(eu)) === "festa_mutavel";
})());
ok("slug em branco na edição mantém o atual", await (async () => {
  await q("update public.events set slug='' where id=$1", [eu]);
  const a = await slugOf(eu);
  await q("update public.events set slug=NULL where id=$1", [eu]);
  return a === "festa_mutavel" && (await slugOf(eu)) === "festa_mutavel";
})());
ok("slug novo na edição é sanitizado e aplicado", await (async () => {
  await q("update public.events set slug='Novo Link Bonito' where id=$1", [eu]);
  return (await slugOf(eu)) === "novo_link_bonito";
})());
ok("trocar para o slug de OUTRO evento => 23505", (await err(() => q("update public.events set slug='minha_festa' where id=$1", [eu])))?.code === "23505");
ok("o próprio evento pode 'regravar' o mesmo slug (sem falso conflito)", await (async () => {
  await q("update public.events set slug='NOVO_LINK_BONITO' where id=$1", [eu]);
  return (await slugOf(eu)) === "novo_link_bonito";
})());
ok("excluir (soft-delete) não mexe no slug", await (async () => {
  await q("update public.events set deleted_at=now(), published=false where id=$1", [eu]);
  return (await slugOf(eu)) === "novo_link_bonito";
})());
ok("evento legado sem slug ganha slug ao ser editado", await (async () => {
  await q("alter table public.events disable trigger trg_set_event_slug");
  const id = await mk(creator, "Legado Sem Slug");
  await q("update public.events set slug=NULL where id=$1", [id]);
  await q("alter table public.events enable trigger trg_set_event_slug");
  await q("update public.events set venue='Nova Arena' where id=$1", [id]);
  return (await slugOf(id)) === "legado_sem_slug";
})());

console.log("\n== Leitura pública e convivência com UUID");
const published = await mk(creator, "Evento Público X");
const bySlug = await as(db, null, async () => (await q("select id from public.events where lower(slug)=lower($1) and deleted_at is null", ["Evento_Publico_X"])).rows);
ok("anon encontra evento publicado pelo slug (caixa ignorada)", bySlug.length === 1 && bySlug[0].id === published);
const byId = await as(db, null, async () => (await q("select slug from public.events where id=$1", [published])).rows);
ok("e continua encontrando pelo UUID (links antigos)", byId.length === 1 && byId[0].slug === "evento_publico_x");
ok("nenhum slug do banco tem formato de UUID", Number((await q("select count(*) n from public.events where slug ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'")).rows[0].n) === 0);
ok("não há slugs duplicados (sem diferenciar caixa)", Number((await q("select count(*) n from (select lower(slug) from public.events group by 1 having count(*) > 1) t")).rows[0].n) === 0);

console.log("\n== Convivência com as cortesias (3.1)");
ok("o trigger de cortesia 'admin' continua gerando 2 ingressos por evento novo", Number((await q("select count(*) n from public.tickets where event_id=$1 and courtesy_type='admin'", [published])).rows[0].n) === 2);

console.log(`\nRESULTADO: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
