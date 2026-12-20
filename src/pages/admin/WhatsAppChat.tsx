import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";
import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { useWhatsAppSignature } from "@/hooks/useWhatsAppSignature";
import { isMessageTemplateSendAcknowledged, parseMessageTemplateAttachments, scopedMessageTemplateAttachments, type MessageTemplateAttachment } from "@/lib/messageTemplateMedia";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { isChatViewportNearBottom, shouldAutoScrollChat } from "@/lib/chatScroll";
import { Separator } from "@/components/ui/separator";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PreRegistrationDetails } from "@/components/admin/PreRegistrationDetails";
import {
  Send, Search, User, MessageSquare, Users,
  Paperclip, Filter, AlertTriangle, DollarSign, Calendar, Clock,
  Download, MailOpen, Mail, UserPlus, Pencil, X, Image, Mic,
  MessageCircle, ChevronDown, Tag, Trash2, Reply, Activity,
  ArrowLeft, Loader2, Maximize2, Minimize2,
  PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, RefreshCw,
  ClipboardList, Smile, Sticker, FileDown, Inbox, AlarmClock, Pin, Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { format, differenceInDays, isSameDay, isToday, isYesterday } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";
import { WhatsAppMediaActions } from "@/components/WhatsAppMediaActions";
import { AttendanceControls, ChatNotesButton, ChatReminderButton, ScheduleMessageButton, ScheduledMessagesStrip } from "@/components/WhatsAppAttendance";
import { useWhatsAppReminders } from "@/hooks/useWhatsAppReminders";
import { ATTENDANCE_STATUS, attendanceStatusOf, matchesAttendanceFilter, type AttendanceFilter } from "@/lib/whatsappAttendance";
import { mergeRealtimeChat, withPinnedFirst } from "@/lib/whatsappChatList";
import { buildConversationText, conversationFileName, mediaFileName, saveBlob, type ExportableMessage } from "@/lib/whatsappExport";
import { useAuth } from "@/hooks/useAuth";
import { useMaster } from "@/contexts/MasterContext";
import { useLocation, useNavigate } from "react-router-dom";
import { interpolateTemplate } from "@/lib/templateVars";
import { filterMaterializedWorkouts } from "@/lib/workoutPresence";
import { listStudentFiles } from "@/lib/studentFiles";
import { type FunnelStageStudent } from "@/lib/salesFunnelView";
import { businessDateYmd } from "@/lib/businessDate";
import { useRenewalNoticeDays } from "@/hooks/useRenewalNoticeDays";
import { loadStudentPreRegistration, updateStudentPreRegistration } from "@/lib/preRegistrationData";
import type { PreRegistrationData } from "@/lib/preRegistration";
import {
  matchesWhatsAppStatusFilter,
  type WhatsAppStatusFilter,
} from "@/lib/whatsappAudience";
import {
  selectPrescriptionEnrollment,
  selectStudentWorkoutCycleWindow,
} from "@/lib/prescriptionSchedule";
import {
  isUsableMediaUrl,
  normalizeWhatsAppPhoneKey,
  reconcileWhatsAppMessages,
  upsertWhatsAppMessage,
} from "@/lib/whatsappMessages";
import {
  describeWhatsAppMediaDelivery,
  resumableWhatsAppUpload,
  selectWhatsAppUploadMode,
  uploadWhatsAppMediaWith,
} from "@/lib/whatsappMediaUpload";
import { shouldOfferWhatsAppRecipientReview } from "@/lib/whatsappRecipientReview";
import { recordAppPerformanceSample } from "@/lib/appPerformanceTelemetry";
import { persistWhatsAppAssessmentHandoff, resolveWhatsAppAssessmentReturnTo } from "@/lib/whatsappAssessmentHandoff";
import {
  messageEditEligibility,
  normalizeEditedMessageText,
  shouldApplyWhatsAppMessageEditResult,
} from "@/lib/whatsappMessageEdit";
import { consumeTransientLoginNavigation, type CompanyEventDraft, type WhatsAppChatPanelRequest } from "@/lib/whatsappChatPanel";
import { canPinRenewalChat, conflictsWithSavedRenewal, manualSequencePayload, manualSequenceResult, resolveWhatsAppChatRequest, sameRenewalRecipient, studentLoginSendPayload, type StudentLoginDraft, type StudentLoginTarget } from "@/lib/whatsappChatRequest";
import { prepareEmojiWhatsAppSticker, prepareWhatsAppSticker, QUICK_STICKER_EMOJIS } from "@/lib/whatsappSticker";
import { dashboardFeedbackAction } from "@/lib/dashboardFeedback";
import { AthleticClubStar } from "@/components/AthleticClubStar";

type Chat = {
  id: string;
  company_id: string;
  remote_jid: string;
  unread_count: number;
  last_message_at: string | null;
  student_id: string | null;
  instance_id: string;
  last_sender_id: string | null;
  contact_name: string | null;
  contact_photo: string | null;
  category: string | null;
  history_synced_at: string | null;
  attendance_status?: string | null;
  assigned_user_id?: string | null;
  student?: {
    full_name: string;
    whatsapp: string | null;
    category_id: string | null;
    status?: string | null;
    assigned_trainer_id?: string | null;
    sales_stage?: string | null;
    fiscal_completed_at?: string | null;
    payment_link_sent_at?: string | null;
    activated_at?: string | null;
    assessment_due_at?: string | null;
    onboarding_instructions_sent_at?: string | null;
  } | null;
  lastMessage?: string;
};

type Message = {
  id: string;
  chat_id?: string;
  content: string | null;
  source: string;
  type: string;
  created_at: string;
  timestamp: string | null;
  sender_id: string | null;
  media_url: string | null;
  media_type: string | null;
  media_storage_path?: string | null;
  message_id_external: string | null;
  status?: string | null;
  provider_status?: string | null;
  provider_status_at?: string | null;
  delivered_at?: string | null;
  read_at?: string | null;
  failed_at?: string | null;
  is_from_me?: boolean | null;
  edited_at?: string | null;
  edited_by?: string | null;
  dashboardFeedbackId?: string;
  quoted_message_id?: string | null;
  quoted_message_external_id?: string | null;
  quoted_message_preview?: string | null;
  quoted_message_source?: string | null;
};

type StudentContext = {
  cycleNumber: number;
  cycleStartDate: string;
  daysRemaining: number;
  paymentStatus: string;
  hasActiveWorkout: boolean;
  studentName: string;
  planName?: string;
  planValue?: number | null;
  dueDate?: string | null;
  enrollmentEndDate?: string | null;
};

type ChatScopeFilter = "all" | "unread" | "mine" | "pinned" | "groups";
type ChatStatusFilter = WhatsAppStatusFilter;

type BulkFilters = {
  trainerId: string;
  status: string;
  categoryId: string;
  labelId: string;
  base: "all" | "current";
};

type TemplateItem = {
  id: string;
  title: string;
  content: string;
  shortcut: string | null;
  attachments?: unknown;
};

type CategoryItem = {
  id: string;
  name: string;
  color: string;
};

type LabelItem = {
  id: string;
  name: string;
  color: string;
};

type ChatNavigationState = WhatsAppChatPanelRequest;

type DraftRecipient = {
  remoteJid: string;
  studentId: string | null;
  contactName: string;
};

const MESSAGE_PAGE_SIZE = 100;
const EMPTY_CATEGORY_VALUE = "__none__";
const DEFAULT_CATEGORY: CategoryItem = {
  id: "default-regular",
  name: "regular",
  color: "#64748b",
};
const ALL_VALUE = "__all__";
// Gerenciador de mensagens rápidas (mesma tela de /whatsapp-templates), aberto num painel da conversa.
const QuickMessagesManager = lazy(() => import("./WhatsAppTemplates"));

const SCOPE_FILTER_LABELS: Record<ChatScopeFilter, string> = {
  all: "Todas",
  unread: "Não lidas",
  mine: "Meus alunos",
  pinned: "Fixadas",
  groups: "Grupos",
};

const STATUS_FILTER_LABELS: Partial<Record<ChatStatusFilter, string>> = {
  active: "Ativos",
  leads: "Leads",
  renewal: "Renovação",
  pending: "Pendentes",
  assessment: "Avaliação",
};
const whatsappDark = {
  shell: "bg-card",
  list: "bg-card",
  header: "bg-card",
  composer: "bg-card",
  rail: "bg-card",
  mutedRail: "bg-muted/20",
  border: "border-border",
  hover: "hover:bg-muted/50",
  activeRow: "bg-primary/10",
  iconButton: "hover:bg-muted hover:text-foreground",
  incomingBubble: "rounded-bl-md border border-border bg-background text-foreground shadow-sm",
  outgoingBubble: "rounded-br-md bg-primary text-primary-foreground shadow-sm",
  subtleCard: "bg-background",
  mediaPlaceholder: "border-border bg-card text-muted-foreground",
};
const getErrorMessage = (error: unknown, fallback: string) => (
  error instanceof Error ? error.message : fallback
);

const getMessagePreview = (message: Message | null) => {
  if (!message) return "";
  const content = (message.content || "").trim();
  if (content) return content.length > 180 ? `${content.slice(0, 177)}...` : content;
  if (message.media_type || message.type !== "text") return "Mídia";
  return "Mensagem";
};

const formatMessageDay = (value: string) => {
  const date = new Date(value);
  if (isToday(date)) return "Hoje";
  if (isYesterday(date)) return "Ontem";
  return format(date, "dd 'de' MMMM 'de' yyyy", { locale: ptBR });
};

const formatMessageTimestamp = (value: string) => (
  format(new Date(value), "dd/MM/yyyy HH:mm")
);

const getMessageDateValue = (message: Pick<Message, "created_at" | "timestamp">) => {
  const value = message.timestamp || message.created_at;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? message.created_at : value;
};

const isAdministrativeRole = (role: string | null) => (
  role === "admin" || role === "master" || role === "coordinator"
);

const QUICK_EMOJIS = [
  "😀", "😂", "🥰", "😍", "😊", "😉", "😅", "🤔",
  "👏", "🙌", "💪", "👍", "🙏", "🔥", "❤️", "💙",
  "✅", "🎯", "🏋️", "🏃", "🚴", "🏊", "🥇", "🚀",
  "📅", "⏰", "📈", "✨", "🎉", "🤝", "👀", "⚡",
];

function EmojiPickerButton({ disabled, onSelect }: { disabled?: boolean; onSelect: (emoji: string) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 sm:h-9 sm:w-9" disabled={disabled} title="Adicionar emoji" aria-label="Adicionar emoji">
          <Smile className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-72 p-2">
        <div className="grid grid-cols-8 gap-1" aria-label="Emojis">
          {QUICK_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="flex h-8 w-8 items-center justify-center rounded-md text-lg transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => onSelect(emoji)}
              aria-label={`Adicionar ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function StickerPickerButton({
  disabled,
  onSelect,
  onUpload,
}: {
  disabled?: boolean;
  onSelect: (emoji: string) => void;
  onUpload: () => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 sm:h-9 sm:w-9" disabled={disabled} title="Enviar figurinha" aria-label="Abrir figurinhas">
          <Sticker className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-72 p-2">
        <p className="px-1 pb-2 text-xs font-medium text-muted-foreground">Figurinhas</p>
        <div className="grid grid-cols-4 gap-1.5" aria-label="Figurinhas rápidas">
          {QUICK_STICKER_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="flex aspect-square items-center justify-center rounded-lg border border-border bg-background text-3xl transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => onSelect(emoji)}
              aria-label={`Enviar figurinha ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>
        <Button type="button" variant="outline" size="sm" className="mt-2 w-full" onClick={onUpload}>
          <Image className="mr-2 h-4 w-4" />Criar figurinha com imagem
        </Button>
      </PopoverContent>
    </Popover>
  );
}

export function EventSequenceReview({ draft, recipient, locked, sending, uncertain, signatureEnabled, onChange, onSend, onClose }: {
  draft: CompanyEventDraft; recipient: string; locked: boolean; sending: boolean; uncertain: boolean;
  signatureEnabled?: boolean;
  onChange: (draft: CompanyEventDraft) => void; onSend: () => void; onClose: () => void;
}) {
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [previewError, setPreviewError] = useState('');
  const previewEpoch = useRef(0);
  useEffect(() => { const epoch = previewEpoch; epoch.current++; setPreviews({}); setPreviewError(''); return () => { epoch.current++; }; }, [draft.draftId, draft.companyId]);
  const preview = async (part: CompanyEventDraft['parts'][number]) => {
    const epoch = previewEpoch.current;
    if (!part.media || part.media.bucket !== 'whatsapp-media' || !part.media.path.startsWith(`${draft.companyId}/message-settings/`)) {
      setPreviewError('Arquivo fora da empresa deste rascunho.'); return;
    }
    const { data, error } = await supabase.storage.from(part.media.bucket).createSignedUrl(part.media.path, 300);
    if (epoch !== previewEpoch.current) return;
    if (error || !data?.signedUrl) { setPreviewError('Não foi possível abrir a prévia do arquivo.'); return; }
    setPreviews(value => ({ ...value, [part.id]: data.signedUrl }));
  };
  return <section aria-label="Revisar sequência de mensagens" className="max-h-[55vh] overflow-y-auto border-t p-3 space-y-3">
    <p className="text-sm font-semibold">Revisar {draft.parts.length} mensagens para {recipient}</p>
    <p className="text-xs text-muted-foreground">Nada é enviado ao abrir. Confira a ordem, os textos e os arquivos antes de confirmar.</p>
    {signatureEnabled !== undefined && <p className="text-xs text-muted-foreground">Assinatura do profissional: {signatureEnabled ? 'ativada' : 'desativada'}.</p>}
    {draft.parts.map((part, index) => <div key={part.id} className="space-y-2 rounded-lg border p-2">
      <p className="text-xs font-semibold">{index + 1}. {({ text: 'Texto', image: 'Imagem', video: 'Vídeo', audio: 'Áudio' })[part.type]}</p>
      <Textarea aria-label={`Texto da mensagem ${index + 1}`} maxLength={6000} value={part.text} disabled={locked || sending} onChange={e => onChange({ ...draft, parts: draft.parts.map(p => p.id === part.id ? { ...p, text: e.target.value } : p) })} />
      {part.type === 'audio' && part.text.trim() && <p className="text-xs text-muted-foreground">O texto será enviado logo após o áudio, como uma mensagem separada.</p>}
      {part.media && <div className="space-y-2">
        <p className="break-all text-xs">{part.media.fileName}</p>
        <Button variant="outline" size="sm" onClick={() => void preview(part)}>Prévia do arquivo {index + 1}</Button>
        {previews[part.id] && (part.type === 'image' ? <img alt={`Prévia da mensagem ${index + 1}`} src={previews[part.id]} className="max-h-48" /> : part.type === 'video' ? <video controls src={previews[part.id]} className="max-h-48" /> : <audio controls src={previews[part.id]} />)}
      </div>}
      <Button variant="ghost" size="sm" disabled={locked || sending} onClick={() => onChange({ ...draft, parts: draft.parts.filter(p => p.id !== part.id) })}>Remover mensagem {index + 1}</Button>
    </div>)}
    {previewError && <p role="alert" className="text-sm text-destructive">{previewError}</p>}
    {locked && !uncertain && <p className="text-xs text-muted-foreground">Sequência iniciada e preservada. A retomada usa o mesmo envio e não repete partes já confirmadas.</p>}
    {uncertain && <p role="alert" className="text-sm text-destructive">Envio sem confirmação. Confira o histórico e a conciliação antes de repetir; este rascunho permanece bloqueado para evitar duplicação.</p>}
    <div className="flex gap-2">
      <Button variant="outline" disabled={sending || locked} onClick={onClose}>Descartar rascunho</Button>
      <Button disabled={sending || uncertain || !draft.parts.length || draft.parts.some(p => p.type === 'text' && !p.text.trim())} onClick={onSend}>{sending ? 'Enviando sequência…' : 'Confirmar envio da sequência'}</Button>
    </div>
  </section>;
}

type ReviewedEventDraft = { draft: CompanyEventDraft; chatId: string | null; remoteJid: string; studentId: string | null; contactName: string; locked: boolean; uncertain: boolean; signMessages?: boolean };
// The sheet can unmount on close. Keep reviewed edits and delivery locks in memory,
// partitioned by authenticated user, so reopening cannot create an editable retry.
const reviewedEventDraftSessions = new Map<string, ReviewedEventDraft[]>();

export default function WhatsAppChat({
  embedded = false,
  navigationState: panelNavigationState,
}: {
  embedded?: boolean;
  navigationState?: ChatNavigationState | null;
}) {
  const { user, role: userRole, companyId } = useAuth();
  const featureValidation = useCompanyFeatures();
  const validationRef = useRef(featureValidation.canSendWhatsApp);
  validationRef.current = featureValidation.canSendWhatsApp;
  const { viewingCompany, isViewingCompany } = useMaster();
  const sendScope = JSON.stringify([user?.id, userRole, companyId, viewingCompany?.id]);
  const sendScopeRef = useRef(sendScope);
  sendScopeRef.current = sendScope;
  const sendMountedRef = useRef(true);
  useEffect(() => { sendMountedRef.current = true; return () => { sendMountedRef.current = false; }; }, [sendScope]);
  const hasSendAccess = () => sendMountedRef.current && sendScopeRef.current === sendScope && validationRef.current();
  const validationWaitRef = useRef(featureValidation.waitForWhatsAppValidation);
  validationWaitRef.current = featureValidation.waitForWhatsAppValidation;
  const assertSendAccess = async () => {
    const assertRecipient = () => {
      if (sendScopeRef.current !== sendScope || !sendMountedRef.current || recipientOperationRef.current.generation !== recipientGeneration) {
        throw new Error("Conversa alterada ou encerrada. Envio interrompido.");
      }
    };
    assertRecipient();
    await validationWaitRef.current();
    assertRecipient();
    if (!hasSendAccess()) throw new Error("Aguarde a validação do acesso antes de enviar.");
  };
  const [pendingFocusFile, setPendingFocusFile] = useState<File | null>(null);
  const effectiveCompanyId = userRole === "master" ? (isViewingCompany ? viewingCompany?.id : null) : companyId;
  const [signMessages, setSignMessages] = useWhatsAppSignature(user?.id, effectiveCompanyId);
  const [chats, setChats] = useState<Chat[]>([]);
  const location = useLocation();
  const navigate = useNavigate();
  // Prefixo de rota para mandar o vídeo da avaliação pro Studio (master visualizando = admin).
  const studioRoutePrefix = userRole === "master" && isViewingCompany ? "admin" : (userRole || "admin");
  // Chat alvo vem do painel persistente ou da rota legada de compatibilidade.
  const navigationState = panelNavigationState ?? (location.state as ChatNavigationState | null) ?? null;
  const [pendingNavigationRequest, setPendingNavigationRequest] = useState<ChatNavigationState | null>(null);
  const consumedNavigationRequestRef = useRef<string | null>(null);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  useEffect(() => { setPendingFocusFile(null); }, [sendScope, selectedChatId]);
  const [draftRecipient, setDraftRecipient] = useState<DraftRecipient | null>(null);
  // Fence every suspended operation, including A -> B -> A and new navigation
  // requests to the same recipient. Compare again after each validation await.
  const selectedRecipientIdentity = chats.find(chat => chat.id === selectedChatId && chat.company_id === effectiveCompanyId);
  const recipientKey = JSON.stringify([sendScope, selectedChatId, selectedRecipientIdentity?.remote_jid, selectedRecipientIdentity?.student_id, draftRecipient?.remoteJid, draftRecipient?.studentId, navigationState?.requestId]);
  const recipientOperationRef = useRef({ key: recipientKey, generation: 0 });
  if (recipientOperationRef.current.key !== recipientKey) {
    recipientOperationRef.current = { key: recipientKey, generation: recipientOperationRef.current.generation + 1 };
  }
  const recipientGeneration = recipientOperationRef.current.generation;
  const [, refreshEventDrafts] = useState(0);
  const eventDraftOwner = user?.id || '';
  const eventDrafts = reviewedEventDraftSessions.get(eventDraftOwner) || [];
  const setEventDrafts = useCallback((update: (items: ReviewedEventDraft[]) => ReviewedEventDraft[]) => {
    reviewedEventDraftSessions.set(eventDraftOwner, update(reviewedEventDraftSessions.get(eventDraftOwner) || []));
    if (templateActiveRef.current) refreshEventDrafts(value => value + 1);
  }, [eventDraftOwner]);
  const sequenceSendingRef = useRef(false);
  const sequenceScopeRef = useRef('');
  sequenceScopeRef.current = `${user?.id}:${effectiveCompanyId}:${selectedChatId || draftRecipient?.remoteJid || ''}`;
  const selectedSequenceRemote = chats.find(chat => chat.id === selectedChatId && chat.company_id === effectiveCompanyId)?.remote_jid || draftRecipient?.remoteJid;
  const activeEventDraft = eventDrafts.find(item => {
    if (item.draft.companyId !== effectiveCompanyId) return false;
    if (item.draft.renewalEnrollmentId) {
      const selectedStudentId = selectedRecipientIdentity?.student_id ?? draftRecipient?.studentId;
      return sameRenewalRecipient(item.remoteJid, selectedSequenceRemote)
        && item.chatId === selectedChatId
        && (!selectedStudentId ? Boolean(item.chatId) : item.studentId === selectedStudentId);
    }
    return item.chatId ? item.chatId === selectedChatId : Boolean(selectedSequenceRemote)
      && normalizeWhatsAppPhoneKey(item.remoteJid) === normalizeWhatsAppPhoneKey(selectedSequenceRemote!);
  });
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const chatsLoadedRef = useRef(false);
  const [loadingChats, setLoadingChats] = useState(true);
  const [chatLoadError, setChatLoadError] = useState<string | null>(null);
  const performanceStartedAt = useRef(performance.now());
  const recordedChatPerformance = useRef(false);
  const [mobileViewportHeight, setMobileViewportHeight] = useState<string | null>(null);
  useEffect(() => {
    performanceStartedAt.current = performance.now();
    recordedChatPerformance.current = false;
  }, [effectiveCompanyId]);
  useEffect(() => {
    if (typeof window === "undefined" || !window.visualViewport) return undefined;

    const media = window.matchMedia("(max-width: 767px)");
    const updateHeight = () => {
      if (!media.matches || !window.visualViewport) {
        setMobileViewportHeight(null);
        return;
      }
      const headerOffset = embedded ? 0 : 56;
      setMobileViewportHeight(`${Math.max(280, window.visualViewport.height - headerOffset)}px`);
    };
    const handleMediaChange = () => updateHeight();

    updateHeight();
    window.visualViewport.addEventListener("resize", updateHeight);
    window.visualViewport.addEventListener("scroll", updateHeight);
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", handleMediaChange);
    } else {
      media.addListener(handleMediaChange);
    }

    return () => {
      window.visualViewport?.removeEventListener("resize", updateHeight);
      window.visualViewport?.removeEventListener("scroll", updateHeight);
      if (typeof media.removeEventListener === "function") {
        media.removeEventListener("change", handleMediaChange);
      } else {
        media.removeListener(handleMediaChange);
      }
      setMobileViewportHeight(null);
    };
  }, [embedded]);
  const selectedChatIdRef = useRef<string | null>(null);
  useEffect(() => { selectedChatIdRef.current = selectedChatId; }, [selectedChatId]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [updatingUnreadChatId, setUpdatingUnreadChatId] = useState<string | null>(null);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const messageRequestRef = useRef(0);
  const suppressMessageAutoScrollRef = useRef(false);
  const initialMessageAutoScrollRef = useRef(false);
  const forceOwnMessageAutoScrollRef = useRef(false);
  const messageViewportNearBottomRef = useRef(true);
  const chatRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const studentDataRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const studentDataRequestRef = useRef(0);
  const chatsRef = useRef<Chat[]>([]);
  useEffect(() => { chatsRef.current = chats; }, [chats]);
  const historySyncAttemptsRef = useRef(new Set<string>());
  const [newMessage, setNewMessage] = useState("");
  const loginDraftRef = useRef<StudentLoginDraft | null>(null);
  const loginDraftGenerationRef = useRef(0);
  const loginSendBusyRef = useRef(false);
  useEffect(() => () => { loginDraftRef.current = null; }, []);
  const loginOwnerRef = useRef<string | undefined>(undefined);
  const loginTargetRef = useRef<StudentLoginTarget>({ companyId: null, studentId: null, chatId: null, remoteJid: '' });
  const loginChat = chats.find(chat => chat.id === selectedChatId && chat.company_id === effectiveCompanyId);
  loginTargetRef.current = { companyId: effectiveCompanyId, studentId: loginChat?.student_id || draftRecipient?.studentId || null,
    chatId: selectedChatId, remoteJid: loginChat?.remote_jid || (draftRecipient ? `${draftRecipient.remoteJid}@s.whatsapp.net` : '') };
  const invalidateLoginDraft = useCallback(() => {
    const previous = loginDraftRef.current;
    loginDraftGenerationRef.current++;
    loginDraftRef.current = null;
    if (previous) {
      templateDraftsRef.current.delete(`${previous.companyId}:${previous.chatId}`);
      setNewMessage(''); setReplyingTo(null);
    }
  }, []);
  useEffect(() => { setPendingNavigationRequest(null); invalidateLoginDraft(); }, [user?.id, invalidateLoginDraft]);
  useEffect(() => {
    if (!loginDraftRef.current) return;
    try {
      if (loginOwnerRef.current !== user?.id) throw new Error('scope changed');
      studentLoginSendPayload(loginDraftRef.current, loginTargetRef.current, 'scope check');
    } catch { invalidateLoginDraft(); }
  }, [effectiveCompanyId, user?.id, selectedChatId, draftRecipient, chats, invalidateLoginDraft]);

  const [sending, setSending] = useState(false);
  const [editingMessage, setEditingMessage] = useState<{
    message: Message;
    chatId: string;
    previousDraft: string;
  } | null>(null);
  const [editingSaving, setEditingSaving] = useState(false);
  const [editEligibilityNow, setEditEligibilityNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(
      () => setEditEligibilityNow(Date.now()),
      15_000,
    );
    return () => window.clearInterval(timer);
  }, []);
  const [searchTerm, setSearchTerm] = useState("");
  const [contactNames, setContactNames] = useState<Record<string, string>>({});
  // Fotos do WhatsApp só para exibir (por remote_jid), quando a conversa ainda não tem cópia guardada.
  const [contactPhotos, setContactPhotos] = useState<Record<string, string>>({});
  const [senderNames, setSenderNames] = useState<Record<string, string>>({});
  const [studentContexts, setStudentContexts] = useState<Record<string, StudentContext>>({});
  const [chatLabels, setChatLabels] = useState<Record<string, string[]>>({});
  const [scopeFilter, setScopeFilter] = useState<ChatScopeFilter>("all");
  const [statusFilter, setStatusFilter] = useState<ChatStatusFilter>("all");
  const renewalNoticeDays = useRenewalNoticeDays(effectiveCompanyId);
  // Conversas fixadas por mim (chat_id -> quando fixei).
  const [pinnedAt, setPinnedAt] = useState<Record<string, string>>({});
  const [attendanceFilter, setAttendanceFilter] = useState<AttendanceFilter>("all");
  const [scheduledRefreshKey, setScheduledRefreshKey] = useState(0);
  const [sendingAttachment, setSendingAttachment] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [recipientReviewChatId, setRecipientReviewChatId] = useState<string | null>(null);
  const [unlinkingRecipient, setUnlinkingRecipient] = useState(false);
  const [mediaFallbacks, setMediaFallbacks] = useState<Record<string, string>>({});
  const [failedMediaFetches, setFailedMediaFetches] = useState<Record<string, true>>({});
  const [failedAvatarUrls, setFailedAvatarUrls] = useState<Record<string, true>>({});
  const avatarFetchesRef = useRef<Set<string>>(new Set());
  const avatarMissesRef = useRef<Set<string>>(new Set());
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesScrollAreaRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stickerInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const recordingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const consumedFeedbackQuoteRef = useRef<ChatNavigationState | null>(null);
  const [feedbackQuoteLoading, setFeedbackQuoteLoading] = useState(false);
  const [isChatListCollapsed, setIsChatListCollapsed] = useState(false);
  const [isConversationCollapsed, setIsConversationCollapsed] = useState(false);
  const [isContextCollapsed, setIsContextCollapsed] = useState(false);
  const [selectedPreRegistration, setSelectedPreRegistration] = useState<PreRegistrationData | null>(null);
  const [preRegistrationLoadError, setPreRegistrationLoadError] = useState(false);
  const [preRegistrationLoading, setPreRegistrationLoading] = useState(false);

  // Templates state
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [templateAttachments, setTemplateAttachments] = useState<Array<MessageTemplateAttachment & { templateId: string }>>([]);
  const templateDraftsRef = useRef(new Map<string, { text: string; attachments: Array<MessageTemplateAttachment & { templateId: string }>; reply: Message | null }>());
  const visibleTemplateDraftKeyRef = useRef("");
  const templateScopeRef = useRef("");
  const templateScopeVersionRef = useRef(0);
  const templateActiveRef = useRef(true);
  const nextTemplateScope = `${effectiveCompanyId}:${selectedChatId}`;
  if (templateScopeRef.current !== nextTemplateScope) {
    templateScopeRef.current = nextTemplateScope;
    templateScopeVersionRef.current++;
  }
  const templateSendingRef = useRef(false);
  const templateLoadVersionRef = useRef(0);
  useEffect(() => {
    const scopeVersion = templateScopeVersionRef;
    const loadVersion = templateLoadVersionRef;
    templateActiveRef.current = true;
    return () => {
      templateActiveRef.current = false;
      scopeVersion.current++;
      loadVersion.current++;
    };
  }, []);
  useEffect(() => {
    const key = `${effectiveCompanyId}:${selectedChatId}`;
    if (loginDraftRef.current || sending || editingMessage || visibleTemplateDraftKeyRef.current !== key || !templateDraftsRef.current.has(key)) return;
    if (!newMessage.trim() && templateAttachments.length === 0) {
      templateDraftsRef.current.delete(key);
    } else {
      templateDraftsRef.current.set(key, { text: newMessage, attachments: templateAttachments, reply: replyingTo });
    }
  }, [effectiveCompanyId, selectedChatId, sending, editingMessage, newMessage, templateAttachments, replyingTo]);
  const [showTemplates, setShowTemplates] = useState(false);
  const [quickMessagesOpen, setQuickMessagesOpen] = useState(false);
  const [templateFilter, setTemplateFilter] = useState("");
  const templatePopoverRef = useRef<HTMLDivElement>(null);

  // Categories state
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [availableLabels, setAvailableLabels] = useState<LabelItem[]>([]);
  const [chatCustomLabels, setChatCustomLabels] = useState<Record<string, string[]>>({}); // chatId -> label ids
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkMessage, setBulkMessage] = useState("");
  const [bulkSending, setBulkSending] = useState(false);
  const [bulkProgress, setBulkProgress] = useState("");
  const [bulkFilters, setBulkFilters] = useState<BulkFilters>({
    trainerId: ALL_VALUE,
    status: ALL_VALUE,
    categoryId: ALL_VALUE,
    labelId: ALL_VALUE,
    base: "current",
  });
  const [teamMembers, setTeamMembers] = useState<{ user_id: string; full_name: string }[]>([]);
  const [trainerFilterId, setTrainerFilterId] = useState(ALL_VALUE);

  // Edit name state
  const [editingName, setEditingName] = useState(false);
  const [editNameValue, setEditNameValue] = useState("");

  // Link student dialog state
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkSearch, setLinkSearch] = useState("");
  const [linkStudents, setLinkStudents] = useState<{ id: string; full_name: string; whatsapp: string | null }[]>([]);

  const handleSaveName = async () => {
    if (!selectedChat || !editNameValue.trim()) {
      setEditingName(false);
      return;
    }
    const { error } = await supabase
      .from("whatsapp_chats")
      .update({ contact_name: editNameValue.trim() })
      .eq("id", selectedChat.id);
    if (error) {
      toast.error("Erro ao salvar nome");
    } else {
      setChats((prev) =>
        prev.map((c) => c.id === selectedChat.id ? { ...c, contact_name: editNameValue.trim() } : c)
      );
      toast.success("Nome atualizado");
    }
    setEditingName(false);
  };

  // Load chats - uses last_message column instead of N+1 queries
  const loadChats = useCallback(async () => {
    if (userRole === "master" && !effectiveCompanyId) {
      setChats([]);
      setChatLoadError(null);
      setLoadingChats(false);
      chatsLoadedRef.current = true;
      setChatsLoaded(true);
      return;
    }

    if (!chatsLoadedRef.current) setLoadingChats(true);
    setChatLoadError(null);
    let query = supabase
      .from("whatsapp_chats")
      .select("*, student:students(full_name, whatsapp, category_id, status, assigned_trainer_id, sales_stage, fiscal_completed_at, payment_link_sent_at, activated_at, assessment_due_at, onboarding_instructions_sent_at)")
      .order("last_message_at", { ascending: false, nullsFirst: false });

    if (effectiveCompanyId) query = query.eq("company_id", effectiveCompanyId);

    const { data: chatData, error } = await query;

    if (error) {
      if (!chatsLoadedRef.current) {
        setChatLoadError("Não foi possível carregar as conversas.");
      } else {
        console.error("Error refreshing WhatsApp chats:", error);
      }
    } else if (chatData) {
      const chatsWithPreview = chatData.map((chat) => ({
        ...chat,
        student: Array.isArray(chat.student) ? chat.student[0] : chat.student,
        lastMessage: chat.last_message || "",
      }));
      setChats(chatsWithPreview);
      if (!recordedChatPerformance.current) {
        recordedChatPerformance.current = true;
        void recordAppPerformanceSample({
          routeGroup: "trainer_whatsapp",
          metric: "content_ready",
          durationMs: performance.now() - performanceStartedAt.current,
          companyId: effectiveCompanyId,
        });
      }
    }
    setLoadingChats(false);
    chatsLoadedRef.current = true;
    setChatsLoaded(true);
  }, [effectiveCompanyId, userRole]);

  const scheduleChatsRefresh = useCallback(() => {
    if (chatRefreshTimerRef.current) return;
    chatRefreshTimerRef.current = setTimeout(() => {
      chatRefreshTimerRef.current = null;
      void loadChats();
    }, 600);
  }, [loadChats]);

  const loadSenderNames = useCallback(async () => {
    const { data: profiles } = await supabase.from("profiles").select("user_id, full_name");
    if (profiles) {
      const map: Record<string, string> = {};
      for (const p of profiles) {
        if (p.user_id && p.full_name) map[p.user_id] = p.full_name;
      }
      setSenderNames(map);
    }
  }, []);

  const loadStudentData = useCallback(async (chatList: Chat[]) => {
    const requestId = ++studentDataRequestRef.current;
    const studentChats = chatList.filter((c) => c.student_id);
    if (studentChats.length === 0) {
      if (requestId === studentDataRequestRef.current) {
        setStudentContexts({});
        setChatLabels({});
      }
      return;
    }

    const studentIds = [...new Set(studentChats.map((c) => c.student_id!))];

    let enrollQuery = supabase
      .from("enrollments")
      .select("id, student_id, company_id, status, created_at, training_start_date, end_date, plan_id, carried_over_cycle_id, plans(name, price, duration_days, duration_weeks, cycle_duration_days)")
      .in("student_id", studentIds)
      .in("status", ["active", "awaiting_training", "awaiting_renewal"])
      .order("end_date", { ascending: false, nullsFirst: false });
    if (effectiveCompanyId) enrollQuery = enrollQuery.eq("company_id", effectiveCompanyId);

    const { data: enrollments, error: enrollmentsError } = await enrollQuery;

    const enrollmentIds = (enrollments || []).map((e) => e.id);
    const cycleSelect = "id, enrollment_id, student_id, company_id, cycle_number, start_date, end_date, status, superseded_by_cycle_id, prescribed_offline_at, prescription_cleared_at";
    const { data: currentCycles, error: cyclesError } = enrollmentIds.length > 0
      ? await supabase.from("training_cycles").select(cycleSelect).in("enrollment_id", enrollmentIds).neq("status", "superseded")
      : { data: [], error: null };
    const carriedOverIds = [...new Set((enrollments || []).map((enrollment) => enrollment.carried_over_cycle_id).filter(Boolean))] as string[];
    const { data: carriedOverCycles, error: carriedOverError } = carriedOverIds.length > 0
      ? await supabase.from("training_cycles").select(cycleSelect).in("id", carriedOverIds).neq("status", "superseded")
      : { data: [], error: null };
    const cycles = [...(currentCycles || []), ...(carriedOverCycles || [])];

    const cycleIds = (cycles || []).map((c) => c.id);
    const { data: workouts, error: workoutsError } = cycleIds.length > 0
      ? await supabase.from("workouts").select("id, cycle_id, exercises").is("superseded_at", null).in("cycle_id", cycleIds)
      : { data: [], error: null };

    const { data: payments, error: paymentsError } = await supabase
      .from("payments")
      .select("id, student_id, status, due_date")
      .in("student_id", studentIds)
      .not("status", "in", '("RECEIVED","CONFIRMED","RECEIVED_IN_CASH")');

    if (enrollmentsError || cyclesError || carriedOverError || workoutsError || paymentsError) {
      console.error("Failed to refresh WhatsApp student context", {
        enrollments: Boolean(enrollmentsError),
        cycles: Boolean(cyclesError || carriedOverError),
        workouts: Boolean(workoutsError),
        payments: Boolean(paymentsError),
      });
      if (requestId === studentDataRequestRef.current) {
        setStudentContexts({});
        setChatLabels({});
      }
      return;
    }

    const contexts: Record<string, StudentContext> = {};
    const labels: Record<string, string[]> = {};
    const workoutsByCycle = new Set(filterMaterializedWorkouts(workouts || []).map((w) => w.cycle_id));
    const pendingPaymentsByStudent = new Set((payments || []).map((p) => p.student_id));
    const today = businessDateYmd();
    // Vencimento pendente mais próximo por aluno (para a variável {{vencimento}}).
    const dueByStudent: Record<string, string> = {};
    for (const p of payments || []) {
      const due = (p as { due_date?: string | null }).due_date;
      if (!due) continue;
      if (!dueByStudent[p.student_id] || due < dueByStudent[p.student_id]) dueByStudent[p.student_id] = due;
    }

    for (const chat of studentChats) {
      const studentId = chat.student_id!;
      const enrollment = selectPrescriptionEnrollment(
        (enrollments || [])
          .filter((candidate) => candidate.student_id === studentId && Boolean(candidate.status))
          .map((candidate) => ({ ...candidate, status: candidate.status! })),
      );
      const selectedPlan = Array.isArray(enrollment?.plans) ? enrollment.plans[0] : enrollment?.plans;
      const carryover = cycles.find((candidate) => candidate.id === enrollment?.carried_over_cycle_id
        && candidate.student_id === studentId && candidate.company_id === enrollment?.company_id);
      const cycle = enrollment
        ? selectStudentWorkoutCycleWindow(
          (cycles || [])
            .filter((candidate) => candidate.enrollment_id === enrollment.id)
            .map((candidate) => ({
              ...candidate,
              status: candidate.status || "pending",
              has_workouts: workoutsByCycle.has(candidate.id)
                || Boolean(candidate.prescribed_offline_at),
            })),
          {
            carriedOverCycle: carryover ? { ...carryover, status: carryover.status || "pending", has_workouts: workoutsByCycle.has(carryover.id) } : null,
            expectedStudentId: studentId,
            expectedCompanyId: enrollment.company_id,
            planDurationDays: selectedPlan?.duration_days || (selectedPlan?.duration_weeks || 6) * 7,
            cycleDurationDays: selectedPlan?.cycle_duration_days || 42,
            today: new Date(`${today}T12:00:00`),
          },
        ).preferredCycle
        : null;
      const chatLabelsArr: string[] = [];
      const planRaw = (enrollment as { plans?: { name?: string; price?: number } | { name?: string; price?: number }[] } | undefined)?.plans;
      const plan = Array.isArray(planRaw) ? planRaw[0] : planRaw;
      const planExtras = {
        planName: plan?.name,
        planValue: plan?.price ?? null,
        dueDate: dueByStudent[studentId] || null,
        enrollmentEndDate: enrollment?.end_date || null,
      };

      if (cycle) {
        const daysRemaining = Math.max(0, differenceInDays(new Date(cycle.end_date), new Date()));
        const hasWorkout = Boolean(cycle.has_workouts);
        contexts[chat.id] = { cycleNumber: cycle.cycle_number, cycleStartDate: cycle.start_date, daysRemaining, paymentStatus: pendingPaymentsByStudent.has(studentId) ? "pendente" : "em dia", hasActiveWorkout: hasWorkout, studentName: chat.student?.full_name || "", ...planExtras };
        if (!hasWorkout) chatLabelsArr.push("Aguardando Treino");
      } else if (enrollment) {
        contexts[chat.id] = { cycleNumber: 0, cycleStartDate: enrollment.training_start_date || "", daysRemaining: 0, paymentStatus: pendingPaymentsByStudent.has(studentId) ? "pendente" : "em dia", hasActiveWorkout: false, studentName: chat.student?.full_name || "", ...planExtras };
        chatLabelsArr.push("Aguardando Treino");
      }

      if (pendingPaymentsByStudent.has(studentId)) chatLabelsArr.push("Financeiro");
      if (chatLabelsArr.length > 0) labels[chat.id] = chatLabelsArr;
    }

    if (requestId !== studentDataRequestRef.current) return;
    setStudentContexts(contexts);
    setChatLabels(labels);
  }, [effectiveCompanyId]);

  const scheduleStudentDataRefresh = useCallback(() => {
    if (studentDataRefreshTimerRef.current) return;
    studentDataRefreshTimerRef.current = setTimeout(() => {
      studentDataRefreshTimerRef.current = null;
      void loadStudentData(chatsRef.current);
    }, 250);
  }, [loadStudentData]);

  const loadMessages = useCallback(async (chatId: string) => {
    const requestId = ++messageRequestRef.current;
    setMessagesLoading(true);
    initialMessageAutoScrollRef.current = true;
    messageViewportNearBottomRef.current = true;
    setMessagesError(null);
    setHasOlderMessages(false);
    setMessages([]);

    let markReadQuery = supabase
      .from("whatsapp_chats")
      .update({ unread_count: 0 })
      .eq("id", chatId);
    if (effectiveCompanyId) markReadQuery = markReadQuery.eq("company_id", effectiveCompanyId);
    const { error: unreadError } = await markReadQuery;
    if (!unreadError && requestId === messageRequestRef.current && selectedChatIdRef.current === chatId) {
      setChats((prev) => {
        if (!prev.some((chat) => chat.id === chatId && chat.company_id === effectiveCompanyId && chat.unread_count !== 0)) return prev;
        return prev.map((chat) => (
          chat.id === chatId && chat.company_id === effectiveCompanyId ? { ...chat, unread_count: 0 } : chat
        ));
      });
    }

    const { data, error } = await supabase
      .from("whatsapp_messages")
      .select("*")
      .eq("chat_id", chatId)
      .order("timestamp", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE);

    if (requestId !== messageRequestRef.current || selectedChatIdRef.current !== chatId) return;

    if (error) {
      setMessagesError("Não foi possível carregar as mensagens.");
    } else {
      const page = (data || []) as Message[];
      setMessages(reconcileWhatsAppMessages([...page].reverse()));
      setHasOlderMessages(page.length === MESSAGE_PAGE_SIZE);
    }
    setMessagesLoading(false);
  }, [effectiveCompanyId]);

  const syncChatHistory = useCallback(async (chat: Chat) => {
    if (!effectiveCompanyId || !["admin", "master"].includes(userRole || "")) return;
    if (historySyncAttemptsRef.current.has(chat.id)) return;
    const lastSync = chat.history_synced_at ? new Date(chat.history_synced_at).getTime() : 0;
    if (lastSync && Date.now() - lastSync < 15 * 60 * 1000) return;
    historySyncAttemptsRef.current.add(chat.id);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        },
        body: JSON.stringify({
          action: "repair-sync",
          companyId: effectiveCompanyId,
          remoteJids: [chat.remote_jid],
          days: 365,
          limit: 500,
          perChatLimit: 300,
        }),
      });
      if (!response.ok) return;
      const result = await response.json().catch(() => ({}));
      if (result.inserted > 0 && selectedChatIdRef.current === chat.id) {
        await loadMessages(chat.id);
      }
      await loadChats();
    } catch (error) {
      console.error("WhatsApp history reconciliation failed:", error);
    }
  }, [effectiveCompanyId, loadChats, loadMessages, userRole]);

  const loadOlderMessages = useCallback(async () => {
    if (!selectedChatId || loadingOlderMessages || !hasOlderMessages || messages.length === 0) return;
    const oldestTimestamp = getMessageDateValue(messages[0]);
    const viewport = messagesScrollAreaRef.current?.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]") || null;
    const previousScrollHeight = viewport?.scrollHeight ?? 0;
    const previousScrollTop = viewport?.scrollTop ?? 0;
    setLoadingOlderMessages(true);

    const { data, error } = await supabase
      .from("whatsapp_messages")
      .select("*")
      .eq("chat_id", selectedChatId)
      .lt("timestamp", oldestTimestamp)
      .order("timestamp", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE);

    if (error) {
      toast.error("Não foi possível carregar mensagens anteriores");
    } else {
      const page = (data || []) as Message[];
      suppressMessageAutoScrollRef.current = true;
      setMessages((prev) => reconcileWhatsAppMessages([...page].reverse().concat(prev)));
      setHasOlderMessages(page.length === MESSAGE_PAGE_SIZE);
      if (viewport) {
        requestAnimationFrame(() => {
          viewport.scrollTop = previousScrollTop + Math.max(0, viewport.scrollHeight - previousScrollHeight);
          messageViewportNearBottomRef.current = isChatViewportNearBottom(viewport);
        });
      }
    }
    setLoadingOlderMessages(false);
  }, [hasOlderMessages, loadingOlderMessages, messages, selectedChatId]);

  const loadContacts = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const headers = { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY };
      const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`;

      const [contactsRes, groupsRes] = await Promise.all([
        fetch(url, { method: "POST", headers, body: JSON.stringify({ action: "fetch-contacts", companyId: effectiveCompanyId }) }),
        fetch(url, { method: "POST", headers, body: JSON.stringify({ action: "fetch-groups", companyId: effectiveCompanyId }) }),
      ]);

      const nameMap: Record<string, string> = {};
      const photoMap: Record<string, string> = {};

      // Fotos ficam só na tela, para quem ainda não tem: o servidor guarda a cópia permanente
      // (fetch-profile-picture). Gravar o link temporário do WhatsApp aqui sobrescrevia essa
      // cópia, o link expirava e cada gravação recarregava a lista em todas as telas abertas.
      if (contactsRes.ok) {
        const data = await contactsRes.json();
        for (const contact of data.contacts || []) {
          const jid = contact.id || contact.remoteJid || contact.jid || "";
          const name = contact.pushName || contact.name || contact.notify || "";
          const photo = contact.profilePicUrl || contact.profilePictureUrl || contact.imgUrl || contact.picture || contact.profilePic || "";
          if (jid && name) nameMap[jid] = name;
          if (jid && photo) photoMap[jid] = photo;
        }
      }

      if (groupsRes.ok) {
        const data = await groupsRes.json();
        const updates: PromiseLike<unknown>[] = [];

        const knownNames = new Map(chatsRef.current.map((chat) => [chat.remote_jid, chat.contact_name]));
        for (const group of data.groups || []) {
          if (group.jid && group.subject) {
            nameMap[group.jid] = group.subject;
            // Só grava quando o grupo já é uma conversa e o nome mudou de verdade.
            if (!knownNames.has(group.jid) || knownNames.get(group.jid) === group.subject) continue;
            updates.push(
              supabase
                .from("whatsapp_chats")
                .update({ contact_name: group.subject })
                .eq("remote_jid", group.jid)
                .then(() => null)
            );
          }
        }

        if (updates.length > 0) {
          await Promise.all(updates);
        }
      }

      setContactNames(nameMap);
      setContactPhotos(photoMap);
    } catch (err) {
      console.error("Error loading contacts:", err);
    }
  }, [effectiveCompanyId]);

  // Search students for linking
  const searchStudentsForLink = useCallback(async (term: string) => {
    if (!term.trim()) { setLinkStudents([]); return; }
    let query = supabase
      .from("students")
      .select("id, full_name, whatsapp")
      .ilike("full_name", `%${term}%`)
      .limit(10);
    if (effectiveCompanyId) query = query.eq("company_id", effectiveCompanyId);
    const { data } = await query;
    setLinkStudents(data || []);
  }, [effectiveCompanyId]);

  const handleLinkStudent = async (studentId: string) => {
    if (!selectedChatId || !effectiveCompanyId) return;
    const { error } = await supabase
      .from("whatsapp_chats")
      .update({ student_id: studentId })
      .eq("id", selectedChatId)
      .eq("company_id", effectiveCompanyId);
    if (error) {
      toast.error("Não foi possível vincular o aluno");
      return;
    }
    setLinkDialogOpen(false);
    setLinkSearch("");
    setLinkStudents([]);
    await loadChats();
    toast.success("Aluno vinculado à conversa");
  };

  const handleUnlinkedContactName = (chat: Chat) => {
    const contactName = getContactName(chat);
    setSelectedChatId(chat.id);
    setEditingName(false);
    setLinkSearch(contactName);
    void searchStudentsForLink(contactName);
    setLinkDialogOpen(true);
  };

  const handleChooseRecipientForReview = async () => {
    if (!recipientReviewChatId) return;
    setUnlinkingRecipient(true);
    try {
      const reviewChat = chats.find((item) => item.id === recipientReviewChatId) || null;
      setRecipientReviewChatId(null);
      if (reviewChat) {
        const contactName = getContactName(reviewChat);
        setSelectedChatId(reviewChat.id);
        setLinkSearch(contactName);
        void searchStudentsForLink(contactName);
        setLinkDialogOpen(true);
      }
      toast.info("Escolha o aluno correto. O envio permanece bloqueado enquanto o vínculo divergir.");
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, "Não foi possível abrir a revisão do destinatário"));
    } finally {
      setUnlinkingRecipient(false);
    }
  };

  // Media fallback
  const handleMediaError = useCallback(async (msg: Message, force = false) => {
    if (!msg.message_id_external) return;
    if (!force && (mediaFallbacks[msg.id] || failedMediaFetches[msg.id])) return;

    const chat = chats.find((c) => c.id === selectedChatId);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
        body: JSON.stringify({
          action: "fetch-media",
          companyId: effectiveCompanyId,
          chatId: selectedChatId,
          messageDbId: msg.id,
          messageId: msg.message_id_external,
          remoteJid: msg.source === "incoming" ? (msg.sender_id || chat?.remote_jid) : chat?.remote_jid,
          fromMe: msg.source === "outgoing",
          mimeType: msg.media_type,
        }),
      });

      if (!res.ok) {
        setFailedMediaFetches((prev) => ({ ...prev, [msg.id]: true }));
        return;
      }

      const data = await res.json();
      if (data.mediaUrl) {
        setMessages((prev) => prev.map((item) => (
          item.id === msg.id ? { ...item, media_url: data.mediaUrl, media_type: data.mimetype || item.media_type } : item
        )));
        return;
      }
      if (data.base64 && data.mimetype) {
        setMediaFallbacks((prev) => ({ ...prev, [msg.id]: `data:${data.mimetype};base64,${data.base64}` }));
        return;
      }

      setFailedMediaFetches((prev) => ({ ...prev, [msg.id]: true }));
    } catch {
      setFailedMediaFetches((prev) => ({ ...prev, [msg.id]: true }));
    }
  }, [chats, effectiveCompanyId, failedMediaFetches, mediaFallbacks, selectedChatId]);

  const shouldHydrateMedia = useCallback((msg: Message) => (
    Boolean(
      msg.media_type
      && msg.message_id_external
      && !mediaFallbacks[msg.id]
      && !failedMediaFetches[msg.id]
      && (!msg.media_url || !isUsableMediaUrl(msg.media_url))
    )
  ), [failedMediaFetches, mediaFallbacks]);

  const getMediaSrc = (msg: Message) => {
    if (mediaFallbacks[msg.id]) return mediaFallbacks[msg.id];
    if (shouldHydrateMedia(msg)) return null;
    if (failedMediaFetches[msg.id] && msg.media_url && !isUsableMediaUrl(msg.media_url)) return null;
    return msg.media_url;
  };

  // Load templates & categories
  const loadTemplates = useCallback(async () => {
    const version = ++templateLoadVersionRef.current;
    setTemplates([]);
    if (!effectiveCompanyId) return;
    const { data, error } = await supabase.from("message_templates").select("*")
      .eq("company_id", effectiveCompanyId).order("title");
    if (version !== templateLoadVersionRef.current) return;
    if (error) { toast.error("Não foi possível carregar as mensagens rápidas"); return; }
    setTemplates((data || []).map((row) => ({ ...row, title: row.title || row.name })));
  }, [effectiveCompanyId]);

  const loadCategories = useCallback(async () => {
    let query = supabase.from("student_categories").select("*").order("sort_order");
    if (effectiveCompanyId) query = query.eq("company_id", effectiveCompanyId);
    const { data } = await query;
    if (data) setCategories(data as CategoryItem[]);
  }, [effectiveCompanyId]);

  const loadAvailableLabels = useCallback(async () => {
    let query = supabase.from("whatsapp_labels").select("*").order("name");
    if (effectiveCompanyId) query = query.eq("company_id", effectiveCompanyId);
    const { data } = await query;
    if (data) setAvailableLabels(data as LabelItem[]);
  }, [effectiveCompanyId]);

  const openChatFromReminder = useCallback((chatId: string) => {
    setSelectedChatId(chatId);
    setEditingName(false);
  }, []);
  const {
    reminders: chatReminders,
    dueChatIds: dueReminderChatIds,
    dueCount: dueReminderCount,
    reload: reloadReminders,
  } = useWhatsAppReminders(effectiveCompanyId, user?.id, openChatFromReminder);

  // Conversas fixadas: cada pessoa da equipe tem as suas (tabela whatsapp_chat_pins).
  useEffect(() => {
    let active = true;
    setPinnedAt({});
    if (!effectiveCompanyId || !user?.id) return () => { active = false; };
    void supabase
      .from("whatsapp_chat_pins")
      .select("chat_id, pinned_at")
      .eq("company_id", effectiveCompanyId)
      .eq("user_id", user.id)
      .then(({ data, error }) => {
        if (!active) return;
        if (error) { console.error("Falha ao carregar conversas fixadas:", error); return; }
        setPinnedAt(Object.fromEntries((data || []).map((row) => [row.chat_id, row.pinned_at])));
      });
    return () => { active = false; };
  }, [effectiveCompanyId, user?.id]);

  const togglePinnedChat = useCallback(async (chatId: string) => {
    if (!user?.id) return;
    const wasPinned = Boolean(pinnedAt[chatId]);
    const previousAt = pinnedAt[chatId];
    setPinnedAt((current) => {
      const next = { ...current };
      if (wasPinned) delete next[chatId];
      else next[chatId] = new Date().toISOString();
      return next;
    });
    const { error } = wasPinned
      ? await supabase.from("whatsapp_chat_pins").delete().eq("chat_id", chatId).eq("user_id", user.id)
      : await supabase.from("whatsapp_chat_pins").upsert({ chat_id: chatId }, { onConflict: "user_id,chat_id", ignoreDuplicates: true });
    if (error) {
      // Desfaz só esta conversa (outra fixação feita ao mesmo tempo continua valendo).
      setPinnedAt((current) => {
        const next = { ...current };
        if (previousAt) next[chatId] = previousAt;
        else delete next[chatId];
        return next;
      });
      toast.error(wasPinned ? "Não foi possível desafixar a conversa." : "Não foi possível fixar a conversa.");
    }
  }, [pinnedAt, user?.id]);
  const patchChat = useCallback((chatId: string, patch: Partial<Chat>) => {
    setChats((prev) => prev.map((chat) => (chat.id === chatId ? { ...chat, ...patch } : chat)));
  }, []);

  const loadTeamMembers = useCallback(async () => {
    if (!effectiveCompanyId) {
      setTeamMembers([]);
      return;
    }
    const { data: members } = await supabase
      .from("company_members")
      .select("user_id")
      .eq("company_id", effectiveCompanyId);
    const ids = (members || []).map((member) => member.user_id).filter(Boolean);
    if (ids.length === 0) {
      setTeamMembers([]);
      return;
    }
    const [{ data: roles }, { data: profiles }] = await Promise.all([
      supabase.from("user_roles").select("user_id, role").in("user_id", ids).in("role", ["admin", "coordinator", "trainer"]),
      supabase.from("profiles").select("user_id, full_name").in("user_id", ids),
    ]);
    const allowed = new Set((roles || []).map((row) => row.user_id));
    setTeamMembers(
      (profiles || [])
        .filter((profile) => allowed.has(profile.user_id))
        .map((profile) => ({ user_id: profile.user_id, full_name: profile.full_name || "Sem nome" }))
        .sort((a, b) => a.full_name.localeCompare(b.full_name)),
    );
  }, [effectiveCompanyId]);

  const loadChatLabels = useCallback(async (chatIds: string[]) => {
    if (chatIds.length === 0) {
      setChatCustomLabels({});
      return;
    }
    const { data } = await supabase.from("whatsapp_chat_labels").select("chat_id, label_id").in("chat_id", chatIds);
    if (data) {
      const map: Record<string, string[]> = {};
      data.forEach((row) => {
        if (!map[row.chat_id]) map[row.chat_id] = [];
        map[row.chat_id].push(row.label_id);
      });
      setChatCustomLabels(map);
    }
  }, []);

  const toggleChatLabel = async (chatId: string, labelId: string) => {
    const current = chatCustomLabels[chatId] || [];
    if (current.includes(labelId)) {
      const { error } = await supabase
        .from("whatsapp_chat_labels")
        .delete()
        .eq("chat_id", chatId)
        .eq("label_id", labelId);
      if (error) {
        toast.error("Não foi possível remover a etiqueta");
        return;
      }
      setChatCustomLabels(prev => ({ ...prev, [chatId]: current.filter(id => id !== labelId) }));
    } else {
      const { error } = await supabase
        .from("whatsapp_chat_labels")
        .insert({ chat_id: chatId, label_id: labelId });
      if (error) {
        toast.error("Não foi possível adicionar a etiqueta");
        return;
      }
      setChatCustomLabels(prev => ({ ...prev, [chatId]: [...current, labelId] }));
    }
  };

  useEffect(() => {
    invalidateLoginDraft();
    setPendingNavigationRequest(null);
    studentDataRequestRef.current += 1;
    chatsLoadedRef.current = false;
    setChatsLoaded(false);
    setChats([]);
    setSelectedChatId(null);
    setDraftRecipient(null);
    historySyncAttemptsRef.current.clear();
  }, [effectiveCompanyId, invalidateLoginDraft]);
  useEffect(() => { loadChats(); loadSenderNames(); loadTemplates(); loadCategories(); loadAvailableLabels(); loadTeamMembers(); }, [loadChats, loadSenderNames, loadTemplates, loadCategories, loadAvailableLabels, loadTeamMembers]);
  useEffect(() => () => {
    if (chatRefreshTimerRef.current) clearTimeout(chatRefreshTimerRef.current);
    if (studentDataRefreshTimerRef.current) clearTimeout(studentDataRefreshTimerRef.current);
  }, []);
  // Load contacts from Evolution API separately to avoid overwhelming edge function workers
  useEffect(() => { const t = setTimeout(() => loadContacts(), 2000); return () => clearTimeout(t); }, [loadContacts]);
  // Só recarrega contexto de alunos/etiquetas quando muda QUEM está na lista. Antes, cada
  // mensagem recebida (de qualquer aluno) refazia 5 consultas sobre todos os alunos.
  const studentDataKey = useMemo(() => chats
    .filter((chat) => chat.student_id)
    .map((chat) => `${chat.id}:${chat.student_id}:${chat.student?.full_name ?? ""}`)
    .sort()
    .join("|"), [chats]);
  const chatIdsKey = useMemo(() => chats.map((chat) => chat.id).sort().join("|"), [chats]);
  useEffect(() => {
    void loadStudentData(chatsRef.current);
  }, [studentDataKey, loadStudentData]);
  const labelsLoadedAtRef = useRef(0);
  const refreshChatLabels = useCallback(() => {
    labelsLoadedAtRef.current = Date.now();
    void loadChatLabels(chatsRef.current.map((chat) => chat.id));
  }, [loadChatLabels]);
  useEffect(() => {
    labelsLoadedAtRef.current = Date.now();
    void loadChatLabels(chatIdsKey ? chatIdsKey.split("|") : []);
  }, [chatIdsKey, loadChatLabels]);
  // Etiquetas aplicadas por automações não mudam a lista de conversas: recarrega
  // junto com a atualização da lista, no máximo a cada 20 s.
  useEffect(() => {
    if (Date.now() - labelsLoadedAtRef.current >= 20_000) refreshChatLabels();
  }, [chats, refreshChatLabels]);
  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") {
        scheduleStudentDataRefresh();
        refreshChatLabels();
        scheduleChatsRefresh();
      }
    };
    // O tempo real atualiza só a linha da conversa; dados do aluno (responsável, status do
    // funil) vêm de outra tabela. Recarrega a lista ao voltar para a aba e a cada minuto.
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") scheduleChatsRefresh();
    }, 60_000);
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [scheduleStudentDataRefresh, refreshChatLabels, scheduleChatsRefresh]);
  // Each request is consumed exactly once. The panel stays mounted between
  // openings, so a new requestId must replace both the selected chat and draft.
  useEffect(() => {
    if (!navigationState) return;
    const requestKey = String(navigationState.requestId ?? [
      navigationState.chatId ?? "",
      navigationState.studentId ?? "",
      navigationState.phone ?? "",
      navigationState.prefillMessage ?? "",
      navigationState.eventDraft?.draftId ?? "",
      navigationState.dashboardFeedbackId ?? "",
      navigationState.loginDraftId ?? navigationState.loginAccess?.preflightToken ?? "",
    ].join("|"));
    if (consumedNavigationRequestRef.current === requestKey) return;
    consumedNavigationRequestRef.current = requestKey;
    invalidateLoginDraft();
    let next = navigationState;
    try { if (navigationState.loginDraftId) next = consumeTransientLoginNavigation(navigationState.loginDraftId); }
    catch (error) { setPendingNavigationRequest(null); setNewMessage(''); toast.error(getErrorMessage(error, 'Rascunho de acesso indisponível.')); return; }
    loginOwnerRef.current = user?.id;
    setPendingNavigationRequest(next);
    setEditingMessage(null);
    setEditingSaving(false);
    setReplyingTo(null);
    setShowTemplates(false);
    setNewMessage(next.eventDraft || next.loginAccess ? '' : next.prefillMessage ?? "");
  }, [navigationState, invalidateLoginDraft, user?.id]);
  // Pré-seleciona uma conversa existente ou prepara uma nova conversa interna.
  useEffect(() => {
    if (!chatsLoaded || !pendingNavigationRequest) return;
    if (pendingNavigationRequest.loginAccess && loginOwnerRef.current !== user?.id) {
      setPendingNavigationRequest(null); setNewMessage(''); return;
    }
    let resolved;
    try { resolved = resolveWhatsAppChatRequest(chats, pendingNavigationRequest, effectiveCompanyId); }
    catch { invalidateLoginDraft(); setNewMessage(''); toast.error(pendingNavigationRequest.loginAccess ? 'A conversa ou o contato mudou. Confira o aluno e gere o acesso novamente por ação explícita no perfil.' : 'Não foi possível confirmar a empresa e o destinatário do rascunho.'); setPendingNavigationRequest(null); return; }
    const chat = chats.find(item => item.id === resolved.chatId);
    const remoteJid = chat?.remote_jid || resolved.draftRecipient?.remoteJid;
    const studentId = pendingNavigationRequest.studentId || chat?.student_id || resolved.draftRecipient?.studentId || null;
    const eventDraft = resolved.eventDraft;
    const isSameDraftRecipient = (item: ReviewedEventDraft) => {
      if (item.draft.companyId !== eventDraft?.companyId || !remoteJid) return false;
      return item.draft.renewalEnrollmentId || eventDraft.renewalEnrollmentId
        ? item.remoteJid === remoteJid || sameRenewalRecipient(item.remoteJid, remoteJid)
        : normalizeWhatsAppPhoneKey(item.remoteJid) === normalizeWhatsAppPhoneKey(remoteJid);
    };
    const existingDraft = eventDraft
      ? (reviewedEventDraftSessions.get(eventDraftOwner) || []).find(isSameDraftRecipient) : undefined;
    if (eventDraft && existingDraft && conflictsWithSavedRenewal(existingDraft, { draft: eventDraft, studentId, chatId: resolved.chatId })) {
      toast.error('Já existe um rascunho para este número. Revise ou descarte o anterior na conversa original antes de continuar.');
      setPendingNavigationRequest(null);
      return;
    }
    loginDraftGenerationRef.current++;
    loginDraftRef.current = resolved.loginDraft || null;
    loginOwnerRef.current = user?.id;
    if (resolved.loginDraft) templateDraftsRef.current.delete(`${resolved.loginDraft.companyId}:${resolved.loginDraft.chatId}`);
    setSelectedChatId(resolved.chatId);
    setDraftRecipient(resolved.draftRecipient);
    setNewMessage(resolved.eventDraft ? '' : resolved.prefillMessage);
    if (eventDraft) {
      if (existingDraft && existingDraft.draft.draftId !== eventDraft.draftId) toast.info('Já existe um rascunho preservado para este contato. Continue a revisão ou descarte-o antes de abrir outro.');
      if (remoteJid) setEventDrafts(items => items.some(isSameDraftRecipient) ? items : [...items, {
        draft: eventDraft, chatId: resolved.chatId, remoteJid,
        studentId,
        contactName: pendingNavigationRequest.contactName || chat?.contact_name || remoteJid, locked: false, uncertain: false,
      }]);
    }
    setPendingNavigationRequest(null);
  }, [chats, chatsLoaded, pendingNavigationRequest, effectiveCompanyId, eventDraftOwner, setEventDrafts, invalidateLoginDraft, user?.id]);
  useEffect(() => {
    setMediaFallbacks({});
    setFailedMediaFetches({});
    const key = `${effectiveCompanyId}:${selectedChatId}`;
    const previousKey = visibleTemplateDraftKeyRef.current;
    visibleTemplateDraftKeyRef.current = key;
    const draft = loginDraftRef.current ? undefined : templateDraftsRef.current.get(key);
    setTemplateAttachments(draft?.attachments || []);
    if (draft) {
      setNewMessage(draft.text);
      setReplyingTo(draft.reply);
    } else if (!loginDraftRef.current && templateDraftsRef.current.has(previousKey)) {
      setNewMessage("");
      setReplyingTo(null);
    }
    if (selectedChatId && chatsRef.current.some((chat) => chat.id === selectedChatId && chat.company_id === effectiveCompanyId)) {
      void loadMessages(selectedChatId);
    } else {
      messageRequestRef.current += 1;
      setMessages([]);
      setMessagesError(null);
      setHasOlderMessages(false);
    }
  }, [selectedChatId, effectiveCompanyId, loadMessages]);
  useEffect(() => {
    const request = navigationState;
    if (!request?.dashboardFeedbackId || !request.companyId || request.companyId !== effectiveCompanyId
      || request.chatId !== selectedChatId || consumedFeedbackQuoteRef.current === request || !user?.id) return;
    let active = true;
    setFeedbackQuoteLoading(true);
    void dashboardFeedbackAction("workout-feedback-origin", request.companyId, request.dashboardFeedbackId)
      .then(result => {
        if (!active) return;
        if (result?.chatId !== request.chatId || result?.studentId !== request.studentId
          || !result?.message?.id || !result.message.message_id_external) throw new Error("A citação original do feedback está indisponível.");
        consumedFeedbackQuoteRef.current = request;
        const original = result.message;
        setReplyingTo({
          id: original.id, chat_id: result.chatId, content: original.content, source: "incoming",
          type: original.type ?? "text", timestamp: original.timestamp, created_at: original.created_at,
          sender_id: null, media_url: null, media_type: original.media_type,
          message_id_external: original.message_id_external, dashboardFeedbackId: request.dashboardFeedbackId,
        });
      })
      .catch(error => {
        if (!active) return;
        consumedFeedbackQuoteRef.current = request;
        toast.error(getErrorMessage(error, "A citação original do feedback está indisponível."));
      })
      .finally(() => { if (active) setFeedbackQuoteLoading(false); });
    return () => { active = false; setFeedbackQuoteLoading(false); };
  }, [navigationState, effectiveCompanyId, selectedChatId, user?.id]);
  useEffect(() => {
    if (!editingMessage || editingMessage.chatId === selectedChatId) return;
    setEditingMessage(null);
    setEditingSaving(false);
    setNewMessage("");
    setReplyingTo(null);
    setShowTemplates(false);
  }, [editingMessage, selectedChatId]);
  useEffect(() => {
    const selected = chats.find((chat) => chat.id === selectedChatId);
    if (selected) void syncChatHistory(selected);
  }, [chats, selectedChatId, syncChatHistory]);
  useEffect(() => {
    if (suppressMessageAutoScrollRef.current) {
      suppressMessageAutoScrollRef.current = false;
      return;
    }
    const shouldScroll = shouldAutoScrollChat({
      isInitialLoad: initialMessageAutoScrollRef.current,
      isNearBottom: messageViewportNearBottomRef.current,
      isOwnMessage: forceOwnMessageAutoScrollRef.current,
    });
    const wasInitial = initialMessageAutoScrollRef.current;
    initialMessageAutoScrollRef.current = false;
    forceOwnMessageAutoScrollRef.current = false;
    if (shouldScroll) {
      messagesEndRef.current?.scrollIntoView({ behavior: messagesLoading || wasInitial ? "auto" : "smooth" });
    }
  }, [messages, messagesLoading]);

  // Auto-fetch media when the provider only stored a temporary WhatsApp URL.
  useEffect(() => {
    const pendingMedia = messages.filter(
      (m) => shouldHydrateMedia(m)
    );
    if (pendingMedia.length === 0) return;
    // Throttle: fetch max 3 at a time
    const toFetch = pendingMedia.slice(0, 3);
    for (const msg of toFetch) {
      handleMediaError(msg);
    }
  }, [messages, shouldHydrateMedia, handleMediaError]);

  // Realtime - canal privado por empresa (compatível com policy de realtime.messages)
  // Usa selectedChatIdRef para não re-subscrever o canal a cada conversa aberta (evita thrash).
  useEffect(() => {
    if (!effectiveCompanyId) return;
    const channel = supabase
      .channel(`company:${effectiveCompanyId}`, { config: { private: true } })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "whatsapp_messages", filter: `company_id=eq.${effectiveCompanyId}` }, (payload) => {
        const newMsg = payload.new as Message & { chat_id: string };
        if (newMsg.chat_id === selectedChatIdRef.current) {
          setMessages((prev) => upsertWhatsAppMessage(prev, newMsg));
        }
        // Conversa já listada: a prévia e a ordem chegam pela linha de whatsapp_chats abaixo.
        if (!chatsRef.current.some((chat) => chat.id === newMsg.chat_id)) scheduleChatsRefresh();
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "whatsapp_messages", filter: `company_id=eq.${effectiveCompanyId}` }, (payload) => {
        const updatedMsg = payload.new as Message & { chat_id: string };
        if (updatedMsg.chat_id === selectedChatIdRef.current) {
          setMessages((prev) => upsertWhatsAppMessage(prev, updatedMsg));
        }
        // Atualizações de status (enviada/entregue/lida) não mudam a lista de conversas;
        // mudanças reais da conversa chegam pelo canal de whatsapp_chats abaixo.
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "whatsapp_chats", filter: `company_id=eq.${effectiveCompanyId}` }, (payload) => {
        // Mudança numa conversa conhecida atualiza só aquela linha; recarregar a lista inteira
        // (434 conversas + alunos) a cada mudança deixava a tela lenta para toda a equipe.
        const next = payload.eventType === "UPDATE" ? payload.new as Partial<Chat> & { id: string } : null;
        const current = next ? chatsRef.current.find((chat) => chat.id === next.id) : undefined;
        if (!next || !current || (next.student_id ?? null) !== (current.student_id ?? null)) {
          scheduleChatsRefresh();
          return;
        }
        setChats((previous) => mergeRealtimeChat(previous, next));
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [effectiveCompanyId, scheduleChatsRefresh]);

  const [exportingChat, setExportingChat] = useState(false);
  // Exporta a conversa inteira (todas as páginas) em .txt, no formato da exportação do WhatsApp.
  const exportConversation = async (chat: Chat) => {
    if (exportingChat) return;
    setExportingChat(true);
    try {
      const all: ExportableMessage[] = [];
      for (let from = 0; ; from += 1000) {
        let query = supabase
          .from("whatsapp_messages")
          .select("content, source, type, sender_id, timestamp, created_at, media_type")
          .eq("chat_id", chat.id)
          .order("timestamp", { ascending: true, nullsFirst: true })
          .order("created_at", { ascending: true })
          .range(from, from + 999);
        if (effectiveCompanyId) query = query.eq("company_id", effectiveCompanyId);
        const { data, error } = await query;
        if (error) throw error;
        all.push(...((data || []) as ExportableMessage[]));
        if (!data || data.length < 1000) break;
      }
      const contactName = getContactName(chat);
      const text = buildConversationText(all, { contactName, senderNames });
      saveBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), conversationFileName(contactName));
      toast.success(`Conversa exportada (${all.length} mensagens).`);
    } catch {
      toast.error("Não foi possível exportar a conversa agora.");
    } finally {
      setExportingChat(false);
    }
  };

  const handleSend = async () => {
    if (feedbackQuoteLoading) return;
    if (!hasSendAccess()) return;
    if (activeEventDraft || sequenceSendingRef.current || loginSendBusyRef.current) return;
    if (sending || sendingAttachment || templateSendingRef.current) return;
    if (templateAttachments.length > 0) {
      if (loginDraftRef.current) { toast.error('Envie o acesso como texto protegido, sem anexos ou templates.'); return; }
      await handleSendTemplateDraft();
      return;
    }
    if (!newMessage.trim()) return;
    const chat = chats.find((c) => c.id === selectedChatId);
    if (!chat && !draftRecipient) return;
    const content = newMessage.trim();
    const protectedDraft = loginDraftRef.current;
    const protectedGeneration = loginDraftGenerationRef.current;
    let protectedPayload: ReturnType<typeof studentLoginSendPayload> | null = null;
    try { if (protectedDraft) protectedPayload = studentLoginSendPayload(protectedDraft, loginTargetRef.current, content); }
    catch (error) { invalidateLoginDraft(); toast.error(getErrorMessage(error, 'Confira novamente o acesso no perfil.')); return; }
    if (protectedDraft) loginSendBusyRef.current = true;
    const reply = replyingTo;
    const tempId = `temp-${Date.now()}`;
    if (selectedChatId) {
      forceOwnMessageAutoScrollRef.current = true;
      setMessages((prev) => [...prev, {
        id: tempId,
        content,
        source: "outgoing",
        type: "text",
        created_at: new Date().toISOString(),
        timestamp: new Date().toISOString(),
        sender_id: user?.id || null,
        media_url: null,
        media_type: null,
        message_id_external: null,
        is_from_me: true,
        quoted_message_id: reply?.id || null,
        quoted_message_external_id: reply?.message_id_external || null,
        quoted_message_preview: reply ? getMessagePreview(reply) : null,
        quoted_message_source: reply?.source || null,
      }]);
      setChats((prev) => prev.map((item) => (
        item.id === selectedChatId
          ? { ...item, lastMessage: content, last_message_at: new Date().toISOString(), unread_count: 0, last_sender_id: user?.id || null }
          : item
      )));
    }
    setNewMessage("");
    setReplyingTo(null);
    setSending(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Sessão expirada");
      if (protectedDraft) {
        if (loginDraftRef.current !== protectedDraft || loginOwnerRef.current !== user?.id) throw new Error('O contexto do acesso mudou. Confira novamente o perfil.');
        studentLoginSendPayload(protectedDraft, loginTargetRef.current, content);
      }
      await assertSendAccess();
      // The commercial validation can suspend after session/preflight checks.
      // Discard, replacement and recipient navigation must cancel this operation.
      if (protectedDraft) {
        if (loginDraftGenerationRef.current !== protectedGeneration || loginDraftRef.current !== protectedDraft || loginOwnerRef.current !== user?.id) {
          throw new Error('O contexto do acesso mudou. Confira novamente o perfil.');
        }
        protectedPayload = studentLoginSendPayload(protectedDraft, loginTargetRef.current, content);
      }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
        body: JSON.stringify({
          action: "send-message",
          signMessages,
          companyId: effectiveCompanyId,
          remoteJid: chat?.remote_jid || (draftRecipient?.remoteJid
            ? `${draftRecipient.remoteJid}@s.whatsapp.net`
            : undefined),
          content,
          chatId: selectedChatId || undefined,
          studentId: chat?.student_id || draftRecipient?.studentId || undefined,
          contactName: chat ? getContactName(chat) : draftRecipient?.contactName,
          ...(protectedPayload || {}),
          ...(reply?.message_id_external ? {
            dashboardFeedbackId: reply.dashboardFeedbackId,
            quotedMessageDbId: reply.id,
            quotedMessageId: reply.message_id_external,
            quotedFromMe: reply.source === "outgoing",
            quotedMessageContent: getMessagePreview(reply),
            quotedMessageType: reply.type || "text",
          } : {}),
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || (protectedDraft && (payload?.success !== true || !payload?.messageId))) {
        if (selectedChatId && shouldOfferWhatsAppRecipientReview(payload?.code)) {
          setRecipientReviewChatId(selectedChatId);
        }
        throw new Error(payload?.error || (protectedDraft ? "O envio do acesso não foi confirmado. Confira o histórico e gere um novo acesso explicitamente antes de tentar novamente." : "Erro ao enviar"));
      }
      if (protectedDraft && loginDraftRef.current === protectedDraft) invalidateLoginDraft();
      if (payload?.message && selectedChatId) {
        setMessages((prev) => {
          const hydrated = prev.map((msg) => (msg.id === tempId ? payload.message as Message : msg));
          return reconcileWhatsAppMessages(hydrated);
        });
      } else if (payload?.messageId && selectedChatId) {
        setMessages((prev) => reconcileWhatsAppMessages(prev.map((msg) => (
          msg.id === tempId ? { ...msg, message_id_external: payload.messageId } : msg
        ))));
      }
      if (payload?.persistenceWarning) {
        toast.warning("Mensagem enviada, mas o histórico pode demorar para sincronizar");
      }
      appendSignatureResponse(payload, selectedChatId);
      if (selectedChatId) {
        return;
      } else if (payload?.chatId) {
        setDraftRecipient(null);
        await loadChats();
        setSelectedChatId(payload.chatId);
      }
    } catch (error: unknown) {
      if (selectedChatId) setMessages((prev) => prev.filter((msg) => msg.id !== tempId));
      if (protectedDraft) { if (loginDraftRef.current === protectedDraft) invalidateLoginDraft(); }
      else if (sendMountedRef.current && sendScopeRef.current === sendScope && recipientOperationRef.current.generation === recipientGeneration) { setNewMessage(content); setReplyingTo(reply); }
      toast.error(getErrorMessage(error, "Erro ao enviar mensagem"));
    } finally { loginSendBusyRef.current = false; setSending(false); }
  };

  const cancelMessageEdit = () => {
    if (!editingMessage || editingSaving) return;
    setNewMessage(editingMessage.previousDraft);
    setEditingMessage(null);
    setShowTemplates(false);
  };

  const beginMessageEdit = (msg: Message) => {
    if (loginDraftRef.current) { toast.error("Conclua ou descarte o rascunho de acesso antes de editar mensagens."); return; }
    if (!selectedChatId || sending || sendingAttachment || isRecording) {
      toast.error("Conclua a ação atual antes de editar a mensagem.");
      return;
    }
    const eligibility = messageEditEligibility(msg);
    if (eligibility.ok === false) {
      toast.error(
        eligibility.code === "whatsapp_edit_window_expired"
          ? "O prazo de 15 minutos para editar esta mensagem expirou."
          : "Esta mensagem não pode ser editada.",
      );
      return;
    }
    setEditingMessage({
      message: msg,
      chatId: selectedChatId,
      previousDraft: newMessage,
    });
    setNewMessage(msg.content || "");
    setReplyingTo(null);
    setShowTemplates(false);
  };

  const handleSaveMessageEdit = async () => {
    if (!hasSendAccess()) return;
    if (!editingMessage || editingSaving) return;
    const editState = editingMessage;
    const editChatId = editState.chatId;
    if (selectedChatId !== editChatId) {
      toast.error("A conversa mudou. Cancele a edição e tente novamente.");
      return;
    }

    const eligibility = messageEditEligibility(editState.message);
    if (eligibility.ok === false) {
      toast.error(
        eligibility.code === "whatsapp_edit_window_expired"
          ? "O prazo de 15 minutos para editar esta mensagem expirou."
          : "Esta mensagem não pode mais ser editada.",
      );
      return;
    }
    const editedText = normalizeEditedMessageText(
      newMessage,
      editState.message.content,
    );
    if (editedText.ok === false) {
      toast.error(
        editedText.code === "whatsapp_edit_content_unchanged"
          ? "A mensagem não foi alterada."
          : "Digite uma mensagem de até 4.096 caracteres.",
      );
      return;
    }

    setEditingSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Sessão expirada");
      await assertSendAccess();
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
            apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
          },
          body: JSON.stringify({
            action: "edit-message",
            companyId: effectiveCompanyId,
            chatId: editChatId,
            messageId: editState.message.message_id_external,
            content: editedText.text,
          }),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || "Não foi possível editar a mensagem.");
      }

      const updatedMessage = payload?.message as Message | undefined;
      if (!updatedMessage) throw new Error("A edição não foi confirmada localmente.");
      if (!shouldApplyWhatsAppMessageEditResult({
        activeChatId: selectedChatIdRef.current,
        editChatId,
        message: updatedMessage,
      })) {
        scheduleChatsRefresh();
        if (selectedChatIdRef.current === editChatId) {
          setNewMessage(editState.previousDraft);
          setEditingMessage(null);
          setShowTemplates(false);
        }
        toast.info("Edição confirmada. A conversa será atualizada em segundo plano.");
        return;
      }
      setMessages((prev) => upsertWhatsAppMessage(prev, updatedMessage));
      setNewMessage(editState.previousDraft);
      setEditingMessage(null);
      setShowTemplates(false);
      scheduleChatsRefresh();
      toast.success("Mensagem editada");
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, "Não foi possível editar a mensagem"));
    } finally {
      setEditingSaving(false);
    }
  };

  const handleDeleteMessage = async (msg: Message) => {
    if (!hasSendAccess()) return;
    if (!selectedChatId || !msg.message_id_external) {
      toast.error("Não é possível apagar esta mensagem");
      return;
    }
    const chat = chats.find((c) => c.id === selectedChatId);
    if (!chat) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { toast.error("Sessão expirada"); return; }
      await assertSendAccess();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
        body: JSON.stringify({ action: "delete-message", companyId: effectiveCompanyId, remoteJid: chat.remote_jid, messageId: msg.message_id_external, chatId: selectedChatId }),
      });
      if (!res.ok) throw new Error("Erro ao apagar");
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      toast.success("Mensagem apagada para todos");
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, "Erro ao apagar mensagem"));
    }
  };

  const appendSignatureResponse = (payload: any, chatId: string | null) => {
    if (payload?.signatureMessage && chatId === selectedChatIdRef.current && chatId) {
      setMessages((prev) => upsertWhatsAppMessage(prev, payload.signatureMessage as Message));
    }
    if (payload?.signatureWarning) {
      toast.warning("Mídia enviada, mas a assinatura não chegou. Envie seu nome em uma mensagem de texto.");
    }
  };

  const appendConfirmedOutgoingMessage = (payload: any) => {
    if (payload?.message) {
      setMessages((prev) => (
        prev.some((msg) => msg.id === payload.message.id) ? prev : [...prev, payload.message as Message]
      ));
    }
    appendSignatureResponse(payload, selectedChatId);
    if (payload?.persistenceWarning) {
      toast.warning("Mensagem enviada, mas o histórico pode demorar para sincronizar");
    }
    scheduleChatsRefresh();
  };

  const handleSendTemplateDraft = async () => {
    if (feedbackQuoteLoading) return;
    if (!hasSendAccess()) return;
    if (loginDraftRef.current) return;
    const chat = chats.find((item) => item.id === selectedChatId);
    if (!chat || !effectiveCompanyId || sending || sendingAttachment || bulkSending || isRecording || templateSendingRef.current || editingMessage) return;
    const draftKey = `${effectiveCompanyId}:${chat.id}`;
    if (visibleTemplateDraftKeyRef.current !== draftKey) return;
    const scopeVersion = templateScopeVersionRef.current;
    const draft = { text: newMessage.trim(), attachments: [...templateAttachments], reply: replyingTo };
    templateDraftsRef.current.set(draftKey, draft);
    templateSendingRef.current = true;
    setSending(true);
    try {
      for (const attachment of draft.attachments) {
        scopedMessageTemplateAttachments([attachment], effectiveCompanyId, attachment.templateId);
        selectWhatsAppUploadMode(attachment.size);
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Sessão expirada");
      const send = async (body: Record<string, unknown>) => {
        if (!templateActiveRef.current || templateScopeRef.current !== draftKey || templateScopeVersionRef.current !== scopeVersion) {
          throw new Error("Envio interrompido ao trocar de conversa ou empresa. As partes pendentes continuam no rascunho original.");
        }
        await assertSendAccess();
        if (!templateActiveRef.current || templateScopeRef.current !== draftKey || templateScopeVersionRef.current !== scopeVersion) {
          throw new Error("Envio interrompido ao trocar de conversa ou empresa.");
        }
        const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
          body: JSON.stringify({ companyId: effectiveCompanyId, remoteJid: chat.remote_jid, chatId: chat.id, studentId: chat.student_id, signMessages, ...body }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !isMessageTemplateSendAcknowledged(payload)) throw new Error(payload?.error || "Envio não confirmado. O rascunho continua pendente; confira o histórico antes de tentar novamente.");
        if (templateActiveRef.current && templateScopeRef.current === draftKey) appendConfirmedOutgoingMessage(payload);
        else {
          appendSignatureResponse({ ...payload, signatureMessage: null }, null);
          if (payload.persistenceWarning) toast.warning("Mensagem enviada, mas o histórico pode demorar para sincronizar");
          if (templateActiveRef.current) scheduleChatsRefresh();
        }
      };
      if (draft.text) {
        await send({ action: "send-message", content: draft.text, ...(draft.reply?.message_id_external ? {
          dashboardFeedbackId: draft.reply.dashboardFeedbackId,
          quotedMessageDbId: draft.reply.id,
          quotedMessageId: draft.reply.message_id_external,
          quotedFromMe: draft.reply.source === "outgoing",
          quotedMessageContent: getMessagePreview(draft.reply),
          quotedMessageType: draft.reply.type || "text",
        } : {}) });
        draft.text = "";
        draft.reply = null;
        if (templateActiveRef.current && templateScopeRef.current === draftKey) { setNewMessage(""); setReplyingTo(null); }
      }
      for (const attachment of [...draft.attachments]) {
        const delivery = describeWhatsAppMediaDelivery({ type: attachment.mimeType, size: attachment.size });
        if (delivery.notice) toast.info(delivery.notice);
        await send({ action: "send-media", templateId: attachment.templateId, mediaSource: "template-upload", mediaStorageBucket: "whatsapp-media", mediaStoragePath: attachment.path, mediatype: delivery.mediatype, mimeType: attachment.mimeType, fileName: attachment.name, caption: "" });
        // Acknowledged parts are removed from the original draft even if its chat is no longer visible.
        draft.attachments = draft.attachments.filter((item) => item.path !== attachment.path);
        if (templateActiveRef.current && templateScopeRef.current === draftKey) {
          setTemplateAttachments((pending) => pending.filter((item) => item.path !== attachment.path));
        }
      }
      if (templateDraftsRef.current.get(draftKey) === draft) templateDraftsRef.current.delete(draftKey);
      toast.success("Mensagem rápida enviada.");
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao enviar mensagem rápida. Os anexos pendentes continuam no rascunho."));
    } finally { templateSendingRef.current = false; if (templateActiveRef.current) setSending(false); }
  };

  const handleAttachLastEvaluation = async () => {
    if (sending || sendingAttachment || templateSendingRef.current) return;
    if (editingMessage) {
      toast.error("Cancele a edição antes de anexar um arquivo.");
      return;
    }
    if (!selectedChatId) return;
    const chat = chats.find((c) => c.id === selectedChatId);
    if (!chat?.student_id) { toast.error("Nenhum aluno vinculado a esta conversa"); return; }
    setSendingAttachment(true);
    try {
      const studentFiles = await listStudentFiles(chat.student_id);
      const latestFile = studentFiles.find((file) => file.kind === "assessment_report") || studentFiles[0] || null;
      let mediaStorageBucket: "student-files" | "evaluations" | null = null;
      let mediaStoragePath: string | null = null;
      let fileName = "arquivo.pdf";

      if (latestFile) {
        mediaStorageBucket = "student-files";
        mediaStoragePath = latestFile.file_path;
        fileName = latestFile.file_name || latestFile.file_path.split("/").pop() || fileName;
      }

      if (!mediaStoragePath) {
        const { data: evaluations } = await supabase
          .from("student_evaluations")
          .select("id, file_url, type, created_at")
          .eq("student_id", chat.student_id)
          .not("file_url", "is", null)
          .order("created_at", { ascending: false })
          .limit(1);
        const fileUrl = evaluations?.[0]?.file_url || null;
        if (fileUrl) {
          fileName = fileUrl.split("/").pop() || fileName;
          if (fileUrl.startsWith("http")) {
            try {
              const marker = "/evaluations/";
              const parsed = new URL(fileUrl);
              const markerIndex = parsed.pathname.indexOf(marker);
              mediaStoragePath = markerIndex >= 0
                ? decodeURIComponent(parsed.pathname.slice(markerIndex + marker.length))
                : null;
            } catch {
              mediaStoragePath = null;
            }
          } else {
            mediaStoragePath = fileUrl;
          }
          if (mediaStoragePath) mediaStorageBucket = "evaluations";
        }
      }

      if (!mediaStorageBucket || !mediaStoragePath) {
        toast.error("Nenhum arquivo interno válido foi encontrado na pasta ou nas avaliações do aluno");
        return;
      }
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { toast.error("Sessão expirada"); return; }
      await assertSendAccess();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
        body: JSON.stringify({
          action: "send-media",
          signMessages,
          companyId: effectiveCompanyId,
          remoteJid: chat.remote_jid,
          caption: "Último treino/avaliação",
          chatId: selectedChatId,
          studentId: chat.student_id,
          fileName,
          mediaSource: "student-upload",
          mediaStorageBucket,
          mediaStoragePath,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (shouldOfferWhatsAppRecipientReview(payload?.code)) setRecipientReviewChatId(selectedChatId);
        throw new Error(payload?.error || "Erro ao enviar arquivo");
      }
      appendConfirmedOutgoingMessage(payload);
      toast.success("Arquivo enviado!");
    } catch (error: unknown) { toast.error(getErrorMessage(error, "Erro ao enviar arquivo")); }
    finally { setSendingAttachment(false); }
  };

  const sendFileAttachment = async (file: File, options?: { asSticker?: boolean }) => {
    if (!hasSendAccess()) return;
    if (sending || sendingAttachment || templateSendingRef.current) return;
    if (editingMessage) {
      toast.error("Cancele a edição antes de anexar um arquivo.");
      return;
    }
    if (!selectedChatId) return;
    const chat = chats.find((c) => c.id === selectedChatId);
    if (!chat) return;
    setSendingAttachment(true);
    setUploadProgress(0);
    let uploadedPath: string | null = null;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Sessão expirada");
      const ext = (file.name.split(".").pop() || "bin").replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
      const filePath = `${effectiveCompanyId}/${selectedChatId}/${Date.now()}.${ext}`;
      await uploadWhatsAppMediaWith({
        file,
        path: filePath,
        standardUpload: async (uploadFile, uploadPath, onProgress) => {
          await assertSendAccess();
          const { error } = await supabase.storage.from("whatsapp-media").upload(uploadPath, uploadFile, {
            contentType: uploadFile.type || "application/octet-stream",
          });
          if (error) throw new Error(error.message);
          onProgress?.(100);
        },
        resumableUpload: async (uploadFile, uploadPath, onProgress) => {
          await assertSendAccess();
          await resumableWhatsAppUpload({
            file: uploadFile,
            path: uploadPath,
            projectUrl: import.meta.env.VITE_SUPABASE_URL,
            accessToken: session.access_token,
            onProgress,
          });
        },
        onProgress: setUploadProgress,
      });
      uploadedPath = filePath;
      const delivery = describeWhatsAppMediaDelivery(file, options);
      if (delivery.notice) toast.info(delivery.notice);
      await assertSendAccess();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
        body: JSON.stringify({
          action: "send-media",
          signMessages,
          companyId: effectiveCompanyId,
          remoteJid: chat.remote_jid,
          chatId: selectedChatId,
          studentId: chat.student_id,
          mediatype: delivery.mediatype,
          mimeType: file.type,
          fileName: file.name,
          caption: "",
          mediaSource: "chat-upload",
          mediaStorageBucket: "whatsapp-media",
          mediaStoragePath: filePath,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (shouldOfferWhatsAppRecipientReview(payload?.code)) setRecipientReviewChatId(selectedChatId);
        throw new Error(payload?.error || "Erro ao enviar mídia");
      }
      uploadedPath = null;
      appendConfirmedOutgoingMessage(payload);
      toast.success(options?.asSticker ? "Figurinha enviada!" : "Mídia enviada!");
    } catch (error: unknown) {
      if (uploadedPath) void supabase.storage.from("whatsapp-media").remove([uploadedPath]);
      toast.error(getErrorMessage(error, "Erro ao enviar mídia"));
    }
    finally { setSendingAttachment(false); setUploadProgress(null); }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (loginDraftRef.current) { toast.error("Envie o acesso como texto protegido, sem anexos."); return; }
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    if (editingMessage) {
      toast.error("Cancele a edição antes de anexar um arquivo.");
      return;
    }
    if (!hasSendAccess()) { setPendingFocusFile(file); return; }
    await sendFileAttachment(file);
  };

  const handleStickerUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const source = event.target.files?.[0];
    event.target.value = "";
    if (!source) return;
    if (editingMessage) {
      toast.error("Cancele a edição antes de enviar uma figurinha.");
      return;
    }
    try {
      const sticker = await prepareWhatsAppSticker(source);
      await sendFileAttachment(sticker, { asSticker: true });
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível preparar a figurinha."));
    }
  };

  const handleQuickSticker = async (emoji: string) => {
    if (!hasSendAccess()) return;
    if (sending || sendingAttachment || templateSendingRef.current) return;
    if (editingMessage) {
      toast.error("Cancele a edição antes de enviar uma figurinha.");
      return;
    }
    try {
      const sticker = await prepareEmojiWhatsAppSticker(emoji);
      await sendFileAttachment(sticker, { asSticker: true });
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível preparar a figurinha."));
    }
  };

  const handleComposerPaste = async (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (loginDraftRef.current) { event.preventDefault(); toast.error("Envie o acesso como texto protegido, sem anexos."); return; }
    const file = Array.from(event.clipboardData.files || [])[0];
    if (!file) return;
    event.preventDefault();
    if (editingMessage) {
      toast.error("Anexos não são permitidos durante a edição.");
      return;
    }
    if (!hasSendAccess()) { setPendingFocusFile(file); return; }
    await sendFileAttachment(file);
  };

  const handleToggleUnread = async (chatId: string, currentUnread: number) => {
    const newCount = Number(currentUnread || 0) > 0 ? 0 : 1;
    setUpdatingUnreadChatId(chatId);
    try {
      const { data: auth } = await supabase.auth.getSession();
      if (!auth.session) throw new Error("Sessão expirada");
      await assertSendAccess();
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${auth.session.access_token}`,
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        },
        body: JSON.stringify({
          action: "set-read-state",
          companyId: effectiveCompanyId,
          chatId,
          unread: newCount > 0,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Não foi possível atualizar a conversa");
      const persistedCount = Number(payload.unread_count || 0);
      setChats((prev) => prev.map((chat) => (
        chat.id === chatId ? { ...chat, unread_count: persistedCount } : chat
      )));
      toast.success(persistedCount > 0 ? "Marcado como não lida" : "Marcado como lida");
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, "Não foi possível atualizar a conversa"));
    } finally {
      setUpdatingUnreadChatId(null);
    }
  };

  // ─── Audio Recording ───
  const startRecording = async () => {
    if (!hasSendAccess()) return;
    if (loginDraftRef.current) { toast.error("Envie o acesso como texto protegido, sem anexos."); return; }
    if (sending || sendingAttachment || templateSendingRef.current) return;
    if (editingMessage) {
      toast.error("Cancele a edição antes de gravar um áudio.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm" });
      audioChunksRef.current = [];
      mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) audioChunksRef.current.push(e.data); };
      mediaRecorder.onstop = () => { stream.getTracks().forEach((t) => t.stop()); };
      mediaRecorder.start();
      mediaRecorderRef.current = mediaRecorder;
      setIsRecording(true);
      setRecordingTime(0);
      recordingIntervalRef.current = setInterval(() => setRecordingTime((t) => t + 1), 1000);
    } catch {
      toast.error("Não foi possível acessar o microfone");
    }
  };

  const stopAndSendRecording = async () => {
    if (!hasSendAccess()) return;
    if (!mediaRecorderRef.current || !selectedChatId) return;
    const chat = chats.find((c) => c.id === selectedChatId);
    if (!chat) return;

    setIsRecording(false);
    if (recordingIntervalRef.current) { clearInterval(recordingIntervalRef.current); recordingIntervalRef.current = null; }

    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;

    await new Promise<void>((resolve) => { recorder.onstop = () => { recorder.stream.getTracks().forEach((t) => t.stop()); resolve(); }; recorder.stop(); });

    const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
    if (blob.size < 100) { toast.error("Gravação muito curta"); return; }

    setSendingAttachment(true);
    let uploadedPath: string | null = null;
    try {
      const filePath = `${effectiveCompanyId}/${selectedChatId}/${Date.now()}.webm`;
      await assertSendAccess();
      const { error: uploadError } = await supabase.storage.from("whatsapp-media").upload(filePath, blob, { contentType: "audio/webm" });
      if (uploadError) throw new Error("Erro ao fazer upload: " + uploadError.message);
      uploadedPath = filePath;
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Sessão expirada");
      await assertSendAccess();
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY },
        body: JSON.stringify({ action: "send-media", signMessages, companyId: effectiveCompanyId, remoteJid: chat.remote_jid, chatId: selectedChatId, studentId: chat.student_id, mediatype: "audio", mimeType: "audio/webm", fileName: `audio-${Date.now()}.webm`, caption: "", mediaSource: "chat-upload", mediaStorageBucket: "whatsapp-media", mediaStoragePath: filePath }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (shouldOfferWhatsAppRecipientReview(payload?.code)) setRecipientReviewChatId(selectedChatId);
        throw new Error(payload?.error || "Erro ao enviar áudio");
      }
      uploadedPath = null;
      appendConfirmedOutgoingMessage(payload);
      toast.success("Áudio enviado!");
    } catch (error: unknown) {
      if (uploadedPath) void supabase.storage.from("whatsapp-media").remove([uploadedPath]);
      toast.error(getErrorMessage(error, "Erro ao enviar áudio"));
    }
    finally { setSendingAttachment(false); }
  };

  const cancelRecording = () => {
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.stream.getTracks().forEach((t) => t.stop());
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
    }
    setIsRecording(false);
    if (recordingIntervalRef.current) { clearInterval(recordingIntervalRef.current); recordingIntervalRef.current = null; }
    audioChunksRef.current = [];
  };

  const formatPhone = (jid: string): string | null => {
    if (jid.includes("@lid")) return null;
    const num = jid.replace(/@.*$/, "");
    if (num.startsWith("55") && num.length === 13) { const ddd = num.slice(2, 4); const phone = num.slice(4); return `+55 (${ddd}) ${phone.slice(0, 5)}-${phone.slice(5)}`; }
    if (num.startsWith("55") && num.length === 12) { const ddd = num.slice(2, 4); const phone = num.slice(4); return `+55 (${ddd}) ${phone.slice(0, 4)}-${phone.slice(4)}`; }
    if (num.length > 6) return `+${num.slice(0, 2)} ${num.slice(2)}`;
    return num;
  };

  const getContactName = (chat: Chat) => {
    if (chat.student?.full_name) return chat.student.full_name;
    if (chat.remote_jid.includes("@g.us")) return contactNames[chat.remote_jid] || chat.contact_name || "Grupo WhatsApp";
    // Prioritize pushName from API over stored contact_name (which may be polluted by flow responses)
    if (contactNames[chat.remote_jid]) return contactNames[chat.remote_jid];
    if (chat.contact_name && chat.contact_name.length <= 60) return chat.contact_name;
    if (chat.remote_jid.includes("@lid")) return "Contato WhatsApp";
    return formatPhone(chat.remote_jid) || "Contato";
  };

  const isGroup = (chat: Chat) => chat.remote_jid.includes("@g.us");
  const fetchChatPhoto = useCallback(async (chatId: string) => {
    if (avatarFetchesRef.current.has(chatId) || avatarMissesRef.current.has(chatId)) return;
    avatarFetchesRef.current.add(chatId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        },
        body: JSON.stringify({
          action: "fetch-profile-picture",
          companyId: effectiveCompanyId,
          chatId,
        }),
      });
      if (!response.ok) {
        avatarMissesRef.current.add(chatId);
        return;
      }

      const payload = await response.json();
      if (!payload.photo) {
        avatarMissesRef.current.add(chatId);
        return;
      }
      avatarMissesRef.current.delete(chatId);
      setFailedAvatarUrls((previous) => {
        const next = { ...previous };
        delete next[payload.photo];
        return next;
      });
      setChats((previous) => previous.map((chat) => (
        chat.id === chatId ? { ...chat, contact_photo: payload.photo } : chat
      )));
    } finally {
      avatarFetchesRef.current.delete(chatId);
    }
  }, [effectiveCompanyId]);

  const renderAvatar = (chat: Chat, size = "h-10 w-10") => {
    const photo = chat.contact_photo || contactPhotos[chat.remote_jid] || null;
    return (
      <div className={cn(size, "shrink-0 overflow-hidden rounded-full bg-muted flex items-center justify-center")}>
        {photo && !failedAvatarUrls[photo] ? (
          <img
            src={photo}
            alt={getContactName(chat)}
            className="h-full w-full object-cover"
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => {
              setFailedAvatarUrls((prev) => ({ ...prev, [photo]: true }));
              setChats((previous) => previous.map((item) => (
                item.id === chat.id ? { ...item, contact_photo: null } : item
              )));
              void fetchChatPhoto(chat.id);
            }}
          />
        ) : isGroup(chat) ? (
          <Users className="h-5 w-5 text-muted-foreground" />
        ) : (
          <User className="h-5 w-5 text-muted-foreground" />
        )}
      </div>
    );
  };
  const unreadCount = chats.filter(c => (c.unread_count || 0) > 0).length;

  const selectedChat = chats.find((c) => c.id === selectedChatId);
  const recipientReviewChat = chats.find((c) => c.id === recipientReviewChatId) || null;
  const selectedPreRegistrationChatId = selectedChat?.id ?? null;
  const selectedPreRegistrationStudentId = selectedChat?.student_id ?? null;
  const selectedPreRegistrationPhone = selectedChat?.student?.whatsapp || selectedChat?.remote_jid || null;
  useEffect(() => {
    let cancelled = false;
    setPreRegistrationLoadError(false);
    setSelectedPreRegistration(null);
    if (!selectedPreRegistrationChatId) {
      setPreRegistrationLoading(false);
      return () => { cancelled = true; };
    }

    setPreRegistrationLoading(true);
    void loadStudentPreRegistration({
      studentId: selectedPreRegistrationStudentId,
      companyId: effectiveCompanyId,
      phone: selectedPreRegistrationPhone,
      includeIntercycle: true,
    }).then((data) => {
      if (!cancelled) setSelectedPreRegistration(data);
    }).catch((error) => {
      console.error("Falha ao carregar pré-cadastro no WhatsApp:", error);
      if (!cancelled) setPreRegistrationLoadError(true);
    }).finally(() => {
      if (!cancelled) setPreRegistrationLoading(false);
    });

    return () => { cancelled = true; };
  }, [effectiveCompanyId, selectedPreRegistrationChatId, selectedPreRegistrationPhone, selectedPreRegistrationStudentId]);

  useEffect(() => {
    if (!selectedChat?.id || selectedChat.contact_photo) return;
    void fetchChatPhoto(selectedChat.id);
  }, [fetchChatPhoto, selectedChat?.contact_photo, selectedChat?.id]);

  useEffect(() => {
    const missingPhotoChats = chats
      .filter((chat) => !chat.contact_photo && !contactPhotos[chat.remote_jid] && !isGroup(chat))
      .slice(0, 16);
    for (const chat of missingPhotoChats) {
      void fetchChatPhoto(chat.id);
    }
  }, [chats, contactPhotos, fetchChatPhoto]);

  const selectableCategories = [...categories, DEFAULT_CATEGORY]
    .concat(
      selectedChat?.category
      && !categories.some((category) => category.name.toLowerCase() === selectedChat.category?.toLowerCase())
        ? [{
            id: `current-${selectedChat.category}`,
            name: selectedChat.category,
            color: DEFAULT_CATEGORY.color,
          }]
        : [],
    )
    .filter((category, index, items) => (
      items.findIndex((item) => item.name.toLowerCase() === category.name.toLowerCase()) === index
    ));

  const canFilterByTrainer = isAdministrativeRole(userRole);
  const currentStatusFilterLabel = statusFilter === "all" ? "Status" : STATUS_FILTER_LABELS[statusFilter] || "Status";
  const hasActiveChatFilters = (
    scopeFilter !== "all"
    || statusFilter !== "all"
    || attendanceFilter !== "all"
    || (canFilterByTrainer && trainerFilterId !== ALL_VALUE)
  );

  const filteredChats = chats.filter((c) => {
    const name = getContactName(c);
    const normalizedSearch = searchTerm.trim().toLowerCase();
    const searchableText = [
      name,
      formatPhone(c.remote_jid),
      c.remote_jid.replace(/@.*$/, ""),
      c.lastMessage,
    ].filter(Boolean).join(" ").toLowerCase();
    if (normalizedSearch && !searchableText.includes(normalizedSearch)) return false;
    if (canFilterByTrainer && trainerFilterId !== ALL_VALUE && c.student?.assigned_trainer_id !== trainerFilterId) return false;
    if (scopeFilter === "unread" && (c.unread_count || 0) === 0) return false;
    if (scopeFilter === "groups" && !c.remote_jid.includes("@g.us")) return false;
    if (scopeFilter === "mine" && c.student?.assigned_trainer_id !== user?.id) return false;
    if (scopeFilter === "pinned" && !pinnedAt[c.id]) return false;
    if (!matchesAttendanceFilter(c, attendanceFilter, { userId: user?.id, dueReminderChatIds })) return false;
    if (statusFilter !== "all") {
      if (!matchesWhatsAppStatusFilter(c.student as FunnelStageStudent | null, statusFilter, {
        enrollmentEndDate: studentContexts[c.id]?.enrollmentEndDate,
        noticeDays: renewalNoticeDays,
      })) return false;
    }
    return true;
  });

  // Coloca uma mensagem rápida no campo de texto (com os anexos dela) para revisar e enviar.
  const applyTemplate = (t: TemplateItem) => {
    const studentName = selectedChat?.student?.full_name || "";
    if (loginDraftRef.current) { toast.error("Descarte o rascunho de acesso antes de usar templates."); return; }
    let attachments: MessageTemplateAttachment[];
    try { attachments = scopedMessageTemplateAttachments(t.attachments, effectiveCompanyId, t.id); }
    catch (error) { toast.error(getErrorMessage(error, "Anexos inválidos")); return; }
    const ctx = selectedChat ? studentContexts[selectedChat.id] : null;
    const content = interpolateTemplate(t.content, {
      nome: studentName,
      primeiro_nome: studentName.split(" ")[0] || "",
      plano: ctx?.planName || "",
      vencimento: ctx?.dueDate ? format(new Date(ctx.dueDate), "dd/MM/yyyy") : "",
      valor: ctx?.planValue != null ? ctx.planValue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "",
      dias_restantes: ctx?.daysRemaining ?? "",
    });
    setNewMessage(content);
    const pending = attachments.map((attachment) => ({ ...attachment, templateId: t.id }));
    setTemplateAttachments(pending);
    templateDraftsRef.current.set(`${effectiveCompanyId}:${selectedChatId}`, { text: content, attachments: pending, reply: replyingTo });
    setShowTemplates(false);
    setQuickMessagesOpen(false);
  };

  const displayedChats = withPinnedFirst(filteredChats, pinnedAt);
  const scopeCounts: Record<ChatScopeFilter, number> = {
    all: chats.length,
    unread: unreadCount,
    mine: chats.filter((c) => user?.id && c.student?.assigned_trainer_id === user.id).length,
    pinned: chats.filter((c) => pinnedAt[c.id]).length,
    groups: chats.filter((c) => c.remote_jid.includes("@g.us")).length,
  };

  const bulkRecipients = (bulkFilters.base === "current" ? filteredChats : chats)
    .filter((chat) => !isGroup(chat))
    .filter((chat) => {
      if (bulkFilters.trainerId !== ALL_VALUE && chat.student?.assigned_trainer_id !== bulkFilters.trainerId) return false;
      if (bulkFilters.status !== ALL_VALUE && chat.student?.status !== bulkFilters.status) return false;
      if (bulkFilters.categoryId !== ALL_VALUE && chat.student?.category_id !== bulkFilters.categoryId) return false;
      if (bulkFilters.labelId !== ALL_VALUE && !(chatCustomLabels[chat.id] || []).includes(bulkFilters.labelId)) return false;
      return true;
    });

  const personalizeBulkMessage = (message: string, chat: Chat) => {
    const name = getContactName(chat);
    const first = name.trim().split(/\s+/)[0] || "tudo bem";
    const ctx = studentContexts[chat.id] || null;
    const interpolated = interpolateTemplate(message, {
      nome: name,
      primeiro_nome: first,
      plano: ctx?.planName || "",
      vencimento: ctx?.dueDate ? format(new Date(ctx.dueDate), "dd/MM/yyyy") : "",
      valor: ctx?.planValue != null ? ctx.planValue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "",
      dias_restantes: ctx?.daysRemaining ?? "",
    });
    if (/\{\{?\s*(nome|primeiro_nome)\s*\}?\}/i.test(message)) return interpolated;
    return `Oi, ${first}!\n\n${interpolated}`;
  };

  const handleBulkSend = async () => {
    if (!hasSendAccess()) return;
    if (sending || sendingAttachment || templateSendingRef.current) return;
    const text = bulkMessage.trim();
    if (!text) { toast.error("Digite uma mensagem para enviar"); return; }
    if (bulkRecipients.length === 0) { toast.error("Nenhum destinatário encontrado com estes filtros"); return; }
    setBulkSending(true);
    setBulkProgress(`0/${bulkRecipients.length}`);
    let ok = 0;
    let failed = 0;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Sessão expirada");
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
        apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      };
      const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-manager`;
      for (const [index, chat] of bulkRecipients.entries()) {
        const content = personalizeBulkMessage(text, chat);
        await assertSendAccess();
        const res = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify({
            action: "send-message",
            signMessages,
            companyId: effectiveCompanyId,
            remoteJid: chat.remote_jid,
            content,
            chatId: chat.id,
            studentId: chat.student_id || undefined,
            contactName: getContactName(chat),
          }),
        });
        if (res.ok) {
          const payload = await res.json().catch(() => ({}));
          ok += 1;
          if (chat.id === selectedChatIdRef.current) {
            setMessages((prev) => upsertWhatsAppMessage(prev, payload?.message || {
              id: `bulk-${Date.now()}-${index}`,
              content,
              source: "outgoing",
              type: "text",
              created_at: new Date().toISOString(),
              timestamp: new Date().toISOString(),
              sender_id: user?.id || null,
              media_url: null,
              media_type: null,
              message_id_external: null,
            }));
          }
          appendSignatureResponse(payload, chat.id);
          if (payload?.persistenceWarning) toast.warning("Mensagem enviada, mas o histórico pode demorar para sincronizar");
        } else {
          failed += 1;
        }
        setBulkProgress(`${index + 1}/${bulkRecipients.length}`);
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      toast.success(`Mensagem enviada para ${ok} conversa(s)${failed ? `; ${failed} falharam` : ""}.`);
      setBulkOpen(false);
      setBulkMessage("");
      scheduleChatsRefresh();
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro no envio em massa"));
    } finally {
      setBulkSending(false);
      setBulkProgress("");
    }
  };

  const studentCtx = selectedChat ? studentContexts[selectedChat.id] : null;
  const renderStudentContext = () => {
    if (!selectedChat) return null;

    return (
      <div className="space-y-4 p-4">
        <div className="space-y-1">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Contato</p>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <p className="min-w-0 break-words text-sm font-medium text-foreground">
              {studentCtx?.studentName || selectedChat.student?.full_name || selectedChat.contact_name || "Contato"}
            </p>
            {selectedChat.student_id && <AthleticClubStar studentId={selectedChat.student_id} companyId={effectiveCompanyId} className="shrink-0" />}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Categoria</p>
          <Select
            value={selectedChat.category || EMPTY_CATEGORY_VALUE}
            onValueChange={async (val) => {
              const previousCategory = selectedChat.category;
              const nextCategory = val === EMPTY_CATEGORY_VALUE ? null : val;
              setChats((prev) => prev.map((chat) => (
                chat.id === selectedChat.id ? { ...chat, category: nextCategory } : chat
              )));
              const { error } = await supabase
                .from("whatsapp_chats")
                .update({ category: nextCategory })
                .eq("id", selectedChat.id);
              if (error) {
                setChats((prev) => prev.map((chat) => (
                  chat.id === selectedChat.id ? { ...chat, category: previousCategory } : chat
                )));
                toast.error("Não foi possível atualizar a categoria");
                return;
              }
              toast.success("Categoria atualizada");
            }}
          >
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder="Sem categoria" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EMPTY_CATEGORY_VALUE}>
                Sem categoria
              </SelectItem>
              {selectableCategories.map((category) => (
                <SelectItem key={category.id} value={category.name}>
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: category.color }} />
                    <span className="capitalize">{category.name}</span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            <Tag className="h-3 w-3" /> Etiquetas
          </p>
          {availableLabels.length === 0 ? (
            <p className="text-xs text-muted-foreground">Crie etiquetas nas configurações do WhatsApp</p>
          ) : (
            <div className="flex flex-wrap gap-1">
              {availableLabels.map((label) => {
                const isActive = (chatCustomLabels[selectedChat.id] || []).includes(label.id);
                return (
                  <button
                    key={label.id}
                    onClick={() => toggleChatLabel(selectedChat.id, label.id)}
                    className={cn(
                      "cursor-pointer rounded-full border px-2 py-0.5 text-[10px] transition-colors",
                      isActive
                        ? "border-transparent text-white"
                        : "border-border text-muted-foreground hover:bg-muted/50",
                    )}
                    style={isActive ? { backgroundColor: label.color } : {}}
                  >
                    {label.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {selectedChat.student_id && studentCtx && (
          <>
            <Separator />
            {studentCtx.cycleNumber > 0 ? (
              <>
                <div className="space-y-1">
                  <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    <Calendar className="h-3 w-3" /> Ciclo Atual
                  </p>
                  <p className="text-sm text-foreground">Ciclo {studentCtx.cycleNumber}</p>
                  <p className="text-xs text-muted-foreground">
                    Início: {format(new Date(studentCtx.cycleStartDate), "dd/MM/yyyy")}
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    <Clock className="h-3 w-3" /> Dias Restantes
                  </p>
                  <p className={cn("text-lg font-bold", studentCtx.daysRemaining <= 7 ? "text-destructive" : "text-foreground")}>
                    {studentCtx.daysRemaining} dias
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Prescrição</p>
                  <Badge variant={studentCtx.hasActiveWorkout ? "secondary" : "destructive"} className="text-xs">
                    {studentCtx.hasActiveWorkout ? "Treino ativo" : "Sem treino"}
                  </Badge>
                </div>
              </>
            ) : (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Sem ciclo ativo</p>
              </div>
            )}
            <Separator />
            <div className="space-y-1">
              <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <DollarSign className="h-3 w-3" /> Financeiro
              </p>
              <Badge
                className={cn(
                  "text-xs",
                  studentCtx.paymentStatus === "pendente"
                    ? "bg-amber-500/90 text-white hover:bg-amber-500"
                    : "bg-emerald-500/90 text-white hover:bg-emerald-500",
                )}
              >
                {studentCtx.paymentStatus === "pendente" ? "Pendente" : "Em dia"}
              </Badge>
            </div>
          </>
        )}
      </div>
    );
  };

  const handleSendEventSequence = async () => {
    if (!hasSendAccess()) return;
    const item = activeEventDraft;
    if (!item || !effectiveCompanyId || item.uncertain || sequenceSendingRef.current || sending || sendingAttachment || bulkSending || isRecording || templateSendingRef.current) return;
    const scope = sequenceScopeRef.current;
    let request: ReturnType<typeof manualSequencePayload>;
    try { request = manualSequencePayload(item.draft, { companyId: effectiveCompanyId, chatId: item.chatId || selectedChatId, studentId: item.studentId, remoteJid: item.remoteJid }, item.signMessages ?? signMessages); }
    catch (error) { toast.error(getErrorMessage(error, 'Confira as mensagens e os arquivos antes de enviar.')); return; }
    const id = item.draft.draftId;
    let requestStarted = false;
    let resultClassified = false;
    sequenceSendingRef.current = true;
    setSending(true);
    setEventDrafts(items => items.map(value => value.draft.draftId === id ? { ...value, locked: true, signMessages: request.signMessages } : value));
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Sessão expirada. O rascunho permanece preservado.');
      if (sequenceScopeRef.current !== scope || !templateActiveRef.current) throw new Error('Conversa ou empresa alterada. Envio interrompido.');
      await assertSendAccess();
      if (sequenceScopeRef.current !== scope || !templateActiveRef.current) throw new Error('Conversa ou empresa alterada. Envio interrompido.');
      requestStarted = true;
      const { data, error } = await supabase.functions.invoke('whatsapp-manager', { body: request });
      const result = await manualSequenceResult(id, data, error);
      if (!result.complete) {
        let pinnedChatId = item.chatId;
        let uncertain = result.uncertain;
        if (item.draft.renewalEnrollmentId && !pinnedChatId && result.chatId && !uncertain) {
          // The server keys delivery by chat and request. Only the chat from
          // this response can be pinned, after reading it in the same tenant.
          const { data: persistedChat, error: chatError } = await supabase.from('whatsapp_chats')
            .select('id,company_id,student_id,remote_jid').eq('id', result.chatId).eq('company_id', effectiveCompanyId).maybeSingle();
          if (!chatError && persistedChat && canPinRenewalChat(item, persistedChat)) pinnedChatId = persistedChat.id;
          else uncertain = true;
        }
        setEventDrafts(items => items.map(value => value.draft.draftId === id ? { ...value, chatId: pinnedChatId, uncertain } : value));
        resultClassified = true;
        if (pinnedChatId && !item.chatId && templateActiveRef.current && sequenceScopeRef.current === scope) {
          await loadChats();
          if (templateActiveRef.current && sequenceScopeRef.current === scope) {
            setDraftRecipient(null);
            setSelectedChatId(pinnedChatId);
          }
        }
        throw new Error(result.message);
      }
      resultClassified = true;
      setEventDrafts(items => items.filter(value => value.draft.draftId !== id));
      if (templateActiveRef.current && sequenceScopeRef.current === scope) {
        setNewMessage('');
        if (item.chatId) void loadMessages(item.chatId);
        else if (result.chatId) {
          await loadChats();
          if (templateActiveRef.current && sequenceScopeRef.current === scope) { setDraftRecipient(null); setSelectedChatId(result.chatId); }
        }
        scheduleChatsRefresh();
      }
      toast.success('Sequência enviada.');
    } catch (error) {
      if (requestStarted && !resultClassified) setEventDrafts(items => items.map(value => value.draft.draftId === id ? { ...value, uncertain: true } : value));
      toast.error(getErrorMessage(error, 'Não foi possível enviar a sequência. O rascunho foi preservado.'));
    }
    finally { sequenceSendingRef.current = false; if (templateActiveRef.current) setSending(false); }
  };
  const eventSequenceReview = activeEventDraft ? <EventSequenceReview
    key={activeEventDraft.draft.draftId} draft={activeEventDraft.draft}
    recipient={`${activeEventDraft.contactName} (+${activeEventDraft.remoteJid.replace(/@.*$/, '')})`}
    locked={activeEventDraft.locked} uncertain={activeEventDraft.uncertain} sending={sending}
    signatureEnabled={activeEventDraft.signMessages ?? signMessages}
    onChange={draft => setEventDrafts(items => items.map(item => item.draft.draftId === draft.draftId && !item.locked ? { ...item, draft } : item))}
    onClose={() => setEventDrafts(items => items.filter(item => item.draft.draftId !== activeEventDraft.draft.draftId || item.locked))}
    onSend={() => void handleSendEventSequence()}
  /> : null;

  return (
    <>
      <Dialog open={!!recipientReviewChatId} onOpenChange={(open) => { if (!open) setRecipientReviewChatId(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Revisar destinatário antes de enviar</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
              <div className="space-y-1 text-sm">
                <p className="font-medium">A mensagem não foi enviada.</p>
                <p>
                  O número desta conversa diverge do telefone cadastrado para
                  {recipientReviewChat ? ` ${getContactName(recipientReviewChat)}` : " a aluna"}.
                  O rascunho foi preservado para evitar envio à pessoa errada.
                </p>
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              Confira primeiro o cadastro. Se esta conversa for de outro contato, escolha o aluno correto antes de tentar enviar novamente.
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="ghost" onClick={() => setRecipientReviewChatId(null)} disabled={unlinkingRecipient}>
                Manter como está
              </Button>
              <Button
                variant="outline"
                disabled={!recipientReviewChat?.student_id || unlinkingRecipient}
                onClick={() => {
                  if (!recipientReviewChat?.student_id) return;
                  setRecipientReviewChatId(null);
                  navigate(`/${studioRoutePrefix}/students/${recipientReviewChat.student_id}`);
                }}
              >
                Abrir cadastro do aluno
              </Button>
              <Button onClick={handleChooseRecipientForReview} disabled={unlinkingRecipient}>
                {unlinkingRecipient ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Escolher aluno correto
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <div
        data-testid="whatsapp-chat-shell"
        className={cn("flex min-w-0 flex-col overflow-x-hidden", whatsappDark.shell, embedded ? "h-full min-h-0" : "h-[calc(100dvh-3.5rem)]")}
        style={mobileViewportHeight ? { height: mobileViewportHeight } : undefined}
      >
        <div
          className={cn(
            "flex min-w-0 items-center justify-between gap-3 pb-2 pt-3",
            embedded ? "pl-3 pr-12 sm:pl-4 sm:pr-14" : "px-3 sm:px-4",
          )}
        >
          <div className="min-w-0">
            <p className="text-eyebrow">WhatsApp</p>
            <h1 className="font-display text-2xl text-foreground leading-tight">Conversas</h1>
          </div>
          <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" className="shrink-0 gap-2" disabled={sending || sendingAttachment}>
                <Users className="h-4 w-4" />
                <span className="hidden min-[380px]:inline">Enviar para vários</span>
                <span className="min-[380px]:hidden">Vários</span>
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>Mensagem em massa</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">Base</p>
                    <Select value={bulkFilters.base} onValueChange={(value) => setBulkFilters((prev) => ({ ...prev, base: value === "all" ? "all" : "current" }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="current">Filtro atual da conversa</SelectItem>
                        <SelectItem value="all">Todas as conversas</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">Equipe/carteira</p>
                    <Select value={bulkFilters.trainerId} onValueChange={(value) => setBulkFilters((prev) => ({ ...prev, trainerId: value }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL_VALUE}>Todos</SelectItem>
                        {teamMembers.map((member) => (
                          <SelectItem key={member.user_id} value={member.user_id}>{member.full_name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">Status do aluno</p>
                    <Select value={bulkFilters.status} onValueChange={(value) => setBulkFilters((prev) => ({ ...prev, status: value }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL_VALUE}>Todos</SelectItem>
                        <SelectItem value="active">Ativos</SelectItem>
                        <SelectItem value="pending">Pendentes</SelectItem>
                        <SelectItem value="awaiting_renewal">Aguardando renovação</SelectItem>
                        <SelectItem value="inactive">Inativos</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">Categoria</p>
                    <Select value={bulkFilters.categoryId} onValueChange={(value) => setBulkFilters((prev) => ({ ...prev, categoryId: value }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL_VALUE}>Todas</SelectItem>
                        {categories.map((category) => (
                          <SelectItem key={category.id} value={category.id}>{category.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <p className="text-xs font-medium text-muted-foreground">Etiqueta</p>
                    <Select value={bulkFilters.labelId} onValueChange={(value) => setBulkFilters((prev) => ({ ...prev, labelId: value }))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL_VALUE}>Todas</SelectItem>
                        {availableLabels.map((label) => (
                          <SelectItem key={label.id} value={label.id}>{label.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
                  <span className="font-medium text-foreground">{bulkRecipients.length}</span> conversa(s) serão impactadas. Use <span className="font-mono-data">{"{{primeiro_nome}}"}</span> ou <span className="font-mono-data">{"{{nome}}"}</span>; se você não usar, eu adiciono o primeiro nome automaticamente.
                </div>
                <Textarea
                  value={bulkMessage}
                  onChange={(event) => setBulkMessage(event.target.value)}
                  placeholder="Ex: passando para lembrar do treino de hoje. Me avisa se precisar de ajuste."
                  className="min-h-32"
                  disabled={bulkSending}
                />
                <div className="flex items-center justify-end gap-2">
                  {bulkProgress && <span className="mr-auto text-xs text-muted-foreground">Enviando {bulkProgress}</span>}
                  <Button variant="ghost" onClick={() => setBulkOpen(false)} disabled={bulkSending}>Cancelar</Button>
                  <Button onClick={handleBulkSend} disabled={bulkSending || !bulkMessage.trim() || bulkRecipients.length === 0}>
                    {bulkSending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                    Enviar
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>

        <div className={cn("flex min-h-0 min-w-0 flex-1 overflow-hidden border-y md:rounded-2xl md:border", whatsappDark.border, whatsappDark.list)}>
          {/* Chat List */}
          <div className={cn(
            "min-w-0 w-full shrink-0 flex-col border-r md:w-72 xl:w-80",
            whatsappDark.border,
            selectedChat || draftRecipient ? "hidden md:flex" : "flex",
            isChatListCollapsed && "md:hidden",
          )}>
            <div className={cn("space-y-2 border-b p-3", whatsappDark.border, whatsappDark.header)}>
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input placeholder="Buscar conversa..." className="pl-9" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="hidden shrink-0 md:inline-flex"
                  onClick={() => setIsChatListCollapsed(true)}
                  title="Recolher lista de conversas"
                  aria-label="Recolher lista de conversas"
                >
                  <PanelLeftClose className="h-4 w-4" />
                </Button>
              </div>
              <div className="flex min-w-0 flex-wrap gap-1">
                {canFilterByTrainer && (
                  <Select value={trainerFilterId} onValueChange={setTrainerFilterId}>
                    <SelectTrigger className="h-7 w-[150px] rounded-full px-3 text-xs">
                      <SelectValue placeholder="Treinador" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_VALUE}>Todos treinadores</SelectItem>
                      {teamMembers.map((member) => (
                        <SelectItem key={member.user_id} value={member.user_id}>{member.full_name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant={scopeFilter !== "all" ? "default" : "ghost"} size="sm" className="h-7 text-xs">
                      <Filter className="h-3 w-3 mr-1" />
                      {SCOPE_FILTER_LABELS[scopeFilter]}{scopeFilter !== "all" ? ` (${scopeCounts[scopeFilter]})` : ""}
                      <ChevronDown className="h-3 w-3 ml-1" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem onClick={() => setScopeFilter("all")} className={cn(scopeFilter === "all" && "bg-accent")}>
                      <Filter className="h-3 w-3 mr-2" />Todas
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setScopeFilter("unread")} className={cn(scopeFilter === "unread" && "bg-accent")}>
                      <MessageCircle className="h-3 w-3 mr-2" />Não lidas
                      {unreadCount > 0 && <Badge variant="destructive" className="ml-auto h-5 min-w-5 text-[10px] flex items-center justify-center">{unreadCount}</Badge>}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setScopeFilter("mine")} className={cn(scopeFilter === "mine" && "bg-accent")} title="Conversas de alunos que têm você como treinador">
                      <User className="h-3 w-3 mr-2" />Meus alunos
                      <span className="ml-auto pl-3 text-[11px] text-muted-foreground">{scopeCounts.mine}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setScopeFilter("pinned")} className={cn(scopeFilter === "pinned" && "bg-accent")}>
                      <Pin className="h-3 w-3 mr-2" />Fixadas
                      <span className="ml-auto pl-3 text-[11px] text-muted-foreground">{scopeCounts.pinned}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setScopeFilter("groups")} className={cn(scopeFilter === "groups" && "bg-accent")}>
                      <Users className="h-3 w-3 mr-2" />Grupos
                      <span className="ml-auto pl-3 text-[11px] text-muted-foreground">{scopeCounts.groups}</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant={attendanceFilter !== "all" ? "default" : "ghost"} size="sm" className="relative h-7 text-xs" aria-label="Filtrar por atendimento">
                      <Inbox className="h-3 w-3 mr-1" />
                      {{ all: "Atendimento", mine: "Minhas", open: "Abertas", waiting: "Aguardando", resolved: "Resolvidas", reminders: "Retornos" }[attendanceFilter]}
                      {dueReminderCount > 0 && <span className="ml-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white">{dueReminderCount}</span>}
                      <ChevronDown className="h-3 w-3 ml-1" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {([
                      ["all", "Todas"],
                      ["mine", "Minhas conversas"],
                      ["open", "Abertas"],
                      ["waiting", "Aguardando aluno"],
                      ["resolved", "Resolvidas"],
                      ["reminders", "Retornos para agora"],
                    ] as [AttendanceFilter, string][]).map(([value, label]) => (
                      <DropdownMenuItem key={value} onClick={() => setAttendanceFilter(value)} className={cn(attendanceFilter === value && "bg-accent")}>
                        {label}
                        {value === "reminders" && dueReminderCount > 0 && <Badge className="ml-auto h-5 min-w-5 bg-amber-500 text-[10px] text-white hover:bg-amber-500">{dueReminderCount}</Badge>}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant={statusFilter !== "all" ? "default" : "ghost"} size="sm" className="h-7 text-xs">
                      <Tag className="h-3 w-3 mr-1" />
                      {currentStatusFilterLabel}
                      <ChevronDown className="h-3 w-3 ml-1" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem onClick={() => setStatusFilter("all")} className={cn(statusFilter === "all" && "bg-accent")}>
                      <Tag className="h-3 w-3 mr-2" />Todos status
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setStatusFilter("active")} className={cn(statusFilter === "active" && "bg-accent")}>
                      <User className="h-3 w-3 mr-2" />Ativos
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setStatusFilter("leads")} className={cn(statusFilter === "leads" && "bg-accent")}>
                      <UserPlus className="h-3 w-3 mr-2" />Leads
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setStatusFilter("renewal")} className={cn(statusFilter === "renewal" && "bg-accent")}>
                      <RefreshCw className="h-3 w-3 mr-2" />Renovação
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setStatusFilter("pending")} className={cn(statusFilter === "pending" && "bg-accent")}>
                      <Clock className="h-3 w-3 mr-2" />Pendentes
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setStatusFilter("assessment")} className={cn(statusFilter === "assessment" && "bg-accent")}>
                      <Activity className="h-3 w-3 mr-2" />Avaliação
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                {hasActiveChatFilters && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs text-muted-foreground"
                    onClick={() => {
                      setScopeFilter("all");
                      setStatusFilter("all");
                      setAttendanceFilter("all");
                      setTrainerFilterId(ALL_VALUE);
                    }}
                  >
                    <X className="h-3 w-3 mr-1" />Limpar
                  </Button>
                )}
              </div>
            </div>

            <ScrollArea className="flex-1 [&_[data-radix-scroll-area-viewport]>div]:!block [&_[data-radix-scroll-area-viewport]>div]:!w-full">
              {loadingChats ? (
                <div className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Carregando conversas
                </div>
              ) : chatLoadError ? (
                <div className="space-y-3 p-6 text-center">
                  <p className="text-sm text-destructive">{chatLoadError}</p>
                  <Button variant="outline" size="sm" onClick={() => void loadChats()}>
                    <RefreshCw className="mr-2 h-3.5 w-3.5" />
                    Tentar novamente
                  </Button>
                </div>
              ) : filteredChats.length === 0 ? (
                <div className="p-6 text-center text-muted-foreground text-sm">Nenhuma conversa encontrada</div>
              ) : (
                displayedChats.map((chat) => {
                  const labels = chatLabels[chat.id] || [];
                  const lastSenderName = chat.last_sender_id ? senderNames[chat.last_sender_id] : null;
                  const isUnread = Number(chat.unread_count || 0) > 0;
	                  const readToggle = (
	                    <button
	                      type="button"
	                      onClick={(e) => { e.stopPropagation(); handleToggleUnread(chat.id, chat.unread_count); }}
	                      disabled={updatingUnreadChatId === chat.id}
	                      data-read-state={isUnread ? "unread" : "read"}
	                      className={cn(
	                        "flex h-10 w-10 shrink-0 items-center justify-center rounded-full border bg-background shadow-sm transition-all disabled:cursor-wait disabled:opacity-40 dark:bg-[#202c33] md:h-9 md:w-9",
	                        isUnread
	                          ? "border-blue-300 text-blue-600 shadow-blue-500/25 ring-2 ring-blue-500/15 drop-shadow-[0_0_5px_rgba(37,99,235,0.45)] hover:bg-blue-50 dark:border-[#53bdeb] dark:text-[#53bdeb] dark:hover:bg-[#12382f]"
	                          : "border-slate-200 bg-slate-50/80 text-slate-400 hover:bg-slate-100 hover:text-slate-500 dark:border-[#2a3942] dark:text-[#8696a0] dark:hover:bg-[#2a3942] dark:hover:text-[#e9edef]",
	                      )}
	                      style={{ color: isUnread ? "rgb(37, 99, 235)" : "rgb(148, 163, 184)" }}
	                      title={isUnread ? "Não lida: clicar para marcar como lida" : "Lida: clicar para marcar como não lida"}
	                      aria-label={isUnread ? "Conversa não lida" : "Conversa lida"}
                    >
                      {isUnread ? <Mail className="h-4 w-4" /> : <MailOpen className="h-4 w-4" />}
                    </button>
                  );
                  return (
                    <div key={chat.id} className="group w-full max-w-full overflow-hidden">
                      <div
                        role="button"
                        tabIndex={0}
                        data-testid="whatsapp-chat-row"
                        data-chat-id={chat.id}
                        aria-label={`Abrir conversa com ${getContactName(chat)}`}
                        onClick={() => { setSelectedChatId(chat.id); setEditingName(false); }}
                        onKeyDown={(event) => {
                          if (event.currentTarget !== event.target) return;
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setSelectedChatId(chat.id);
                            setEditingName(false);
                          }
                        }}
	                        className={cn("relative flex min-h-[4.75rem] w-full min-w-0 items-start gap-3 border-b p-3 pr-14 text-left transition-colors md:min-h-0", whatsappDark.border, whatsappDark.hover, selectedChatId === chat.id && whatsappDark.activeRow)}
	                      >
	                        <div className="absolute right-3 top-3 z-10 flex flex-col items-center gap-1">
	                          {readToggle}
	                          <button
	                            type="button"
	                            onClick={(e) => { e.stopPropagation(); void togglePinnedChat(chat.id); }}
	                            className={cn(
	                              "flex h-7 w-7 items-center justify-center rounded-full transition-opacity hover:bg-muted focus-visible:opacity-100",
	                              pinnedAt[chat.id] ? "text-primary" : "text-muted-foreground md:opacity-0 md:group-hover:opacity-100",
	                            )}
	                            title={pinnedAt[chat.id] ? "Desafixar conversa" : "Fixar conversa no topo"}
	                            aria-label={pinnedAt[chat.id] ? "Desafixar conversa" : "Fixar conversa no topo"}
	                            aria-pressed={Boolean(pinnedAt[chat.id])}
	                          >
	                            <Pin className={cn("h-3.5 w-3.5", pinnedAt[chat.id] && "fill-current")} />
	                          </button>
	                        </div>
	                        {renderAvatar(chat)}
	                        <div className="flex-1 min-w-0">
	                          <div className="flex items-center justify-between gap-2">
	                            {chat.student_id ? (
	                              <button
	                                type="button"
	                                className="min-w-0 flex-1 truncate text-left text-sm font-medium text-foreground hover:text-primary hover:underline"
	                                title="Abrir perfil do aluno"
	                                onClick={(event) => {
	                                  event.stopPropagation();
	                                  navigate(`/${studioRoutePrefix}/students/${chat.student_id}`);
	                                }}
	                              >
                                  <span className="inline-flex min-w-0 items-center gap-1.5">
                                    <span className="truncate">{getContactName(chat)}</span>
                                    <AthleticClubStar studentId={chat.student_id} companyId={effectiveCompanyId} className="shrink-0" />
                                  </span>
	                              </button>
	                            ) : (
	                              <button
	                                type="button"
	                                className="min-w-0 flex-1 truncate text-left text-sm font-medium text-foreground hover:text-primary hover:underline"
	                                title="Vincular este contato a um perfil"
	                                onClick={(event) => {
	                                  event.stopPropagation();
	                                  handleUnlinkedContactName(chat);
	                                }}
	                              >
	                                {getContactName(chat)}
	                              </button>
	                            )}
                            {chat.unread_count > 0 && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="h-2.5 w-2.5 rounded-full bg-primary animate-pulse" />
                                <Badge className="bg-primary text-primary-foreground text-xs h-5 min-w-5 flex items-center justify-center">{chat.unread_count}</Badge>
                              </div>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{chat.lastMessage || "Sem mensagens"}</p>
                          {(attendanceStatusOf(chat.attendance_status) !== "open" || chat.assigned_user_id || dueReminderChatIds.has(chat.id)) && (
                            <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                              {attendanceStatusOf(chat.attendance_status) !== "open" && (
                                <span className={cn("rounded-full px-1.5 py-0.5 font-medium", ATTENDANCE_STATUS[attendanceStatusOf(chat.attendance_status)].className)}>
                                  {ATTENDANCE_STATUS[attendanceStatusOf(chat.attendance_status)].short}
                                </span>
                              )}
                              {chat.assigned_user_id && (
                                <span className="rounded-full bg-muted px-1.5 py-0.5 text-muted-foreground">
                                  {chat.assigned_user_id === user?.id ? "Comigo" : (teamMembers.find((member) => member.user_id === chat.assigned_user_id)?.full_name.split(" ")[0] || "Equipe")}
                                </span>
                              )}
                              {dueReminderChatIds.has(chat.id) && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500 px-1.5 py-0.5 font-medium text-white"><AlarmClock className="h-2.5 w-2.5" />Retornar</span>
                              )}
                            </div>
                          )}
                          {(labels.length > 0 || (chatCustomLabels[chat.id] || []).length > 0) && (
                            <div className="flex gap-1 mt-1 flex-wrap">
                              {labels.includes("Aguardando Treino") && <Badge variant="destructive" className="text-[10px] h-4 px-1.5"><AlertTriangle className="h-2.5 w-2.5 mr-0.5" />Aguardando Treino</Badge>}
                              {labels.includes("Financeiro") && <Badge className="text-[10px] h-4 px-1.5 bg-amber-500/90 text-white hover:bg-amber-500"><DollarSign className="h-2.5 w-2.5 mr-0.5" />Financeiro</Badge>}
                              {(chatCustomLabels[chat.id] || []).map(labelId => {
                                const label = availableLabels.find(l => l.id === labelId);
                                if (!label) return null;
                                return <Badge key={labelId} className="text-[10px] h-4 px-1.5 text-white" style={{ backgroundColor: label.color }}>{label.name}</Badge>;
                              })}
                            </div>
                          )}
                          <div className="mt-0.5 flex min-w-0 items-center justify-between gap-2">
                            {lastSenderName ? <p className="min-w-0 truncate text-[10px] text-muted-foreground">Enviado por: {lastSenderName}</p> : <span />}
	                            {chat.last_message_at && <p className="shrink-0 text-[10px] text-muted-foreground">{format(new Date(chat.last_message_at), "dd/MM HH:mm")}</p>}
	                          </div>
	                        </div>
	                      </div>
	                    </div>
                  );
                })
              )}
            </ScrollArea>
          </div>

          {isChatListCollapsed && (
            <div className={cn("hidden w-12 shrink-0 flex-col items-center border-r py-2 md:flex", whatsappDark.border, whatsappDark.mutedRail)}>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsChatListCollapsed(false)}
                title="Expandir lista de conversas"
                aria-label="Expandir lista de conversas"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </Button>
              {unreadCount > 0 && (
                <Badge className="mt-2 h-5 min-w-5 justify-center px-1 text-[10px]">
                  {unreadCount}
                </Badge>
              )}
            </div>
          )}

          {/* Messages */}
          <div className={cn(
            "min-w-0 flex-1 flex-col overflow-hidden",
            selectedChat || draftRecipient ? "flex" : "hidden md:flex",
            isConversationCollapsed && "md:hidden",
          )}>
            {!selectedChat && !draftRecipient ? (
              <div className="relative flex flex-1 items-center justify-center text-muted-foreground">
                <Button
                  variant="ghost"
                  size="icon"
                  className="absolute right-2 top-2 hidden md:inline-flex"
                  onClick={() => setIsConversationCollapsed(true)}
                  title="Recolher área da conversa"
                  aria-label="Recolher área da conversa"
                >
                  <Minimize2 className="h-4 w-4" />
                </Button>
                <div className="text-center space-y-2">
                  <MessageSquare className="h-12 w-12 mx-auto opacity-30" />
                  <p className="text-sm">Selecione uma conversa para começar</p>
                </div>
              </div>
            ) : draftRecipient ? (
              <div className="flex h-full min-h-0 min-w-0 flex-col">
                <div className={cn("flex items-center gap-3 border-b p-3", whatsappDark.border, whatsappDark.header)}>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="shrink-0 md:hidden"
                    onClick={() => setDraftRecipient(null)}
                    aria-label="Voltar para conversas"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </Button>
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-muted dark:bg-[#111b21]">
                    <UserPlus className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{draftRecipient.contactName}</p>
                    <p className="truncate font-mono-data text-xs text-muted-foreground">+{draftRecipient.remoteJid}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="hidden shrink-0 md:inline-flex"
                    onClick={() => setIsConversationCollapsed(true)}
                    title="Recolher área da conversa"
                    aria-label="Recolher área da conversa"
                  >
                    <Minimize2 className="h-4 w-4" />
                  </Button>
                </div>
                <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-muted-foreground">
                  <div className="max-w-sm space-y-2">
                    <MessageSquare className="mx-auto h-10 w-10 opacity-30" />
                    <p className="text-sm font-medium text-foreground">Nova conversa interna</p>
                    <p className="text-xs">A mensagem só será enviada quando você confirmar abaixo.</p>
                  </div>
                </div>
                {loginDraftRef.current && <div role="status" className="p-2 text-xs">Rascunho de acesso protegido. Trocar o destino descarta este acesso. <Button type="button" variant="ghost" size="sm" onClick={invalidateLoginDraft}>Descartar acesso</Button></div>}
                {eventSequenceReview}
                <div className={cn("border-t p-2 sm:p-3", whatsappDark.border, whatsappDark.composer, activeEventDraft && "hidden", !embedded && "pr-20 sm:pr-24 min-[1780px]:pr-3")}>
                  <label className="mb-2 flex w-fit min-w-0 items-center gap-2 text-xs text-muted-foreground">
                    <Switch checked={signMessages} onCheckedChange={setSignMessages} disabled={sending || bulkSending || !user?.id || !effectiveCompanyId} aria-label="Assinar mensagens" />
                    <span>Assinar mensagens</span>
                  </label>
                  <div className={cn("flex min-w-0 items-end gap-2 rounded-lg border p-1.5 shadow-sm", whatsappDark.border, whatsappDark.subtleCard)}>
                    <EmojiPickerButton onSelect={(emoji) => setNewMessage((value) => `${value}${emoji}`)} />
                    <Textarea
                      value={newMessage}
                      onChange={(event) => setNewMessage(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          void handleSend();
                        }
                      }}
                      onPaste={handleComposerPaste}
                      placeholder="Digite a mensagem..."
                      className="min-h-10 max-h-32 min-w-0 flex-1 resize-none border-0 bg-transparent px-2 py-2 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
                    />
                    <Button onClick={handleSend} disabled={sending || !newMessage.trim()} size="icon" className="h-9 w-9 shrink-0" title="Enviar mensagem">
                      {sending ? <Clock className="h-4 w-4 animate-pulse" /> : <Send className="h-4 w-4" />}
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex h-full min-h-0 min-w-0 flex-col">
                {/* Os botões descem para a linha de baixo quando não cabem; nunca espremem nome, status e responsável. */}
                <div className={cn("flex min-w-0 flex-wrap items-center gap-2 border-b p-2.5 sm:gap-x-3 sm:p-3", whatsappDark.border, whatsappDark.header)}>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="shrink-0 md:hidden"
                    onClick={() => setSelectedChatId(null)}
                    aria-label="Voltar para conversas"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </Button>
                  {renderAvatar(selectedChat, "h-9 w-9")}
                  <div className="min-w-0 flex-1 basis-44 sm:basis-72">
                    {editingName ? (
                      <div className="flex items-center gap-1">
                        <Input
                          autoFocus
                          className="h-7 text-sm"
                          value={editNameValue}
                          onChange={(e) => setEditNameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleSaveName();
                            if (e.key === "Escape") setEditingName(false);
                          }}
                          onBlur={handleSaveName}
                        />
                      </div>
                    ) : (
                      <div className="flex min-w-0 items-center gap-1">
                        {selectedChat.student_id ? (
                          <button
                            type="button"
                            className="min-w-0 truncate text-left text-sm font-medium text-foreground hover:text-primary hover:underline"
                            title="Abrir perfil do aluno"
                            onClick={() => navigate(`/${studioRoutePrefix}/students/${selectedChat.student_id}`)}
                          >
                            <span className="inline-flex min-w-0 items-center gap-1.5">
                              <span className="truncate">{getContactName(selectedChat)}</span>
                              <AthleticClubStar studentId={selectedChat.student_id} companyId={effectiveCompanyId} className="shrink-0" />
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="min-w-0 truncate text-left text-sm font-medium text-foreground hover:text-primary hover:underline"
                            title="Vincular este contato a um perfil"
                            onClick={() => handleUnlinkedContactName(selectedChat)}
                          >
                            {getContactName(selectedChat)}
                          </button>
                        )}
                        <button onClick={() => { setEditingName(true); setEditNameValue(getContactName(selectedChat)); }} className="shrink-0 text-muted-foreground transition-colors hover:text-foreground" aria-label="Editar nome da conversa">
                          <Pencil className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                    <p className="truncate text-xs text-muted-foreground">{formatPhone(selectedChat.remote_jid) || selectedChat.remote_jid.replace(/@.*$/, "")}</p>
                    <div className="mt-1">
                      <AttendanceControls chat={selectedChat} members={teamMembers} onPatch={patchChat} />
                    </div>
                  </div>
                  <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
                    <ChatNotesButton key={`notes-${selectedChat.id}`} chatId={selectedChat.id} userId={user?.id} authorNames={senderNames} canDeleteAny={canFilterByTrainer} />
                    <ChatReminderButton key={`reminder-${selectedChat.id}`} chatId={selectedChat.id} members={teamMembers} userId={user?.id} reminders={chatReminders} onChanged={() => void reloadReminders()} />
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9 w-9 shrink-0 rounded-full p-0 text-xs sm:h-8 sm:w-auto sm:gap-1.5 sm:px-3"
                      aria-label="Exportar conversa"
                      title="Exportar conversa (.txt)"
                      disabled={exportingChat}
                      onClick={() => void exportConversation(selectedChat)}
                    >
                      {exportingChat ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
                      <span className="hidden lg:inline">Exportar</span>
                    </Button>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 w-9 shrink-0 rounded-full p-0 text-xs sm:h-8 sm:w-auto sm:gap-1.5 sm:px-3"
                          aria-label="Abrir pré-cadastro"
                        >
                          <ClipboardList className="h-3.5 w-3.5" />
                          <span className="hidden lg:inline">Pré-cadastro</span>
                          <ChevronDown className="hidden h-3.5 w-3.5 sm:block" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        align="end"
                        sideOffset={8}
                        collisionPadding={8}
                        className="flex h-[min(78dvh,46rem)] max-h-[min(var(--radix-popover-content-available-height,calc(100dvh-1rem)),calc(100dvh-1rem))] w-[min(94vw,48rem)] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-3xl border-border bg-card p-0 shadow-xl"
                      >
                        <div className="shrink-0 border-b border-border px-4 py-3">
                          <p className="font-display text-lg text-primary">Pré-cadastro completo</p>
                          <p className="text-xs text-muted-foreground">Informações usadas no atendimento, avaliação e prescrição.</p>
                        </div>
                        <ScrollArea className="min-h-0 flex-1">
                          <div className="overscroll-contain" aria-label="Anamnese completa do aluno">
                          <PreRegistrationDetails
                            data={selectedPreRegistration}
                            loading={preRegistrationLoading}
                            loadError={preRegistrationLoadError}
                            className="p-4"
                            onSave={async (next) => {
                              const updated = await updateStudentPreRegistration(next);
                              setSelectedPreRegistration(updated);
                              return updated;
                            }}
                          />
                          </div>
                        </ScrollArea>
                      </PopoverContent>
                    </Popover>
                    {(chatLabels[selectedChat.id] || []).map((label) => (
                      <Badge key={label} variant={label === "Aguardando Treino" ? "destructive" : "secondary"} className={cn("text-[10px] h-5", label === "Financeiro" && "bg-amber-500/90 text-white")}>{label}</Badge>
                    ))}
                    {(chatCustomLabels[selectedChat.id] || []).map(labelId => {
                      const label = availableLabels.find(l => l.id === labelId);
                      if (!label) return null;
                      return <Badge key={labelId} className="text-[10px] h-5 text-white" style={{ backgroundColor: label.color }}>{label.name}</Badge>;
                    })}
                    {/* Link student button */}
                    <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
                      {!selectedChat.student_id && (
                        <DialogTrigger asChild>
                          <Button variant="outline" size="sm" className="h-7 text-xs gap-1">
                            <UserPlus className="h-3.5 w-3.5" />
                            Vincular Aluno
                          </Button>
                        </DialogTrigger>
                      )}
                      <DialogContent className="sm:max-w-md">
                          <DialogHeader>
                            <DialogTitle>Vincular Aluno à Conversa</DialogTitle>
                          </DialogHeader>
                          <div className="space-y-3">
                            <div className="relative">
                              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                              <Input
                                placeholder="Buscar aluno pelo nome..."
                                className="pl-9"
                                value={linkSearch}
                                onChange={(e) => { setLinkSearch(e.target.value); searchStudentsForLink(e.target.value); }}
                              />
                            </div>
                            <ScrollArea className="max-h-60">
                              {linkStudents.length === 0 ? (
                                <p className="text-sm text-muted-foreground text-center py-4">{linkSearch ? "Nenhum aluno encontrado" : "Digite para buscar"}</p>
                              ) : (
                                <div className="space-y-1">
                                  {linkStudents.map((s) => (
                                    <button
                                      key={s.id}
                                      onClick={() => handleLinkStudent(s.id)}
                                      className={cn("flex w-full items-center gap-3 rounded-md p-2 text-left transition-colors", whatsappDark.hover)}
                                    >
                                      <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center">
                                        <User className="h-4 w-4 text-muted-foreground" />
                                      </div>
                                      <div>
                                        <p className="text-sm font-medium text-foreground">{s.full_name}</p>
                                        <p className="text-xs text-muted-foreground">{s.whatsapp || "Sem WhatsApp"}</p>
                                      </div>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </ScrollArea>
                          </div>
                      </DialogContent>
                    </Dialog>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="hidden shrink-0 md:inline-flex"
                      onClick={() => setIsConversationCollapsed(true)}
                      title="Recolher área da conversa"
                      aria-label="Recolher área da conversa"
                    >
                      <Minimize2 className="h-4 w-4" />
                    </Button>
                    <Sheet>
                      <SheetTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="shrink-0 min-[1780px]:hidden"
                          aria-label="Abrir contexto da conversa"
                        >
                          <PanelRightOpen className="h-4 w-4" />
                        </Button>
                      </SheetTrigger>
                      <SheetContent className={cn("flex h-dvh w-[min(92vw,22rem)] flex-col gap-0 p-0", whatsappDark.list)}>
                        <SheetHeader className={cn("border-b p-4 pr-12 text-left", whatsappDark.border, whatsappDark.header)}>
                          <SheetTitle className="flex items-center gap-2 text-base">
                            <User className="h-4 w-4" />
                            Contexto
                          </SheetTitle>
                        </SheetHeader>
                        <ScrollArea className="min-h-0 flex-1">
                          {renderStudentContext()}
                        </ScrollArea>
                      </SheetContent>
                    </Sheet>
                  </div>
                </div>

                <ScrollArea
                  ref={messagesScrollAreaRef}
                  data-testid="whatsapp-message-pane"
                  className={cn("min-h-0 flex-1 p-2.5 sm:p-3 md:p-4", whatsappDark.shell)}
                  onScrollCapture={(event) => {
                    const viewport = event.target as HTMLElement;
                    if (viewport.matches?.("[data-radix-scroll-area-viewport]")) {
                      messageViewportNearBottomRef.current = isChatViewportNearBottom(viewport);
                    }
                  }}
                >
                  {messagesLoading ? (
                    <div className="flex h-full min-h-40 items-center justify-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Carregando mensagens
                    </div>
                  ) : messagesError ? (
                    <div className="flex min-h-40 flex-col items-center justify-center gap-3 text-center">
                      <p className="text-sm text-destructive">{messagesError}</p>
                      <Button variant="outline" size="sm" onClick={() => void loadMessages(selectedChat.id)}>
                        <RefreshCw className="mr-2 h-3.5 w-3.5" />
                        Tentar novamente
                      </Button>
                    </div>
                  ) : (
                  <div className="space-y-2.5">
                    {hasOlderMessages && (
                      <div className="flex justify-center pb-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void loadOlderMessages()}
                          disabled={loadingOlderMessages}
                        >
                          {loadingOlderMessages && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                          Carregar mensagens anteriores
                        </Button>
                      </div>
                    )}
                    {messages.length === 0 && (
                      <div className="flex min-h-40 items-center justify-center text-sm text-muted-foreground">
                        Nenhuma mensagem nesta conversa
                      </div>
                    )}
                    {messages.map((msg, index) => {
                      const messageDateValue = getMessageDateValue(msg);
                      const mediaSrc = getMediaSrc(msg);
                      const isMedia = msg.type !== "text" && (msg.media_type || msg.type === "image" || msg.type === "video" || msg.type === "audio" || msg.type === "document" || msg.type === "sticker");
                      const isImage = msg.media_type?.startsWith("image/") || msg.type === "image" || msg.type === "sticker";
                      const isVideo = msg.media_type?.startsWith("video/") || msg.type === "video";
                      const isAudio = msg.media_type?.startsWith("audio/") || msg.type === "audio";
                      const quotedPreview = (msg.quoted_message_preview || "").trim();
                      const quotedLabel = msg.quoted_message_source === "outgoing" ? "Você" : getContactName(selectedChat);
                      const editEligibility = messageEditEligibility(msg, editEligibilityNow);
                      const previousMessage = index > 0 ? messages[index - 1] : null;
                      const showDateDivider = !previousMessage || !isSameDay(new Date(getMessageDateValue(previousMessage)), new Date(messageDateValue));
                      return (
                        <div key={msg.id} className="space-y-2">
                          {showDateDivider && (
                            <div className="flex justify-center py-1">
                              <span className="rounded-full border border-border bg-background/95 px-3 py-1 text-[11px] font-mono-data text-muted-foreground shadow-sm">
                                {formatMessageDay(messageDateValue)}
                              </span>
                            </div>
                          )}
                        <div
                          className="group flex w-full"
                          data-testid="whatsapp-message"
                          data-message-id={msg.id}
                          data-message-external-id={msg.message_id_external || undefined}
                        >
                          <div className={cn(
	                            "relative flex w-full min-w-0 items-center gap-1",
	                            msg.source === "outgoing" ? "justify-end" : "justify-start",
	                          )}>
                            {!editingMessage && editEligibility.ok && (
                              <button
                                onClick={() => beginMessageEdit(msg)}
	                                className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-100 transition-opacity md:h-auto md:w-auto md:p-1 md:opacity-0 md:group-hover:opacity-100", whatsappDark.iconButton)}
                                title="Editar mensagem"
                                aria-label="Editar mensagem"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {!editingMessage && msg.source === "outgoing" && msg.message_id_external && (
                              <button
                                onClick={() => handleDeleteMessage(msg)}
	                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-100 transition-opacity hover:bg-destructive/20 hover:text-destructive md:h-auto md:w-auto md:p-1 md:opacity-0 md:group-hover:opacity-100"
	                                title="Apagar para todos"
                                  aria-label="Apagar para todos"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {!editingMessage && msg.message_id_external && (
                              <button
                                onClick={() => setReplyingTo(msg)}
	                                className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-100 transition-opacity md:h-auto md:w-auto md:p-1 md:opacity-0 md:group-hover:opacity-100", whatsappDark.iconButton)}
	                                title="Responder"
                                  aria-label="Responder"
                              >
                                <Reply className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <div className={cn(
	                              "min-w-0 max-w-[calc(100%-6rem)] rounded-2xl px-3.5 py-2.5 text-sm sm:max-w-[78%]",
                              msg.source === "outgoing"
                                ? whatsappDark.outgoingBubble
                                : whatsappDark.incomingBubble,
                            )}
                            data-message-bubble={msg.source === "outgoing" ? "outgoing" : "incoming"}
                            >
                            {msg.source === "outgoing" && msg.sender_id && senderNames[msg.sender_id] && (
                              <p className="text-[10px] font-semibold mb-0.5 text-primary-foreground/80 dark:text-[#cfe9e4]">{senderNames[msg.sender_id]}</p>
                            )}
                            {quotedPreview && (
                              <div className={cn(
                                "mb-2 rounded-xl border-l-2 px-2.5 py-1.5 text-xs",
                                msg.source === "outgoing"
                                  ? "border-primary-foreground/50 bg-primary-foreground/10 text-primary-foreground/85 dark:border-[#cfe9e4]/50 dark:bg-[#0b141a]/25 dark:text-[#cfe9e4]"
                                  : "border-primary/60 bg-background/70 text-muted-foreground",
                              )}>
                                <p className={cn(
                                  "mb-0.5 font-semibold",
                                  msg.source === "outgoing" ? "text-primary-foreground/90 dark:text-[#e9edef]" : "text-foreground",
                                )}>
                                  {quotedLabel}
                                </p>
                                <p className="line-clamp-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                                  {quotedPreview}
                                </p>
                              </div>
                            )}
                            {mediaSrc && isImage ? (
                              <img src={mediaSrc} alt="Imagem" className="mb-1 max-h-64 max-w-full cursor-pointer rounded-xl" onClick={() => window.open(mediaSrc!, "_blank")} onError={() => handleMediaError(msg)} />
                            ) : mediaSrc && isVideo ? (
                              <div className="mb-1">
                                <video src={mediaSrc} controls className="max-h-64 max-w-full rounded-xl" onError={() => handleMediaError(msg)} />
                                {msg.source !== "outgoing" && (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    className="mt-1.5 w-full h-7 text-xs"
                                    onClick={() => {
                                      if (!selectedChat?.student_id) { toast.error("Vincule um aluno a esta conversa primeiro."); return; }
                                      const handoff = {
                                        version: 1 as const,
                                        studentId: selectedChat.student_id,
                                        chatId: selectedChat.id,
                                        messageId: msg.id,
                                        messageExternalId: msg.message_id_external,
                                        mediaStoragePath: msg.media_storage_path || null,
                                      };
                                      persistWhatsAppAssessmentHandoff(handoff);
                                      const returnTo = resolveWhatsAppAssessmentReturnTo(
                                        location,
                                        `/${studioRoutePrefix}/students/${selectedChat.student_id}`,
                                      );
                                      const targetSearch = new URLSearchParams({ tab: "integrada" });
                                      if (returnTo) targetSearch.set("returnTo", returnTo);
                                      navigate(`/${studioRoutePrefix}/students/${selectedChat.student_id}?${targetSearch.toString()}`, {
                                        state: {
                                          studentId: selectedChat.student_id,
                                          tab: "integrada",
                                          returnTo,
                                          whatsappAssessmentHandoff: handoff,
                                        },
                                      });
                                    }}
                                  >
                                    <Activity className="h-3.5 w-3.5 mr-1" /> Usar na avaliação
                                  </Button>
                                )}
                              </div>
                            ) : mediaSrc && isAudio ? (
                              <audio src={mediaSrc} controls className="max-w-full mb-1" onError={() => handleMediaError(msg)} />
                            ) : mediaSrc && isMedia ? (
                              <a href={mediaSrc} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-xs underline mb-1"><Download className="h-3 w-3" />Baixar arquivo</a>
                            ) : isMedia && !mediaSrc ? (
                              <div className={cn("mb-1 rounded-xl border border-dashed px-3 py-2 text-xs text-muted-foreground", whatsappDark.mediaPlaceholder)}>
                                {failedMediaFetches[msg.id] ? "Mídia indisponível no provedor" : "Carregando mídia..."}
                              </div>
                            ) : null}
                            {mediaSrc && isMedia && (
                              <WhatsAppMediaActions
                                src={mediaSrc}
                                fileName={mediaFileName(msg, selectedChat ? getContactName(selectedChat) : null)}
                                mime={msg.media_type}
                              />
                            )}
                            <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{msg.content}</p>
                            <p
                              data-testid={`whatsapp-message-meta-${msg.source === "outgoing" ? "outgoing" : "incoming"}`}
                              className={cn("mt-1.5 flex items-center justify-end gap-1 text-[10px] font-mono-data", msg.source === "outgoing" ? "text-primary-foreground/70 dark:text-[#cfe9e4]" : "text-muted-foreground")}
                            >
                              <span>{formatMessageTimestamp(messageDateValue)}</span>
                              {msg.edited_at && <span aria-label="Mensagem editada">• editada</span>}
                              {msg.source === "outgoing" && (
                                <span
                                  aria-label={`Status: ${msg.status || "enviada"}`}
                                  title={msg.status === "read" ? "Lida" : msg.status === "delivered" ? "Entregue" : msg.status === "failed" ? "Falhou" : "Aceita pelo provedor"}
                                  className={cn(msg.status === "failed" && "text-red-200")}
                                >
                                  {msg.status === "read" ? "✓✓" : msg.status === "delivered" ? "✓✓" : msg.status === "failed" ? "!" : "✓"}
                                </span>
                              )}
                            </p>
                            </div>
                          </div>
                        </div>
                        </div>
                      );
                    })}
                    <div ref={messagesEndRef} />
                  </div>
                  )}
                </ScrollArea>

                {editingMessage && (
                  <div className={cn("border-t px-3 pt-2", whatsappDark.border, whatsappDark.composer)}>
                    <div className="flex items-center gap-2 rounded-2xl border-l-4 border-amber-500 bg-amber-50 p-2 dark:bg-amber-500/10">
                      <div className="min-w-0 flex-1">
                        <p className="text-[10px] font-semibold text-amber-800 dark:text-amber-200">Editando mensagem</p>
                        <p className="truncate text-xs text-amber-700 dark:text-amber-300">Salve em até 15 minutos após o envio.</p>
                      </div>
                      <button
                        onClick={cancelMessageEdit}
                        disabled={editingSaving}
                        className="rounded-full p-1 text-amber-700 transition-colors hover:bg-amber-100 disabled:opacity-50"
                        title="Cancelar edição"
                        aria-label="Cancelar edição"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
                {replyingTo && !editingMessage && (
                  <div className={cn("border-t px-3 pt-2", whatsappDark.border, whatsappDark.composer)}>
                    <div className="flex items-center gap-2 rounded-2xl border-l-4 border-primary bg-sky-50 p-2 dark:bg-[#111b21]">
                      <div className="flex-1 min-w-0">
                        <p className="text-[10px] font-semibold text-primary">
                          {replyingTo.source === "outgoing" ? "Você" : getContactName(selectedChat!)}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">
                          {replyingTo.content || (replyingTo.media_type ? "📎 Mídia" : "Mensagem")}
                        </p>
                      </div>
                      <button onClick={() => setReplyingTo(null)} className={cn("rounded-full p-0.5 text-muted-foreground transition-colors", whatsappDark.iconButton)}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
                {loginDraftRef.current && <div role="status" className="p-2 text-xs">Rascunho de acesso protegido. Trocar o destino descarta este acesso. <Button type="button" variant="ghost" size="sm" onClick={invalidateLoginDraft}>Descartar acesso</Button></div>}
                {eventSequenceReview}
                <div data-testid="whatsapp-composer" className={cn("border-t p-2 sm:p-3", whatsappDark.border, whatsappDark.composer, activeEventDraft && "hidden", !embedded && "pr-20 sm:pr-24 min-[1780px]:pr-3")}>
                  <label className="mb-2 flex w-fit min-w-0 items-center gap-2 text-xs text-muted-foreground">
                    <Switch checked={signMessages} onCheckedChange={setSignMessages} disabled={sending || sendingAttachment || isRecording || bulkSending || Boolean(editingMessage) || !user?.id || !effectiveCompanyId} aria-label="Assinar mensagens" />
                    <span>Assinar mensagens</span>
                  </label>
                  {!editingMessage && templateAttachments.length > 0 && (
                    <div className="mb-2 flex max-h-28 flex-col gap-1 overflow-y-auto" aria-label="Anexos da mensagem rápida">
                      {templateAttachments.map((attachment) => (
                        <div key={attachment.path} className="flex min-w-0 items-center gap-2 rounded-md border border-border px-2 py-1 text-xs">
                          <Paperclip className="h-3.5 w-3.5 shrink-0" />
                          <span className="min-w-0 flex-1 truncate">{attachment.name}</span>
                          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" title="Remover anexo" aria-label={`Remover ${attachment.name}`} disabled={sending} onClick={() => setTemplateAttachments((items) => items.filter((item) => item.path !== attachment.path))}>
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                  {pendingFocusFile && <div role="status">
                    Arquivo selecionado: {pendingFocusFile.name}
                    <Button disabled={featureValidation.refreshing || !!featureValidation.error} onClick={() => {
                      if (!hasSendAccess()) return;
                      const file = pendingFocusFile;
                      setPendingFocusFile(null);
                      void sendFileAttachment(file);
                    }}>Enviar arquivo selecionado</Button>
                    <Button onClick={() => setPendingFocusFile(null)}>Cancelar arquivo selecionado</Button>
                  </div>}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                  <input
                    ref={stickerInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={handleStickerUpload}
                  />
                  {selectedChat && <ScheduledMessagesStrip key={`scheduled-${selectedChat.id}`} chatId={selectedChat.id} refreshKey={scheduledRefreshKey} />}
                  {isRecording ? (
                    <div className="flex min-w-0 items-center gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 p-1.5">
                      <div className="flex min-w-0 flex-1 items-center gap-2 px-2">
                        <span className="h-3 w-3 rounded-full bg-destructive animate-pulse" />
                        <span className="truncate text-sm font-medium text-destructive">Gravando... {Math.floor(recordingTime / 60)}:{String(recordingTime % 60).padStart(2, "0")}</span>
                      </div>
                      <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" title="Cancelar" onClick={cancelRecording}>
                        <X className="h-4 w-4" />
                      </Button>
                      <Button size="icon" className="h-9 w-9 shrink-0 bg-destructive hover:bg-destructive/90" title="Parar e enviar" onClick={stopAndSendRecording}>
                        <Send className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : (
	                    <div className={cn("flex min-w-0 flex-col gap-1.5 rounded-2xl border p-1.5 shadow-sm sm:flex-row sm:items-end sm:gap-2", whatsappDark.border, whatsappDark.subtleCard)}>
                        <div className="flex min-w-0 items-center gap-1.5 sm:contents">
	                      <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 sm:h-9 sm:w-9" title="Enviar imagem ou arquivo" aria-label="Enviar imagem ou arquivo" onClick={() => fileInputRef.current?.click()} disabled={sending || sendingAttachment || Boolean(editingMessage)}>
	                        {sendingAttachment ? <Loader2 className="h-4 w-4 animate-spin" /> : <Image className="h-4 w-4" />}
	                      </Button>
	                      <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 sm:h-9 sm:w-9" title="Gravar áudio" aria-label="Gravar áudio" onClick={startRecording} disabled={sending || sendingAttachment || Boolean(editingMessage)}>
	                        <Mic className="h-4 w-4" />
	                      </Button>
	                      <EmojiPickerButton disabled={sending || sendingAttachment} onSelect={(emoji) => { if (!templateSendingRef.current) setNewMessage((value) => `${value}${emoji}`); }} />
	                      <StickerPickerButton
	                        disabled={sending || sendingAttachment || Boolean(editingMessage)}
	                        onSelect={(emoji) => void handleQuickSticker(emoji)}
	                        onUpload={() => stickerInputRef.current?.click()}
	                      />
	                      <Sheet
	                        open={quickMessagesOpen}
	                        onOpenChange={(open) => {
	                          // Rascunho de acesso (com senha) nunca pode virar mensagem rápida.
	                          if (open && loginDraftRef.current) { toast.error("Descarte o rascunho de acesso antes de usar mensagens rápidas."); return; }
	                          setQuickMessagesOpen(open);
	                        }}
	                      >
	                        <SheetTrigger asChild>
	                          <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 sm:h-9 sm:w-9" title="Mensagens rápidas" aria-label="Mensagens rápidas" disabled={sending || sendingAttachment || Boolean(editingMessage) || Boolean(loginDraftRef.current)}>
	                            <Zap className="h-4 w-4" />
	                          </Button>
	                        </SheetTrigger>
	                        <SheetContent side="right" className="flex h-dvh w-[min(100vw,30rem)] flex-col gap-3 p-4 sm:max-w-none" aria-describedby={undefined}>
	                          <SheetHeader>
	                            <SheetTitle className="flex items-center gap-2"><Zap className="h-4 w-4 text-primary" />Mensagens rápidas</SheetTitle>
	                          </SheetHeader>
	                          <div className="min-h-0 flex-1">
	                            {quickMessagesOpen && (
	                              <Suspense fallback={<div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin" aria-label="Carregando mensagens rápidas" /></div>}>
	                                <QuickMessagesManager embedded draftContent={loginDraftRef.current ? "" : newMessage} onUse={applyTemplate} onChanged={() => { void loadTemplates(); }} />
	                              </Suspense>
	                            )}
	                          </div>
	                        </SheetContent>
	                      </Sheet>
	                      {selectedChat.student_id && (
                        <Button variant="ghost" size="icon" className="hidden h-9 w-9 shrink-0 sm:inline-flex" title="Anexar último treino/avaliação" onClick={handleAttachLastEvaluation} disabled={sending || sendingAttachment || Boolean(editingMessage)}>
                          <Paperclip className="h-4 w-4" />
                        </Button>
                      )}
	                      {uploadProgress !== null && (
	                        <span className="ml-auto shrink-0 font-mono-data text-[11px] text-muted-foreground sm:ml-0" aria-live="polite">
	                          {uploadProgress}%
	                        </span>
	                      )}
                        </div>
	                      <div className="relative min-w-0 flex-1">
                        <Textarea
                          placeholder={editingMessage ? "Edite a mensagem..." : "Mensagem (/ para mensagens rápidas)"}
                          value={newMessage}
                          onChange={(e) => {
                            const val = e.target.value;
                            setNewMessage(val);
                            if (!editingMessage && val.startsWith("/")) {
                              setShowTemplates(true);
                              setTemplateFilter(val.slice(1).toLowerCase());
                            } else {
                              setShowTemplates(false);
                            }
                            // Auto-resize
                            e.target.style.height = "auto";
                            e.target.style.height = Math.min(e.target.scrollHeight, 200) + "px";
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey && !showTemplates) {
                              e.preventDefault();
                              if (editingMessage) void handleSaveMessageEdit();
                              else void handleSend();
                            }
                            if (e.key === "Escape") {
                              if (editingMessage) cancelMessageEdit();
                              else setShowTemplates(false);
                            }
                          }}
                          onPaste={handleComposerPaste}
                          disabled={sending || editingSaving}
	                          className="min-h-11 max-h-32 min-w-0 resize-none overflow-y-auto border-0 bg-transparent px-2 py-2 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 sm:min-h-10"
                          rows={1}
                        />
                        {showTemplates && !editingMessage && (
                          <div ref={templatePopoverRef} className="absolute bottom-full left-0 right-0 z-50 mb-1 max-h-60 overflow-y-auto rounded-2xl border border-border bg-popover shadow-lg">
                            {templates
                              .filter(t => !templateFilter || t.title.toLowerCase().includes(templateFilter) || (t.shortcut && t.shortcut.toLowerCase().includes(templateFilter)))
                              .map(t => {
                                return (
                                  <button
                                    key={t.id}
                                    disabled={sending || sendingAttachment}
                                    className="w-full text-left px-3 py-2 hover:bg-muted/50 transition-colors border-b border-border last:border-b-0"
                                    onClick={() => applyTemplate(t)}
                                  >
                                    <div className="flex items-center gap-2">
                                      <span className="text-sm font-medium text-foreground">{t.title}</span>
                                      {t.shortcut && <Badge variant="secondary" className="text-[10px]">/{t.shortcut}</Badge>}
                                    </div>
                                    <p className="text-xs text-muted-foreground truncate mt-0.5">{t.content}</p>
                                    {parseMessageTemplateAttachments(t.attachments).length > 0 && (
                                      <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><Paperclip className="h-3 w-3" />{parseMessageTemplateAttachments(t.attachments).length} anexo(s)</p>
                                    )}
                                  </button>
                                );
                              })}
                            {templates.filter(t => !templateFilter || t.title.toLowerCase().includes(templateFilter) || (t.shortcut && t.shortcut.toLowerCase().includes(templateFilter))).length === 0 && (
                              <p className="text-xs text-muted-foreground text-center py-3">Nenhum template encontrado</p>
                            )}
                          </div>
                        )}
                      </div>
                      {!editingMessage && selectedChat && (
                        <ScheduleMessageButton
                          key={`schedule-${selectedChat.id}`}
                          chat={selectedChat}
                          text={newMessage}
                          signMessages={signMessages}
                          disabled={sending || sendingAttachment || templateAttachments.length > 0 || Boolean(replyingTo) || Boolean(loginDraftRef.current) || Boolean(activeEventDraft)}
                          onScheduled={() => { setNewMessage(""); setScheduledRefreshKey((key) => key + 1); }}
                        />
                      )}
	                      <Button
                        onClick={editingMessage ? handleSaveMessageEdit : handleSend}
                        disabled={feedbackQuoteLoading || sending || sendingAttachment || editingSaving || (!newMessage.trim() && (Boolean(editingMessage) || templateAttachments.length === 0))}
                        size="icon"
	                        className="h-10 w-10 shrink-0 self-end sm:h-9 sm:w-9"
	                        title={editingMessage ? "Salvar edição" : "Enviar mensagem"}
                          aria-label={editingMessage ? "Salvar edição" : "Enviar mensagem"}
	                      >
                        {sending || editingSaving ? <Clock className="h-4 w-4 animate-pulse" /> : editingMessage ? <Pencil className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                      </Button>
                    </div>
                  )}
                </div>
	              </div>
            )}
          </div>

          {isConversationCollapsed && (
            <div className={cn("hidden w-12 shrink-0 flex-col items-center border-r py-2 md:flex", whatsappDark.border, whatsappDark.rail)}>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsConversationCollapsed(false)}
                title="Expandir área da conversa"
                aria-label="Expandir área da conversa"
              >
                <Maximize2 className="h-4 w-4" />
              </Button>
              <MessageSquare className="mt-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            </div>
          )}

          {/* Student Context Panel */}
          {selectedChat && !isContextCollapsed && (
            <div className={cn("hidden w-64 shrink-0 flex-col overflow-hidden border-l min-[1780px]:flex", whatsappDark.border, whatsappDark.mutedRail)}>
              <div className={cn("flex items-center gap-2 border-b p-3", whatsappDark.border, whatsappDark.header)}>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <User className="h-4 w-4" />
                  Contexto
                </h3>
                <Button
                  variant="ghost"
                  size="icon"
                  className="ml-auto shrink-0"
                  onClick={() => setIsContextCollapsed(true)}
                  title="Recolher contexto"
                  aria-label="Recolher contexto"
                >
                  <PanelRightClose className="h-4 w-4" />
                </Button>
              </div>
              <ScrollArea className="flex-1">
                {renderStudentContext()}
              </ScrollArea>
            </div>
          )}
          {selectedChat && isContextCollapsed && (
            <div className={cn("hidden w-12 shrink-0 flex-col items-center border-l py-2 min-[1780px]:flex", whatsappDark.border, whatsappDark.mutedRail)}>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsContextCollapsed(false)}
                title="Expandir contexto"
                aria-label="Expandir contexto"
              >
                <PanelRightOpen className="h-4 w-4" />
              </Button>
              <User className="mt-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
