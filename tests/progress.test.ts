import { describe, expect, it } from 'vitest';
import { examScore, formatTime } from '../src/exercises/score';
import { Device } from '../src/engine/device';
import { Session } from '../src/engine/session';
import { Coach } from '../src/learn/coach';
import { expiringStore, INTERVALS, MASTERED_BOX, Progress, shouldAskApm, STORAGE_KEY } from '../src/learn/progress';

function memoryStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m,
  };
}

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

function masterBy(p: Progress, c: ReturnType<typeof clock>, id: string) {
  for (let i = 0; i < MASTERED_BOX; i++) {
    if (i > 0) c.advance(INTERVALS[i]);
    p.recordSuccess(id, false);
  }
}

describe('maîtrise par commande (Leitner)', () => {
  it('une réussite avec aide ne fait pas progresser', () => {
    const p = new Progress(null);
    p.recordSuccess('ip-address', true);
    expect(p.get('ip-address')!.box).toBe(0);
    expect(p.status('ip-address')).toBe('en-cours');
  });

  it('des réussites sans aide trop rapprochées ne comptent qu’une fois', () => {
    const c = clock();
    const p = new Progress(null, c.now);
    p.recordSuccess('ip-address', false);
    p.recordSuccess('ip-address', false);
    expect(p.get('ip-address')!.box).toBe(1);
  });

  it('maîtrisée après des réussites espacées, puis aide masquée', () => {
    const c = clock();
    const p = new Progress(null, c.now);
    masterBy(p, c, 'ip-address');
    expect(p.helpHidden('ip-address')).toBe(true);
    expect(p.status('ip-address')).toBe('maitrise');
  });

  it('repasse à revoir quand la date de révision arrive, ou après une erreur', () => {
    const c = clock();
    const p = new Progress(null, c.now);
    masterBy(p, c, 'ip-route');
    c.advance(INTERVALS[MASTERED_BOX] + 1);
    expect(p.status('ip-route')).toBe('a-revoir');
    p.recordSuccess('ip-route', false);
    expect(p.status('ip-route')).toBe('maitrise');
    p.recordError('ip-route');
    expect(p.status('ip-route')).toBe('a-revoir');
    expect(p.helpHidden('ip-route')).toBe(false);
  });

  it('sauvegarde, export et import JSON', () => {
    const store = memoryStore();
    const p = new Progress(store);
    p.level = 'examen';
    p.recordSuccess('enable', false);
    expect(JSON.parse(store.m.get(STORAGE_KEY)!).level).toBe('examen');
    const reloaded = new Progress(store);
    expect(reloaded.get('enable')!.ok).toBe(1);
    const other = new Progress(null);
    other.importJson(p.exportJson());
    expect(other.level).toBe('examen');
    expect(() => other.importJson('{"version":2}')).toThrow();
  });

  it('la progression invité est gardée 24 h puis oubliée, sans toucher celle du compte', () => {
    const base = memoryStore();
    let t = 1_000_000;
    const now = () => t;
    const DAY = 24 * 3600 * 1000;
    const guestStore = () => expiringStore(base, 'guest:', DAY, now);
    const p = new Progress(guestStore(), now);
    p.recordSuccess('enable', false);
    expect(base.m.has(STORAGE_KEY)).toBe(false);
    t += DAY / 2;
    p.recordSuccess('enable', false);
    expect(guestStore().expiresAt(STORAGE_KEY)).toBe(1_000_000 + DAY);
    expect(new Progress(guestStore(), now).get('enable')!.ok).toBe(2);
    t = 1_000_000 + DAY;
    expect(new Progress(guestStore(), now).get('enable')).toBeUndefined();
    expect(base.m.size).toBe(0);
  });

  it('fusionne la progression invité dans celle du compte', () => {
    const c = clock();
    const account = new Progress(null, c.now);
    account.level = 'examen';
    account.recordSuccess('enable', false);
    account.recordExercise('f-enable', true);
    account.recordExercise('t-nat', false);
    const guestP = new Progress(null, c.now);
    guestP.recordSuccess('enable', false);
    guestP.recordSuccess('ip-route', true);
    guestP.recordExercise('f-enable', false);
    guestP.recordExercise('t-nat', true);
    account.merge(guestP.data);
    expect(account.level).toBe('examen');
    expect(account.get('enable')!.ok).toBe(2);
    expect(account.get('ip-route')!.helped).toBe(1);
    expect(account.exerciseStatus('f-enable')).toBe('reussi');
    expect(account.exerciseStatus('t-nat')).toBe('reussi');
    expect(account.data.exercises!['t-nat'].attempts).toBe(2);
    expect(() => account.merge({ version: 2 })).toThrow();
  });

  it('un stockage corrompu repart de zéro sans planter', () => {
    const store = memoryStore();
    store.setItem(STORAGE_KEY, '{pas du json');
    expect(new Progress(store).level).toBe('guide');
  });
});

describe('coach et niveaux d’aide', () => {
  function setup(level: 'guide' | 'entrainement' | 'examen') {
    const c = clock();
    const progress = new Progress(null, c.now);
    progress.level = level;
    const coach = new Coach(progress);
    const s = new Session(Device.router());
    s.submit('');
    s.submit('en');
    s.submit('conf t');
    s.submit('int g0/0');
    return { c, progress, coach, s };
  }

  it('Guidé : suggestion grise qui complète la commande', () => {
    const { coach, s } = setup('guide');
    expect(coach.ghost(s, 'ip add')).toBe('ress <adresse> <masque>');
    expect(coach.ghost(s, 'no sh')).toBe('utdown');
  });

  it('Entraînement et Examen : pas de suggestion grise', () => {
    expect(setup('entrainement').coach.ghost(setup('entrainement').s, 'ip add')).toBe('');
    const { coach, s } = setup('examen');
    expect(coach.ghost(s, 'ip add')).toBe('');
    expect(coach.allowsHelp(s, 'ip add')).toBe(false);
  });

  it('l’aide disparaît pour une commande maîtrisée', () => {
    const { c, progress, coach, s } = setup('entrainement');
    expect(coach.allowsHelp(s, 'shut')).toBe(true);
    masterBy(progress, c, 'shutdown');
    expect(coach.allowsHelp(s, 'shut')).toBe(false);
    expect(coach.allowsHelp(s, 'ip add')).toBe(true);
  });

  it('enregistre réussites et erreurs à partir de la session', () => {
    const { progress, coach, s } = setup('entrainement');
    s.submit('ip address 10.0.0.1 255.0.0.0');
    coach.record(s.lastOutcome, false);
    expect(progress.get('ip-address')!.box).toBe(1);
    s.submit('ip address 10.0.0.1');
    coach.record(s.lastOutcome, false);
    expect(progress.get('ip-address')!.errors).toBe(1);
  });

  it('Guidé : une réussite compte comme « avec aide »', () => {
    const { progress, coach, s } = setup('guide');
    s.submit('no shutdown');
    coach.record(s.lastOutcome, false);
    expect(progress.get('shutdown')).toMatchObject({ helped: 1, ok: 0, box: 0 });
  });
});

describe('score et meilleur score des exercices', () => {
  const fresh = () => new Progress(memoryStore(), clock().now);

  it('calcule le score en proportion d’objectifs atteints', () => {
    expect(examScore([true, true, true])).toBe(100);
    expect(examScore([true, false, false])).toBe(33);
    expect(examScore([true, true, false])).toBe(67);
    expect(examScore([false, false])).toBe(0);
    expect(examScore([])).toBe(0);
  });

  it('formate le chrono en mm:ss', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(65_900)).toBe('01:05');
    expect(formatTime(3_725_000)).toBe('62:05');
  });

  it('mémorise le premier résultat', () => {
    const p = fresh();
    p.recordExam('ex', { score: 50, mode: 'libre', timeMs: 9000 });
    expect(p.data.exercises!.ex).toMatchObject({ status: 'echoue', best: 50, bestMode: 'libre', bestTime: 9000, lastScore: 50, attempts: 1 });
  });

  it('ne remplace le meilleur score que s’il est battu', () => {
    const p = fresh();
    p.recordExam('ex', { score: 80, mode: 'plan', timeMs: 5000 });
    p.recordExam('ex', { score: 60, mode: 'libre', timeMs: 1000 });
    expect(p.data.exercises!.ex).toMatchObject({ best: 80, bestMode: 'plan', bestTime: 5000, lastScore: 60, attempts: 2 });
    p.recordExam('ex', { score: 90, mode: 'libre', timeMs: 7000 });
    expect(p.bestScore('ex')).toBe(90);
    expect(p.data.exercises!.ex.bestMode).toBe('libre');
  });

  it('à score égal, garde le temps le plus court', () => {
    const p = fresh();
    p.recordExam('ex', { score: 100, mode: 'plan', timeMs: 8000 });
    p.recordExam('ex', { score: 100, mode: 'libre', timeMs: 12000 });
    expect(p.data.exercises!.ex).toMatchObject({ bestMode: 'plan', bestTime: 8000 });
    p.recordExam('ex', { score: 100, mode: 'libre', timeMs: 4000 });
    expect(p.data.exercises!.ex).toMatchObject({ bestMode: 'libre', bestTime: 4000 });
  });

  it('une réussite à 100 reste acquise après un échec', () => {
    const p = fresh();
    p.recordExam('ex', { score: 100, mode: 'plan', timeMs: 1000 });
    p.recordExam('ex', { score: 0, mode: 'libre', timeMs: 500 });
    expect(p.exerciseStatus('ex')).toBe('reussi');
    expect(p.bestScore('ex')).toBe(100);
  });

  it('recordExercise conserve les scores existants', () => {
    const p = fresh();
    p.recordExam('ex', { score: 70, mode: 'plan', timeMs: 1000 });
    p.recordExercise('ex', false);
    expect(p.bestScore('ex')).toBe(70);
    expect(p.bestScore('autre')).toBeUndefined();
  });

  it('mémorise le mode d’examen et le restaure', () => {
    const store = memoryStore();
    const p = new Progress(store);
    expect(p.examMode).toBe('plan');
    p.examMode = 'libre';
    expect(new Progress(store).examMode).toBe('libre');
  });

  it('garde le meilleur score par mode, indépendamment de l’autre', () => {
    const p = fresh();
    p.recordExam('ex', { score: 100, mode: 'plan', timeMs: 8000 });
    p.recordExam('ex', { score: 60, mode: 'libre', timeMs: 3000 });
    p.recordExam('ex', { score: 40, mode: 'libre', timeMs: 1000 });
    p.recordExam('ex', { score: 60, mode: 'libre', timeMs: 2000 });
    p.recordExam('ex', { score: 100, mode: 'plan', timeMs: 9000 });
    expect(p.data.exercises!.ex.bestByMode).toEqual({ plan: { score: 100, time: 8000 }, libre: { score: 60, time: 2000 } });
    expect(p.data.exercises!.ex).toMatchObject({ best: 100, bestMode: 'plan', bestTime: 8000 });
  });
});

describe('mention APM (pages du cours PDF)', () => {
  const base = { version: 1, level: 'guide', commands: {} };

  it('est indéfinie par défaut et masque les pages', () => {
    const p = new Progress(null);
    expect(p.apm).toBeUndefined();
    expect(p.showCourseRefs).toBe(false);
  });

  it('se stocke, se recharge et active l’affichage', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const p = new Progress(store);
    p.apm = true;
    const reloaded = new Progress(store);
    expect(reloaded.apm).toBe(true);
    expect(reloaded.showCourseRefs).toBe(true);
    reloaded.apm = false;
    expect(new Progress(store).showCourseRefs).toBe(false);
  });

  it('reste compatible avec le format v1 et écarte une valeur invalide', () => {
    expect(Progress.fromData(base).apm).toBeUndefined();
    expect(Progress.fromData({ ...base, apm: false }).apm).toBe(false);
    expect(Progress.fromData({ ...base, apm: 'oui' }).apm).toBeUndefined();
  });

  it('la fusion invité vers compte ne touche pas au choix du compte', () => {
    const account = Progress.fromData({ ...base, apm: true });
    account.merge({ ...base, apm: false });
    expect(account.apm).toBe(true);
    const asked = Progress.fromData(base);
    asked.merge({ ...base, apm: true });
    expect(asked.apm).toBeUndefined();
    const refused = Progress.fromData({ ...base, apm: false });
    refused.merge({ ...base, apm: true });
    expect(refused.apm).toBe(false);
  });

  it('shouldAskApm : compte sans réponse oui, invité non, déjà répondu non', () => {
    expect(shouldAskApm({}, false)).toBe(true);
    expect(shouldAskApm({}, true)).toBe(false);
    expect(shouldAskApm({ apm: false }, false)).toBe(false);
    expect(shouldAskApm({ apm: true }, false)).toBe(false);
  });
});
