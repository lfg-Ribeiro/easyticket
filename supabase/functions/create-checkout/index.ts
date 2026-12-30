import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getOrCreateGuestAccount } from "../_shared/firstAccess.ts";
import { maskEmail, sanitizeDisplayName } from "../_shared/security.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MAX_TICKETS_PER_ORDER = 10;
const MAX_LINES = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Item do carrinho: um lote/setor avulso OU um combo promocional (Etapa 7.2). */
type CartItem = { batch_id: string; quantity: number } | { combo_id: string; quantity: number };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/**
 * Lê o carrinho. Formato novo: items = [{ batch_id, quantity } | { combo_id, quantity }]
 * (vários setores e combos no mesmo pedido).
 * Formato antigo (front ainda não atualizado): batch_id + quantity => 1 item.
 * Preço NUNCA vem do front: quem calcula subtotal/taxa/total é a RPC reserve_order_items.
 */
type CheckoutBody = { items?: unknown; quantity?: unknown; batch_id?: unknown };

function parseItems(body: CheckoutBody): { items: CartItem[] | null; legacyQuantity: number | null; error?: string } {
  if (body.items !== undefined && body.items !== null) {
    if (!Array.isArray(body.items) || body.items.length === 0) return { items: null, legacyQuantity: null, error: "Selecione pelo menos um ingresso." };
    if (body.items.length > MAX_LINES) return { items: null, legacyQuantity: null, error: "Itens demais no pedido." };
    const items: CartItem[] = [];
    for (const raw of body.items as { batch_id?: unknown; combo_id?: unknown; quantity?: unknown }[]) {
      const batchId = typeof raw?.batch_id === "string" ? raw.batch_id : null;
      const comboId = typeof raw?.combo_id === "string" ? raw.combo_id : null;
      const qty = Number(raw?.quantity);
      const id = batchId ?? comboId ?? "";
      // Exatamente um dos dois (lote OU combo), uuid válido e quantidade inteira
      if ((batchId === null) === (comboId === null) || !UUID_RE.test(id) || !Number.isInteger(qty) || qty < 1 || qty > MAX_TICKETS_PER_ORDER) {
        return { items: null, legacyQuantity: null, error: "Itens do pedido inválidos." };
      }
      items.push(comboId ? { combo_id: comboId, quantity: qty } : { batch_id: batchId!, quantity: qty });
    }
    return { items, legacyQuantity: null };
  }
  const qty = Number(body.quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_TICKETS_PER_ORDER) {
    return { items: null, legacyQuantity: null, error: "Quantidade inválida." };
  }
  if (body.batch_id) {
    if (typeof body.batch_id !== "string" || !UUID_RE.test(body.batch_id)) return { items: null, legacyQuantity: null, error: "Lote inválido." };
    return { items: [{ batch_id: body.batch_id, quantity: qty }], legacyQuantity: qty };
  }
  // Sem batch_id: o lote à venda é escolhido no servidor (abaixo)
  return { items: null, legacyQuantity: qty };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const payload = await req.json();
    const { event_id, buyer_email, buyer_cpf, buyer_phone, payment_method, meta_fbp, meta_fbc } = payload;
    // Nome vai para e-mails e PDF: sem tags/controle, tamanho limitado
    const buyer_name = sanitizeDisplayName(payload.buyer_name);
    const clientIp = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null;
    const clientUa = req.headers.get("user-agent") || null;

    if (!event_id || !buyer_name || !buyer_email) {
      return json({ error: "Missing required fields" }, 400);
    }

    const parsed = parseItems(payload);
    if (parsed.error) return json({ error: parsed.error }, 400);

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Evento (antes de criar conta de convidado: evento inválido não cria nada)
    const { data: event, error: eventError } = await supabaseAdmin
      .from("events")
      .select("id, deleted_at, published")
      .eq("id", event_id)
      .maybeSingle();

    // Só evento publicado e não excluído vende (o banco também recusa: reserve_order_items)
    if (eventError || !event || event.deleted_at || !event.published) {
      return json({ error: "Event not found" }, 404);
    }

    // Formato antigo sem batch_id: usa o lote à venda do evento (qualquer setor, como antes)
    let items = parsed.items;
    if (!items) {
      const { data: current } = await supabaseAdmin
        .from("ticket_batches")
        .select("id, available_quantity")
        .eq("event_id", event_id)
        .gt("available_quantity", 0)
        .order("is_active", { ascending: false })
        .order("sort_order", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (!current) return json({ error: "Não há ingressos disponíveis para este evento." }, 400);
      items = [{ batch_id: current.id, quantity: parsed.legacyQuantity! }];
    }

    const totalQuantity = items.reduce((sum, i) => sum + i.quantity, 0);
    if (totalQuantity > MAX_TICKETS_PER_ORDER) {
      return json({ error: `Máximo de ${MAX_TICKETS_PER_ORDER} ingressos por pedido.` }, 400);
    }

    // ── Guest Checkout: cria acesso provisório só para e-mails ainda sem conta ──
    let guestUserId: string | null = null;
    let isNewUser = false;
    let tempPassword: string | null = null;

    try {
      const account = await getOrCreateGuestAccount(supabaseAdmin, {
        email: buyer_email,
        fullName: buyer_name,
        cpf: buyer_cpf || null,
        phone: buyer_phone || null,
      });
      guestUserId = account.userId;
      isNewUser = account.isNewUser;
      tempPassword = account.tempPassword;
      console.log(isNewUser ? `🔑 [GUEST] Created user ${maskEmail(buyer_email)}` : `👤 [GUEST] Reusing account ${maskEmail(buyer_email)}`);
    } catch (userErr) {
      console.error("Guest user flow error:", userErr);
      return json({ error: "Não foi possível preparar seu acesso. Revise os dados e tente novamente." }, 400);
    }

    const transactionId = `TXN-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

    // 1) Pedido "vazio" (valores são preenchidos pela RPC com os preços do banco)
    const { data: order, error: orderError } = await supabaseAdmin
      .from("orders")
      .insert({
        event_id,
        buyer_name,
        buyer_email,
        buyer_cpf: buyer_cpf || null,
        buyer_phone: buyer_phone || null,
        meta_fbp: typeof meta_fbp === "string" ? meta_fbp.slice(0, 200) : null,
        meta_fbc: typeof meta_fbc === "string" ? meta_fbc.slice(0, 300) : null,
        client_ip: clientIp,
        client_user_agent: clientUa ? clientUa.slice(0, 500) : null,
        quantity: totalQuantity,
        subtotal: 0,
        service_fee: 0,
        platform_fee: 0,
        total_amount: 0,
        payment_method: payment_method || "pix",
        payment_status: "pending",
        transaction_id: transactionId,
      })
      .select("id")
      .single();

    if (orderError || !order) {
      console.error("Order error:", orderError);
      return json({ error: "Failed to create order" }, 500);
    }

    // 2) Reserva atômica de todos os setores e combos (tudo ou nada): trava combos e lotes
    //    (inclusive o lote do evento parceiro de combos automáticos), confere estoque, baixa,
    //    grava order_items e os ingressos (combo automático = 2 ingressos por unidade).
    const { data: reservation, error: reserveError } = await supabaseAdmin.rpc("reserve_order_items", {
      p_order_id: order.id,
      p_items: items,
      p_holder_name: buyer_name,
      p_holder_email: buyer_email,
      p_holder_cpf: buyer_cpf || null,
      p_user_id: guestUserId,
      p_max_tickets: MAX_TICKETS_PER_ORDER,
    });

    if (reserveError || !reservation) {
      // Nada foi reservado (a RPC desfaz tudo); remove o pedido vazio
      await supabaseAdmin.from("orders").delete().eq("id", order.id);
      const known = reserveError?.code === "P0001" || reserveError?.code === "22023";
      console.warn("⚠️ [CHECKOUT] Reserva recusada:", reserveError?.code, reserveError?.message);
      return json(
        {
          error: known && reserveError?.message ? reserveError.message : "Erro ao reservar ingressos. Tente novamente.",
          reason: reserveError?.hint || undefined,
        },
        known ? 409 : 500,
      );
    }

    // Resposta só com o que a tela usa: nada de user_id, CPF, IP ou dados de rastreio (antes ia o
    // pedido e os ingressos inteiros, inclusive o id interno da conta do e-mail informado).
    const { data: fullOrder } = await supabaseAdmin
      .from("orders")
      .select("id, event_id, quantity, subtotal, service_fee, platform_fee, total_amount, payment_method, payment_status, created_at")
      .eq("id", order.id)
      .single();
    const { data: createdTickets } = await supabaseAdmin
      .from("tickets")
      .select("id, qr_code, sector_name, combo_title, batch_id")
      .eq("order_id", order.id)
      .order("created_at", { ascending: true });

    // O primeiro acesso só é comunicado depois que pedido, estoque e ingressos foram reservados.
    if (isNewUser && tempPassword) {
      try {
        const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
        const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
        fetch(`${supabaseUrl}/functions/v1/send-welcome-email`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${serviceKey}`,
          },
          body: JSON.stringify({ email: buyer_email, name: buyer_name, tempPassword }),
        }).then(r => r.json()).then(d => console.log("📧 Welcome email result:", d)).catch(e => console.error("📧 Welcome email fire-and-forget error:", e));
      } catch (welcomeErr) {
        console.error("📧 Welcome email call error:", welcomeErr);
      }
    }

    return json({
      order: fullOrder,
      items: reservation.items ?? [],
      tickets: createdTickets ?? [],
      transaction_id: transactionId,
      // guest_user_id / is_new_user saíram da resposta: revelavam se o e-mail já tinha conta.
    });
  } catch (err) {
    console.error("Checkout error:", err);
    return json({ error: "Internal server error" }, 500);
  }
});
