import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

// DESATIVADA (patch C de segurança). Esta função criava validador1..10@easyticket.com com a senha
// igual ao nome da conta ("validador1"...), o que deixava qualquer pessoa entrar no /validador.
// Validadores agora são criados em Gestão de Acessos (admin-users), com senha forte escolhida pelo
// admin. Mantida só para responder 410 caso alguma versão antiga do painel ainda a chame.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

serve((req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  return new Response(
    JSON.stringify({ error: "Função desativada. Crie validadores em Gestão de Acessos." }),
    { status: 410, headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});
