// Barème du classement, partagé entre le Worker (sans build) et le client.
// Par exercice : max(meilleur sans plan, arrondi(meilleur avec plan / 2)).

// Les scores viennent du client : on les borne pour qu'une valeur forgée ne fausse pas le classement.
const clamp = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : undefined);

function bestOf(rec) {
  const by = rec.bestByMode;
  const libre = clamp(by && by.libre ? by.libre.score : undefined);
  const plan = clamp(by && by.plan ? by.plan.score : undefined);
  if (libre !== undefined || plan !== undefined) return { libre, plan };
  const best = clamp(rec.best);
  if (best === undefined) return {};
  return rec.bestMode === 'libre' ? { libre: best } : { plan: best };
}

export function exercisePoints(rec) {
  if (!rec || typeof rec !== 'object') return 0;
  const { libre, plan } = bestOf(rec);
  return Math.max(libre ?? 0, Math.round((plan ?? 0) / 2));
}

export function computeScore(data) {
  const exercises = data && typeof data === 'object' && data.exercises && typeof data.exercises === 'object' ? data.exercises : {};
  let points = 0;
  let parfaitsSansPlan = 0;
  let reussis = 0;
  for (const rec of Object.values(exercises)) {
    if (!rec || typeof rec !== 'object') continue;
    points += exercisePoints(rec);
    if (rec.status === 'reussi') reussis++;
    if (bestOf(rec).libre === 100) parfaitsSansPlan++;
  }
  return { points, parfaitsSansPlan, reussis };
}
