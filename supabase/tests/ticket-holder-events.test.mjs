// =====================================================================
// Testes SQL — get_my_ticket_events (20261230120000_ticket_holder_event_info.sql)
// Como rodar: npm i --no-save @electric-sql/pglite && node supabase/tests/ticket-holder-events.test.mjs
// Quem tem ingresso vê os dados do evento mesmo despublicado/excluído — sem afrouxar o RLS de events.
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
const user = async (email) => (await q("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [email])).rows[0].id;
const claims = (id, email) => ({ sub: id, email, role: "authenticated" });

const producer = await user("produtor@x.com");
const buyer = await user("comprador@x.com");
const other = await user("outro@x.com");

const mkEvent = async (title, { published = true, deleted = false } = {}) => (await q(
  "insert into public.events (organizer_id, title, event_date, event_time, location, venue, published, deleted_at, cover_image_url) values ($1, $2, '2027-01-09', '22:00', 'Foz do Iguaçu', 'Bantle Eventos', $3, $4, 'https://cdn.example.com/capa.jpg') returning id",
  [producer, title, published, deleted ? new Date().toISOString() : null])).rows[0].id;
const sell = async (eventId, userId, email, code) => {
  const batch = (await q("insert into public.ticket_batches (event_id, name, price, total_quantity, available_quantity) values ($1, 'Lote 1', 50, 100, 99) returning id", [eventId])).rows[0].id;
  const order = (await q("insert into public.orders (event_id, buyer_name, buyer_email, quantity, subtotal, service_fee, platform_fee, total_amount, payment_method, payment_status) values ($1, 'Comprador', $2, 1, 50, 2.5, 2.5, 52.5, 'pix', 'confirmed') returning id", [eventId, email])).rows[0].id;
  await q("insert into public.tickets (order_id, event_id, batch_id, qr_code, holder_name, holder_email, user_id) values ($1, $2, $3, $4, 'Comprador', $5, $6)", [order, eventId, batch, code, email, userId]);
};

const evOn = await mkEvent("Show Publicado");
const evOff = await mkEvent("O Retorno do Bega", { published: false });
const evDeleted = await mkEvent("Evento Excluído", { published: false, deleted: true });
const evNotMine = await mkEvent("Rascunho de Outro", { published: false });
await sell(evOn, buyer, "comprador@x.com", "TICKET-ON000001-1-AAAAAAAA");
await sell(evOff, buyer, "comprador@x.com", "TICKET-OFF00001-1-AAAAAAAA");
await sell(evDeleted, buyer, "comprador@x.com", "TICKET-DEL00001-1-AAAAAAAA");
await sell(evNotMine, other, "outro@x.com", "TICKET-OTHER001-1-AAAAAAAA");

const asBuyer = (sql, p) => as(db, claims(buyer, "comprador@x.com"), () => q(sql, p));
const mine = (await asBuyer("select * from public.get_my_ticket_events() order by title")).rows;
const titles = mine.map((r) => r.title);

console.log("\n== Quem tem ingresso");
ok("vê os eventos dos próprios ingressos: publicado, despublicado e excluído", JSON.stringify(titles) === JSON.stringify(["Evento Excluído", "O Retorno do Bega", "Show Publicado"]), titles.join());
const off = mine.find((r) => r.title === "O Retorno do Bega");
ok("com data, horário, local e capa", off && String(off.event_date).length > 0 && off.venue === "Bantle Eventos" && off.location === "Foz do Iguaçu" && off.cover_image_url === "https://cdn.example.com/capa.jpg", JSON.stringify(off));
ok("e o estado do evento (published / deleted_at) para a tela, se precisar", off?.published === false && mine.find((r) => r.title === "Evento Excluído")?.deleted_at !== null);
ok("não vê evento despublicado em que não tem ingresso", !titles.includes("Rascunho de Outro"));
ok("só colunas de exibição (nada de organizer_id, pixel, taxa)", off && !("organizer_id" in off) && !("meta_pixel_id" in off) && !("fee_absorbed" in off));

console.log("\n== O RLS de events não mudou");
ok("o comprador continua sem ler o evento despublicado direto na tabela (página pública/checkout)", (await asBuyer("select id from public.events where id = $1", [evOff])).rows.length === 0);
ok("e continua lendo o publicado", (await asBuyer("select id from public.events where id = $1", [evOn])).rows.length === 1);

console.log("\n== Outros usuários");
const others = (await as(db, claims(other, "outro@x.com"), () => q("select title from public.get_my_ticket_events()"))).rows.map((r) => r.title);
ok("cada um vê só os eventos dos próprios ingressos", JSON.stringify(others) === JSON.stringify(["Rascunho de Outro"]), others.join());
const stranger = await user("semingresso@x.com");
ok("sem ingresso: lista vazia", (await as(db, claims(stranger, "semingresso@x.com"), () => q("select * from public.get_my_ticket_events()"))).rows.length === 0);
ok("anon não executa", (await err(() => as(db, null, () => q("select * from public.get_my_ticket_events()"))))?.code === "42501");

console.log("\n== Transferência");
await q("update public.tickets set user_id = $1 where qr_code = 'TICKET-OFF00001-1-AAAAAAAA'", [stranger]);
ok("ingresso transferido: o evento passa para quem recebeu", (await as(db, claims(stranger, "semingresso@x.com"), () => q("select title from public.get_my_ticket_events()"))).rows.map((r) => r.title).join() === "O Retorno do Bega");
ok("e sai da lista de quem transferiu", !(await asBuyer("select title from public.get_my_ticket_events()")).rows.some((r) => r.title === "O Retorno do Bega"));

console.log("\n== Idempotência");
const file = fs.readdirSync(MIGRATIONS_DIR).find((f) => f.includes("ticket_holder_event_info"));
ok("rodar a migration de novo não dá erro", (await err(() => db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8")))) === null);

console.log(`\nRESULTADO: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
