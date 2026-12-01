import { describe, expect, it } from 'vitest';
import { COMMANDS, THEMES } from '../src/engine/data';
import { flashResult, objectiveStates } from '../src/exercises/checks';
import { EXERCISES } from '../src/exercises/data';
import { buildWorld, correctionLines } from '../src/exercises/world';

const INVALID = /^% (Invalid|Incomplete|Ambiguous)/;

describe('contenu des exercices', () => {
  it('identifiants uniques, thèmes et pages du PDF', () => {
    const ids = EXERCISES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const themes = new Set(THEMES.map((t) => t.id));
    for (const e of EXERCISES) {
      expect(themes.has(e.theme), e.id).toBe(true);
      expect(e.source, e.id).toMatch(/^p\. \d/);
    }
  });

  it('les commandes attendues des flash existent', () => {
    const ids = new Set(COMMANDS.map((c) => c.id));
    for (const e of EXERCISES.filter((x) => x.type === 'flash')) {
      for (const a of e.attendu ?? []) expect(ids.has(a.cmd), `${e.id}: ${a.cmd}`).toBe(true);
    }
  });
});

describe.each(EXERCISES.filter((e) => e.type === 'flash'))('flash $id', (ex) => {
  it('la correction est acceptée', () => {
    const world = buildWorld(ex);
    const session = [...world.sessions.values()][0];
    const lines = correctionLines(ex)[[...world.sessions.keys()][0]];
    const out = session.submit(lines[0]);
    expect(out.find((l) => INVALID.test(l)), out.join('\n')).toBeUndefined();
    expect(flashResult(ex, session.lastOutcome)).toBe(true);
  });
});

describe.each(EXERCISES.filter((e) => e.type !== 'flash'))('$type $id', (ex) => {
  it('au moins un objectif est faux au départ', () => {
    expect(objectiveStates(buildWorld(ex)).some((ok) => !ok)).toBe(true);
  });

  it('la correction officielle valide tous les objectifs', () => {
    const world = buildWorld(ex);
    for (const [id, lines] of Object.entries(correctionLines(ex))) {
      const s = world.sessions.get(id)!;
      for (const line of lines) {
        const out = s.submit(line);
        expect(out.find((l) => INVALID.test(l)), `${id}> ${line}\n${out.join('\n')}`).toBeUndefined();
      }
    }
    const states = objectiveStates(world);
    const failed = (ex.objectifs ?? []).filter((_, i) => !states[i]).map((o) => o.texte);
    expect(failed).toEqual([]);
  });
});
