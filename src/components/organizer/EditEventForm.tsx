import { useState, useEffect, useCallback, useRef } from "react";
import { Plus, Trash2, Loader2, AlertTriangle, CheckCircle2, ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FieldError } from "@/components/ui/field-error";
import { useFieldErrors } from "@/hooks/useFieldErrors";
import { cn } from "@/lib/utils";
import { SectorField } from "@/components/organizer/SectorField";
import { ComboManager } from "@/components/organizer/ComboManager";
import {
  comboDraftToRow,
  comboRowToDraft,
  validateComboDrafts,
  type ComboDraft,
  type ComboErrors,
  type ComboRow,
} from "@/lib/comboDrafts";
import {
  DEFAULT_SECTOR,
  groupRowsBySector,
  keepOneActivePerSector,
  nextBatchName,
  nextSectorSuggestion,
  normalizeSectorName,
  orderRowsBySector,
} from "@/lib/sectors";
import { EditEventFormSkeleton } from "@/components/organizer/OrganizerSkeletons";
import { finalizeSlug, sanitizeSlugInput, slugPreview } from "@/lib/eventUrl";
import {
  ERROR_SELECT_CLASS,
  describedBy,
  errorClass,
  eventValidators,
  focusFirstInvalid,
  updateBatchFieldError,
  validateBatchName,
  validateBatchPrice,
  validateBatchQuantity,
  validateBatchRows,
  validateEventBasics,
  type BatchErrors,
  type BatchField,
  type EventBasics,
  type EventField,
} from "@/lib/validation";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/useAuth";
import { MetaTrackingFields, type MetaTrackingValue } from "@/components/organizer/MetaTrackingFields";
import { loadMetaTracking, saveMetaTracking } from "@/lib/metaTracking";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";

const EVENT_CATEGORIES = [
  "Festa Universitária",
  "Shows",
  "Teatro",
  "Esportes",
  "Tecnologia",
  "Gastronomia",
  "Comédia",
  "Arte & Cultura",
  "Outros",
];

interface BatchRow {
  id?: string;
  name: string;
  price: string;
  total_quantity: string;
  available_quantity: number;
  original_total: number;
  is_active: boolean;
  sort_order: number;
  /** Setor / categoria (Pista, VIP…). "Geral" = evento sem setores. */
  sector_name: string;
  isNew?: boolean;
  /** Chave local de lotes ainda não salvos (lotes salvos usam o próprio id). */
  uid?: string;
}

const rowKey = (batch: BatchRow) => batch.id ?? batch.uid ?? "";
const batchSector = (batch: BatchRow) => batch.sector_name;

/** Ingressos já vendidos de um lote salvo — a quantidade total não pode ficar abaixo disso. */
const soldOf = (batch: BatchRow) =>
  batch.id ? Math.max(0, batch.original_total - batch.available_quantity) : 0;

/** Campo do formulário -> campo de validação. */
const EVENT_FIELD_MAP = {
  title: "title",
  slug: "slug",
  category: "category",
  event_date: "date",
  event_time: "time",
  location: "location",
} as const;

const basicsFrom = (f: {
  title: string;
  slug?: string;
  category: string;
  event_date: string;
  event_time: string;
  location: string;
}): EventBasics => ({
  title: f.title,
  slug: f.slug,
  category: f.category,
  date: f.event_date,
  time: f.event_time,
  location: f.location,
});

interface EditEventFormProps {
  eventId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
}

export function EditEventForm({ eventId, open, onOpenChange, onSaved }: EditEventFormProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [removedBatchIds, setRemovedBatchIds] = useState<string[]>([]);
  // Combos promocionais (Etapa 7.2)
  const [combos, setCombos] = useState<ComboDraft[]>([]);
  const [comboErrors, setComboErrors] = useState<Record<string, ComboErrors>>({});
  const [removedComboIds, setRemovedComboIds] = useState<string[]>([]);
  const { isAdmin, isMasterAdmin } = useAuth();
  const canEditTracking = isAdmin || isMasterAdmin;
  const [metaTracking, setMetaTracking] = useState<MetaTrackingValue>({ pixelId: "", capiToken: "" });
  const [metaLoading, setMetaLoading] = useState(false);
  const [originalSlug, setOriginalSlug] = useState("");
  const [form, setForm] = useState({
    title: "",
    slug: "",
    description: "",
    event_date: "",
    event_time: "",
    event_end_time: "",
    location: "",
    venue: "",
    category: "",
    published: true,
    fee_absorbed: false,
    show_remaining_tickets: false,
    cover_image_url: "" as string | null,
    organizer_id: "",
  });
  const { errors, setErrors, revalidate, clearErrors } = useFieldErrors<EventField>();
  const slugChanged = !!originalSlug && !!finalizeSlug(form.slug) && finalizeSlug(form.slug) !== originalSlug;
  const [batchErrors, setBatchErrors] = useState<Record<string, BatchErrors>>({});
  const [batchesError, setBatchesError] = useState<string | undefined>();
  const contentRef = useRef<HTMLDivElement>(null);
  const batchesErrorRef = useRef<HTMLDivElement>(null);
  const nextBatchUid = useRef(1);

  const load = useCallback(async () => {
    if (!eventId) return;
    setLoading(true);
    clearErrors();
    setBatchErrors({});
    setBatchesError(undefined);
    setCoverFile(null);
    setCoverPreview(null);
    setRemovedBatchIds([]);
    setCombos([]);
    setComboErrors({});
    setRemovedComboIds([]);

    // Combos: consulta à parte e tolerante a erro (tabela nova da Etapa 7.2)
    supabase
      .from("ticket_combos")
      .select(
        "id, title, description, price, total_quantity, available_quantity, primary_sector_name, auto_generate_partner_ticket, partner_event_id, partner_batch_id, partner_instructions, is_active",
      )
      .eq("event_id", eventId)
      .order("created_at", { ascending: true })
      .then(
        ({ data, error }) => {
          if (error || !Array.isArray(data)) return;
          const rows = (data as unknown as ComboRow[]).filter((row) => typeof row?.title === "string");
          setCombos(rows.map(comboRowToDraft));
        },
        () => {},
      );

    if (canEditTracking) {
      setMetaLoading(true);
      loadMetaTracking(eventId)
        .then(setMetaTracking)
        .finally(() => setMetaLoading(false));
    }

    const [{ data: ev, error }, { data: bs }] = await Promise.all([
      supabase.from("events").select("*").eq("id", eventId).maybeSingle(),
      supabase
        .from("ticket_batches")
        .select("id, name, price, total_quantity, available_quantity, is_active, sort_order, sector_name")
        .eq("event_id", eventId)
        .order("sort_order", { ascending: true }),
    ]);

    if (error || !ev) {
      toast({ title: "Erro ao carregar evento", description: error?.message, variant: "destructive" });
      setLoading(false);
      return;
    }

    setOriginalSlug(ev.slug ?? "");
    setForm({
      title: ev.title ?? "",
      slug: ev.slug ?? "",
      description: ev.description ?? "",
      event_date: ev.event_date ?? "",
      event_time: (ev.event_time ?? "").slice(0, 5),
      event_end_time: (ev.event_end_time ?? "")?.slice(0, 5) ?? "",
      location: ev.location ?? "",
      venue: ev.venue ?? "",
      category: ev.category ?? "Outros",
      published: !!ev.published,
      fee_absorbed: !!ev.fee_absorbed,
      show_remaining_tickets: !!ev.show_remaining_tickets,
      cover_image_url: ev.cover_image_url,
      organizer_id: ev.organizer_id,
    });

    setBatches(
      (bs || []).map((b) => ({
        id: b.id,
        name: b.name,
        price: String(b.price ?? ""),
        total_quantity: String(b.total_quantity ?? ""),
        available_quantity: b.available_quantity ?? 0,
        original_total: b.total_quantity ?? 0,
        is_active: !!b.is_active,
        sort_order: b.sort_order ?? 0,
        sector_name: normalizeSectorName((b as { sector_name?: string | null }).sector_name),
      }))
    );
    setLoading(false);
  }, [eventId, clearErrors, canEditTracking]);

  useEffect(() => {
    if (open && eventId) load();
  }, [open, eventId, load]);

  const setField = (field: string, value: unknown) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    // Se o campo estava com erro, revalida com o novo valor (e limpa quando ficar válido).
    if (field in EVENT_FIELD_MAP) {
      const validationField = EVENT_FIELD_MAP[field as keyof typeof EVENT_FIELD_MAP];
      revalidate(
        validationField,
        eventValidators[validationField](basicsFrom({ ...form, [field]: value } as typeof form)),
      );
    }
  };

  const batchFieldMessage = (batch: BatchRow, field: BatchField, value: string) => {
    if (field === "name") return validateBatchName(value);
    if (field === "price") return validateBatchPrice(value);
    return validateBatchQuantity(value, Math.max(1, soldOf(batch)));
  };

  const updateBatch = (index: number, field: keyof BatchRow, value: string | boolean) => {
    const batch = batches[index];
    setBatches((prev) => prev.map((b, i) => (i === index ? { ...b, [field]: value } : b)));
    if (batch && (field === "name" || field === "price" || field === "total_quantity")) {
      const errorField: BatchField = field === "total_quantity" ? "quantity" : field;
      setBatchErrors((prev) =>
        updateBatchFieldError(prev, rowKey(batch), errorField, batchFieldMessage(batch, errorField, String(value))),
      );
    }
  };

  /** Ativa o lote só dentro do setor dele: os outros setores continuam com o lote que já tinham. */
  const setActiveBatch = (index: number) =>
    setBatches((prev) => {
      const sector = normalizeSectorName(prev[index]?.sector_name);
      return prev.map((b, i) =>
        normalizeSectorName(b.sector_name) === sector ? { ...b, is_active: i === index } : b,
      );
    });

  const newBatchRow = (name: string, sector: string, isActive: boolean, sortOrder: number): BatchRow => ({
    name,
    price: "",
    total_quantity: "",
    available_quantity: 0,
    original_total: 0,
    is_active: isActive,
    sort_order: sortOrder,
    sector_name: sector,
    isNew: true,
    uid: `new-${nextBatchUid.current++}`,
  });

  /** Novo lote no setor indicado (padrão: o do último lote), com a numeração daquele setor. */
  const addBatch = (sector?: string) =>
    setBatches((prev) => {
      const target = normalizeSectorName(sector ?? prev[prev.length - 1]?.sector_name);
      const firstInSector = !prev.some((b) => normalizeSectorName(b.sector_name) === target);
      return [...prev, newBatchRow(nextBatchName(prev, batchSector, target), target, firstInSector, prev.length)];
    });

  /** Novo setor (ex.: VIP) com o seu "Lote 1" já à venda. */
  const addSector = () =>
    setBatches((prev) => [...prev, newBatchRow("Lote 1", nextSectorSuggestion(prev.map(batchSector)), true, prev.length)]);

  const removeBatch = (index: number) => {
    const batch = batches[index];
    if (batch.id && batch.total_quantity && batch.available_quantity < Number(batch.total_quantity)) {
      toast({
        title: "Lote com vendas",
        description: "Este lote já possui ingressos vendidos e não pode ser removido.",
        variant: "destructive",
      });
      return;
    }
    if (batch.id) setRemovedBatchIds((prev) => [...prev, batch.id!]);
    setBatches((prev) => prev.filter((_, i) => i !== index));
    setBatchErrors((prev) => {
      const { [rowKey(batch)]: _removed, ...rest } = prev;
      return rest;
    });
  };

  const handleCoverChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setCoverFile(file);
      setCoverPreview(URL.createObjectURL(file));
    }
  };

  const handleSave = async () => {
    if (!eventId) return;

    const basicsErrors = validateEventBasics(basicsFrom(form));
    const { rowErrors, general } = validateBatchRows(
      batches.map((b) => ({
        key: rowKey(b),
        name: b.name,
        price: b.price,
        quantity: b.total_quantity,
        minimumQuantity: Math.max(1, soldOf(b)),
      })),
    );
    const nextComboErrors = validateComboDrafts(combos);
    setErrors(basicsErrors);
    setBatchErrors(rowErrors);
    setBatchesError(general);
    setComboErrors(nextComboErrors);
    if (
      Object.keys(basicsErrors).length > 0 ||
      Object.keys(rowErrors).length > 0 ||
      Object.keys(nextComboErrors).length > 0
    ) {
      focusFirstInvalid(contentRef.current);
      return;
    }
    if (general) {
      batchesErrorRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      return;
    }

    setSaving(true);
    try {
      let coverImageUrl = form.cover_image_url;
      if (coverFile) {
        const fileExt = coverFile.name.split(".").pop();
        const fileName = `${form.organizer_id}/${Date.now()}.${fileExt}`;
        const { error: uploadError } = await supabase.storage
          .from("event-covers")
          .upload(fileName, coverFile);
        if (uploadError) {
          toast({ title: "Erro ao enviar imagem", description: uploadError.message, variant: "destructive" });
        } else {
          coverImageUrl = supabase.storage.from("event-covers").getPublicUrl(fileName).data.publicUrl;
        }
      }

      const { error: evError } = await supabase
        .from("events")
        .update({
          title: form.title,
          // em branco: o banco mantém o link atual; preenchido: só sanitizado (duplicata => 23505)
          ...(finalizeSlug(form.slug) ? { slug: finalizeSlug(form.slug) } : {}),
          description: form.description || null,
          event_date: form.event_date,
          event_time: form.event_time,
          event_end_time: form.event_end_time || null,
          location: form.location,
          venue: form.venue || form.location.split(",")[0]?.trim() || form.location,
          category: form.category,
          published: form.published,
          fee_absorbed: form.fee_absorbed,
          show_remaining_tickets: form.show_remaining_tickets,
          cover_image_url: coverImageUrl,
        })
        .eq("id", eventId);

      if (evError) {
        if (evError.code === "23505" && /slug/i.test(`${evError.message} ${evError.details ?? ""}`)) {
          setErrors({ slug: "Este link já está em uso por outro evento. Escolha outro." });
          focusFirstInvalid(contentRef.current);
          setSaving(false);
          return;
        }
        toast({ title: "Erro ao salvar evento", description: evError.message, variant: "destructive" });
        return;
      }

      if (canEditTracking) {
        try {
          await saveMetaTracking(eventId, metaTracking);
        } catch (err: any) {
          toast({ title: "Rastreamento Meta não salvo", description: err?.message, variant: "destructive" });
        }
      }

      if (removedBatchIds.length > 0) {
        await supabase.from("ticket_batches").delete().in("id", removedBatchIds);
      }

      // Setores juntos (sequência de lotes contínua por setor) e no máximo um lote ativo por setor
      const rowsToSave = keepOneActivePerSector(orderRowsBySector(batches, batchSector), batchSector);
      for (let i = 0; i < rowsToSave.length; i++) {
        const b = rowsToSave[i];
        const sector = normalizeSectorName(b.sector_name);
        if (!b.name || !b.price || !b.total_quantity) continue;
        const total = parseInt(b.total_quantity, 10);
        if (b.id) {
          const sold = Math.max(0, b.original_total - b.available_quantity);
          const { error } = await supabase
            .from("ticket_batches")
            .update({
              name: b.name,
              price: parseFloat(b.price),
              total_quantity: total,
              // keep stock consistent with what has already been sold
              available_quantity: Math.max(0, total - sold),
              is_active: b.is_active,
              sort_order: i,
              sector_name: sector,
              status: b.is_active ? "active" : total - sold <= 0 ? "sold_out" : "inactive",
            })
            .eq("id", b.id);
          if (error) throw error;
        } else {
          const { error } = await supabase.from("ticket_batches").insert({
            event_id: eventId,
            name: b.name,
            price: parseFloat(b.price),
            total_quantity: total,
            available_quantity: total,
            is_active: b.is_active,
            sort_order: i,
            sector_name: sector,
            status: b.is_active ? "active" : "inactive",
          });
          if (error) throw error;
        }
      }

      // Combos: apaga os removidos (só os sem vendas podem ser removidos), atualiza e cria
      if (removedComboIds.length > 0) {
        const { error } = await supabase.from("ticket_combos").delete().in("id", removedComboIds);
        if (error) throw error;
      }
      for (const combo of combos) {
        const row = comboDraftToRow(combo, eventId);
        const { error } = combo.id
          ? await supabase.from("ticket_combos").update(row).eq("id", combo.id)
          : await supabase.from("ticket_combos").insert(row);
        if (error) throw error;
      }

      toast({ title: "Evento atualizado com sucesso!" });
      onOpenChange(false);
      onSaved?.();
    } catch (err) {
      toast({
        title: "Erro ao salvar",
        description: err instanceof Error ? err.message : "Erro inesperado",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!eventId) return;
    setDeleting(true);
    try {
      const [{ count: ticketCount }, { count: orderCount }] = await Promise.all([
        supabase.from("tickets").select("id", { count: "exact", head: true }).eq("event_id", eventId),
        supabase.from("orders").select("id", { count: "exact", head: true }).eq("event_id", eventId),
      ]);

      const hasHistory = (ticketCount || 0) > 0 || (orderCount || 0) > 0;

      if (hasHistory) {
        const { error } = await supabase
          .from("events")
          .update({ deleted_at: new Date().toISOString(), published: false })
          .eq("id", eventId);
        if (error) throw error;
        toast({
          title: "Evento arquivado",
          description: "Como já existem vendas, o evento foi arquivado para preservar o histórico financeiro.",
        });
      } else {
        await supabase.from("ticket_batches").delete().eq("event_id", eventId);
        const { error } = await supabase.from("events").delete().eq("id", eventId);
        if (error) throw error;
        toast({ title: "Evento excluído" });
      }

      setConfirmOpen(false);
      onOpenChange(false);
      onSaved?.();
    } catch (err) {
      toast({
        title: "Erro ao excluir",
        description: err instanceof Error ? err.message : "Erro inesperado",
        variant: "destructive",
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          ref={contentRef}
          data-testid="edit-event-dialog"
          className="w-[95vw] max-w-3xl lg:max-w-4xl max-h-[90dvh] flex flex-col overflow-x-hidden p-0 gap-0"
        >
          <DialogHeader className="px-6 pt-6 pb-4 border-b border-border">
            <DialogTitle className="text-xl font-bold">Editar Evento</DialogTitle>
          </DialogHeader>

          {loading ? (
            <EditEventFormSkeleton />
          ) : (
            <div className="flex-1 overflow-y-auto overflow-x-hidden px-6 py-5 space-y-6">
              {/* Status */}
              <div className="flex items-center justify-between rounded-xl bg-secondary/60 px-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-foreground">
                    {form.published ? "Publicado" : "Pausado"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {form.published
                      ? "Visível na home e aberto para vendas"
                      : "Oculto para novos compradores"}
                  </p>
                </div>
                <Switch
                  checked={form.published}
                  onCheckedChange={(v) => setField("published", v)}
                  aria-label="Alternar publicação do evento"
                />
              </div>

              {/* Cover */}
              <div className="space-y-2">
                <Label className="text-sm font-semibold">Banner do Evento</Label>
                <div className="relative rounded-xl overflow-hidden bg-secondary aspect-video">
                  {coverPreview || form.cover_image_url ? (
                    <img
                      src={coverPreview || form.cover_image_url || ""}
                      alt={`Capa do evento ${form.title}`}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                      <ImageIcon className="h-8 w-8" />
                    </div>
                  )}
                </div>
                <Input type="file" accept="image/*" onChange={handleCoverChange} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-title" className="text-sm font-semibold">Nome do Evento</Label>
                <Input
                  id="edit-title"
                  value={form.title}
                  onChange={(e) => setField("title", e.target.value)}
                  className={errorClass(errors.title)}
                  aria-invalid={errors.title ? true : undefined}
                  aria-describedby={describedBy("edit-title", errors.title)}
                />
                <FieldError id="edit-title" message={errors.title} />
              </div>

              <div>
                <Label htmlFor="edit-slug" className="text-sm font-semibold">
                  Link personalizado (Slug)
                </Label>
                <Input
                  id="edit-slug"
                  value={form.slug}
                  onChange={(e) => setField("slug", sanitizeSlugInput(e.target.value))}
                  placeholder="pul_pari_ursanos"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className={errorClass(errors.slug)}
                  aria-invalid={errors.slug ? true : undefined}
                  aria-describedby={describedBy("edit-slug", errors.slug)}
                />
                <p className="mt-1 break-all text-xs text-muted-foreground" data-testid="slug-preview">
                  {slugPreview(form.slug || originalSlug || "…")}
                  {slugChanged && " — o endereço antigo deixa de funcionar (links com o ID continuam valendo)."}
                </p>
                <FieldError id="edit-slug" message={errors.slug} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-category" className="text-sm font-semibold">Categoria</Label>
                <Select value={form.category} onValueChange={(v) => setField("category", v)}>
                  <SelectTrigger
                    id="edit-category"
                    className={errorClass(errors.category, ERROR_SELECT_CLASS)}
                    aria-invalid={errors.category ? true : undefined}
                    aria-describedby={describedBy("edit-category", errors.category)}
                  >
                    <SelectValue placeholder="Selecione..." />
                  </SelectTrigger>
                  <SelectContent>
                    {EVENT_CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError id="edit-category" message={errors.category} />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="edit-date" className="text-sm font-semibold">Data</Label>
                  <Input
                    id="edit-date"
                    type="date"
                    value={form.event_date}
                    onChange={(e) => setField("event_date", e.target.value)}
                    className={errorClass(errors.date)}
                    aria-invalid={errors.date ? true : undefined}
                    aria-describedby={describedBy("edit-date", errors.date)}
                  />
                  <FieldError id="edit-date" message={errors.date} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit-time" className="text-sm font-semibold">Início</Label>
                  <Input
                    id="edit-time"
                    type="time"
                    value={form.event_time}
                    onChange={(e) => setField("event_time", e.target.value)}
                    className={errorClass(errors.time)}
                    aria-invalid={errors.time ? true : undefined}
                    aria-describedby={describedBy("edit-time", errors.time)}
                  />
                  <FieldError id="edit-time" message={errors.time} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit-end" className="text-sm font-semibold">Término</Label>
                  <Input
                    id="edit-end"
                    type="time"
                    value={form.event_end_time}
                    onChange={(e) => setField("event_end_time", e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-location" className="text-sm font-semibold">Endereço</Label>
                <Input
                  id="edit-location"
                  value={form.location}
                  onChange={(e) => setField("location", e.target.value)}
                  className={errorClass(errors.location)}
                  aria-invalid={errors.location ? true : undefined}
                  aria-describedby={describedBy("edit-location", errors.location)}
                />
                <FieldError id="edit-location" message={errors.location} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-venue" className="text-sm font-semibold">Local / Espaço</Label>
                <Input
                  id="edit-venue"
                  value={form.venue}
                  onChange={(e) => setField("venue", e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-description" className="text-sm font-semibold">Descrição</Label>
                <Textarea
                  id="edit-description"
                  rows={6}
                  value={form.description}
                  onChange={(e) => setField("description", e.target.value)}
                  placeholder="Detalhes do evento, atrações, regras... (quebras de linha são preservadas)"
                  className="whitespace-pre-wrap"
                />
              </div>

              <div className="flex items-center justify-between rounded-xl bg-secondary/60 px-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-foreground">Absorver taxa</p>
                  <p className="text-xs text-muted-foreground">A taxa é descontada do organizador</p>
                </div>
                <Switch
                  checked={form.fee_absorbed}
                  onCheckedChange={(v) => setField("fee_absorbed", v)}
                  aria-label="Absorver taxa de serviço"
                />
              </div>

              <div className="flex items-center justify-between rounded-xl bg-secondary/60 px-4 py-3">
                <div>
                  <p className="text-sm font-semibold text-foreground">Exibir quantidade de ingressos restantes</p>
                  <p className="text-xs text-muted-foreground">Ative para gerar escassez no público quando o lote estiver perto do fim</p>
                </div>
                <Switch
                  checked={form.show_remaining_tickets}
                  onCheckedChange={(v) => setField("show_remaining_tickets", v)}
                  aria-label="Exibir quantidade de ingressos restantes"
                />
              </div>

              {canEditTracking && (
                <MetaTrackingFields value={metaTracking} onChange={setMetaTracking} loading={metaLoading} />
              )}

              {/* Batches */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="text-sm font-semibold">Lotes de Ingressos</Label>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={addSector}>
                      <Plus className="h-4 w-4 mr-1" />
                      Novo setor
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => addBatch()}>
                      <Plus className="h-4 w-4 mr-1" />
                      Novo lote
                    </Button>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  Cada setor (Pista, VIP, Camarote…) tem a sua sequência de lotes e o seu lote ativo; os setores são vendidos ao mesmo tempo.
                </p>

                {batches.length === 0 && (
                  <p className="text-xs text-muted-foreground">Nenhum lote cadastrado.</p>
                )}
                <div ref={batchesErrorRef}>
                  <FieldError id="edit-batches" message={batchesError} />
                </div>

                {groupRowsBySector(batches, batchSector).map((group, _groupIndex, groups) => (
                  <section key={group.sector} className="space-y-3" aria-label={`Setor ${group.sector}`}>
                    {(groups.length > 1 || group.sector !== DEFAULT_SECTOR) && (
                      <div className="flex items-center justify-between pt-1">
                        <h4 className="text-sm font-semibold text-foreground">{group.sector}</h4>
                        <Button variant="ghost" size="sm" onClick={() => addBatch(group.sector)}>
                          <Plus className="h-4 w-4 mr-1" />
                          Lote em {group.sector}
                        </Button>
                      </div>
                    )}
                    {group.items.map(({ row: batch, index }) => {
                      const key = rowKey(batch);
                      const rowErrors = batchErrors[key] ?? {};
                      const hasRowErrors = Object.keys(rowErrors).length > 0;
                      const nameId = `edit-batch-${key}-name`;
                      const priceId = `edit-batch-${key}-price`;
                      const quantityId = `edit-batch-${key}-quantity`;
                      return (
                        <div
                          key={key || `new-${index}`}
                          className={cn(
                            "rounded-xl border border-border p-3 space-y-3",
                            hasRowErrors && "border-destructive/60 bg-destructive/5"
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex-1">
                              <Input
                                id={nameId}
                                value={batch.name}
                                onChange={(e) => updateBatch(index, "name", e.target.value)}
                                placeholder="Nome do lote"
                                aria-label="Nome do lote"
                                className={cn("h-9", errorClass(rowErrors.name))}
                                aria-invalid={rowErrors.name ? true : undefined}
                                aria-describedby={describedBy(nameId, rowErrors.name)}
                              />
                              <FieldError id={nameId} message={rowErrors.name} />
                            </div>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => removeBatch(index)}
                              aria-label={`Remover ${batch.name}${group.sector === DEFAULT_SECTOR ? "" : ` (${group.sector})`}`}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </div>
                          <SectorField
                            id={`edit-batch-${key}-sector`}
                            value={batch.sector_name}
                            onChange={(value) => updateBatch(index, "sector_name", normalizeSectorName(value))}
                          />
                          <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <Label htmlFor={priceId} className="text-xs text-muted-foreground">Preço (R$)</Label>
                              <Input
                                id={priceId}
                                type="number"
                                step="0.01"
                                min="0"
                                value={batch.price}
                                onChange={(e) => updateBatch(index, "price", e.target.value)}
                                className={cn("h-9", errorClass(rowErrors.price))}
                                aria-invalid={rowErrors.price ? true : undefined}
                                aria-describedby={describedBy(priceId, rowErrors.price)}
                              />
                              <FieldError id={priceId} message={rowErrors.price} />
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor={quantityId} className="text-xs text-muted-foreground">Quantidade total</Label>
                              <Input
                                id={quantityId}
                                type="number"
                                min="1"
                                step="1"
                                value={batch.total_quantity}
                                onChange={(e) => updateBatch(index, "total_quantity", e.target.value)}
                                className={cn("h-9", errorClass(rowErrors.quantity))}
                                aria-invalid={rowErrors.quantity ? true : undefined}
                                aria-describedby={describedBy(quantityId, rowErrors.quantity)}
                              />
                              <FieldError id={quantityId} message={rowErrors.quantity} />
                            </div>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-xs text-muted-foreground">
                              {batch.id ? `${batch.available_quantity} disponíveis` : "Novo lote"}
                            </span>
                            <div className="flex items-center gap-2">
                              {batch.is_active && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Ativo
                                </span>
                              )}
                              <Switch
                                checked={batch.is_active}
                                disabled={batch.is_active}
                                onCheckedChange={() => setActiveBatch(index)}
                                aria-label={`Ativar ${batch.name}${group.sector === DEFAULT_SECTOR ? "" : ` (${group.sector})`}`}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </section>
                ))}
              </div>

              <ComboManager
                combos={combos}
                onChange={(next) => {
                  const gone = combos.filter((c) => c.id && !next.some((n) => n.uid === c.uid)).map((c) => c.id!);
                  if (gone.length) setRemovedComboIds((prev) => [...prev, ...gone]);
                  setCombos(next);
                }}
                sectors={groupRowsBySector(batches, batchSector).map((g) => g.sector)}
                currentEventId={eventId ?? undefined}
                errors={comboErrors}
                onErrorsChange={setComboErrors}
              />
            </div>
          )}

          <DialogFooter className="flex-row gap-3 border-t border-border px-6 py-4 pb-6">
            <Button
              variant="outline"
              className="text-destructive hover:text-destructive"
              onClick={() => setConfirmOpen(true)}
              disabled={saving || loading}
            >
              <Trash2 className="h-4 w-4 mr-2" />
              Excluir
            </Button>
            <Button variant="gradient" className="flex-1" onClick={handleSave} disabled={saving || loading}>
              {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Salvar alterações
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Excluir evento?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja excluir o evento? Esta ação não pode ser desfeita. Se já houver
              ingressos ou pedidos vinculados, o evento será apenas arquivado para preservar o
              histórico financeiro.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleDelete();
              }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Processando..." : "Excluir"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
