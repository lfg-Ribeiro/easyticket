import { ensureCustomerSilenced, getOrCreateSilentCustomer, normalizeBrPhone } from "../_shared/asaasCustomer.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buyerMatchesOrder } from "../_shared/security.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const {
      amount: clientAmount,
      customer_cpf,
      customer_name,
      customer_email,
      customer_phone,
      order_id,
    } = await req.json();

    console.log("💰 [PIX] Received request. order_id:", order_id);

    if (!order_id || !customer_cpf || !customer_name) {
      return new Response(
        JSON.stringify({ error: "Missing required fields: order_id, customer_cpf, customer_name" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // O valor cobrado vem SEMPRE do pedido no banco (calculado no servidor com os preços dos
    // lotes de cada setor), nunca do front.
    const { data: order, error: orderErr } = await supabaseAdmin
      .from("orders")
      .select("id, total_amount, payment_status, buyer_email, buyer_phone, buyer_cpf")
      .eq("id", order_id)
      .maybeSingle();

    // Só o comprador do pedido gera a cobrança: e-mail e CPF precisam ser os gravados no checkout.
    // Mesma resposta para "não existe" e "não é seu", para não revelar pedidos alheios.
    if (orderErr || !order || !buyerMatchesOrder(order, { email: customer_email, cpf: customer_cpf })) {
      return new Response(
        JSON.stringify({ error: "Pedido não encontrado" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (order.payment_status !== "pending") {
      return new Response(
        JSON.stringify({ error: "Este pedido não está mais aguardando pagamento. Atualize a página." }),
        { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const amount = Number(order.total_amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return new Response(
        JSON.stringify({ error: "Valor do pedido inválido" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (clientAmount !== undefined && Math.abs(Number(clientAmount) - amount) >= 0.01) {
      console.warn(`⚠️ [PIX] Valor do front (${clientAmount}) difere do pedido (${amount}); cobrando o do pedido.`);
    }

    const asaasApiKey = Deno.env.get("ASAAS_API_KEY");
    const isProduction = Deno.env.get("ASAAS_PRODUCTION") === "true";
    const baseUrl = isProduction
      ? "https://api.asaas.com/v3"
      : "https://sandbox.asaas.com/api/v3";

    if (asaasApiKey) {
      // ── Real Asaas Integration ──

      // 1. Cliente SEMPRE silenciado (notificationDisabled: true) antes da cobrança, com o telefone
      //    e o e-mail reais do comprador (do formulário ou, se faltar, do pedido no banco)
      const customerResult = await getOrCreateSilentCustomer({
        baseUrl,
        apiKey: asaasApiKey,
        cpf: customer_cpf,
        name: customer_name,
        email: (customer_email || order.buyer_email || "").trim() || null,
        mobilePhone: normalizeBrPhone(customer_phone) || normalizeBrPhone(order.buyer_phone),
      });
    if (!customerResult.ok) {
      return new Response(
        JSON.stringify({ error: `Asaas: ${customerResult.message}` }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    const customerId = customerResult.id;

    // 2. Create PIX payment
      const today = new Date().toISOString().split("T")[0];

      const paymentRes = await fetch(`${baseUrl}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          access_token: asaasApiKey,
        },
        body: JSON.stringify({
          customer: customerId,
          billingType: "PIX",
          value: amount,
          dueDate: today,
          description: "Ingresso EasyTicket",
          externalReference: order_id,
          // Trava dupla contra a taxa de mensageria (o cliente já foi silenciado acima)
          notificationDisabled: true,
        }),
      });

      const paymentData = await paymentRes.json();
      // Reconfere o silêncio do cliente logo após criar a cobrança
      await ensureCustomerSilenced({ baseUrl, apiKey: asaasApiKey, customerId });
      if (!paymentRes.ok || !paymentData.id) {
        console.error("Asaas payment error:", paymentData);
        const asaasMsg = paymentData?.errors?.[0]?.description || "Falha ao gerar cobrança PIX no Asaas";
        return new Response(
          JSON.stringify({ error: `Asaas: ${asaasMsg}` }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // 2.5 CRITICAL: Save Asaas payment.id to order.transaction_id so webhook can find it
      const { error: updateErr } = await supabaseAdmin
        .from("orders")
        .update({ transaction_id: paymentData.id })
        .eq("id", order_id);
      if (updateErr) {
        console.error("⚠️ [PIX] Failed to link order to Asaas payment id:", updateErr);
      } else {
        console.log(`🔗 [PIX] Order ${order_id} linked to Asaas payment ${paymentData.id}`);
      }

      // 3. Get PIX QR Code
      const qrRes = await fetch(`${baseUrl}/payments/${paymentData.id}/pixQrCode`, {
        headers: { access_token: asaasApiKey },
      });

      const qrData = await qrRes.json();

      return new Response(
        JSON.stringify({
          success: true,
          payment_id: paymentData.id,
          status: paymentData.status,
          pix_code: qrData.payload || "",
          qr_code_image: qrData.encodedImage ? `data:image/png;base64,${qrData.encodedImage}` : null,
          expiration: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ── Mock / Simulation Mode ──
    console.log("💰 [MOCK PIX] ASAAS_API_KEY not configured. Simulating PIX payment.");

    const mockPaymentId = `pay_mock_${Date.now().toString(36)}`;
    const mockPixCode = `00020126580014br.gov.bcb.pix0136${crypto.randomUUID()}520400005303986540${amount.toFixed(2)}5802BR5913EASYTICKET6009SAO_PAULO62070503***6304ABCD`;

    return new Response(
      JSON.stringify({
        success: true,
        mock: true,
        payment_id: mockPaymentId,
        status: "PENDING",
        pix_code: mockPixCode,
        qr_code_image: null,
        expiration: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("PIX payment error:", err);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
