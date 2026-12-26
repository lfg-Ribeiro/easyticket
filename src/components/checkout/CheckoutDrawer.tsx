import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  CreditCard,
  QrCode,
  Copy,
  Check,
  X,
  Timer,
  RefreshCw,
} from "lucide-react";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldError } from "@/components/ui/field-error";
import { BuyerFields } from "@/components/checkout/BuyerFields";
import { ReferralBadge } from "@/components/checkout/ReferralBadge";
import { useFieldErrors } from "@/hooks/useFieldErrors";
import { cn } from "@/lib/utils";
import { attachOrderReferral } from "@/lib/referral-attach";
import {
  buyerValidators,
  cardValidators,
  describedBy,
  errorClass,
  focusFirstInvalid,
  formatPhone,
  validateBuyer,
  validateCard,
  type BuyerField,
  type CardField,
  type CardValues,
} from "@/lib/validation";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useCountdown } from "@/hooks/useCountdown";
import type { Event } from "@/types/event";
import { isPaymentConfirmed } from "@/lib/payment-status";
import { getMetaBrowserIds, trackMetaEvent } from "@/lib/metaPixel";
import { useSectorCart } from "@/hooks/useSectorCart";
import { calculateOrderTotals } from "@/lib/financials";
import {
  CheckoutSummary,
  SectorTicketSelector,
} from "@/components/checkout/SectorTicketSelector";
import { describeCart, toCheckoutItems } from "@/lib/sectors";
import { getFunctionErrorMessage } from "@/lib/functionError";
import { cartToAnalyticsItems, trackBeginCheckout } from "@/lib/analytics";

interface CheckoutDrawerProps {
  event: Event;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type PaymentMethod = "card" | "pix";
type CheckoutField = BuyerField | CardField;
type CheckoutStep = "quantity" | "payment" | "processing";

export function CheckoutDrawer({
  event,
  open,
  onOpenChange,
}: CheckoutDrawerProps) {
  const navigate = useNavigate();
  const [step, setStep] = useState<CheckoutStep>("quantity");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("pix");
  const [isGeneratingPix, setIsGeneratingPix] = useState(false);
  const [pixGenerated, setPixGenerated] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pixCode, setPixCode] = useState("");
  const [qrCodeImage, setQrCodeImage] = useState<string | null>(null);
  const [pixPaymentId, setPixPaymentId] = useState("");
  const [pixOrderId, setPixOrderId] = useState("");
  const [pixTransactionId, setPixTransactionId] = useState("");
  const [isCheckingPayment, setIsCheckingPayment] = useState(false);
  const countdown = useCountdown(15 * 60);
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    cpf: "",
    phone: "",
  });
  const { errors, setErrors, revalidate, clearErrors } =
    useFieldErrors<CheckoutField>();
  const rootRef = useRef<HTMLDivElement>(null);
  const [cardData, setCardData] = useState({
    number: "",
    holderName: "",
    expiry: "",
    cvv: "",
  });

  // Carrinho multi-setor (ex.: 2x Pista + 1x VIP). Valores só para exibir: quem define o
  // valor cobrado é o servidor (create-checkout / reserve_order_items) com os preços do banco.
  const sectorCart = useSectorCart(event);
  const { cart } = sectorCart;
  const quantity = cart.quantity;
  // Total exibido, enviado ao GA4 e usado como fallback do valor do Pix/cartão: regra única de
  // src/lib/financials.ts (5%, mín. R$ 2,50 por pedido) — o mesmo valor que a RPC grava.
  const { buyerTotal: total } = calculateOrderTotals({
    subtotal: cart.subtotal,
    feeAbsorbed: !!event.feeAbsorbed,
    paymentMethod,
  });

  const formatCurrency = (value: number) =>
    new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
    }).format(value);

  const formatCPF = (value: string) => {
    const numbers = value.replace(/\D/g, "").slice(0, 11);
    return numbers
      .replace(/(\d{3})(\d)/, "$1.$2")
      .replace(/(\d{3})(\d)/, "$1.$2")
      .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
  };

  /** Aplica a máscara, atualiza o valor e remove o erro assim que a correção for válida. */
  const handleBuyerChange = (field: BuyerField, rawValue: string) => {
    const value =
      field === "cpf"
        ? formatCPF(rawValue)
        : field === "phone"
          ? formatPhone(rawValue)
          : rawValue;
    setFormData((prev) => ({ ...prev, [field]: value }));
    revalidate(field, buyerValidators[field](value));
  };

  const handleCardChange = (
    field: CardField,
    key: keyof CardValues,
    value: string,
  ) => {
    const next = { ...cardData, [key]: value };
    setCardData(next);
    revalidate(field, cardValidators[field](next));
  };

  /** Valida os dados do comprador (e do cartão, se for o caso) e leva o foco ao primeiro campo inválido. */
  const runValidation = (includeCard: boolean) => {
    const next = {
      ...validateBuyer(formData),
      ...(includeCard ? validateCard(cardData) : {}),
    };
    setErrors(next);
    if (Object.keys(next).length > 0) {
      focusFirstInvalid(rootRef.current);
      return false;
    }
    return true;
  };

  const createCheckout = async () => {
    const items = toCheckoutItems(cart);
    // Evento montado sem o id do lote (formato antigo): o servidor escolhe o lote à venda
    const serverPicksBatch =
      items.length === 0 && sectorCart.single && quantity > 0;
    if (quantity === 0 || (items.length === 0 && !serverPicksBatch)) {
      throw new Error("Selecione pelo menos um ingresso.");
    }
    trackMetaEvent("InitiateCheckout", {
      content_ids: [event.id],
      content_type: "product",
      num_items: quantity,
      value: total,
      currency: "BRL",
    });
    // GA4 (só com consentimento de cookies)
    trackBeginCheckout({ value: total, items: cartToAnalyticsItems(event, cart.lines) });
    // Formato novo: items = [{ batch_id, quantity } | { combo_id, quantity }]. Com um único lote
    // avulso também vai o formato antigo (batch_id + quantity), que a versão anterior do
    // create-checkout entende. Com vários setores ou combos o formato antigo NÃO vai: uma versão
    // antiga da função recusa (400) em vez de cobrar errado.
    const onlyItem = items.length === 1 ? items[0] : undefined;
    const legacy =
      onlyItem && "batch_id" in onlyItem
        ? { batch_id: onlyItem.batch_id, quantity: onlyItem.quantity }
        : serverPicksBatch
          ? { quantity }
          : {};
    const { data, error } = await supabase.functions.invoke("create-checkout", {
      body: {
        ...getMetaBrowserIds(),
        event_id: event.id,
        ...(items.length > 0 ? { items } : {}),
        ...legacy,
        buyer_name: formData.name,
        buyer_email: formData.email,
        buyer_cpf: formData.cpf,
        buyer_phone: formData.phone,
        payment_method: paymentMethod,
      },
    });

    if (error || data?.error) {
      throw new Error(
        await getFunctionErrorMessage(
          error,
          data,
          "Não foi possível reservar seus ingressos. Tente novamente.",
        ),
      );
    }

    // Grava a indicação (?ref=) no pedido logo após criá-lo, antes do pagamento. Não bloqueia a compra.
    await attachOrderReferral(data?.order?.id, event.id);

    return data;
  };

  const navigateToSuccess = (txn: string, ordId?: string, pmtId?: string) => {
    const params = new URLSearchParams({
      eventId: event.id,
      name: formData.name,
      email: formData.email,
      quantity: quantity.toString(),
      txn,
    });
    if (pmtId || pixPaymentId) params.set("paymentId", pmtId || pixPaymentId);
    if (ordId || pixOrderId) params.set("orderId", ordId || pixOrderId);
    params.set("total", total.toFixed(2));
    const batchLabel =
      describeCart(cart) || cart.lines[0]?.batchName || event.activeBatchName;
    if (batchLabel) params.set("batch", batchLabel);
    onOpenChange(false);
    navigate(`/purchase-success?${params.toString()}`);
  };

  const handleGeneratePix = async () => {
    if (!runValidation(false)) return;
    setIsGeneratingPix(true);
    try {
      // 1. Create order as pending
      const checkoutResult = await createCheckout();
      const orderId = checkoutResult.order?.id;
      const txnId = checkoutResult.transaction_id;
      setPixOrderId(orderId || "");
      setPixTransactionId(txnId || "");

      // 2. Generate PIX via Asaas
      const { data, error } = await supabase.functions.invoke(
        "create-pix-payment",
        {
          body: {
            amount: Number(checkoutResult.order?.total_amount ?? total),
            customer_cpf: formData.cpf,
            customer_name: formData.name,
            // contato real do comprador: o cliente do Asaas é silenciado com ele (sem taxa de mensageria)
            customer_email: formData.email,
            customer_phone: formData.phone,
            order_id: orderId,
          },
        },
      );
      if (error) {
        let message = "Erro ao gerar PIX";
        try {
          const body = await (error as any).context?.json?.();
          if (body?.error) message = body.error;
        } catch {
          /* keep generic message */
        }
        throw new Error(message);
      }
      setPixCode(data.pix_code || "");
      setQrCodeImage(data.qr_code_image || null);
      setPixPaymentId(data.payment_id || "");
      setPixGenerated(true);
      countdown.start();
    } catch (err) {
      toast({
        title:
          err instanceof Error && err.message
            ? err.message
            : "Erro ao gerar PIX",
        variant: "destructive",
      });
    } finally {
      setIsGeneratingPix(false);
    }
  };

  const handleRegeneratePix = async () => {
    setPixGenerated(false);
    setPixCode("");
    setQrCodeImage(null);
    countdown.reset();
    await handleGeneratePix();
  };

  const handleCopyPix = () => {
    navigator.clipboard.writeText(pixCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast({ title: "Código PIX copiado!" });
  };

  const handleCheckoutSuccess = (result: any) => {
    console.log("📧 [EMAIL DATA]", {
      to: formData.email,
      event: event.title,
      ticketLink: `https://www.easyticket.dev.br/tickets`,
      emailSent: result.email_sent,
      emailData: result.email_data,
    });
    toast({ title: `📧 E-mail de confirmação enviado para ${formData.email}` });
    navigateToSuccess(result.transaction_id, result.order?.id);
  };

  const handleJaPaguei = async () => {
    if (!pixPaymentId) return;
    setIsCheckingPayment(true);
    try {
      const { data, error } = await supabase.functions.invoke(
        "check-payment-status",
        {
          body: { payment_id: pixPaymentId, order_id: pixOrderId },
        },
      );
      if (error) throw error;
      if (isPaymentConfirmed(data)) {
        toast({ title: "Pagamento confirmado! 🎉" });
        navigateToSuccess(pixTransactionId, pixOrderId, pixPaymentId);
      } else {
        toast({
          title: "Pagamento ainda não confirmado. Aguarde alguns instantes.",
          variant: "destructive",
        });
      }
    } catch {
      toast({ title: "Erro ao verificar pagamento", variant: "destructive" });
    } finally {
      setIsCheckingPayment(false);
    }
  };

  const handleConfirmPayment = async () => {
    // PIX: order already created, navigate to success for polling
    navigateToSuccess(pixTransactionId, pixOrderId, pixPaymentId);
  };

  const formatCardNumber = (value: string) => {
    const nums = value.replace(/\D/g, "").slice(0, 16);
    return nums.replace(/(\d{4})(?=\d)/g, "$1 ");
  };

  const formatExpiry = (value: string) => {
    const nums = value.replace(/\D/g, "").slice(0, 4);
    if (nums.length >= 3) return `${nums.slice(0, 2)}/${nums.slice(2)}`;
    return nums;
  };

  const handleCardPayment = async () => {
    if (!runValidation(true)) return;
    setStep("processing");
    try {
      const checkoutResult = await createCheckout();
      const orderId = checkoutResult.order?.id;
      const txnId = checkoutResult.transaction_id;

      const expiryParts = cardData.expiry.split("/");
      const { data, error } = await supabase.functions.invoke(
        "create-card-payment",
        {
          body: {
            amount: Number(checkoutResult.order?.total_amount ?? total),
            customer_cpf: formData.cpf,
            customer_name: formData.name,
            customer_email: formData.email,
            customer_phone: formData.phone,
            holder_name: cardData.holderName,
            number: cardData.number.replace(/\D/g, ""),
            expiry_month: expiryParts[0],
            expiry_year: `20${expiryParts[1]}`,
            ccv: cardData.cvv,
            event_id: event.id,
            quantity,
            buyer_cpf: formData.cpf,
            order_id: orderId,
          },
        },
      );

      if (error) throw error;
      if (isPaymentConfirmed(data)) {
        toast({ title: "Pagamento aprovado! 🎉" });
        navigateToSuccess(txnId, orderId);
      } else {
        toast({
          title: "Pagamento não aprovado. Verifique os dados do cartão.",
          variant: "destructive",
        });
        setStep("quantity");
      }
    } catch {
      setStep("quantity");
      toast({
        title: "Erro ao processar pagamento com cartão",
        variant: "destructive",
      });
    }
  };

  const resetAndClose = () => {
    setStep("quantity");
    sectorCart.reset();
    setPaymentMethod("pix");
    setPixGenerated(false);
    setFormData({ name: "", email: "", cpf: "", phone: "" });
    clearErrors();
    onOpenChange(false);
  };

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="max-h-[90dvh]">
        <div className="mx-auto w-full max-w-md">
          <DrawerHeader className="text-left relative">
            <DrawerClose
              aria-label="Fechar"
              className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full hover:bg-secondary"
            >
              <X className="h-5 w-5" />
            </DrawerClose>
            <DrawerTitle className="text-xl">Finalizar Compra</DrawerTitle>
          </DrawerHeader>

          <div
            ref={rootRef}
            className="px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-5 overflow-y-auto overscroll-contain scroll-smooth max-h-[calc(90dvh-6rem)]"
          >
            {step === "processing" ? (
              <div className="text-center py-12 space-y-4">
                <div className="w-16 h-16 mx-auto rounded-full border-4 border-primary border-t-transparent animate-spin" />
                <p className="text-lg font-semibold text-foreground">
                  Processando pagamento...
                </p>
              </div>
            ) : (
              <>
                {/* Event Summary */}
                <div className="flex gap-3 p-3 bg-secondary rounded-xl">
                  <img
                    src={event.image}
                    alt={event.title}
                    className="w-16 h-16 rounded-lg object-cover"
                  />
                  <div className="flex-1 min-w-0">
                    <h3 className="font-semibold text-foreground text-sm line-clamp-2">
                      {event.title}
                    </h3>
                    <p className="text-xs text-muted-foreground mt-1">
                      {event.venue}
                    </p>
                  </div>
                </div>

                {/* Ingressos: setor(es), lote atual e quantidade */}
                <SectorTicketSelector
                  cart={sectorCart}
                  showRemaining={event.showRemainingTickets}
                  size="touch"
                  locked={pixGenerated}
                />

                <ReferralBadge eventId={event.id} />

                {/* Guest Checkout Form */}
                <BuyerFields
                  idPrefix="d"
                  values={formData}
                  errors={errors}
                  onChange={handleBuyerChange}
                />

                {/* Payment Method */}
                <div className="space-y-3">
                  <h3 className="font-semibold text-foreground">Pagamento</h3>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      aria-pressed={paymentMethod === "pix"}
                      onClick={() => {
                        setPaymentMethod("pix");
                        setPixGenerated(false);
                      }}
                      className={`min-h-[44px] p-4 rounded-xl border-2 transition-all flex flex-col items-center gap-2 ${
                        paymentMethod === "pix"
                          ? "border-primary bg-primary/5"
                          : "border-border hover:border-primary/50"
                      }`}
                    >
                      <QrCode
                        className={`h-6 w-6 ${paymentMethod === "pix" ? "text-primary" : "text-muted-foreground"}`}
                      />
                      <span
                        className={`text-sm font-medium ${paymentMethod === "pix" ? "text-primary" : "text-foreground"}`}
                      >
                        PIX
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={paymentMethod === "card"}
                      onClick={() => setPaymentMethod("card")}
                      className={`min-h-[44px] p-4 rounded-xl border-2 transition-all flex flex-col items-center gap-2 ${
                        paymentMethod === "card"
                          ? "border-primary bg-primary/5"
                          : "border-border hover:border-primary/50"
                      }`}
                    >
                      <CreditCard
                        className={`h-6 w-6 ${paymentMethod === "card" ? "text-primary" : "text-muted-foreground"}`}
                      />
                      <span
                        className={`text-sm font-medium ${paymentMethod === "card" ? "text-primary" : "text-foreground"}`}
                      >
                        Cartão
                      </span>
                    </button>
                  </div>

                  {/* Card Payment Form */}
                  {paymentMethod === "card" && (
                    <div className="space-y-3 pt-2">
                      <div>
                        <Label htmlFor="d-cardNumber" className="text-sm">
                          Número do Cartão
                        </Label>
                        <Input
                          id="d-cardNumber"
                          value={cardData.number}
                          onChange={(e) =>
                            handleCardChange(
                              "cardNumber",
                              "number",
                              formatCardNumber(e.target.value),
                            )
                          }
                          placeholder="0000 0000 0000 0000"
                          className={cn(
                            "mt-1 min-h-[44px]",
                            errorClass(errors.cardNumber),
                          )}
                          inputMode="numeric"
                          autoComplete="cc-number"
                          maxLength={19}
                          aria-invalid={errors.cardNumber ? true : undefined}
                          aria-describedby={describedBy(
                            "d-cardNumber",
                            errors.cardNumber,
                          )}
                        />
                        <FieldError
                          id="d-cardNumber"
                          message={errors.cardNumber}
                        />
                      </div>
                      <div>
                        <Label htmlFor="d-holderName" className="text-sm">
                          Nome no Cartão
                        </Label>
                        <Input
                          id="d-holderName"
                          value={cardData.holderName}
                          onChange={(e) =>
                            handleCardChange(
                              "holderName",
                              "holderName",
                              e.target.value.toUpperCase(),
                            )
                          }
                          placeholder="NOME COMO NO CARTÃO"
                          className={cn(
                            "mt-1 min-h-[44px]",
                            errorClass(errors.holderName),
                          )}
                          autoCapitalize="characters"
                          autoComplete="cc-name"
                          aria-invalid={errors.holderName ? true : undefined}
                          aria-describedby={describedBy(
                            "d-holderName",
                            errors.holderName,
                          )}
                        />
                        <FieldError
                          id="d-holderName"
                          message={errors.holderName}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label htmlFor="d-expiry" className="text-sm">
                            Validade
                          </Label>
                          <Input
                            id="d-expiry"
                            value={cardData.expiry}
                            onChange={(e) =>
                              handleCardChange(
                                "expiry",
                                "expiry",
                                formatExpiry(e.target.value),
                              )
                            }
                            placeholder="MM/AA"
                            className={cn(
                              "mt-1 min-h-[44px]",
                              errorClass(errors.expiry),
                            )}
                            inputMode="numeric"
                            autoComplete="cc-exp"
                            maxLength={5}
                            aria-invalid={errors.expiry ? true : undefined}
                            aria-describedby={describedBy(
                              "d-expiry",
                              errors.expiry,
                            )}
                          />
                          <FieldError id="d-expiry" message={errors.expiry} />
                        </div>
                        <div>
                          <Label htmlFor="d-cvv" className="text-sm">
                            CVV
                          </Label>
                          <Input
                            id="d-cvv"
                            value={cardData.cvv}
                            onChange={(e) =>
                              handleCardChange(
                                "cvv",
                                "cvv",
                                e.target.value.replace(/\D/g, "").slice(0, 4),
                              )
                            }
                            placeholder="123"
                            className={cn(
                              "mt-1 min-h-[44px]",
                              errorClass(errors.cvv),
                            )}
                            inputMode="numeric"
                            autoComplete="cc-csc"
                            maxLength={4}
                            type="password"
                            aria-invalid={errors.cvv ? true : undefined}
                            aria-describedby={describedBy("d-cvv", errors.cvv)}
                          />
                          <FieldError id="d-cvv" message={errors.cvv} />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* PIX Payment */}
                  {paymentMethod === "pix" && (
                    <div className="space-y-3 pt-2">
                      {!pixGenerated ? (
                        <Button
                          onClick={handleGeneratePix}
                          variant="outline"
                          className="w-full min-h-[44px]"
                          disabled={isGeneratingPix}
                        >
                          {isGeneratingPix ? (
                            <>
                              <span className="h-4 w-4 border-2 border-primary/30 border-t-primary rounded-full animate-spin mr-2" />
                              Gerando QR Code...
                            </>
                          ) : (
                            "Gerar QR Code PIX"
                          )}
                        </Button>
                      ) : (
                        <div className="space-y-3 animate-fade-in">
                          {/* Countdown Timer */}
                          <div
                            className={`flex items-center justify-center gap-2 p-2.5 rounded-lg text-sm font-semibold ${
                              countdown.isExpired
                                ? "bg-destructive/10 text-destructive"
                                : countdown.secondsLeft <= 120
                                  ? "bg-destructive/10 text-destructive"
                                  : "bg-primary/10 text-primary"
                            }`}
                          >
                            <Timer className="h-4 w-4" />
                            {countdown.isExpired
                              ? "Tempo esgotado! Gere um novo código."
                              : `Reservado por ${countdown.formatted}. Complete o pagamento.`}
                          </div>

                          <div className="bg-secondary p-4 rounded-xl flex flex-col items-center">
                            <div
                              className={`w-40 h-40 rounded-lg flex items-center justify-center mb-3 transition-all duration-500 ${
                                countdown.isExpired ? "blur-md opacity-50" : ""
                              }`}
                            >
                              {qrCodeImage ? (
                                <img
                                  src={qrCodeImage}
                                  alt="QR Code PIX"
                                  className="w-full h-full rounded-lg"
                                />
                              ) : (
                                <div className="w-full h-full bg-foreground rounded-lg flex items-center justify-center">
                                  <div className="grid grid-cols-8 gap-0.5 p-2">
                                    {Array.from({ length: 64 }).map((_, i) => (
                                      <div
                                        key={i}
                                        className={`w-3 h-3 ${i % 3 === 0 || i % 7 === 0 ? "bg-background" : "bg-foreground"}`}
                                      />
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>

                            {countdown.isExpired ? (
                              <Button
                                onClick={handleRegeneratePix}
                                variant="outline"
                                size="sm"
                                className="w-full min-h-[44px]"
                              >
                                <RefreshCw className="h-4 w-4 mr-2" />
                                Gerar Novo Código
                              </Button>
                            ) : (
                              <>
                                <p className="text-xs text-muted-foreground text-center mb-2">
                                  Escaneie ou copie o código
                                </p>
                                <Button
                                  onClick={handleCopyPix}
                                  variant="outline"
                                  size="sm"
                                  className="w-full min-h-[44px]"
                                >
                                  {copied ? (
                                    <>
                                      <Check className="h-4 w-4 mr-2" />
                                      Copiado!
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-4 w-4 mr-2" />
                                      Copiar Código PIX
                                    </>
                                  )}
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Price Summary */}
                <CheckoutSummary
                  cart={cart}
                  single={sectorCart.single}
                  feeAbsorbed={event.feeAbsorbed}
                />

                {/* Action Button */}
                <div className="pt-2 space-y-3">
                  {paymentMethod === "pix" ? (
                    <>
                      <Button
                        onClick={handleConfirmPayment}
                        variant="gradient"
                        size="lg"
                        className="w-full"
                        disabled={!pixGenerated || countdown.isExpired}
                      >
                        Confirmar Pagamento PIX
                      </Button>
                      {pixGenerated && !countdown.isExpired && (
                        <Button
                          onClick={handleJaPaguei}
                          variant="outline"
                          size="lg"
                          className="w-full gap-2"
                          disabled={isCheckingPayment}
                        >
                          {isCheckingPayment ? (
                            <>
                              <span className="h-4 w-4 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
                              Verificando...
                            </>
                          ) : (
                            "Já fiz o pagamento"
                          )}
                        </Button>
                      )}
                    </>
                  ) : (
                    <Button
                      onClick={handleCardPayment}
                      variant="gradient"
                      size="lg"
                      className="w-full"
                    >
                      Pagar {formatCurrency(total)}
                    </Button>
                  )}

                  <p className="text-[11px] text-center text-muted-foreground leading-relaxed">
                    Ao finalizar a compra, você concorda com os{" "}
                    <Link
                      to="/termos"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-foreground"
                    >
                      Termos de Uso
                    </Link>{" "}
                    e a{" "}
                    <Link
                      to="/privacidade"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-foreground"
                    >
                      Política de Privacidade
                    </Link>{" "}
                    da EasyTicket.
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
