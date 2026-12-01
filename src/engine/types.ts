export type ModeId = 'user' | 'priv' | 'global' | 'if' | 'subif' | 'line' | 'vlan';
export type DeviceKind = 'router' | 'switch';
export type PortKind = 'routed' | 'subif' | 'switchport' | 'svi';
export type ArgType =
  | 'ipv4'
  | 'mask'
  | 'wildcard'
  | 'interface'
  | 'subinterface'
  | 'vlanId'
  | 'vlanList'
  | 'aclStd'
  | 'word'
  | 'line'
  | 'number'
  | 'host';

export interface ArgDef {
  nom: string;
  type: ArgType;
  description: string;
  aide?: string;
  min?: number;
  max?: number;
}

export interface CommandDef {
  id: string;
  syntaxe: string;
  modes: ModeId[];
  versMode?: string | null;
  appareils: DeviceKind[];
  arguments: ArgDef[];
  no: string | null;
  description: string;
  theme: string;
  source: string | null;
  horsCours: boolean;
  doute?: string;
  portTypes?: PortKind[];
}

export const CONFIG_MODES: readonly ModeId[] = ['global', 'if', 'subif', 'line', 'vlan'];
export const isConfigMode = (m: ModeId): boolean => CONFIG_MODES.includes(m);
export const isExecMode = (m: ModeId): boolean => m === 'user' || m === 'priv';
