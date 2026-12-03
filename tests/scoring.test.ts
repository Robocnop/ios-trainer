import { describe, expect, it } from 'vitest';
import { computeScore, exercisePoints } from '../worker/scoring.js';

const by = (plan?: number, libre?: number) => ({
  status: 'reussi',
  bestByMode: {
    ...(plan !== undefined ? { plan: { score: plan, time: 1 } } : {}),
    ...(libre !== undefined ? { libre: { score: libre, time: 1 } } : {}),
  },
});

describe('barème du classement', () => {
  it('sans plan = points pleins, avec plan = moitié arrondie', () => {
    expect(exercisePoints(by(undefined, 100))).toBe(100);
    expect(exercisePoints(by(100))).toBe(50);
    expect(exercisePoints(by(75))).toBe(38);
  });

  it('prend le maximum des deux modes', () => {
    expect(exercisePoints(by(100, 30))).toBe(50);
    expect(exercisePoints(by(40, 30))).toBe(30);
  });

  it('utilise best / bestMode pour un ancien record', () => {
    expect(exercisePoints({ status: 'reussi', best: 100, bestMode: 'libre' })).toBe(100);
    expect(exercisePoints({ status: 'reussi', best: 80, bestMode: 'plan' })).toBe(40);
  });

  it('un exercice flash (sans score) vaut 0 point', () => {
    expect(exercisePoints({ status: 'reussi', attempts: 1, at: 1 })).toBe(0);
    expect(exercisePoints(undefined)).toBe(0);
  });

  it('totalise points, parfaits sans plan et réussis', () => {
    const data = {
      exercises: {
        a: by(undefined, 100),
        b: by(100),
        c: { status: 'echoue', bestByMode: { libre: { score: 60, time: 1 } } },
        d: { status: 'reussi' },
        e: { status: 'reussi', best: 100, bestMode: 'libre' },
      },
    };
    expect(computeScore(data)).toEqual({ points: 310, parfaitsSansPlan: 2, reussis: 4 });
    expect(computeScore(null)).toEqual({ points: 0, parfaitsSansPlan: 0, reussis: 0 });
  });
});

describe('bornes du barème', () => {
  it('borne un score forgé entre 0 et 100', () => {
    expect(exercisePoints({ status: 'reussi', bestByMode: { libre: { score: 1e9, time: 1 } } })).toBe(100);
    expect(exercisePoints({ status: 'echoue', best: -50, bestMode: 'libre' })).toBe(0);
    expect(exercisePoints({ status: 'echoue', best: Number.NaN, bestMode: 'libre' })).toBe(0);
  });
});
