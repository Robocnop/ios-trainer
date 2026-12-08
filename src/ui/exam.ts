import { CHAPAL_SEED } from '../exam/chapal';
import { EXAM_TOPICS, generateExam, parseSeed, randomSeed, seedLabel, type ExamSubject, type TopicId } from '../exam/generator';
import { gradeExam, type CompetenceResult } from '../exam/grade';
import { generateResultExam, gradeResult, RESULT_TOPICS, resultScore, type RequirementResult, type ResultSubject, type Solution } from '../exam/result';
import { formatTime } from '../exercises/score';
import { buildWorld, type World } from '../exercises/world';
import { Coach } from '../learn/coach';
import { Progress } from '../learn/progress';
import { PcHost } from '../engine/network';
import { createKeybar } from './keybar';
import { renderPcPanel } from './pcpanel';
import { renderMarkdown } from './markdown';
import { el } from './panel';
import { CliTerminal } from './terminal';
import { buildReportHtml, printReport, reportFilename, type ReportData, type ReportDevice } from './report';
import { renderTopology } from './topology';
import { configBody } from '../engine/show';
import { Device } from '../engine/device';
import { fmtIp } from '../engine/ip';

const pcLines = (pcs: NonNullable<ExamSubject['pcs']>) =>
  Object.entries(pcs).map(([id, p]) => `${id} : ${p.ip}  ${p.mask}  passerelle ${p.gateway}`);

const TOPICS_KEY = 'ios-trainer:exam-topics';
const KIND_KEY = 'ios-trainer:exam-kind';
/** Identifiant stable de l'examen au résultat dans la progression (classement). */
export const RESULT_EXAM_ID = 'resultat';

type ExamKind = 'situationnel' | 'resultat';

interface Run {
  kind: ExamKind;
  seed: number;
  subject?: ExamSubject;
  rsub?: ResultSubject;
  world: World;
  terms: Map<string, CliTerminal>;
  panes: Map<string, HTMLElement>;
  selected: string;
  started: number;
  results: CompetenceResult[] | null;
  rresults: RequirementResult[] | null;
  elapsed: number;
  counted: boolean;
  abandoned: boolean;
  /** Comme dans Packet Tracer : seul le schéma est affiché, un clic ouvre la CLI ou la configuration IP. */
  ptMode: boolean;
  dom: {
    topology: HTMLElement;
    pc: HTMLElement;
    window: HTMLElement;
    title: HTMLElement;
    tabs: HTMLElement;
    host: HTMLElement;
    side: HTMLElement;
    subject: HTMLElement;
    timer: HTMLElement | null;
  };
}

/**
 * Examens : choix du type (situationnel avec plan imposé, ou au résultat), des thèmes, sujet tiré au hasard,
 * remise de copie et notation. L'aide est celle de Packet Tracer (Tab et ?), quel que soit le niveau choisi.
 */
export class ExamView {
  private run: Run | null = null;
  private topics: Set<TopicId>;
  private kind: ExamKind = 'situationnel';
  private timer: number | undefined;
  // Progression jetable : l'examen n'influence pas la maîtrise des commandes.
  private readonly coach = new Coach(new Progress(null));

  constructor(
    private readonly root: HTMLElement,
    private readonly progress?: Progress,
    /** Nom affiché sur le rapport : compte Discord ou mode invité / local. */
    private readonly studentName: () => string = () => 'Invité / mode local',
  ) {
    this.coach.progress.level = 'entrainement';
    this.topics = new Set(this.loadTopics());
    try {
      if (localStorage.getItem(KIND_KEY) === 'resultat') this.kind = 'resultat';
    } catch {
      /* stockage indisponible */
    }
    this.renderSetup();
  }

  /** Un examen est commencé mais pas encore remis. */
  get inProgress(): boolean {
    return !!this.run && !this.run.results && !this.run.rresults && !this.run.abandoned;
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

  private setKind(kind: ExamKind): void {
    this.kind = kind;
    try {
      localStorage.setItem(KIND_KEY, kind);
    } catch {
      /* stockage indisponible */
    }
    this.renderSetup();
  }

  private renderSetup(): void {
    this.stop();
    const result = this.kind === 'resultat';
    const available = result ? RESULT_TOPICS : EXAM_TOPICS;
    const chosen = () => available.filter((t) => this.topics.has(t.id));
    const count = el('span', { class: 'count' });
    const start = el('button', { class: 'btn btn-primary', text: 'Lancer l’examen' });
    start.type = 'button';
    const boxes: HTMLInputElement[] = [];
    const sync = () => {
      count.textContent = `${chosen().length}/${available.length}`;
      start.disabled = chosen().length === 0;
      for (const b of boxes) b.checked = this.topics.has(b.value as TopicId);
      this.saveTopics();
    };

    const kinds: [ExamKind, string, string][] = [
      ['situationnel', 'Situationnel (plan imposé)', 'Adresses, noms et VLANs sont donnés : tu configures exactement ce qui est demandé.'],
      ['resultat', 'Au résultat (libre)', 'Seul un cahier des charges fonctionnel est donné : tu choisis adresses, noms et VLANs.'],
    ];
    const kindSwitch = el('div', { class: 'segmented exam-kind' });
    kindSwitch.setAttribute('role', 'group');
    kindSwitch.setAttribute('aria-label', 'Type d’examen');
    for (const [kind, label, hint] of kinds) {
      const b = el('button', { text: label });
      b.type = 'button';
      b.title = hint;
      b.setAttribute('aria-selected', String(kind === this.kind));
      b.setAttribute('aria-pressed', String(kind === this.kind));
      b.addEventListener('click', () => kind !== this.kind && this.setKind(kind));
      kindSwitch.append(b);
    }

    const grid = el('div', { class: 'topic-grid' });
    for (const t of available) {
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
      for (const t of available) this.topics.add(t.id);
      sync();
    });
    const none = this.button('Tout décocher', 'btn-ghost', () => {
      for (const t of available) this.topics.delete(t.id);
      sync();
    });

    const seedInput = el('input', { class: 'seed-input' });
    seedInput.type = 'text';
    seedInput.autocomplete = 'off';
    seedInput.spellcheck = false;
    seedInput.placeholder = 'au hasard';
    seedInput.setAttribute('aria-label', 'Numéro de sujet');
    start.addEventListener('click', () => {
      this.start(parseSeed(seedInput.value));
    });

    const rules = result
      ? [
          '- le sujet ne donne que la topologie câblée et un **cahier des charges** : adresses IP, masques, noms, numéros de VLAN et d’ACL sont **libres**',
          '- clique sur un PC de la topologie pour régler son adresse, son masque et sa passerelle (comme dans Packet Tracer)',
          '- rien n’est corrigé en direct : à la remise, chaque exigence est vérifiée sur le **fonctionnement réel** (pings, VLANs, NAT…) et notée acquise ou non',
          '- la note est la proportion d’exigences acquises, sur 100 ; une proposition de solution (un exemple parmi d’autres) est montrée après la remise',
          '- aide **comme dans Packet Tracer** : `Tab` et `?` disponibles, aucune suggestion',
          '- seul un examen **complet** (tous les thèmes) compte pour le classement ; ta progression sur les commandes n’est pas modifiée',
        ]
      : [
          '- aide **comme dans Packet Tracer** : `Tab` et `?` disponibles, aucune suggestion, quel que soit le niveau choisi à gauche',
          '- rien n’est vérifié pendant l’examen : n’oublie ni les `no shutdown`, ni la sauvegarde (`write memory`) si elle est demandée',
          '- chaque compétence est **acquise** seulement si tous ses critères sont remplis',
          '- l’examen ne modifie pas ta progression sur les commandes',
        ];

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
            el('h1', { text: result ? 'Examen au résultat' : 'Examen situationnel' }),
            el('p', {
              class: 'muted',
              text: result
                ? 'Un cahier des charges fonctionnel tiré au hasard, sans valeur imposée : tu choisis ta propre configuration, seul le résultat final est noté.'
                : 'Un sujet complet tiré au hasard : topologie, plan d’adressage et cahier des charges changent à chaque fois. Configure tout, puis remets ta copie pour savoir ce qui est acquis ou non.',
            }),
          ),
        ),
        kindSwitch,
        el(
          'section',
          { class: 'card' },
          el('header', { class: 'card-head' }, el('h3', { text: 'Ce qui peut tomber' }), count),
          el('p', {
            class: 'muted small',
            text: result
              ? 'Coche tout pour un examen global, ou quelques thèmes pour t’entraîner de façon ciblée. Le thème « Vérifications » n’existe pas ici : seul le résultat compte.'
              : 'Coche tout pour un examen global, ou quelques thèmes pour t’entraîner de façon ciblée. Ce qui est exclu mais indispensable au réseau sera déjà configuré.',
          }),
          el('div', { class: 'actions' }, all, none),
          grid,
        ),
        el('section', { class: 'card' }, el('h3', { text: 'Déroulement' }), renderMarkdown(rules.join('\n'))),
        el('div', { class: 'actions exam-start' }, el('label', { class: 'seed-label' }, el('span', { text: 'N° de sujet' }), seedInput), start),
      ),
    );
    sync();
  }

  /* ---------- Examen en cours ---------- */

  private start(seed: number): void {
    this.stop();
    this.exportStatus.textContent = '';
    // Un sujet fixe (désigné par son nom) est toujours un examen situationnel.
    const kind: ExamKind = seed === CHAPAL_SEED ? 'situationnel' : this.kind;
    const result = kind === 'resultat';
    const subject = result ? undefined : generateExam([...this.topics], seed);
    const rsub = result ? generateResultExam([...this.topics], seed) : undefined;
    const exercise = (subject?.exercise ?? rsub?.exercise)!;
    const world = buildWorld(exercise);
    const cli = world.specs.filter((s) => s.kind !== 'pc' && !s.verrouille);
    const n = (subject?.topics ?? rsub!.topics).length;
    const total = result ? RESULT_TOPICS.length : EXAM_TOPICS.length;

    const head = el(
      'header',
      { class: 'ex-head' },
      el(
        'div',
        { class: 'chips' },
        el('span', { class: 'tag tag-examen', text: result ? 'Examen au résultat' : 'Examen situationnel' }),
        el('span', { class: 'tag', text: `Sujet ${seedLabel(seed)}` }),
        el('span', { class: 'tag tag-source', text: 'Aide : Packet Tracer' }),
      ),
      el('h2', { text: subject?.pcs ? exercise.titre : `${n === total ? 'Examen complet' : 'Examen ciblé'} — ${n} thème${n > 1 ? 's' : ''}` }),
    );
    // L'énoncé est long : il reste à côté de la CLI, dans une colonne qui défile à part.
    const subjectCard = el('section', { class: 'card exam-subject' }, el('h3', { text: 'Sujet' }), renderMarkdown(exercise.consigne, 'consigne'));
    const topology = el('div', { class: `topology-host${subject?.pcs ? ' topology-large' : ''}` });
    const pcHost = el('div', { class: 'pc-host' });
    const tabs = el('div', { class: 'pt-tabs' });
    const host = el('div', { class: 'terminal-host' });
    const ptMode = !!subject?.pcs;
    const title = el('span', { class: 'pt-title' });
    const close = el('button', { class: 'pt-close', text: '×' });
    close.type = 'button';
    close.title = 'Fermer';
    close.setAttribute('aria-label', 'Fermer la CLI');
    close.addEventListener('click', () => this.closeCli());
    const windowEl = el(
      'section',
      { class: `pt-window${ptMode ? ' hidden' : ''}` },
      el('div', { class: 'pt-titlebar' }, ...(ptMode ? [title, close] : [tabs])),
      el(
        'div',
        { class: 'pt-body' },
        el('div', { class: 'pt-caption', text: 'IOS Command Line Interface' }),
        host,
        createKeybar(() => (this.run ? this.run.terms.get(this.run.selected) : undefined)),
      ),
    );
    const side = el('aside', { class: 'ex-side' });
    this.root.replaceChildren(el('div', { class: 'ex-work' }, head, el('div', { class: 'ex-grid exam-grid' }, el('div', { class: 'ex-main' }, topology, pcHost, windowEl), side)));

    this.run = {
      kind,
      seed,
      subject,
      rsub,
      world,
      terms: new Map(),
      panes: new Map(),
      selected: ptMode ? '' : cli[0].id,
      started: Date.now(),
      results: null,
      rresults: null,
      elapsed: 0,
      counted: false,
      abandoned: false,
      ptMode,
      dom: { topology, pc: pcHost, window: windowEl, title, tabs, host, side, subject: subjectCard, timer: null },
    };
    for (const s of cli) {
      const b = el('button', { class: 'pt-tab', text: this.tabLabel(world, s.id) });
      b.type = 'button';
      b.dataset.id = s.id;
      b.addEventListener('click', () => this.select(s.id));
      tabs.append(b);
    }
    if (ptMode) this.renderTopology();
    else this.select(cli[0].id);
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
    if (r.ptMode) {
      r.dom.pc.replaceChildren();
      r.dom.title.textContent = this.tabLabel(r.world, id);
      r.dom.window.classList.remove('hidden');
      r.dom.window.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    this.renderTopology();
    this.focus();
  }

  /** Mode Packet Tracer : referme la fenêtre CLI, on revient au schéma seul. */
  private closeCli(): void {
    const r = this.run!;
    r.selected = '';
    r.dom.window.classList.add('hidden');
    this.renderTopology();
  }

  /** Dans l'examen au résultat, les routeurs gardent d'abord leur nom par défaut : on affiche aussi leur identifiant. */
  private tabLabel(world: World, id: string): string {
    const name = world.sessions.get(id)!.device.hostname;
    return this.kind === 'resultat' && name !== id ? `${id} · ${name}` : name;
  }

  private renderTopology(): void {
    const r = this.run!;
    const editable = (r.kind === 'resultat' || !!r.subject?.pcs) && !r.results && !r.rresults && !r.abandoned;
    const move = r.ptMode ? (id: string, x: number, y: number) => this.moveDevice(id, x, y) : undefined;
    renderTopology(r.dom.topology, r.world, r.selected, (id) => this.select(id), editable ? (id) => this.openPc(id) : undefined, move);
  }

  /** Mode Packet Tracer : un équipement déplacé garde sa place jusqu'à la fin de l'examen. */
  private moveDevice(id: string, x: number, y: number): void {
    const spec = this.run!.world.specs.find((s) => s.id === id);
    if (!spec) return;
    spec.x = x;
    spec.y = y;
    this.renderTopology();
  }

  private openPc(id: string): void {
    const r = this.run!;
    const pc = r.world.nodes.get(id);
    if (!(pc instanceof PcHost)) return;
    if (r.ptMode) this.closeCli();
    renderPcPanel(r.dom.pc, id, pc, () => this.renderTopology(), () => r.dom.pc.replaceChildren());
    if (r.ptMode) r.dom.pc.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private afterCommand(): void {
    const r = this.run!;
    this.renderTopology();
    for (const t of r.dom.tabs.querySelectorAll<HTMLButtonElement>('.pt-tab')) {
      t.textContent = this.tabLabel(r.world, t.dataset.id!);
    }
    if (r.ptMode && r.selected) r.dom.title.textContent = this.tabLabel(r.world, r.selected);
  }

  private tick(): void {
    const r = this.run;
    if (!r?.dom.timer) return;
    const s = Math.floor((Date.now() - r.started) / 1000);
    r.dom.timer.textContent = `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  }

  private stop(): void {
    window.clearInterval(this.timer);
    for (const t of this.run?.terms.values() ?? []) t.dispose();
    this.run = null;
  }

  private submit(): void {
    const r = this.run!;
    if (!confirm('Remettre ta copie ? La configuration sera notée dans son état actuel.')) return;
    window.clearInterval(this.timer);
    r.elapsed = Date.now() - r.started;
    if (r.rsub) {
      r.rresults = gradeResult(r.rsub, r.world);
      r.dom.pc.replaceChildren();
      this.renderTopology();
      // Seul l'examen complet compte au classement : un sujet ciblé est trop facile à réussir à 100.
      r.counted = r.rsub.topics.length === RESULT_TOPICS.length && !!this.progress;
      if (r.counted) this.progress!.recordExam(RESULT_EXAM_ID, { score: resultScore(r.rresults), mode: 'libre', timeMs: r.elapsed });
    } else {
      r.results = gradeExam(r.subject!, r.world);
      r.dom.pc.replaceChildren();
      this.renderTopology();
    }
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
    if (r.abandoned) {
      this.renderAbandoned(r);
      return;
    }
    if (r.rsub) {
      this.renderResultSide(r, r.rsub);
      return;
    }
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
            text: `${r.subject!.criteria.length} critères seront vérifiés à la remise, sur l’état réel des équipements. Pense à tout : no shutdown, sauvegarde, vérifications…`,
          }),
          el(
            'div',
            { class: 'actions' },
            this.button('Remettre ma copie', 'btn-primary', () => this.submit()),
            this.button('Abandonner', 'btn-ghost', () => this.abandon()),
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
      el('p', { class: 'muted small', text: `${all.filter((c) => c.ok).length} critères remplis sur ${all.length} · ${minutes} min · sujet ${seedLabel(r.seed)}` }),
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
    for (const [dev, lines] of Object.entries(r.subject!.correction)) {
      correction.append(el('p', { class: 'small strong', text: dev }), el('pre', { class: 'solution', text: lines.join('\n') }));
    }
    if (r.subject!.pcs) correction.append(el('p', { class: 'small strong', text: 'PC (IP Configuration)' }), el('pre', { class: 'solution', text: pcLines(r.subject!.pcs).join('\n') }));

    r.dom.side.replaceChildren(
      summary,
      el('section', { class: 'card' }, el('h3', { text: 'Détail par compétence' }), list),
      correction,
      el(
        'div',
        { class: 'actions' },
        this.button('Exporter en PDF', 'btn-primary', () => this.exportPdf()),
        this.button('Nouveau sujet', '', () => this.start(randomSeed())),
        this.button('Refaire ce sujet', '', () => this.start(r.seed)),
        this.button('Changer les thèmes', 'btn-ghost', () => this.renderSetup()),
      ),
      this.exportStatus,
      r.dom.subject,
    );
  }

  private renderResultSide(r: Run, rsub: ResultSubject): void {
    if (!r.rresults) {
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
            text: `${rsub.requirements.length} exigences seront vérifiées à la remise, sur le fonctionnement réel du réseau. Rien n’est corrigé en direct : teste toi-même avec des ping.`,
          }),
          el(
            'div',
            { class: 'actions' },
            this.button('Rendre ma copie', 'btn-primary', () => this.submit()),
            this.button('Abandonner', 'btn-ghost', () => this.abandon()),
          ),
        ),
        r.dom.subject,
      );
      return;
    }

    r.dom.timer = null;
    const results = r.rresults;
    const score = resultScore(results);
    const ok = results.filter((x) => x.ok).length;
    const summary = el(
      'section',
      { class: `card result ${score === 100 ? 'result-ok' : 'result-ko'}` },
      el('h3', { text: `Note : ${score} / 100` }),
      el('p', {
        class: 'muted small',
        text: `${ok} exigence${ok > 1 ? 's' : ''} acquise${ok > 1 ? 's' : ''} sur ${results.length} · ${formatTime(r.elapsed)} · sujet ${seedLabel(r.seed)}`,
      }),
      el('p', {
        class: 'muted small',
        text: r.counted
          ? 'Résultat enregistré (le meilleur score est conservé pour le classement).'
          : 'Examen ciblé : non compté au classement (seul l’examen complet l’est).',
      }),
    );

    const ul = el('ul', { class: 'objectives' });
    for (const x of results) {
      const text = el('span', {}, x.texte);
      if (x.manque) text.append(el('small', { class: 'missing', text: `Manque : ${x.manque}` }));
      ul.append(el('li', { class: x.ok ? 'ok' : 'ko' }, el('span', { class: 'check' }), text, el('span', { class: `verdict ${x.ok ? 'verdict-ok' : 'verdict-ko'}`, text: x.ok ? 'Acquis' : 'Non acquis' })));
    }

    const example = el('details', { class: 'card exam-correction exam-example' }, el('summary', { text: 'Proposition de solution' }));
    example.append(
      el('p', {
        class: 'muted small',
        text: 'Ceci n’est qu’UNE configuration possible parmi beaucoup d’autres : toute configuration qui satisfait le cahier des charges aurait obtenu les mêmes points (adresses, masques, noms, VLANs et numéros d’ACL sont libres).',
      }),
    );
    const sol: Solution = rsub.solutions[0];
    for (const [id, lines] of Object.entries(sol.devices)) example.append(el('p', { class: 'small strong', text: id }), el('pre', { class: 'solution', text: lines.join('\n') }));
    const pcLines = Object.entries(sol.pcs).map(([id, p]) => `${id} : ${p.ip}  ${p.mask}  passerelle ${p.gateway ?? '(aucune)'}`);
    example.append(el('p', { class: 'small strong', text: 'PC (IP Configuration)' }), el('pre', { class: 'solution', text: pcLines.join('\n') }));

    r.dom.side.replaceChildren(
      summary,
      el('section', { class: 'card' }, el('h3', { text: 'Détail par exigence' }), ul),
      example,
      el(
        'div',
        { class: 'actions' },
        this.button('Exporter en PDF', 'btn-primary', () => this.exportPdf()),
        this.button('Nouveau sujet', '', () => this.start(randomSeed())),
        this.button('Refaire ce sujet', '', () => this.start(r.seed)),
        this.button('Changer les thèmes', 'btn-ghost', () => this.renderSetup()),
      ),
      this.exportStatus,
      r.dom.subject,
    );
  }

  /* ---------- Abandon et export PDF ---------- */

  private readonly exportStatus = el('p', { class: 'missing small' });

  private abandon(): void {
    const r = this.run!;
    if (!confirm('Abandonner cet examen ? Ta configuration ne sera pas notée.')) return;
    window.clearInterval(this.timer);
    r.elapsed = Date.now() - r.started;
    r.abandoned = true;
    r.dom.timer = null;
    r.dom.pc.replaceChildren();
    this.renderTopology();
    this.renderSide();
  }

  private renderAbandoned(r: Run): void {
    r.dom.side.replaceChildren(
      el(
        'section',
        { class: 'card result result-ko' },
        el('h3', { text: 'Examen abandonné' }),
        el('p', { class: 'muted small', text: `Copie non remise, non notée · sujet ${seedLabel(r.seed)}. Tu peux exporter ta configuration et une proposition de solution.` }),
      ),
      el(
        'div',
        { class: 'actions' },
        this.button('Exporter en PDF', 'btn-primary', () => this.exportPdf()),
        this.button('Nouveau sujet', '', () => this.start(randomSeed())),
        this.button('Refaire ce sujet', '', () => this.start(r.seed)),
        this.button('Changer les thèmes', 'btn-ghost', () => this.renderSetup()),
      ),
      this.exportStatus,
      r.dom.subject,
    );
  }

  private exportPdf(): void {
    const r = this.run;
    if (!r) return;
    const data = this.reportData(r);
    this.exportStatus.textContent = printReport(buildReportHtml(data), reportFilename(data))
      ? ''
      : 'Impossible d’ouvrir la fenêtre d’impression : autorise-la dans ton navigateur puis réessaie.';
  }

  private reportData(r: Run): ReportData {
    const result = r.kind === 'resultat';
    const topicList = result ? RESULT_TOPICS : EXAM_TOPICS;
    const ids = r.subject?.topics ?? r.rsub!.topics;
    const svg = r.dom.topology.querySelector('svg')?.cloneNode(true) as SVGElement | undefined;
    for (const n of svg?.querySelectorAll('[tabindex], [role], [aria-label]') ?? []) {
      n.removeAttribute('tabindex');
      n.removeAttribute('role');
      n.removeAttribute('aria-label');
    }

    const config: ReportDevice[] = [];
    const pcConfig: string[] = [];
    for (const spec of r.world.specs) {
      const node = r.world.nodes.get(spec.id);
      if (node instanceof Device && !spec.verrouille && spec.kind !== 'pc') {
        const lines = configBody(node).filter((l, i, a) => !(l === '!' && a[i - 1] === '!'));
        config.push({ id: spec.id === node.hostname ? spec.id : `${spec.id} (${node.hostname})`, lines });
      } else if (node instanceof PcHost) {
        const ip = node.ip === null ? '(non configurée)' : `${fmtIp(node.ip)}  ${fmtIp(node.mask)}  passerelle ${node.gateway === null ? '(aucune)' : fmtIp(node.gateway)}`;
        pcConfig.push(`${spec.id} : ${ip}`);
      }
    }

    let groups: ReportData['groups'] = [];
    let acquired = 0;
    let total = 0;
    let score: number | null = null;
    let solution: ReportDevice[] = [];
    let solutionPcs: string[] = [];
    let solutionNote: string;
    if (r.rsub) {
      const sol: Solution = r.rsub.solutions[0];
      solution = Object.entries(sol.devices).map(([id, lines]) => ({ id, lines }));
      solutionPcs = Object.entries(sol.pcs).map(([id, p]) => `${id} : ${p.ip}  ${p.mask}  passerelle ${p.gateway ?? '(aucune)'}`);
      solutionNote =
        'Ceci n’est qu’UNE configuration possible parmi beaucoup d’autres : toute configuration qui satisfait le cahier des charges aurait obtenu les mêmes points.';
      if (r.rresults) {
        groups = [{ titre: null, items: r.rresults.map((x) => ({ texte: x.texte, ok: x.ok, manque: x.manque })) }];
        acquired = r.rresults.filter((x) => x.ok).length;
        total = r.rresults.length;
        score = resultScore(r.rresults);
      } else total = r.rsub.requirements.length;
    } else {
      solution = Object.entries(r.subject!.correction).map(([id, lines]) => ({ id, lines }));
      solutionPcs = r.subject!.pcs ? pcLines(r.subject!.pcs) : [];
      solutionNote = 'Correction de référence : commandes attendues pour ce sujet, par équipement.';
      if (r.results) {
        groups = r.results.map((c) => ({ titre: c.label, acquis: c.acquis, items: c.criteria.map((x) => ({ texte: x.texte, ok: x.ok })) }));
        acquired = r.results.filter((c) => c.acquis).length;
        total = r.results.length;
      } else total = new Set(r.subject!.criteria.map((c) => c.competence)).size;
    }

    return {
      kind: r.kind,
      seed: r.seed,
      topics: ids.map((id) => topicList.find((t) => t.id === id)?.label ?? id),
      date: new Date(),
      student: this.studentName(),
      help: 'Packet Tracer (Tab et ?, sans suggestion)',
      abandoned: r.abandoned,
      score,
      elapsedMs: r.elapsed,
      acquired,
      total,
      unit: result ? 'exigence' : 'compétence',
      groups,
      topologySvg: svg ? svg.outerHTML : null,
      config,
      pcConfig,
      solution,
      solutionPcs,
      solutionNote,
    };
  }
}
