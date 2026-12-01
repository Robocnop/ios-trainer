import { argLabel, couldStartArg, ifaceTypesFor, matchArg, type Tok } from './args';
import type { ArgNode, GNode, KwNode, Tree } from './grammar';
import type { CommandDef, DeviceKind } from './types';

export type { Tok };

export function tokenize(line: string): Tok[] {
  const out: Tok[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  return out;
}

export type ParseResult =
  | { kind: 'empty' }
  | {
      kind: 'ok';
      cmd: CommandDef;
      negated: boolean;
      args: string[];
      words: string[];
      tokens: Tok[];
    }
  | { kind: 'invalid'; pos: number }
  | { kind: 'incomplete' }
  | { kind: 'ambiguous'; text: string }
  | { kind: 'unsimulated'; path: string };

type Step =
  | { kind: 'node'; node: GNode; consumed: number; value?: string }
  | { kind: 'ambiguous' }
  | { kind: 'incomplete' }
  | { kind: 'fail'; pos: number };

const kwChildren = (list: GNode[]): KwNode[] => list.filter((n): n is KwNode => n.kind === 'kw');
const argChildren = (list: GNode[]): ArgNode[] => list.filter((n): n is ArgNode => n.kind === 'arg');

function step(list: GNode[], toks: Tok[], i: number, device: DeviceKind, line: string): Step {
  const t = toks[i];
  const low = t.text.toLowerCase();
  const kws = kwChildren(list);
  const exact = kws.find((k) => k.word.toLowerCase() === low);
  if (exact) return { kind: 'node', node: exact, consumed: 1 };
  const prefixed = kws.filter((k) => k.word.toLowerCase().startsWith(low));
  if (prefixed.length === 1) return { kind: 'node', node: prefixed[0], consumed: 1 };
  if (prefixed.length > 1) return { kind: 'ambiguous' };
  let best = t.start;
  let incomplete = false;
  for (const a of argChildren(list)) {
    const r = matchArg(a.arg, toks, i, device, line);
    if (r.ok) return { kind: 'node', node: a, consumed: r.consumed, value: r.value };
    if (r.incomplete) incomplete = true;
    else best = Math.max(best, r.pos);
  }
  if (incomplete) return { kind: 'incomplete' };
  return { kind: 'fail', pos: best };
}

interface Walk {
  node: GNode | null;
  list: GNode[];
  args: string[];
  words: string[];
  phantom: boolean;
}

type WalkResult =
  | ({ kind: 'walked' } & Walk)
  | { kind: 'invalid'; pos: number }
  | { kind: 'incomplete' }
  | { kind: 'ambiguous'; text: string }
  | { kind: 'unsimulated'; path: string };

function walk(tree: Tree, toks: Tok[], device: DeviceKind, line: string): WalkResult {
  let list = tree.children;
  let node: GNode | null = null;
  const args: string[] = [];
  const words: string[] = [];
  let i = 0;
  let phantom = false;
  while (i < toks.length) {
    const s = step(list, toks, i, device, line);
    if (s.kind === 'ambiguous') return { kind: 'ambiguous', text: line.slice(0, toks[i].end).trim() };
    if (s.kind === 'fail') return { kind: 'invalid', pos: s.pos };
    if (s.kind === 'incomplete') return { kind: 'incomplete' };
    node = s.node;
    i += s.consumed;
    if (node.kind === 'kw') {
      words.push(node.word);
      phantom ||= node.phantom;
    } else {
      args.push(s.value!);
    }
    // Les sous-mots d'un mot-clé non simulé ne sont connus que partiellement : sans eux, on ne peut plus valider.
    if (phantom && node.children.length === 0 && i < toks.length) {
      return { kind: 'unsimulated', path: words.join(' ') };
    }
    list = node.children;
  }
  return { kind: 'walked', node, list, args, words, phantom };
}

export function parse(tree: Tree, line: string, device: DeviceKind): ParseResult {
  const toks = tokenize(line);
  if (toks.length === 0) return { kind: 'empty' };
  const w = walk(tree, toks, device, line);
  if (w.kind !== 'walked') return w;
  if (w.phantom) return { kind: 'unsimulated', path: w.words.join(' ') };
  const node = w.node!;
  if (node.terminal) {
    return {
      kind: 'ok',
      cmd: node.terminal.cmd,
      negated: node.terminal.negated,
      args: w.args,
      words: w.words,
      tokens: toks,
    };
  }
  if (node.unsimulatedEnd) return { kind: 'unsimulated', path: line.trim() };
  return { kind: 'incomplete' };
}

export type HelpResult =
  | { kind: 'list'; entries: [string, string][]; cr: boolean; root: boolean }
  | { kind: 'words'; words: string[] }
  | { kind: 'unrecognized' }
  | { kind: 'invalid'; pos: number }
  | { kind: 'incomplete' }
  | { kind: 'ambiguous'; text: string }
  | { kind: 'unsimulated'; path: string };

function listEntries(list: GNode[], device: DeviceKind): [string, string][] {
  const args: [string, string][] = [];
  const kws: [string, string][] = [];
  for (const n of list) {
    if (n.kind === 'kw') {
      kws.push([n.word, n.help]);
    } else if (n.arg.type === 'interface' || n.arg.type === 'subinterface') {
      for (const t of ifaceTypesFor(device, '')) {
        if (n.arg.type === 'subinterface' && t.vlan) continue;
        if (!kws.some(([w]) => w === t.name)) kws.push([t.name, t.help]);
      }
    } else {
      const label = argLabel(n.arg);
      if (!args.some(([l]) => l === label)) args.push([label, n.arg.aide ?? '']);
    }
  }
  kws.sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return [...args, ...kws];
}

export function help(tree: Tree, line: string, device: DeviceKind): HelpResult {
  const toks = tokenize(line);
  const trailingSpace = line.length === 0 || /\s$/.test(line);
  const head = trailingSpace ? toks : toks.slice(0, -1);
  const w = walk(tree, head, device, line);
  if (w.kind === 'incomplete' && trailingSpace) {
    const last = head[head.length - 1];
    const type = ifaceTypesFor(device, /^[A-Za-z-]+/.exec(last.text)?.[0] ?? '')[0];
    if (type) {
      const range = type.vlan ? '<1-4094>' : '<0-0>';
      return { kind: 'list', entries: [[range, `${type.name} interface number`]], cr: false, root: false };
    }
  }
  if (w.kind !== 'walked') return w;
  if (w.phantom && w.list.length === 0) return { kind: 'unsimulated', path: w.words.join(' ') };
  if (trailingSpace) {
    const cr = !!(w.node && (w.node.terminal || w.node.unsimulatedEnd));
    return { kind: 'list', entries: listEntries(w.list, device), cr, root: head.length === 0 };
  }
  const prefix = toks[toks.length - 1].text.toLowerCase();
  const words: string[] = [];
  for (const k of kwChildren(w.list)) if (k.word.toLowerCase().startsWith(prefix)) words.push(k.word);
  for (const a of argChildren(w.list)) {
    if (a.arg.type === 'interface' || a.arg.type === 'subinterface') {
      for (const t of ifaceTypesFor(device, prefix)) if (!words.includes(t.name)) words.push(t.name);
    } else if (couldStartArg(a.arg, prefix)) {
      const label = argLabel(a.arg);
      if (!words.includes(label)) words.push(label);
    }
  }
  if (words.length === 0) return { kind: 'unrecognized' };
  words.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return { kind: 'words', words };
}

export function complete(tree: Tree, line: string, device: DeviceKind): string | null {
  if (line.length === 0 || /\s$/.test(line)) return null;
  const toks = tokenize(line);
  const last = toks[toks.length - 1];
  const w = walk(tree, toks.slice(0, -1), device, line);
  if (w.kind !== 'walked') return null;
  const low = last.text.toLowerCase();
  const kws = kwChildren(w.list);
  const exact = kws.find((k) => k.word.toLowerCase() === low);
  const prefixed = kws.filter((k) => k.word.toLowerCase().startsWith(low));
  const pick = exact ?? (prefixed.length === 1 ? prefixed[0] : null);
  if (pick) return line.slice(0, last.start) + pick.word + ' ';
  if (prefixed.length === 0 && /^[A-Za-z-]+$/.test(last.text)) {
    const hasIface = argChildren(w.list).some(
      (a) => a.arg.type === 'interface' || a.arg.type === 'subinterface',
    );
    const types = hasIface ? ifaceTypesFor(device, last.text) : [];
    if (types.length === 1) return line.slice(0, last.start) + types[0].name;
  }
  return null;
}

export interface Suggestion {
  cmd: CommandDef;
  negated: boolean;
  ghost: string;
}

const render = (n: GNode): string => (n.kind === 'kw' ? n.word : `<${n.arg.nom}>`);

function collect(start: GNode, head: string, out: Map<string, Suggestion>, depth = 0): void {
  if (start.kind === 'kw' && start.phantom) return;
  if (start.terminal) {
    const key = `${start.terminal.cmd.id}|${start.terminal.negated}`;
    const prev = out.get(key);
    if (!prev || prev.ghost.length > head.length) {
      out.set(key, { cmd: start.terminal.cmd, negated: start.terminal.negated, ghost: head });
    }
  }
  if (depth >= 8) return;
  for (const c of start.children) collect(c, `${head} ${render(c)}`, out, depth + 1);
}

export function suggest(tree: Tree, line: string, device: DeviceKind): Suggestion[] {
  const toks = tokenize(line);
  const trailing = line.length === 0 || /\s$/.test(line);
  const out = new Map<string, Suggestion>();
  const fromList = (list: GNode[], lead: string) => {
    for (const n of list) collect(n, lead + render(n), out);
  };
  if (trailing) {
    const w = walk(tree, toks, device, line);
    if (w.kind !== 'walked' || w.phantom) return [];
    if (w.node?.terminal) collect({ ...w.node, children: [] }, '', out);
    fromList(w.list, '');
  } else {
    const head = walk(tree, toks.slice(0, -1), device, line);
    if (head.kind !== 'walked' || head.phantom) return [];
    const last = toks[toks.length - 1].text.toLowerCase();
    const kws = kwChildren(head.list).filter((k) => !k.phantom && k.word.toLowerCase().startsWith(last));
    if (kws.length) {
      for (const k of kws) collect(k, k.word.slice(last.length), out);
    } else {
      const full = walk(tree, toks, device, line);
      if (full.kind !== 'walked' || full.phantom) return [];
      if (full.node?.terminal) collect({ ...full.node, children: [] }, '', out);
      fromList(full.list, ' ');
    }
  }
  return [...out.values()];
}

export function errorCandidates(tree: Tree, line: string, device: DeviceKind): CommandDef[] {
  const toks = tokenize(line);
  let list = tree.children;
  let node: GNode | null = null;
  for (let i = 0; i < toks.length; ) {
    const s = step(list, toks, i, device, line);
    if (s.kind !== 'node') break;
    node = s.node;
    i += s.consumed;
    list = node.children;
  }
  if (!node) return [];
  const found = new Map<string, Suggestion>();
  collect(node, '', found);
  return [...new Map([...found.values()].map((s) => [s.cmd.id, s.cmd])).values()];
}

export function formatHelpList(entries: [string, string][], cr: boolean): string[] {
  const width = Math.max(0, ...entries.map(([l]) => l.length));
  const out = entries.map(([l, h]) => `  ${l.padEnd(width)}  ${h}`.trimEnd());
  if (cr) out.push('  <cr>');
  return out;
}
