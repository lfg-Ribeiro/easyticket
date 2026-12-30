// =====================================================================
// Testes SQL — 20261230190000_security_roles_hardening.sql (patch C de segurança)
// Como rodar: npm i --no-save @electric-sql/pglite && node supabase/tests/security-roles-hardening.test.mjs
// =====================================================================
import fs from "node:fs";
import path from "node:path";
import { MIGRATIONS_DIR, as, buildDb } from "./helpers/pglite.mjs";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("  ✓", name); } else { fail++; console.log("  ✗", name, extra); } };
async function err(fn) { try { await fn(); return null; } catch (e) { return { code: e.code, message: String(e.message) }; } }

const { db, recent } = await buildDb();
ok("todas as migrations aplicam sem erro", recent.length === 0, JSON.stringify(recent));
const q = (sql, p) => db.query(sql, p);
const one = async (sql, p) => (await q(sql, p)).rows[0];
const file = (part) => path.join(MIGRATIONS_DIR, fs.readdirSync(MIGRATIONS_DIR).find((f) => f.includes(part)));
const runMigration = () => db.exec(fs.readFileSync(file("security_roles_hardening"), "utf8"));

const user = async (email) => (await one("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [email])).id;
const claims = (id, email) => ({ sub: id, email, role: "authenticated" });
const addRole = (id, role) => q("insert into public.user_roles (user_id, role) values ($1, $2) on conflict do nothing", [id, role]);
const dropRole = (id, role) => q("delete from public.user_roles where user_id = $1 and role = $2", [id, role]);

const admin = await user("admin@x.com"); await addRole(admin, "admin");
const creator = await user("criador@x.com"); await addRole(creator, "organizer");
const linked = await user("vinculado@x.com"); await addRole(linked, "organizer");
const buyer = await user("comprador@x.com");
const master = await user("lribeiro@easyticket.com"); // e-mail da conta master, SEM cargo admin
const A = claims(admin, "admin@x.com"), C = claims(creator, "criador@x.com"), L = claims(linked, "vinculado@x.com");
const B = claims(buyer, "comprador@x.com"), M = claims(master, "lribeiro@easyticket.com");

const ev = (await one("insert into public.events (organizer_id, title, event_date, event_time, location, venue, published) values ($1,'Rascunho do produtor','2027-05-01','22:00','Foz','Arena',false) returning id", [creator])).id;
const evOther = (await one("insert into public.events (organizer_id, title, event_date, event_time, location, venue) values ($1,'Evento de outro','2027-06-01','22:00','Foz','Arena') returning id", [admin])).id;
await q("insert into public.event_organizers (event_id, user_id) values ($1,$2)", [ev, linked]);
const batch = (await one("insert into public.ticket_batches (event_id, name, price, total_quantity, available_quantity, is_active, status) values ($1,'Lote 1',50,100,99,true,'active') returning id", [ev])).id;
const otherBatch = (await one("insert into public.ticket_batches (event_id, name, price, total_quantity, available_quantity, is_active, status) values ($1,'Lote 1',50,100,100,true,'active') returning id", [evOther])).id;
const order = (await one("insert into public.orders (event_id, buyer_name, buyer_email, quantity, subtotal, service_fee, platform_fee, total_amount, payment_method, payment_status) values ($1,'Compradora','comprador@x.com',1,50,2.5,2.5,52.5,'pix','confirmed') returning id", [ev])).id;
await q("insert into public.tickets (order_id, event_id, batch_id, qr_code, holder_name, holder_email) values ($1,$2,$3,'TICKET-ROLE0001-1-AAAAAAAA','Compradora','comprador@x.com')", [order, ev, batch]);

const sees = async (c) => {
  const r = await as(db, c, async () => ({
    event: (await q("select id from public.events where id=$1", [ev])).rows.length === 1,
    tickets: (await q("select id from public.tickets where event_id=$1", [ev])).rows.length,
    sales: (await q("select coalesce(sum(tickets_sold),0)::int n from public.get_sales_by_day(now() - interval '1 day', now() + interval '1 day', null)")).rows[0].n,
    hourly: (await q("select coalesce(sum(tickets_sold),0)::int n from public.get_sales_by_hour(now() - interval '1 day', now() + interval '1 day', null)")).rows[0].n,
    affiliates: (await q("select public.can_manage_event_affiliates($1) ok", [ev])).rows[0].ok,
    courtesy: (await q("select public.can_issue_courtesy($1) ok", [ev])).rows[0].ok,
  }));
  return r;
};

console.log("\n== 1) has_role só sobre a própria conta");
ok("usuário vê o próprio cargo", (await as(db, C, () => one("select public.has_role($1,'organizer') r", [creator]))).r === true);
ok("usuário NÃO descobre o cargo de outra pessoa", (await as(db, B, () => one("select public.has_role($1,'admin') r", [admin]))).r === false);
ok("nem produtor descobre o cargo do admin", (await as(db, C, () => one("select public.has_role($1,'admin') r", [admin]))).r === false);
ok("o servidor (sem usuário logado) consulta qualquer conta", (await one("select public.has_role($1,'admin') r", [admin])).r === true);
ok("as regras de acesso do admin continuam valendo (lê o pedido)", (await as(db, A, () => q("select id from public.orders where id=$1", [order]))).rows.length === 1);

console.log("\n== 2) Produtor = cargo + vínculo");
const cOn = await sees(C);
ok("dono do evento com cargo: vê evento, ingressos, vendas (dia e hora), afiliados e cortesia",
  cOn.event && cOn.tickets === 1 && cOn.sales === 1 && cOn.hourly === 1 && cOn.affiliates && cOn.courtesy, JSON.stringify(cOn));
const lOn = await sees(L);
ok("produtor vinculado com cargo: mesmo acesso", lOn.event && lOn.tickets === 1 && lOn.sales === 1 && lOn.affiliates && lOn.courtesy, JSON.stringify(lOn));

await dropRole(creator, "organizer");
const cOff = await sees(C);
ok("dono do evento SEM cargo (removido em Gestão de Acessos): não vê mais nada",
  !cOff.event && cOff.tickets === 0 && cOff.sales === 0 && cOff.hourly === 0 && !cOff.affiliates && !cOff.courtesy, JSON.stringify(cOff));
await dropRole(linked, "organizer");
const lOff = await sees(L);
ok("produtor vinculado SEM cargo: também não", !lOff.event && lOff.tickets === 0 && lOff.sales === 0 && !lOff.affiliates, JSON.stringify(lOff));
await addRole(creator, "organizer");
ok("devolvendo o cargo, o acesso volta", (await sees(C)).event === true);

const aOn = await sees(A);
ok("admin continua vendo tudo", aOn.event && aOn.tickets === 1 && aOn.sales >= 1 && aOn.affiliates, JSON.stringify(aOn));
ok("comprador comum não vê vendas nem o rascunho", await (async () => { const b = await sees(B); return !b.event && b.sales === 0 && !b.affiliates; })());

console.log("\n== 3) E-mail fixo da conta master não dá acesso");
const mOff = await sees(M);
// O e-mail também está na lista de donos da plataforma (is_platform_owner, com e-mail confirmado):
// por desenho, dono vê vendas, ingressos e cortesias. O que o e-mail sozinho dava a mais — gerir
// afiliados e ver rascunho de produtor — saiu.
ok("e-mail do master SEM cargo admin: não gere afiliados nem vê rascunho de produtor", !mOff.event && !mOff.affiliates, JSON.stringify(mOff));
const comboSql = "insert into public.ticket_combos (event_id, title, price, total_quantity, available_quantity, auto_generate_partner_ticket, partner_event_id, partner_batch_id) values ($1,'Combo parceiro',80,10,10,true,$2,$3) returning id";
await addRole(master, "admin");
ok("master com o cargo admin (como em produção) vincula evento parceiro no combo",
  (await err(() => as(db, M, () => q(comboSql, [ev, evOther, otherBatch])))) === null);
await dropRole(master, "admin");
ok("sem o cargo, o e-mail sozinho não vincula (nem cria combo)",
  (await err(() => as(db, M, () => q(comboSql, [ev, evOther, otherBatch]))))?.code === "42501");
ok("nenhuma função ou regra do banco usa mais o e-mail fixo (exceto a lista de donos)",
  (await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f' and p.proname <> 'platform_owner_emails'
              and pg_get_functiondef(p.oid) ilike '%lribeiro@easyticket.com%'
            union all
            select policyname from pg_policies where coalesce(qual,'') || coalesce(with_check,'') ilike '%lribeiro%'`)).rows.length === 0);

console.log("\n== Espelho do drizzle e idempotência");
await db.exec(fs.readFileSync(file("drizzle_0001_event_organizers"), "utf8"));
ok("rodar o espelho drizzle_0001 de novo não traz a versão antiga de is_event_organizer",
  (await one("select obj_description('public.is_event_organizer(uuid)'::regprocedure, 'pg_proc') d")).d?.startsWith("security:roles-v1"));
ok("…nem a regra antiga de eventos do produtor",
  !(await one("select qual from pg_policies where tablename='events' and policyname='Organizers view own or linked events'")).qual.includes("organizer_id"));
await dropRole(creator, "organizer");
ok("…e o dono sem cargo continua sem acesso", (await sees(C)).event === false);
ok("rodar a migration de novo não dá erro", (await err(runMigration)) === null);

console.log(`\nRESULTADO: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
