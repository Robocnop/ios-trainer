export type ExerciseType = 'flash' | 'tache' | 'depannage' | 'scenario';

export interface DeviceSpec {
  id: string;
  kind: 'router' | 'switch' | 'pc';
  x?: number;
  y?: number;
  hostname?: string;
  setup?: string[];
  ip?: string;
  mask?: string;
  gateway?: string;
  verrouille?: boolean;
}

export type Check =
  | { type: 'hostname'; value: string }
  | { type: 'ifaceIp'; iface: string; ip: string; mask: string }
  | { type: 'ifaceUp'; iface: string }
  | { type: 'enablePass'; value: string }
  | { type: 'console'; password: string }
  | { type: 'description'; iface: string }
  | { type: 'domain'; value: string }
  | { type: 'rsa'; min: number }
  | { type: 'sshVersion'; value: number }
  | { type: 'user'; name: string; password: string }
  | { type: 'vty'; login?: 'local' | 'login'; transport?: 'ssh' }
  | { type: 'route'; net: string; mask: string; nextHop: string }
  | { type: 'noRoute'; net: string; mask: string; nextHop: string }
  | { type: 'acl'; list: number; net: string; wildcard: string }
  | { type: 'nat'; iface: string; side: 'inside' | 'outside' }
  | { type: 'natOverload'; list: number; iface: string }
  | { type: 'encap'; iface: string; vlan: number }
  | { type: 'vlan'; id: number; name?: string }
  | { type: 'access'; iface: string; vlan: number }
  | { type: 'trunk'; iface: string; allowed?: string }
  | { type: 'speed'; iface: string; value: string }
  | { type: 'duplex'; iface: string; value: string }
  | { type: 'saved' }
  | { type: 'ping'; from: string; to: string };

export type DeviceCheck = Check & { device?: string };

export interface Objective {
  texte: string;
  check: DeviceCheck;
}

export interface Expected {
  cmd: string;
  negated?: boolean;
  args?: Record<string, string>;
  words?: string[];
}

export interface Exercise {
  id: string;
  type: ExerciseType;
  titre: string;
  theme: string;
  source: string;
  consigne: string;
  appareil?: 'router' | 'switch';
  setup?: string[];
  devices?: DeviceSpec[];
  links?: [string, string][];
  attendu?: Expected[];
  objectifs?: Objective[];
  correction: string[] | Record<string, string[]>;
  explication: string;
  horsCours?: string;
  /** Les passerelles des PC sont à calculer : la topologie ne les affiche pas. */
  passerellesCachees?: boolean;
}
