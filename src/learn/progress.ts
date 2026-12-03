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

export interface ExerciseRecord {
  status: 'reussi' | 'echoue';
  attempts: number;
  at: number;
}

export interface ProgressData {
  version: 1;
  level: Level;
  commands: Record<string, CmdProgress>;
  exercises?: Record<string, ExerciseRecord>;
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

function isProgressData(x: unknown): x is ProgressData {
  if (!x || typeof x !== 'object') return false;
  const d = x as ProgressData;
  if (d.version !== 1 || !LEVELS.includes(d.level) || !d.commands || typeof d.commands !== 'object') return false;
  return Object.values(d.commands).every(
    (p) => p && ['box', 'next', 'ok', 'helped', 'errors', 'last', 'lastError'].every((k) => typeof (p as never)[k] === 'number'),
  );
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
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      return isProgressData(parsed) ? parsed : empty();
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
    const all = (this.data.exercises ??= {});
    const prev = all[id];
    all[id] = {
      status: success || prev?.status === 'reussi' ? 'reussi' : 'echoue',
      attempts: (prev?.attempts ?? 0) + 1,
      at: this.now(),
    };
    this.save();
  }

  exportJson(): string {
    return JSON.stringify(this.data, null, 2);
  }

  /** Remplace toute la progression (données venues du serveur) ; lève une erreur si elles sont invalides. */
  replace(data: unknown): void {
    if (!isProgressData(data)) throw new Error('Progression invalide');
    this.data = data;
    this.save();
  }

  /**
   * Ajoute une autre progression (celle d'un invité) à celle-ci : compteurs additionnés,
   * meilleure boîte conservée, un exercice réussi d'un côté reste réussi. Le niveau ne change pas.
   */
  merge(data: unknown): void {
    if (!isProgressData(data)) throw new Error('Progression invalide');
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
      all[id] = mine
        ? {
            status: mine.status === 'reussi' || theirs.status === 'reussi' ? 'reussi' : 'echoue',
            attempts: mine.attempts + theirs.attempts,
            at: Math.max(mine.at, theirs.at),
          }
        : { ...theirs };
    }
    this.save();
  }

  static fromData(data: unknown): Progress {
    const p = new Progress(null);
    if (isProgressData(data)) p.data = data;
    return p;
  }

  importJson(json: string): void {
    const parsed: unknown = JSON.parse(json);
    if (!isProgressData(parsed)) throw new Error('Fichier de progression invalide');
    this.data = parsed;
    this.save();
  }

  reset(): void {
    this.data = { ...empty(), level: this.data.level };
    this.save();
  }
}
