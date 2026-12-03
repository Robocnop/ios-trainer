import { describe, expect, it } from 'vitest';
import { Device } from '../src/engine/device';
import { Session } from '../src/engine/session';

function boot(device = Device.router()): Session {
  const s = new Session(device);
  s.submit('');
  return s;
}

function run(s: Session, ...lines: string[]): string[] {
  return lines.flatMap((l) => s.submit(l));
}

describe('modes et prompts', () => {
  it('enchaîne user → priv → config → interface → end', () => {
    const s = boot();
    expect(s.prompt()).toBe('Router>');
    run(s, 'en');
    expect(s.prompt()).toBe('Router#');
    const conf = run(s, 'conf t');
    expect(conf).toContain('Enter configuration commands, one per line.  End with CNTL/Z.');
    expect(s.prompt()).toBe('Router(config)#');
    run(s, 'int g0/0');
    expect(s.prompt()).toBe('Router(config-if)#');
    const end = run(s, 'end');
    expect(s.prompt()).toBe('Router#');
    expect(end).toContain('%SYS-5-CONFIG_I: Configured from console by console');
  });

  it('exit remonte d’un niveau', () => {
    const s = boot();
    run(s, 'en', 'conf t', 'line vty 0 4');
    expect(s.prompt()).toBe('Router(config-line)#');
    run(s, 'exit');
    expect(s.prompt()).toBe('Router(config)#');
    run(s, 'exit');
    expect(s.prompt()).toBe('Router#');
  });

  it('Ctrl+Z revient en mode privilégié', () => {
    const s = boot();
    run(s, 'en', 'conf t', 'int g0/1');
    s.ctrlZ();
    expect(s.prompt()).toBe('Router#');
  });

  it('hostname change le prompt immédiatement', () => {
    const s = boot();
    run(s, 'en', 'conf t', 'hostname R1');
    expect(s.prompt()).toBe('R1(config)#');
    run(s, 'no hostname');
    expect(s.prompt()).toBe('Router(config)#');
  });

  it('une commande globale tapée en mode interface ramène en (config)', () => {
    const s = boot();
    run(s, 'en', 'conf t', 'int g0/0', 'hostname R1');
    expect(s.prompt()).toBe('R1(config)#');
  });

  it('do exécute une commande privilégiée sans quitter le mode', () => {
    const s = boot();
    run(s, 'en', 'conf t', 'int g0/0');
    const out = run(s, 'do sh ip int br');
    expect(out[0]).toMatch(/^Interface\s+IP-Address/);
    expect(s.prompt()).toBe('Router(config-if)#');
  });

  it('le ^ tient compte du prompt et de do', () => {
    const s = boot();
    run(s, 'en', 'conf t');
    const out = run(s, 'do shw run');
    expect(out[0]).toBe(' '.repeat('Router(config)#do '.length) + '^');
  });

  it('commande inconnue en mode utilisateur', () => {
    const s = boot();
    expect(run(s, 'bonjour')).toEqual([
      'Translating "bonjour"...domain server (255.255.255.255)',
      '',
      '% Unknown command or computer name, or unable to find computer address',
      '',
    ]);
  });
});

describe('session type du cours', () => {
  it('en → conf t → int g0/0 → ip add → no sh → end → sh ip int br', () => {
    const s = boot();
    run(s, 'en', 'conf t', 'int g0/0', 'ip add 192.168.1.1 255.255.255.0');
    const up = run(s, 'no sh');
    expect(up).toContain('%LINK-5-CHANGED: Interface GigabitEthernet0/0, changed state to up');
    expect(up).toContain('%LINEPROTO-5-UPDOWN: Line protocol on Interface GigabitEthernet0/0, changed state to up');
    run(s, 'end');
    const brief = run(s, 'sh ip int br');
    expect(brief[1]).toBe(
      'GigabitEthernet0/0     192.168.1.1     YES manual up                    up ',
    );
    expect(brief[2]).toMatch(/^GigabitEthernet0\/1\s+unassigned\s+YES unset\s+administratively down down $/);
  });

  it('show running-config reflète l’état', () => {
    const s = boot();
    run(s, 'en', 'conf t', 'hostname R1', 'int g0/0', 'ip add 192.168.1.1 255.255.255.0', 'no sh', 'end');
    const cfg = run(s, 'sh run');
    expect(cfg).toContain('hostname R1');
    const i = cfg.indexOf('interface GigabitEthernet0/0');
    expect(cfg.slice(i, i + 5)).toEqual([
      'interface GigabitEthernet0/0',
      ' ip address 192.168.1.1 255.255.255.0',
      ' duplex auto',
      ' speed auto',
      '!',
    ]);
  });

  it('copy running-config startup-config demande le nom puis sauvegarde', () => {
    const s = boot();
    run(s, 'en');
    expect(run(s, 'show startup-config')).toEqual(['startup-config is not present']);
    run(s, 'copy run start');
    expect(s.prompt()).toBe('Destination filename [startup-config]? ');
    expect(run(s, '')).toEqual(['Building configuration...', '[OK]']);
    expect(run(s, 'sh start')[0]).toMatch(/^Using \d+ bytes$/);
  });

  it('routes statiques et route par défaut', () => {
    const s = boot();
    run(
      s,
      'en',
      'conf t',
      'int g0/0',
      'ip add 192.168.1.1 255.255.255.0',
      'no sh',
      'exit',
      'ip route 192.168.2.0 255.255.255.0 192.168.1.2',
      'ip route 0.0.0.0 0.0.0.0 192.168.1.2',
      'end',
    );
    const routes = run(s, 'sh ip route');
    expect(routes).toContain('Gateway of last resort is 192.168.1.2 to network 0.0.0.0');
    expect(routes).toContain('S*   0.0.0.0/0 [1/0] via 192.168.1.2');
    expect(routes).toContain('     192.168.1.0/24 is variably subnetted, 2 subnets, 2 masks');
    expect(routes).toContain('C       192.168.1.0/24 is directly connected, GigabitEthernet0/0');
    expect(routes).toContain('L       192.168.1.1/32 is directly connected, GigabitEthernet0/0');
    expect(routes).toContain('S    192.168.2.0/24 [1/0] via 192.168.1.2');
  });

  it('IP sur sous-interface refusée sans encapsulation', () => {
    const s = boot();
    run(s, 'en', 'conf t', 'int g0/0.10');
    expect(s.prompt()).toBe('Router(config-subif)#');
    const out = run(s, 'ip add 192.168.10.1 255.255.255.0');
    expect(out[0]).toMatch(/^% Configuring IP routing on a LAN subinterface/);
    run(s, 'encapsulation dot1Q 10', 'ip add 192.168.10.1 255.255.255.0');
    expect(s.currentIface()!.ip).not.toBeNull();
  });

  it('mot de passe enable demandé et vérifié', () => {
    const s = boot();
    run(s, 'en', 'conf t', 'enable secret cisco', 'end', 'disable', 'enable');
    expect(s.prompt()).toBe('Password: ');
    expect(s.hiddenInput).toBe(true);
    run(s, 'faux');
    expect(s.prompt()).toBe('Password: ');
    run(s, 'cisco');
    expect(s.prompt()).toBe('Router#');
  });

  it('SSH : clés RSA demandent un hostname et un domaine', () => {
    const s = boot();
    run(s, 'en', 'conf t');
    expect(run(s, 'crypto key generate rsa')[0]).toBe('% Please define a hostname other than Router.');
    run(s, 'hostname MyRouter', 'ip domain-name mydomain.com', 'crypto key generate rsa');
    expect(s.prompt()).toBe('How many bits in the modulus [512]: ');
    run(s, '1024');
    run(s, 'ip ssh version 2');
    expect(s.device.sshVersion).toBe(2);
  });
});

describe('switch', () => {
  it('VLAN, accès, trunk et vérifications', () => {
    const s = boot(Device.switch());
    run(s, 'en', 'conf t', 'vlan 10', 'name Ventes', 'exit', 'int fa0/1', 'sw mo acc', 'sw acc vl 10');
    run(s, 'int g0/1', 'switchport mode trunk', 'switchport trunk allowed vlan 10,20', 'end');
    const brief = run(s, 'sh vlan br');
    expect(brief.find((l) => l.startsWith('10 '))).toBe(
      '10   Ventes                           active    Fa0/1',
    );
    const trunk = run(s, 'sh int trunk');
    expect(trunk[1]).toBe('Gig0/1      on           802.1q         trunking      1');
    const sp = run(s, 'sh int fa0/1 sw');
    expect(sp).toContain('Access Mode VLAN: 10 (Ventes)');
  });

  it('VLAN inexistant créé automatiquement', () => {
    const s = boot(Device.switch());
    run(s, 'en', 'conf t', 'int fa0/2');
    expect(run(s, 'switchport access vlan 30')).toEqual(['% Access VLAN does not exist. Creating vlan 30']);
  });

  it('interface vlan 1 pour la gestion', () => {
    const s = boot(Device.switch());
    run(s, 'en', 'conf t', 'interface vlan 1', 'ip address 192.168.1.1 255.255.255.0');
    const out = run(s, 'no shutdown');
    expect(out).toContain('%LINK-5-CHANGED: Interface Vlan1, changed state to up');
  });
});

describe('fidélité Packet Tracer', () => {
  it('une abréviation ambiguë affiche deux espaces après les deux-points', () => {
    const s = boot();
    run(s, 'en');
    expect(run(s, 's')).toEqual(['% Ambiguous command:  "s"']);
  });

  it('les messages de liaison ne répètent pas l’invite', () => {
    const s = boot();
    run(s, 'en', 'conf t', 'int g0/0', 'ip add 192.168.1.1 255.255.255.0');
    expect(run(s, 'no sh')).toEqual([
      '',
      '%LINK-5-CHANGED: Interface GigabitEthernet0/0, changed state to up',
      '',
      '%LINEPROTO-5-UPDOWN: Line protocol on Interface GigabitEthernet0/0, changed state to up',
      '',
    ]);
  });

  it('end affiche la nouvelle invite puis %SYS-5-CONFIG_I', () => {
    const s = boot();
    run(s, 'en', 'conf t');
    expect(run(s, 'end')).toEqual(['Router#', '%SYS-5-CONFIG_I: Configured from console by console', '']);
  });

  it('show interfaces status garde une espace avant le type quand la vitesse est a-1000', () => {
    const w = boot(Device.switch());
    const gig = run(w, 'en', 'show interfaces status').find((l) => l.startsWith('Gig0/1'))!;
    expect(gig).toMatch(/a-1000 10\/100\/1000BaseTX$/);
  });

  it('show running-config du routeur suit l’ordre IOS', () => {
    const s = boot();
    const out = run(s, 'en', 'show running-config');
    expect(out.slice(0, 3)).toEqual(['Building configuration...', '', expect.stringMatching(/^Current configuration : \d+ bytes$/)]);
    const body = out.slice(3, out.length - 1);
    expect(body[0]).toBe('!');
    expect(body[1]).toBe('version 15.1');
    expect(body.slice(2, 5)).toEqual([
      'no service timestamps log datetime msec',
      'no service timestamps debug datetime msec',
      'no service password-encryption',
    ]);
    expect(body.at(-1)).toBe('end');
    const bytes = Number(/(\d+) bytes/.exec(out[2])![1]);
    expect(bytes).toBe(body.reduce((n, l) => n + l.length + 1, 0));
    const at = (l: string) => body.indexOf(l);
    expect(at('interface GigabitEthernet0/0')).toBeLessThan(at('interface GigabitEthernet0/1'));
    expect(at('line con 0')).toBeLessThan(at('line aux 0'));
    expect(at('line aux 0')).toBeLessThan(at('line vty 0 4'));
  });

  it('show running-config du switch est en version 15.0 sans line aux', () => {
    const w = boot(Device.switch());
    const out = run(w, 'en', 'show running-config');
    expect(out).toContain('version 15.0');
    expect(out).not.toContain('line aux 0');
    expect(out).toContain('interface Vlan1');
  });

  it('show ip interface brief : en-tête et colonnes', () => {
    const s = boot();
    const out = run(s, 'en', 'show ip interface brief');
    expect(out[0]).toBe('Interface              IP-Address      OK? Method Status                Protocol ');
    expect(out[1]).toBe('GigabitEthernet0/0     unassigned      YES unset  administratively down down ');
    expect(out.at(-1)).toMatch(/^Vlan1\s+unassigned\s+YES unset\s+administratively down down $/);
  });

  it('show ip route : route par défaut S* et regroupement subnetted', () => {
    const s = boot();
    run(s, 'en', 'conf t', 'int g0/0', 'ip address 10.0.0.1 255.255.255.0', 'no shut', 'exit');
    run(s, 'ip route 0.0.0.0 0.0.0.0 10.0.0.2', 'end');
    const out = run(s, 'show ip route');
    expect(out[0]).toBe('Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP');
    expect(out).toContain('Gateway of last resort is 10.0.0.2 to network 0.0.0.0');
    expect(out).toContain('S*   0.0.0.0/0 [1/0] via 10.0.0.2');
    expect(out).toContain('     10.0.0.0/8 is variably subnetted, 2 subnets, 2 masks');
    expect(out).toContain('C       10.0.0.0/24 is directly connected, GigabitEthernet0/0');
    expect(out).toContain('L       10.0.0.1/32 is directly connected, GigabitEthernet0/0');
  });

  it('copy running-config startup-config', () => {
    const s = boot();
    run(s, 'en');
    expect(run(s, 'copy running-config startup-config')).toEqual([]);
    expect(s.prompt()).toBe('Destination filename [startup-config]? ');
    expect(run(s, '')).toEqual(['Building configuration...', '[OK]']);
  });
});
