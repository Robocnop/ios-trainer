import depannage from '../../content/exercises/depannage.json';
import flash from '../../content/exercises/flash.json';
import scenarios from '../../content/exercises/scenarios.json';
import taches from '../../content/exercises/taches.json';
import type { Exercise, ExerciseType } from './types';

export const EXERCISES = [...flash, ...taches, ...depannage, ...scenarios] as unknown as Exercise[];

export const TYPE_INFO: Record<ExerciseType, { label: string; detail: string }> = {
  flash: { label: 'Flash', detail: 'Une question, une commande à taper.' },
  tache: { label: 'Configuration', detail: 'Atteindre une configuration ; seul l’état final compte.' },
  depannage: { label: 'Dépannage', detail: 'Trouver l’erreur avec les « show » et la corriger.' },
  scenario: { label: 'Scénario', detail: 'Petite topologie à configurer jusqu’à ce que le ping passe.' },
};
