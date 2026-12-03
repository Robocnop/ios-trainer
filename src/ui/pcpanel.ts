import { applyPcConfig, pcInputOf, suggestMask, validatePcConfig, type PcInput } from '../engine/pcconfig';
import type { PcHost } from '../engine/network';
import { el } from './panel';

const FIELDS: { key: keyof PcInput; label: string; placeholder: string }[] = [
  { key: 'ip', label: 'Adresse IPv4', placeholder: '192.168.1.10' },
  { key: 'mask', label: 'Masque de sous-réseau', placeholder: '255.255.255.0' },
  { key: 'gateway', label: 'Passerelle par défaut', placeholder: '192.168.1.1' },
];

/** Panneau « IP Configuration » d'un PC, validé avant d'être appliqué à l'hôte simulé. */
export function renderPcPanel(root: HTMLElement, id: string, pc: PcHost, onApply: () => void, onClose: () => void): void {
  const values = pcInputOf(pc);
  const inputs = {} as Record<keyof PcInput, HTMLInputElement>;
  const errors = {} as Record<keyof PcInput, HTMLElement>;
  const status = el('p', { class: 'small pc-status' });
  status.setAttribute('role', 'status');
  const form = el('form', { class: 'pc-form' });
  form.noValidate = true;
  let autoMask = values.ip === '' || values.mask === suggestMask(values.ip);

  for (const f of FIELDS) {
    const input = el('input', { class: 'seed-input pc-input' });
    input.type = 'text';
    input.value = values[f.key];
    input.placeholder = f.placeholder;
    input.autocomplete = 'off';
    input.spellcheck = false;
    inputs[f.key] = input;
    errors[f.key] = el('small', { class: 'field-error' });
    form.append(el('label', { class: 'pc-field' }, el('span', { text: f.label }), input, errors[f.key]));
  }
  inputs.ip.addEventListener('input', () => {
    const m = suggestMask(inputs.ip.value);
    if (autoMask && m) inputs.mask.value = m;
  });
  inputs.mask.addEventListener('input', () => (autoMask = false));

  const read = (): PcInput => ({ ip: inputs.ip.value, mask: inputs.mask.value, gateway: inputs.gateway.value });
  const apply = el('button', { class: 'btn btn-primary', text: 'Appliquer' });
  apply.type = 'submit';
  const close = el('button', { class: 'btn btn-ghost', text: 'Fermer' });
  close.type = 'button';
  close.addEventListener('click', onClose);
  form.append(el('div', { class: 'actions' }, apply, close));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const result = validatePcConfig(read());
    for (const f of FIELDS) {
      const msg = result.ok ? '' : (result.errors[f.key] ?? '');
      errors[f.key].textContent = msg;
      inputs[f.key].setAttribute('aria-invalid', String(!!msg));
    }
    if (!result.ok) {
      status.className = 'small pc-status pc-status-ko';
      status.textContent = 'Configuration refusée : corrige les champs signalés.';
      return;
    }
    applyPcConfig(pc, result.config);
    status.className = 'small pc-status pc-status-ok';
    status.textContent = result.config.ip === null ? 'Configuration IP effacée.' : 'Configuration appliquée.';
    onApply();
  });

  root.replaceChildren(
    el(
      'section',
      { class: 'card pc-panel' },
      el('header', { class: 'card-head' }, el('h3', { text: `${id} — Configuration IP` })),
      el('p', { class: 'muted small', text: 'Comme dans Packet Tracer (Desktop > IP Configuration). Laisse l’adresse vide pour effacer la configuration.' }),
      form,
      status,
    ),
  );
  inputs.ip.focus();
}
