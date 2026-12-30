// =====================================================================
// Testes SQL — 20261230170000_security_db_hardening.sql (patch A de segurança)
// Como rodar: npm i --no-save @electric-sql/pglite && node supabase/tests/security-db-hardening.test.mjs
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
const MIGRATION = fs.readdirSync(MIGRATIONS_DIR).find((f) => f.includes("security_db_hardening"));
const runMigration = () => db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION), "utf8"));

const user = async (email) => (await one("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [email])).id;
const claims = (id, email) => ({ sub: id, email, role: "authenticated" });
const asService = async (fn) => { await db.exec("set role service_role"); try { return await fn(); } finally { await db.exec("reset role"); } };

const admin = await user("admin@x.com");
await q("insert into public.user_roles (user_id, role) values ($1, 'admin') on conflict do nothing", [admin]);
const producer = await user("produtor@x.com");
await q("insert into public.user_roles (user_id, role) values ($1, 'organizer') on conflict do nothing", [producer]);
const buyer = await user("comprador@x.com");
const A = claims(admin, "admin@x.com"), P = claims(producer, "produtor@x.com"), B = claims(buyer, "comprador@x.com");

const mkEvent = async (title, published = true) => (await one(
  "insert into public.events (organizer_id, title, event_date, event_time, location, venue, published) values ($1,$2,'2027-03-01','22:00','Foz','Arena',$3) returning id",
  [producer, title, published])).id;
const mkBatch = async (event, name, qty, { active = true, status = "active", sort = 0 } = {}) => (await one(
  "insert into public.ticket_batches (event_id, name, price, total_quantity, available_quantity, is_active, status, sector_name, sort_order) values ($1,$2,50,$3,$3,$4,$5,'Geral',$6) returning id",
  [event, name, qty, active, status, sort])).id;

const ev = await mkEvent("Publicado");
const evDraft = await mkEvent("Rascunho", false);
const b1 = await mkBatch(ev, "Lote 1", 10);
const b2 = await mkBatch(ev, "Lote 2", 10, { active: false, status: "inactive", sort: 1 });
const draftBatch = await mkBatch(evDraft, "Lote 1", 10);
const stock = async (id) => (await one("select available_quantity from public.ticket_batches where id=$1", [id])).available_quantity;

console.log("\n== 1) Estoque: consume_batch_tickets só para o servidor");
ok("visitante não executa", (await err(() => as(db, null, () => q("select public.consume_batch_tickets($1, 3)", [b1]))))?.code === "42501");
ok("usuário logado não executa", (await err(() => as(db, B, () => q("select public.consume_batch_tickets($1, 3)", [b1]))))?.code === "42501");
ok("estoque intacto depois das tentativas", (await stock(b1)) === 10);
const neg = await asService(() => one("select public.consume_batch_tickets($1, -5) r", [b1]));
ok("quantidade negativa é recusada (não infla estoque)", neg.r.error === "Quantidade inválida" && (await stock(b1)) === 10, JSON.stringify(neg));
const okConsume = await asService(() => one("select public.consume_batch_tickets($1, 2) r", [b1]));
ok("servidor (service_role) continua baixando estoque — usado pelo webhook", okConsume.r.success === true && (await stock(b1)) === 8);

console.log("\n== 2) Produtor é só leitura");
await q("insert into public.event_organizers (event_id, user_id) values ($1,$2) on conflict do nothing", [ev, producer]);
const order = (await one("insert into public.orders (event_id, buyer_name, buyer_email, quantity, subtotal, service_fee, platform_fee, total_amount, payment_method, payment_status) values ($1,'C','comprador@x.com',1,50,2.5,2.5,52.5,'pix','confirmed') returning id", [ev])).id;
const ticket = (await one("insert into public.tickets (order_id, event_id, batch_id, qr_code, holder_name, holder_email, check_in_status) values ($1,$2,$3,'TICKET-SEC00001-1-AAAAAAAA','C','comprador@x.com','used') returning id", [order, ev, b1])).id;
ok("produtor continua vendo os ingressos do evento", (await as(db, P, () => q("select id from public.tickets where id=$1", [ticket]))).rows.length === 1);
ok("produtor não reabre ingresso usado (0 linhas)", (await as(db, P, () => q("update public.tickets set check_in_status='valid' where id=$1 returning id", [ticket]))).rows.length === 0);
ok("ingresso continua 'used'", (await one("select check_in_status from public.tickets where id=$1", [ticket])).check_in_status === "used");
ok("produtor não vira lote", (await as(db, P, () => one("select public.activate_batch($1) r", [b2]))).r.error === "Não autorizado");
ok("visitante não chama activate_batch", (await err(() => as(db, null, () => q("select public.activate_batch($1)", [b2]))))?.code === "42501");
const act = await as(db, A, () => one("select public.activate_batch($1) r", [b2]));
ok("admin vira lote", act.r.success === true && (await one("select is_active from public.ticket_batches where id=$1", [b2])).is_active === true);
const comboSql = "insert into public.ticket_combos (event_id, title, price, total_quantity, available_quantity) values ($1,'Combo X',80,10,10) returning id";
ok("produtor não cria combo", (await err(() => as(db, P, () => q(comboSql, [ev]))))?.code === "42501");
const combo = await as(db, A, () => one(comboSql, [ev]));
ok("admin cria combo (Criar/Editar evento)", !!combo?.id);
ok("produtor continua vendo o combo do evento", (await as(db, P, () => q("select id from public.ticket_combos where id=$1", [combo.id]))).rows.length === 1);
ok("produtor não altera o combo", (await as(db, P, () => q("update public.ticket_combos set price=1 where id=$1 returning id", [combo.id]))).rows.length === 0);

console.log("\n== 3) Acesso total pelo cargo admin, não pelo e-mail do token");
const superPolicies = (await q("select tablename, policyname from pg_policies where policyname like 'Super Admin%' or (coalesce(qual,'') || coalesce(with_check,'')) like '%lribeiro@easyticket.com%'")).rows;
ok("nenhuma regra libera acesso pelo e-mail fixo", superPolicies.length === 0, JSON.stringify(superPolicies));
const fakeMaster = await user("lribeiro@easyticket.com");
const FM = claims(fakeMaster, "lribeiro@easyticket.com");
ok("e-mail do master sem cargo admin não lê pedidos de ninguém", (await as(db, FM, () => q("select id from public.orders"))).rows.length === 0);
ok("cadastro com o e-mail do master não ganha cargo extra", (await q("select role::text from public.user_roles where user_id=$1", [fakeMaster])).rows.map((r) => r.role).join() === "user");
ok("admin (cargo) lê todos os pedidos", (await as(db, A, () => q("select id from public.orders where id=$1", [order]))).rows.length === 1);
ok("admin (cargo) lê os ingressos", (await as(db, A, () => q("select id from public.tickets where id=$1", [ticket]))).rows.length === 1);

console.log("\n== 4) Funções que visitante não precisa chamar");
for (const [label, sql] of [
  ["has_role (consultar cargo de alguém)", `select public.has_role('${admin}', 'admin')`],
  ["platform_owner_emails (e-mails dos donos)", "select public.platform_owner_emails()"],
  ["is_platform_owner", "select public.is_platform_owner()"],
  ["transfer_ticket", `select public.transfer_ticket('${ticket}', '00000000000')`],
]) ok(`visitante não executa ${label}`, (await err(() => as(db, null, () => q(sql))))?.code === "42501");
ok("usuário logado continua podendo usar has_role (usado nas regras de acesso)", (await err(() => as(db, B, () => q(`select public.has_role('${buyer}', 'admin')`)))) === null);
ok("usuário logado não lê os e-mails dos donos", (await err(() => as(db, B, () => q("select public.platform_owner_emails()"))))?.code === "42501");
ok("is_platform_owner continua funcionando dentro do banco (cortesia master)", (await err(() => as(db, B, () => q("select public.is_platform_owner()")))) === null);

const sector = (c, e) => as(db, c, () => one("select public.current_sector_batch_id($1, 'Geral') id", [e]));
ok("lote atual de evento publicado: visitante vê (página do evento)", (await sector(null, ev)).id !== null);
ok("lote de evento despublicado: visitante não descobre", (await sector(null, evDraft)).id === null);
ok("lote de evento despublicado: admin ainda vê (prepara o evento)", (await sector(A, evDraft)).id === draftBatch);
ok("lote de evento despublicado: produtor do evento ainda vê", await (async () => {
  await q("insert into public.event_organizers (event_id, user_id) values ($1,$2) on conflict do nothing", [evDraft, producer]);
  return (await sector(P, evDraft)).id === draftBatch;
})());
const reserveDraft = await err(async () => {
  const o = (await one("insert into public.orders (event_id, buyer_name, buyer_email, quantity, subtotal, service_fee, platform_fee, total_amount, payment_method, payment_status) values ($1,'X','x@x.com',1,0,0,0,0,'pix','pending') returning id", [evDraft])).id;
  await q("select public.reserve_order_items($1, $2::jsonb, 'X', 'x@x.com', null, null, 10)", [o, JSON.stringify([{ batch_id: draftBatch, quantity: 1 }])]);
});
ok("checkout (reserve_order_items) recusa evento despublicado", reserveDraft?.code === "P0001", JSON.stringify(reserveDraft));

await q("insert into public.event_affiliates (event_id, name, ref_code) values ($1,'Atlética A','atletica'), ($2,'Atlética B','atletica')", [ev, evDraft]);
ok("nome do afiliado de evento publicado continua aparecendo", (await as(db, null, () => one("select public.get_affiliate_name($1,'atletica') n", [ev]))).n === "Atlética A");
ok("nome do afiliado de evento despublicado não aparece", (await as(db, null, () => one("select public.get_affiliate_name($1,'atletica') n", [evDraft]))).n === null);

console.log("\n== 5) Limite de envios (check_rate_limit)");
ok("visitante não usa", (await err(() => as(db, null, () => q("select public.check_rate_limit('k', 3, 3600)"))))?.code === "42501");
ok("usuário logado não usa", (await err(() => as(db, B, () => q("select public.check_rate_limit('k', 3, 3600)"))))?.code === "42501");
const hits = [];
for (let i = 0; i < 4; i++) hits.push((await asService(() => one("select public.check_rate_limit('reset:alguem@x.com', 3, 3600) r"))).r);
ok("libera até o limite e bloqueia o excedente", JSON.stringify(hits) === "[true,true,true,false]", JSON.stringify(hits));
ok("outra chave tem contagem própria", (await asService(() => one("select public.check_rate_limit('reset:outra@x.com', 3, 3600) r"))).r === true);
ok("a chave não fica salva em texto puro", (await q("select 1 from public.rate_limits where key_hash like '%@%'")).rows.length === 0);
await q("update public.rate_limits set window_start = now() - interval '2 hours'");
ok("janela vencida zera a contagem", (await asService(() => one("select public.check_rate_limit('reset:alguem@x.com', 3, 3600) r"))).r === true);
ok("visitante não lê a tabela", (await err(() => as(db, null, () => q("select * from public.rate_limits"))))?.code === "42501");

console.log("\n== Idempotência");
ok("rodar a migration de novo não dá erro", (await err(runMigration)) === null);
ok("e não duplica regras", (await one("select count(*)::int n from pg_policies where policyname like 'Admins full access to %'")).n === 6);

console.log(`\nRESULTADO: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
