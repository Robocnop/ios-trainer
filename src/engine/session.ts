import type { Device, Iface, LineCfg } from './device';
import { getTree, type Tree } from './grammar';
import { HANDLERS } from './handlers';
import { complete, errorCandidates, formatHelpList, help, parse, suggest, tokenize, type Suggestion } from './parser';
import { configBody } from './show';
import type { CommandDef, ModeId } from './types';
import { isConfigMode, isExecMode } from './types';

export interface Pending {
  prompt: string;
  hidden: boolean;
  answer(input: string): string[];
}

export type LineRef = { kind: 'con' } | { kind: 'vty'; from: number; to: number };

export interface HandlerCtx {
  s: Session;
  d: Device;
  args: string[];
  words: string[];
  negated: boolean;
  out: string[];
  invalidAtLast(): void;
}

export type Handler = (c: HandlerCtx) => void;

export interface CommandEvent {
  cmd: CommandDef;
  negated: boolean;
  args: string[];
  line: string;
  mode: ModeId;
}

export type Outcome =
  | { kind: 'ok'; cmd: CommandDef; negated: boolean; args: string[]; words: string[] }
  | { kind: 'error'; candidates: CommandDef[] };

const SUB_MODES: ModeId[] = ['if', 'subif', 'line', 'vlan'];
const INVALID = "% Invalid input detected at '^' marker.";

export class Session {
  mode: ModeId = 'user';
  iface: string | null = null;
  lines: LineRef | null = null;
  vlan: number | null = null;
  booted = false;
  pending: Pending | null = null;
  readonly events: CommandEvent[] = [];
  lastOutcome: Outcome | null = null;
  /** Dernière ligne soumise et sa sortie (explication des erreurs d'adressage dans le panneau). */
  lastInput = '';
  lastOutput: string[] = [];
  private asyncMsgs: string[] = [];
  private readonly bootAt = Date.now();

  constructor(
    readonly device: Device,
    opts: { booted?: boolean } = {},
  ) {
    this.booted = opts.booted ?? false;
  }

  prompt(): string {
    if (!this.booted) return '';
    if (this.pending) return this.pending.prompt;
    return this.modePrompt();
  }

  modePrompt(): string {
    const h = this.device.hostname;
    const suffix: Record<ModeId, string> = {
      user: '>',
      priv: '#',
      global: '(config)#',
      if: '(config-if)#',
      subif: '(config-subif)#',
      line: '(config-line)#',
      vlan: '(config-vlan)#',
    };
    return h + suffix[this.mode];
  }

  get hiddenInput(): boolean {
    return !!this.pending?.hidden;
  }

  get historyKey(): 'exec' | 'config' {
    return isConfigMode(this.mode) ? 'config' : 'exec';
  }

  bootBanner(): string[] {
    return ['', 'Press RETURN to get started!', ''];
  }

  submit(line: string): string[] {
    this.lastOutcome = null;
    const out = this.dispatch(line);
    this.lastInput = line;
    this.lastOutput = out;
    return out;
  }

  private dispatch(line: string): string[] {
    if (!this.booted) return this.wake();
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      return p.answer(line);
    }
    return this.execute(line);
  }

  tree(mode: ModeId = this.mode): Tree {
    const port = mode === 'if' ? this.currentIface()?.kind : undefined;
    return getTree({ device: this.device.kind, mode, port });
  }

  currentIface(): Iface | undefined {
    return this.iface ? this.device.find(this.iface) : undefined;
  }

  currentLines(): LineCfg[] {
    const l = this.lines;
    if (!l) return [];
    return l.kind === 'con' ? [this.device.con] : this.device.vty.slice(l.from, l.to + 1);
  }

  enterMode(mode: ModeId): void {
    this.mode = mode;
    this.iface = null;
    this.lines = null;
    this.vlan = null;
  }

  enterIface(name: string, mode: 'if' | 'subif'): void {
    this.enterMode(mode);
    this.iface = name;
  }

  enterLines(ref: LineRef): void {
    this.enterMode('line');
    this.lines = ref;
  }

  enterVlan(id: number): void {
    this.enterMode('vlan');
    this.vlan = id;
  }

  endConfig(): void {
    this.enterMode('priv');
    this.asyncMsgs.push('%SYS-5-CONFIG_I: Configured from console by console');
  }

  exitMode(out: string[]): void {
    if (isExecMode(this.mode)) {
      const host = this.device.hostname;
      this.enterMode('user');
      this.booted = false;
      out.push('', '', '', '', '', `${host} con0 is now available`, '', '', '', '', '', '', 'Press RETURN to get started.', '');
      return;
    }
    if (this.mode === 'global') this.endConfig();
    else this.enterMode('global');
  }

  saveConfig(): void {
    this.device.startup = configBody(this.device);
  }

  timestamp(): string {
    const ms = Date.now() - this.bootAt;
    const h = Math.floor(ms / 3600000);
    const m = String(Math.floor(ms / 60000) % 60).padStart(2, '0');
    const s = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
    return `*Mar 1 ${h}:${m}:${s}.${String(ms % 1000).padStart(3, '0')}`;
  }

  ask(prompt: string, hidden: boolean, answer: (input: string) => string[]): void {
    this.pending = { prompt, hidden, answer };
  }

  requestEnable(): void {
    const secret = this.device.enableSecret ?? this.device.enablePassword;
    if (!secret) {
      this.enterMode('priv');
      return;
    }
    let tries = 0;
    const prompt = () =>
      this.ask('Password: ', true, (input) => {
        if (input === secret) {
          this.enterMode('priv');
          return [];
        }
        if (++tries >= 3) return ['% Bad secrets', ''];
        prompt();
        return [];
      });
    prompt();
  }

  private wake(): string[] {
    this.booted = true;
    this.enterMode('user');
    const con = this.device.con;
    if (con.login === 'login' && con.password) {
      const pw = con.password;
      let tries = 0;
      const prompt = () =>
        this.ask('Password: ', true, (input) => {
          if (input === pw) return [];
          if (++tries >= 3) {
            this.booted = false;
            return ['% Bad passwords', '', ...this.bootBanner()];
          }
          prompt();
          return [];
        });
      prompt();
      return ['', 'User Access Verification', ''];
    }
    if (con.login === 'local') {
      const askUser = () =>
        this.ask('Username: ', false, (user) => {
          this.ask('Password: ', true, (pw) => {
            if (this.device.users.get(user) === pw) return [];
            askUser();
            return ['% Login invalid', ''];
          });
          return [];
        });
      askUser();
      return ['', 'User Access Verification', ''];
    }
    return [];
  }

  execute(line: string): string[] {
    const promptLen = this.modePrompt().length;
    const before = this.device.snapshot();
    const out: string[] = [];
    this.asyncMsgs = [];
    this.run(line, 0, promptLen, out, false);
    return [...out, ...this.composeAsync(this.device.linkMessages(before))];
  }

  ctrlZ(): string[] {
    if (!this.booted || this.pending || !isConfigMode(this.mode)) return [];
    this.asyncMsgs = [];
    this.endConfig();
    return this.composeAsync([]);
  }

  private composeAsync(link: string[]): string[] {
    const msgs = [...this.asyncMsgs, ...link];
    const hasConfigMsg = this.asyncMsgs.length > 0;
    this.asyncMsgs = [];
    if (!msgs.length || !this.booted) return [];
    // Les messages de liaison s'affichent seuls ; l'invite n'est répétée que devant les messages de configuration.
    const block = hasConfigMsg ? [this.modePrompt()] : [''];
    for (const m of msgs) block.push(m, '');
    return block;
  }

  private parseWithFallback(mode: ModeId, line: string) {
    const kind = this.device.kind;
    const r = parse(this.tree(mode), line, kind);
    if (r.kind === 'ok' || r.kind === 'empty' || r.kind === 'unsimulated' || !SUB_MODES.includes(mode)) {
      return { r, fallback: false };
    }
    const g = parse(this.tree('global'), line, kind);
    if (g.kind === 'ok' || g.kind === 'unsimulated') return { r: g, fallback: true };
    if (g.kind === 'invalid' && r.kind === 'invalid' && g.pos > r.pos) return { r: g, fallback: false };
    return { r, fallback: false };
  }

  private run(line: string, offset: number, promptLen: number, out: string[], viaDo: boolean): void {
    const mode: ModeId = viaDo ? 'priv' : this.mode;
    const { r, fallback } = this.parseWithFallback(mode, line);
    const toks = tokenize(line);
    const caret = (pos: number) => ' '.repeat(promptLen + offset + pos) + '^';
    if (r.kind === 'invalid' || r.kind === 'incomplete' || r.kind === 'ambiguous') {
      const candidates = errorCandidates(this.tree(mode), line, this.device.kind);
      // Au-delà de quelques candidats, l'erreur ne vise pas une commande identifiable.
      this.lastOutcome = { kind: 'error', candidates: candidates.length <= 3 ? candidates : [] };
    }
    switch (r.kind) {
      case 'empty':
        return;
      case 'invalid':
        if (!viaDo && isExecMode(mode) && toks.length === 1 && r.pos === toks[0].start) {
          out.push(
            `Translating "${toks[0].text}"...domain server (255.255.255.255)`,
            '',
            '% Unknown command or computer name, or unable to find computer address',
            '',
          );
          return;
        }
        out.push(caret(r.pos), INVALID, '');
        return;
      case 'incomplete':
        out.push('% Incomplete command.', '');
        return;
      case 'ambiguous':
        out.push(`% Ambiguous command:  "${r.text}"`);
        return;
      case 'unsimulated':
        out.push(`% [IOS Trainer] "${r.path}" existe dans IOS mais n'est pas simulé ici (hors cours).`);
        return;
    }
    if (fallback) this.enterMode('global');
    if (r.cmd.id === 'do') {
      const restStart = toks[1].start;
      this.run(line.slice(restStart), offset + restStart, promptLen, out, true);
      return;
    }
    this.events.push({ cmd: r.cmd, negated: r.negated, args: r.args, line, mode });
    this.lastOutcome = { kind: 'ok', cmd: r.cmd, negated: r.negated, args: r.args, words: r.words };
    const ctx: HandlerCtx = {
      s: this,
      d: this.device,
      args: r.args,
      words: r.words,
      negated: r.negated,
      out,
      invalidAtLast: () => out.push(caret(toks[toks.length - 1].start), INVALID, ''),
    };
    if (!viaDo) {
      HANDLERS[r.cmd.id](ctx);
      return;
    }
    const saved = { mode: this.mode, iface: this.iface, lines: this.lines, vlan: this.vlan };
    HANDLERS[r.cmd.id](ctx);
    Object.assign(this, saved);
  }

  private splitDo(line: string): { rest: string; offset: number } | null {
    if (!isConfigMode(this.mode)) return null;
    const m = /^(\s*do\s+)/i.exec(line);
    return m ? { rest: line.slice(m[1].length), offset: m[1].length } : null;
  }

  help(line: string): string[] {
    if (!this.booted || this.pending) return [];
    const promptLen = this.modePrompt().length;
    const split = this.splitDo(line);
    const mode: ModeId = split ? 'priv' : this.mode;
    const text = split ? split.rest : line;
    const offset = split?.offset ?? 0;
    let r = help(this.tree(mode), text, this.device.kind);
    if (r.kind !== 'list' && r.kind !== 'words' && SUB_MODES.includes(mode)) {
      const g = help(this.tree('global'), text, this.device.kind);
      if (g.kind === 'list' || g.kind === 'words') r = g;
    }
    switch (r.kind) {
      case 'list': {
        const header =
          r.root && isExecMode(mode) ? ['Exec commands:'] : r.root && mode === 'global' ? ['Configure commands:'] : [];
        return [...header, ...formatHelpList(r.entries, r.cr), ''];
      }
      case 'words':
        return [r.words.map((w) => `${w}  `).join(''), ''];
      case 'unrecognized':
        return ['% Unrecognized command'];
      case 'invalid':
        return [' '.repeat(promptLen + offset + r.pos) + '^', INVALID, ''];
      case 'incomplete':
        return ['% Incomplete command.', ''];
      case 'ambiguous':
        return [`% Ambiguous command:  "${r.text}"`];
      case 'unsimulated':
        return [`% [IOS Trainer] "${r.path}" existe dans IOS mais n'est pas simulé ici (hors cours).`];
    }
  }

  suggestions(line: string): Suggestion[] {
    if (!this.booted || this.pending) return [];
    const split = this.splitDo(line);
    if (split) return suggest(this.tree('priv'), split.rest, this.device.kind);
    const own = suggest(this.tree(), line, this.device.kind);
    if (own.length || !SUB_MODES.includes(this.mode)) return own;
    return suggest(this.tree('global'), line, this.device.kind);
  }

  complete(line: string): string | null {
    if (!this.booted || this.pending) return null;
    const split = this.splitDo(line);
    if (split) {
      const c = complete(this.tree('priv'), split.rest, this.device.kind);
      return c === null ? null : line.slice(0, split.offset) + c;
    }
    const c = complete(this.tree(), line, this.device.kind);
    if (c !== null || !SUB_MODES.includes(this.mode)) return c;
    return complete(this.tree('global'), line, this.device.kind);
  }
}
