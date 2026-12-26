// =====================================================================
// Helper de testes SQL: sobe um Postgres em memória (PGlite) que imita o Supabase
// (JWT via request.jwt.claims, papéis anon/authenticated/service_role, privilégios padrão)
// e aplica as migrations do repositório em ordem.
//
// Uso:  npm i --no-save @electric-sql/pglite
//       node supabase/tests/referral.test.mjs
//
// Desde o Bloco 1 não há mais "drift shim": o enum 'admin'/'validator', a tabela
// event_organizers e o resto do que o drizzle-kit aplicou em produção estão consolidados em
// supabase/migrations (arquivos *_drizzle_000N_*). O banco de teste é montado só com as
// migrations do repositório, em ordem — exatamente como um banco novo seria.
// =====================================================================
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MIGRATIONS_DIR =
  process.env.MIGRATIONS_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations");

export const STUB = `
create schema if not exists auth; create schema if not exists storage; create schema if not exists extensions;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb, email_confirmed_at timestamptz);
create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub','')::uuid $$;
create table if not exists storage.buckets (id text primary key, name text, public boolean);
create table if not exists storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create publication supabase_realtime;
grant usage on schema auth, storage to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
`;

// Imita os privilégios padrão do Supabase no schema public
export const SUPABASE_DEFAULT_PRIVS = `
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
`;

export async function applyMigrations(db, dir, { only } = {}) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const failures = [];
  for (const f of files) {
    if (only && !only(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    try { await db.exec(sql); } catch (e) { failures.push([f, String(e.message).slice(0, 160)]); }
  }
  return failures;
}

export async function newDb() {
  const db = new PGlite();
  await db.exec(STUB);
  return db;
}

/** Banco novo com TODAS as migrations do repositório, em ordem. `recent` = falhas (vazio = tudo aplicou). */
export async function buildDb() {
  const db = await newDb();
  await db.exec(SUPABASE_DEFAULT_PRIVS);
  const recent = await applyMigrations(db, MIGRATIONS_DIR);
  return { db, recent };
}

/** Executa `fn` como um usuário autenticado (claims do JWT) ou anônimo (claims = null). */
export async function as(db, claims, fn) {
  const role = claims ? "authenticated" : "anon";
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claims', $1, false)", [claims ? JSON.stringify(claims) : ""]);
  try { return await fn(); } finally { await db.exec("reset role"); await db.query("select set_config('request.jwt.claims','',false)"); }
}
