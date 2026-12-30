// =====================================================================
// Testes SQL — 20261230150000_harden_profiles_and_event_covers.sql
// Como rodar: npm i --no-save @electric-sql/pglite && node supabase/tests/security-hardening.test.mjs
// profiles: ninguém lê o perfil dos outros. event-covers: só admin envia/substitui/apaga capas.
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
// No Supabase real, anon/authenticated têm GRANT na tabela storage.objects; quem decide é o RLS.
await db.exec("grant select, insert, update, delete on storage.objects to anon, authenticated");

const MIGRATION = fs.readdirSync(MIGRATIONS_DIR).find((f) => f.includes("harden_profiles_and_event_covers"));
const runMigration = () => db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRATION), "utf8"));

const user = async (email) => (await q("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [email])).rows[0].id;
const claims = (id, email) => ({ sub: id, email, role: "authenticated" });
const ensureProfile = async (id, email, phone, cpf) => {
  await q("insert into public.profiles (auth_id, email) values ($1, $2) on conflict (auth_id) do nothing", [id, email]);
  await q("update public.profiles set phone = $2, cpf = $3 where auth_id = $1", [id, phone, cpf]);
};

const admin = await user("admin@x.com");
await q("insert into public.user_roles (user_id, role) values ($1, 'admin') on conflict do nothing", [admin]);
const alice = await user("alice@x.com");
const bob = await user("bob@x.com");
await ensureProfile(alice, "alice@x.com", "45999990001", "11111111111");
await ensureProfile(bob, "bob@x.com", "45999990002", "22222222222");

const asAdmin = (sql, p) => as(db, claims(admin, "admin@x.com"), () => q(sql, p));
const asAlice = (sql, p) => as(db, claims(alice, "alice@x.com"), () => q(sql, p));
const asAnon = (sql, p) => as(db, null, () => q(sql, p));

console.log("\n== profiles: estado de produção (regra pública criada fora do repositório)");
await q(`create policy "Public profiles are viewable by everyone" on public.profiles for select using (true)`);
ok("com a regra antiga, um visitante sem login lê telefone e CPF de todo mundo",
  (await asAnon("select phone from public.profiles")).rows.length >= 2);
ok("aplicar a migration remove a regra", (await err(runMigration)) === null &&
  (await q("select 1 from pg_policies where tablename = 'profiles' and policyname = 'Public profiles are viewable by everyone'")).rows.length === 0);

console.log("\n== profiles: depois da migration");
ok("visitante sem login não lê nenhum perfil", (await asAnon("select phone from public.profiles")).rows.length === 0);
const aliceSees = (await asAlice("select email, phone from public.profiles")).rows;
ok("usuário logado lê só o próprio perfil (tela Perfil continua funcionando)",
  aliceSees.length === 1 && aliceSees[0].email === "alice@x.com" && aliceSees[0].phone === "45999990001", JSON.stringify(aliceSees));
ok("e continua atualizando o próprio perfil",
  (await asAlice("update public.profiles set phone = '45988887777' where auth_id = $1 returning id", [alice])).rows.length === 1);
ok("mas não o perfil de outra pessoa",
  (await asAlice("update public.profiles set phone = '0' where auth_id = $1 returning id", [bob])).rows.length === 0);

console.log("\n== event-covers: regras antigas");
const oldPolicies = (await q(`select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and policyname in ('Anyone can view event covers','Authenticated users can upload event covers',
  'Authenticated users can update own event covers','Authenticated users can delete own event covers')`)).rows;
ok("as 4 regras apontadas pelo Lovable não existem mais", oldPolicies.length === 0, JSON.stringify(oldPolicies));

console.log("\n== event-covers: admin");
const insertCover = (who, name) => who(`insert into storage.objects (bucket_id, name) values ('event-covers', $1) returning name`, [name]);
ok("admin envia capa (Criar/Editar evento)", (await err(() => insertCover(asAdmin, `${admin}/capa.jpg`))) === null);
ok("admin envia capa na pasta do organizador do evento (Editar evento usa organizer_id)",
  (await err(() => insertCover(asAdmin, `${alice}/capa-do-organizador.jpg`))) === null);
ok("admin lista as capas", (await asAdmin("select name from storage.objects where bucket_id = 'event-covers'")).rows.length === 2);
ok("admin substitui capa", (await asAdmin("update storage.objects set name = name where bucket_id = 'event-covers' returning name")).rows.length === 2);
ok("admin apaga capa", (await asAdmin("delete from storage.objects where name = $1 returning name", [`${alice}/capa-do-organizador.jpg`])).rows.length === 1);

console.log("\n== event-covers: usuário comum e visitante");
ok("usuário comum não envia arquivo (nem na própria pasta)",
  (await err(() => insertCover(asAlice, `${alice}/invasao.html`)))?.code === "42501");
ok("usuário comum não substitui capa de ninguém",
  (await asAlice("update storage.objects set name = 'trocada.jpg' where bucket_id = 'event-covers' returning name")).rows.length === 0);
ok("usuário comum não apaga capa de ninguém",
  (await asAlice("delete from storage.objects where bucket_id = 'event-covers' returning name")).rows.length === 0);
ok("visitante não lista o bucket", (await asAnon("select name from storage.objects where bucket_id = 'event-covers'")).rows.length === 0);
ok("visitante não envia arquivo", (await err(() => insertCover(asAnon, "anon.jpg")))?.code === "42501");
ok("a capa do admin continua lá", (await q("select 1 from storage.objects where name = $1", [`${admin}/capa.jpg`])).rows.length === 1);
ok("o bucket continua público (URL pública da capa não passa por RLS)",
  (await q("select public from storage.buckets where id = 'event-covers'")).rows[0]?.public === true);

console.log("\n== Idempotência");
ok("rodar a migration de novo não dá erro", (await err(runMigration)) === null);
ok("e não duplica regras", (await q("select count(*)::int as n from pg_policies where schemaname = 'storage' and policyname like 'Admins can % event covers'")).rows[0].n === 4);

console.log(`\nRESULTADO: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
