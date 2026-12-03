import { evaluate } from '../exercises/checks';
import type { World } from '../exercises/world';
import { COMPETENCE_LABEL, type Competence, type Criterion, type ExamSubject } from './generator';

export interface CriterionResult extends Criterion {
  ok: boolean;
}

export interface CompetenceResult {
  competence: Competence;
  label: string;
  /** Acquis seulement si tous les critères de la compétence sont remplis. */
  acquis: boolean;
  criteria: CriterionResult[];
}

/** Commandes réussies sur l'ensemble des équipements depuis le début de l'examen. */
export function usedCommands(world: World): Set<string> {
  return new Set([...world.sessions.values()].flatMap((s) => s.events.map((e) => e.cmd.id)));
}

export function gradeExam(subject: ExamSubject, world: World): CompetenceResult[] {
  const used = usedCommands(world);
  const results = subject.criteria.map((c): CriterionResult => ({
    ...c,
    ok: c.check.type === 'used' ? c.check.cmds.some((id) => used.has(id)) : evaluate(world, c.check),
  }));
  const order: Competence[] = [...new Set(results.map((r) => r.competence))];
  return order.map((competence) => {
    const criteria = results.filter((r) => r.competence === competence);
    return { competence, label: COMPETENCE_LABEL[competence], acquis: criteria.every((c) => c.ok), criteria };
  });
}
