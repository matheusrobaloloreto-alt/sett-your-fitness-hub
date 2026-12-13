import { BulkWorkoutWeekEditor } from '@/components/admin/BulkWorkoutWeekEditor';
import { editWorkoutWeek } from '@/lib/bulkWorkoutWeek';
import { resolveExerciseMedia, type ExerciseMediaInput } from "@/lib/exerciseMediaSource";
import { ExercisePreviewPlayer } from "@/components/admin/ExercisePreviewPlayer";
import { resolveWorkoutTarget, withWorkoutKeys, withoutWorkoutKeys } from "@/lib/workoutSelection";
import { useEffect, useState, useMemo, useRef, Fragment } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { ArrowLeft, Plus, Trash2, Search, Save, Play, ChevronUp, ChevronDown, BarChart3, Sparkles, MessageCircle, Loader2, AlertCircle, Dumbbell, PersonStanding, Clock, ClipboardList, GripVertical, Library, Copy } from "lucide-react";
import { useBnitoAssistant } from "@/components/BnitoFloatingAssistant";
import { BenitoSprite } from "@/components/BenitoSprite";
import { useAssistantName } from "@/hooks/useAssistantName";
import { BodyMap } from "@/components/body/BodyMap";
import { regionForLibraryGroup, normalizeGender, BODY_REGION_LABELS, type BodyRegionId } from "@/lib/bodyMap";
import { exerciseThumb, youtubeIdFromUrl, EXERCISE_CATEGORIES, normalizedExerciseCategories } from "@/lib/exerciseCover";
import { canonicalAnatomicalMuscleGroup } from "@/lib/anatomicalMuscleGroups";
import { Checkbox } from "@/components/ui/checkbox";
import { groupWorkoutExercises, WORKOUT_METHODS, GROUPING_METHODS, SINGLE_METHODS, isGroupingMethod, methodNeedsSeconds, type MethodId } from "@/lib/workoutMethods";
import { moveWorkoutOrderUnit, moveWorkoutOrderUnitByExerciseIndex } from "@/lib/workoutOrder";
import { normalizeSetType, sanitizeSetTypes, sanitizeWorkoutSetTypes } from "@/lib/setTypes";
import { MethodBadge } from "@/components/workout/MethodBadge";
import { AthleticClubStar } from "@/components/AthleticClubStar";
import { useMaster } from "@/contexts/MasterContext";
import { PreRegistrationDetails } from "@/components/admin/PreRegistrationDetails";
import { SaveWorkoutToLibraryDialog } from "@/components/admin/SaveWorkoutToLibraryDialog";
import { loadStudentPreRegistration, resolveStudioAnamnesis, updateStudentPreRegistration } from "@/lib/preRegistrationData";
import {
  copyWeeklyPrescriptionMetrics,
  defaultWeeklyTempoForUiVersion,
  ensureWeeklyPrescription,
  serializeWeeklyExercise,
  individualWeeklyUiVersionForLoadedWorkouts,
  individualWeeklyUiVersionForExercise,
  initializeNewWeeklyWorkoutDraft,
  INDIVIDUAL_WEEKLY_UI_VERSION,
  weeklySetTypesForSets,
  weeklyPrescriptionModeForLoadedWorkouts,
  type IndividualWeeklyUiVersion,
  type StoredWeeklyExercisePrescription,
  type WeeklyPrescriptionMode,
} from "@/lib/weeklyStrengthPeriodization";
import type { PreRegistrationData } from "@/lib/preRegistration";
import { saveCycleWorkoutRevision, WorkoutRevisionConflictError } from "@/lib/workoutRevision";
import { ensureWorkoutLibraryReferences } from "@/lib/workoutLibraryRecovery";
import {
  calculateWeeklyMuscleVolume,
  hasPlannedVolumeWeeks,
  workoutVolumeExerciseIds,
  workoutVolumeTargetConfig,
} from "@/lib/workoutVolume";
import { useExerciseVolumeTargets } from "@/hooks/useExerciseVolumeTargets";
import {
  buildWorkoutTemplateDraft,
  hasEditableWorkoutContent,
  visibleWorkoutLibraryExercises,
  validateWorkoutTemplateForDraft,
  type WorkoutTemplateDraftMode,
  type WorkoutTemplateDraftWorkout,
} from "@/lib/workoutTemplateDraft";
import {
  hasBlockingSaveIssue,
  isFilledReps,
  isFilledSets,
  missingSetsOrRepsIssues,
  issueFromPrescriptionValidationFailure,
  issuesFromPrescriptionValidation,
  type WorkoutSaveIssue,
  type WorkoutSaveRepair,
} from "@/lib/workoutSaveValidation";
import { cn } from "@/lib/utils";

interface Exercise {
  id: string;
  name: string;
  muscle_group: string;
  company_id?: string | null;
  is_global?: boolean | null;
  category: string | null;
  categories: string[] | null;
  body_regions: string[] | null;
  thumbnail_url?: string | null;
  youtube_video_id?: string | null;
  video_url: string | null;
  video_path: string | null;
  description: string | null;
}

interface WorkoutExercise {
  exercise_id: string;
  exercise_name: string;
  muscle_group: string;
  video_url: string | null;
  video_path: string | null;
  youtube_video_id?: string | null;
  group_id?: string | null;
  method?: string | null;
  method_seconds?: number | null;
  sets: string;
  reps: string;
  rest: string;
  notes: string;
  set_types?: string[];
  weekly_prescription?: StoredWeeklyExercisePrescription[];
  weekly_ui_version?: string;
  tempo?: string | null;
}

interface Workout {
  clientKey?: string;
  id?: string;
  updated_at?: string;
  day_of_week?: number | null;
  title: string;
  description: string;
  exercises: WorkoutExercise[];
}

interface WorkoutTemplatePickerItem {
  id: string;
  company_id: string;
  name: string;
  description: string | null;
  level: string | null;
  focus: string | null;
  workouts: unknown;
  updated_at: string;
}

interface BnitoSuggestion {
  priority?: string;
  type?: string;
  target?: string;
  issue?: string;
  recommendation?: string;
  rationale?: string;
}

interface BnitoResult {
  summary?: string;
  score?: number;
  risk_level?: string;
  answer?: string;
  suggestions?: BnitoSuggestion[];
  context_flags?: Array<{ source?: string; flag?: string; impact?: string }>;
  volume_review?: Array<{ muscle_group?: string; weekly_sets?: number; status?: string; note?: string }>;
  questions_to_professor?: string[];
  next_intent?: {
    type?: string;
    question_to_teacher?: string | null;
  };
}

interface BnitoResponse {
  result?: BnitoResult;
  error?: string;
  details?: string;
  model_tier?: string;
  context_loaded?: {
    has_cycle?: boolean;
    has_anamnese?: boolean;
    has_assessment?: boolean;
  };
}

interface MuscleGroup {
  id: string;
  name: string;
}

interface MuscleTarget {
  exercise_id: string;
  muscle_group_id: string;
  role: string;
  is_primary?: boolean | null;
  volume_percentage: number;
}

interface ValidationWarning {
  severity?: "info" | "warning" | "blocker";
  code?: string;
  message?: string;
  recommendation?: string;
  source?: string;
}

interface PrescriptionValidationResult {
  status?: "ok" | "warnings" | "blocked";
  blockers?: ValidationWarning[];
  warnings?: ValidationWarning[];
  library?: {
    missing?: string[];
    invalid?: string[];
    legacy?: string[];
  };
  volume_review?: Array<{ muscle_group?: string; weekly_sets?: number; status?: string; note?: string }>;
}

const WORKOUT_LABELS = ["A", "B", "C", "D", "E", "F", "G"];

type CycleInfo = {
  cycle_number: number;
  student_name: string;
  student_id: string;
  company_id: string;
  gender?: "male" | "female";
};

const mapWorkoutRows = (rows: any[]): Workout[] => sanitizeWorkoutSetTypes(rows.map((workout) => ({
  id: workout.id,
  updated_at: workout.updated_at,
  day_of_week: workout.day_of_week,
  title: workout.title,
  description: workout.description || "",
  exercises: (workout.exercises as WorkoutExercise[]) || [],
})));

const updateWeeklyBlock = (
  exercise: WorkoutExercise,
  startWeek: number,
  field: "sets" | "reps" | "rest_seconds" | "tempo" | "instruction",
  value: string,
  uiVersion: IndividualWeeklyUiVersion,
) => ensureWeeklyPrescription(exercise, uiVersion).map((item) => {
  if (item.week !== startWeek) return item;
  if (field === "sets") {
    // Clearing the field keeps it empty (0) instead of forcing 1 set; the save gate blocks it.
    const parsed = Number.parseInt(value, 10);
    const sets = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    return {
      ...item,
      sets,
      set_types: uiVersion === INDIVIDUAL_WEEKLY_UI_VERSION
        ? (sets > 0 ? weeklySetTypesForSets(item.set_types, sets) : [])
        : item.set_types,
    };
  }
  if (field === "rest_seconds") return { ...item, rest_seconds: Math.max(0, Number.parseInt(value, 10) || 0) };
  if (field === "tempo") return { ...item, tempo: value.trim() || defaultWeeklyTempoForUiVersion(uiVersion) };
  return { ...item, [field]: value };
});

const updateWeeklyMethod = (
  exercise: WorkoutExercise,
  startWeek: number,
  method: MethodId | null,
  uiVersion: IndividualWeeklyUiVersion,
) => (
  ensureWeeklyPrescription(exercise, uiVersion).map((item) => {
    if (item.week !== startWeek) return item;
    return {
      ...item,
      method,
      group_id: method && isGroupingMethod(method) ? item.group_id : null,
      method_seconds: method && methodNeedsSeconds(method) ? (item.method_seconds || 3) : null,
    };
  })
);

const updateWeeklySetTypes = (
  exercise: WorkoutExercise,
  startWeek: number,
  setTypes: string[],
  uiVersion: IndividualWeeklyUiVersion,
) => ensureWeeklyPrescription(exercise, uiVersion).map((item) => item.week === startWeek
  ? { ...item, set_types: weeklySetTypesForSets(setTypes, item.sets) }
  : item);

function SetTypesEditor({
  sets,
  currentTypes,
  disabled,
  label = "Tipos de séries",
  onChange,
}: {
  sets: number;
  currentTypes?: string[];
  disabled?: boolean;
  label?: string;
  onChange: (setTypes: string[]) => void;
}) {
  if (!(sets > 0)) return null;
  const normalizedTypes = weeklySetTypesForSets(currentTypes, sets);
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground font-sans">{label}</Label>
      <div className="flex flex-wrap gap-1.5">
        {normalizedTypes.map((type, index) => {
          const normalizedType = normalizeSetType(type);
          const config: Record<string, { label: string; color: string }> = {
            warmup: { label: "W", color: "bg-yellow-400/20 text-yellow-400 border-yellow-400/40" },
            normal: { label: `${index + 1}`, color: "bg-muted text-foreground border-border" },
            failure: { label: "F", color: "bg-red-400/20 text-red-400 border-red-400/40" },
          };
          const appearance = config[normalizedType] || config.normal;
          return (
            <Select
              key={index}
              value={normalizedType}
              disabled={disabled}
              onValueChange={(value) => {
                const nextTypes = [...normalizedTypes];
                nextTypes[index] = normalizeSetType(value);
                onChange(nextTypes);
              }}
            >
              <SelectTrigger className={`h-7 w-10 justify-center border px-0 text-xs font-bold ${appearance.color}`}>
                <span>{appearance.label}</span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="warmup">W — Aquecimento</SelectItem>
                <SelectItem value="normal">Normal</SelectItem>
                <SelectItem value="failure">F — Falha</SelectItem>
              </SelectContent>
            </Select>
          );
        })}
      </div>
    </div>
  );
}

function WeeklyPrescriptionCopyMenu({
  sourceWeek,
  disabled,
  onCopy,
}: {
  sourceWeek: number;
  disabled?: boolean;
  onCopy: (targetWeeks: number[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [selectedWeeks, setSelectedWeeks] = useState<number[]>([]);
  const availableWeeks = [1, 2, 3, 4, 5, 6].filter((week) => week !== sourceWeek);
  const selectedLabel = selectedWeeks.length > 0 ? selectedWeeks.join(" e ") : "outra semana";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-8 text-xs" disabled={disabled}>
          <Copy className="mr-1.5 h-3.5 w-3.5" />Copiar para {selectedLabel}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-3 p-3">
        <div>
          <p className="text-sm font-medium text-foreground">Copiar métricas da semana {sourceWeek}</p>
          <p className="text-xs text-muted-foreground">Selecione uma ou mais semanas de destino.</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {availableWeeks.map((week) => (
            <label key={week} className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-2 py-2 text-xs">
              <Checkbox
                checked={selectedWeeks.includes(week)}
                onCheckedChange={(checked) => setSelectedWeeks((current) => checked
                  ? [...current, week].sort((a, b) => a - b)
                  : current.filter((item) => item !== week))}
              />
              Semana {week}
            </label>
          ))}
        </div>
        <Button
          type="button"
          size="sm"
          className="w-full"
          disabled={selectedWeeks.length === 0}
          onClick={() => {
            onCopy(selectedWeeks);
            setSelectedWeeks([]);
            setOpen(false);
          }}
        >
          Aplicar cópia
        </Button>
      </PopoverContent>
    </Popover>
  );
}

const workoutRevisionPayload = (
  draft: Workout[],
  weeklyPrescriptionMode: WeeklyPrescriptionMode,
  weeklyUiVersion: IndividualWeeklyUiVersion,
) => sanitizeWorkoutSetTypes(draft).map((workout, workoutIndex) => ({
  title: workout.title || `Treino ${WORKOUT_LABELS[workoutIndex] || workoutIndex + 1}`,
  description: workout.description || null,
  day_of_week: workout.day_of_week ?? workoutIndex + 1,
  exercises: workout.exercises.map((exercise) => serializeWeeklyExercise(
    exercise, weeklyPrescriptionMode, weeklyUiVersion,
  )),
}));

const workoutRevisionRows = (draft: Workout[]) => draft
  .filter((workout): workout is Workout & { id: string; updated_at: string } => Boolean(workout.id && workout.updated_at))
  .map((workout) => ({ id: workout.id, updated_at: workout.updated_at }));

const workoutsWithSavedRows = (
  draft: Workout[],
  saved: { workoutIds: string[]; workoutRows: Array<{ id: string; updated_at: string }> },
) => draft.map((workout, index) => ({
  ...workout,
  id: saved.workoutRows[index]?.id || saved.workoutIds[index],
  updated_at: saved.workoutRows[index]?.updated_at || undefined,
}));


const SUPABASE_PAGE_SIZE = 1000;

async function fetchAllPages<T>(queryFactory: () => any, pageSize = SUPABASE_PAGE_SIZE): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await queryFactory().range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...((data || []) as T[]));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

const workoutExerciseCount = (workout: Workout) => workout.exercises?.length || 0;

const workoutConflictLine = (workout: Workout, index: number) => {
  const label = workout.title || `Treino ${WORKOUT_LABELS[index] || index + 1}`;
  const exerciseCount = workoutExerciseCount(workout);
  return `${label}: ${exerciseCount} exercício${exerciseCount === 1 ? "" : "s"}`;
};

const useMuscleGroups = () => {
  const [groups, setGroups] = useState<MuscleGroup[]>([]);
  useEffect(() => {
    const load = async () => {
      const { data } = await (supabase as any).from("muscle_groups").select("id, name").order("name");
      setGroups((data as MuscleGroup[]) || []);
    };
    load();
  }, []);
  return groups;
};

export default function WorkoutBuilder() {
  const { cycleId } = useParams<{ cycleId: string }>();
  const [searchParams] = useSearchParams();
  const returnTo = searchParams.get("returnTo") || "/admin/students";
  const navigate = useNavigate();
  const { user, companyId: authCompanyId, role } = useAuth();
  const { viewingCompany, isViewingCompany } = useMaster();
  const { toast } = useToast();
  const assistantName = useAssistantName();
  const { setPageContext: setBnitoPageContext } = useBnitoAssistant();
  const muscleGroupsList = useMuscleGroups();
  const MUSCLE_GROUP_NAMES = muscleGroupsList.map(g => g.name);
  // Modo BIBLIOTECA DE TREINOS: ?tpl=<id> edita um template em vez de um ciclo de aluno.
  const tplId = searchParams.get("tpl");
  const isTemplate = !!tplId;
  const effectiveCompanyId = role === "master" ? (isViewingCompany ? viewingCompany?.id ?? null : null) : authCompanyId ?? null;
  const saveScopeKey = JSON.stringify([cycleId, tplId, effectiveCompanyId, user?.id, role]);
  const saveScopeRef = useRef({ key: saveScopeKey, version: 0, mounted: true });
  const saveInFlightRef = useRef<symbol | null>(null);
  if (saveScopeRef.current.key !== saveScopeKey) {
    saveScopeRef.current = { key: saveScopeKey, version: saveScopeRef.current.version + 1, mounted: true };
    saveInFlightRef.current = null;
  }
  useEffect(() => {
    saveScopeRef.current.mounted = true;
    return () => { saveScopeRef.current.mounted = false; saveScopeRef.current.version++; };
  }, []);
  const captureSaveScope = () => {
    const { key, version } = saveScopeRef.current;
    return () => saveScopeRef.current.mounted && saveScopeRef.current.key === key && saveScopeRef.current.version === version;
  };
  const [templateName, setTemplateName] = useState("");
  const [loadedTemplateCompanyId, setLoadedTemplateCompanyId] = useState<string | null>(null);
  const [librarySaveOpen, setLibrarySaveOpen] = useState(false);
  const [librarySaveIndex, setLibrarySaveIndex] = useState<number | undefined>();
  useEffect(() => { setLibrarySaveOpen(false); }, [cycleId, tplId, effectiveCompanyId]);

  const [workouts, setWorkoutState] = useState<Workout[]>([]);
  const workoutsRef = useRef(workouts);
  const setWorkouts = (next: Workout[] | ((prev: Workout[]) => Workout[])) => {
    const value = withWorkoutKeys(typeof next === "function" ? next(workoutsRef.current) : next);
    workoutsRef.current = value;
    setWorkoutState(value);
  };
  const [workoutRevisionSnapshot, setWorkoutRevisionSnapshot] = useState<Array<{ id: string; updated_at: string }>>([]);
  const trustedLegacyExerciseIdsRef = useRef<Set<string>>(new Set());
  const [weeklyPrescriptionMode, setWeeklyPrescriptionMode] = useState<WeeklyPrescriptionMode>("weekly");
  const [weeklyUiVersion, setWeeklyUiVersion] = useState<IndividualWeeklyUiVersion>(INDIVIDUAL_WEEKLY_UI_VERSION);
  const [activeTab, setActiveTab] = useState("");
  const [editingWeekStart, setEditingWeekStart] = useState(1);
  const [saving, setSaving] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryExercises, setLibraryExercises] = useState<Exercise[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [templatePickerLoading, setTemplatePickerLoading] = useState(false);
  const [workoutTemplates, setWorkoutTemplates] = useState<WorkoutTemplatePickerItem[]>([]);
  const [templateSearch, setTemplateSearch] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [pendingTemplate, setPendingTemplate] = useState<WorkoutTemplatePickerItem | null>(null);
  const [applyingTemplateId, setApplyingTemplateId] = useState<string | null>(null);
  const templateApplyInFlightRef = useRef<string | null>(null);
  const [libSearch, setLibSearch] = useState("");
  const [libGroup, setLibGroup] = useState("all");
  const [libCats, setLibCats] = useState<string[]>([]);
  const [bodyRegions, setBodyRegions] = useState<BodyRegionId[]>([]);
  const [showBoneco, setShowBoneco] = useState(false);
  const toggleInArray = <T,>(arr: T[], v: T): T[] => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  // Capas resolvidas sob demanda (exercícios antigos sem youtube_video_id): id -> youtube id
  const [covers, setCovers] = useState<Record<string, string>>({});
  const coverRequested = useRef<Set<string>>(new Set());

  // Métodos avançados (bi-set/tri-set/circuito/drop-set…): seleção por "wIdx-exIdx".
  const [methodSel, setMethodSel] = useState<Record<string, boolean>>({});
  const [dragWorkoutUnit, setDragWorkoutUnit] = useState<{ wIdx: number; unitIndex: number } | null>(null);
  const [dropWorkoutUnit, setDropWorkoutUnit] = useState<{ wIdx: number; unitIndex: number } | null>(null);
  const dragWorkoutPointerRef = useRef<{ wIdx: number; unitIndex: number; targetIndex: number | null } | null>(null);
  const selKey = (wIdx: number, exIdx: number) => `${wIdx}-${exIdx}`;
  const toggleMethodSel = (wIdx: number, exIdx: number) => {
    if (saving) return;
    setMethodSel((s) => ({ ...s, [selKey(wIdx, exIdx)]: !s[selKey(wIdx, exIdx)] }));
  };
  const clearMethodSel = (wIdx: number) => {
    if (saving) return;
    setMethodSel((s) => { const n = { ...s }; Object.keys(n).forEach((k) => { if (k.startsWith(`${wIdx}-`)) delete n[k]; }); return n; });
  };

  const applyMethod = (wIdx: number, method: MethodId) => {
    if (saving) return;
    const meta = WORKOUT_METHODS[method];
    // Técnicas com sustentação (isometria, pico de contração/alongamento) pedem o tempo em segundos.
    let methodSeconds: number | null = null;
    if (methodNeedsSeconds(method)) {
      const input = window.prompt(`Quantos segundos de sustentação no ${meta.label.toLowerCase()}?`, "3");
      if (input === null) return; // cancelado
      methodSeconds = Math.max(1, Math.min(600, parseInt(input) || 3));
    }
    setWorkouts((prev) => prev.map((w, i) => {
      if (i !== wIdx) return w;
      const sel = w.exercises.map((_, k) => k).filter((k) => methodSel[selKey(wIdx, k)]);
      if (sel.length === 0) return w;
      if (meta.grouping) {
        if (sel.length < meta.minItems) return w;
        const gid = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `g${sel.join("")}${w.exercises[sel[0]].exercise_id}`;
        const picked = sel.map((k) => ({ ...w.exercises[k], group_id: gid, method, method_seconds: null }));
        const out: WorkoutExercise[] = []; let inserted = false;
        w.exercises.forEach((e, k) => {
          if (sel.includes(k)) { if (!inserted) { out.push(...picked); inserted = true; } }
          else out.push(e);
        });
        return { ...w, exercises: out };
      }
      return { ...w, exercises: w.exercises.map((e, k) => sel.includes(k) ? { ...e, method, group_id: null, method_seconds: methodSeconds } : e) };
    }));
    clearMethodSel(wIdx);
    // P7 — doutrina método×fase: técnicas intensas rendem mais na intensificação/choque, não na base.
    const INTENSITY = new Set<MethodId>(["dropset", "restpause", "cluster", "giantset"]);
    if (INTENSITY.has(method)) {
      toast({ title: `${meta.label} aplicado`, description: "Técnica intensa: rende mais nas semanas de intensificação/choque (evite na base). O aluno verá a explicação no marcador do exercício." });
    }
  };

  const ungroupBlock = (wIdx: number, idxs: number[]) => {
    if (saving) return;
    setWorkouts((prev) => prev.map((w, i) => i !== wIdx ? w : ({ ...w, exercises: w.exercises.map((e, k) => idxs.includes(k) ? { ...e, group_id: null, method: null, method_seconds: null } : e) })));
  };
  const [videoModal, setVideoModal] = useState<{ input: ExerciseMediaInput; resolve: () => Promise<string> } | null>(null);
  const [cycleInfo, setCycleInfo] = useState<CycleInfo | null>(null);
  const libraryHandoff = searchParams.get("library") === "1";
  const [loadedLibraryHandoffScope, setLoadedLibraryHandoffScope] = useState<string | null>(null);
  const openedLibraryHandoff = useRef<string | null>(null);
  useEffect(() => {
    if (!libraryHandoff || isTemplate || !cycleId || !cycleInfo || cycleInfo.company_id !== effectiveCompanyId
      || loadedLibraryHandoffScope !== saveScopeKey || openedLibraryHandoff.current === saveScopeKey) return;
    openedLibraryHandoff.current = saveScopeKey;
    setPendingTemplate(null);
    setTemplatePickerOpen(true);
  }, [cycleId, cycleInfo, effectiveCompanyId, isTemplate, libraryHandoff, loadedLibraryHandoffScope, saveScopeKey]);
  const [preRegistration, setPreRegistration] = useState<PreRegistrationData | null>(null);
  const [preRegistrationLoadError, setPreRegistrationLoadError] = useState(false);
  const [preRegistrationLoading, setPreRegistrationLoading] = useState(false);
  const [bnitoLoading, setBnitoLoading] = useState<"review" | null>(null);
  const [bnitoResponse, setBnitoResponse] = useState<BnitoResponse | null>(null);
  const [validationResult, setValidationResult] = useState<PrescriptionValidationResult | null>(null);
  const [saveIssues, setSaveIssues] = useState<WorkoutSaveIssue[]>([]);
  const [saveRepairs, setSaveRepairs] = useState<WorkoutSaveRepair[]>([]);
  const [notifyingStudent, setNotifyingStudent] = useState(false);
  const [revisionConflict, setRevisionConflict] = useState<{ draft: Workout[]; latest: Workout[] } | null>(null);
  useEffect(() => {
    setSaving(false);
    setValidationResult(null);
    setSaveIssues([]);
    setSaveRepairs([]);
    setRevisionConflict(null);
  }, [saveScopeKey]);

  // Muscle targets for all exercises in library (cached)
  const [muscleTargets, setMuscleTargets] = useState<MuscleTarget[]>([]);
  const selectedTemplate = useMemo(
    () => workoutTemplates.find((template) => template.id === selectedTemplateId) || null,
    [selectedTemplateId, workoutTemplates],
  );
  const templateCompanyId = cycleInfo?.company_id || loadedTemplateCompanyId || effectiveCompanyId || null;
  const libraryExportWorkouts = useMemo(() => {
    const newWeeklyDraft = weeklyPrescriptionMode === "weekly" && workoutRevisionSnapshot.length === 0
      && (!isTemplate || tplId === "new");
    if (!newWeeklyDraft) return withoutWorkoutKeys(workouts);
    return workoutRevisionPayload(workouts, weeklyPrescriptionMode, weeklyUiVersion)
      .map((payload, index) => ({ ...withoutWorkoutKeys(workouts)[index], ...payload }));
  }, [workouts, weeklyPrescriptionMode, weeklyUiVersion, workoutRevisionSnapshot, isTemplate, tplId]);
  const visibleTemplateLibraryExercises = useMemo(
    () => visibleWorkoutLibraryExercises(libraryExercises, templateCompanyId),
    [libraryExercises, templateCompanyId],
  );
  const visibleExerciseIds = useMemo(
    () => new Set(visibleTemplateLibraryExercises.map((exercise) => exercise.id)),
    [visibleTemplateLibraryExercises],
  );
  const selectedTemplateIssues = useMemo(
    () => selectedTemplate
      ? validateWorkoutTemplateForDraft({
        template: selectedTemplate,
        currentCompanyId: templateCompanyId,
        visibleExerciseIds,
        libraryExercises: visibleTemplateLibraryExercises,
        allowUnregisteredExercises: true,
      })
      : [],
    [selectedTemplate, templateCompanyId, visibleExerciseIds, visibleTemplateLibraryExercises],
  );
  const filteredWorkoutTemplates = useMemo(() => {
    const q = templateSearch.trim().toLowerCase();
    if (!q) return workoutTemplates;
    return workoutTemplates.filter((template) => [
      template.name,
      template.description || "",
      template.focus || "",
      template.level || "",
    ].join(" ").toLowerCase().includes(q));
  }, [templateSearch, workoutTemplates]);

  useEffect(() => {
    setWorkouts([]);
    setActiveTab("");
    setEditingWeekStart(1);
    setCycleInfo(null);
    if (isTemplate) {
      setWorkoutRevisionSnapshot([]);
      if (tplId && tplId !== "new") loadTemplate(tplId);
      else {
        setLoadedTemplateCompanyId(null);
        setWeeklyPrescriptionMode("weekly");
        setWeeklyUiVersion(INDIVIDUAL_WEEKLY_UI_VERSION);
        setWorkouts([{ title: "Treino A", description: "", exercises: [] }]);
        setActiveTab(workoutsRef.current[0]?.clientKey || "");
      }
    } else if (cycleId && effectiveCompanyId) {
      const isCurrent = captureSaveScope();
      void loadCycleInfo().then(async (info) => {
        if (!info || !isCurrent()) return;
        const loaded = await loadExisting();
        if (loaded && isCurrent()) setLoadedLibraryHandoffScope(saveScopeKey);
      });
    }
    loadLibrary();
    if (isTemplate) void loadMuscleTargets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cycleId, tplId, effectiveCompanyId, user?.id]);

  useEffect(() => {
    if (templatePickerOpen) void loadWorkoutTemplates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templatePickerOpen, templateCompanyId]);

  const loadTemplate = async (id: string) => {
    const isCurrent = captureSaveScope();
    const { data } = await (supabase as any).from("workout_templates").select("name, company_id, workouts").eq("id", id).maybeSingle();
    if (!isCurrent()) return;
    if (data) {
      setTemplateName(data.name || "");
      setLoadedTemplateCompanyId(data.company_id || null);
      if (!isCurrent()) return;
      const ws: Workout[] = Array.isArray(data.workouts) ? data.workouts : [];
      const normalized = ws.length ? sanitizeWorkoutSetTypes(ws) : [{ title: "Treino A", description: "", exercises: [] }];
      setWorkoutRevisionSnapshot([]);
      setWeeklyPrescriptionMode(weeklyPrescriptionModeForLoadedWorkouts(normalized));
      setWeeklyUiVersion(individualWeeklyUiVersionForLoadedWorkouts(normalized) || INDIVIDUAL_WEEKLY_UI_VERSION);
      setWorkouts(normalized);
      setActiveTab(workoutsRef.current[0]?.clientKey || "");
    }
  };

  const saveTemplate = async () => {
    const isCurrent = captureSaveScope();
    const name = (templateName || "").trim();
    if (!name) { toast({ title: "Dê um nome ao treino da biblioteca", variant: "destructive" }); return; }
    if (workouts.some((w) => !w.title)) { toast({ title: "Preencha o título de todos os treinos", variant: "destructive" }); return; }
    if (blockMissingSetsOrReps()) return;
    if (!templateCompanyId || !user?.id || tplId === "new") {
      toast({ title: "Selecione uma empresa e use Salvar na biblioteca", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const resolvedDraft = await ensureWorkoutLibraryReferences(supabase, {
        workouts, companyId: templateCompanyId, expectedUserId: user.id, isCurrent,
      });
      if (!isCurrent()) return;
      if (hasBlockingSaveIssue(resolvedDraft.issues)) {
        setSaveIssues(resolvedDraft.issues);
        toast({
          title: "Treino da biblioteca não salvo",
          description: resolvedDraft.issues.find((issue) => issue.severity === "blocker")?.message,
          variant: "destructive",
        });
        return;
      }
      if (resolvedDraft.repairs.length > 0 || resolvedDraft.createdCount > 0) setWorkouts(resolvedDraft.workouts as Workout[]);
      const templateWorkouts = workoutRevisionPayload(resolvedDraft.workouts as Workout[], weeklyPrescriptionMode, weeklyUiVersion);
      const { data, error } = await (supabase as any).from("workout_templates")
        .update({ name, workouts: templateWorkouts as any, updated_at: new Date().toISOString() })
        .eq("id", tplId).eq("company_id", templateCompanyId).select("id, company_id").maybeSingle();
      if (!isCurrent()) return;
      if (error) { toast({ title: "Erro ao salvar", description: error.message, variant: "destructive" }); return; }
      if (data?.id !== tplId || data?.company_id !== templateCompanyId) throw new Error("Não foi possível confirmar o salvamento na biblioteca.");
      toast({ title: "Treino salvo na biblioteca!" });
      const prefix = window.location.pathname.split("/").filter(Boolean)[0] || "admin";
      navigate(`/${prefix}/biblioteca?tab=treinos`);
    } catch (error) {
      if (isCurrent()) toast({ title: "Treino da biblioteca não salvo", description: error instanceof Error ? error.message : "Tente novamente.", variant: "destructive" });
    } finally {
      if (isCurrent()) setSaving(false);
    }
  };

  const saveAsTemplate = (workoutIndex?: number) => {
    setLibrarySaveIndex(workoutIndex);
    setLibrarySaveOpen(true);
  };

  const resolveCycleInfo = async (): Promise<CycleInfo> => {
    if (!cycleId || !effectiveCompanyId) throw new Error("Ciclo ou empresa indisponível para carregar o treino.");
    const isCurrent = captureSaveScope();

    const { data, error: cycleError } = await supabase
      .from("training_cycles")
      .select("cycle_number, enrollment_id, company_id, status")
      .eq("id", cycleId!)
      .maybeSingle();
    if (cycleError) throw cycleError;
    if (!data) throw new Error("Ciclo de treino nao encontrado.");
    if (data.company_id && data.company_id !== effectiveCompanyId) throw new Error("Ciclo fora da empresa selecionada.");
    if (data.status === "superseded") throw new Error("Este ciclo foi substituido por uma prescricao mais recente.");

    const { data: enrollment, error: enrollmentError } = await supabase
      .from("enrollments")
      .select("student_id, company_id")
      .eq("id", data.enrollment_id)
      .maybeSingle();
    if (enrollmentError) throw enrollmentError;
    if (!enrollment?.student_id) throw new Error("Matricula do ciclo nao encontrada.");

    const companyId = data.company_id || enrollment.company_id;
    if (companyId !== effectiveCompanyId || enrollment.company_id !== effectiveCompanyId) {
      throw new Error("Ciclo e matrícula precisam pertencer à empresa selecionada.");
    }

    const { data: student } = await supabase
      .from("students")
      .select("full_name, gender")
      .eq("id", enrollment.student_id)
      .maybeSingle();

    const info: CycleInfo = {
      cycle_number: data.cycle_number,
      student_name: student?.full_name || "Aluno",
      student_id: enrollment.student_id,
      company_id: companyId,
      gender: normalizeGender((student as any)?.gender) ?? "male",
    };
    if (isCurrent()) setCycleInfo(info);
    return info;
  };

  const loadCycleInfo = async () => {
    const isCurrent = captureSaveScope();
    setPreRegistrationLoading(true);
    setPreRegistrationLoadError(false);
    setPreRegistration(null);
    try {
      const info = await resolveCycleInfo();
      if (!isCurrent()) return null;
      void Promise.resolve()
        .then(() => loadStudentPreRegistration({ studentId: info.student_id, companyId: info.company_id, includeIntercycle: true }))
        .then(data => { if (isCurrent()) setPreRegistration(data); })
        .catch(() => { if (isCurrent()) setPreRegistrationLoadError(true); })
        .finally(() => { if (isCurrent()) setPreRegistrationLoading(false); });
      return info;
    } catch (error) {
      if (isCurrent()) {
        console.warn("Não foi possível carregar contexto do ciclo", error);
        setPreRegistration(null);
        setPreRegistrationLoading(false);
      }
      return null;
    }
  };

  const fetchExistingWorkouts = async (): Promise<Workout[]> => {
    const { data, error } = await supabase
      .from("workouts")
      .select("*")
      .eq("cycle_id", cycleId!)
      .is("superseded_at", null)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });
    if (error) throw error;
    return data?.length ? mapWorkoutRows(data) : [{ title: "Treino A", description: "", exercises: [] }];
  };

  const rememberPersistedExerciseIds = (persistedWorkouts: Workout[]) => {
    trustedLegacyExerciseIdsRef.current = new Set(
      persistedWorkouts.flatMap((workout) => workout.exercises)
        .map((exercise) => exercise.exercise_id?.trim())
        .filter((exerciseId): exerciseId is string => Boolean(exerciseId)),
    );
  };

  const loadExisting = async () => {
    try {
      const isCurrent = captureSaveScope();
      const loaded = await fetchExistingWorkouts();
      if (!isCurrent()) return;
      rememberPersistedExerciseIds(loaded);
      setWeeklyPrescriptionMode(weeklyPrescriptionModeForLoadedWorkouts(loaded));
      setWeeklyUiVersion(individualWeeklyUiVersionForLoadedWorkouts(loaded) || INDIVIDUAL_WEEKLY_UI_VERSION);
      setWorkouts(loaded);
      setActiveTab(workoutsRef.current[0]?.clientKey || "");
      setWorkoutRevisionSnapshot(workoutRevisionRows(loaded));
      return true;
    } catch (error) {
      toast({
        title: "Erro ao carregar treino",
        description: error instanceof Error ? error.message : "Não foi possível carregar a versão atual.",
        variant: "destructive",
      });
    }
  };

  const loadLibrary = async () => {
    const isCurrent = captureSaveScope();
    setLibraryLoading(true);
    setLibraryError(false);
    try {
    const data = await fetchAllPages<Exercise>(() => supabase
      .from("exercise_library")
      .select("id, company_id, is_global, name, muscle_group, category, categories, body_regions, video_url, video_path, description, thumbnail_url, youtube_video_id")
      .order("muscle_group")
      .order("name")
      .order("id"));
    if (!isCurrent()) return;
    setLibraryExercises(((data || []) as unknown as Exercise[]).map((exercise) => ({
      ...exercise,
      body_regions: exercise.body_regions ?? null,
      youtube_video_id: exercise.youtube_video_id ?? null,
    })));
    } catch {
      if (isCurrent()) { setLibraryError(true); setLibraryExercises([]); }
    } finally {
      if (isCurrent()) setLibraryLoading(false);
    }
  };

  const loadMuscleTargets = async () => {
    const isCurrent = captureSaveScope();
    const data = await fetchAllPages<MuscleTarget>(() => (supabase as any)
      .from("exercise_muscle_targets")
      .select("exercise_id, muscle_group_id, role, is_primary, volume_percentage")
      .order("exercise_id")
      .order("muscle_group_id"));
    if (isCurrent()) setMuscleTargets((data as MuscleTarget[]) || []);
  };

  const loadWorkoutTemplates = async () => {
    setTemplatePickerLoading(true);
    try {
      if (!templateCompanyId) {
        setWorkoutTemplates([]);
        setSelectedTemplateId(null);
        return;
      }

      const query = (supabase as any)
        .from("workout_templates")
        .select("id, company_id, name, description, level, focus, workouts, updated_at")
        .eq("company_id", templateCompanyId)
        .order("updated_at", { ascending: false })
        .limit(200);
      const [{ data, error }] = await Promise.all([query, loadLibrary()]);
      if (error) throw error;
      const templates = (data || []) as WorkoutTemplatePickerItem[];
      setWorkoutTemplates(templates);
      setSelectedTemplateId((current) => current && templates.some((template) => template.id === current)
        ? current
        : templates[0]?.id || null);
    } catch (error) {
      toast({
        title: "Não foi possível carregar a biblioteca de treinos",
        description: error instanceof Error ? error.message : "Tente novamente.",
        variant: "destructive",
      });
      setWorkoutTemplates([]);
      setSelectedTemplateId(null);
    } finally {
      setTemplatePickerLoading(false);
    }
  };

  const templateWorkoutCount = (template: WorkoutTemplatePickerItem) =>
    Array.isArray(template.workouts) ? template.workouts.length : 0;

  const templateExerciseCount = (template: WorkoutTemplatePickerItem) =>
    Array.isArray(template.workouts)
      ? template.workouts.reduce((total, workout) => (
        total + (Array.isArray((workout as { exercises?: unknown }).exercises)
          ? ((workout as { exercises?: unknown[] }).exercises || []).length
          : 0)
      ), 0)
      : 0;

  const applyWorkoutTemplateDraft = (template: WorkoutTemplatePickerItem, mode: WorkoutTemplateDraftMode) => {
    if (saving || templateApplyInFlightRef.current === template.id) return;
    templateApplyInFlightRef.current = template.id;
    setApplyingTemplateId(template.id);
    try {
      const result = buildWorkoutTemplateDraft({
        template,
        existingWorkouts: workouts as unknown as WorkoutTemplateDraftWorkout[],
        mode,
        currentCompanyId: templateCompanyId,
        visibleExerciseIds,
        libraryExercises: visibleTemplateLibraryExercises,
        allowUnregisteredExercises: true,
      });
      if (!result.ok) {
        const issue = result.issues[0];
        toast({
          title: "Treino da biblioteca bloqueado",
          description: issue?.message || "Revise o template antes de usar.",
          variant: "destructive",
        });
        return;
      }

      const insertedStart = mode === "replace" ? 0 : workouts.length;
      const nextWorkouts = initializeNewWeeklyWorkoutDraft(result.workouts as unknown as Workout[], insertedStart);
      setWeeklyPrescriptionMode(weeklyPrescriptionModeForLoadedWorkouts(nextWorkouts));
      setWeeklyUiVersion(individualWeeklyUiVersionForLoadedWorkouts(nextWorkouts) || INDIVIDUAL_WEEKLY_UI_VERSION);
      setWorkouts(nextWorkouts);
      setActiveTab(workoutsRef.current[insertedStart]?.clientKey || "");
      setPendingTemplate(null);
      setTemplatePickerOpen(false);
      toast({
        title: mode === "append" ? "Treino adicionado ao rascunho" : "Treino carregado como rascunho",
        description: "Revise e personalize. Nada foi persistido; só salva ao clicar em Salvar Tudo.",
      });
    } finally {
      setApplyingTemplateId(null);
      window.setTimeout(() => {
        if (templateApplyInFlightRef.current === template.id) templateApplyInFlightRef.current = null;
      }, 0);
    }
  };

  const requestWorkoutTemplateDraft = (mode: WorkoutTemplateDraftMode = "replace") => {
    if (saving || !selectedTemplate) return;
    if (selectedTemplateIssues.length > 0) {
      const issue = selectedTemplateIssues[0];
      toast({
        title: "Treino da biblioteca bloqueado",
        description: issue?.message || "Revise o template antes de usar.",
        variant: "destructive",
      });
      return;
    }
    if (mode === "replace" && hasEditableWorkoutContent(workouts as unknown as WorkoutTemplateDraftWorkout[])) {
      setPendingTemplate(selectedTemplate);
      return;
    }
    applyWorkoutTemplateDraft(selectedTemplate, mode);
  };

  const addWorkout = () => {
    if (saving) return;
    const nextLabel = WORKOUT_LABELS[workouts.length] || `Treino ${workouts.length + 1}`;
    setWorkouts(prev => [...prev, { title: `Treino ${nextLabel}`, description: "", exercises: [] }]);
    setActiveTab(workoutsRef.current.at(-1)?.clientKey || "");
  };

  const removeWorkout = (idx: number) => {
    if (saving || !workoutsRef.current[idx]) return;
    const newWorkouts = workouts.filter((_, i) => i !== idx);
    if (newWorkouts.length === 0) {
      newWorkouts.push({ title: "Treino A", description: "", exercises: [] });
    }
    setWorkouts(newWorkouts);
    if (!newWorkouts.some(w => w.clientKey === activeTab)) setActiveTab("");
    toast({ title: "Treino removido" });
  };

  const updateWorkout = (idx: number, field: keyof Workout, value: any) => {
    if (saving) return;
    setWorkouts(prev => prev.map((w, i) => i === idx ? { ...w, [field]: value } : w));
  };

  const addExercise = (ex: Exercise) => {
    if (saving) return;
    const target = resolveWorkoutTarget(workoutsRef.current, activeTab);
    if (!target || workoutsRef.current[target.index].exercises.some(e => e.exercise_id === ex.id)) return;
    const idx = target.index;
    setWorkouts(prev => prev.map((w, i) => {
      if (i !== idx) return w;
      return {
        ...w,
        exercises: [...w.exercises, {
          exercise_id: ex.id,
          exercise_name: ex.name,
          muscle_group: ex.muscle_group,
          video_url: ex.video_url,
          video_path: ex.video_path,
          youtube_video_id: ex.youtube_video_id ?? null,
          sets: "",
          reps: "",
          rest: "60s",
          notes: "",
          weekly_prescription: [],
          ...(weeklyPrescriptionMode === "weekly" ? { weekly_ui_version: weeklyUiVersion } : {}),
        }],
      };
    }));
    // Mantém a biblioteca aberta para adicionar vários — só fecha em "Ver treino completo".
    toast({ title: "Adicionado ao treino", description: ex.name });
  };

  const removeExercise = (workoutIdx: number, exIdx: number) => {
    if (saving) return;
    setWorkouts(prev => prev.map((w, i) => {
      if (i !== workoutIdx) return w;
      return { ...w, exercises: w.exercises.filter((_, j) => j !== exIdx) };
    }));
  };

  const updateExercise = (workoutIdx: number, exIdx: number, field: keyof WorkoutExercise, value: any) => {
    if (saving) return;
    setWorkouts(prev => prev.map((w, i) => {
      if (i !== workoutIdx) return w;
      return {
        ...w,
        exercises: w.exercises.map((ex, j) => j === exIdx ? { ...ex, [field]: value } : ex),
      };
    }));
  };

  const moveExercise = (workoutIdx: number, exIdx: number, direction: "up" | "down") => {
    if (saving) return;
    setWorkouts(prev => prev.map((w, i) => {
      if (i !== workoutIdx) return w;
      return { ...w, exercises: moveWorkoutOrderUnitByExerciseIndex(w.exercises, exIdx, direction) };
    }));
  };

  const moveExerciseUnitTo = (workoutIdx: number, fromUnitIndex: number, toUnitIndex: number) => {
    if (saving) return;
    setWorkouts(prev => prev.map((w, i) => {
      if (i !== workoutIdx) return w;
      return { ...w, exercises: moveWorkoutOrderUnit(w.exercises, fromUnitIndex, toUnitIndex) };
    }));
  };

  const resetWorkoutDrag = () => {
    dragWorkoutPointerRef.current = null;
    setDragWorkoutUnit(null);
    setDropWorkoutUnit(null);
  };

  const scrollWorkoutDragViewport = (clientY: number) => {
    const margin = 72;
    const maxStep = 24;
    if (clientY < margin) window.scrollBy(0, -maxStep);
    if (window.innerHeight - clientY < margin) window.scrollBy(0, maxStep);
  };

  const workoutDropTargetFromPoint = (clientX: number, clientY: number) => {
    const element = document.elementFromPoint(clientX, clientY)?.closest("[data-workout-builder-drop-index]") as HTMLElement | null;
    if (!element) return null;
    return {
      wIdx: Number(element.dataset.workoutIndex),
      unitIndex: Number(element.dataset.workoutBuilderDropIndex),
    };
  };

  const handleWorkoutPointerMove = (event: any, wIdx: number) => {
    if (saving) return resetWorkoutDrag();
    const drag = dragWorkoutPointerRef.current;
    if (!drag || drag.wIdx !== wIdx) return;
    scrollWorkoutDragViewport(event.clientY);
    const target = workoutDropTargetFromPoint(event.clientX, event.clientY);
    if (!target || target.wIdx !== wIdx || Number.isNaN(target.unitIndex)) return;
    drag.targetIndex = target.unitIndex;
    setDropWorkoutUnit({ wIdx, unitIndex: target.unitIndex });
  };

  const handleWorkoutPointerUp = () => {
    if (saving) return resetWorkoutDrag();
    const drag = dragWorkoutPointerRef.current;
    if (!drag) return resetWorkoutDrag();
    if (drag.targetIndex !== null) moveExerciseUnitTo(drag.wIdx, drag.unitIndex, drag.targetIndex);
    resetWorkoutDrag();
  };

  const focusSaveIssue = (issue: WorkoutSaveIssue, openLibrary = true) => {
    const workoutIndex = issue.workoutIndex ?? 0;
    setActiveTab(workoutsRef.current[workoutIndex]?.clientKey || "");
    // Missing sets/reps are fixed in the exercise card itself, not by swapping the exercise.
    const goesToExercise = issue.code === "missing_sets_or_reps";
    if (goesToExercise && issue.week) setEditingWeekStart(issue.week);
    openLibrary = openLibrary && !goesToExercise;
    if (openLibrary && issue.exerciseName) {
      setLibSearch(issue.exerciseName);
      setLibraryOpen(true);
    } else {
      setLibraryOpen(false);
    }
    window.setTimeout(() => {
      const selector = openLibrary || goesToExercise
        ? issue.exerciseIndex !== undefined
          ? `[data-workout-exercise-anchor="${workoutIndex}-${issue.exerciseIndex}"]`
          : `[data-workout-title-anchor="${workoutIndex}"]`
        : `[data-testid="workout-save-gate-panel"]`;
      document.querySelector(selector)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 120);
  };

  const handleSaveAll = async () => {
    if (saveInFlightRef.current) return;
    const token = Symbol("workout-save");
    saveInFlightRef.current = token;
    try { await saveAllDraft(); } finally {
      if (saveInFlightRef.current === token) saveInFlightRef.current = null;
    }
  };

  const blockMissingSetsOrReps = () => {
    const issues = missingSetsOrRepsIssues(workouts, (exercise) => {
      const version = individualWeeklyUiVersionForExercise(exercise as WorkoutExercise, weeklyPrescriptionMode);
      return version ? ensureWeeklyPrescription(exercise as WorkoutExercise, version) : null;
    });
    if (issues.length === 0) return false;
    setSaveIssues(issues);
    setSaveRepairs([]);
    const first = issues[0];
    toast({
      title: "Faltam séries ou repetições",
      description: issues.length > 1 ? `${first.message} E mais ${issues.length - 1} exercício(s).` : first.message,
      variant: "destructive",
    });
    focusSaveIssue(first);
    return true;
  };

  const saveAllDraft = async () => {
    const isCurrent = captureSaveScope();
    if (isTemplate) { await saveTemplate(); return; }
    const hasEmpty = workouts.some(w => !w.title);
    if (hasEmpty) {
      toast({ title: "Preencha o título de todos os treinos", variant: "destructive" });
      return;
    }
    if (blockMissingSetsOrReps()) return;
    setSaving(true);
    setValidationResult(null);
    setSaveIssues([]);
    setSaveRepairs([]);

    let saveContext: CycleInfo;
    try {
      saveContext = await resolveCycleInfo();
      if (!isCurrent()) return;
    } catch (error) {
      if (!isCurrent()) return;
      const message = error instanceof Error ? error.message : "Nao foi possivel carregar o contexto do ciclo.";
      toast({ title: "Erro ao preparar salvamento", description: message, variant: "destructive" });
      setSaving(false);
      return;
    }

    let resolvedDraft;
    try {
      resolvedDraft = await ensureWorkoutLibraryReferences(supabase, {
        workouts, companyId: saveContext.company_id, expectedUserId: user?.id, isCurrent,
      });
      if (!isCurrent()) return;
    } catch (error) {
      if (isCurrent()) {
        toast({ title: "Não foi possível preparar os exercícios", description: error instanceof Error ? error.message : "Seu rascunho continua aberto. Tente novamente.", variant: "destructive" });
        setSaving(false);
      }
      return;
    }
    setSaveIssues(resolvedDraft.issues);
    if (resolvedDraft.repairs.length > 0 || resolvedDraft.createdCount > 0) {
      setWorkouts(resolvedDraft.workouts as Workout[]);
      setSaveRepairs(resolvedDraft.repairs);
      toast({
        title: resolvedDraft.createdCount > 0 ? "Exercícios cadastrados automaticamente" : "Referências antigas corrigidas",
        description: resolvedDraft.createdCount > 0
          ? `${resolvedDraft.createdCount} exercício(s) foram incluídos na biblioteca da empresa.`
          : `${resolvedDraft.repairs.length} exercício(s) foram religados à biblioteca antes de validar.`,
      });
    }
    if (hasBlockingSaveIssue(resolvedDraft.issues)) {
      setSaveIssues(resolvedDraft.issues);
      setSaving(false);
      toast({
        title: `${assistantName} bloqueou o salvamento`,
        description: resolvedDraft.issues.find((issue) => issue.severity === "blocker")?.message
          || "Abra os pontos críticos na tela para corrigir antes de salvar.",
        variant: "destructive",
      });
      focusSaveIssue(resolvedDraft.issues.find((issue) => issue.severity === "blocker") || resolvedDraft.issues[0], false);
      return;
    }

    const draftWorkouts = resolvedDraft.workouts as Workout[];
    const validation = await validateBeforeSave(saveContext, draftWorkouts);
    if (!isCurrent()) return;
    if (!validation) {
      setSaving(false);
      return;
    }
    const validationIssues = issuesFromPrescriptionValidation(validation);
    if (hasBlockingSaveIssue(validationIssues)) {
      setSaveIssues(validationIssues);
      setSaving(false);
      toast({
        title: `${assistantName} bloqueou o salvamento`,
        description: "Os pontos críticos estão listados no painel de salvamento.",
        variant: "destructive",
      });
      focusSaveIssue(validationIssues[0]);
      return;
    }

    try {
      const saved = await saveCycleWorkoutRevision(supabase as any, {
        cycleId: cycleId!,
        expectedRows: workoutRevisionSnapshot,
        workouts: workoutRevisionPayload(draftWorkouts, weeklyPrescriptionMode, weeklyUiVersion),
      });
      if (!isCurrent()) return;
      let confirmedWorkouts: Workout[] | null = null;
      try {
        confirmedWorkouts = await fetchExistingWorkouts();
      } catch (loadError) {
        console.warn("Treino salvo, mas a versão confirmada não foi recarregada", loadError);
      }
      const nextWorkouts = (confirmedWorkouts || workoutsWithSavedRows(draftWorkouts, saved)).map((w, i) => ({ ...w, clientKey: draftWorkouts[i]?.clientKey }));
      if (!isCurrent()) return;
      rememberPersistedExerciseIds(nextWorkouts);
      setSaveIssues([]);
      setSaveRepairs([]);
      setWorkouts(nextWorkouts);
      setWorkoutRevisionSnapshot(workoutRevisionRows(nextWorkouts));
      toast({
        title: "Todos os treinos salvos!",
        description: "A nova versão foi confirmada e já é a versão exibida ao aluno.",
      });
      navigate(returnTo);
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof WorkoutRevisionConflictError) {
        try {
          const latest = await fetchExistingWorkouts();
          if (!isCurrent()) return;
          setRevisionConflict({ draft: draftWorkouts, latest });
          return;
        } catch (loadError) {
          toast({
            title: "Não foi possível comparar as versões",
            description: loadError instanceof Error ? loadError.message : "Reabra o ciclo e tente novamente.",
            variant: "destructive",
          });
          return;
        }
      }
      toast({
        title: "Treino não salvo",
        description: error instanceof Error ? error.message : "Não foi possível confirmar a nova versão do treino.",
        variant: "destructive",
      });
    } finally {
      if (isCurrent()) setSaving(false);
    }
  };

  const handleResolveRevisionConflict = async (keepDraft: boolean) => {
    if (!revisionConflict || !cycleId || saveInFlightRef.current) return;
    const isCurrent = captureSaveScope();
    if (!keepDraft) {
      const selectedWorkoutId = workoutsRef.current.find(workout => workout.clientKey === activeTab)?.id;
      setWorkouts(revisionConflict.latest);
      rememberPersistedExerciseIds(revisionConflict.latest);
      setWeeklyPrescriptionMode(weeklyPrescriptionModeForLoadedWorkouts(revisionConflict.latest));
      setWeeklyUiVersion(individualWeeklyUiVersionForLoadedWorkouts(revisionConflict.latest) || INDIVIDUAL_WEEKLY_UI_VERSION);
      setWorkoutRevisionSnapshot(workoutRevisionRows(revisionConflict.latest));
      const selectedWorkout = (selectedWorkoutId ? workoutsRef.current.find(workout => workout.id === selectedWorkoutId) : undefined)
        ?? workoutsRef.current[0];
      setActiveTab(selectedWorkout?.clientKey ?? "");
      setRevisionConflict(null);
      toast({ title: "Versão mais recente carregada" });
      return;
    }

    const token = Symbol("workout-conflict-save");
    saveInFlightRef.current = token;
    setSaving(true);
    try {
      const context = await resolveCycleInfo();
      if (!isCurrent()) return;
      const recovered = await ensureWorkoutLibraryReferences(supabase, {
        workouts: revisionConflict.draft, companyId: context.company_id, expectedUserId: user?.id, isCurrent,
      });
      if (!isCurrent()) return;
      if (hasBlockingSaveIssue(recovered.issues)) throw new Error(recovered.issues.find((issue) => issue.severity === "blocker")?.message);
      const draft = recovered.workouts as Workout[];
      const saved = await saveCycleWorkoutRevision(supabase as any, {
        cycleId,
        expectedRows: workoutRevisionRows(revisionConflict.latest),
        workouts: workoutRevisionPayload(draft, weeklyPrescriptionMode, weeklyUiVersion),
      });
      if (!isCurrent()) return;
      let confirmedWorkouts: Workout[] | null = null;
      try {
        confirmedWorkouts = await fetchExistingWorkouts();
      } catch (loadError) {
        console.warn("Rascunho salvo, mas a versão confirmada não foi recarregada", loadError);
      }
      if (!isCurrent()) return;
      const nextWorkouts = (confirmedWorkouts || workoutsWithSavedRows(draft, saved)).map((w, i) => ({ ...w, clientKey: draft[i]?.clientKey }));
      rememberPersistedExerciseIds(nextWorkouts);
      setWorkouts(nextWorkouts);
      setWorkoutRevisionSnapshot(workoutRevisionRows(nextWorkouts));
      setRevisionConflict(null);
      toast({
        title: "Seu rascunho foi salvo como nova versão",
        description: "A versão anterior continua preservada no histórico.",
      });
      navigate(returnTo);
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof WorkoutRevisionConflictError) {
        try {
          const latest = await fetchExistingWorkouts();
          if (!isCurrent()) return;
          setRevisionConflict((current) => current ? { ...current, latest } : null);
        } catch (loadError) {
          toast({
            title: "Não foi possível comparar as versões",
            description: loadError instanceof Error ? loadError.message : "Seu rascunho continua aberto; tente novamente.",
            variant: "destructive",
          });
          return;
        }
        toast({
          title: "Uma versão ainda mais recente foi encontrada",
          description: "Revise novamente antes de substituir.",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: "Treino não salvo",
        description: error instanceof Error ? error.message : "Não foi possível confirmar a nova versão.",
        variant: "destructive",
      });
    } finally {
      if (saveInFlightRef.current === token) saveInFlightRef.current = null;
      if (isCurrent()) setSaving(false);
    }
  };

  const validateBeforeSave = async (
    context: CycleInfo | null = cycleInfo,
    draftWorkouts: Workout[] = workouts,
  ): Promise<PrescriptionValidationResult | null> => {
    const isCurrent = captureSaveScope();
    try {
      let objective = "manual";
      let fitnessLevel = "intermediario";
      let anamneseContext: any = null;
      let assessmentContext: any = null;

      if (context?.student_id) {
        const [anamnese, { data: assessment }] = await Promise.all([
          resolveStudioAnamnesis({ studentId: context.student_id, companyId: context.company_id }),
          supabase
            .from("functional_assessments")
            .select("nivel, assessment_json, report_text, created_at").eq("status", "completed")
            .eq("student_id", context.student_id)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);
        if (!isCurrent()) return null;
        anamneseContext = anamnese ?? null;
        assessmentContext = assessment?.assessment_json
          ? { assessment_json: assessment.assessment_json, report_text: assessment.report_text, nivel: assessment.nivel }
          : null;
        objective = (anamnese as any)?.objective || (anamnese as any)?.cardio_goal || "manual";
        const months = Number((anamnese as any)?.experience_months ?? 0);
        fitnessLevel = assessment?.nivel || (months > 0 && months < 6 ? "iniciante" : months >= 18 ? "avancado" : "intermediario");
      }

      const plan = {
        cycle_name: context ? `Ciclo ${context.cycle_number}` : "Treino manual",
        duration_weeks: 6,
        objective,
        workouts: draftWorkouts.map((workout, workoutIndex) => ({
          name: workout.title,
          description: workout.description,
          day_of_week: workout.day_of_week ?? workoutIndex + 1,
          exercises: workout.exercises.map((exercise, exerciseIndex) => {
            const exerciseVersion = individualWeeklyUiVersionForExercise(exercise, weeklyPrescriptionMode);
            const weeklyPrescription = exerciseVersion === INDIVIDUAL_WEEKLY_UI_VERSION
              ? ensureWeeklyPrescription(exercise, exerciseVersion)
              : undefined;
            const firstWeek = weeklyPrescription?.[0];
            return {
              phase: "forca_global",
              exercise_id: exercise.exercise_id,
              exercise_name: exercise.exercise_name,
              muscle_group: exercise.muscle_group,
              sets: firstWeek?.sets ?? (Number.parseInt(exercise.sets, 10) || 0),
              reps: firstWeek?.reps ?? exercise.reps,
              rest_seconds: firstWeek?.rest_seconds ?? (Number.parseInt(exercise.rest, 10) || 0),
              tempo: firstWeek?.tempo || exercise.tempo || "",
              exercise_order: exerciseIndex + 1,
              notes: firstWeek?.instruction ?? exercise.notes,
              set_types: firstWeek?.set_types || sanitizeSetTypes(exercise.set_types) || [],
              weekly_prescription: weeklyPrescription,
            };
          }),
        })),
      };
      const { data, error } = await supabase.functions.invoke<{ result?: PrescriptionValidationResult; error?: string }>("ai-validate-prescription", {
        body: {
          company_id: context?.company_id,
          student_id: context?.student_id,
          cycle_id: cycleId,
          objective,
          fitness_level: fitnessLevel,
          anamnese_context: anamneseContext,
          assessment_context: assessmentContext,
          block_number: 1,
          plan,
        },
      });
      if (!isCurrent()) return null;
      if (error || data?.error) throw new Error(data?.error || error?.message);
      const result = data?.result || { status: "ok", warnings: [], blockers: [] };
      setValidationResult(result);
      const warningsCount = (result.warnings || []).length;
      if (warningsCount > 0) {
        toast({
          title: "Validador encontrou avisos",
          description: `${warningsCount} ponto(s) para revisar antes/depois de salvar.`,
        });
      }
      return result;
    } catch (error) {
      if (!isCurrent()) return null;
      const message = error instanceof Error ? error.message : "Erro inesperado";
      const issue = issueFromPrescriptionValidationFailure(message);
      setSaveIssues((current) => [...current.filter((item) => item.code !== issue.code), issue]);
      toast({
        title: "Auditoria indisponível",
        description: "As verificações locais passaram e o salvamento continuará.",
      });
      return { status: "warnings", blockers: [], warnings: [issue] };
    }
  };

  const hasVolumeWeeks = weeklyPrescriptionMode === "weekly" || hasPlannedVolumeWeeks(workouts);
  const volumeWeekLabel = hasVolumeWeeks ? `Semana ${editingWeekStart}` : "Séries-base";
  const volumeExerciseIds = useMemo(() => workoutVolumeExerciseIds(workouts), [workouts]);
  const effectiveVolumeTargets = useExerciseVolumeTargets(isTemplate ? undefined : cycleInfo?.student_id, volumeExerciseIds);
  const volumeTargetConfig = useMemo(() => isTemplate
    ? { targets: muscleTargets, muscleGroups: muscleGroupsList }
    : workoutVolumeTargetConfig(effectiveVolumeTargets),
  [isTemplate, muscleTargets, muscleGroupsList, effectiveVolumeTargets]);
  const weeklyVolumeResult = useMemo(() => calculateWeeklyMuscleVolume({
    ...volumeTargetConfig,
    workouts,
    week: hasVolumeWeeks ? editingWeekStart : undefined,
  }), [volumeTargetConfig, workouts, hasVolumeWeeks, editingWeekStart]);
  const weeklyVolume = weeklyVolumeResult.volume;
  const uncoveredVolumeExercises = weeklyVolumeResult.uncoveredExerciseIds.length;

  const getVolumeColor = (sets: number) => {
    if (sets <= 10) return "bg-emerald-500";
    if (sets <= 16) return "bg-yellow-500";
    return "bg-red-500";
  };

  const filteredLib = useMemo(() => visibleTemplateLibraryExercises.filter((ex) => {
    const matchSearch = ex.name.toLowerCase().includes(libSearch.toLowerCase());
    const exCats = normalizedExerciseCategories(ex);
    const matchCategory = libCats.length === 0 || exCats.some((c) => libCats.includes(c));
    const matchGroup = libGroup === "all" || ex.muscle_group === libGroup;
    const exRegions = ex.body_regions || [];
    const legacyRegion = regionForLibraryGroup(ex.muscle_group);
    const matchRegion = bodyRegions.length === 0
      || exRegions.some((r) => bodyRegions.includes(r as BodyRegionId))
      || (legacyRegion ? bodyRegions.includes(legacyRegion) : false);
    return matchSearch && matchCategory && matchGroup && matchRegion;
  }), [visibleTemplateLibraryExercises, libSearch, libCats, libGroup, bodyRegions]);

  // Capa do exercício: thumbnail do YouTube (direto, ou resolvida sob demanda).
  const coverFor = (ex: Exercise): string | null => {
    const direct = exerciseThumb(ex);
    if (direct) return direct;
    const resolved = covers[ex.id];
    return resolved ? `https://i.ytimg.com/vi/${resolved}/hqdefault.jpg` : null;
  };

  useEffect(() => { setVideoModal(null); }, [saveScopeKey]);
  const openVideoForExercise = (input: ExerciseMediaInput) => {
    const isCurrent = captureSaveScope();
    setVideoModal({ input, resolve: () => resolveExerciseMedia(supabase, input, {
      storageOrigin: import.meta.env.VITE_SUPABASE_URL,
      userId: user?.id || "",
      isCurrent,
    }) });
  };
  const openPickerVideo = (ex: Exercise) => openVideoForExercise(ex);

  const hasVideo = (ex: WorkoutExercise) => !!(ex.video_path || ex.video_url || ex.youtube_video_id);

  const currentIdx = resolveWorkoutTarget(workouts, activeTab)?.index ?? -1;
  const currentWorkout = workouts[currentIdx];

  const floatingBnitoContext = useMemo(() => ({
    label: "rascunho atual da prescrição",
    source: "workout_builder_live_draft",
    studentId: cycleInfo?.student_id,
    context: "Considere o rascunho ainda não salvo, o volume semanal calculado e a aba de treino aberta.",
    workouts,
    volumeSummary: weeklyVolume,
    pageContext: {
      active_workout: currentWorkout?.title || null,
      active_workout_index: Number.isFinite(currentIdx) ? currentIdx : 0,
      cycle_number: cycleInfo?.cycle_number || null,
      has_unsaved_draft: true,
    },
  }), [cycleInfo?.cycle_number, cycleInfo?.student_id, currentIdx, currentWorkout?.title, weeklyVolume, workouts]);

  useEffect(() => {
    setBnitoPageContext(floatingBnitoContext);
    return () => setBnitoPageContext(null);
  }, [floatingBnitoContext, setBnitoPageContext]);

  const callBnito = async () => {
    setBnitoLoading("review");
    try {
      const { data, error } = await supabase.functions.invoke<BnitoResponse>("ai-bnito-coach", {
        body: {
          action: "review",
          cycle_id: isTemplate ? null : cycleId,
          company_id: effectiveCompanyId,
          workouts,
          volume_summary: weeklyVolume,
          question: "Audite tecnicamente este treino manual antes de salvar.",
          page_context: {
            active_workout: currentWorkout?.title,
            active_workout_index: currentIdx,
            cycle_info: cycleInfo,
          },
        },
      });

      if (error) throw new Error(error.message);
      if (!data) throw new Error(`O ${assistantName} não retornou dados.`);
      if (data.error) throw new Error(data.details || data.error);
      setBnitoResponse(data);
      toast({
        title: `${assistantName} auditou o treino`,
        description: data.context_loaded?.has_anamnese ? "Contexto da anamnese carregado" : "Resposta gerada com o contexto disponível",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erro inesperado";
      toast({ title: `Falha no ${assistantName}`, description: message, variant: "destructive" });
    } finally {
      setBnitoLoading(null);
    }
  };

  const bnitoResult = bnitoResponse?.result;
  const anatomicalBnitoVolumeReview = Array.isArray(bnitoResult?.volume_review)
    ? bnitoResult.volume_review.flatMap((item) => {
      const muscleGroup = canonicalAnatomicalMuscleGroup(item.muscle_group);
      return muscleGroup ? [{ ...item, muscle_group: muscleGroup }] : [];
    })
    : [];
  const shouldOfferStudentNotice = bnitoResult?.next_intent?.type === "notify_student_prescription_ready";
  const allValidationWarnings = [
    ...(validationResult?.blockers || []),
    ...(validationResult?.warnings || []),
  ];
  const validationWarningsBySource = allValidationWarnings.reduce<Record<string, ValidationWarning[]>>((acc, warning) => {
    const source = warning.source || "geral";
    acc[source] = acc[source] || [];
    acc[source].push(warning);
    return acc;
  }, {});
  const blockerSaveIssues = saveIssues.filter((issue) => issue.severity === "blocker");

  const notifyStudent = async (message?: string) => {
    if (!cycleInfo?.student_id || !cycleInfo.company_id) {
      toast({ title: "Aluno sem contexto de WhatsApp", variant: "destructive" });
      return;
    }
    setNotifyingStudent(true);
    try {
      const { data: chat, error: chatError } = await (supabase as any)
        .from("whatsapp_chats")
        .select("id, remote_jid")
        .eq("company_id", cycleInfo.company_id)
        .eq("student_id", cycleInfo.student_id)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle();
      if (chatError) throw new Error(chatError.message);
      if (!chat?.remote_jid) throw new Error("Aluno sem chat do WhatsApp vinculado.");
      const content = message || `Oi, ${cycleInfo.student_name}! Sua prescrição foi atualizada no app. Dá uma olhada e me chama se quiser tirar dúvida de execução.`;
      const { data, error } = await supabase.functions.invoke("whatsapp-manager", {
        body: {
          action: "send-message",
          companyId: cycleInfo.company_id,
          chatId: chat.id,
          remoteJid: chat.remote_jid,
          content,
        },
      });
      if (error || (data as any)?.error) throw new Error((data as any)?.details || (data as any)?.error || error?.message);
      toast({ title: "Aluno avisado", description: "Mensagem enviada pelo WhatsApp." });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Erro inesperado";
      toast({ title: "Falha ao avisar aluno", description: errorMessage, variant: "destructive" });
    } finally {
      setNotifyingStudent(false);
    }
  };

  return (
    <>
      <SaveWorkoutToLibraryDialog
        key={`${cycleId || ""}:${tplId || ""}`}
        open={librarySaveOpen}
        onOpenChange={setLibrarySaveOpen}
        workouts={libraryExportWorkouts}
        companyId={templateCompanyId === effectiveCompanyId ? templateCompanyId : null}
        defaultName={templateName || (cycleInfo ? `Plano — ${cycleInfo.student_name}` : "Novo plano")}
        createdBy={user?.id || null}
        initialWorkoutIndex={librarySaveIndex}
      />
      <div className="min-w-0 space-y-5 sm:space-y-6">
        {/* Header */}
        <div
          data-testid="workout-builder-header"
          className="grid min-w-0 w-full gap-3 xl:grid-cols-[minmax(15rem,1fr)_minmax(0,max-content)] xl:items-start"
        >
          <div className="flex min-w-0 items-start gap-2 sm:gap-4">
            <Button variant="ghost" size="icon" className="mt-0.5 shrink-0" onClick={() => navigate(returnTo)}>
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div className="min-w-0 flex-1">
              <h1 className="whitespace-nowrap text-[clamp(.875rem,3.8vw,1.375rem)] leading-tight text-primary">
                {isTemplate ? "TREINO DA BIBLIOTECA" : "PRESCRIÇÃO DE TREINO"}
              </h1>
              {isTemplate ? (
                <Input
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="Nome do treino (ex.: Full Body Iniciante A/B)"
                  className="mt-1 h-9 max-w-md bg-secondary border-border"
                />
              ) : cycleInfo && (
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 font-sans text-sm leading-snug text-muted-foreground sm:text-base">
                  <span className="min-w-0 break-words">{cycleInfo.student_name}</span>
                  <AthleticClubStar studentId={cycleInfo.student_id} companyId={cycleInfo.company_id} className="shrink-0" />
                  <span className="shrink-0">— Ciclo {cycleInfo.cycle_number}</span>
                </div>
              )}
            </div>
          </div>
          <div
            data-testid="workout-builder-header-actions"
            className="flex w-full min-w-0 gap-2 overflow-x-auto pb-1 [&>button]:shrink-0 xl:[justify-content:safe_end]"
          >
            {!isTemplate && cycleInfo && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="shrink-0">
                    <ClipboardList className="mr-2 h-4 w-4" />Pré-cadastro
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  sideOffset={8}
                  collisionPadding={8}
                  className="flex h-[min(78dvh,46rem)] w-[min(94vw,44rem)] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-3xl border-border bg-card p-0 shadow-xl"
                >
                  <div className="shrink-0 border-b border-border px-4 py-3">
                    <p className="font-display text-lg text-primary">Pré-cadastro de {cycleInfo.student_name}</p>
                    <p className="text-xs text-muted-foreground">Objetivos, rotina, dores e restrições usadas na prescrição.</p>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" tabIndex={0} aria-label="Anamnese completa do aluno">
                    <PreRegistrationDetails
                      data={preRegistration}
                      loading={preRegistrationLoading}
                      loadError={preRegistrationLoadError}
                      compact
                      className="p-4"
                      onSave={async (next) => {
                        const updated = await updateStudentPreRegistration(next);
                        setPreRegistration(updated);
                        return updated;
                      }}
                    />
                  </div>
                </PopoverContent>
              </Popover>
            )}
            {!isTemplate && (
              <Button
                variant="outline"
                size="sm"
                className="shrink-0"
                disabled={saving}
                onClick={() => {
                  setPendingTemplate(null);
                  setTemplatePickerOpen(true);
                }}
              >
                <Library className="h-4 w-4 mr-2" />
                Biblioteca de Treinos
              </Button>
            )}
            {!isTemplate && (
              <Button variant="outline" size="sm" className="shrink-0" onClick={() => saveAsTemplate()} disabled={saving || workouts.length === 0}>
                <Save className="h-4 w-4 mr-2" />Salvar na biblioteca
              </Button>
            )}
            <Button onClick={handleSaveAll} disabled={saving} size="sm" className="shrink-0">
              <Save className="h-4 w-4 mr-2" />
              {saving ? "Salvando..." : isTemplate ? "Salvar na Biblioteca" : "Salvar Tudo"}
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-4 lg:flex-row lg:gap-6">
          {/* Main content */}
          <div className="min-w-0 flex-1 space-y-4">
            {hasVolumeWeeks && (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <Label className="text-sm font-medium text-foreground">Semana da prescrição</Label>
                  <p className="text-xs text-muted-foreground">
                    {weeklyPrescriptionMode === "weekly"
                      ? "Edite cada semana separadamente. Você pode copiar as métricas de um exercício para várias semanas."
                      : "Selecione a semana para consultar o volume prescrito. Os campos de edição abaixo são da ficha-base."}
                  </p>
                </div>
                <Select value={String(editingWeekStart)} onValueChange={(value) => setEditingWeekStart(Number(value))}>
                  <SelectTrigger className="h-9 w-full bg-background sm:w-[180px]" aria-label="Semana da prescrição">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4, 5, 6].map((week) => <SelectItem key={week} value={String(week)}>Semana {week}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            {!resolveWorkoutTarget(workouts, activeTab) && <p role="status">Selecione um treino para editar ou adicionar exercícios.</p>}
            {/* Workout Tabs */}
            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <div className="flex items-center gap-2">
                <TabsList className="h-auto flex-1 justify-start overflow-x-auto overflow-y-hidden whitespace-nowrap pb-1 [-webkit-overflow-scrolling:touch]">
                  {workouts.map((w, idx) => (
                    <TabsTrigger key={w.clientKey} value={w.clientKey!} className="max-w-[12rem] shrink-0 truncate text-sm">
                      {w.title || `Treino ${WORKOUT_LABELS[idx] || idx + 1}`}
                    </TabsTrigger>
                  ))}
                </TabsList>
                {workouts.length < 7 && (
                  <Button variant="outline" size="sm" aria-label="Adicionar treino" className="shrink-0" onClick={addWorkout} disabled={saving}>
                    <Plus className="h-4 w-4" />
                  </Button>
                )}
              </div>

              {workouts.map((workout, wIdx) => (
                <TabsContent key={workout.clientKey} value={workout.clientKey!} className="space-y-4">
                  {/* Workout details */}
                  <Card className="bg-card border-border" data-workout-title-anchor={wIdx}>
                    <CardContent className="p-4 space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <Label className="font-sans">Título do Treino *</Label>
                          <Input
                            value={workout.title}
                            onChange={(e) => updateWorkout(wIdx, "title", e.target.value)}
                            placeholder="Ex: Treino A - Superior"
                            className="bg-secondary border-border"
                            disabled={saving}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label className="font-sans">Descrição</Label>
                          <Input
                            value={workout.description}
                            onChange={(e) => updateWorkout(wIdx, "description", e.target.value)}
                            placeholder="Observações gerais..."
                            className="bg-secondary border-border"
                            disabled={saving}
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                      <Button variant="outline" size="sm" onClick={() => saveAsTemplate(wIdx)} disabled={saving || workout.exercises.length === 0}>
                        <Library className="h-4 w-4 mr-1" />Salvar este treino na biblioteca
                      </Button>
                      {workouts.length > 1 && (
                        <Button variant="ghost" size="sm" className="text-destructive" onClick={() => removeWorkout(wIdx)} disabled={saving}>
                          <Trash2 className="h-4 w-4 mr-1" />Remover este treino
                        </Button>
                      )}
                      </div>
                    </CardContent>
                  </Card>

                  {/* Exercises list */}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-center gap-2">
                      <h2 className="break-words text-lg text-primary sm:text-xl">EXERCÍCIOS ({workout.exercises.length})</h2>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {weeklyPrescriptionMode === "weekly" && <BulkWorkoutWeekEditor
                        key={`${workout.clientKey}:${editingWeekStart}`}
                        week={editingWeekStart} title={workout.title}
                        disabled={saving || workout.exercises.length === 0 || workout.exercises.some(ex => !individualWeeklyUiVersionForExercise(ex, weeklyPrescriptionMode))}
                        onApply={patch => setWorkouts(previous => previous.map(current => current.clientKey === workout.clientKey
                          ? { ...current, exercises: editWorkoutWeek(current.exercises, editingWeekStart, patch) } : current))}
                      />}
                    <Button className="w-full sm:w-auto" onClick={() => setLibraryOpen(true)} disabled={saving}>
                      <Plus className="h-4 w-4 mr-2" />Adicionar
                    </Button>
                    </div>
                  </div>

                  {workout.exercises.length === 0 && (
                    <Card className="bg-card border-border border-dashed">
                      <CardContent className="p-8 text-center">
                        <p className="text-muted-foreground font-sans">Nenhum exercício adicionado</p>
                        <Button variant="outline" className="mt-4" onClick={() => setLibraryOpen(true)} disabled={saving}>
                          <Plus className="h-4 w-4 mr-2" />Buscar na Biblioteca
                        </Button>
                      </CardContent>
                    </Card>
                  )}

                  {/* Toolbar de métodos avançados (aparece com seleção) */}
                  {(() => {
                    const selN = workout.exercises.filter((_, k) => methodSel[selKey(wIdx, k)]).length;
                    if (selN === 0) return null;
                    return (
                      <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 p-2 sm:sticky sm:top-3 sm:z-10">
                        <span className="text-xs font-medium text-primary">{selN} selecionado(s) — agrupar:</span>
                        {GROUPING_METHODS.map((m) => (
                          <Button key={m} size="sm" variant="outline" className="h-7 text-xs" disabled={saving || selN < WORKOUT_METHODS[m].minItems} onClick={() => applyMethod(wIdx, m)}>
                            {WORKOUT_METHODS[m].label}
                          </Button>
                        ))}
                        <span className="mx-1 text-xs text-muted-foreground">técnica:</span>
                        {SINGLE_METHODS.map((m) => (
                          <Button key={m} size="sm" variant="outline" className="h-7 text-xs" onClick={() => applyMethod(wIdx, m)} disabled={saving}>
                            {WORKOUT_METHODS[m].label}
                          </Button>
                        ))}
                        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => clearMethodSel(wIdx)} disabled={saving}>Cancelar</Button>
                      </div>
                    );
                  })()}

                  <div className="space-y-3">
                    {(() => {
                      const groupedExercises = groupWorkoutExercises(workout.exercises);
                      const dropZone = (unitIndex: number) => (
                        <div
                          key={`drop-${wIdx}-${unitIndex}`}
                          data-workout-index={wIdx}
                          data-workout-builder-drop-index={unitIndex}
                          onDragOver={(event) => {
                            if (saving) return;
                            if (dragWorkoutUnit?.wIdx === wIdx) {
                              event.preventDefault();
                              event.dataTransfer.dropEffect = "move";
                              setDropWorkoutUnit({ wIdx, unitIndex });
                            }
                          }}
                          onDrop={(event) => {
                            if (saving) return;
                            event.preventDefault();
                            const source = dragWorkoutUnit;
                            resetWorkoutDrag();
                            if (!source || source.wIdx !== wIdx) return;
                            moveExerciseUnitTo(wIdx, source.unitIndex, unitIndex);
                          }}
                          className={`h-2 rounded-full transition-colors ${
                            dropWorkoutUnit?.wIdx === wIdx && dropWorkoutUnit.unitIndex === unitIndex
                              ? "bg-primary"
                              : "bg-transparent"
                          }`}
                          aria-hidden="true"
                        />
                      );
                      return (
                        <>
                          {dropZone(0)}
                          {groupedExercises.map((grp, unitIndex) => {
                      const cards = grp.items.map(({ ex, idx: exIdx }) => {
                      const exerciseVersion = individualWeeklyUiVersionForExercise(ex, weeklyPrescriptionMode);
                      const usesLatestWeeklyLayout = exerciseVersion === INDIVIDUAL_WEEKLY_UI_VERSION;
                      return (
                      <Card key={exIdx} className="bg-card border-border" data-workout-exercise-anchor={`${wIdx}-${exIdx}`}>
                        <CardContent className="p-3 sm:p-4">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                            <div className="flex items-center gap-3 sm:contents">
                              <div className="flex min-w-0 flex-1 items-center gap-1 rounded-md border border-border/70 bg-secondary/30 px-1.5 py-1 sm:min-w-0 sm:flex-none sm:flex-col sm:border-0 sm:bg-transparent sm:p-0 sm:pt-1">
                                {!grp.grouping && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 shrink-0 cursor-grab touch-none sm:h-6 sm:w-6"
                                    title="Arraste para mudar a ordem"
                                    aria-label="Arrastar exercício"
                                    aria-roledescription="alça de arrastar"
                                    data-workout-drag-handle="true"
                                    disabled={saving}
                                    onPointerDown={(event) => {
                                      if (saving) return;
                                      dragWorkoutPointerRef.current = { wIdx, unitIndex, targetIndex: unitIndex };
                                      setDragWorkoutUnit({ wIdx, unitIndex });
                                      setDropWorkoutUnit({ wIdx, unitIndex });
                                      event.currentTarget.setPointerCapture?.(event.pointerId);
                                    }}
                                    onKeyDown={(event) => {
                                      if (saving) return;
                                      if (event.key === "ArrowUp") {
                                        event.preventDefault();
                                        moveExerciseUnitTo(wIdx, unitIndex, unitIndex - 1);
                                      }
                                      if (event.key === "ArrowDown") {
                                        event.preventDefault();
                                        moveExerciseUnitTo(wIdx, unitIndex, unitIndex + 2);
                                      }
                                      if (event.key === "End") {
                                        event.preventDefault();
                                        moveExerciseUnitTo(wIdx, unitIndex, groupedExercises.length);
                                      }
                                      if (event.key === "Home") {
                                        event.preventDefault();
                                        moveExerciseUnitTo(wIdx, unitIndex, 0);
                                      }
                                    }}
                                  >
                                    <GripVertical className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                <Checkbox className="shrink-0 sm:mb-1" checked={!!methodSel[selKey(wIdx, exIdx)]} onCheckedChange={() => toggleMethodSel(wIdx, exIdx)} disabled={saving} />
                                <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 sm:h-6 sm:w-6" onClick={() => moveExercise(wIdx, exIdx, "up")} disabled={saving || exIdx === 0}>
                                  <ChevronUp className="h-3.5 w-3.5" />
                                </Button>
                                <span className="flex h-7 min-w-7 shrink-0 items-center justify-center rounded bg-background px-1 font-sans text-xs text-muted-foreground sm:h-auto sm:min-w-0 sm:bg-transparent sm:px-0">{exIdx + 1}</span>
                                <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 sm:h-6 sm:w-6" onClick={() => moveExercise(wIdx, exIdx, "down")} disabled={saving || exIdx === workout.exercises.length - 1}>
                                  <ChevronDown className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                              {/* Capa do exercício (vídeo) */}
                              {(() => {
                                const lib = libraryExercises.find((l) => l.id === ex.exercise_id);
                                const cover = lib ? coverFor(lib) : null;
                                return (
                                  <button
                                    type="button"
                                    onClick={() => (hasVideo(ex) ? openVideoForExercise(ex) : lib ? openPickerVideo(lib) : undefined)}
                                    className="relative h-12 w-16 shrink-0 overflow-hidden rounded-md border border-border bg-secondary sm:mt-1"
                                    aria-label="Ver vídeo"
                                  >
                                    {cover ? (
                                      <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" />
                                    ) : (
                                      <span className="flex h-full w-full items-center justify-center"><Dumbbell className="h-4 w-4 text-muted-foreground/50" /></span>
                                    )}
                                    <span className="absolute inset-0 flex items-center justify-center bg-black/15"><Play className="h-3.5 w-3.5 text-white" /></span>
                                  </button>
                                );
                              })()}
                            </div>
                            <div className="min-w-0 flex-1 space-y-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                  <p className="min-w-0 break-words font-sans font-medium text-foreground">{ex.exercise_name}</p>
                                  {ex.muscle_group && <Badge variant="outline" className="capitalize text-xs">{ex.muscle_group}</Badge>}
                                  {ex.method && !isGroupingMethod(ex.method) && (
                                    <MethodBadge method={ex.method} seconds={(ex as any).method_seconds} tone="amber" />
                                  )}
                                  {hasVideo(ex) && (
                                    <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={`Assistir ${ex.exercise_name}`} onClick={() => openVideoForExercise(ex)}>
                                      <Play className="h-3.5 w-3.5 text-primary" />
                                    </Button>
                                  )}
                                </div>
                                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => removeExercise(wIdx, exIdx)} disabled={saving}>
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>
                              </div>
                              {!usesLatestWeeklyLayout && (
                                <>
                                  <div className="grid grid-cols-2 gap-3 md:grid-cols-[minmax(4.5rem,0.7fr)_minmax(5.5rem,1fr)_minmax(5rem,0.8fr)_minmax(10rem,2fr)]">
                                    <div className="space-y-1">
                                      <Label className="text-xs text-muted-foreground font-sans">Séries</Label>
                                      <Input
                                        value={ex.sets}
                                        onChange={(e) => updateExercise(wIdx, exIdx, "sets", e.target.value)}
                                        aria-invalid={!isFilledSets(ex.sets)}
                                        className={cn("bg-secondary border-border h-8 text-sm", !isFilledSets(ex.sets) && "border-destructive")}
                                        disabled={saving}
                                      />
                                    </div>
                                    <div className="space-y-1">
                                      <Label className="text-xs text-muted-foreground font-sans">Repetições</Label>
                                      <Input
                                        value={ex.reps}
                                        onChange={(e) => updateExercise(wIdx, exIdx, "reps", e.target.value)}
                                        aria-invalid={!isFilledReps(ex.reps)}
                                        className={cn("bg-secondary border-border h-8 text-sm", !isFilledReps(ex.reps) && "border-destructive")}
                                        disabled={saving}
                                      />
                                    </div>
                                    <div className="space-y-1">
                                      <Label className="text-xs text-muted-foreground font-sans">Descanso</Label>
                                      <Input
                                        value={ex.rest}
                                        onChange={(e) => updateExercise(wIdx, exIdx, "rest", e.target.value)}
                                        className="bg-secondary border-border h-8 text-sm"
                                        placeholder="60s"
                                        disabled={saving}
                                      />
                                    </div>
                                    <div className="space-y-1">
                                      <Label className="text-xs text-muted-foreground font-sans">Observação</Label>
                                      <Textarea
                                        value={ex.notes}
                                        onChange={(e) => updateExercise(wIdx, exIdx, "notes", e.target.value)}
                                        className="bg-secondary border-border text-sm min-h-[60px]"
                                        rows={2}
                                        placeholder="Cadência 3-1-2"
                                        disabled={saving}
                                      />
                                    </div>
                                  </div>
                                  <SetTypesEditor
                                    sets={Number.parseInt(ex.sets, 10) || 0}
                                    currentTypes={ex.set_types}
                                    disabled={saving}
                                    label="Tipos de Série"
                                    onChange={(setTypes) => updateExercise(wIdx, exIdx, "set_types", setTypes)}
                                  />
                                </>
                              )}

                              {exerciseVersion && (() => {
                                const block = ensureWeeklyPrescription(ex, exerciseVersion).find((item) => item.week === editingWeekStart)!;
                                const updateBlock = (field: "sets" | "reps" | "rest_seconds" | "tempo" | "instruction", value: string) => {
                                  updateExercise(wIdx, exIdx, "weekly_prescription", updateWeeklyBlock(ex, editingWeekStart, field, value, exerciseVersion));
                                };
                                return (
                                  <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/[0.03] p-3">
                                    <div className="flex items-center justify-between gap-2">
                                      <Label className="text-xs font-semibold text-primary">Semana {editingWeekStart}</Label>
                                      <WeeklyPrescriptionCopyMenu
                                        sourceWeek={editingWeekStart}
                                        disabled={saving}
                                        onCopy={(targetWeeks) => updateExercise(
                                          wIdx,
                                          exIdx,
                                          "weekly_prescription",
                                          copyWeeklyPrescriptionMetrics(ensureWeeklyPrescription(ex, exerciseVersion), editingWeekStart, targetWeeks),
                                        )}
                                      />
                                    </div>
                                    <div className={usesLatestWeeklyLayout
                                      ? "grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-7"
                                      : "grid grid-cols-2 gap-2 lg:grid-cols-[0.7fr_1fr_0.8fr_1.2fr_2fr]"}
                                    >
                                      <div className="space-y-1">
                                        <Label className="text-[11px] text-muted-foreground">Séries</Label>
                                        <Input type="number" min={1} value={block.sets > 0 ? block.sets : ""} onChange={(event) => updateBlock("sets", event.target.value)} aria-invalid={!(block.sets > 0)} className={cn("h-8 bg-background", !(block.sets > 0) && "border-destructive")} disabled={saving} />
                                      </div>
                                      <div className="space-y-1">
                                        <Label className="text-[11px] text-muted-foreground">Repetições</Label>
                                        <Input value={block.reps} onChange={(event) => updateBlock("reps", event.target.value)} aria-invalid={!isFilledReps(block.reps)} className={cn("h-8 bg-background", !isFilledReps(block.reps) && "border-destructive")} disabled={saving} />
                                      </div>
                                      <div className="space-y-1">
                                        <Label className="text-[11px] text-muted-foreground">Descanso (s)</Label>
                                        <Input type="number" min={0} value={block.rest_seconds} onChange={(event) => updateBlock("rest_seconds", event.target.value)} className="h-8 bg-background" disabled={saving} />
                                      </div>
                                      <div className="space-y-1">
                                        <Label className="text-[11px] text-muted-foreground">Sistema</Label>
                                        {isGroupingMethod(block.method) ? (
                                          <div className="flex h-8 items-center rounded-md border border-border bg-background px-2 text-xs text-muted-foreground">
                                            {WORKOUT_METHODS[block.method as MethodId]?.label || block.method}
                                          </div>
                                        ) : (
                                          <Select
                                            value={block.method || "none"}
                                            onValueChange={(value) => updateExercise(
                                              wIdx,
                                              exIdx,
                                              "weekly_prescription",
                                              updateWeeklyMethod(ex, editingWeekStart, value === "none" ? null : value as MethodId, exerciseVersion),
                                            )}
                                            disabled={saving}
                                          >
                                            <SelectTrigger className="h-8 bg-background"><SelectValue /></SelectTrigger>
                                            <SelectContent>
                                              <SelectItem value="none">Séries retas</SelectItem>
                                              {SINGLE_METHODS.map((method) => <SelectItem key={method} value={method}>{WORKOUT_METHODS[method].label}</SelectItem>)}
                                            </SelectContent>
                                          </Select>
                                        )}
                                      </div>
                                      {usesLatestWeeklyLayout && (
                                        <div className="space-y-1">
                                          <Label className="text-[11px] text-muted-foreground">Cadência</Label>
                                          <Input
                                            value={block.tempo || defaultWeeklyTempoForUiVersion(exerciseVersion)}
                                            onChange={(event) => updateBlock("tempo", event.target.value)}
                                            className="h-8 bg-background"
                                            placeholder="2020"
                                            disabled={saving}
                                          />
                                        </div>
                                      )}
                                      <div className={usesLatestWeeklyLayout ? "col-span-2 space-y-1 xl:col-span-2" : "space-y-1"}>
                                        <Label className="text-[11px] text-muted-foreground">Observação</Label>
                                        <Input value={block.instruction || ""} onChange={(event) => updateBlock("instruction", event.target.value)} className="h-8 bg-background" disabled={saving} />
                                      </div>
                                    </div>
                                    {usesLatestWeeklyLayout && (
                                      <SetTypesEditor
                                        sets={block.sets}
                                        currentTypes={block.set_types}
                                        disabled={saving}
                                        onChange={(setTypes) => updateExercise(
                                          wIdx,
                                          exIdx,
                                          "weekly_prescription",
                                          updateWeeklySetTypes(ex, editingWeekStart, setTypes, exerciseVersion),
                                        )}
                                      />
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                      );
                      });
                      if (grp.grouping) {
                        const meta = WORKOUT_METHODS[grp.method as MethodId];
                        const rounds = parseInt(String(grp.items[0]?.ex.sets ?? "")) || null;
                        const blockRest = grp.items[grp.items.length - 1]?.ex.rest;
                        const isCircuit = grp.method === "circuito";
                        const isDragging = dragWorkoutUnit?.wIdx === wIdx && dragWorkoutUnit.unitIndex === unitIndex;
                        return (
                          <div
                            key={grp.key}
                            draggable={!saving}
                            onDragStart={(event) => {
                              if (saving) {
                                event.preventDefault();
                                return;
                              }
                              if (!(event.target as HTMLElement).closest("[data-workout-drag-handle]")) {
                                event.preventDefault();
                                return;
                              }
                              setDragWorkoutUnit({ wIdx, unitIndex });
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("text/plain", `${wIdx}:${unitIndex}`);
                            }}
                            onDragEnd={resetWorkoutDrag}
                            onPointerMove={(event) => handleWorkoutPointerMove(event, wIdx)}
                            onPointerUp={handleWorkoutPointerUp}
                            onPointerCancel={resetWorkoutDrag}
                            className={`space-y-2 rounded-2xl border-2 border-primary/50 bg-primary/5 p-2 shadow-sm ${isDragging ? "opacity-70 ring-2 ring-primary/40" : ""}`}
                          >
                            <div className="flex flex-wrap items-center gap-2 px-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 cursor-grab touch-none"
                                title="Arraste para mover o bloco inteiro"
                                aria-label="Arrastar bloco de método sem separar exercícios"
                                aria-roledescription="alça de arrastar"
                                data-workout-drag-handle="true"
                                disabled={saving}
                                onPointerDown={(event) => {
                                  if (saving) return;
                                  dragWorkoutPointerRef.current = { wIdx, unitIndex, targetIndex: unitIndex };
                                  setDragWorkoutUnit({ wIdx, unitIndex });
                                  setDropWorkoutUnit({ wIdx, unitIndex });
                                  event.currentTarget.setPointerCapture?.(event.pointerId);
                                }}
                                onKeyDown={(event) => {
                                  if (saving) return;
                                  if (event.key === "ArrowUp") {
                                    event.preventDefault();
                                    moveExerciseUnitTo(wIdx, unitIndex, unitIndex - 1);
                                  }
                                  if (event.key === "ArrowDown") {
                                    event.preventDefault();
                                    moveExerciseUnitTo(wIdx, unitIndex, unitIndex + 2);
                                  }
                                  if (event.key === "End") {
                                    event.preventDefault();
                                    moveExerciseUnitTo(wIdx, unitIndex, groupedExercises.length);
                                  }
                                  if (event.key === "Home") {
                                    event.preventDefault();
                                    moveExerciseUnitTo(wIdx, unitIndex, 0);
                                  }
                                }}
                              >
                                <GripVertical className="h-4 w-4" />
                              </Button>
                              <MethodBadge method={grp.method} tone="primary" />
                              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                                {isCircuit && rounds ? `×${rounds} voltas` : `${grp.items.length} exercícios em sequência`}
                              </span>
                              <span className="text-xs text-muted-foreground">{meta?.hint}</span>
                              <Button variant="ghost" size="sm" className="ml-auto h-6 text-xs" onClick={() => ungroupBlock(wIdx, grp.items.map((it) => it.idx))} disabled={saving}>Desagrupar</Button>
                            </div>
                            {cards}
                            {blockRest && (
                              <div className="flex items-center gap-1.5 px-1 pb-0.5 text-[11px] text-muted-foreground">
                                <Clock className="h-3 w-3" /> Descanso ao fim do bloco:
                                <span className="font-medium text-foreground">{blockRest}</span>
                              </div>
                            )}
                          </div>
                        );
                      }
                            const isDragging = dragWorkoutUnit?.wIdx === wIdx && dragWorkoutUnit.unitIndex === unitIndex;
                            return (
                              <div
                                key={grp.key}
                                draggable={!saving}
                                onDragStart={(event) => {
                                  if (saving) {
                                    event.preventDefault();
                                    return;
                                  }
                                  if (!(event.target as HTMLElement).closest("[data-workout-drag-handle]")) {
                                    event.preventDefault();
                                    return;
                                  }
                                  setDragWorkoutUnit({ wIdx, unitIndex });
                                  event.dataTransfer.effectAllowed = "move";
                                  event.dataTransfer.setData("text/plain", `${wIdx}:${unitIndex}`);
                                }}
                                onDragEnd={resetWorkoutDrag}
                                onPointerMove={(event) => handleWorkoutPointerMove(event, wIdx)}
                                onPointerUp={handleWorkoutPointerUp}
                                onPointerCancel={resetWorkoutDrag}
                                className={isDragging ? "opacity-70 ring-2 ring-primary/40 rounded-xl" : ""}
                              >
                                {cards}
                              </div>
                            );
                          }).flatMap((unitNode, unitIndex) => [unitNode, dropZone(unitIndex + 1)])}
                        </>
                      );
                    })()}
                  </div>
                </TabsContent>
              ))}
            </Tabs>
          </div>

          {/* Assistive sidebar */}
          <div className="shrink-0 space-y-4 lg:w-80">
            <Card className="border-border bg-card">
              <CardHeader className="pb-3">
                <CardTitle className="text-primary text-sm flex items-center gap-2">
                  <BarChart3 className="h-4 w-4" />
                  VOLUME SEMANAL PRESCRITO
                </CardTitle>
                <p className="text-xs text-muted-foreground font-sans">
                  {volumeWeekLabel} · Séries por grupo muscular (todos os treinos)
                </p>
              </CardHeader>
              <CardContent className="space-y-3">
                {Object.keys(weeklyVolume).length === 0 ? (
                  <p className="text-xs text-muted-foreground font-sans text-center py-4">
                    Configure os músculos dos exercícios na Biblioteca para ver o volume
                  </p>
                ) : (
                  Object.entries(weeklyVolume)
                    .sort((a, b) => b[1] - a[1])
                    .map(([muscle, sets]) => (
                      <div key={muscle} className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-sans text-foreground">{muscle}</span>
                          <span className="text-xs font-sans font-medium text-foreground">
                            {sets % 1 === 0 ? sets : sets.toFixed(1)}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-secondary overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${getVolumeColor(sets)}`}
                            style={{ width: `${Math.min((sets / 20) * 100, 100)}%` }}
                          />
                        </div>
                      </div>
                    ))
                )}
                {uncoveredVolumeExercises > 0 && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
                    {uncoveredVolumeExercises} exercício(s) sem alvo anatômico não entram no total.
                  </div>
                )}
                {Object.keys(weeklyVolume).length > 0 && (
                  <div className="pt-2 border-t border-border">
                    <div className="flex items-center gap-2 text-xs font-sans text-muted-foreground">
                      <div className="h-2 w-2 rounded-full bg-emerald-500" /> ≤10
                      <div className="h-2 w-2 rounded-full bg-yellow-500 ml-2" /> 11-16
                      <div className="h-2 w-2 rounded-full bg-red-500 ml-2" /> &gt;16
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {(saveIssues.length > 0 || saveRepairs.length > 0) && (
              <Card
                data-testid="workout-save-gate-panel"
                className={`border ${
                  blockerSaveIssues.length > 0
                    ? "border-destructive/40 bg-destructive/5"
                    : "border-primary/20 bg-primary/5"
                }`}
              >
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-sm text-primary">
                    <AlertCircle className="h-4 w-4" />
                    Salvamento do treino
                  </CardTitle>
                  <p className="text-xs text-muted-foreground font-sans">
                    {blockerSaveIssues.length > 0
                      ? "Revise estes pontos para salvar o treino."
                      : "Ajustes aplicados antes de validar."}
                  </p>
                </CardHeader>
                <CardContent className="space-y-3">
                  {saveRepairs.length > 0 && (
                    <div className="rounded-md border border-primary/20 bg-background/70 p-2">
                      <p className="text-xs font-semibold text-primary font-sans">Reparos automáticos</p>
                      <div className="mt-2 space-y-1.5">
                        {saveRepairs.slice(0, 4).map((repair) => (
                          <p key={`${repair.toExerciseId}-${repair.workoutIndex}-${repair.exerciseIndex}`} className="text-xs text-foreground font-sans">
                            {repair.message}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}

                  {saveIssues.map((issue, idx) => (
                    <div key={`${issue.code}-${issue.workoutIndex ?? "x"}-${issue.exerciseIndex ?? "x"}-${idx}`} className="rounded-md border border-border bg-background/80 p-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <Badge variant={issue.severity === "blocker" ? "destructive" : "outline"} className="text-[10px]">
                          {issue.severity === "blocker" ? "Crítico" : issue.severity === "warning" ? "Aviso" : "Info"}
                        </Badge>
                        {(issue.workoutIndex !== undefined || issue.exerciseIndex !== undefined) && (
                          <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => focusSaveIssue(issue, true)}>
                            Corrigir
                          </Button>
                        )}
                      </div>
                      <p className="mt-2 text-xs font-medium leading-relaxed text-foreground font-sans">{issue.message}</p>
                      {issue.recommendation && (
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground font-sans">{issue.recommendation}</p>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            <Card className="overflow-hidden border-navy/15 bg-gradient-to-b from-navy/5 to-card">
              <CardHeader className="pb-3">
                <div className="flex items-center gap-3">
                  <span data-testid="bnito-audit-sprite-clip" className="inline-flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md">
                    <BenitoSprite
                      state={bnitoLoading === "review" ? "processing" : "review"}
                      size={48}
                      alt={`${assistantName} revisando o treino`}
                      className="benito-sprite-prominent shrink-0"
                    />
                  </span>
                  <div className="min-w-0">
                    <CardTitle className="text-sm text-primary">Auditoria do treino</CardTitle>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground font-sans">
                      Auditoria técnica do treino antes de salvar.
                    </p>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <Button
                  variant="default"
                  size="sm"
                  className="w-full"
                  onClick={callBnito}
                  disabled={!!bnitoLoading}
                >
                  {bnitoLoading === "review" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
                  Auditar treino
                </Button>

                {!bnitoResult ? (
                  <div className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground font-sans">
                    O {assistantName} considera o rascunho atual, volume semanal, anamnese e avaliação funcional disponíveis.
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="rounded-md border border-primary/20 bg-primary/5 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-primary">Resumo</span>
                        {bnitoResult.risk_level && (
                          <Badge variant="outline" className="text-[10px] capitalize">
                            risco {bnitoResult.risk_level}
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-primary font-sans">
                        {bnitoResult.summary || bnitoResult.answer || "Análise gerada."}
                      </p>
                    </div>

                    {bnitoResult.answer && bnitoResult.answer !== bnitoResult.summary && (
                      <p className="rounded-md bg-secondary p-3 text-xs leading-relaxed font-sans text-foreground">
                        {bnitoResult.answer}
                      </p>
                    )}

                    {Array.isArray(bnitoResult.suggestions) && bnitoResult.suggestions.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-foreground font-sans">Sugestões</p>
                        {bnitoResult.suggestions.slice(0, 4).map((item, idx) => (
                          <div key={`${item.target || "sugestao"}-${idx}`} className="rounded-md border border-border p-2 text-xs font-sans">
                            <div className="flex items-center gap-2">
                              <Badge variant={item.priority === "alta" ? "destructive" : "secondary"} className="text-[10px]">
                                {item.priority || "media"}
                              </Badge>
                              <span className="font-medium text-foreground">{item.target || item.type || "Ajuste"}</span>
                            </div>
                            {item.issue && <p className="mt-1 text-muted-foreground">{item.issue}</p>}
                            {item.recommendation && <p className="mt-1 text-foreground">{item.recommendation}</p>}
                          </div>
                        ))}
                      </div>
                    )}

                    {anatomicalBnitoVolumeReview.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-foreground font-sans">Volume</p>
                        {anatomicalBnitoVolumeReview.slice(0, 5).map((item, idx) => (
                          <div key={`${item.muscle_group || "volume"}-${idx}`} className="flex items-center justify-between gap-2 text-xs font-sans">
                            <span className="text-muted-foreground">{item.muscle_group || "Grupo"}</span>
                            <span className="text-foreground">
                              {item.weekly_sets ?? "?"} · {item.status || "incerto"}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {Array.isArray(bnitoResult.questions_to_professor) && bnitoResult.questions_to_professor.length > 0 && (
                      <div className="rounded-md bg-secondary p-3 text-xs font-sans">
                        <p className="font-semibold text-foreground">Faltou saber</p>
                        <ul className="mt-1 list-disc pl-4 text-muted-foreground">
                          {bnitoResult.questions_to_professor.slice(0, 3).map((question, idx) => (
                            <li key={`${question}-${idx}`}>{question}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {shouldOfferStudentNotice && (
                      <div className="rounded-md border border-navy/20 bg-navy/5 p-3 text-xs font-sans">
                        <p className="font-semibold text-foreground">
                          {bnitoResult.next_intent?.question_to_teacher || "Quer que eu avise o aluno que a prescrição foi feita?"}
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          className="mt-2 w-full"
                          onClick={() => notifyStudent()}
                          disabled={notifyingStudent}
                        >
                          {notifyingStudent ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <MessageCircle className="h-4 w-4 mr-2" />}
                          Avisar aluno
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            {allValidationWarnings.length > 0 && (
              <Card className="bg-card border-border">
                <CardHeader className="pb-3">
                  <CardTitle className="text-primary text-sm flex items-center gap-2">
                    <AlertCircle className="h-4 w-4" />
                    Validador pré-salvar
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {Object.entries(validationWarningsBySource).map(([source, warnings]) => (
                    <div key={source} className="rounded-md border border-border p-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground font-sans">{source}</p>
                      <div className="mt-2 space-y-2">
                        {warnings.map((warning, idx) => (
                          <div key={`${warning.code || warning.message}-${idx}`} className="text-xs font-sans">
                            <Badge variant={warning.severity === "blocker" ? "destructive" : "outline"} className="mb-1 text-[10px]">
                              {warning.severity || "warning"}
                            </Badge>
                            <p className="text-foreground">{warning.message}</p>
                            {warning.recommendation && <p className="text-muted-foreground">{warning.recommendation}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>

      {/* Workout-template picker: copies a library workout into this local draft only. */}
      <Dialog open={templatePickerOpen} onOpenChange={(open) => {
        setTemplatePickerOpen(open);
        if (!open) setPendingTemplate(null);
      }}>
        <DialogContent className="bg-card border-border max-w-5xl max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-primary">
              <Library className="h-5 w-5" />Usar treino da biblioteca
            </DialogTitle>
            <DialogDescription>
              Escolha um template da empresa. Ele vira rascunho editável aqui; o original fica imutável e nada é salvo até Salvar Tudo.
            </DialogDescription>
          </DialogHeader>

          <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto lg:grid-cols-[minmax(15rem,22rem)_1fr] lg:overflow-hidden">
            <div className="min-w-0 space-y-3 overflow-hidden">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={templateSearch}
                  onChange={(event) => setTemplateSearch(event.target.value)}
                  placeholder="Buscar por nome, foco ou nível..."
                  className="pl-9"
                />
              </div>
              <ScrollArea className="h-[24vh] rounded-xl border border-border lg:h-[48vh]">
                {templatePickerLoading ? (
                  <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />Carregando treinos...
                  </div>
                ) : filteredWorkoutTemplates.length === 0 ? (
                  <p className="px-3 py-8 text-center text-sm text-muted-foreground">
                    Nenhum treino encontrado na biblioteca.
                  </p>
                ) : (
                  <div className="space-y-1 p-2">
                    {filteredWorkoutTemplates.map((template) => {
                      const selected = selectedTemplateId === template.id;
                      return (
                        <button
                          key={template.id}
                          type="button"
                          onClick={() => {
                            setSelectedTemplateId(template.id);
                            setPendingTemplate(null);
                          }}
                          className={`w-full rounded-lg border p-3 text-left transition ${
                            selected ? "border-primary bg-primary/10" : "border-transparent hover:bg-secondary"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="line-clamp-2 text-sm font-medium text-foreground">{template.name}</p>
                            <Badge variant="outline" className="shrink-0 text-[10px]">
                              Empresa
                            </Badge>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            <Badge variant="secondary" className="text-[10px]">{templateWorkoutCount(template)} treino(s)</Badge>
                            <Badge variant="outline" className="text-[10px]">{templateExerciseCount(template)} exercícios</Badge>
                            {template.focus && <Badge variant="outline" className="text-[10px]">{template.focus}</Badge>}
                            {template.level && <Badge variant="outline" className="text-[10px] capitalize">{template.level}</Badge>}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </ScrollArea>
            </div>

            <div className="min-h-0 min-w-0 space-y-3 overflow-hidden">
              {!selectedTemplate ? (
                <div className="flex h-full min-h-[18rem] items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted-foreground">
                  Selecione um treino para ver o preview.
                </div>
              ) : (
                <>
                  <div className="rounded-xl border border-border bg-secondary/30 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="text-lg font-semibold text-foreground">{selectedTemplate.name}</h3>
                        {selectedTemplate.description && (
                          <p className="mt-1 text-sm text-muted-foreground">{selectedTemplate.description}</p>
                        )}
                      </div>
                      <Badge variant="outline">
                        Template da empresa
                      </Badge>
                    </div>
                  </div>

                  {selectedTemplateIssues.length > 0 && (
                    <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                      <p className="font-medium">Este template não pode ser usado agora.</p>
                      <ul className="mt-1 list-disc pl-4">
                        {selectedTemplateIssues.slice(0, 4).map((issue, index) => (
                          <li key={`${issue.code}-${issue.exerciseId || "item"}-${index}`}>{issue.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <ScrollArea className="h-[34vh] rounded-xl border border-border">
                    <div className="space-y-3 p-3">
                      {(Array.isArray(selectedTemplate.workouts) ? selectedTemplate.workouts : []).map((workout, workoutIndex) => {
                        const typedWorkout = workout as { title?: string | null; name?: string | null; description?: string | null; exercises?: unknown[] };
                        const exercises = Array.isArray(typedWorkout.exercises) ? typedWorkout.exercises : [];
                        return (
                          <div key={`${selectedTemplate.id}-${workoutIndex}`} className="rounded-lg border border-border bg-background p-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-medium text-foreground">
                                {typedWorkout.title || typedWorkout.name || `Treino ${workoutIndex + 1}`}
                              </p>
                              <Badge variant="outline" className="text-[10px]">{exercises.length} exercícios</Badge>
                            </div>
                            {typedWorkout.description && (
                              <p className="mt-1 text-xs text-muted-foreground">{typedWorkout.description}</p>
                            )}
                            <ol className="mt-2 space-y-1 text-xs text-muted-foreground">
                              {exercises.slice(0, 8).map((exercise, exerciseIndex) => {
                                const typedExercise = exercise as { exercise_name?: string | null; muscle_group?: string | null; method?: string | null; group_id?: string | null };
                                return (
                                  <li key={`${workoutIndex}-${exerciseIndex}`} className="flex items-center justify-between gap-2">
                                    <span className="truncate">{exerciseIndex + 1}. {typedExercise.exercise_name || "Exercício sem nome"}</span>
                                    <span className="shrink-0">
                                      {[typedExercise.muscle_group, typedExercise.method, typedExercise.group_id ? "grupo" : null].filter(Boolean).join(" · ")}
                                    </span>
                                  </li>
                                );
                              })}
                            </ol>
                            {exercises.length > 8 && (
                              <p className="mt-1 text-[11px] text-muted-foreground">+{exercises.length - 8} exercícios</p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </ScrollArea>

                </>
              )}
            </div>
          </div>

          {selectedTemplate && (pendingTemplate ? (
            <div className="shrink-0 rounded-xl border border-warning/40 bg-warning/10 p-3">
              <p className="text-sm font-medium text-foreground">Este rascunho já tem conteúdo. Escolha explicitamente:</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => applyWorkoutTemplateDraft(pendingTemplate, "replace")}
                  disabled={saving || applyingTemplateId === pendingTemplate.id}
                >
                  Substituir treino atual
                </Button>
                <Button
                  type="button"
                  onClick={() => applyWorkoutTemplateDraft(pendingTemplate, "append")}
                  disabled={saving || applyingTemplateId === pendingTemplate.id}
                >
                  Adicionar como novo treino
                </Button>
                <Button type="button" variant="outline" onClick={() => setPendingTemplate(null)}>
                  Cancelar
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex shrink-0 flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setTemplatePickerOpen(false)}>
                Cancelar
              </Button>
              {hasEditableWorkoutContent(workouts as unknown as WorkoutTemplateDraftWorkout[]) && (
                <Button
                  type="button"
                  onClick={() => requestWorkoutTemplateDraft("append")}
                  disabled={saving || selectedTemplateIssues.length > 0 || applyingTemplateId === selectedTemplate.id}
                >
                  <Plus className="mr-2 h-4 w-4" />Adicionar
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => requestWorkoutTemplateDraft()}
                disabled={saving || selectedTemplateIssues.length > 0 || applyingTemplateId === selectedTemplate.id}
              >
                {applyingTemplateId === selectedTemplate.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Usar este treino
              </Button>
            </div>
          ))}
        </DialogContent>
      </Dialog>

      {/* Library picker dialog */}
      <Dialog open={libraryOpen} onOpenChange={setLibraryOpen}>
        <DialogContent className="flex max-h-[90vh] w-[calc(100vw-1rem)] max-w-4xl flex-col overflow-hidden border-border bg-card p-0">
          <DialogHeader className="px-5 pt-5">
            <DialogTitle className="text-primary">Biblioteca de exercícios</DialogTitle>
          </DialogHeader>

          <div className="space-y-3 border-b border-border px-5 pb-3 pt-3">
            {/* Chips de categoria */}
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              <button
                type="button"
                onClick={() => setLibCats([])}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${libCats.length === 0 ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"}`}
              >
                Todos
              </button>
              {EXERCISE_CATEGORIES.map((c) => {
                const active = libCats.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setLibCats((cur) => toggleInArray(cur, c.id))}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${active ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"}`}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>

            {/* Busca + filtro por músculo (boneco) */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input value={libSearch} onChange={(e) => setLibSearch(e.target.value)} placeholder="Buscar exercício..." className="pl-10 bg-secondary border-border" />
              </div>
              <Button
                type="button"
                variant={bodyRegions.length || showBoneco ? "default" : "outline"}
                size="sm"
                onClick={() => setShowBoneco((v) => !v)}
                className="w-full shrink-0 sm:w-auto"
              >
                <PersonStanding className="mr-1 h-4 w-4" />
                {bodyRegions.length === 0
                  ? "Músculo"
                  : bodyRegions.length === 1
                    ? BODY_REGION_LABELS[bodyRegions[0]]
                    : `${bodyRegions.length} músculos`}
              </Button>
              {bodyRegions.length > 0 && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setBodyRegions([])} className="w-full shrink-0 text-xs sm:w-auto">
                  Limpar
                </Button>
              )}
            </div>

            {showBoneco && (
              <div className="rounded-lg border border-border bg-secondary/30 p-3">
                <BodyMap
                  gender={cycleInfo?.gender ?? "male"}
                  onRegionClick={(id) => setBodyRegions((cur) => toggleInArray(cur, id))}
                  activeRegions={bodyRegions}
                  getRegionFill={(id) => (bodyRegions.includes(id) ? "hsl(var(--primary))" : undefined)}
                  svgClassName="h-[300px] w-auto"
                  footer={<span className="text-[11px] text-muted-foreground">Clique em um ou mais músculos para filtrar (pode selecionar vários).</span>}
                />
              </div>
            )}

            <p className="font-sans text-xs text-muted-foreground">{libraryLoading ? "Carregando exercícios…" : libraryError ? "Biblioteca indisponível" : `${filteredLib.length} exercícios`}</p>
          </div>

          {/* Grid de cards com "capa" em vídeo */}
          <div className="flex-1 overflow-y-auto px-5 py-4">
            {libraryLoading ? <p role="status">Carregando biblioteca…</p> : libraryError ? (
              <div role="alert">Não foi possível carregar a biblioteca. <button type="button" onClick={() => void loadLibrary()}>Tentar novamente</button></div>
            ) : filteredLib.length === 0 ? (
              <p className="py-10 text-center font-sans text-muted-foreground">Nenhum exercício encontrado</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:grid-cols-3 md:grid-cols-4">
                {filteredLib.map((ex) => {
                  const currentExercises = currentWorkout?.exercises || [];
                  const alreadyAdded = currentExercises.some((w) => w.exercise_id === ex.id);
                  const cover = coverFor(ex);
                  return (
                    <div
                      key={ex.id}
                      title={ex.name}
                      className={`group relative aspect-[4/3] overflow-hidden rounded-xl border text-left transition ${alreadyAdded ? "border-primary/60 opacity-80" : "border-border hover:-translate-y-0.5 hover:border-primary"}`}
                    >
                      {cover ? (
                        <img src={cover} alt={ex.name} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-secondary to-muted">
                          <Dumbbell className="h-8 w-8 text-muted-foreground/50" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />
                      <button type="button" aria-label={"Assistir " + ex.name}
                        onClick={(e) => { e.stopPropagation(); openPickerVideo(ex); }}
                        className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white transition hover:bg-black/80"
                      >
                        <Play className="h-3.5 w-3.5" />
                      </button>
                      <div className="absolute bottom-0 left-0 right-0 p-2">
                        <p className="line-clamp-2 text-[11px] font-medium leading-tight text-white">{ex.name}</p>
                        <p className="mt-0.5 text-[9px] uppercase tracking-wide text-white/60">{ex.muscle_group}</p>
                      </div>
                      <button type="button" disabled={saving || alreadyAdded || !currentWorkout}
                        onClick={() => addExercise(ex)} className="absolute left-2 top-2 max-w-[calc(100%_-_3rem)] rounded bg-background p-1 text-xs leading-tight">
                        {alreadyAdded ? "Adicionado" : "Adicionar ao treino"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Rodapé: continua na seleção; só vai para a prescrição em "Ver treino completo" */}
          <div className="flex flex-col gap-3 border-t border-border px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <span className="font-sans text-sm text-muted-foreground">
              {currentWorkout ? `${currentWorkout.exercises.length} exercício(s) no treino` : "Selecione um treino para adicionar"}
            </span>
            <Button className="w-full sm:w-auto" onClick={() => setLibraryOpen(false)}>
              Ver treino completo
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(revisionConflict)} onOpenChange={(open) => { if (!open && !saving) setRevisionConflict(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Escolha qual versão deve permanecer</DialogTitle>
            <DialogDescription>
              Outra tela salvou este ciclo enquanto você editava. A versão atual e o seu rascunho estão preservados.
            </DialogDescription>
          </DialogHeader>
          {revisionConflict && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-md border p-3">
                  <p className="font-medium">Versão salva</p>
                  <p className="text-muted-foreground">
                    {revisionConflict.latest.length} treino(s), {revisionConflict.latest.reduce((total, workout) => total + workoutExerciseCount(workout), 0)} exercício(s)
                  </p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="font-medium">Seu rascunho</p>
                  <p className="text-muted-foreground">
                    {revisionConflict.draft.length} treino(s), {revisionConflict.draft.reduce((total, workout) => total + workoutExerciseCount(workout), 0)} exercício(s)
                  </p>
                </div>
              </div>
              <div className="grid gap-3 text-sm sm:grid-cols-2">
                <div className="space-y-2 rounded-md border p-3">
                  <p className="font-medium">O que está salvo agora</p>
                  <ul className="space-y-1 text-muted-foreground">
                    {revisionConflict.latest.map((workout, index) => (
                      <li key={workout.id || `latest-${index}`}>{workoutConflictLine(workout, index)}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-2 rounded-md border p-3">
                  <p className="font-medium">O seu rascunho nesta tela</p>
                  <ul className="space-y-1 text-muted-foreground">
                    {revisionConflict.draft.map((workout, index) => (
                      <li key={workout.id || `draft-${index}`}>{workoutConflictLine(workout, index)}</li>
                    ))}
                  </ul>
                </div>
              </div>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button variant="outline" disabled={saving} onClick={() => void handleResolveRevisionConflict(false)}>
                  Carregar versão salva
                </Button>
                <Button disabled={saving} onClick={() => void handleResolveRevisionConflict(true)}>
                  {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                  Salvar meu rascunho
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Video Modal */}
      <Dialog open={!!videoModal} onOpenChange={() => { setVideoModal(null); }}>
        <DialogContent className="bg-card border-border max-w-3xl">
          <DialogHeader>
            <DialogTitle className="text-primary">VÍDEO</DialogTitle>
          </DialogHeader>
          {videoModal && <ExercisePreviewPlayer key={JSON.stringify(videoModal.input)} resolve={videoModal.resolve} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
