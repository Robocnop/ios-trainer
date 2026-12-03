import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import type { Session } from '../engine/session';
import type { Coach } from '../learn/coach';

// Taille d'historique par défaut d'IOS (terminal history size 10), une pile pour EXEC et une pour la config.
const HISTORY_SIZE = 10;
const TRAINER_NOTE = '% [IOS Trainer]';

export class CliTerminal {
  readonly term: Terminal;
  private readonly fitAddon = new FitAddon();
  private readonly resizeObserver: ResizeObserver;
  private buf = '';
  private cur = 0;
  private at = 0;
  private promptText = '';
  private readonly history = { exec: [] as string[], config: [] as string[] };
  private histIdx = -1;
  private draft = '';
  private moreHandler: ((key: string) => void) | null = null;
  private busy = false;
  private usedHelp = false;
  private ghostText = '';

  constructor(
    container: HTMLElement,
    private readonly session: Session,
    private readonly coach: Coach | null = null,
    private readonly onInput: (line: string) => void = () => undefined,
    private readonly onSubmitted: () => void = () => undefined,
  ) {
    this.term = new Terminal({
      cursorBlink: true,
      fontFamily: '"Courier New", Courier, monospace',
      fontSize: 15,
      scrollback: 5000,
      theme: { background: '#000000', foreground: '#ffffff', cursor: '#ffffff' },
    });
    this.term.loadAddon(this.fitAddon);
    this.term.open(container);
    this.fit();
    this.resizeObserver = new ResizeObserver(() => this.fit());
    this.resizeObserver.observe(container);
    this.term.onData((data) => this.onData(data));
    this.output(session.booted ? [] : session.bootBanner(), () => this.showPrompt());
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.term.dispose();
  }

  fit(): void {
    try {
      this.fitAddon.fit();
      // Les sorties IOS sont mises en forme pour 80 colonnes : on réduit la police plutôt que de les couper.
      const opts = this.term.options;
      while (this.term.cols < 80 && (opts.fontSize ?? 15) > 11) {
        opts.fontSize = (opts.fontSize ?? 15) - 1;
        this.fitAddon.fit();
      }
      while (this.term.cols >= 96 && (opts.fontSize ?? 15) < 15) {
        opts.fontSize = (opts.fontSize ?? 15) + 1;
        this.fitAddon.fit();
        if (this.term.cols < 80) {
          opts.fontSize -= 1;
          this.fitAddon.fit();
          break;
        }
      }
    } catch {
      /* conteneur masqué : la taille sera recalculée à l'affichage */
    }
  }

  focus(): void {
    this.term.focus();
  }

  /** Envoie une touche comme si elle venait du clavier (barre de touches sur téléphone). */
  press(data: string): void {
    this.onData(data);
    this.term.focus();
  }

  private get visible(): string {
    return this.session.hiddenInput ? '' : this.buf;
  }

  private moveTo(target: number): void {
    const cols = this.term.cols;
    const dr = Math.floor(target / cols) - Math.floor(this.at / cols);
    if (dr < 0) this.term.write(`\x1b[${-dr}A`);
    if (dr > 0) this.term.write(`\x1b[${dr}B`);
    this.term.write(`\x1b[${(target % cols) + 1}G`);
    this.at = target;
  }

  /** Redessine la ligne en cours, par exemple après un changement de niveau d'aide. */
  refresh(): void {
    if (!this.busy && !this.moreHandler) this.redraw();
  }

  private redraw(): void {
    const start = this.promptText.length;
    this.moveTo(start);
    const text = this.visible;
    const atEnd = this.cur === this.buf.length;
    this.ghostText =
      this.coach && !this.session.hiddenInput && atEnd ? this.coach.ghost(this.session, this.buf) : '';
    this.term.write(text + (this.ghostText ? `\x1b[90m${this.ghostText}\x1b[0m` : '') + '\x1b[J');
    this.at = start + text.length + this.ghostText.length;
    this.onInput(this.session.hiddenInput ? '' : this.buf);
    // xterm laisse le curseur en attente de retour à la ligne en fin de colonne : on le force.
    if (this.at > 0 && this.at % this.term.cols === 0) this.term.write(' \b');
    this.moveTo(start + (this.session.hiddenInput ? 0 : this.cur));
  }

  private showPrompt(keepBuffer = false): void {
    if (!keepBuffer) {
      this.buf = '';
      this.cur = 0;
    }
    this.histIdx = -1;
    this.promptText = this.session.prompt();
    this.term.write(this.promptText);
    this.at = this.promptText.length;
    this.redraw();
    this.busy = false;
  }

  private output(lines: string[], done: () => void): void {
    const page = Math.max(1, this.term.rows - 1);
    let i = 0;
    const flush = (n: number) => {
      for (const l of lines.slice(i, i + n)) {
        this.term.write((l.startsWith(TRAINER_NOTE) ? `\x1b[33m${l}\x1b[0m` : l) + '\r\n');
      }
      i = Math.min(lines.length, i + n);
    };
    if (lines.length <= page) {
      flush(lines.length);
      done();
      return;
    }
    flush(page);
    const more = () => {
      this.term.write(' --More-- ');
      this.moreHandler = (key) => {
        this.term.write('\r\x1b[K');
        if (key === ' ') flush(page);
        else if (key === '\r') flush(1);
        else i = lines.length;
        if (i >= lines.length) {
          this.moreHandler = null;
          done();
        } else {
          more();
        }
      };
    };
    more();
  }

  private onData(data: string): void {
    if (data.startsWith('\x1b')) {
      this.onKey(data);
      return;
    }
    for (const ch of data) this.onKey(ch);
  }

  private onKey(key: string): void {
    if (this.moreHandler) {
      this.moreHandler(key);
      return;
    }
    if (this.busy) return;
    const hidden = this.session.hiddenInput;
    switch (key) {
      case '\r':
        this.enter();
        return;
      case '\x7f':
      case '\b':
        if (this.cur > 0) {
          this.buf = this.buf.slice(0, this.cur - 1) + this.buf.slice(this.cur);
          this.cur--;
          this.redraw();
        }
        return;
      case '\x1b[3~':
      case '\x04':
        this.buf = this.buf.slice(0, this.cur) + this.buf.slice(this.cur + 1);
        this.redraw();
        return;
      case '\t':
        if (!hidden && this.helpAllowed()) this.tab();
        return;
      case '?':
        if (hidden) break;
        if (this.helpAllowed()) this.help();
        return;
      case '\x1b[A':
      case '\x10':
        this.historyStep(1);
        return;
      case '\x1b[B':
      case '\x0e':
        this.historyStep(-1);
        return;
      case '\x1b[D':
      case '\x02':
        this.cur = Math.max(0, this.cur - 1);
        this.redraw();
        return;
      case '\x1b[C':
      case '\x06':
        if (this.cur === this.buf.length && this.ghostText) {
          this.acceptGhost();
          return;
        }
        this.cur = Math.min(this.buf.length, this.cur + 1);
        this.redraw();
        return;
      case '\x01':
      case '\x1b[H':
      case '\x1bOH':
        this.cur = 0;
        this.redraw();
        return;
      case '\x05':
      case '\x1b[F':
      case '\x1bOF':
        this.cur = this.buf.length;
        this.redraw();
        return;
      case '\x15':
        this.buf = this.buf.slice(this.cur);
        this.cur = 0;
        this.redraw();
        return;
      case '\x17': {
        const left = this.buf.slice(0, this.cur).replace(/\S+\s*$/, '');
        this.buf = left + this.buf.slice(this.cur);
        this.cur = left.length;
        this.redraw();
        return;
      }
      case '\x1a':
      case '\x03':
        this.interrupt(key === '\x1a' ? '^Z' : '^C');
        return;
    }
    if (key.length !== 1 || key < ' ') return;
    this.buf = this.buf.slice(0, this.cur) + key + this.buf.slice(this.cur);
    this.cur++;
    this.redraw();
  }

  private endOfLine(): void {
    this.moveTo(this.promptText.length + this.visible.length);
    if (this.ghostText) {
      this.term.write('\x1b[J');
      this.ghostText = '';
    }
  }

  private enter(): void {
    const line = this.buf;
    this.endOfLine();
    this.term.write('\r\n');
    const s = this.session;
    if (s.booted && !s.pending && line.trim()) {
      const list = this.history[s.historyKey];
      if (list[list.length - 1] !== line) list.push(line);
      if (list.length > HISTORY_SIZE) list.shift();
    }
    this.busy = true;
    const lines = s.submit(line);
    this.coach?.record(s.lastOutcome, this.usedHelp);
    this.usedHelp = false;
    this.output(lines, () => this.showPrompt());
    this.onSubmitted();
  }

  private helpAllowed(): boolean {
    return !this.coach || !this.session.booted || this.coach.allowsHelp(this.session, this.buf);
  }

  private acceptGhost(): void {
    const literal = this.ghostText.split('<')[0];
    if (!literal) return;
    this.buf += literal;
    this.cur = this.buf.length;
    this.usedHelp = true;
    this.redraw();
  }

  private tab(): void {
    const c = this.session.complete(this.buf);
    if (c === null) return;
    this.usedHelp = true;
    this.buf = c;
    this.cur = c.length;
    this.redraw();
  }

  private help(): void {
    this.endOfLine();
    this.term.write('?\r\n');
    this.busy = true;
    this.usedHelp = true;
    this.output(this.session.help(this.buf), () => {
      this.cur = this.buf.length;
      this.showPrompt(true);
    });
  }

  private interrupt(echo: string): void {
    const s = this.session;
    if (!s.booted) return;
    this.endOfLine();
    this.term.write(echo + '\r\n');
    this.busy = true;
    this.output(s.ctrlZ(), () => this.showPrompt());
  }

  private historyStep(dir: 1 | -1): void {
    if (this.session.hiddenInput || !this.session.booted) return;
    const list = this.history[this.session.historyKey];
    const next = this.histIdx + dir;
    if (next < -1 || next >= list.length) return;
    if (this.histIdx === -1) this.draft = this.buf;
    this.histIdx = next;
    this.buf = next === -1 ? this.draft : list[list.length - 1 - next];
    this.cur = this.buf.length;
    this.redraw();
  }
}
