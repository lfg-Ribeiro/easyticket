import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Camera, CheckCircle2, XCircle, AlertTriangle, Flashlight, FlashlightOff } from "lucide-react";
import { Html5Qrcode } from "html5-qrcode";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { useScannerAudio } from "@/hooks/useScannerAudio";
import { usePageMeta } from "@/hooks/usePageMeta";
import { pageTitle } from "@/lib/seo";
import { sectorBadgeLabel } from "@/lib/sectors";
import { ComboBadge } from "@/components/tickets/ComboBadge";

type ScanResult = {
  status: "valid" | "used" | "invalid";
  message: string;
  description: string;
  ticket?: {
    holder_name: string;
    holder_email: string;
    event_title: string;
    sector_name?: string;
    combo_title?: string | null;
    partner_instructions?: string | null;
  };
} | null;

export default function OrganizerScan() {
  usePageMeta({
    title: pageTitle("Scanner de Ingressos"),
    description: "Valide ingressos com QR Code na entrada do evento.",
    noindex: true,
  });

  const navigate = useNavigate();
  const { user, loading, session } = useAuth();
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<ScanResult>(null);
  const [validating, setValidating] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const { playSuccess, playError } = useScannerAudio();

  useEffect(() => {
    if (!loading && !user) {
      navigate("/auth", { replace: true });
    }
  }, [user, loading, navigate]);

  const startScanner = useCallback(async () => {
    if (scannerRef.current || !containerRef.current) return;

    try {
      const scanner = new Html5Qrcode("qr-reader");
      scannerRef.current = scanner;

      await scanner.start(
        { facingMode: "environment" },
        {
          fps: 10,
          qrbox: { width: 250, height: 250 },
        },
        (decodedText) => {
          handleQrScan(decodedText);
        },
        () => {}
      );
      setScanning(true);

      // Check if torch is available
      try {
        const capabilities = scanner.getRunningTrackCameraCapabilities();
        if (capabilities.torchFeature().isSupported()) {
          setTorchAvailable(true);
        }
      } catch {
        // Torch not available
      }
    } catch (err) {
      console.error("Camera error:", err);
    }
  }, []);

  const stopScanner = useCallback(async () => {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop();
      } catch {
        // ignore
      }
      scannerRef.current = null;
      setScanning(false);
      setTorchOn(false);
      setTorchAvailable(false);
    }
  }, []);

  const toggleTorch = useCallback(async () => {
    if (!scannerRef.current) return;
    try {
      const capabilities = scannerRef.current.getRunningTrackCameraCapabilities();
      const torch = capabilities.torchFeature();
      if (torch.isSupported()) {
        const newState = !torchOn;
        await torch.apply(newState);
        setTorchOn(newState);
      }
    } catch {
      // ignore
    }
  }, [torchOn]);

  useEffect(() => {
    return () => {
      stopScanner();
    };
  }, [stopScanner]);

  const handleQrScan = async (qrCode: string) => {
    if (validating) return;
    setValidating(true);
    await stopScanner();

    try {
      const { data, error } = await supabase.functions.invoke("validate-ticket", {
        body: { qr_code: qrCode },
      });

      if (error) {
        await playError();
        setResult({
          status: "invalid",
          message: "Erro na validação",
          description: "Não foi possível validar este ingresso.",
        });
      } else {
        const scanResult = data as NonNullable<ScanResult>;
        if (scanResult.status === "valid") {
          await playSuccess();
        } else {
          await playError();
        }
        setResult(scanResult);
      }
    } catch {
      await playError();
      setResult({
        status: "invalid",
        message: "Erro de conexão",
        description: "Verifique sua conexão e tente novamente.",
      });
    } finally {
      setValidating(false);
    }
  };

  const handleScanAgain = () => {
    setResult(null);
    startScanner();
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const getResultColors = () => {
    if (!result) return {};
    switch (result.status) {
      case "valid":
        return { bg: "bg-success/10", border: "border-success", text: "text-success", icon: CheckCircle2 };
      case "used":
        return { bg: "bg-destructive/10", border: "border-destructive", text: "text-destructive", icon: AlertTriangle };
      case "invalid":
        return { bg: "bg-destructive/10", border: "border-destructive", text: "text-destructive", icon: XCircle };
      default:
        return {};
    }
  };

  const colors = getResultColors();

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-background/95 backdrop-blur-lg border-b border-border">
        <div className="container flex items-center gap-3 h-14">
          <button onClick={() => navigate("/organizer")} className="p-2 -ml-2 hover:bg-secondary rounded-lg">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-lg font-bold flex-1">Validador de Ingressos</h1>
          {scanning && torchAvailable && (
            <button
              onClick={toggleTorch}
              className={`p-2 rounded-lg transition-colors ${
                torchOn ? "bg-primary text-primary-foreground" : "hover:bg-secondary text-muted-foreground"
              }`}
              aria-label={torchOn ? "Desligar lanterna" : "Ligar lanterna"}
            >
              {torchOn ? <Flashlight className="h-5 w-5" /> : <FlashlightOff className="h-5 w-5" />}
            </button>
          )}
        </div>
      </header>

      <div className="container max-w-md py-6 space-y-6">
        {/* Scanner or Result */}
        {!result ? (
          <div className="space-y-4">
            <div className="text-center space-y-2">
              <Camera className="h-8 w-8 mx-auto text-primary" />
              <h2 className="text-xl font-bold">Escanear QR Code</h2>
              <p className="text-sm text-muted-foreground">
                Aponte a câmera para o QR Code do ingresso
              </p>
            </div>

            {/* QR Scanner Container */}
            <div
              ref={containerRef}
              className="relative rounded-2xl overflow-hidden bg-secondary aspect-square"
            >
              <div id="qr-reader" className="w-full h-full" />
              {!scanning && !validating && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <Button onClick={startScanner} variant="gradient" size="lg">
                    <Camera className="h-5 w-5 mr-2" />
                    Iniciar Scanner
                  </Button>
                </div>
              )}
              {validating && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/80">
                  <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
                </div>
              )}
            </div>

            {/* Torch hint */}
            {scanning && torchAvailable && (
              <p className="text-center text-xs text-muted-foreground">
                💡 Use o botão de lanterna no topo para ambientes escuros
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-6 animate-fade-up">
            {/* Result Card */}
            <div className={`p-8 rounded-2xl border-2 ${colors.bg} ${colors.border} text-center space-y-4`}>
              {colors.icon && <colors.icon className={`h-16 w-16 mx-auto ${colors.text}`} />}
              <h2 className={`text-2xl font-bold ${colors.text}`}>{result.message}</h2>
              <p className="text-muted-foreground">{result.description}</p>
              {sectorBadgeLabel(result.ticket?.sector_name) && (
                <p
                  data-testid="scan-sector"
                  className={`inline-block rounded-xl border-2 ${colors.border} px-5 py-2 text-3xl font-black uppercase tracking-wide ${colors.text}`}
                >
                  {sectorBadgeLabel(result.ticket?.sector_name)}
                </p>
              )}
              {result.ticket?.combo_title && (
                <p data-testid="scan-combo" className="flex flex-wrap items-center justify-center gap-2 text-base font-semibold text-foreground">
                  <ComboBadge className="text-xs" />
                  <span className="break-words">{result.ticket.combo_title}</span>
                </p>
              )}
            </div>

            {/* Ticket Info */}
            {result.ticket && (
              <div className="bg-card rounded-xl p-4 shadow-card space-y-2">
                <h3 className="font-semibold text-foreground text-sm">Detalhes do ingresso</h3>
                <div className="space-y-1 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Nome</span>
                    <span className="font-medium">{result.ticket.holder_name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">E-mail</span>
                    <span className="font-medium text-xs">{result.ticket.holder_email}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Setor</span>
                    <span className="font-medium">{result.ticket.sector_name || "Geral"}</span>
                  </div>
                  {result.ticket.combo_title && (
                    <div className="flex justify-between gap-3">
                      <span className="text-muted-foreground">Combo</span>
                      <span className="font-medium text-right">{result.ticket.combo_title}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Evento</span>
                    <span className="font-medium">{result.ticket.event_title}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Actions */}
            <Button onClick={handleScanAgain} variant="gradient" size="lg" className="w-full">
              <Camera className="h-5 w-5 mr-2" />
              Escanear Outro
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
