import { COMMANDS } from '../engine/data';
import { parseSyntax } from '../engine/grammar';
import type { Suggestion } from '../engine/parser';
import type { Outcome, Session } from '../engine/session';
import type { CommandDef } from '../engine/types';
import type { Level, Progress } from './progress';

const ORDER = new Map(COMMANDS.map((c, i) => [c.id, i]));

export const LEVEL_INFO: Record<Level, { label: string; detail: string }> = {
  guide: {
    label: 'Guidé',
    detail: 'Tab, ? et suggestion en gris (→ pour l’accepter). Les réussites comptent comme « vues », pas comme maîtrisées.',
  },
  entrainement: {
    label: 'Entraînement',
    detail: 'Comme dans Packet Tracer : Tab et ? disponibles. Une commande tapée sans Tab ni ? fait progresser sa maîtrise.',
  },
  examen: {
    label: 'Examen',
    detail: 'Aucune aide : ni Tab, ni ?, ni suggestion. Tout doit être tapé de mémoire.',
  },
};

export function displaySyntax(cmd: CommandDef, negated = false): string {
  const syntax = negated && cmd.no ? cmd.no : cmd.syntaxe;
  let argIndex = 0;
  return syntax.replace(/<[^>]+>/g, () => `<${cmd.arguments[argIndex++]?.nom ?? '…'}>`);
}

export function commandLabel(cmd: CommandDef): string {
  const base = displaySyntax(cmd);
  return cmd.no?.startsWith('no ') && !parseSyntax(cmd.no).some((t) => t.kind === 'arg')
    ? `${base} / ${displaySyntax(cmd, true)}`
    : base;
}

export class Coach {
  constructor(readonly progress: Progress) {}

  get level(): Level {
    return this.progress.level;
  }

  ranked(session: Session, line: string): Suggestion[] {
    const hidden = (s: Suggestion) => (this.progress.helpHidden(s.cmd.id) ? 1 : 0);
    return session
      .suggestions(line)
      .sort(
        (a, b) =>
          hidden(a) - hidden(b) ||
          a.ghost.length - b.ghost.length ||
          (ORDER.get(a.cmd.id) ?? 0) - (ORDER.get(b.cmd.id) ?? 0),
      );
  }

  /** Vrai quand toutes les commandes vers lesquelles la ligne peut mener sont déjà maîtrisées. */
  masteredOnly(session: Session, line: string): boolean {
    const s = session.suggestions(line);
    return s.length > 0 && s.every((x) => this.progress.helpHidden(x.cmd.id));
  }

  allowsHelp(session: Session, line: string): boolean {
    return this.level !== 'examen' && !this.masteredOnly(session, line);
  }

  ghost(session: Session, line: string): string {
    if (this.level !== 'guide' || !line.trim()) return '';
    const best = this.ranked(session, line)[0];
    return best && !this.progress.helpHidden(best.cmd.id) ? best.ghost : '';
  }

  record(outcome: Outcome | null, usedHelp: boolean): void {
    if (!outcome) return;
    if (outcome.kind === 'ok') {
      this.progress.recordSuccess(outcome.cmd.id, usedHelp || this.level === 'guide');
    } else {
      for (const c of outcome.candidates) this.progress.recordError(c.id);
    }
  }
}
