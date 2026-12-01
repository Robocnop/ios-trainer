import commandsJson from '../../content/commands.json';
import keywordsJson from '../../content/ios-keywords.json';
import type { CommandDef } from './types';

export type HelpBuckets = Record<string, Record<string, string>>;

export const COMMANDS = commandsJson.commands as unknown as CommandDef[];
export const THEMES = commandsJson.themes;

const kw = keywordsJson as unknown as Record<string, unknown>;

export const KEYWORD_HELP = Object.fromEntries(
  Object.entries(kw).filter(([k]) => !k.startsWith('_')),
) as Record<string, HelpBuckets>;

export const UNSIMULATED_ENDS = kw._finsNonSimulees as string[];
