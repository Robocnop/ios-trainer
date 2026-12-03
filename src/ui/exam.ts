import { EXAM_TOPICS, generateExam, randomSeed, type ExamSubject, type TopicId } from '../exam/generator';
import { gradeExam, type CompetenceResult } from '../exam/grade';
import { buildWorld, type World } from '../exercises/world';
import { Coach } from '../learn/coach';
import { Progress } from '../learn/progress';
import { createKeybar } from './keybar';
import { renderMarkdown } from './markdown';
import { el } from './panel';
import { CliTerminal } from './terminal';
import { renderTopology } from './topology';

const TOPICS_KEY = 'ios-trainer:exam-topics';

interface Run {
  subject: ExamSubject;
  world: World;
  terms: Map<string, CliTerminal>;
  panes: Map<string, HTMLElement>;
  selected: string;
  started: number;
  results: CompetenceResult[] | null;
  dom: { topology: HTMLElement; tabs: HTMLElement; host: HTMLElement; side: HTMLElement; subject: HTMLElement; timer: HTMLElement | null };
}

/**
 * Examen situationnel : choix des thèmes, sujet tiré au hasard, remise de copie et notation
 * acquis / non acquis. L'aide est celle de Packet Tracer (Tab et ?), quel que soit le niveau choisi.
 */
export class ExamView {
  private run: Run | null = null;
  private topics: Set<TopicId>;
  private timer: number | undefined;
  // Progression jetable : l'examen n'influence pas la maîtrise des commandes.
  private readonly coach = new Coach(new Progress(null));

  constructor(private readonly root: HTMLElement) {
    this.coach.progress.level = 'entrainement';
    this.topics = new Set(this.loadTopics());
    this.renderSetup();
  }

  /** Un examen est commencé mais pas encore remis. */
  get inProgress(): boolean {
    return !!this.run && !this.run.results;
  }

  focus(): void {
    const t = this.run?.terms.get(this.run.selected);
    t?.fit();
    t?.focus();
  }

  /* ---------- Choix des thèmes ---------- */

  private loadTopics(): TopicId[] {
    const all = EXAM_TOPICS.map((t) => t.id);
    try {
      const saved = JSON.parse(localStorage.getItem(TOPICS_KEY) ?? 'null') as unknown;
      if (Array.isArray(saved)) {
        const valid = saved.filter((t): t is TopicId => all.includes(t as TopicId));
        if (valid.length) return valid;
      }
    } catch {
      /* stockage indisponible : tous les thèmes */
    }
    return all;
  }

  private saveTopics(): void {
    try {
      localStorage.setItem(TOPICS_KEY, JSON.stringify([...this.topics]));
    } catch {
      /* stockage indisponible */
    }
  }

  private renderSetup(): void {
    this.stop();
    const count = el('span', { class: 'count' });
    const start = el('button', { class: 'btn btn-primary', text: 'Lancer l’examen' });
    start.type = 'button';
    const boxes: HTMLInputElement[] = [];
    const sync = () => {
      count.textContent = `${this.topics.size}/${EXAM_TOPICS.length}`;
      start.disabled = this.topics.size === 0;
      for (const b of boxes) b.checked = this.topics.has(b.value as TopicId);
      this.saveTopics();
    };

    const grid = el('div', { class: 'topic-grid' });
    for (const t of EXAM_TOPICS) {
      const box = el('input');
      box.type = 'checkbox';
      box.value = t.id;
      box.addEventListener('change', () => {
        if (box.checked) this.topics.add(t.id);
        else this.topics.delete(t.id);
        sync();
      });
      boxes.push(box);
      grid.append(el('label', { class: 'topic' }, box, el('span', {}, el('b', { text: t.label }), el('small', { text: t.detail }))));
    }
    const all = this.button('Tout cocher', 'btn-ghost', () => {
      this.topics = new Set(EXAM_TOPICS.map((t) => t.id));
      sync();
    });
    const none = this.button('Tout décocher', 'btn-ghost', () => {
      this.topics.clear();
      sync();
    });

    const seedInput = el('input', { class: 'seed-input' });
    seedInput.type = 'number';
    seedInput.min = '1';
    seedInput.placeholder = 'au hasard';
    seedInput.setAttribute('aria-label', 'Numéro de sujet');
    start.addEventListener('click', () => {
      const seed = Math.floor(Number(seedInput.value));
      this.start(seed >= 1 ? seed : randomSeed());
    });

    this.root.replaceChildren(
      el(
        'div',
        { class: 'exam-setup' },
        el(
          'header',
          { class: 'view-head' },
          el(
            'div',
            {},
            el('h1', { text: 'Examen situationnel' }),
            el('p', {
              class: 'muted',
              text: 'Un sujet complet tiré au hasard : topologie, plan d’adressage et cahier des charges changent à chaque fois. Configure tout, puis remets ta copie pour savoir ce qui est acquis ou non.',
            }),
          ),
        ),
        el(
          'section',
          { class: 'card' },
          el('header', { class: 'card-head' }, el('h3', { text: 'Ce qui peut tomber' }), count),
          el('p', {
            class: 'muted small',
            text: 'Coche tout pour un examen global, ou quelques thèmes pour t’entraîner de façon ciblée. Ce qui est exclu mais indispensable au réseau sera déjà configuré.',
          }),
          el('div', { class: 'actions' }, all, none),
          grid,
        ),
        el(
          'section',
          { class: 'card' },
          el('h3', { text: 'Déroulement' }),
          renderMarkdown(
            [
              '- aide **comme dans Packet Tracer** : `Tab` et `?` disponibles, aucune suggestion, quel que soit le niveau choisi à gauche',
              '- rien n’est vérifié pendant l’examen : n’oublie ni les `no shutdown`, ni la sauvegarde (`write memory`) si elle est demandée',
              '- chaque compétence est **acquise** seulement si tous ses critères sont remplis',
              '- l’examen ne modifie pas ta progression sur les commandes',
            ].join('\n'),
          ),
        ),
        el('div', { class: 'actions exam-start' }, el('label', { class: 'seed-label' }, el('span', { text: 'N° de sujet' }), seedInput), start),
      ),
    );
    sync();
  }

  /* ---------- Examen en cours ---------- */

  private start(seed: number): void {
    this.stop();
    const subject = generateExam([...this.topics], seed);
    const world = buildWorld(subject.exercise);
    const cli = world.specs.filter((s) => s.kind !== 'pc' && !s.verrouille);
    const n = subject.topics.length;

    const head = el(
      'header',
      { class: 'ex-head' },
      el(
        'div',
        { class: 'chips' },
        el('span', { class: 'tag tag-examen', text: 'Examen situationnel' }),
        el('span', { class: 'tag', text: `Sujet n° ${seed}` }),
        el('span', { class: 'tag tag-source', text: 'Aide : Packet Tracer' }),
      ),
      el('h2', { text: `${n === EXAM_TOPICS.length ? 'Examen complet' : 'Examen ciblé'} — ${n} thème${n > 1 ? 's' : ''}` }),
    );
    // L'énoncé est long : il reste à côté de la CLI, dans une colonne qui défile à part.
    const subjectCard = el('section', { class: 'card exam-subject' }, el('h3', { text: 'Sujet' }), renderMarkdown(subject.exercise.consigne, 'consigne'));
    const topology = el('div', { class: 'topology-host' });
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
    this.root.replaceChildren(el('div', { class: 'ex-work' }, head, el('div', { class: 'ex-grid exam-grid' }, el('div', { class: 'ex-main' }, topology, windowEl), side)));

    this.run = {
      subject,
      world,
      terms: new Map(),
      panes: new Map(),
      selected: cli[0].id,
      started: Date.now(),
      results: null,
      dom: { topology, tabs, host, side, subject: subjectCard, timer: null },
    };
    for (const s of cli) {
      const b = el('button', { class: 'pt-tab', text: world.sessions.get(s.id)!.device.hostname });
      b.type = 'button';
      b.dataset.id = s.id;
      b.addEventListener('click', () => this.select(s.id));
      tabs.append(b);
    }
    this.select(cli[0].id);
    this.renderSide();
    this.timer = window.setInterval(() => this.tick(), 1000);
  }

  private select(id: string): void {
    const r = this.run!;
    // Le FAI est préconfiguré : il n'a pas d'onglet et ne s'ouvre pas.
    if (!r.dom.tabs.querySelector(`[data-id="${id}"]`)) return;
    r.selected = id;
    if (!r.panes.has(id)) {
      const pane = el('div', { class: 'terminal-pane' });
      r.dom.host.append(pane);
      r.panes.set(id, pane);
      r.terms.set(id, new CliTerminal(pane, r.world.sessions.get(id)!, this.coach, () => undefined, () => this.afterCommand()));
    }
    for (const [pid, pane] of r.panes) pane.classList.toggle('hidden', pid !== id);
    for (const b of r.dom.tabs.querySelectorAll<HTMLButtonElement>('.pt-tab')) b.setAttribute('aria-selected', String(b.dataset.id === id));
    this.renderTopology();
    this.focus();
  }

  private renderTopology(): void {
    const r = this.run!;
    renderTopology(r.dom.topology, r.world, r.selected, (id) => this.select(id));
  }

  private afterCommand(): void {
    const r = this.run!;
    this.renderTopology();
    for (const t of r.dom.tabs.querySelectorAll<HTMLButtonElement>('.pt-tab')) {
      t.textContent = r.world.sessions.get(t.dataset.id!)!.device.hostname;
    }
  }

  private tick(): void {
    const r = this.run;
    if (!r?.dom.timer) return;
    const s = Math.floor((Date.now() - r.started) / 1000);
    r.dom.timer.textContent = `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  }

  private stop(): void {
    window.clearInterval(this.timer);
    for (const t of this.run?.terms.values() ?? []) t.term.dispose();
    this.run = null;
  }

  private submit(): void {
    const r = this.run!;
    if (!confirm('Remettre ta copie ? La configuration sera notée dans son état actuel.')) return;
    window.clearInterval(this.timer);
    r.results = gradeExam(r.subject, r.world);
    this.renderSide();
  }

  /* ---------- Copie et résultats ---------- */

  private button(text: string, cls: string, onClick: () => void): HTMLButtonElement {
    const b = el('button', { class: `btn ${cls}`.trim(), text });
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  private renderSide(): void {
    const r = this.run!;
    if (!r.results) {
      const timer = el('strong', { class: 'exam-timer' });
      r.dom.timer = timer;
      this.tick();
      r.dom.side.replaceChildren(
        el(
          'section',
          { class: 'card' },
          el('header', { class: 'card-head' }, el('h3', { text: 'Ta copie' }), timer),
          el('p', {
            class: 'muted small',
            text: `${r.subject.criteria.length} critères seront vérifiés à la remise, sur l’état réel des équipements. Pense à tout : no shutdown, sauvegarde, vérifications…`,
          }),
          el(
            'div',
            { class: 'actions' },
            this.button('Remettre ma copie', 'btn-primary', () => this.submit()),
            this.button('Abandonner', 'btn-ghost', () => {
              if (confirm('Abandonner cet examen ? Ta configuration sera perdue.')) this.renderSetup();
            }),
          ),
        ),
        r.dom.subject,
      );
      return;
    }

    r.dom.timer = null;
    const results = r.results;
    const acquired = results.filter((c) => c.acquis).length;
    const all = results.flatMap((c) => c.criteria);
    const allOk = acquired === results.length;
    const minutes = Math.max(1, Math.round((Date.now() - r.started) / 60000));

    const summary = el(
      'section',
      { class: `card result ${allOk ? 'result-ok' : 'result-ko'}` },
      el('h3', { text: allOk ? 'Tout est acquis' : `${acquired} / ${results.length} compétences acquises` }),
      el('p', { class: 'muted small', text: `${all.filter((c) => c.ok).length} critères remplis sur ${all.length} · ${minutes} min · sujet n° ${r.subject.seed}` }),
    );

    const list = el('div', { class: 'competences' });
    for (const c of results) {
      const details = el(
        'details',
        { class: 'competence' },
        el(
          'summary',
          {},
          el('span', { class: 'competence-name', text: c.label }),
          el('span', { class: `verdict ${c.acquis ? 'verdict-ok' : 'verdict-ko'}`, text: c.acquis ? 'Acquis' : 'Non acquis' }),
        ),
      );
      const ul = el('ul', { class: 'objectives' });
      for (const x of c.criteria) ul.append(el('li', { class: x.ok ? 'ok' : 'ko' }, el('span', { class: 'check' }), el('span', { text: x.texte })));
      details.append(ul);
      details.open = !c.acquis;
      list.append(details);
    }

    const correction = el('details', { class: 'card exam-correction' }, el('summary', { text: 'Voir la correction' }));
    for (const [dev, lines] of Object.entries(r.subject.correction)) {
      correction.append(el('p', { class: 'small strong', text: dev }), el('pre', { class: 'solution', text: lines.join('\n') }));
    }

    r.dom.side.replaceChildren(
      summary,
      el('section', { class: 'card' }, el('h3', { text: 'Détail par compétence' }), list),
      correction,
      el(
        'div',
        { class: 'actions' },
        this.button('Nouveau sujet', 'btn-primary', () => this.start(randomSeed())),
        this.button('Refaire ce sujet', '', () => this.start(r.subject.seed)),
        this.button('Changer les thèmes', 'btn-ghost', () => this.renderSetup()),
      ),
      r.dom.subject,
    );
  }
}
