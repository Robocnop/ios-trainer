import { Device } from '../engine/device';
import { fmtIp } from '../engine/ip';
import { PcHost } from '../engine/network';
import type { World } from '../exercises/world';

const NS = 'http://www.w3.org/2000/svg';

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
}

const shortPort = (p: string) =>
  p.replace('GigabitEthernet', 'G').replace('FastEthernet', 'Fa');

// Flèche de longueur ±len le long d'un axe, avec une pointe en V.
function arrow(x1: number, y1: number, x2: number, y2: number): SVGPathElement {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const h = 5;
  const bx = x2 - ux * h;
  const by = y2 - uy * h;
  const d = `M${x1} ${y1}L${x2} ${y2}M${bx - uy * h * 0.8} ${by + ux * h * 0.8}L${x2} ${y2}L${bx + uy * h * 0.8} ${by - ux * h * 0.8}`;
  return svg('path', { d, class: 'topo-glyph' });
}

function icon(kind: 'router' | 'switch' | 'pc'): SVGGElement {
  const g = svg('g', { class: `topo-icon topo-${kind}` });
  if (kind === 'router') {
    g.append(svg('path', { d: 'M-30 -4V8A30 14 0 0 0 30 8V-4Z', class: 'topo-body' }));
    g.append(svg('ellipse', { cx: 0, cy: -4, rx: 30, ry: 14, class: 'topo-top' }));
    g.append(arrow(-18, -4, 18, -4), arrow(18, -4, -18, -4), arrow(0, -12, 0, 4), arrow(0, 4, 0, -12));
  } else if (kind === 'switch') {
    g.append(svg('path', { d: 'M-34 -4H24V12H-34Z', class: 'topo-body' }));
    g.append(svg('path', { d: 'M24 -4L34 -18V-2L24 12Z', class: 'topo-body' }));
    g.append(svg('path', { d: 'M-24 -18H34L24 -4H-34Z', class: 'topo-top' }));
    g.append(arrow(-18, -14, 18, -14), arrow(12, -8, -24, -8));
  } else {
    g.append(svg('rect', { x: -22, y: -20, width: 44, height: 30, rx: 3, class: 'topo-body' }));
    g.append(svg('rect', { x: -17, y: -15, width: 34, height: 20, rx: 1, class: 'topo-screen' }));
    g.append(svg('path', { d: 'M-4 10H4L6 15H-6Z', class: 'topo-body' }));
    g.append(svg('rect', { x: -14, y: 15, width: 28, height: 4, rx: 1.5, class: 'topo-body' }));
  }
  return g;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * Glisser-déposer d'un équipement, comme dans Packet Tracer. Sous 5 px de déplacement, rien ne bouge :
 * le clic garde son effet (ouvrir la CLI ou la configuration IP). Le schéma est redessiné à chaque mouvement,
 * d'où la lecture du SVG courant dans `host` plutôt que celui du premier rendu.
 */
function drag(e: PointerEvent, host: HTMLElement, id: string, width: number, height: number, onMove: (id: string, x: number, y: number) => void): void {
  if (e.button !== 0) return;
  const start = { x: e.clientX, y: e.clientY };
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 5) return;
    moved = true;
    ev.preventDefault();
    const ctm = host.querySelector('svg')?.getScreenCTM();
    if (!ctm) return;
    const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(ctm.inverse());
    onMove(id, Math.round(clamp(p.x, 45, width - 45)), Math.round(clamp(p.y, 40, height - 55)));
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

export function renderTopology(
  host: HTMLElement,
  world: World,
  selected: string,
  onSelect: (id: string) => void,
  onPc?: (id: string) => void,
  onMove?: (id: string, x: number, y: number) => void,
): void {
  const width = Math.max(800, ...world.specs.map((s) => (s.x ?? 400) + 60));
  const height = Math.max(310, ...world.specs.map((s) => (s.y ?? 170) + 95));
  const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, class: 'topology', role: 'img', 'aria-label': 'Topologie du scénario' });
  const pos = new Map(world.specs.map((s) => [s.id, { x: s.x ?? 400, y: s.y ?? 170 }]));
  const portUp = (node: string, iface: string): boolean => {
    const n = world.nodes.get(node);
    if (n instanceof PcHost) return world.network?.peerUp(node, iface) ?? false;
    const i = n?.find(iface);
    return !!n && !!i && n.state(i).protocol === 'up';
  };

  for (const [a, b] of world.exercise.links ?? []) {
    const [an, ai] = a.split(':');
    const [bn, bi] = b.split(':');
    const pa = pos.get(an)!;
    const pb = pos.get(bn)!;
    const upA = portUp(an, ai);
    const upB = portUp(bn, bi);
    root.append(svg('line', { x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, class: `topo-link ${upA && upB ? 'up' : 'down'}` }));
    for (const [p, q, iface, up] of [
      [pa, pb, ai, upA],
      [pb, pa, bi, upB],
    ] as const) {
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const len = Math.hypot(dx, dy) || 1;
      const lx = p.x + (dx / len) * 56;
      const ly = p.y + (dy / len) * 56;
      let nx = -dy / len;
      let ny = dx / len;
      if (ny > 0 || (ny === 0 && nx > 0)) {
        nx = -nx;
        ny = -ny;
      }
      root.append(svg('circle', { cx: lx, cy: ly, r: 6, class: `topo-led ${up ? 'up' : 'down'}` }));
      root.append(svg('text', { x: lx + nx * 18, y: ly + ny * 18 + 5, class: 'topo-port' }, shortPort(iface)));
    }
  }

  for (const spec of world.specs) {
    const p = pos.get(spec.id)!;
    const node = world.nodes.get(spec.id);
    const editablePc = !!onPc && node instanceof PcHost && !spec.verrouille;
    const clickable = node instanceof Device || editablePc;
    const g = svg('g', {
      class: `topo-node${spec.id === selected ? ' selected' : ''}${clickable ? ' clickable' : ''}`,
      transform: `translate(${p.x} ${p.y})`,
    });
    if (clickable) {
      g.setAttribute('tabindex', '0');
      g.setAttribute('role', 'button');
      g.setAttribute('aria-label', editablePc ? `Configurer l’adresse IP de ${spec.id}` : `Ouvrir la CLI de ${spec.id}`);
      const open = () => (editablePc ? onPc!(spec.id) : onSelect(spec.id));
      g.addEventListener('click', open);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
    }
    if (onMove) {
      g.classList.add('draggable');
      g.addEventListener('pointerdown', (e) => drag(e, host, spec.id, width, height, onMove));
    }
    g.append(svg('rect', { x: -44, y: -32, width: 88, height: 64, rx: 10, class: 'topo-hit' }));
    g.append(icon(spec.kind));
    const label = node instanceof Device ? node.hostname : spec.id;
    g.append(svg('text', { x: 0, y: 48, class: 'topo-label' }, label));
    if (spec.verrouille) g.append(svg('text', { x: 0, y: 66, class: 'topo-sub' }, 'préconfiguré'));
    if (editablePc && node instanceof PcHost && node.ip === null) g.append(svg('text', { x: 0, y: 66, class: 'topo-sub' }, 'IP à configurer'));
    if (node instanceof PcHost && node.ip !== null) {
      g.append(svg('text', { x: 0, y: 66, class: 'topo-sub' }, fmtIp(node.ip)));
      if (node.gateway !== null && !world.exercise.passerellesCachees) g.append(svg('text', { x: 0, y: 83, class: 'topo-sub' }, `gw ${fmtIp(node.gateway)}`));
    }
    root.append(g);
  }
  host.replaceChildren(root);
}
