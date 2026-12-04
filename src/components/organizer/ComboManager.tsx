import { useEffect, useState } from "react";
import { Gift, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { FieldError } from "@/components/ui/field-error";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { formatBRL } from "@/lib/purchase";
import { normalizeSectorName } from "@/lib/sectors";
import {
  emptyComboDraft,
  sectorOptions,
  validateComboDraft,
  type ComboDraft,
  type ComboErrors,
  type ComboField,
} from "@/lib/comboDrafts";

interface PartnerEvent {
  id: string;
  title: string;
  event_date: string;
}

interface PartnerBatch {
  id: string;
  name: string;
  sector_name: string | null;
  available_quantity: number;
  price: number | string;
}

interface ComboManagerProps {
  combos: ComboDraft[];
  onChange: (next: ComboDraft[]) => void;
  /** Setores dos lotes do evento atual (opções de "Setor no evento atual"). */
  sectors: string[];
  /** Evento sendo editado (não aparece como parceiro). */
  currentEventId?: string;
  errors?: Record<string, ComboErrors>;
  onErrorsChange?: (next: Record<string, ComboErrors>) => void;
}

const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

const formatDate = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
};

/**
 * Seção "Combos Promocionais" dos formulários de evento (Etapa 7.2).
 * Cada combo: título, descrição, preço, quantidade, setor no evento atual e o interruptor
 * "Gerar ingresso automático para o Evento X?":
 *  - ligado: escolhe um evento ativo do próprio organizador e o lote/setor dele (estoque baixado
 *    junto e 2º ingresso emitido automaticamente);
 *  - desligado: instruções de retirada/uso no parceiro, impressas no ingresso.
 */
export function ComboManager({ combos, onChange, sectors, currentEventId, errors = {}, onErrorsChange }: ComboManagerProps) {
  const { user, isMasterAdmin } = useAuth();
  const userId = user?.id;
  const [partnerEvents, setPartnerEvents] = useState<PartnerEvent[]>([]);
  const [batchesByEvent, setBatchesByEvent] = useState<Record<string, PartnerBatch[]>>({});

  // Eventos ativos (não excluídos, de hoje em diante) do próprio organizador — só quando algum
  // combo liga a emissão automática
  const needsPartners = combos.some((c) => c.auto);
  useEffect(() => {
    if (!userId || !needsPartners) return;
    let active = true;
    const today = new Date().toISOString().slice(0, 10);
    let query = supabase.from("events").select("id, title, event_date").is("deleted_at", null).gte("event_date", today);
    if (!isMasterAdmin) query = query.eq("organizer_id", userId);
    query.order("event_date", { ascending: true }).then(({ data }) => {
      if (active) setPartnerEvents(((data ?? []) as PartnerEvent[]).filter((e) => e.id !== currentEventId));
    });
    return () => {
      active = false;
    };
  }, [userId, isMasterAdmin, currentEventId, needsPartners]);

  // Lotes/setores de cada evento parceiro escolhido (carregados uma vez por evento)
  const partnerIds = combos.filter((c) => c.auto && c.partnerEventId).map((c) => c.partnerEventId);
  const missing = partnerIds.filter((id, i) => partnerIds.indexOf(id) === i && !(id in batchesByEvent));
  useEffect(() => {
    if (missing.length === 0) return;
    let active = true;
    for (const eventId of missing) {
      supabase
        .from("ticket_batches")
        .select("id, name, sector_name, available_quantity, price")
        .eq("event_id", eventId)
        .order("sort_order", { ascending: true })
        .then(({ data }) => {
          if (active) setBatchesByEvent((prev) => ({ ...prev, [eventId]: (data ?? []) as PartnerBatch[] }));
        });
    }
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing.join(",")]);

  const update = (uid: string, patch: Partial<ComboDraft>) => {
    const next = combos.map((c) => (c.uid === uid ? { ...c, ...patch } : c));
    onChange(next);
    // Erro some assim que o campo fica válido
    if (errors[uid] && onErrorsChange) {
      const draft = next.find((c) => c.uid === uid)!;
      const fresh = validateComboDraft(draft);
      const kept: ComboErrors = {};
      for (const key of Object.keys(errors[uid]) as ComboField[]) if (fresh[key]) kept[key] = fresh[key];
      const all = { ...errors };
      if (Object.keys(kept).length) all[uid] = kept;
      else delete all[uid];
      onErrorsChange(all);
    }
  };

  const add = () => onChange([...combos, emptyComboDraft(sectors[0])]);
  const remove = (uid: string) => onChange(combos.filter((c) => c.uid !== uid));

  return (
    <section className="space-y-3" aria-labelledby="combo-manager-title">
      <div className="flex items-center justify-between gap-2">
        <h3 id="combo-manager-title" className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Gift className="h-4 w-4 text-primary" aria-hidden="true" />
          Combos Promocionais
        </h3>
        <Button type="button" variant="outline" size="sm" onClick={add}>
          <Plus className="h-4 w-4 mr-1" />
          Adicionar combo
        </Button>
      </div>
      {combos.length === 0 && (
        <p className="text-xs text-muted-foreground">
          Venda este evento junto com outro (ex.: "Esquenta + Festa Principal") por um preço promocional.
        </p>
      )}

      {combos.map((combo, index) => {
        const e = errors[combo.uid] ?? {};
        const id = (field: string) => `combo-${combo.uid}-${field}`;
        const invalid = (field: ComboField) =>
          e[field] ? { "aria-invalid": true as const, "aria-describedby": `${id(field)}-error` } : {};
        const partnerBatches = (batchesByEvent[combo.partnerEventId] ?? []).filter(
          (b) => b.available_quantity > 0 || b.id === combo.partnerBatchId,
        );
        const knownPartner = partnerEvents.some((p) => p.id === combo.partnerEventId);
        const label = combo.title.trim() || `Combo ${index + 1}`;

        return (
          <div
            key={combo.uid}
            role="group"
            aria-label={`Combo ${label}`}
            className={cn("space-y-3 rounded-xl border-2 p-4", combo.isActive ? "border-primary/30" : "border-border opacity-80")}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-primary">
                Combo
              </span>
              {combo.sold > 0 ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">{combo.sold} vendido(s) · Ativo</span>
                  <Switch
                    checked={combo.isActive}
                    onCheckedChange={(checked) => update(combo.uid, { isActive: checked })}
                    aria-label={`Ativar combo ${label}`}
                  />
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-destructive"
                  onClick={() => remove(combo.uid)}
                  aria-label={`Remover combo ${label}`}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={id("title")}>Título do combo</Label>
              <Input
                id={id("title")}
                value={combo.title}
                maxLength={120}
                placeholder="Ex.: Combo Esquenta + Festa Principal"
                onChange={(ev) => update(combo.uid, { title: ev.target.value })}
                className={cn(e.title && "border-destructive")}
                {...invalid("title")}
              />
              <FieldError id={id("title")} message={e.title} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={id("description")}>Descrição</Label>
              <Textarea
                id={id("description")}
                value={combo.description}
                rows={2}
                placeholder="O que o combo inclui"
                onChange={(ev) => update(combo.uid, { description: ev.target.value })}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={id("price")}>Preço promocional (R$)</Label>
                <Input
                  id={id("price")}
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={combo.price}
                  onChange={(ev) => update(combo.uid, { price: ev.target.value })}
                  className={cn(e.price && "border-destructive")}
                  {...invalid("price")}
                />
                <FieldError id={id("price")} message={e.price} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("quantity")}>Quantidade disponível</Label>
                <Input
                  id={id("quantity")}
                  type="number"
                  inputMode="numeric"
                  min={Math.max(1, combo.sold)}
                  step="1"
                  value={combo.quantity}
                  onChange={(ev) => update(combo.uid, { quantity: ev.target.value })}
                  className={cn(e.quantity && "border-destructive")}
                  {...invalid("quantity")}
                />
                <FieldError id={id("quantity")} message={e.quantity} />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={id("sector")}>Setor no evento atual</Label>
              <select
                id={id("sector")}
                className={selectClass}
                value={normalizeSectorName(combo.primarySector)}
                onChange={(ev) => update(combo.uid, { primarySector: ev.target.value })}
              >
                {sectorOptions(sectors, combo.primarySector).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg bg-secondary/60 p-3">
              <Label htmlFor={id("auto")} className="text-sm leading-snug">
                Gerar ingresso automático para o Evento X?
              </Label>
              <Switch
                id={id("auto")}
                checked={combo.auto}
                onCheckedChange={(checked) => update(combo.uid, { auto: checked })}
              />
            </div>

            {combo.auto ? (
              <div className="grid gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor={id("partnerEventId")}>Evento parceiro</Label>
                  <select
                    id={id("partnerEventId")}
                    className={cn(selectClass, e.partnerEventId && "border-destructive")}
                    value={combo.partnerEventId}
                    onChange={(ev) => update(combo.uid, { partnerEventId: ev.target.value, partnerBatchId: "" })}
                    {...invalid("partnerEventId")}
                  >
                    <option value="">Selecione um dos seus eventos</option>
                    {!knownPartner && combo.partnerEventId && <option value={combo.partnerEventId}>Evento selecionado</option>}
                    {partnerEvents.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} — {formatDate(p.event_date)}
                      </option>
                    ))}
                  </select>
                  <FieldError id={id("partnerEventId")} message={e.partnerEventId} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={id("partnerBatchId")}>Lote/setor do evento parceiro</Label>
                  <select
                    id={id("partnerBatchId")}
                    className={cn(selectClass, e.partnerBatchId && "border-destructive")}
                    value={combo.partnerBatchId}
                    disabled={!combo.partnerEventId}
                    onChange={(ev) => update(combo.uid, { partnerBatchId: ev.target.value })}
                    {...invalid("partnerBatchId")}
                  >
                    <option value="">{combo.partnerEventId ? "Selecione o lote/setor" : "Escolha o evento primeiro"}</option>
                    {partnerBatches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {normalizeSectorName(b.sector_name)} · {b.name} — {formatBRL(Number(b.price))} (restam {b.available_quantity})
                      </option>
                    ))}
                  </select>
                  <FieldError id={id("partnerBatchId")} message={e.partnerBatchId} />
                  <p className="text-xs text-muted-foreground">
                    Cada combo vendido baixa 1 ingresso deste lote e gera o ingresso do evento parceiro automaticamente.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor={id("partnerInstructions")}>Instruções de retirada/uso no parceiro</Label>
                <Textarea
                  id={id("partnerInstructions")}
                  value={combo.partnerInstructions}
                  rows={2}
                  maxLength={500}
                  placeholder="Ex.: Apresente este QR Code na portaria do evento parceiro até 01h"
                  onChange={(ev) => update(combo.uid, { partnerInstructions: ev.target.value })}
                  className={cn(e.partnerInstructions && "border-destructive")}
                  {...invalid("partnerInstructions")}
                />
                <FieldError id={id("partnerInstructions")} message={e.partnerInstructions} />
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
