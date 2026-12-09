import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WhatsAppAssessmentVideoHandoff } from "@/lib/whatsappAssessmentHandoff";

const { resolveBlob } = vi.hoisted(() => ({ resolveBlob: vi.fn() }));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock("@/lib/whatsappAssessmentVideo", () => ({ resolveWhatsAppAssessmentVideoBlob: resolveBlob }));
vi.mock("@/lib/prescription/companyAssessmentProtocol", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/prescription/companyAssessmentProtocol")>()),
  // version 0 keeps the built-in "Postura + OHS" preset (8 cuts), as in the bug report.
  fetchCompanyAssessmentProtocol: vi.fn(async () => ({ version: 0, protocol: null })),
}));
vi.mock("@/lib/generatePDFs", () => ({ generateAssessmentPDF: vi.fn() }));
vi.mock("@/lib/prescription/pdfMeta", () => ({ loadCompanyPDFMeta: vi.fn() }));
vi.mock("@/lib/studentFiles", () => ({ saveStudentFile: vi.fn() }));
vi.mock("@/lib/sendStudentMedia", () => ({ sendPdfToStudentWhatsApp: vi.fn() }));

import VideoAssessment from "./VideoAssessment";

const handoff = (): WhatsAppAssessmentVideoHandoff => ({
  version: 1, studentId: "student-a", chatId: "chat-a", messageId: "message-a",
});

const restorers: Array<() => void> = [];
function stub<T extends object>(target: T, key: string, descriptor: PropertyDescriptor) {
  const previous = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, ...descriptor });
  restorers.push(() => {
    if (previous) Object.defineProperty(target, key, previous);
    else delete (target as Record<string, unknown>)[key];
  });
}

beforeEach(() => {
  resolveBlob.mockReset();
  // A browser-like video element: metadata loads after src is set and each seek completes.
  const media = HTMLMediaElement.prototype;
  const times = new WeakMap<HTMLMediaElement, number>();
  stub(media, "duration", { get: () => 102 });
  stub(media, "videoWidth", { get: () => 360 });
  stub(media, "videoHeight", { get: () => 640 });
  stub(media, "src", {
    get() { return "blob:video"; },
    set(this: HTMLMediaElement) { setTimeout(() => this.dispatchEvent(new Event("loadedmetadata")), 5); },
  });
  stub(media, "currentTime", {
    get(this: HTMLMediaElement) { return times.get(this) ?? 0; },
    set(this: HTMLMediaElement, value: number) {
      times.set(this, value);
      setTimeout(() => this.dispatchEvent(new Event("seeked")), 5);
    },
  });
  const pixels = new Uint8ClampedArray(360 * 640 * 4).fill(200);
  stub(HTMLCanvasElement.prototype, "getContext", {
    value: () => ({ drawImage: vi.fn(), getImageData: () => ({ data: pixels }) }),
  });
  stub(HTMLCanvasElement.prototype, "toDataURL", { value: () => "data:image/jpeg;base64,AAAA" });
  stub(HTMLCanvasElement.prototype, "toBlob", {
    value: (callback: BlobCallback) => callback(new Blob(["frame"], { type: "image/jpeg" })),
  });
  stub(URL, "createObjectURL", { value: () => "blob:video" });
});

afterEach(() => {
  while (restorers.length) restorers.pop()!();
});

describe("VideoAssessment WhatsApp video handoff", () => {
  it("finishes loading and cutting when the parent re-renders with an equal handoff object", { timeout: 10_000 }, async () => {
    let releaseBlob!: (blob: Blob) => void;
    resolveBlob.mockImplementation(() => new Promise<Blob>((resolve) => { releaseBlob = resolve; }));
    const onConsumed = vi.fn();
    const { rerender } = render(
      <VideoAssessment studentId="student-a" companyId="company-a"
        initialWhatsAppVideo={handoff()} onInitialVideoConsumed={onConsumed} />,
    );
    await waitFor(() => expect(resolveBlob).toHaveBeenCalledTimes(1));

    // The Studio resolves the handoff again (new object, same message) while the video downloads.
    rerender(
      <VideoAssessment studentId="student-a" companyId="company-a"
        initialWhatsAppVideo={handoff()} onInitialVideoConsumed={onConsumed} />,
    );
    await act(async () => { releaseBlob(new Blob(["video"], { type: "video/mp4" })); });

    await waitFor(() => expect(onConsumed).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(screen.queryByText(/Carregando o vídeo da conversa/)).toBeNull();
    expect(screen.queryByText(/Extraindo cortes/)).toBeNull();
    expect(resolveBlob).toHaveBeenCalledTimes(1);
  });

  it("does not leave spinners behind when the handoff is withdrawn mid-load", async () => {
    let releaseBlob!: (blob: Blob) => void;
    resolveBlob.mockImplementation(() => new Promise<Blob>((resolve) => { releaseBlob = resolve; }));
    const onConsumed = vi.fn();
    const { rerender } = render(
      <VideoAssessment studentId="student-a" companyId="company-a"
        initialWhatsAppVideo={handoff()} onInitialVideoConsumed={onConsumed} />,
    );
    await waitFor(() => expect(resolveBlob).toHaveBeenCalledTimes(1));

    rerender(<VideoAssessment studentId="student-a" companyId="company-a" initialWhatsAppVideo={null} />);
    await act(async () => { releaseBlob(new Blob(["video"], { type: "video/mp4" })); });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.queryByText(/Extraindo cortes/)).toBeNull();
    expect(onConsumed).not.toHaveBeenCalled();
  });
});
