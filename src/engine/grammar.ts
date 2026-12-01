import { COMMANDS, KEYWORD_HELP, UNSIMULATED_ENDS } from './data';
import type { ArgDef, CommandDef, DeviceKind, ModeId, PortKind } from './types';
import { isConfigMode } from './types';

export interface Terminal {
  cmd: CommandDef;
  negated: boolean;
}

interface NodeBase {
  children: GNode[];
  terminal: Terminal | null;
  unsimulatedEnd: boolean;
}

export interface KwNode extends NodeBase {
  kind: 'kw';
  word: string;
  help: string;
  phantom: boolean;
}

export interface ArgNode extends NodeBase {
  kind: 'arg';
  arg: ArgDef;
}

export type GNode = KwNode | ArgNode;

export interface Tree {
  children: GNode[];
}

export interface GrammarCtx {
  device: DeviceKind;
  mode: ModeId;
  port?: PortKind;
}

type SynTok =
  | { kind: 'kw'; alts: string[]; optional: boolean }
  | { kind: 'arg'; argIndex: number; optional: boolean };

export function parseSyntax(syntax: string): SynTok[] {
  const out: SynTok[] = [];
  let argIndex = 0;
  for (const raw of syntax.match(/\{[^}]*\}|\[[^\]]*\]|\S+/g) ?? []) {
    let t = raw;
    let optional = false;
    if (t.startsWith('[')) {
      optional = true;
      t = t.slice(1, -1).trim();
    }
    if (t.startsWith('{')) {
      out.push({ kind: 'kw', alts: t.slice(1, -1).split('|').map((x) => x.trim()), optional });
    } else if (t.startsWith('<')) {
      out.push({ kind: 'arg', argIndex: argIndex++, optional });
    } else {
      out.push({ kind: 'kw', alts: [t], optional });
    }
  }
  return out;
}

const newKw = (word: string, phantom: boolean): KwNode => ({
  kind: 'kw',
  word,
  help: '',
  phantom,
  children: [],
  terminal: null,
  unsimulatedEnd: false,
});

const sameArg = (a: ArgDef, b: ArgDef): boolean =>
  a.type === b.type && a.min === b.min && a.max === b.max;

const findKw = (list: GNode[], word: string): KwNode | undefined =>
  list.find((n): n is KwNode => n.kind === 'kw' && n.word.toLowerCase() === word.toLowerCase());

function insert(
  list: GNode[],
  toks: SynTok[],
  i: number,
  cmd: CommandDef,
  negated: boolean,
  owner: NodeBase | null,
): void {
  if (i === toks.length) {
    if (owner) owner.terminal ??= { cmd, negated };
    return;
  }
  const t = toks[i];
  if (t.optional && owner) owner.terminal ??= { cmd, negated };
  if (t.kind === 'kw') {
    for (const word of t.alts) {
      let n = findKw(list, word);
      if (!n) {
        n = newKw(word, false);
        list.push(n);
      }
      n.phantom = false;
      insert(n.children, toks, i + 1, cmd, negated, n);
    }
    return;
  }
  const arg = cmd.arguments[t.argIndex];
  let n = list.find((x): x is ArgNode => x.kind === 'arg' && sameArg(x.arg, arg));
  if (!n) {
    n = { kind: 'arg', arg, children: [], terminal: null, unsimulatedEnd: false };
    list.push(n);
  }
  insert(n.children, toks, i + 1, cmd, negated, n);
}

function walkPath(root: Tree, path: string, createPhantoms: boolean): GNode | null {
  let list = root.children;
  let node: GNode | null = null;
  for (const w of path.split(' ')) {
    if (w.startsWith('<')) {
      const type = w.slice(1, -1);
      node = list.find((n) => n.kind === 'arg' && n.arg.type === type) ?? null;
      if (!node) return null;
    } else {
      let k = findKw(list, w);
      if (!k) {
        if (!createPhantoms) return null;
        k = newKw(w, true);
        list.push(k);
      }
      node = k;
    }
    list = node.children;
  }
  return node;
}

function mirrorHelp(target: GNode[], source: GNode[]): void {
  for (const t of target) {
    const s =
      t.kind === 'kw'
        ? findKw(source, t.word)
        : source.find((x) => x.kind === 'arg' && sameArg(x.arg, t.arg));
    if (!s) continue;
    if (t.kind === 'kw' && s.kind === 'kw' && !t.help) t.help = s.help;
    mirrorHelp(t.children, s.children);
  }
}

function helpBuckets(ctx: GrammarCtx): Record<string, string>[] {
  const pick = (group: string, ...keys: (string | undefined)[]): Record<string, string>[] =>
    keys.flatMap((k) => (k && KEYWORD_HELP[group]?.[k] ? [KEYWORD_HELP[group][k]] : []));
  const { device, mode } = ctx;
  switch (mode) {
    case 'user':
      return [...pick('user', 'common', device), ...pick('show', 'common', device)];
    case 'priv':
      return [...pick('priv', 'common', device), ...pick('show', 'common', device, 'privOnly')];
    case 'global':
      return [...pick('config', 'common', device), ...pick('global', 'common', device)];
    case 'if':
      return [...pick('config', 'common', device), ...pick('if', 'common', ctx.port)];
    case 'subif':
      return [...pick('config', 'common', device), ...pick('if', 'common', 'subif')];
    default:
      return [...pick('config', 'common', device), ...pick(mode, 'common', device)];
  }
}

export function availableCommands(ctx: GrammarCtx): CommandDef[] {
  const port = ctx.mode === 'subif' ? 'subif' : ctx.port;
  return COMMANDS.filter(
    (c) =>
      c.appareils.includes(ctx.device) &&
      c.modes.includes(ctx.mode) &&
      (!c.portTypes || (port !== undefined && c.portTypes.includes(port))),
  );
}

function buildTree(ctx: GrammarCtx): Tree {
  const root: Tree = { children: [] };
  const cmds = availableCommands(ctx);
  for (const c of cmds) {
    insert(root.children, parseSyntax(c.syntaxe), 0, c, false, null);
    if (c.no && !c.no.startsWith('no ')) insert(root.children, parseSyntax(c.no), 0, c, true, null);
  }
  if (isConfigMode(ctx.mode)) {
    const negatable = cmds.filter((c) => c.no?.startsWith('no '));
    if (negatable.length) {
      const noNode = newKw('no', false);
      root.children.push(noNode);
      for (const c of negatable) {
        insert(noNode.children, parseSyntax(c.no!.slice(3)), 0, c, true, noNode);
        insert(noNode.children, parseSyntax(c.syntaxe), 0, c, true, noNode);
      }
    }
  }
  for (const bucket of helpBuckets(ctx)) {
    for (const [path, help] of Object.entries(bucket)) {
      const node = walkPath(root, path, true);
      if (node?.kind === 'kw') node.help = help;
    }
  }
  const noNode = findKw(root.children, 'no');
  if (noNode && !noNode.phantom) mirrorHelp(noNode.children, root.children);
  for (const path of UNSIMULATED_ENDS) {
    const node = walkPath(root, path, false);
    if (node && !node.terminal) node.unsimulatedEnd = true;
  }
  return root;
}

const cache = new Map<string, Tree>();

export function getTree(ctx: GrammarCtx): Tree {
  const key = `${ctx.device}|${ctx.mode}|${ctx.port ?? ''}`;
  let t = cache.get(key);
  if (!t) {
    t = buildTree(ctx);
    cache.set(key, t);
  }
  return t;
}
