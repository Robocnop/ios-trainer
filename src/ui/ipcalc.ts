import { randomSeed } from '../exam/generator';
import { examScore, formatTime } from '../exercises/score';
import {
  analyse,
  direct,
  fmtCidr,
  fmtIp,
  ipBin,
  KIND_LABEL,
  maskStr,
  METHODS,
  octetName,
  parseCidr,
  prefixForHosts,
  ROLE_LABEL,
  pasChain,
  sizeOf,
  stepsFor,
  vlsm,
  wildcardOf,
  type Analysis,
  type CalcMethod,
} from '../ipcalc/calc';
import { checkAnswers, generateSeries, QGROUPS, QTYPES, type QType, type Question } from '../ipcalc/questions';
import type { ExamMode, Progress } from '../learn/progress';
import { renderMarkdown } from './markdown';
import { el, statusChip } from './panel';

/**
 * Vue « Calcul IP » : calculatrice pas à pas (méthode du cours et traduction IOS), entraînement par séries
 * générées et mémo. La console y renvoie depuis l'explication d'une erreur d'adressage.
 */

type Tab = 'calc' | 'train' | 'memo';
const TYPES_KEY = 'ios-trainer:ipcalc-types';
const METHOD_KEY = 'ios-trainer:ipcalc-method';
const methodLabel = (m: CalcMethod) => METHODS.find((x) => x.id === m)!.label;
/** Une série complète (tous les types cochés) compte pour le classement, comme un examen complet. */
export const SERIES_ID = 'ipcalc-serie';
/** Clé de maîtrise d'un type de question, rangée avec celles des commandes (boîtes de Leitner). */
export const masteryId = (t: QType): string => `ip:${t}`;

function button(text: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', { class: `btn ${cls}`.trim(), text });
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

const pre = (lines: string[]) => el('pre', { class: 'ip-pre', text: lines.join('\n') });

/** Bits d'une adresse colorés réseau / hôte, octet intéressant encadré. */
function bitRow(label: string, value: number, a: Analysis, note = ''): HTMLElement {
  const cells = el('td', { class: 'ip-bits' });
  const octets = ipBin(value).split('.');
  for (let o = 0; o < 4; o++) {
    const group = el('span', { class: `ip-octet${o === a.octet ? ' ip-octet-key' : ''}` });
    for (let b = 0; b < 8; b++) group.append(el('span', { class: o * 8 + b < a.prefix ? 'bit-net' : 'bit-host', text: octets[o][b] }));
    cells.append(group);
    if (o < 3) cells.append('.');
  }
  return el('tr', {}, el('th', { text: label }), cells, el('td', { class: 'mono', text: fmtIp(value) }), el('td', { class: 'muted small', text: note }));
}

export class IpCalcView {
  private tab: Tab = 'calc';
  private calcInput = '192.168.1.130/26';
  private compareInput = '192.168.1.200/26';
  private hide = false;
  private vlsmBase = '192.168.50.0/24';
  private vlsmNeeds = 'LAN A : 100\nLAN B : 50\nLAN C : 25\nLien R1-R2 : 2';
  private types: Set<QType>;
  private mode: ExamMode = 'plan';
  private method: CalcMethod;
  private seriesMethod: CalcMethod = 'bloc';
  private series: Question[] | null = null;
  private index = 0;
  private scores: number[] = [];
  private startedAt = 0;
  private recorded = false;
  private methodShown = false;
  private seed = 0;
  private readonly bodyEl = el('div', { class: 'ip-body' });
  private readonly tabButtons: HTMLButtonElement[] = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly progress: Progress | null,
  ) {
    this.types = new Set(this.loadTypes());
    this.method = this.loadMethod();
    this.build();
  }

  private loadTypes(): QType[] {
    try {
      const raw = JSON.parse(localStorage.getItem(TYPES_KEY) ?? 'null') as unknown;
      if (Array.isArray(raw)) {
        const ok = raw.filter((t): t is QType => QTYPES.some((q) => q.id === t));
        if (ok.length) return ok;
      }
    } catch {
      /* stockage indisponible ou illisible */
    }
    return QTYPES.map((t) => t.id);
  }

  private loadMethod(): CalcMethod {
    try {
      const raw = localStorage.getItem(METHOD_KEY);
      if (METHODS.some((m) => m.id === raw)) return raw as CalcMethod;
    } catch {
      /* stockage indisponible */
    }
    return 'bloc';
  }

  private setMethod(m: CalcMethod): void {
    this.method = m;
    try {
      localStorage.setItem(METHOD_KEY, m);
    } catch {
      /* stockage indisponible */
    }
  }

  /** Choix de la méthode de calcul (octet intéressant ou pas), partagé par la calculatrice et l'entraînement. */
  private methodSwitch(onChange: () => void): HTMLElement {
    const sw = el('div', { class: 'segmented' });
    sw.setAttribute('role', 'group');
    sw.setAttribute('aria-label', 'Méthode de calcul');
    for (const m of METHODS) {
      const b = el('button', { text: m.label });
      b.type = 'button';
      b.title = m.detail;
      b.setAttribute('aria-selected', String(m.id === this.method));
      b.setAttribute('aria-pressed', String(m.id === this.method));
      b.addEventListener('click', () => {
        this.setMethod(m.id);
        onChange();
      });
      sw.append(b);
    }
    return sw;
  }

  private saveTypes(): void {
    try {
      localStorage.setItem(TYPES_KEY, JSON.stringify([...this.types]));
    } catch {
      /* stockage indisponible */
    }
  }

  /** Ouvre la calculatrice sur une saisie (depuis la console ou une correction). */
  openCalc(input: string): void {
    this.calcInput = input;
    this.setTab('calc');
  }

  focus(): void {
    this.bodyEl.querySelector<HTMLInputElement>('input, select')?.focus();
  }

  private build(): void {
    const tabs = el('div', { class: 'segmented' });
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Calcul IP');
    const labels: [Tab, string][] = [
      ['calc', 'Calculatrice'],
      ['train', 'Entraînement'],
      ['memo', 'Mémo'],
    ];
    for (const [id, label] of labels) {
      const b = el('button', { text: label });
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.dataset.tab = id;
      b.addEventListener('click', () => this.setTab(id));
      this.tabButtons.push(b);
      tabs.append(b);
    }
    const head = el(
      'header',
      { class: 'view-head' },
      el(
        'div',
        {},
        el('h1', { text: 'Calcul IP' }),
        el('p', { class: 'muted', text: 'Deux méthodes au choix (octet intéressant ou pas) et leur traduction en commandes Cisco.' }),
      ),
      tabs,
    );
    this.root.replaceChildren(head, this.bodyEl);
    this.setTab(this.tab);
  }

  private setTab(tab: Tab): void {
    this.tab = tab;
    for (const b of this.tabButtons) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    if (tab === 'calc') this.renderCalc();
    else if (tab === 'train') this.renderTrain();
    else this.renderMemo();
  }

  /* ---------- Calculatrice ---------- */

  private renderCalc(): void {
    const input = el('input', { class: 'pc-input ip-input' });
    input.value = this.calcInput;
    input.placeholder = '192.168.1.130/26 ou 192.168.1.130 255.255.255.192';
    input.setAttribute('aria-label', 'Adresse et masque');
    input.spellcheck = false;
    const hide = el('input');
    hide.type = 'checkbox';
    hide.checked = this.hide;
    const out = el('div', { class: 'ip-results' });
    const run = () => {
      this.calcInput = input.value;
      this.hide = hide.checked;
      out.replaceChildren(...this.calcResults(input.value));
    };
    input.addEventListener('keydown', (e) => e.key === 'Enter' && run());
    hide.addEventListener('change', run);
    const form = el(
      'section',
      { class: 'card' },
      el('h2', { text: 'Analyser une adresse' }),
      el('div', { class: 'ip-row' }, input, button('Analyser', 'btn-primary', run)),
      el('label', { class: 'ip-check' }, hide, ' Cacher les résultats : je calcule d’abord, je vérifie ensuite'),
    );
    this.bodyEl.replaceChildren(form, out, this.compareCard(), this.vlsmCard());
    run();
  }

  /** Valeur affichée, ou bouton « afficher » quand les résultats sont cachés. */
  private value(text: string): HTMLElement {
    if (!this.hide) return el('span', { class: 'mono', text });
    const b = el('button', { class: 'reveal', text: 'afficher' });
    b.type = 'button';
    b.addEventListener('click', () => b.replaceWith(el('span', { class: 'mono', text })));
    return b;
  }

  private calcResults(raw: string): HTMLElement[] {
    const parsed = parseCidr(raw);
    if (typeof parsed === 'string') return [el('p', { class: 'field-error', text: parsed })];
    const a = analyse(parsed.ip, parsed.prefix);
    const facts: [string, string][] = [
      ['Masque', `${fmtIp(a.mask)} (/${a.prefix})`],
      ['Wildcard (ACL)', fmtIp(a.wildcard)],
      ['Adresse réseau', fmtCidr(a.network, a.prefix)],
      ['Broadcast', fmtIp(a.broadcast)],
      ['Plage utilisable', a.prefix === 32 ? fmtIp(a.ip) : `${fmtIp(a.first)} → ${fmtIp(a.last)}`],
      ['Adresses / hôtes', `${a.total.toLocaleString('fr-FR')} / ${a.usable.toLocaleString('fr-FR')}`],
      ['Octet intéressant', `${octetName(a.octet)}, bloc de ${a.block}`],
      ['L’adresse est', ROLE_LABEL[a.role](a.hostRank)],
      ['Type', `${KIND_LABEL[a.kind]} · classe ${a.cls}`],
    ];
    const dl = el('dl', { class: 'ip-facts' });
    for (const [k, v] of facts) dl.append(el('dt', { text: k }), el('dd', {}, this.value(v)));

    const bits = el(
      'table',
      { class: 'ip-bin' },
      el(
        'tbody',
        {},
        bitRow('Adresse', a.ip, a),
        bitRow('Masque', a.mask, a, `${a.prefix} bits à 1`),
        ...(this.hide ? [] : [bitRow('Réseau', a.network, a, 'IP ET masque'), bitRow('Broadcast', a.broadcast, a, 'réseau OU wildcard')]),
      ),
    );

    const list = stepsFor(a, this.method);
    const stepItems = () => list.map((s) => el('li', {}, el('b', { text: s.titre }), el('span', { text: s.detail })));
    const steps = el('ol', { class: 'ip-steps' }, ...(this.hide ? list.map((s) => el('li', {}, el('b', { text: s.titre }))) : stepItems()));
    const methodCard = el(
      'section',
      { class: 'card' },
      el('div', { class: 'card-head' }, el('h2', { text: methodLabel(this.method) }), this.methodSwitch(() => this.renderCalc())),
      steps,
    );
    if (this.hide) {
      const show = button('Afficher le détail', 'btn-sm', () => {
        steps.replaceChildren(...stepItems());
        show.remove();
      });
      methodCard.append(show);
    }

    const blocks = el('div', { class: 'ip-blocks' });
    const count = 256 / a.block;
    if (count > 64) {
      blocks.append(el('span', { class: 'muted small', text: `Bloc de ${a.block} : ${count} blocs dans l’octet.` }));
    } else {
      for (let m = 0; m < 256; m += a.block) {
        const chip = el('span', { class: `ip-block${m === a.blockStart && !this.hide ? ' ip-block-on' : ''}`, text: String(m) });
        chip.title = `${m} → ${m + a.block - 1}`;
        blocks.append(chip);
      }
    }

    const gw = a.role === 'hote' ? a.ip : a.first;
    const ios = [
      `! Interface d'un routeur dans ce réseau (${a.role === 'hote' ? 'l’adresse saisie' : 'la première adresse utilisable'})`,
      'interface GigabitEthernet0/0',
      ` ip address ${fmtIp(gw)} ${fmtIp(a.mask)}`,
      ' no shutdown',
      '!',
      '! Route statique vers ce réseau, depuis un autre routeur',
      `ip route ${fmtIp(a.network)} ${fmtIp(a.mask)} <prochain saut>`,
      '!',
      '! ACL standard qui autorise ce réseau (NAT, filtrage)',
      `access-list 1 permit ${fmtIp(a.network)} ${fmtIp(a.wildcard)}`,
    ];
    const warn: HTMLElement[] = [];
    if (a.role === 'reseau' || a.role === 'broadcast') {
      warn.push(el('p', { class: 'warn-text', text: `ip address ${fmtIp(a.ip)} ${fmtIp(a.mask)} serait refusé par IOS : « Bad mask /${a.prefix} for address ${fmtIp(a.ip)} ».` }));
    }
    if (a.prefix === 31) warn.push(el('p', { class: 'muted small', text: '/31 : vérifie que l’équipement le supporte avant de l’utiliser sur une liaison.' }));
    const cisco = el(
      'section',
      { class: 'card' },
      el('h2', { text: 'Côté Cisco' }),
      el('p', { class: 'muted small', text: 'IOS veut le masque en décimal pointé (pas de /n) ; une ACL attend la wildcard, pas le masque.' }),
      ...(this.hide ? [el('details', {}, el('summary', { text: 'Afficher les commandes' }), pre(ios))] : [pre(ios)]),
      ...warn,
    );

    return [
      el('section', { class: 'card' }, el('h2', { text: `Résultat pour ${fmtCidr(a.ip, a.prefix)}` }), dl),
      el(
        'section',
        { class: 'card' },
        el('h2', { text: 'En binaire' }),
        el('div', { class: 'table-wrap' }, bits),
        el('p', { class: 'muted small', text: 'En couleur : bits réseau. En gris : bits hôte. Encadré : l’octet intéressant.' }),
      ),
      methodCard,
      el('section', { class: 'card' }, el('h2', { text: `Blocs du ${octetName(a.octet)}` }), blocks),
      cisco,
    ];
  }

  private compareCard(): HTMLElement {
    const a = el('input', { class: 'pc-input' });
    a.value = this.calcInput;
    const b = el('input', { class: 'pc-input' });
    b.value = this.compareInput;
    for (const i of [a, b]) i.spellcheck = false;
    a.setAttribute('aria-label', 'Poste A');
    b.setAttribute('aria-label', 'Poste B');
    const out = el('div');
    const run = () => {
      this.compareInput = b.value;
      const x = parseCidr(a.value);
      const y = parseCidr(b.value);
      if (typeof x === 'string' || typeof y === 'string') {
        out.replaceChildren(el('p', { class: 'field-error', text: typeof x === 'string' ? x : (y as string) }));
        return;
      }
      const r = direct(x, y);
      const ax = analyse(x.ip, x.prefix);
      const ay = analyse(y.ip, y.prefix);
      out.replaceChildren(
        el('p', { class: 'mono small', text: `A : ${fmtIp(x.ip)} ET ${maskStr(x.prefix)} = ${fmtCidr(ax.network, x.prefix)}` }),
        el('p', { class: 'mono small', text: `B : ${fmtIp(y.ip)} ET ${maskStr(y.prefix)} = ${fmtCidr(ay.network, y.prefix)}` }),
        el('p', {
          class: r.ok ? 'ok-text' : 'warn-text',
          text: r.ok
            ? 'Même réseau : communication directe (ARP puis trame), s’ils sont dans le même VLAN.'
            : !r.aSeesB && !r.bSeesA
              ? 'Réseaux différents : il faut un routeur, chaque poste envoie à sa passerelle.'
              : 'Masques incohérents : un seul des deux voit l’autre dans son réseau. Corrige le masque.',
        }),
      );
    };
    for (const i of [a, b]) i.addEventListener('keydown', (e) => e.key === 'Enter' && run());
    return el(
      'section',
      { class: 'card' },
      el('h2', { text: 'Deux postes : même réseau ou routeur ?' }),
      el('div', { class: 'ip-row' }, a, b, button('Comparer', '', run)),
      out,
    );
  }

  private vlsmCard(): HTMLElement {
    const base = el('input', { class: 'pc-input' });
    base.value = this.vlsmBase;
    base.spellcheck = false;
    base.setAttribute('aria-label', 'Plage à découper');
    const needs = el('textarea', { class: 'pc-input ip-needs' });
    needs.value = this.vlsmNeeds;
    needs.rows = 5;
    needs.spellcheck = false;
    needs.setAttribute('aria-label', 'Besoins, un réseau par ligne');
    const out = el('div');
    const run = () => {
      this.vlsmBase = base.value;
      this.vlsmNeeds = needs.value;
      const b = parseCidr(base.value);
      if (typeof b === 'string') {
        out.replaceChildren(el('p', { class: 'field-error', text: b }));
        return;
      }
      const list = needs.value
        .split('\n')
        .map((l) => /^(.*?)\s*[:=]?\s*(\d+)\s*$/.exec(l.trim()))
        .filter((m): m is RegExpExecArray => !!m)
        .map((m, i) => ({ name: m[1].trim() || `LAN ${i + 1}`, hosts: Number(m[2]) }));
      if (!list.length) {
        out.replaceChildren(el('p', { class: 'field-error', text: 'Une ligne par réseau : « nom : nombre d’hôtes ».' }));
        return;
      }
      const res = vlsm(b.ip, b.prefix, list);
      if (!res) {
        const need = list.reduce((s, n) => s + sizeOf(prefixForHosts(n.hosts) ?? 0), 0);
        out.replaceChildren(el('p', { class: 'field-error', text: `La plage /${b.prefix} (${sizeOf(b.prefix)} adresses) est trop petite : il en faut au moins ${need}.` }));
        return;
      }
      const rows = res.allocs.map((x) =>
        el(
          'tr',
          {},
          el('td', { text: x.name }),
          el('td', { class: 'num', text: String(x.hosts) }),
          el('td', { class: 'mono', text: fmtCidr(x.network, x.prefix) }),
          el('td', { class: 'mono', text: maskStr(x.prefix) }),
          el('td', { class: 'mono', text: `${fmtIp(x.first)} → ${fmtIp(x.last)}` }),
          el('td', { class: 'mono', text: fmtIp(x.broadcast) }),
        ),
      );
      const table = el(
        'table',
        {},
        el('thead', {}, el('tr', {}, ...['Réseau', 'Hôtes', 'Préfixe', 'Masque', 'Plage utilisable', 'Broadcast'].map((h) => el('th', { text: h })))),
        el('tbody', {}, ...rows),
      );
      const ios = res.allocs.flatMap((x) => [`! ${x.name} : passerelle = première adresse utilisable`, ` ip address ${fmtIp(x.first)} ${maskStr(x.prefix)}`]);
      out.replaceChildren(
        el('p', { class: 'muted small', text: `Réservés du plus grand au plus petit. Réserve libre à partir de ${fmtIp(res.next)}.` }),
        el('div', { class: 'table-wrap' }, table),
        el('details', {}, el('summary', { text: 'Adresses des interfaces Cisco (passerelles)' }), pre(ios)),
      );
    };
    return el(
      'section',
      { class: 'card' },
      el('h2', { text: 'Planificateur VLSM' }),
      el('p', { class: 'muted small', text: 'La plage à découper, puis une ligne par réseau : « nom : nombre d’hôtes ».' }),
      el('div', { class: 'ip-row' }, base, button('Calculer le plan', '', run)),
      needs,
      out,
    );
  }

  /* ---------- Entraînement ---------- */

  private renderTrain(): void {
    if (this.series && this.index < this.series.length) this.renderQuestion();
    else if (this.series) this.renderEnd();
    else this.renderSetup();
  }

  private renderSetup(): void {
    const start = button('Lancer une série de 10 questions', 'btn-primary', () => this.startSeries());
    const count = el('span', { class: 'count' });
    const sync = () => {
      count.textContent = `${this.types.size}/${QTYPES.length}`;
      start.disabled = this.types.size === 0;
      this.saveTypes();
    };
    const groups = QGROUPS.map((g) => {
      const grid = el('div', { class: 'topic-grid' });
      for (const t of QTYPES.filter((q) => q.group === g.id)) {
        const box = el('input');
        box.type = 'checkbox';
        box.checked = this.types.has(t.id);
        box.addEventListener('change', () => {
          if (box.checked) this.types.add(t.id);
          else this.types.delete(t.id);
          sync();
        });
        const chip = this.progress ? [statusChip(this.progress.status(masteryId(t.id)))] : [];
        grid.append(el('label', { class: 'topic' }, box, el('span', {}, el('b', { text: t.label }), el('small', { text: t.detail }), ...chip)));
      }
      return el('div', { class: 'ip-group' }, el('h3', { text: g.label }), grid);
    });
    const modes: [ExamMode, string, string][] = [
      ['plan', 'Avec méthode', 'La méthode du cours est consultable avant de répondre.'],
      ['libre', 'Sans aide', 'Pas de méthode avant la réponse.'],
    ];
    const modeSwitch = el('div', { class: 'segmented' });
    modeSwitch.setAttribute('role', 'group');
    modeSwitch.setAttribute('aria-label', 'Niveau d’aide');
    for (const [m, label, hint] of modes) {
      const b = el('button', { text: label });
      b.type = 'button';
      b.title = hint;
      b.setAttribute('aria-selected', String(m === this.mode));
      b.setAttribute('aria-pressed', String(m === this.mode));
      b.addEventListener('click', () => {
        this.mode = m;
        this.renderSetup();
      });
      modeSwitch.append(b);
    }
    const best = this.progress?.bestScore(SERIES_ID);
    this.bodyEl.replaceChildren(
      el(
        'section',
        { class: 'card' },
        el('div', { class: 'card-head' }, el('h2', { text: 'Types de questions' }), count),
        ...groups,
        el(
          'div',
          { class: 'actions' },
          button('Tout cocher', 'btn-ghost', () => {
            this.types = new Set(QTYPES.map((t) => t.id));
            this.renderSetup();
          }),
          button('Seulement « Côté Cisco »', 'btn-ghost', () => {
            this.types = new Set(QTYPES.filter((t) => t.group === 'cisco').map((t) => t.id));
            this.renderSetup();
          }),
        ),
      ),
      el(
        'section',
        { class: 'card' },
        el('div', { class: 'card-head' }, el('h2', { text: 'Méthode de calcul' }), this.methodSwitch(() => this.renderSetup())),
        el('p', { class: 'muted small', text: METHODS.find((m) => m.id === this.method)!.detail }),
        el('p', { class: 'muted small', text: 'Les questions sont les mêmes ; la correction, les indices et la méthode affichée suivent la méthode choisie.' }),
      ),
      el(
        'section',
        { class: 'card' },
        el('h2', { text: 'Déroulement' }),
        renderMarkdown(
          [
            '- 10 questions **générées au hasard** : jamais deux fois la même série',
            '- chaque réponse est corrigée champ par champ, avec un **indice sur l’étape ratée** et la méthode complète',
            '- une question réussie sans consulter la méthode fait progresser sa **maîtrise** (visible ci-dessus et dans « Progression »)',
            `- une série avec **tous les types cochés** compte pour le classement (sans aide : points pleins, avec méthode : moitié)${best === undefined ? '' : ` ; ton meilleur score : **${best}/100**`}`,
          ].join('\n'),
        ),
        el('div', { class: 'actions' }, modeSwitch, start),
      ),
    );
    sync();
  }

  private startSeries(): void {
    this.seed = randomSeed();
    this.seriesMethod = this.method;
    this.series = generateSeries([...this.types], this.seed, 10, this.seriesMethod);
    this.index = 0;
    this.scores = [];
    this.startedAt = Date.now();
    this.recorded = false;
    this.methodShown = false;
    this.renderQuestion();
  }

  private renderQuestion(): void {
    // Question déjà corrigée (retour depuis un autre onglet) : on passe à la suivante.
    if (this.scores.length > this.index) {
      this.index = this.scores.length;
      this.renderTrain();
      return;
    }
    const q = this.series![this.index];
    const info = QTYPES.find((t) => t.id === q.type)!;
    const getters: (() => string)[] = [];
    const marks: HTMLElement[] = [];
    const form = el('form', { class: 'ip-qform' });
    q.fields.forEach((f, i) => {
      const id = `ipq-${this.index}-${i}`;
      const label = el('label', { class: 'ip-label', text: f.label });
      label.htmlFor = id;
      let control: HTMLInputElement | HTMLSelectElement;
      if (f.choices) {
        control = el('select', { class: 'select' });
        const empty = el('option', { text: '— choisir —' });
        empty.value = '';
        control.append(empty);
        for (const c of f.choices) {
          const o = el('option', { text: c });
          o.value = c;
          control.append(o);
        }
      } else {
        control = el('input', { class: 'pc-input' });
        control.placeholder = f.placeholder ?? '';
        control.autocomplete = 'off';
        control.spellcheck = false;
      }
      control.id = id;
      getters.push(() => control.value);
      const mark = el('div', { class: 'ip-mark' });
      marks.push(mark);
      form.append(el('div', { class: `ip-field${f.kind === 'cmd' ? ' ip-field-wide' : ''}` }, label, control, mark));
    });

    const explanation = el('div', { class: 'ip-explain' });
    const showMethod = () => {
      this.methodShown = true;
      explanation.replaceChildren(el('h3', { text: this.seriesMethod === 'pas' ? 'Méthode du pas' : 'Méthode de l’octet intéressant' }), el('ol', { class: 'ip-steps' }, ...q.explanation.map((x) => el('li', {}, renderMarkdown(x)))));
    };
    const submit = el('button', { class: 'btn btn-primary', text: 'Valider' });
    submit.type = 'submit';
    const actions = el('div', { class: 'actions' }, submit);
    if (this.mode === 'plan') actions.append(button('Voir la méthode', 'btn-ghost', showMethod));
    form.append(actions);
    const feedback = el('div');

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.scores.length > this.index) return;
      const answers = Object.fromEntries(q.fields.map((f, i) => [f.id, getters[i]()]));
      const results = checkAnswers(q, answers);
      const ok = results.every((r) => r.ok);
      this.scores.push(examScore(results.map((r) => r.ok)));
      if (this.progress) {
        if (ok) this.progress.recordSuccess(masteryId(q.type), this.methodShown);
        else this.progress.recordError(masteryId(q.type));
      }
      results.forEach((r, i) => {
        marks[i].replaceChildren(
          el('span', { class: r.ok ? 'ok-text' : 'warn-text', text: r.ok ? '✓' : `✗ attendu : ${r.expected}` }),
          ...(r.hint ? [el('small', { class: 'muted', text: r.hint })] : []),
        );
      });
      for (const c of form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) c.disabled = true;
      feedback.replaceChildren(
        el('p', { class: `verdict ${ok ? 'verdict-ok' : 'verdict-ko'}`, text: ok ? 'Bonne réponse' : `${results.filter((r) => r.ok).length}/${results.length} correct` }),
      );
      showMethod();
      const last = this.index === this.series!.length - 1;
      const next = button(last ? 'Voir le résultat' : 'Question suivante', 'btn-primary', () => {
        this.index++;
        this.methodShown = false;
        this.renderTrain();
      });
      actions.replaceChildren(next, ...(q.calc ? [button('Revoir dans la calculatrice', 'btn-ghost', () => this.openCalc(q.calc!))] : []));
      next.focus();
    });

    const bar = el('div', { class: 'bar' });
    const seg = el('span', { class: 'seg seg-maitrise' });
    seg.style.width = `${(this.index / this.series!.length) * 100}%`;
    bar.append(seg);
    this.bodyEl.replaceChildren(
      el(
        'section',
        { class: 'card ip-question' },
        el('div', { class: 'card-head' }, el('span', { class: 'tag', text: info.label }), el('span', { class: 'count', text: `Question ${this.index + 1}/${this.series!.length} · ${methodLabel(this.seriesMethod).toLowerCase()} · série n° ${this.seed}` })),
        bar,
        renderMarkdown(q.statement, 'consigne'),
        ...(q.pre ? [pre(q.pre)] : []),
        form,
        feedback,
        explanation,
      ),
      el(
        'div',
        { class: 'actions' },
        button('Abandonner la série', 'btn-ghost', () => {
          this.series = null;
          this.renderSetup();
        }),
      ),
    );
    form.querySelector<HTMLElement>('input, select')?.focus();
  }

  private renderEnd(): void {
    const series = this.series!;
    const timeMs = Date.now() - this.startedAt;
    const score = Math.round(this.scores.reduce((s, x) => s + x, 0) / Math.max(1, this.scores.length));
    const complete = this.types.size === QTYPES.length;
    if (complete && this.progress && !this.recorded) this.progress.recordExam(SERIES_ID, { score, mode: this.mode, timeMs });
    this.recorded = true;
    const perType = new Map<QType, number[]>();
    series.forEach((q, i) => perType.set(q.type, [...(perType.get(q.type) ?? []), this.scores[i]]));
    const stats = [...perType].map(([t, s]) =>
      el(
        'div',
        { class: 'stat' },
        el('span', { class: 'stat-label', text: QTYPES.find((x) => x.id === t)!.label }),
        el('span', { class: 'stat-value', text: `${Math.round(s.reduce((a, b) => a + b, 0) / s.length)} %` }),
      ),
    );
    this.bodyEl.replaceChildren(
      el(
        'section',
        { class: 'card' },
        el('h2', { text: `Résultat : ${score}/100` }),
        el('p', { class: 'muted', text: `Temps : ${formatTime(timeMs)} · ${this.mode === 'plan' ? 'avec méthode' : 'sans aide'} · ${methodLabel(this.seriesMethod).toLowerCase()} · série n° ${this.seed}` }),
        el('p', {
          class: 'muted small',
          text: complete
            ? 'Série complète : le score compte pour le classement (le meilleur est conservé).'
            : 'Série ciblée : elle fait progresser la maîtrise, mais ne compte pas pour le classement.',
        }),
        el('div', { class: 'stat-grid' }, ...stats),
        el(
          'div',
          { class: 'actions' },
          button('Nouvelle série', 'btn-primary', () => this.startSeries()),
          button('Changer les types', 'btn-ghost', () => {
            this.series = null;
            this.renderSetup();
          }),
        ),
      ),
    );
  }

  /* ---------- Mémo ---------- */

  private renderMemo(): void {
    const table = (head: string[], rows: string[][]) =>
      el(
        'div',
        { class: 'table-wrap' },
        el(
          'table',
          {},
          el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { text: h })))),
          el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', { class: 'mono', text: c }))))),
        ),
      );
    const octet = [8, 7, 6, 5, 4, 3, 2, 1, 0].map((n) => {
      const v = (0xff << (8 - n)) & 0xff;
      return [String(n), v.toString(2).padStart(8, '0'), String(v), String(256 - v)];
    });
    const cidr = Array.from({ length: 25 }, (_, i) => i + 8).map((p) => [
      `/${p}`,
      maskStr(p),
      fmtIp(wildcardOf(p)),
      sizeOf(p).toLocaleString('fr-FR'),
      p === 32 ? '1' : p === 31 ? '2 (point à point)' : (sizeOf(p) - 2).toLocaleString('fr-FR'),
    ]);
    const ranges = [
      ['10.0.0.0/8', 'privée', '10.0.0.0 → 10.255.255.255'],
      ['172.16.0.0/12', 'privée', '172.16.0.0 → 172.31.255.255 (172.32 est publique)'],
      ['192.168.0.0/16', 'privée', '192.168.0.0 → 192.168.255.255'],
      ['127.0.0.0/8', 'loopback', 'ping 127.0.0.1 teste la pile IP'],
      ['169.254.0.0/16', 'APIPA', 'pas de bail DHCP'],
      ['224.0.0.0/4', 'multicast', 'groupes (RIPv2 : 224.0.0.9)'],
      ['255.255.255.255', 'broadcast limité', 'jamais routé'],
      ['0.0.0.0/0', 'route par défaut', 'ip route 0.0.0.0 0.0.0.0 <saut>'],
    ];
    this.bodyEl.replaceChildren(
      el(
        'section',
        { class: 'card' },
        el('h2', { text: 'Méthode de l’octet intéressant en 8 étapes' }),
        renderMarkdown(
          [
            '- **1.** Écrire l’adresse et le masque (CIDR ou décimal pointé)',
            '- **2.** Repérer l’**octet intéressant** : premier octet du masque différent de 255',
            '- **3.** **Taille de bloc** = 256 − valeur du masque dans cet octet',
            '- **4.** Trouver le **multiple de bloc** inférieur ou égal à l’octet de l’adresse',
            '- **5.** **Réseau** : ce multiple, puis 0 dans les octets suivants',
            '- **6.** **Broadcast** : multiple + bloc − 1, puis 255 dans les octets suivants',
            '- **7.** **Hôtes** : de réseau + 1 à broadcast − 1, soit 2^h − 2 (sauf /31 et /32)',
            '- **8.** **Qualifier** : privée, publique ou spéciale ; hôte valide ou adresse réservée',
          ].join('\n'),
        ),
      ),
      el(
        'section',
        { class: 'card' },
        el('h2', { text: 'La méthode du pas en 5 étapes (/17 à /30)' }),
        renderMarkdown(
          [
            '- **1. Trouver le pas** : 4 pour /30, puis on double à chaque cran vers la gauche. À /24 l’octet est plein : on change d’octet et on repart à 2',
            '- **2. Écrire le masque** : `256 − pas`, posé dans l’octet coupé (le 4e pour /25 à /30, le 3e pour /17 à /23)',
            '- **3. Repérer l’octet de travail** : le seul octet du masque ni 255 ni 0. Les octets à 255 se recopient, ceux à 0 disparaissent',
            '- **4. Trouver le réseau** : `octet ÷ pas` → **tronquer** (jamais arrondir) → `× pas`. Les octets à droite passent à 0',
            '- **5. Déduire les 3 autres, puis vérifier** : première = réseau + 1, broadcast = réseau + pas − 1, dernière = broadcast − 1 (les +1 / −1 toujours sur le 4e octet). **VÉRIF** : l’adresse de départ est entre le réseau et le broadcast',
          ].join('\n'),
        ),
        pre([`4e octet : ${pasChain(25, 3)}`, `3e octet : ${pasChain(17, 2)}`]),
        el('h3', { text: 'Les erreurs à surveiller' }),
        renderMarkdown(
          [
            '- **Diviser par le masque** (252, 240, 224…) au lieu du pas (4, 16, 32…) : diviser par un nombre à 3 chiffres, c’est raté',
            '- **Arrondir** 2,68 en 3 : on tronque toujours vers le bas, même à 2,99',
            '- **Changer de pas** en cours de route : un seul pas par exercice',
            '- **2^(32 − préfixe) sous /24** : donne 512 ou 1024, inutilisable dans un octet ; `256 − masque` marche partout',
            '- **Calculer sur le 4e octet** alors que le masque coupe le 3e',
            '- **/25 est un piège** : pas et masque valent tous les deux 128, diviser par le masque y marche par coïncidence',
          ].join('\n'),
        ),
      ),
      el(
        'section',
        { class: 'card' },
        el('h2', { text: 'Côté Cisco' }),
        renderMarkdown(
          [
            '- `ip address 192.168.1.129 255.255.255.192` : masque **décimal pointé**, jamais /26',
            '- `ip route 172.16.16.0 255.255.240.0 10.0.0.2` : l’adresse du **réseau** (bits hôte à 0), sinon « %Inconsistent address and mask »',
            '- `access-list 1 permit 192.168.1.128 0.0.0.63` : la **wildcard** vaut 255 − chaque octet du masque',
            '- « Bad mask /26 for address … » : l’adresse saisie est le réseau ou le broadcast',
            '- « % … overlaps with GigabitEthernet0/0 » : deux interfaces dans des réseaux qui se recouvrent',
            '- la passerelle d’un PC est l’adresse de l’interface du routeur **dans le même réseau**',
          ].join('\n'),
        ),
      ),
      el('section', { class: 'card' }, el('h2', { text: 'Masques valides dans un octet' }), table(['Bits à 1', 'Binaire', 'Décimal', 'Bloc'], octet)),
      el('section', { class: 'card' }, el('h2', { text: 'Table CIDR' }), table(['Préfixe', 'Masque', 'Wildcard', 'Adresses', 'Hôtes'], cidr)),
      el('section', { class: 'card' }, el('h2', { text: 'Plages à connaître' }), table(['Plage', 'Type', 'À retenir'], ranges)),
      el(
        'section',
        { class: 'card' },
        el('h2', { text: 'Puissances de 2' }),
        table(['h', '2^h', '2^h − 2'], Array.from({ length: 13 }, (_, h) => [String(h), (2 ** h).toLocaleString('fr-FR'), h >= 2 ? (2 ** h - 2).toLocaleString('fr-FR') : '—'])),
      ),
    );
  }
}
