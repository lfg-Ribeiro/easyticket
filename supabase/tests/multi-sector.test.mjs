// Testes SQL da Etapa 7.1 — múltiplos setores (Pista, VIP, Camarote…) — ver helpers/pglite.mjs para como rodar.
import { MIGRATIONS_DIR, SUPABASE_DEFAULT_PRIVS, applyMigrations, as, newDb } from "./helpers/pglite.mjs";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("  ✓", name); } else { fail++; console.log("  ✗", name, extra); } };
async function err(fn) { try { await fn(); return null; } catch (e) { return { code: e.code, message: String(e.message), hint: e.hint }; } }

const MIGRATION = "20261204150000_multi_sector_tickets.sql";

// --- Banco "de produção" antes da migration (dados legados), depois aplica a migration ---
const db = await newDb();
await db.exec(SUPABASE_DEFAULT_PRIVS);
const base = await applyMigrations(db, MIGRATIONS_DIR, { only: (f) => f < "20261118" });
if (base.length) throw new Error(JSON.stringify(base));
const before = await applyMigrations(db, MIGRATIONS_DIR, { only: (f) => f >= "20261118" && f < MIGRATION });
ok("migrations anteriores aplicam", before.length === 0, JSON.stringify(before));

const q = (sql, p) => db.query(sql, p);
const one = async (sql, p) => (await q(sql, p)).rows[0];
const num = async (sql, p) => Number((await q(sql, p)).rows[0].n);
const user = async (email) => (await q("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [email])).rows[0].id;
const creator = await user("creator@x.com");
await q("insert into public.user_roles (user_id, role) values ($1,'organizer')", [creator]);

const mkEvent = async (title, { feeAbsorbed = false } = {}) =>
  (await one("insert into public.events (organizer_id, title, event_date, event_time, location, venue, fee_absorbed) values ($1,$2,'2026-12-20','22:00','Foz','Arena',$3) returning id", [creator, title, feeAbsorbed])).id;
const mkBatch = async (event, name, price, qty, { sector, sort = 0, active = false, status = "active" } = {}) =>
  (await one(
    `insert into public.ticket_batches (event_id, name, price, total_quantity, available_quantity, sort_order, is_active, status ${sector !== undefined ? ", sector_name" : ""})
     values ($1,$2,$3,$4,$4,$5,$6,$7 ${sector !== undefined ? ", $8" : ""}) returning id`,
    sector !== undefined ? [event, name, price, qty, sort, active, status, sector] : [event, name, price, qty, sort, active, status],
  )).id;
const mkOrder = async (event, { status = "pending", ageMinutes = 0, email = "buyer@x.com" } = {}) =>
  (await one(
    `insert into public.orders (event_id, buyer_name, buyer_email, buyer_cpf, quantity, subtotal, service_fee, total_amount, payment_method, payment_status, created_at)
     values ($1,'Ana Souza',$2,'529.982.247-25',0,0,0,0,'pix',$3, now() - ($4 || ' minutes')::interval) returning id`,
    [event, email, status, String(ageMinutes)],
  )).id;
const avail = async (batch) => num("select available_quantity n from public.ticket_batches where id=$1", [batch]);
const statusOf = async (batch) => (await one("select status from public.ticket_batches where id=$1", [batch])).status;

// --- Dados legados (antes da migration): evento com 2 lotes e um pedido pago com 3 ingressos ---
console.log("\n== Retrocompatibilidade e backfill");
const legacyEvent = await mkEvent("Festa Antiga");
const legacyB1 = await mkBatch(legacyEvent, "Lote 1", 50, 100, { sort: 0, active: true });
const legacyB2 = await mkBatch(legacyEvent, "Lote 2", 70, 100, { sort: 1, status: "inactive" });
const legacyOrder = (await one(
  `insert into public.orders (event_id, buyer_name, buyer_email, quantity, subtotal, service_fee, total_amount, payment_method, payment_status)
   values ($1,'Bruno','b@x.com',3,150,7.5,157.5,'pix','confirmed') returning id`, [legacyEvent])).id;
for (let i = 1; i <= 3; i++) {
  await q("insert into public.tickets (order_id, event_id, batch_id, qr_code, holder_name, holder_email) values ($1,$2,$3,$4,'Bruno','b@x.com')",
    [legacyOrder, legacyEvent, legacyB1, `TICKET-LEGACY-${i}`]);
}

// Aplica a migration e as posteriores (ex.: combos da Etapa 7.2, que reescreve as mesmas RPCs):
// os testes abaixo valem para a versão ATUAL das funções.
const applied = await applyMigrations(db, MIGRATIONS_DIR, { only: (f) => f >= MIGRATION });
ok("migration aplica sem erro", applied.length === 0, JSON.stringify(applied));
const again = await applyMigrations(db, MIGRATIONS_DIR, { only: (f) => f >= MIGRATION });
ok("migration é idempotente (rodar de novo não dá erro)", again.length === 0, JSON.stringify(again));

ok("lotes antigos ficam no setor 'Geral'", await num("select count(*) n from public.ticket_batches where event_id=$1 and sector_name='Geral'", [legacyEvent]) === 2);
ok("ingressos antigos ficam no setor 'Geral'", await num("select count(*) n from public.tickets where order_id=$1 and sector_name='Geral'", [legacyOrder]) === 3);
const legacyItems = (await q("select * from public.order_items where order_id=$1", [legacyOrder])).rows;
ok("pedido antigo ganha 1 item (3 ingressos, R$ 50,00 cada)", legacyItems.length === 1 && legacyItems[0].quantity === 3 && Number(legacyItems[0].unit_price) === 50 && legacyItems[0].batch_id === legacyB1);
ok("backfill não duplica itens ao rodar de novo", await num("select count(*) n from public.order_items where order_id=$1", [legacyOrder]) === 1);

console.log("\n== Nome do setor");
const ev = await mkEvent("Festival Multi-Setor");
const pista1 = await mkBatch(ev, "Lote 1", 50, 10, { sector: "  Pista  ", sort: 0, active: true });
const pista2 = await mkBatch(ev, "Lote 2", 70, 10, { sector: "Pista", sort: 1, status: "inactive" });
const vip1 = await mkBatch(ev, "Lote 1", 150, 3, { sector: "VIP", sort: 2, active: true });
const vip2 = await mkBatch(ev, "Lote 2", 200, 5, { sector: "VIP", sort: 3, status: "inactive" });
const cam1 = await mkBatch(ev, "Lote 1", 300, 2, { sector: "Camarote", sort: 4, active: true });
ok("espaços são aparados ('  Pista  ' -> 'Pista')", (await one("select sector_name from public.ticket_batches where id=$1", [pista1])).sector_name === "Pista");
ok("setor vazio vira 'Geral'", (await one("select sector_name from public.ticket_batches where id=$1", [await mkBatch(ev, "Extra", 10, 1, { sector: "   ", sort: 9 })])).sector_name === "Geral");
ok("setor com mais de 40 caracteres é cortado", (await one("select char_length(sector_name) n from public.ticket_batches where id=$1", [await mkBatch(ev, "X", 1, 1, { sector: "S".repeat(60), sort: 10 })])).n === 40);
await q("delete from public.ticket_batches where event_id=$1 and sort_order >= 9", [ev]);

console.log("\n== Lote à venda por setor (simultâneos)");
const cur = async (sector) => (await one("select public.current_sector_batch_id($1,$2) id", [ev, sector])).id;
ok("cada setor tem o seu lote à venda ao mesmo tempo", (await cur("Pista")) === pista1 && (await cur("VIP")) === vip1 && (await cur("Camarote")) === cam1);
ok("setor inexistente => nenhum lote", (await cur("Backstage")) === null);
ok("anon pode consultar o lote à venda", (await as(db, null, () => q("select public.current_sector_batch_id($1,'VIP') id", [ev]))).rows[0].id === vip1);

console.log("\n== Reserva atômica multi-setor (sucesso)");
const reserve = (order, items, { max } = {}) =>
  q("select public.reserve_order_items($1,$2::jsonb,'Ana Souza','ana@x.com','529.982.247-25',$3,$4) as r", [order, JSON.stringify(items), creator, max ?? 10]);
const o1 = await mkOrder(ev);
const r1 = (await reserve(o1, [{ batch_id: pista1, quantity: 2 }, { batch_id: vip1, quantity: 1 }])).rows[0].r;
ok("devolve itens com preço do banco, setor e lote", r1.items.length === 2 &&
  r1.items.some((i) => i.sector_name === "Pista" && Number(i.unit_price) === 50 && i.quantity === 2) &&
  r1.items.some((i) => i.sector_name === "VIP" && Number(i.unit_price) === 150 && i.quantity === 1));
ok("baixa o estoque de cada setor", (await avail(pista1)) === 8 && (await avail(vip1)) === 2);
ok("não mexe em setor que não foi comprado", (await avail(cam1)) === 2);
const t1 = (await q("select sector_name, batch_id, qr_code, holder_cpf, user_id from public.tickets where order_id=$1 order by sector_name", [o1])).rows;
ok("1 ingresso (QR) por unidade, com setor e lote gravados", t1.length === 3 &&
  t1.filter((t) => t.sector_name === "Pista" && t.batch_id === pista1).length === 2 && t1.filter((t) => t.sector_name === "VIP" && t.batch_id === vip1).length === 1);
ok("QR no formato TICKET-…, únicos", t1.every((t) => /^TICKET-[0-9A-F]{8}-\d+-[0-9A-F]{8}$/.test(t.qr_code)) && new Set(t1.map((t) => t.qr_code)).size === 3);
ok("CPF só com dígitos e user_id do comprador", t1.every((t) => t.holder_cpf === "52998224725" && t.user_id === creator));
const o1row = await one("select quantity, subtotal, service_fee, platform_fee, total_amount from public.orders where id=$1", [o1]);
ok("pedido recalculado com os preços do banco: 3 ingressos, R$ 250 + 5% (12,50) = 262,50",
  o1row.quantity === 3 && Number(o1row.subtotal) === 250 && Number(o1row.service_fee) === 12.5 && Number(o1row.platform_fee) === 12.5 && Number(o1row.total_amount) === 262.5, JSON.stringify(o1row));
ok("itens gravados em order_items", await num("select count(*) n from public.order_items where order_id=$1", [o1]) === 2);
ok("resposta traz os QR Codes", r1.tickets.length === 3 && Number(r1.total_amount) === 262.5);

console.log("\n== Rollback atômico (qualquer setor sem estoque => nada é gravado)");
const snapshot = async () => JSON.stringify((await q("select id, available_quantity, status from public.ticket_batches where event_id=$1 order by id", [ev])).rows);
const s0 = await snapshot();
const o2 = await mkOrder(ev);
const e2 = await err(() => reserve(o2, [{ batch_id: pista1, quantity: 2 }, { batch_id: vip1, quantity: 5 }]));
ok("VIP sem estoque: erro claro citando o setor", e2?.code === "P0001" && /Setor VIP: restam apenas 2/.test(e2.message) && e2.hint === "insufficient_stock", JSON.stringify(e2));
ok("…e a Pista NÃO foi baixada (rollback total do estoque)", (await snapshot()) === s0);
ok("…sem itens nem ingressos gravados", await num("select count(*) n from public.order_items where order_id=$1", [o2]) === 0 && await num("select count(*) n from public.tickets where order_id=$1", [o2]) === 0);
ok("…e o pedido continua zerado/pendente", await num("select total_amount n from public.orders where id=$1", [o2]) === 0 && (await one("select payment_status from public.orders where id=$1", [o2])).payment_status === "pending");

const e3 = await err(() => reserve(o2, [{ batch_id: pista2, quantity: 1 }]));
ok("lote que não está à venda no setor (Lote 2 com Lote 1 ainda ativo) => recusado", e3?.hint === "batch_unavailable" && /Setor Pista: o Lote 2 não está mais à venda/.test(e3.message), JSON.stringify(e3));
const otherEv = await mkEvent("Outro Evento");
const foreign = await mkBatch(otherEv, "Lote 1", 1, 50, { sector: "Pista", active: true });
ok("lote de outro evento => recusado", /não pertence a este evento/.test((await err(() => reserve(o2, [{ batch_id: foreign, quantity: 1 }])))?.message ?? ""));
ok("lote inexistente => recusado", /não pertence a este evento/.test((await err(() => reserve(o2, [{ batch_id: "00000000-0000-0000-0000-000000000000", quantity: 1 }])))?.message ?? ""));
for (const [label, items] of [
  ["lista vazia", []],
  ["não é lista", { batch_id: pista1, quantity: 1 }],
  ["quantidade 0", [{ batch_id: pista1, quantity: 0 }]],
  ["quantidade negativa", [{ batch_id: pista1, quantity: -2 }]],
  ["quantidade fracionária", [{ batch_id: pista1, quantity: 1.5 }]],
  ["quantidade texto", [{ batch_id: pista1, quantity: "dois" }]],
  ["batch_id inválido", [{ batch_id: "abc", quantity: 1 }]],
  ["sem batch_id", [{ quantity: 1 }]],
]) ok(`itens inválidos (${label}) => 22023`, (await err(() => reserve(o2, items)))?.code === "22023");
ok("limite de ingressos por pedido (padrão 10) vale para a soma dos setores", /Máximo de 10/.test((await err(() => reserve(o2, [{ batch_id: pista1, quantity: 8 }, { batch_id: cam1, quantity: 2 }, { batch_id: vip1, quantity: 1 }])))?.message ?? ""));
ok("depois de tudo isso o estoque continua intacto", (await snapshot()) === s0);

const o3 = await mkOrder(ev);
const r3 = (await reserve(o3, [{ batch_id: cam1, quantity: 1 }, { batch_id: cam1, quantity: 1 }])).rows[0].r;
ok("o mesmo lote repetido no carrinho é somado (1 item com 2)", r3.items.length === 1 && r3.items[0].quantity === 2 && (await avail(cam1)) === 0);
ok("pedido já reservado não pode reservar de novo", /já tem ingressos/.test((await err(() => reserve(o3, [{ batch_id: pista1, quantity: 1 }])))?.message ?? ""));
const paid = await mkOrder(ev, { status: "confirmed" });
ok("pedido que não está pendente => recusado", /não está mais pendente/.test((await err(() => reserve(paid, [{ batch_id: pista1, quantity: 1 }])))?.message ?? ""));
ok("pedido inexistente => P0002", (await err(() => reserve("00000000-0000-0000-0000-000000000000", [{ batch_id: pista1, quantity: 1 }])))?.code === "P0002");

console.log("\n== Virada automática de lote por setor");
ok("Camarote esgotou => status sold_out", (await statusOf(cam1)) === "sold_out");
ok("Camarote sem próximo lote => setor esgotado (nenhum lote à venda)", (await cur("Camarote")) === null);
const o4 = await mkOrder(ev);
await reserve(o4, [{ batch_id: vip1, quantity: 2 }]);
ok("VIP Lote 1 zerou => VIP Lote 2 vira o lote à venda", (await cur("VIP")) === vip2 && (await statusOf(vip1)) === "sold_out" && (await statusOf(vip2)) === "active");
ok("…e a Pista continua no Lote 1 (setores independentes)", (await cur("Pista")) === pista1 && (await statusOf(pista2)) === "inactive");
const o5 = await mkOrder(ev);
const r5 = (await reserve(o5, [{ batch_id: vip2, quantity: 1 }, { batch_id: pista1, quantity: 1 }])).rows[0].r;
ok("compra no novo lote do VIP sai pelo preço do Lote 2 (R$ 200)", r5.items.some((i) => i.batch_id === vip2 && Number(i.unit_price) === 200) && Number(r5.subtotal) === 250);

console.log("\n== Taxa");
const evAbs = await mkEvent("Taxa Absorvida", { feeAbsorbed: true });
const absB = await mkBatch(evAbs, "Lote 1", 80, 10, { sector: "Pista", active: true });
const rAbs = (await reserve(await mkOrder(evAbs), [{ batch_id: absB, quantity: 2 }])).rows[0].r;
ok("evento com taxa absorvida: taxa 0", Number(rAbs.service_fee) === 0 && Number(rAbs.total_amount) === 160);
const evMin = await mkEvent("Ingresso barato");
const minB = await mkBatch(evMin, "Lote 1", 10, 10, { sector: "Geral", active: true });
const rMin = (await reserve(await mkOrder(evMin), [{ batch_id: minB, quantity: 2 }])).rows[0].r;
ok("taxa mínima de R$ 2,50 por pedido (5% de 20 = 1,00)", Number(rMin.service_fee) === 2.5 && Number(rMin.total_amount) === 22.5);
const rRound = (await reserve(await mkOrder(evMin), [{ batch_id: (await mkBatch(evMin, "Lote 2", 33.33, 10, { sector: "Pista", active: true })), quantity: 3 }])).rows[0].r;
ok("arredondamento em centavos (5% de 99,99 = 5,00)", Number(rRound.subtotal) === 99.99 && Number(rRound.service_fee) === 5 && Number(rRound.total_amount) === 104.99, JSON.stringify(rRound));

console.log("\n== Permissões");
for (const [label, claims] of [["anon", null], ["usuário logado", { sub: creator, email: "creator@x.com", role: "authenticated" }]]) {
  ok(`${label} NÃO executa reserve_order_items`, !!(await err(() => as(db, claims, () => reserve(o2, [{ batch_id: pista1, quantity: 1 }])))));
  ok(`${label} NÃO executa release_order_items`, !!(await err(() => as(db, claims, () => q("select public.release_order_items($1)", [o1])))));
  ok(`${label} NÃO executa reissue_order_tickets`, !!(await err(() => as(db, claims, () => q("select public.reissue_order_tickets($1)", [o1])))));
  ok(`${label} NÃO grava em order_items`, !!(await err(() => as(db, claims, () => q("insert into public.order_items (order_id, event_id, quantity, unit_price) values ($1,$2,1,0)", [o1, ev])))));
}
const srvOrder = await mkOrder(evAbs);
ok("service_role executa a reserva", !(await err(() => db.transaction(async (tx) => {
  await tx.exec("set local role service_role");
  await tx.query("select public.reserve_order_items($1,$2::jsonb,'A B','a@b.com',null,null,10)", [srvOrder, JSON.stringify([{ batch_id: absB, quantity: 1 }])]);
}))));

console.log("\n== RLS de order_items");
const buyer = await user("ana@x.com");
const seen = (claims) => as(db, claims, async () => (await q("select order_id from public.order_items where order_id=$1", [o1])).rows.length);
await q("update public.orders set buyer_email='ANA@x.com' where id=$1", [o1]);
ok("comprador (e-mail do pedido, sem diferenciar maiúsculas) vê os itens", (await seen({ sub: buyer, email: "ana@x.com", role: "authenticated" })) === 2);
ok("criador do evento vê os itens", (await seen({ sub: creator, email: "creator@x.com", role: "authenticated" })) === 2);
const stranger = await user("x@y.com");
ok("estranho não vê", (await seen({ sub: stranger, email: "x@y.com", role: "authenticated" })) === 0);
ok("anon não vê", (await seen(null)) === 0);

console.log("\n== Expiração devolve o estoque de TODOS os itens, uma única vez");
const expEv = await mkEvent("Expira");
const expP = await mkBatch(expEv, "Lote 1", 40, 10, { sector: "Pista", active: true });
const expV = await mkBatch(expEv, "Lote 1", 90, 1, { sector: "VIP", active: true });
const expV2 = await mkBatch(expEv, "Lote 2", 120, 5, { sector: "VIP", sort: 1, status: "inactive" });
const oe = await mkOrder(expEv);
await reserve(oe, [{ batch_id: expP, quantity: 3 }, { batch_id: expV, quantity: 1 }]);
ok("reserva baixou Pista (7) e esgotou VIP Lote 1", (await avail(expP)) === 7 && (await avail(expV)) === 0 && (await statusOf(expV)) === "sold_out");
await q("update public.orders set created_at = now() - interval '20 minutes' where id=$1", [oe]);
const recent = await mkOrder(expEv);
await reserve(recent, [{ batch_id: expP, quantity: 1 }]);
const cleaned = (await one("select public.cleanup_expired_orders() r")).r;
ok("cleanup expira só o pedido vencido", cleaned.expired_count >= 1 && (await one("select payment_status from public.orders where id=$1", [oe])).payment_status === "expired" && (await one("select payment_status from public.orders where id=$1", [recent])).payment_status === "pending");
ok("Pista volta para 9 (devolve 3, não 3x3 = 9 como a versão antiga)", (await avail(expP)) === 9, String(await avail(expP)));
ok("VIP Lote 1 volta para 1", (await avail(expV)) === 1);
ok("ingressos do pedido expirado são apagados; os itens ficam (histórico)", await num("select count(*) n from public.tickets where order_id=$1", [oe]) === 0 && await num("select count(*) n from public.order_items where order_id=$1", [oe]) === 2);
await q("select public.cleanup_expired_orders()");
ok("rodar o cleanup de novo não devolve estoque outra vez", (await avail(expP)) === 9 && (await avail(expV)) === 1);

console.log("\n== Pedido antigo (sem itens) pendente também devolve o estoque");
const legacyPending = (await one(
  `insert into public.orders (event_id, buyer_name, buyer_email, quantity, subtotal, service_fee, total_amount, payment_method, payment_status, created_at)
   values ($1,'Caio','c@x.com',2,100,5,105,'pix','pending', now() - interval '30 minutes') returning id`, [legacyEvent])).id;
for (let i = 1; i <= 2; i++) await q("insert into public.tickets (order_id, event_id, batch_id, qr_code, holder_name, holder_email) values ($1,$2,$3,$4,'Caio','c@x.com')", [legacyPending, legacyEvent, legacyB1, `TICKET-LP-${i}`]);
await q("update public.ticket_batches set available_quantity = available_quantity - 2 where id=$1", [legacyB1]);
const beforeLegacy = await avail(legacyB1);
await q("select public.cleanup_expired_orders()");
ok("devolve 2 (a partir dos ingressos agrupados por lote)", (await avail(legacyB1)) === beforeLegacy + 2);

console.log("\n== Pago depois de expirar: re-emissão por item");
await q("update public.orders set payment_status='confirmed' where id=$1", [oe]);
const re = (await one("select public.reissue_order_tickets($1,$2) r", [oe, buyer])).r;
const reT = (await q("select sector_name, batch_id, user_id from public.tickets where order_id=$1", [oe])).rows;
ok("re-emite 4 ingressos com o setor de cada item", re.issued === 4 && reT.filter((t) => t.sector_name === "Pista").length === 3 && reT.filter((t) => t.sector_name === "VIP").length === 1 && reT.every((t) => t.user_id === buyer));
ok("e baixa o estoque de novo", (await avail(expP)) === 6 && (await avail(expV)) === 0);
ok("chamar de novo não duplica", (await one("select public.reissue_order_tickets($1) r", [oe])).r.already_has_tickets === true && await num("select count(*) n from public.tickets where order_id=$1", [oe]) === 4);
const legacyPaid = (await one("insert into public.orders (event_id, buyer_name, buyer_email, quantity, subtotal, service_fee, total_amount, payment_method, payment_status) values ($1,'D','d@x.com',1,50,2.5,52.5,'pix','confirmed') returning id", [otherEv])).id;
ok("pedido antigo sem itens => sinaliza 'legacy' (o webhook usa o caminho antigo)", (await one("select public.reissue_order_tickets($1) r", [legacyPaid])).r.legacy === true);

console.log("\n== Virada manual (activate_batch) por setor");
const actEv = await mkEvent("Virada");
const aP1 = await mkBatch(actEv, "Lote 1", 10, 5, { sector: "Pista", active: true });
const aP2 = await mkBatch(actEv, "Lote 2", 20, 5, { sector: "Pista", sort: 1, status: "inactive" });
const aV1 = await mkBatch(actEv, "Lote 1", 50, 5, { sector: "VIP", sort: 2, active: true });
// Virar lote é do admin (produtor é só leitura — 20261230170000_security_db_hardening)
const C = { sub: creator, email: "creator@x.com", role: "authenticated" };
const actAs = (claims, b) => as(db, claims, async () => (await q("select public.activate_batch($1) r", [b])).rows[0].r);
ok("produtor dono do evento não vira lote (só leitura)", (await actAs(C, aP2)).error === "Não autorizado");
const lotAdmin = await user("lot-admin@x.com");
await q("insert into public.user_roles (user_id, role) values ($1,'admin')", [lotAdmin]);
const act = (b) => actAs({ sub: lotAdmin, email: "lot-admin@x.com", role: "authenticated" }, b);
const ra = await act(aP2);
ok("ativar Pista Lote 2 funciona e informa o setor", ra.success === true && ra.sector_name === "Pista");
const flags = async () => Object.fromEntries((await q("select id, is_active, status from public.ticket_batches where event_id=$1", [actEv])).rows.map((r) => [r.id, `${r.is_active}/${r.status}`]));
const f = await flags();
ok("Pista: só o Lote 2 ativo (is_active e status)", f[aP2] === "true/active" && f[aP1] === "false/inactive");
ok("VIP continua ativo no Lote 1 (outro setor não é afetado)", f[aV1] === "true/active");
ok("o lote à venda da Pista passa a ser o Lote 2", (await one("select public.current_sector_batch_id($1,'Pista') id", [actEv])).id === aP2);
ok("usuário sem permissão não vira lote", (await as(db, { sub: stranger, email: "x@y.com", role: "authenticated" }, async () => (await q("select public.activate_batch($1) r", [aP1])).rows[0].r)).error === "Não autorizado");

console.log("\n== consume_batch_tickets (versão antiga do checkout) vira por setor");
const cEv = await mkEvent("Consumo");
const cP1 = await mkBatch(cEv, "Lote 1", 10, 2, { sector: "Pista", active: true });
const cP2 = await mkBatch(cEv, "Lote 2", 20, 5, { sector: "Pista", sort: 1, status: "inactive" });
const cV2 = await mkBatch(cEv, "Lote 2", 99, 5, { sector: "VIP", sort: 0, status: "inactive" });
await q("select public.consume_batch_tickets($1, 2)", [cP1]);
ok("Pista Lote 1 esgota e ativa o Lote 2 da PISTA", (await statusOf(cP1)) === "sold_out" && (await statusOf(cP2)) === "active");
ok("…e não ativa lote inativo de outro setor", (await statusOf(cV2)) === "inactive");

console.log("\n== Ingresso com lote herda o setor (qualquer origem)");
const tk = (await one("insert into public.tickets (order_id, event_id, batch_id, qr_code, holder_name, holder_email) values ($1,$2,$3,'TICKET-OLD-FN','X','x@x.com') returning sector_name", [legacyPaid, ev, vip2])).sector_name;
ok("insert sem sector_name (create-checkout antigo) grava o setor do lote", tk === "VIP");
const courtesyEv = await mkEvent("Com cortesias");
ok("cortesias automáticas dos donos continuam saindo (setor 'Geral')", await num("select count(*) n from public.tickets where event_id=$1 and is_complimentary and sector_name='Geral'", [courtesyEv]) === 2);

console.log(`\nRESULTADO: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
