import { useState } from "react";
import { Download, Loader2, Share2 } from "lucide-react";
import { toast } from "sonner";
import { canShareFiles, downloadMedia, prepareMediaFile, shareFile } from "@/lib/whatsappExport";
import { cn } from "@/lib/utils";

/** Botões "Baixar" e "Compartilhar" embaixo de áudio, imagem, vídeo ou arquivo. */
export function WhatsAppMediaActions({ src, fileName, mime, className }: { src: string; fileName: string; mime?: string | null; className?: string }) {
  const [busy, setBusy] = useState<"download" | "share" | null>(null);
  // Arquivo já baixado: o segundo toque compartilha na hora, dentro do gesto.
  const [prepared, setPrepared] = useState<File | null>(null);

  const download = async () => {
    if (busy) return;
    setBusy("download");
    try {
      await downloadMedia(src, fileName);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível obter a mídia.");
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    if (busy) return;
    setBusy("share");
    try {
      const file = prepared ?? await prepareMediaFile(src, fileName, mime);
      const result = await shareFile(file);
      if (result === "needs_tap") {
        setPrepared(file);
        toast.message("Arquivo pronto. Toque em “Compartilhar agora”.");
        return;
      }
      setPrepared(null);
      if (result === "downloaded") toast.message("Este navegador não compartilha arquivos; o arquivo foi baixado.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível compartilhar a mídia.");
    } finally {
      setBusy(null);
    }
  };

  const button = "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium opacity-80 hover:bg-black/5 hover:opacity-100 disabled:opacity-50 dark:hover:bg-white/10";
  return (
    <div className={cn("mb-1 flex flex-wrap gap-1", className)}>
      <button type="button" className={button} onClick={() => void download()} disabled={busy !== null} aria-label={`Baixar ${fileName}`}>
        {busy === "download" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />} Baixar
      </button>
      {canShareFiles() && (
        <button type="button" className={cn(button, prepared && "bg-primary/15 opacity-100")} onClick={() => void share()} disabled={busy !== null} aria-label={`Compartilhar ${fileName}`}>
          {busy === "share" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Share2 className="h-3 w-3" />} {prepared ? "Compartilhar agora" : "Compartilhar"}
        </button>
      )}
    </div>
  );
}
