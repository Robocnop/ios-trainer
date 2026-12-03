import { THEMES } from '../engine/data';
import { parseIp } from '../engine/ip';
import { flashResult, objectiveStates } from '../exercises/checks';
import { EXERCISES, TYPE_INFO } from '../exercises/data';
import { examScore, formatTime } from '../exercises/score';
import type { Exercise, ExerciseType } from '../exercises/types';
import { buildWorld, correctionLines, type World } from '../exercises/world';
import type { Coach } from '../learn/coach';
import type { ExamMode, Progress } from '../learn/progress';
import { createKeybar } from './keybar';
import { renderMarkdown } from './markdown';
import { el } from './panel';
import { CliTerminal } from './terminal';
import { renderTopology } from './topology';

const TYPES: ExerciseType[] = ['flash', 'tache', 'depannage', 'scenario'];
const FLASH_ATTEMPTS = 3;
const themeTitle = (id: string) => THEMES.find((t) => t.id === id)?.titre ?? id;

interface Run {
  ex: Exercise;
  world: World;
  terms: Map<string, CliTerminal>;
  panes: Map<string, HTMLElement>;
  selected: string;
  attempts: number;
  done: boolean;
  states: boolean[];
  feedback: string;
  mode: ExamMode;
  startedAt: number;
  timeMs: number;
  score: number;
  dom: {
    topology: HTMLElement | null;
    tabs: HTMLElement;
    host: HTMLElement;
    side: HTMLElement;
  };
}

export class ExercisesView {
  private run: Run | null = null;
  private theme = '';
  private timer: number | null = null;

  constructor(
    private readonly listEl: HTMLElement,
    private readonly workEl: HTMLElement,
    private readonly coach: Coach,
    private readonly progress: Progress,
    private readonly onOpen: () => void = () => undefined,
  ) {
    this.renderList();
    this.renderEmpty();
  }

  private courseRef<T extends HTMLElement>(node: T): T {
    node.classList.add('course-ref');
    node.hidden = !this.progress.showCourseRefs;
    return node;
  }

  /** Applique le réglage APM à la liste et à l'exercice ouvert. */
  refreshCourseRefs(): void {
    this.renderList();
    for (const n of this.workEl.querySelectorAll<HTMLElement>('.course-ref')) n.hidden = !this.progress.showCourseRefs;
  }

  private visible(): Exercise[] {
    return EXERCISES.filter((e) => !this.theme || e.theme === this.theme);
  }

  renderList(): void {
    const select = el('select', { class: 'select' });
    select.setAttribute('aria-label', 'Filtrer par thème');
    select.append(el('option', { text: 'Tous les thèmes du cours' }));
    (select.firstChild as HTMLOptionElement).value = '';
    for (const t of THEMES) {
      const o = el('option', { text: t.titre });
      o.value = t.id;
      select.append(o);
    }
    select.value = this.theme;
    select.addEventListener('change', () => {
      this.theme = select.value;
      this.renderList();
    });

    const groups = TYPES.map((type) => {
      const items = this.visible().filter((e) => e.type === type);
      if (!items.length) return null;
      const done = items.filter((e) => this.progress.exerciseStatus(e.id) === 'reussi').length;
      const ul = el('ul', { class: 'ex-items' });
      for (const e of items) {
        const status = this.progress.exerciseStatus(e.id);
        const best = this.progress.bestScore(e.id);
        const b = el(
          'button',
          { class: `ex-item${this.run?.ex.id === e.id ? ' active' : ''}` },
          el('span', { class: `ex-dot ex-dot-${status}` }),
          el('span', { class: 'ex-item-title', text: e.titre }),
          ...(best === undefined ? [] : [el('span', { class: 'ex-item-best', text: `${best}/100` })]),
          ...(this.progress.showCourseRefs ? [el('span', { class: 'ex-item-page', text: e.source })] : []),
        );
        b.type = 'button';
        b.title = `${themeTitle(e.theme)} · ${status === 'reussi' ? 'réussi' : status === 'echoue' ? 'à refaire' : 'jamais fait'}${best === undefined ? '' : ` · meilleur score ${best}/100`}`;
        b.addEventListener('click', () => this.open(e));
        ul.append(el('li', {}, b));
      }
      return el(
        'section',
        { class: 'ex-group' },
        el(
          'header',
          {},
          el('h3', { text: TYPE_INFO[type].label }),
          el('span', { class: 'count', text: `${done}/${items.length}` }),
        ),
        el('p', { class: 'muted small', text: TYPE_INFO[type].detail }),
        ul,
      );
    });
    this.listEl.replaceChildren(select, ...groups.filter((g): g is HTMLElement => g !== null));
  }

  private renderEmpty(): void {
    const total = EXERCISES.length;
    const done = EXERCISES.filter((e) => this.progress.exerciseStatus(e.id) === 'reussi').length;
    this.workEl.replaceChildren(
      el(
        'div',
        { class: 'empty' },
        el('h2', { text: 'Choisis un exercice' }),
        el('p', {
          class: 'muted',
          text: `${total} exercices tirés du cours, ${done} déjà réussis. Le niveau d’aide choisi à gauche s’applique aussi ici.`,
        }),
      ),
    );
  }

  /** Identifiant de l'exercice ouvert, pour restaurer la page après un rafraîchissement. */
  get currentId(): string | null {
    return this.run?.ex.id ?? null;
  }

  openById(id: string): boolean {
    const ex = EXERCISES.find((e) => e.id === id);
    if (ex) this.open(ex);
    return !!ex;
  }

  refreshTerminals(): void {
    for (const t of this.run?.terms.values() ?? []) t.refresh();
  }

  focus(): void {
    const r = this.run;
    if (!r) return;
    const t = r.terms.get(r.selected);
    t?.fit();
    t?.focus();
  }

  open(ex: Exercise): void {
    const world = buildWorld(ex);
    const cli = world.specs.filter((s) => s.kind !== 'pc');
    const first = cli.find((s) => !s.verrouille) ?? cli[0];

    const chips = el(
      'div',
      { class: 'chips' },
      el('span', { class: `tag tag-${ex.type}`, text: TYPE_INFO[ex.type].label }),
      el('span', { class: 'tag', text: themeTitle(ex.theme) }),
      this.courseRef(el('span', { class: 'tag tag-source', text: `PDF ${ex.source}` })),
    );
    const head = el('header', { class: 'ex-head' }, chips, el('h2', { text: ex.titre }), renderMarkdown(ex.consigne, 'consigne'));
    if (ex.horsCours) head.append(renderMarkdown(ex.horsCours, 'note'));
    if (ex.type !== 'flash') head.append(this.modeSwitch(ex));

    const topology = ex.type === 'scenario' ? el('div', { class: 'topology-host' }) : null;
    const tabs = el('div', { class: 'pt-tabs' });
    const host = el('div', { class: 'terminal-host' });
    const windowEl = el(
      'section',
      { class: 'pt-window' },
      el('div', { class: 'pt-titlebar' }, tabs),
      el(
        'div',
        { class: 'pt-body' },
        el('div', { class: 'pt-caption', text: 'IOS Command Line Interface' }),
        host,
        createKeybar(() => (this.run ? this.run.terms.get(this.run.selected) : undefined)),
      ),
    );
    const side = el('aside', { class: 'ex-side' });
    const main = el('div', { class: 'ex-main' }, ...(topology ? [topology] : []), windowEl);
    this.workEl.replaceChildren(head, el('div', { class: 'ex-grid' }, main, side));

    this.stopTimer();
    for (const t of this.run?.terms.values() ?? []) t.dispose();
    this.run = {
      ex,
      world,
      terms: new Map(),
      panes: new Map(),
      selected: first.id,
      attempts: 0,
      done: false,
      states: objectiveStates(world),
      feedback: '',
      mode: this.progress.examMode,
      startedAt: Date.now(),
      timeMs: 0,
      score: 0,
      dom: { topology, tabs, host, side },
    };
    if (ex.type !== 'flash' && this.run.mode === 'libre') this.startTimer();

    if (cli.length > 1) {
      for (const s of cli) {
        const b = el('button', { class: 'pt-tab', text: world.sessions.get(s.id)!.device.hostname });
        b.type = 'button';
        b.dataset.id = s.id;
        b.addEventListener('click', () => this.select(s.id));
        tabs.append(b);
      }
    }
    this.select(first.id);
    this.renderSide();
    this.renderList();
    this.onOpen();
  }

  private modeSwitch(ex: Exercise): HTMLElement {
    const current = this.progress.examMode;
    const box = el('div', { class: 'mode-switch' });
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Mode d’examen');
    const modes: [ExamMode, string, string][] = [
      ['plan', 'Avec plan', 'Les objectifs sont affichés et cochés en direct.'],
      ['libre', 'Sans plan', 'Seule la consigne est visible ; tu rends ta copie et tu es noté sur 100.'],
    ];
    for (const [mode, label, hint] of modes) {
      const b = el('button', { class: `btn${mode === current ? ' btn-primary' : ''}`, text: label });
      b.type = 'button';
      b.title = hint;
      b.setAttribute('aria-pressed', String(mode === current));
      b.addEventListener('click', () => {
        if (mode === this.progress.examMode) return;
        this.progress.examMode = mode;
        this.open(ex);
      });
      box.append(b);
    }
    return box;
  }

  private startTimer(): void {
    this.timer = window.setInterval(() => {
      const r = this.run;
      const out = r?.dom.side.querySelector('.timer');
      if (!r || r.done || !out?.isConnected) return;
      out.textContent = formatTime(Date.now() - r.startedAt);
    }, 1000);
  }

  private stopTimer(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  private select(id: string): void {
    const r = this.run!;
    r.selected = id;
    if (!r.panes.has(id)) {
      const pane = el('div', { class: 'terminal-pane' });
      r.dom.host.append(pane);
      r.panes.set(id, pane);
      const term = new CliTerminal(pane, r.world.sessions.get(id)!, this.coach, () => undefined, () => this.afterCommand());
      r.terms.set(id, term);
    }
    for (const [pid, pane] of r.panes) pane.classList.toggle('hidden', pid !== id);
    for (const b of r.dom.tabs.querySelectorAll<HTMLButtonElement>('.pt-tab')) {
      b.setAttribute('aria-selected', String(b.dataset.id === id));
    }
    if (!r.dom.tabs.childElementCount) {
      r.dom.tabs.replaceChildren(el('span', { text: r.world.sessions.get(id)!.device.hostname }));
    }
    this.renderTopology();
    this.focus();
  }

  private renderTopology(): void {
    const r = this.run!;
    if (r.dom.topology) renderTopology(r.dom.topology, r.world, r.selected, (id) => this.select(id));
  }

  private afterCommand(): void {
    const r = this.run!;
    const session = r.world.sessions.get(r.selected)!;
    this.renderTopology();
    for (const t of r.dom.tabs.querySelectorAll<HTMLButtonElement>('.pt-tab')) {
      t.textContent = r.world.sessions.get(t.dataset.id!)!.device.hostname;
    }
    if (r.done && r.ex.type === 'flash') return;
    if (r.ex.type === 'flash') {
      const outcome = session.lastOutcome;
      if (!outcome) return;
      r.attempts++;
      if (flashResult(r.ex, outcome)) {
        this.finish(true);
        return;
      }
      if (r.attempts >= FLASH_ATTEMPTS) {
        this.finish(false);
        return;
      }
      const left = FLASH_ATTEMPTS - r.attempts;
      r.feedback =
        outcome.kind === 'error'
          ? `Commande refusée par IOS. Encore ${left} essai${left > 1 ? 's' : ''}.`
          : `Ce n’est pas la commande attendue. Encore ${left} essai${left > 1 ? 's' : ''}.`;
      this.renderSide();
      return;
    }
    const before = r.states;
    r.states = objectiveStates(r.world);
    (r.ex.objectifs ?? []).forEach((o, i) => {
      // Le PC « envoie » vraiment son ping dès que la connectivité existe, pour alimenter la table NAT.
      if (o.check.type === 'ping' && r.states[i] && !before[i]) {
        r.world.network?.ping(o.check.from, parseIp(o.check.to)!);
      }
    });
    if (r.mode === 'libre') return;
    if (!r.done && r.states.every(Boolean)) this.finish(true);
    else this.renderSide();
  }

  private finish(success: boolean, abandon = false): void {
    const r = this.run!;
    if (!r.done) {
      r.timeMs = Date.now() - r.startedAt;
      if (r.ex.type === 'flash') {
        this.progress.recordExercise(r.ex.id, success);
      } else {
        r.states = objectiveStates(r.world);
        r.score = abandon && r.mode === 'libre' ? 0 : success ? 100 : examScore(r.states);
        this.progress.recordExam(r.ex.id, { score: r.score, mode: r.mode, timeMs: r.timeMs });
      }
    }
    this.stopTimer();
    r.done = true;
    r.feedback = '';
    this.renderSide(success);
    this.renderList();
  }

  private next(): void {
    const list = this.visible();
    const i = list.findIndex((e) => e.id === this.run?.ex.id);
    const nextEx = list[(i + 1) % list.length];
    if (nextEx) this.open(nextEx);
  }

  private renderSide(success?: boolean): void {
    const r = this.run!;
    const blocks: HTMLElement[] = [];
    if (r.ex.type === 'flash') {
      const card = el('section', { class: 'card' }, el('h3', { text: 'Ta réponse' }));
      card.append(
        el('p', { class: 'muted', text: 'Tape la commande dans la console. Les abréviations sont acceptées.' }),
        el('div', { class: 'attempts' }, ...Array.from({ length: FLASH_ATTEMPTS }, (_, i) => el('span', { class: i < r.attempts ? 'used' : '' }))),
      );
      if (r.feedback) card.append(el('p', { class: 'feedback', text: r.feedback }));
      blocks.push(card);
    } else if (r.mode === 'libre' && !r.done) {
      const card = el(
        'section',
        { class: 'card' },
        el('header', { class: 'card-head' }, el('h3', { text: 'Sans plan' }), el('span', { class: 'count timer', text: formatTime(Date.now() - r.startedAt) })),
        el('p', { class: 'muted small', text: 'Seule la consigne est donnée. Configure les équipements, puis rends ta copie : tu seras noté sur 100.' }),
      );
      blocks.push(card);
    } else {
      const list = el('ul', { class: 'objectives' });
      (r.ex.objectifs ?? []).forEach((o, i) => {
        const li = el('li', { class: r.states[i] ? 'ok' : '' }, el('span', { class: 'check' }), el('span', { text: o.texte }));
        if (o.check.device) li.append(el('span', { class: 'tag small', text: o.check.device }));
        list.append(li);
      });
      const done = r.states.filter(Boolean).length;
      blocks.push(
        el(
          'section',
          { class: 'card' },
          el('header', { class: 'card-head' }, el('h3', { text: 'Objectifs' }), el('span', { class: 'count', text: `${done}/${r.states.length}` })),
          el('p', {
            class: 'muted small',
            text: r.mode === 'libre' ? 'État des équipements à la remise de ta copie.' : 'Vérifiés sur l’état des équipements après chaque commande.',
          }),
          list,
        ),
      );
    }

    const actions = el('div', { class: 'actions' });
    const restart = el('button', { class: 'btn', text: 'Recommencer' });
    restart.type = 'button';
    restart.addEventListener('click', () => this.open(r.ex));
    actions.append(restart);
    if (!r.done) {
      if (r.ex.type !== 'flash' && r.mode === 'libre') {
        const submit = el('button', { class: 'btn btn-primary', text: 'Rendre ma copie' });
        submit.type = 'button';
        submit.addEventListener('click', () => this.finish(examScore(objectiveStates(r.world)) === 100));
        actions.append(submit);
      }
      const reveal = el('button', { class: 'btn btn-ghost', text: 'Voir la solution' });
      reveal.type = 'button';
      reveal.addEventListener('click', () => this.finish(false, true));
      actions.append(reveal);
    } else {
      const next = el('button', { class: 'btn btn-primary', text: 'Exercice suivant' });
      next.type = 'button';
      next.addEventListener('click', () => this.next());
      actions.append(next);
    }
    blocks.push(actions);

    if (r.done) {
      const ok = success ?? r.states.every(Boolean);
      const res = el(
        'section',
        { class: `card result ${ok ? 'result-ok' : 'result-ko'}` },
        el('h3', { text: ok ? 'Réussi' : 'Correction' }),
      );
      if (r.ex.type !== 'flash') {
        res.append(el('p', { class: 'score', text: `${r.score}/100` }), el('p', { class: 'muted small', text: `Temps : ${formatTime(r.timeMs)}` }));
      }
      for (const [dev, lines] of Object.entries(correctionLines(r.ex))) {
        const shown = r.ex.type === 'flash' ? lines.slice(0, 1) : lines.filter((l) => l !== '');
        if (Object.keys(correctionLines(r.ex)).length > 1) res.append(el('p', { class: 'small strong', text: dev }));
        res.append(el('pre', { class: 'solution', text: shown.join('\n') }));
      }
      res.append(el('p', { text: r.ex.explication }), this.courseRef(el('p', { class: 'muted small', text: `Source : PDF ${r.ex.source}` })));
      blocks.push(res);
    }
    r.dom.side.replaceChildren(...blocks);
  }
}
