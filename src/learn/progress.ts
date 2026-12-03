export type Level = 'guide' | 'entrainement' | 'examen';
export type Status = 'nouveau' | 'en-cours' | 'a-revoir' | 'maitrise';

export interface CmdProgress {
  box: number;
  next: number;
  ok: number;
  helped: number;
  errors: number;
  last: number;
  lastError: number;
}

export type ExerciseStatus = 'nouveau' | 'reussi' | 'echoue';

export type ExamMode = 'plan' | 'libre';

export interface ModeBest {
  score: number;
  time: number;
}

export interface ExerciseRecord {
  status: 'reussi' | 'echoue';
  attempts: number;
  at: number;
  best?: number;
  bestMode?: ExamMode;
  bestTime?: number;
  bestByMode?: Partial<Record<ExamMode, ModeBest>>;
  lastScore?: number;
}

export interface ExamResult {
  score: number;
  mode: ExamMode;
  timeMs: number;
}

export interface ProgressData {
  version: 1;
  level: Level;
  commands: Record<string, CmdProgress>;
  exercises?: Record<string, ExerciseRecord>;
  examMode?: ExamMode;
  /** Membre de l'APM (accès au PDF du cours) ; absent tant que la question n'a pas été posée. */
  apm?: boolean;
}

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
// Délai avant la prochaine promotion, par boîte de Leitner atteinte.
export const INTERVALS = [0, 0.5 * MIN, 5 * MIN, DAY, 3 * DAY, 7 * DAY, 21 * DAY];
export const MASTERED_BOX = 3;
const MAX_BOX = INTERVALS.length - 1;

export const STORAGE_KEY = 'ios-trainer:progress:v1';
const LEVELS: Level[] = ['guide', 'entrainement', 'examen'];

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * Stockage à durée limitée (progression des invités) : les clés sont préfixées pour ne pas
 * écraser celles d'un compte, et tout est oublié `ttl` ms après la première écriture.
 */
export function expiringStore(
  store: KeyValueStore & Pick<Storage, 'removeItem'>,
  prefix: string,
  ttl: number,
  now: () => number = Date.now,
): KeyValueStore & Pick<Storage, 'removeItem'> & { expiresAt(key: string): number | null } {
  const read = (key: string): { expiresAt: number; value: string } | null => {
    const raw = store.getItem(prefix + key);
    if (!raw) return null;
    try {
      const rec = JSON.parse(raw) as { expiresAt?: unknown; value?: unknown };
      if (typeof rec.expiresAt === 'number' && typeof rec.value === 'string' && rec.expiresAt > now()) {
        return { expiresAt: rec.expiresAt, value: rec.value };
      }
    } catch {
      /* enregistrement illisible : traité comme expiré */
    }
    store.removeItem(prefix + key);
    return null;
  };
  return {
    getItem: (key) => read(key)?.value ?? null,
    setItem: (key, value) => {
      const expiresAt = read(key)?.expiresAt ?? now() + ttl;
      store.setItem(prefix + key, JSON.stringify({ expiresAt, value }));
    },
    removeItem: (key) => store.removeItem(prefix + key),
    expiresAt: (key) => read(key)?.expiresAt ?? null,
  };
}

const empty = (): ProgressData => ({ version: 1, level: 'guide', commands: {} });

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

function isExerciseRecord(x: unknown): x is ExerciseRecord {
  return isRecord(x) && (x.status === 'reussi' || x.status === 'echoue') && typeof x.attempts === 'number' && typeof x.at === 'number';
}

/** Valide une progression et écarte les exercices illisibles (stockage corrompu) plutôt que de tout perdre. */
function parseData(x: unknown): ProgressData | null {
  if (!isRecord(x) || x.version !== 1 || !LEVELS.includes(x.level as Level) || !isRecord(x.commands)) return null;
  const commandsOk = Object.values(x.commands).every(
    (p) => isRecord(p) && ['box', 'next', 'ok', 'helped', 'errors', 'last', 'lastError'].every((k) => typeof p[k] === 'number'),
  );
  if (!commandsOk) return null;
  const data = x as unknown as ProgressData;
  if (data.apm !== undefined && typeof data.apm !== 'boolean') delete data.apm;
  if (x.exercises !== undefined) {
    data.exercises = isRecord(x.exercises)
      ? (Object.fromEntries(Object.entries(x.exercises).filter(([, rec]) => isExerciseRecord(rec))) as Record<string, ExerciseRecord>)
      : {};
  }
  return data;
}

/** Faut-il poser la question « APM » ? Jamais aux invités, une seule fois pour un compte. */
export function shouldAskApm(data: Pick<ProgressData, 'apm'>, guest: boolean): boolean {
  return !guest && data.apm === undefined;
}

const better = (a: ModeBest, b: ModeBest): ModeBest => (b.score > a.score || (b.score === a.score && b.time < a.time) ? b : a);

/** Fusionne deux enregistrements d'un même exercice en gardant les meilleurs scores de chacun. */
function mergeExercise(mine: ExerciseRecord, theirs: ExerciseRecord): ExerciseRecord {
  const out: ExerciseRecord = {
    ...mine,
    status: mine.status === 'reussi' || theirs.status === 'reussi' ? 'reussi' : 'echoue',
    attempts: mine.attempts + theirs.attempts,
    at: Math.max(mine.at, theirs.at),
  };
  if (theirs.at > mine.at && theirs.lastScore !== undefined) out.lastScore = theirs.lastScore;
  const byMode: Partial<Record<ExamMode, ModeBest>> = { ...mine.bestByMode };
  for (const mode of ['plan', 'libre'] as const) {
    const t = theirs.bestByMode?.[mode];
    if (t) byMode[mode] = byMode[mode] ? better(byMode[mode]!, t) : t;
  }
  if (Object.keys(byMode).length) out.bestByMode = byMode;
  if (theirs.best !== undefined && (mine.best === undefined || theirs.best > mine.best)) {
    out.best = theirs.best;
    out.bestMode = theirs.bestMode;
    out.bestTime = theirs.bestTime;
  }
  return out;
}

export class Progress {
  data: ProgressData;
  private listeners: (() => void)[] = [];

  constructor(
    private readonly store: KeyValueStore | null,
    private readonly now: () => number = Date.now,
  ) {
    this.data = this.load();
  }

  private load(): ProgressData {
    try {
      const raw = this.store?.getItem(STORAGE_KEY);
      return parseData(raw ? JSON.parse(raw) : null) ?? empty();
    } catch {
      return empty();
    }
  }

  private save(): void {
    try {
      this.store?.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      /* stockage indisponible (navigation privée) : la progression reste en mémoire */
    }
    for (const l of this.listeners) l();
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  get level(): Level {
    return this.data.level;
  }

  set level(level: Level) {
    this.data.level = level;
    this.save();
  }

  private entry(id: string): CmdProgress {
    return (this.data.commands[id] ??= { box: 0, next: 0, ok: 0, helped: 0, errors: 0, last: 0, lastError: 0 });
  }

  get(id: string): CmdProgress | undefined {
    return this.data.commands[id];
  }

  helpHidden(id: string): boolean {
    return (this.data.commands[id]?.box ?? 0) >= MASTERED_BOX;
  }

  status(id: string): Status {
    const p = this.data.commands[id];
    if (!p) return 'nouveau';
    if (p.lastError > 0 && p.lastError >= p.last) return 'a-revoir';
    if (p.box >= MASTERED_BOX) return this.now() >= p.next ? 'a-revoir' : 'maitrise';
    return 'en-cours';
  }

  recordSuccess(id: string, helped: boolean): void {
    const p = this.entry(id);
    const t = this.now();
    // Une réussite dans la même milliseconde qu'une erreur doit quand même passer après elle.
    p.last = Math.max(t, p.lastError + 1);
    if (helped) {
      p.helped++;
    } else {
      p.ok++;
      if (t >= p.next) {
        p.box = Math.min(MAX_BOX, p.box + 1);
        p.next = t + INTERVALS[p.box];
      }
    }
    this.save();
  }

  recordError(id: string): void {
    const p = this.entry(id);
    const t = this.now();
    p.errors++;
    p.lastError = t;
    p.box = Math.max(0, Math.min(p.box - 1, MASTERED_BOX - 1));
    p.next = t;
    this.save();
  }

  exerciseStatus(id: string): ExerciseStatus {
    return this.data.exercises?.[id]?.status ?? 'nouveau';
  }

  /** Une réussite reste acquise : un échec ultérieur n'efface pas l'exercice déjà réussi. */
  recordExercise(id: string, success: boolean): void {
    this.updateExercise(id, success);
    this.save();
  }

  /** Enregistre une tentative notée ; le meilleur score n'est remplacé que s'il est battu (à égalité, temps plus court). */
  recordExam(id: string, result: ExamResult): void {
    const rec = this.updateExercise(id, result.score >= 100);
    rec.lastScore = result.score;
    const beaten =
      rec.best === undefined ||
      result.score > rec.best ||
      (result.score === rec.best && result.timeMs < (rec.bestTime ?? Infinity));
    if (beaten) {
      rec.best = result.score;
      rec.bestMode = result.mode;
      rec.bestTime = result.timeMs;
    }
    const byMode = (rec.bestByMode = { ...rec.bestByMode });
    const prev = byMode[result.mode];
    if (!prev || result.score > prev.score || (result.score === prev.score && result.timeMs < prev.time)) {
      byMode[result.mode] = { score: result.score, time: result.timeMs };
    }
    this.save();
  }

  bestScore(id: string): number | undefined {
    return this.data.exercises?.[id]?.best;
  }

  get examMode(): ExamMode {
    return this.data.examMode === 'libre' ? 'libre' : 'plan';
  }

  set examMode(mode: ExamMode) {
    this.data.examMode = mode;
    this.save();
  }

  /** Les mentions de pages du PDF du cours ne concernent que les membres de l'APM. */
  get showCourseRefs(): boolean {
    return this.data.apm === true;
  }

  get apm(): boolean | undefined {
    return this.data.apm;
  }

  set apm(value: boolean) {
    this.data.apm = value;
    this.save();
  }

  private updateExercise(id: string, success: boolean): ExerciseRecord {
    const all = (this.data.exercises ??= {});
    const prev = all[id];
    return (all[id] = {
      ...prev,
      status: success || prev?.status === 'reussi' ? 'reussi' : 'echoue',
      attempts: (prev?.attempts ?? 0) + 1,
      at: this.now(),
    });
  }

  exportJson(): string {
    return JSON.stringify(this.data, null, 2);
  }

  /** Remplace toute la progression (données venues du serveur) ; lève une erreur si elles sont invalides. */
  replace(data: unknown): void {
    const parsed = parseData(data);
    if (!parsed) throw new Error('Progression invalide');
    this.data = parsed;
    this.save();
  }

  /**
   * Ajoute une autre progression (celle d'un invité) à celle-ci : compteurs additionnés,
   * meilleure boîte conservée, un exercice réussi d'un côté reste réussi. Le niveau et le choix APM
   * du compte ne changent pas : celui de l'invité est ignoré.
   */
  merge(raw: unknown): void {
    const data = parseData(raw);
    if (!data) throw new Error('Progression invalide');
    for (const [id, theirs] of Object.entries(data.commands)) {
      const mine = this.data.commands[id];
      if (!mine) {
        this.data.commands[id] = { ...theirs };
        continue;
      }
      const best = theirs.box > mine.box ? theirs : mine;
      this.data.commands[id] = {
        box: best.box,
        next: best.next,
        ok: mine.ok + theirs.ok,
        helped: mine.helped + theirs.helped,
        errors: mine.errors + theirs.errors,
        last: Math.max(mine.last, theirs.last),
        lastError: Math.max(mine.lastError, theirs.lastError),
      };
    }
    for (const [id, theirs] of Object.entries(data.exercises ?? {})) {
      const all = (this.data.exercises ??= {});
      const mine = all[id];
      all[id] = mine ? mergeExercise(mine, theirs) : { ...theirs };
    }
    this.save();
  }

  static fromData(data: unknown): Progress {
    const p = new Progress(null);
    const parsed = parseData(data);
    if (parsed) p.data = parsed;
    return p;
  }

  importJson(json: string): void {
    const parsed = parseData(JSON.parse(json));
    if (!parsed) throw new Error('Fichier de progression invalide');
    this.data = parsed;
    this.save();
  }

  reset(): void {
    this.data = { ...empty(), level: this.data.level };
    this.save();
  }
}
