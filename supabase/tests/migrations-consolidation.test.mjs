// =====================================================================
// Testes SQL do Bloco 1 — consolidação do drizzle/ em supabase/migrations + RPCs de vendas.
// Como rodar: ver helpers/pglite.mjs
//   (npm i --no-save @electric-sql/pglite && node supabase/tests/migrations-consolidation.test.mjs)
//
// Prova que:
//   1. cada migration do drizzle tem um espelho em supabase/migrations, no timestamp do journal;
//   2. um banco NOVO montado só com supabase/migrations fica idêntico (policies, funções, colunas,
//      grants, constraints, enum, RLS) ao banco "de produção" — onde as migrations do drizzle
//      rodaram na versão original, intercaladas por data;
//   3. os espelhos são idempotentes: rodar de novo (em produção ou no banco novo) não muda nada —
//      nem desfaz o que migrations posteriores mudaram (cortesias, multi-setor);
//   4. as sobrecargas legadas de get_sales_by_* somem e a chamada deixa de ser ambígua;
//   5. get_sales_by_* só soma vendas que o chamador pode ver (anon sem acesso).
// =====================================================================
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MIGRATIONS_DIR, SUPABASE_DEFAULT_PRIVS, applyMigrations, as, newDb } from "./helpers/pglite.mjs";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("  ✓", name); } else { fail++; console.log("  ✗", name, extra); } };
async function err(fn) { try { await fn(); return null; } catch (e) { return { code: e.code, message: String(e.message) }; } }

const DRIZZLE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "drizzle", "migrations");
const journal = JSON.parse(fs.readFileSync(path.join(DRIZZLE_DIR, "meta", "_journal.json"), "utf8"));
const ALL = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
const MIRRORS = ALL.filter((f) => /^\d{14}_drizzle_\d{4}_/.test(f));
const BLOCK1 = ["20261222120000_drop_legacy_sales_rpc_overloads.sql", "20261222121000_scope_sales_rpc_to_caller.sql"];
const sqlOf = (dir, f) => fs.readFileSync(path.join(dir, f), "utf8");
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:T]/g, "").slice(0, 14);

// ---------------------------------------------------------------------
console.log("\n== Espelhos do drizzle");
const mirrorOf = new Map(); // arquivo espelho -> arquivo original do drizzle
for (const entry of journal.entries) {
  const prefix = `${stamp(entry.when)}_drizzle_${entry.tag.slice(0, 4)}_`;
  const mirror = MIRRORS.find((f) => f.startsWith(prefix));
  ok(`${entry.tag} → ${mirror ?? "(sem espelho)"}`, !!mirror, prefix);
  if (mirror) mirrorOf.set(mirror, `${entry.tag}.sql`);
}
ok("nenhum espelho sobrando (1 para 1 com o journal)", MIRRORS.length === journal.entries.length, MIRRORS.join());
ok("as migrations novas do Bloco 1 vêm depois da última existente (20261204180000_ticket_combos)", BLOCK1.every((f) => ALL.includes(f) && f > "20261204180000_ticket_combos.sql"));

// ---------------------------------------------------------------------
// Monta um banco aplicando as entradas [nome, SQL] na ordem dada
async function build(entries) {
  const db = await newDb();
  await db.exec(SUPABASE_DEFAULT_PRIVS);
  const failures = [];
  for (const [name, sql] of entries) {
    try { await db.exec(sql); } catch (e) { failures.push([name, String(e.message).slice(0, 160)]); }
  }
  return { db, failures };
}
const repoEntries = (filter) => ALL.filter(filter).map((f) => [f, sqlOf(MIGRATIONS_DIR, f)]);
// "Produção": as mesmas migrations do Supabase, mas no lugar de cada espelho roda o arquivo ORIGINAL do drizzle
const prodEntries = (filter) =>
  ALL.filter(filter).map((f) => [f, mirrorOf.has(f) ? sqlOf(DRIZZLE_DIR, mirrorOf.get(f)) : sqlOf(MIGRATIONS_DIR, f)]);

const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
async function snapshot(db) {
  const list = async (sql) => (await db.query(sql)).rows.map((r) => Object.values(r).map(norm).join(" | "));
  return {
    policies: await list(`select tablename, policyname, permissive, roles::text, cmd, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2`),
    functions: await list(`select p.proname, pg_get_function_identity_arguments(p.oid), p.prosecdef::text, p.provolatile::text, pg_get_functiondef(p.oid), coalesce(p.proacl::text, '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f' order by 1, 2`),
    columns: await list(`select table_name, column_name, data_type, is_nullable, coalesce(column_default, '') from information_schema.columns where table_schema = 'public' order by 1, 2`),
    grants: await list(`select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' order by 1, 2, 3`),
    constraints: await list(`select conrelid::regclass::text, conname, pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2`),
    rls: await list(`select c.relname, c.relrowsecurity::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1`),
    enum: await list(`select e.enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'app_role' order by e.enumsortorder`),
    triggers: await list(`select event_object_table, trigger_name, event_manipulation, action_statement from information_schema.triggers where trigger_schema = 'public' order by 1, 2, 3`),
    comments: await list(`select c.relname, a.attname, col_description(c.oid, a.attnum) from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid where n.nspname = 'public' and col_description(c.oid, a.attnum) is not null order by 1, 2`),
  };
}
function diffSnapshots(a, b) {
  const diffs = [];
  for (const key of Object.keys(a)) {
    const onlyA = a[key].filter((x) => !b[key].includes(x));
    const onlyB = b[key].filter((x) => !a[key].includes(x));
    if (onlyA.length || onlyB.length) diffs.push({ key, onlyA: onlyA.slice(0, 3), onlyB: onlyB.slice(0, 3) });
  }
  return diffs;
}

// ---------------------------------------------------------------------
console.log("\n== Banco novo (só supabase/migrations) x banco de produção (drizzle original)");
const fresh = await build(repoEntries((f) => !BLOCK1.includes(f)));
ok("banco novo: todas as migrations aplicam, sem shim", fresh.failures.length === 0, JSON.stringify(fresh.failures));
const prod = await build(prodEntries((f) => !BLOCK1.includes(f)));
ok("banco de produção simulado monta sem erro", prod.failures.length === 0, JSON.stringify(prod.failures));

const snapFresh = await snapshot(fresh.db);
const snapProd = await snapshot(prod.db);
const freshVsProd = diffSnapshots(snapFresh, snapProd);
ok("schema idêntico: policies, funções, colunas, grants, constraints, RLS, enum, triggers, comentários", freshVsProd.length === 0, JSON.stringify(freshVsProd, null, 1));

const F = (sql, p) => fresh.db.query(sql, p);
const has = async (sql, p) => (await F(sql, p)).rows.length > 0;
ok("enum app_role tem 'admin' e 'validator'", snapFresh.enum.includes("admin") && snapFresh.enum.includes("validator"), snapFresh.enum.join());
ok("event_organizers existe com RLS", await has("select 1 from pg_class where oid = 'public.event_organizers'::regclass and relrowsecurity"));
ok("events.show_remaining_tickets (boolean, not null, default false)", await has("select 1 from information_schema.columns where table_name = 'events' and column_name = 'show_remaining_tickets' and data_type = 'boolean' and is_nullable = 'NO' and column_default = 'false'"));
ok("events.meta_pixel_id e event_meta_secrets (RLS só admins)", await has("select 1 from information_schema.columns where table_name = 'events' and column_name = 'meta_pixel_id'") && await has("select 1 from pg_policies where tablename = 'event_meta_secrets' and policyname = 'Admins manage meta secrets'"));
ok("orders: buyer_phone, meta_fbp, meta_fbc, client_ip, client_user_agent, meta_purchase_sent_at", Number((await F("select count(*) n from information_schema.columns where table_name = 'orders' and column_name in ('buyer_phone','meta_fbp','meta_fbc','client_ip','client_user_agent','meta_purchase_sent_at')")).rows[0].n) === 6);
const policyNames = (await F("select tablename || ':' || policyname p from pg_policies where schemaname = 'public'")).rows.map((r) => r.p);
ok("produtor somente leitura: sem policies de criar/editar/excluir evento ou gerenciar lote",
  ["events:Organizers can create events", "events:Organizers can update own events", "events:Organizers can delete own events", "ticket_batches:Organizers can manage batches"].every((p) => !policyNames.includes(p)));
ok("policies da 0001/0002 presentes",
  ["events:Organizers view own or linked events", "events:Admins full access to events", "orders:Organizers view orders of their events", "ticket_batches:Organizers can view own event batches", "ticket_batches:Admins manage batches", "event_organizers:Users view own event links"].every((p) => policyNames.includes(p)));
ok("'Users can view own tickets' continua a versão das cortesias (20261118)", /guest_email/.test((await F("select qual from pg_policies where tablename = 'tickets' and policyname = 'Users can view own tickets'")).rows[0]?.qual ?? ""));
ok("activate_batch continua a versão por setor (20261204150000)", /sector_name/.test((await F("select pg_get_functiondef('public.activate_batch(uuid)'::regprocedure) d")).rows[0].d));

// ---------------------------------------------------------------------
console.log("\n== Idempotência dos espelhos");
const rerun = async (db) => {
  const failures = [];
  for (const f of MIRRORS) { try { await db.exec(sqlOf(MIGRATIONS_DIR, f)); } catch (e) { failures.push([f, String(e.message).slice(0, 160)]); } }
  return failures;
};
const prodRerun = await rerun(prod.db);
ok("rodar os espelhos no banco de produção não dá erro", prodRerun.length === 0, JSON.stringify(prodRerun));
const prodAfter = diffSnapshots(snapProd, await snapshot(prod.db));
ok("…e não muda NADA no schema de produção (nem desfaz cortesias/multi-setor)", prodAfter.length === 0, JSON.stringify(prodAfter, null, 1));
const freshRerun = await rerun(fresh.db);
ok("rodar os espelhos de novo no banco novo não dá erro", freshRerun.length === 0, JSON.stringify(freshRerun));
const freshAfter = diffSnapshots(snapFresh, await snapshot(fresh.db));
ok("…e não muda nada", freshAfter.length === 0, JSON.stringify(freshAfter, null, 1));
ok("(o arquivo original do drizzle NÃO é idempotente — por isso o espelho)", (await err(() => fresh.db.exec(sqlOf(DRIZZLE_DIR, "0001_event_organizers.sql")))) !== null);

// ---------------------------------------------------------------------
console.log("\n== Sobrecargas legadas de get_sales_by_* (20261222120000)");
const P = (sql, p) => prod.db.query(sql, p);
const signatures = async (query) => (await query("select p.oid::regprocedure::text s from pg_proc p where p.proname in ('get_sales_by_day','get_sales_by_hour') order by 1")).rows.map((r) => r.s);
const sigBefore = await signatures(P);
ok("antes: 4 funções (2 legadas + 2 com p_event_ids)", sigBefore.length === 4, sigBefore.join(" ; "));
const ambiguous = await err(() => P("select * from public.get_sales_by_day(now() - interval '1 day', now())"));
ok("antes: chamada com 2 argumentos é ambígua", ambiguous !== null && /not unique|ambiguous/i.test(ambiguous.message), JSON.stringify(ambiguous));
const prodBlock1 = await applyMigrations(prod.db, MIGRATIONS_DIR, { only: (f) => BLOCK1.includes(f) });
ok("migrations do Bloco 1 aplicam no banco de produção", prodBlock1.length === 0, JSON.stringify(prodBlock1));
const sigAfter = await signatures(P);
ok("depois: só as 2 versões com p_event_ids", sigAfter.length === 2 && sigAfter.every((s) => /uuid\[\]/.test(s)), sigAfter.join(" ; "));
ok("depois: chamada com 2 argumentos resolve (sem ambiguidade)", (await err(() => P("select * from public.get_sales_by_day(now() - interval '1 day', now())"))) === null);
const again = await applyMigrations(prod.db, MIGRATIONS_DIR, { only: (f) => BLOCK1.includes(f) });
ok("migrations do Bloco 1 são idempotentes", again.length === 0, JSON.stringify(again));

// ---------------------------------------------------------------------
console.log("\n== get_sales_by_* restritas ao chamador (20261222121000)");
const block1Fresh = await applyMigrations(fresh.db, MIGRATIONS_DIR, { only: (f) => BLOCK1.includes(f) });
ok("aplicam no banco novo", block1Fresh.length === 0, JSON.stringify(block1Fresh));
const db = fresh.db;
const q = (sql, p) => db.query(sql, p);
const user = async (email, role = null) => {
  const id = (await q("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [email])).rows[0].id;
  if (role) await q("insert into public.user_roles (user_id, role) values ($1, $2::public.app_role) on conflict do nothing", [id, role]);
  return id;
};
const claims = (id, email) => ({ sub: id, email, role: "authenticated" });
// Os e-mails dos donos vêm do próprio banco (public.platform_owner_emails), não do teste
const ownerEmails = (await q("select unnest(public.platform_owner_emails()) e")).rows.map((r) => r.e);
ok("há donos da plataforma configurados", ownerEmails.length >= 1);
const owners = [];
for (const email of ownerEmails) owners.push({ id: await user(email), email });
const adm = await user("adm@x.com", "admin");
const prodA = await user("proda@x.com", "organizer");
const prodB = await user("prodb@x.com", "organizer");
const stranger = await user("stranger@x.com");
const mkEvent = async (organizer, title) => (await q("insert into public.events (organizer_id, title, event_date, event_time, location, venue) values ($1, $2, '2027-03-01', '22:00', 'Foz', 'Arena') returning id", [organizer, title])).rows[0].id;
const evA = await mkEvent(prodA, "Evento A");
const evB = await mkEvent(adm, "Evento B");
const evC = await mkEvent(adm, "Evento C");
await q("insert into public.event_organizers (event_id, user_id) values ($1, $2)", [evB, prodB]);
const mkOrder = (ev, qty, subtotal, status = "confirmed") => q(
  "insert into public.orders (event_id, buyer_name, buyer_email, quantity, subtotal, service_fee, platform_fee, total_amount, payment_method, payment_status) values ($1, 'Comprador', 'c@x.com', $2, $3, 2.5, 2.5, $3 + 2.5, 'pix', $4)",
  [ev, qty, subtotal, status]);
await mkOrder(evA, 2, 100);
await mkOrder(evB, 3, 150);
await mkOrder(evC, 1, 50);
await mkOrder(evC, 9, 900, "pending"); // pendente nunca entra

const DAY = "select coalesce(sum(tickets_sold), 0)::int t, coalesce(sum(revenue), 0)::numeric r from public.get_sales_by_day(now() - interval '1 day', now() + interval '1 day', $1::uuid[])";
const HOUR = "select coalesce(sum(tickets_sold), 0)::int t, coalesce(sum(revenue), 0)::numeric r from public.get_sales_by_hour(now() - interval '1 day', now() + interval '1 day', $1::uuid[])";
const sales = async (who, ids = null, sql = DAY) => {
  const r = (await as(db, who, () => q(sql, [ids]))).rows[0];
  return `${r.t}/${Number(r.r)}`;
};
const anonErr = await err(() => as(db, null, () => q(DAY, [null])));
ok("anon (sem login) não executa get_sales_by_day", anonErr?.code === "42501", JSON.stringify(anonErr));
ok("anon não executa get_sales_by_hour", (await err(() => as(db, null, () => q(HOUR, [null]))))?.code === "42501");
ok("usuário logado sem papel: nada (mesmo com p_event_ids = NULL)", (await sales(claims(stranger, "stranger@x.com"))) === "0/0");
ok("usuário logado sem papel: nada, mesmo passando os ids", (await sales(claims(stranger, "stranger@x.com"), [evA, evB, evC])) === "0/0");
ok("produtor (dono do evento A) com NULL: só o evento A", (await sales(claims(prodA, "proda@x.com"))) === "2/100");
ok("produtor não lê eventos de terceiros passando os ids", (await sales(claims(prodA, "proda@x.com"), [evA, evB, evC])) === "2/100");
ok("produtor vinculado (event_organizers) vê o evento B", (await sales(claims(prodB, "prodb@x.com"))) === "3/150");
ok("admin vê a plataforma toda (sem pedidos pendentes)", (await sales(claims(adm, "adm@x.com"))) === "6/300");
ok("admin com p_event_ids filtra", (await sales(claims(adm, "adm@x.com"), [evB])) === "3/150");
for (const [i, o] of owners.entries()) {
  ok(`dono da plataforma #${i + 1} (e-mail confirmado) vê tudo`, (await sales(claims(o.id, o.email))) === "6/300");
}
ok("o painel do produtor continua igual (p_event_ids = eventos dele)", (await sales(claims(prodA, "proda@x.com"), [evA])) === "2/100");
ok("get_sales_by_hour segue a mesma regra (produtor)", (await sales(claims(prodA, "proda@x.com"), null, HOUR)) === "2/100");
ok("get_sales_by_hour segue a mesma regra (admin)", (await sales(claims(adm, "adm@x.com"), null, HOUR)) === "6/300");
const service = await (async () => {
  await db.exec("set role service_role");
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ role: "service_role" })]);
  try { return (await q(DAY, [null])).rows[0]; } finally { await db.exec("reset role"); await db.query("select set_config('request.jwt.claims', '', false)"); }
})();
ok("service_role (Edge Functions) vê tudo", `${service.t}/${Number(service.r)}` === "6/300");

console.log(`\nRESULTADO: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
