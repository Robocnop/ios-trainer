import { el } from './panel';

/**
 * Mini Markdown pour les consignes : paragraphes (ligne vide), listes « - », **gras** et `code`.
 * Construit le DOM avec textContent : aucun HTML du contenu n'est interprété.
 */
export function renderMarkdown(source: string, className = ''): HTMLElement {
  const root = el('div', { class: `md${className ? ` ${className}` : ''}` });
  for (const block of source.trim().split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    if (lines.every((l) => l.startsWith('- '))) {
      root.append(el('ul', {}, ...lines.map((l) => el('li', {}, ...inline(l.slice(2))))));
    } else {
      const p = el('p');
      lines.forEach((l, i) => {
        if (i) p.append(el('br'));
        p.append(...inline(l));
      });
      root.append(p);
    }
  }
  return root;
}

function inline(text: string): (Node | string)[] {
  const out: (Node | string)[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    out.push(m[1] !== undefined ? el('code', { text: m[1] }) : el('strong', {}, ...inline(m[2])));
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
