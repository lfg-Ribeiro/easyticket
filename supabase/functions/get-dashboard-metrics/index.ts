import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  PAID_ORDER_STATUSES,
  summarizeOrders,
  summarizeOrdersByEvent,
  type FinancialOrder,
  type FinancialSummary,
} from "../_shared/financials.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  let scopeIds: string[] | null = null;
  try {
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Verify caller is admin
    const authHeader = req.headers.get("Authorization");
    if (authHeader) {
      const token = authHeader.replace("Bearer ", "");
      const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);
      if (authError || !user) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      // Only allow organizers or admin master
      const { data: roleRows } = await supabaseAdmin
        .from("user_roles").select("role").eq("user_id", user.id);
      const roles = (roleRows || []).map((r: any) => r.role);
      // Por cargo (o e-mail do token não prova nada com a confirmação de e-mail desligada)
      const isAdmin = roles.includes("admin");
      const roleData = roles.includes("organizer");
      if (!isAdmin) {
        const { data: own } = await supabaseAdmin.from("events").select("id").eq("organizer_id", user.id);
        const { data: linked } = await supabaseAdmin.from("event_organizers").select("event_id").eq("user_id", user.id);
        scopeIds = [...new Set([...(own || []).map((e: any) => e.id), ...(linked || []).map((e: any) => e.event_id)])];
      }

      if (!isAdmin && !roleData) {
        return new Response(JSON.stringify({ error: "Forbidden" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    } else {
      return new Response(JSON.stringify({ error: "No auth header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Só pedidos pagos/confirmados (cortesias não têm pedido, então nunca entram aqui)
    let ordersQ = supabaseAdmin
      .from("orders")
      .select("id, event_id, subtotal, total_amount, service_fee, platform_fee, quantity, payment_status, events(fee_absorbed)")
      .in("payment_status", [...PAID_ORDER_STATUSES]);
    if (scopeIds) ordersQ = ordersQ.in("event_id", scopeIds.length ? scopeIds : ["00000000-0000-0000-0000-000000000000"]);
    const { data: orderRows, error: ordersError } = await ordersQ;

    console.log("Confirmed orders fetched:", orderRows?.length, "Error:", ordersError);

    // deno-lint-ignore no-explicit-any
    const orders: FinancialOrder[] = (orderRows || []).map((o: any) => ({
      ...o,
      fee_absorbed: Array.isArray(o.events) ? o.events[0]?.fee_absorbed === true : o.events?.fee_absorbed === true,
    }));

    // Regra oficial (supabase/functions/_shared/financials.ts): Total Bruto, Taxas do Site e
    // Líquido do Produtor calculados pedido a pedido
    const totals = summarizeOrders(orders);
    const byEvent = summarizeOrdersByEvent(orders);

    const confirmedOrderIds = orders.map((o) => o.id).filter(Boolean) as string[];

    // Check-ins só de ingressos de pedidos pagos (por evento do ingresso)
    let total_checkins = 0;
    const checkinsByEvent: Record<string, number> = {};
    if (confirmedOrderIds.length > 0) {
      const { data: tickets, error: ticketsError } = await supabaseAdmin
        .from("tickets")
        .select("check_in_status, order_id, event_id")
        .in("order_id", confirmedOrderIds);

      console.log("Tickets fetched:", tickets?.length, "Error:", ticketsError);

      // deno-lint-ignore no-explicit-any
      for (const t of (tickets || []) as any[]) {
        if (t.check_in_status !== "used") continue;
        total_checkins += 1;
        if (t.event_id) checkinsByEvent[t.event_id] = (checkinsByEvent[t.event_id] || 0) + 1;
      }
    }

    // Fetch events count
    let eventsQ = supabaseAdmin.from("events").select("id").is("deleted_at", null);
    if (scopeIds) eventsQ = eventsQ.in("id", scopeIds.length ? scopeIds : ["00000000-0000-0000-0000-000000000000"]);
    const { data: events, error: eventsError } = await eventsQ;

    console.log("Events fetched:", events?.length, "Error:", eventsError);

    const toPayload = (s: FinancialSummary, checkins: number) => ({
      orders: s.orders,
      tickets: s.tickets,
      tickets_subtotal: s.ticketsSubtotal,
      platform_fees: s.platformFees,
      total_bruto: s.grossTotal,
      producer_net: s.producerNet,
      checkins,
    });

    const per_event: Record<string, ReturnType<typeof toPayload>> = {};
    for (const [eventId, summary] of Object.entries(byEvent)) {
      per_event[eventId] = toPayload(summary, checkinsByEvent[eventId] || 0);
    }

    const result = {
      ...toPayload(totals, total_checkins),
      per_event,
      total_tickets: totals.tickets,
      total_checkins,
      total_events: events?.length || 0,
      // Campos antigos (telas que ainda não foram atualizadas)
      total_revenue: totals.producerNet,
      total_fees: totals.platformFees,
      net_receivable: totals.producerNet,
    };

    console.log("Dashboard metrics result:", JSON.stringify(result));

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("Dashboard metrics error:", err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
