import { normalizeText } from "./presets.ts";
import type { ExerciseCatalogEntry, RestrictionRule } from "./types.ts";
import { canonicalMuscleSlug, canonicalCategorySlug, normalizeExerciseCategories } from "../exerciseTaxonomy.ts";

export interface ExercisePickRequest {
  catalog: ExerciseCatalogEntry[];
  keywords: string[];
  usedIds?: Set<string>;
  hardExcludedIds?: Set<string>;
  restrictions?: RestrictionRule[];
  equipment?: unknown;
  fitnessLevel?: unknown;
  preferredMuscleGroup?: string;
  preferredCategory?: string;
  preferredPattern?: string;
  preferredExerciseIds?: Set<string>;
  /** Deterministic rotation across similarly scored catalog options. */
  rotationSeed?: number;
}

type PreparedExercise = {
  exercise: ExerciseCatalogEntry;
  text: string;
  metadata: string;
  equipment: string;
  muscleGroup: string;
  /** canonicalMuscleSlug of every target, precomputed once per exercise. */
  targetMuscleGroups: Array<string | null>;
  /** True when the text matches the beginner-penalty pattern. */
  advancedText: boolean;
  categories: string[];
};

type PreparedRestriction = {
  active: boolean;
  severity?: RestrictionRule["severity"];
  affectedRegions: string[];
  avoidKeywords: string[];
  preferKeywords: string[];
};

type PreparedRequest = {
  keywords: string[];
  /** keyword.split(/\s+/).filter(Boolean), computed once per request. */
  keywordPieces: string[][];
  /** True when the requested setup is empty/legacy or "academia completa". */
  unrestrictedEquipment: boolean;
  /** Content key of the normalized restrictions (cache key for restriction scores). */
  restrictionsKey: string;
  equipment: string;
  requestedEquipment: string;
  level: string;
  preferredMuscleGroup: string;
  preferredCategory: string;
  preferredPattern: string;
  restrictions: PreparedRestriction[];
};

type CompetitivePool = {
  bestScore: number;
  best: ExerciseCatalogEntry[];
  runnerUp: ExerciseCatalogEntry[];
};

const catalogIndexCache = new WeakMap<ExerciseCatalogEntry[], PreparedExercise[]>();

const BEGINNER_PENALTY_PATTERN = /avanc|complex|olimp|snatch|clean|salto/;

function prepareExercise(exercise: ExerciseCatalogEntry): PreparedExercise {
  const text = normalizeText([
      exercise.name,
      exercise.description,
      exercise.muscle_group,
      exercise.categories?.join(" "),
      exercise.difficulty,
      exercise.equipment,
      exercise.targets?.map((target) => `${target.muscle_group} ${target.role ?? ""}`).join(" "),
      exercise.pain_limitation_tags?.join(" "),
      exercise.movement_pattern,
    ].join(" "));
  return {
    exercise,
    text,
    metadata: normalizeText([
      exercise.contraindications,
      exercise.pain_limitation_tags,
    ]),
    equipment: normalizeText([exercise.name, exercise.equipment].join(" ")),
    muscleGroup: canonicalMuscleSlug(exercise.muscle_group) || "",
    targetMuscleGroups: (exercise.targets || []).map((target) => canonicalMuscleSlug(target.muscle_group)),
    advancedText: BEGINNER_PENALTY_PATTERN.test(text),
    categories: normalizeExerciseCategories(exercise),
  };
}

function prepareCatalog(catalog: ExerciseCatalogEntry[]) {
  const cached = catalogIndexCache.get(catalog);
  if (cached) return cached;
  const prepared = catalog.map(prepareExercise);
  catalogIndexCache.set(catalog, prepared);
  return prepared;
}

function prepareRequest(request: ExercisePickRequest): PreparedRequest {
  const restrictions = (request.restrictions || []).map((rule) => ({
    active: rule.active,
    severity: rule.severity,
    affectedRegions: rule.affectedRegions.map(normalizeText),
    avoidKeywords: rule.avoidKeywords.map(normalizeText),
    preferKeywords: rule.preferKeywords.map(normalizeText),
  }));
  const keywords = request.keywords.map(normalizeText).filter(Boolean);
  const requestedEquipment = normalizeRequestedEquipment(request.equipment);
  return {
    keywords,
    keywordPieces: keywords.map((keyword) => keyword.split(/\s+/).filter(Boolean)),
    unrestrictedEquipment: !requestedEquipment || hasFullEquipmentAccess(requestedEquipment),
    equipment: normalizeText(request.equipment),
    requestedEquipment,
    level: normalizeText(request.fitnessLevel),
    preferredMuscleGroup: canonicalMuscleSlug(request.preferredMuscleGroup) || "",
    preferredCategory: canonicalCategorySlug(request.preferredCategory) || "",
    preferredPattern: normalizeText(request.preferredPattern),
    restrictions,
    restrictionsKey: JSON.stringify(restrictions),
  };
}

function equipmentText(exercise: ExerciseCatalogEntry) {
  return normalizeText([exercise.name, exercise.equipment].join(" "));
}

export function normalizeRequestedEquipment(requestedEquipment: unknown) {
  return normalizeText(requestedEquipment).replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

export function hasFullEquipmentAccess(requestedEquipment: unknown) {
  const requested = normalizeRequestedEquipment(requestedEquipment);
  return /^(academia completa|todos? (os )?equipamentos?)$/.test(requested);
}

/**
 * Equipment is a hard constraint whenever the request names a limited setup.
 * An empty/legacy request remains permissive, while "academia completa" is
 * explicitly unrestricted. This prevents a strong keyword match from
 * prescribing a machine, cable or bar that the student cannot access.
 */
export function isEquipmentCompatible(exercise: ExerciseCatalogEntry, requestedEquipment: unknown) {
  const requested = normalizeRequestedEquipment(requestedEquipment);
  if (!requested || hasFullEquipmentAccess(requested)) return true;

  return isPreparedEquipmentCompatible(equipmentText(exercise), requested);
}

const EQUIPMENT_REQUIREMENTS = [
  { exercise: /(maquina|smith|guiad|leg press|cadeira extensora|mesa flexora|voador|pec deck)/, available: /(maquina|smith|guiad)/ },
  { exercise: /(cabo|polia|crossover|pulley)/, available: /(cabo|polia|crossover|pulley)/ },
  { exercise: /(barra|barbell)/, available: /(barra|barbell)/ },
  { exercise: /(halter|dumbbell)/, available: /(halter|dumbbell)/ },
  { exercise: /(elastico|mini band|band)/, available: /(elastico|mini band|band)/ },
  { exercise: /(kettlebell)/, available: /(kettlebell)/ },
  { exercise: /(medicine ball|med ball)/, available: /(medicine ball|med ball)/ },
  { exercise: /(trx|suspensao)/, available: /(trx|suspensao|funcional)/ },
];

function isPreparedEquipmentCompatible(exerciseEquipment: string, requested: string) {
  if (!requested || hasFullEquipmentAccess(requested)) return true;
  return matchesEquipmentRequirements(exerciseEquipment, requested);
}

/** Same rule as isPreparedEquipmentCompatible once the request is known to be limited. */
function matchesEquipmentRequirements(exerciseEquipment: string, requested: string) {
  return EQUIPMENT_REQUIREMENTS.every((requirement) =>
    !requirement.exercise.test(exerciseEquipment) || requirement.available.test(requested)
  );
}

function restrictionScore(prepared: PreparedExercise, restrictions: PreparedRestriction[]) {
  const { text, metadata: meta } = prepared;
  let score = 0;
  for (const rule of restrictions) {
    if (!rule.active) continue;
    if (rule.preferKeywords.some((keyword) => text.includes(keyword))) score += rule.severity === "severa" ? 8 : 4;
    if (rule.avoidKeywords.some((keyword) => text.includes(keyword) || meta.includes(keyword))) score -= 9;
    if (rule.affectedRegions.some((region) => meta.includes(region))) score -= 6;
    if (rule.severity === "severa" && rule.avoidKeywords.some((keyword) => text.includes(keyword))) score -= 20;
  }
  return score;
}

type RestrictionScores = { scores: Int32Array; computed: Uint8Array };

// The restriction rules are identical for every slot of one generation, while
// keywords change per slot. Their contribution is a pure function of the
// prepared exercise and the normalized rules, so it is memoized per prepared
// catalog (weakly held: a new catalog/Edge request starts empty) and per rules
// content, and filled lazily only for the exercises actually scored.
const restrictionScoresCache = new WeakMap<PreparedExercise[], Map<string, RestrictionScores>>();

function restrictionScoresFor(catalog: PreparedExercise[], normalized: PreparedRequest): RestrictionScores {
  let byRules = restrictionScoresCache.get(catalog);
  if (!byRules) {
    byRules = new Map();
    restrictionScoresCache.set(catalog, byRules);
  }
  let entry = byRules.get(normalized.restrictionsKey);
  if (!entry) {
    entry = { scores: new Int32Array(catalog.length), computed: new Uint8Array(catalog.length) };
    byRules.set(normalized.restrictionsKey, entry);
  }
  return entry;
}

function scorePreparedExercise(
  prepared: PreparedExercise,
  request: ExercisePickRequest,
  normalized: PreparedRequest,
  cachedRestriction?: { cache: RestrictionScores; index: number },
) {
  const { exercise, text } = prepared;
  let score = 0;

  const { keywords, keywordPieces } = normalized;
  for (let keywordIndex = 0; keywordIndex < keywords.length; keywordIndex += 1) {
    if (text.includes(keywords[keywordIndex])) score += 5;
    for (const piece of keywordPieces[keywordIndex]) {
      if (text.includes(piece)) score += 1;
    }
  }

  if (normalized.preferredMuscleGroup && (prepared.muscleGroup === normalized.preferredMuscleGroup ||
    prepared.targetMuscleGroups.some((slug) => slug === normalized.preferredMuscleGroup))) score += 4;
  if (normalized.preferredCategory && prepared.categories.includes(normalized.preferredCategory)) score += 4;
  if (normalized.preferredPattern && text.includes(normalized.preferredPattern)) score += 4;
  if (normalized.equipment && text.includes(normalized.equipment)) score += 2;
  if (normalized.level.includes("inic") && prepared.advancedText) score -= 5;
  if (request.usedIds?.has(exercise.id)) score -= 4;
  if (request.preferredExerciseIds?.has(exercise.id)) score += 12;

  if (cachedRestriction) {
    const { cache, index } = cachedRestriction;
    if (!cache.computed[index]) {
      cache.scores[index] = restrictionScore(prepared, normalized.restrictions);
      cache.computed[index] = 1;
    }
    score += cache.scores[index];
  } else {
    score += restrictionScore(prepared, normalized.restrictions);
  }

  return score;
}

export function scoreExercise(exercise: ExerciseCatalogEntry, request: ExercisePickRequest) {
  return scorePreparedExercise(prepareExercise(exercise), request, prepareRequest(request));
}

export function pickCatalogExercise(request: ExercisePickRequest): ExerciseCatalogEntry | null {
  if (!request.catalog.length) return null;
  const catalog = prepareCatalog(request.catalog);
  const normalized = prepareRequest(request);
  const restrictionCache = restrictionScoresFor(catalog, normalized);
  const isHardExcluded = (exercise: ExerciseCatalogEntry) => request.hardExcludedIds?.has(exercise.id);
  const isCompatible = (prepared: PreparedExercise) =>
    normalized.unrestrictedEquipment || matchesEquipmentRequirements(prepared.equipment, normalized.requestedEquipment);
  const scoreAt = (index: number) =>
    scorePreparedExercise(catalog[index], request, normalized, { cache: restrictionCache, index });
  const equivalentIds = new Set<string>();
  for (const prepared of catalog) {
    if (normalized.keywords.some((keyword) => prepared.text.includes(keyword))) {
      for (const equivalentId of prepared.exercise.equivalent_substitutes || []) equivalentIds.add(equivalentId);
    }
  }
  const equivalentCandidates: ExerciseCatalogEntry[] = [];
  if (equivalentIds.size) {
    for (let index = 0; index < catalog.length; index += 1) {
      const prepared = catalog[index];
      const exercise = prepared.exercise;
      if (
        equivalentIds.has(exercise.id) &&
        isCompatible(prepared) &&
        !isHardExcluded(exercise) &&
        !request.usedIds?.has(exercise.id) &&
        scoreAt(index) > 0
      ) equivalentCandidates.push(exercise);
    }
  }
  const rotationSeed = Math.max(0, Math.floor(Number(request.rotationSeed) || 0));
  if (equivalentCandidates.length) return equivalentCandidates[rotationSeed % equivalentCandidates.length];

  const createPool = (): CompetitivePool => ({ bestScore: Number.NEGATIVE_INFINITY, best: [], runnerUp: [] });
  const addCompetitive = (pool: CompetitivePool, exercise: ExerciseCatalogEntry, score: number) => {
    if (score > pool.bestScore) {
      pool.runnerUp = score === pool.bestScore + 1 ? pool.best : [];
      pool.best = [exercise];
      pool.bestScore = score;
    } else if (score === pool.bestScore) {
      pool.best.push(exercise);
    } else if (score === pool.bestScore - 1) {
      pool.runnerUp.push(exercise);
    }
  };
  const notUsed = createPool();
  const acceptable = createPool();
  for (let index = 0; index < catalog.length; index += 1) {
    const prepared = catalog[index];
    const exercise = prepared.exercise;
    if (isHardExcluded(exercise) || !isCompatible(prepared)) continue;
    const score = scoreAt(index);
    if (score <= 0) continue;
    addCompetitive(acceptable, exercise, score);
    if (!request.usedIds?.has(exercise.id)) addCompetitive(notUsed, exercise, score);
  }

  const chooseCompetitive = (pool: CompetitivePool) => {
    const length = pool.best.length + pool.runnerUp.length;
    if (!length) return null;
    const index = rotationSeed % length;
    return index < pool.best.length ? pool.best[index] : pool.runnerUp[index - pool.best.length];
  };

  return chooseCompetitive(notUsed) || chooseCompetitive(acceptable);
}

export function safeExerciseName(exercise: ExerciseCatalogEntry | null) {
  return exercise?.name || "";
}
