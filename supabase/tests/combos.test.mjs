// Testes SQL da Etapa 7.2 — combos promocionais cruzados (Evento 1 + Evento X).
// Como rodar: ver helpers/pglite.mjs (npm i --no-save @electric-sql/pglite && node supabase/tests/combos.test.mjs)
import { MIGRATIONS_DIR, applyMigrations, as, buildDb } from "./helpers/pglite.mjs";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("  ✓", name); } else { fail++; console.log("  ✗", name, extra); } };
async function err(fn) { try { await fn(); return null; } catch (e) { return { code: e.code, message: String(e.message), hint: e.hint }; } }

const MIGRATION = "20261204180000_ticket_combos.sql";
const { db, recent } = await buildDb({ shim: true });
ok("todas as migrations aplicam (inclusive a de combos)", recent.length === 0, JSON.stringify(recent));
ok("migration de combos é idempotente", (await applyMigrations(db, MIGRATIONS_DIR, { only: (f) => f === MIGRATION })).length === 0);

const q = (sql, p) => db.query(sql, p);
const one = async (sql, p) => (await q(sql, p)).rows[0];
const num = async (sql, p) => Number((await q(sql, p)).rows[0].n);
const user = async (email) => (await q("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [email])).rows[0].id;

const creator = await user("creator@x.com");
const other = await user("outro@x.com");
await q("insert into public.user_roles (user_id, role) values ($1,'organizer'), ($2,'organizer')", [creator, other]);
const C = { sub: creator, email: "creator@x.com", role: "authenticated" };
const O = { sub: other, email: "outro@x.com", role: "authenticated" };

const mkEvent = async (title, { owner = creator, feeAbsorbed = false } = {}) =>
  (await one("insert into public.events (organizer_id, title, event_date, event_time, location, venue, fee_absorbed, published) values ($1,$2,'2026-12-20','22:00','Foz','Arena',$3,true) returning id", [owner, title, feeAbsorbed])).id;
const mkBatch = async (event, name, price, qty, { sector = "Geral", sort = 0, active = true, status = "active" } = {}) =>
  (await one(
    `insert into public.ticket_batches (event_id, name, price, total_quantity, available_quantity, sort_order, is_active, status, sector_name)
     values ($1,$2,$3,$4,$4,$5,$6,$7,$8) returning id`, [event, name, price, qty, sort, active, status, sector])).id;
const mkCombo = async (event, o = {}) => {
  const c = { title: "Combo Esquenta + Festa", price: 120, qty: 10, sector: "Geral", auto: false, partnerEvent: null, partnerBatch: null, instructions: null, active: true, ...o };
  return (await one(
    `insert into public.ticket_combos (event_id, title, description, price, total_quantity, available_quantity, primary_sector_name,
       auto_generate_partner_ticket, partner_event_id, partner_batch_id, partner_instructions, is_active)
     values ($1,$2,'Desc',$3,$4,$4,$5,$6,$7,$8,$9,$10) returning id`,
    [event, c.title, c.price, c.qty, c.sector, c.auto, c.partnerEvent, c.partnerBatch, c.instructions, c.active])).id;
};
const mkOrder = async (event) =>
  (await one(
    `insert into public.orders (event_id, buyer_name, buyer_email, buyer_cpf, quantity, subtotal, service_fee, total_amount, payment_method, payment_status)
     values ($1,'Ana Souza','ana@x.com','529.982.247-25',0,0,0,0,'pix','pending') returning id`, [event])).id;
const reserve = (order, items) =>
  q("select public.reserve_order_items($1,$2::jsonb,'Ana Souza','ana@x.com','529.982.247-25',null,10) as r", [order, JSON.stringify(items)]);
const avail = (id) => num("select available_quantity n from public.ticket_batches where id=$1", [id]);
const comboAvail = (id) => num("select available_quantity n from public.ticket_combos where id=$1", [id]);

// Evento 1 (Esquenta) com Pista e VIP; Evento X (Festa Principal) com Pista e Camarote
const ev1 = await mkEvent("Esquenta");
const ev1Pista = await mkBatch(ev1, "Lote 1", 50, 100, { sector: "Pista" });
const ev1Vip = await mkBatch(ev1, "Lote 1", 150, 20, { sector: "VIP", sort: 1 });
const evX = await mkEvent("Festa Principal");
const xPista = await mkBatch(evX, "Lote 1", 80, 3, { sector: "Pista" });
const xPista2 = await mkBatch(evX, "Lote 2", 100, 50, { sector: "Pista", sort: 1, active: false, status: "inactive" });
const xCam = await mkBatch(evX, "Lote 1", 300, 10, { sector: "Camarote", sort: 2 });

console.log("\n== Cadastro do combo (CHECK, gatilho e RLS)");
const autoCombo = await mkCombo(ev1, { title: "  Combo Esquenta + Festa  ", price: 110, qty: 10, sector: "VIP", auto: true, partnerEvent: evX, partnerBatch: xPista });
const extCombo = await mkCombo(ev1, { title: "Combo Bar Parceiro", price: 70, qty: 2, sector: "  Pista ", instructions: "  Apresente este QR Code na portaria do evento parceiro até 01h  " });
const ac = await one("select * from public.ticket_combos where id=$1", [autoCombo]);
ok("título e setor normalizados", ac.title === "Combo Esquenta + Festa" && (await one("select primary_sector_name s from public.ticket_combos where id=$1", [extCombo])).s === "Pista");
ok("instruções aparadas", (await one("select partner_instructions p from public.ticket_combos where id=$1", [extCombo])).p === "Apresente este QR Code na portaria do evento parceiro até 01h");
ok("automático sem evento/lote parceiro => recusado (CHECK)", (await err(() => mkCombo(ev1, { auto: true })))?.code === "23514");
ok("lote parceiro de outro evento => recusado", /não pertence ao evento parceiro/.test((await err(() => mkCombo(ev1, { auto: true, partnerEvent: evX, partnerBatch: ev1Pista })))?.message ?? ""));
ok("evento parceiro = o próprio evento => recusado", (await err(() => mkCombo(ev1, { auto: true, partnerEvent: ev1, partnerBatch: ev1Pista })))?.code === "23514");
ok("preço negativo / quantidade 0 => recusados", !!(await err(() => mkCombo(ev1, { price: -1 }))) && !!(await err(() => mkCombo(ev1, { qty: 0 }))));
const extWithBatch = await mkCombo(ev1, { title: "Externo", auto: false, partnerEvent: evX, partnerBatch: xCam, instructions: "Retire na bilheteria" });
ok("combo externo não guarda lote parceiro (não baixa estoque de ninguém)", (await one("select partner_batch_id b from public.ticket_combos where id=$1", [extWithBatch])).b === null);
await q("delete from public.ticket_combos where id=$1", [extWithBatch]);

const anonCombos = await as(db, null, async () => (await q("select id from public.ticket_combos where event_id=$1", [ev1])).rows.map((r) => r.id));
ok("anon vê os combos ativos", anonCombos.includes(autoCombo) && anonCombos.includes(extCombo));
const hidden = await mkCombo(ev1, { title: "Inativo", active: false });
ok("anon NÃO vê combo inativo", !(await as(db, null, async () => (await q("select id from public.ticket_combos where id=$1", [hidden])).rows.length)));
ok("organizador vê o combo inativo do próprio evento", (await as(db, C, async () => (await q("select id from public.ticket_combos where id=$1", [hidden])).rows.length)) === 1);
await q("update public.events set deleted_at = now() where id=$1", [ev1]);
ok("anon NÃO vê combos de evento excluído", !(await as(db, null, async () => (await q("select id from public.ticket_combos where event_id=$1", [ev1])).rows.length)));
await q("update public.events set deleted_at = null where id=$1", [ev1]);

const insertAs = (claims, event, extra = {}) => as(db, claims, () => mkCombo(event, extra));
ok("organizador cria combo no próprio evento vinculando outro evento seu", !(await err(() => insertAs(C, ev1, { title: "Do painel", auto: true, partnerEvent: evX, partnerBatch: xCam }))));
const evAlheio = await mkEvent("Evento de outro", { owner: other });
const loteAlheio = await mkBatch(evAlheio, "Lote 1", 10, 10);
ok("organizador NÃO vincula evento parceiro que não organiza", (await err(() => insertAs(C, ev1, { auto: true, partnerEvent: evAlheio, partnerBatch: loteAlheio })))?.code === "42501");
ok("outro organizador NÃO cria combo no meu evento", !!(await err(() => insertAs(O, ev1, { title: "Invasor" }))));
ok("anon NÃO cria combo", !!(await err(() => as(db, null, () => mkCombo(ev1)))));
ok("outro organizador NÃO altera meu combo", (await as(db, O, async () => (await q("update public.ticket_combos set price = 1 where id=$1", [autoCombo])).affectedRows)) === 0);
await q("delete from public.ticket_combos where title = 'Do painel'");

console.log("\n== Reserva de combo COM ingresso automático do Evento X");
const o1 = await mkOrder(ev1);
const r1 = (await reserve(o1, [{ combo_id: autoCombo, quantity: 2 }])).rows[0].r;
ok("baixa o estoque do combo (10 -> 8) e do lote parceiro (3 -> 1)", (await comboAvail(autoCombo)) === 8 && (await avail(xPista)) === 1);
ok("não mexe nos lotes do Evento 1", (await avail(ev1Vip)) === 20 && (await avail(ev1Pista)) === 100);
const t1 = (await q("select event_id, sector_name, batch_id, combo_id, combo_title, partner_instructions, qr_code from public.tickets where order_id=$1 order by event_id = $2 desc", [o1, ev1])).rows;
ok("2 unidades => 4 ingressos independentes (2 do Evento 1 + 2 do Evento X)", t1.length === 4 && t1.filter((t) => t.event_id === ev1).length === 2 && t1.filter((t) => t.event_id === evX).length === 2);
ok("ingresso do Evento 1 no setor do combo, sem lote", t1.filter((t) => t.event_id === ev1).every((t) => t.sector_name === "VIP" && t.batch_id === null));
ok("ingresso do Evento X no lote/setor parceiro", t1.filter((t) => t.event_id === evX).every((t) => t.sector_name === "Pista" && t.batch_id === xPista));
ok("todos com o selo do combo e QR Codes únicos", t1.every((t) => t.combo_title === "Combo Esquenta + Festa" && t.combo_id === autoCombo) && new Set(t1.map((t) => t.qr_code)).size === 4);
ok("combo automático não leva instruções no ingresso", t1.every((t) => t.partner_instructions === null));
const i1 = await one("select * from public.order_items where order_id=$1", [o1]);
ok("item do pedido guarda a foto do combo (tipo, lote parceiro, setor)", i1.item_type === "combo" && i1.combo_id === autoCombo && i1.batch_id === null && i1.partner_batch_id === xPista && i1.partner_sector_name === "Pista" && i1.auto_partner_ticket === true && Number(i1.unit_price) === 110);
const o1row = await one("select quantity, subtotal, service_fee, total_amount from public.orders where id=$1", [o1]);
ok("pedido: 2 combos x R$ 110 = 220 + taxa 11 = 231", o1row.quantity === 2 && Number(o1row.subtotal) === 220 && Number(o1row.service_fee) === 11 && Number(o1row.total_amount) === 231, JSON.stringify(o1row));
ok("resposta traz os 4 ingressos com o evento de cada um", r1.tickets.length === 4 && r1.items[0].type === "combo" && r1.items[0].partner_sector_name === "Pista");

console.log("\n== Rollback quando o estoque do Evento X esgota");
const snap = async () => JSON.stringify({
  b: (await q("select id, available_quantity, status from public.ticket_batches where event_id in ($1,$2) order by id", [ev1, evX])).rows,
  c: (await q("select id, available_quantity from public.ticket_combos where id = any($1::uuid[]) order by id", [[autoCombo, extCombo]])).rows,
});
const s0 = await snap();
const o2 = await mkOrder(ev1);
const e2 = await err(() => reserve(o2, [{ batch_id: ev1Pista, quantity: 2 }, { combo_id: autoCombo, quantity: 2 }]));
ok("só resta 1 no lote parceiro: erro claro", e2?.hint === "partner_insufficient_stock" && /evento parceiro tem apenas 1 ingresso/.test(e2.message), JSON.stringify(e2));
ok("…e NADA mudou (nem o setor avulso do Evento 1, nem o combo)", (await snap()) === s0);
ok("…sem itens nem ingressos", await num("select count(*) n from public.order_items where order_id=$1", [o2]) === 0 && await num("select count(*) n from public.tickets where order_id=$1", [o2]) === 0);

const twin = await mkCombo(ev1, { title: "Outro combo, mesmo lote", price: 90, qty: 5, auto: true, partnerEvent: evX, partnerBatch: xPista });
const e3 = await err(() => reserve(o2, [{ combo_id: autoCombo, quantity: 1 }, { combo_id: twin, quantity: 1 }]));
ok("dois combos no mesmo lote parceiro somam a demanda (1 + 1 > 1)", e3?.hint === "partner_insufficient_stock", JSON.stringify(e3));
ok("…rollback total", (await snap()) === s0 && (await comboAvail(twin)) === 5);
await q("delete from public.ticket_combos where id=$1", [twin]);

await q("update public.ticket_combos set is_active = false where id=$1", [autoCombo]);
ok("combo inativo => recusado", (await err(() => reserve(o2, [{ combo_id: autoCombo, quantity: 1 }])))?.hint === "combo_unavailable");
await q("update public.ticket_combos set is_active = true where id=$1", [autoCombo]);
const foreignCombo = await mkCombo(evX, { title: "Combo do outro evento" });
ok("combo de outro evento => recusado", /não pertence a este evento/.test((await err(() => reserve(o2, [{ combo_id: foreignCombo, quantity: 1 }])))?.message ?? ""));
ok("combo esgotado => recusado", /restam apenas 2 unidade/.test((await err(() => reserve(o2, [{ combo_id: extCombo, quantity: 3 }])))?.message ?? ""));
for (const [label, items] of [
  ["batch_id e combo_id no mesmo item", [{ batch_id: ev1Pista, combo_id: extCombo, quantity: 1 }]],
  ["nenhum dos dois", [{ quantity: 1 }]],
  ["combo_id inválido", [{ combo_id: "abc", quantity: 1 }]],
  ["quantidade 0", [{ combo_id: extCombo, quantity: 0 }]],
]) ok(`itens inválidos (${label}) => 22023`, (await err(() => reserve(o2, items)))?.code === "22023");
ok("limite de 10 por pedido soma combos e setores", /Máximo de 10/.test((await err(() => reserve(o2, [{ batch_id: ev1Pista, quantity: 9 }, { combo_id: extCombo, quantity: 2 }])))?.message ?? ""));
ok("estoque intacto depois das recusas", (await snap()) === s0);

console.log("\n== Combo SEM ingresso automático (parceiro externo) + setor avulso no mesmo carrinho");
const r2 = (await reserve(o2, [{ batch_id: ev1Pista, quantity: 2 }, { combo_id: extCombo, quantity: 1 }])).rows[0].r;
ok("baixa só o estoque do combo e do setor avulso", (await comboAvail(extCombo)) === 1 && (await avail(ev1Pista)) === 98 && (await avail(xPista)) === 1 && (await avail(xCam)) === 10);
const t2 = (await q("select event_id, sector_name, batch_id, combo_title, partner_instructions from public.tickets where order_id=$1", [o2])).rows;
ok("3 ingressos, todos do Evento 1 (2 avulsos + 1 do combo)", t2.length === 3 && t2.every((t) => t.event_id === ev1));
const comboTicket = t2.find((t) => t.combo_title);
ok("ingresso do combo: setor do combo, selo e instruções do parceiro", comboTicket?.sector_name === "Pista" && comboTicket.batch_id === null && comboTicket.combo_title === "Combo Bar Parceiro" && /portaria do evento parceiro/.test(comboTicket.partner_instructions));
ok("avulsos sem selo de combo", t2.filter((t) => !t.combo_title).length === 2 && t2.filter((t) => !t.combo_title).every((t) => t.partner_instructions === null));
ok("pedido: 2 x 50 + 70 = 170 + 8,50", Number(r2.subtotal) === 170 && Number(r2.service_fee) === 8.5 && Number(r2.total_amount) === 178.5 && r2.quantity === 3);

console.log("\n== Virada de lote no evento parceiro");
const o3 = await mkOrder(ev1);
await reserve(o3, [{ combo_id: autoCombo, quantity: 1 }]);
ok("lote parceiro zerou => sold_out e o Lote 2 da Pista do Evento X entra à venda", (await avail(xPista)) === 0 &&
  (await one("select status from public.ticket_batches where id=$1", [xPista])).status === "sold_out" &&
  (await one("select status from public.ticket_batches where id=$1", [xPista2])).status === "active");
ok("…e o combo (preso ao Lote 1) fica sem estoque do parceiro", (await err(async () => reserve(await mkOrder(ev1), [{ combo_id: autoCombo, quantity: 1 }])))?.hint === "partner_insufficient_stock");

console.log("\n== Expiração devolve combo + lote parceiro, uma única vez");
const comboBefore = await comboAvail(autoCombo);
const pBefore = await avail(xPista);
await q("update public.orders set created_at = now() - interval '20 minutes' where id in ($1,$2)", [o1, o2]);
await q("select public.cleanup_expired_orders()");
ok("combo automático: +2 no combo e +2 no lote parceiro", (await comboAvail(autoCombo)) === comboBefore + 2 && (await avail(xPista)) === pBefore + 2, `${await comboAvail(autoCombo)} ${await avail(xPista)}`);
ok("Lote 1 parceiro recebe o estoque mas não volta a 'active' (o Lote 2 já está ativo no setor)", (await one("select status from public.ticket_batches where id=$1", [xPista])).status === "sold_out");
ok("combo externo: +1 no combo e +2 no setor avulso; Camarote do parceiro intacto", (await comboAvail(extCombo)) === 2 && (await avail(ev1Pista)) === 100 && (await avail(xCam)) === 10);
ok("ingressos dos dois eventos apagados", await num("select count(*) n from public.tickets where order_id in ($1,$2)", [o1, o2]) === 0);
await q("select public.cleanup_expired_orders()");
ok("rodar o cleanup de novo não devolve outra vez", (await comboAvail(autoCombo)) === comboBefore + 2 && (await comboAvail(extCombo)) === 2);

// A devolução usa a "foto" do item, mesmo que o organizador troque o lote parceiro depois
const o4 = await mkOrder(ev1);
await reserve(o4, [{ combo_id: autoCombo, quantity: 1 }]);
await q("update public.ticket_combos set partner_batch_id = $2 where id=$1", [autoCombo, xCam]);
const pista4 = await avail(xPista), cam4 = await avail(xCam);
await q("update public.orders set created_at = now() - interval '20 minutes' where id=$1", [o4]);
await q("select public.cleanup_expired_orders()");
ok("lote parceiro trocado depois da compra: devolve ao lote da compra", (await avail(xPista)) === pista4 + 1 && (await avail(xCam)) === cam4);
await q("update public.ticket_combos set partner_batch_id = $2 where id=$1", [autoCombo, xPista]);

console.log("\n== Re-emissão (pago depois de expirar): emissão dupla x simples");
await q("update public.orders set payment_status='confirmed' where id in ($1,$2)", [o1, o2]);
const buyer = await user("ana@x.com");
const re1 = (await one("select public.reissue_order_tickets($1,$2) r", [o1, buyer])).r;
const rt1 = (await q("select event_id, sector_name, combo_title, user_id from public.tickets where order_id=$1", [o1])).rows;
ok("combo automático: 2 unidades => 4 ingressos (2 + 2 no parceiro)", re1.issued === 4 && rt1.filter((t) => t.event_id === evX).length === 2 && rt1.every((t) => t.combo_title && t.user_id === buyer));
ok("baixa de novo combo e lote parceiro", (await comboAvail(autoCombo)) === comboBefore && (await avail(xPista)) === pBefore);
const re2 = (await one("select public.reissue_order_tickets($1) r", [o2])).r;
const rt2 = (await q("select event_id, combo_title, partner_instructions from public.tickets where order_id=$1", [o2])).rows;
ok("combo externo + 2 avulsos => 3 ingressos, 1 com instruções", re2.issued === 3 && rt2.every((t) => t.event_id === ev1) && rt2.filter((t) => t.partner_instructions).length === 1);
ok("chamar de novo não duplica", (await one("select public.reissue_order_tickets($1) r", [o1])).r.already_has_tickets === true);

console.log("\n== Evento/lote parceiro apagado");
const evTmp = await mkEvent("Parceiro temporário");
const bTmp = await mkBatch(evTmp, "Lote 1", 10, 10);
const comboTmp = await mkCombo(ev1, { title: "Combo temporário", auto: true, partnerEvent: evTmp, partnerBatch: bTmp });
await q("delete from public.ticket_batches where id=$1", [bTmp]);
const ct = await one("select auto_generate_partner_ticket a, is_active i, partner_event_id p from public.ticket_combos where id=$1", [comboTmp]);
ok("apagar o lote parceiro não é bloqueado: o combo sai de venda e perde a emissão automática", ct.a === false && ct.i === false && ct.p === evTmp);
ok("combo de evento parceiro excluído (soft delete) não vende", await (async () => {
  const c2 = await mkCombo(ev1, { title: "Combo soft", auto: true, partnerEvent: evX, partnerBatch: xCam });
  await q("update public.events set deleted_at = now() where id=$1", [evX]);
  const e = await err(async () => reserve(await mkOrder(ev1), [{ combo_id: c2, quantity: 1 }]));
  await q("update public.events set deleted_at = null where id=$1", [evX]);
  return e?.hint === "combo_unavailable";
})());

console.log("\n== Permissões das funções");
for (const fn of ["issue_order_item_tickets(gen_random_uuid(),'a','b',null,null,0)", "reserve_order_items(gen_random_uuid(),'[]'::jsonb,'a','b')", "release_order_items(gen_random_uuid())", "reissue_order_tickets(gen_random_uuid())"]) {
  ok(`usuário logado NÃO executa ${fn.split("(")[0]}`, !!(await err(() => as(db, C, () => q(`select public.${fn}`)))));
}

console.log(`\nRESULTADO: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
