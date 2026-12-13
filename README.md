# IOS Trainer

**Simulateur de CLI Cisco IOS façon Packet Tracer pour réviser les commandes routeur et switch.**

👉 **[robocnop.github.io/ios-trainer](https://robocnop.github.io/ios-trainer/)** (connexion avec un compte Discord, ou accès invité sans sauvegarde)

On tape les commandes dans une vraie console IOS simulée (prompts, abréviations, Tab, `?`, messages d'erreur avec `^`, sorties `show` générées depuis l'état des équipements). L'aide diminue à mesure que les commandes sont maîtrisées, jusqu'à un mode examen sans aucune aide.

## Fonctionnalités

| | |
|---|---|
| **Console libre** | Un routeur 2911 et un switch 2960 vierges, avec les modes IOS, `do`, `no`, Ctrl+Z, l'historique et `--More--`. |
| **3 niveaux d'aide** | *Guidé* (Tab, `?` et suggestion grise), *Entraînement* (comme dans Packet Tracer), *Examen* (aucune aide). |
| **Maîtrise par commande** | Répétition espacée (boîtes de Leitner). L'aide disparaît pour une commande maîtrisée et revient après une erreur. |
| **55 exercices** | 34 flash, 10 configurations, 6 dépannages et 5 scénarios avec topologie cliquable (icônes dessinées dans l'esprit de Packet Tracer). Tous sont validés sur l'état final des équipements, pas sur le texte tapé. |
| **Simulation réseau** | Liens, VLAN et trunk, sous-interfaces 802.1Q, routage statique, NAT overload, ping de bout en bout. |
| **2 modes par exercice** | *Avec plan* (objectifs cochés en direct) ou *Sans plan* (consigne seule, chrono, copie notée sur 100 à la remise). |
| **Examens** | *Situationnel* (sujet aléatoire, plan d'adressage imposé) et *Au résultat* (cahier des charges fonctionnel : adresses, noms, VLAN et ACL libres, seul le fonctionnement réel est noté). PC configurables comme dans Packet Tracer (IP, masque, passerelle). |
| **Calcul IP** | Calculatrice pas à pas avec deux méthodes au choix (octet intéressant et taille de bloc, ou méthode du pas en 5 étapes), binaire et traduction en `ip address`, `ip route`, `access-list`), comparateur de postes, planificateur VLSM, mémo, et séries de 10 questions générées sur 15 types (binaire, plages, analyse, VLSM, agrégation, wildcard, `show ip route`, erreurs IOS…) avec un indice sur l'étape ratée. Dans la console, les erreurs d'adressage IOS sont expliquées et ouvrent la calculatrice. Thème d'examen « Calcul d'adressage » : passerelles, réseaux et wildcards à déduire. |
| **Export PDF** | Rapport d'examen imprimable : note, schéma dans l'état final, exigences acquises ou non, configuration de l'élève et proposition de solution. |
| **Classement** | Points par exercice noté (sans plan = points pleins, avec plan = moitié), calculés côté serveur, pour les comptes Discord. |
| **Membres APM** | Les pages du cours PDF ne s'affichent que pour les membres de l'APM (question posée à la connexion, modifiable ensuite). |
| **Progression** | Tableau de bord par thème du cours, synchronisé sur le compte Discord, avec export et import JSON. |
| **Administration** | Liste des utilisateurs et de leur progression, journal des visites invité (IP, pays, navigateur) et modération (expulsion, message système, bannissement d’IP), réservée aux comptes admin. |
| **Mobile et PWA** | Mise en page téléphone, barre de touches tactiles (Tab, `?`, flèches, Ctrl+Z), installable et utilisable hors ligne. |

## Thèmes couverts
Modes IOS · accès SSH · interfaces et adressage IP · routes statiques et route par défaut · NAT overload et ACL · calcul d'adressage IPv4 (masques, CIDR, VLSM, wildcards) · sous-interfaces et `encapsulation dot1Q` · vitesse, duplex et PoE · VLANs et interface de gestion · trunk · commandes de vérification · sauvegarde de la configuration.

## Développement
```bash
npm install
npm run dev      # http://localhost:5173 (sans configuration Discord, l'app démarre en mode local)
npm test         # parseur, sessions, progression, exercices, réseau, API
npm run build    # site statique dans dist/
```

| Dossier | Rôle |
|---|---|
| `content/commands.json` | Commandes du cours : page source, mode IOS, arguments, forme `no`, `horsCours`. |
| `content/ios-keywords.json` | Aide IOS (en anglais) et vrais mots-clés non simulés, pour des ambiguïtés réalistes. |
| `content/exercises/*.json` | Exercices. `npm test` rejoue chaque correction et vérifie les objectifs. |
| `src/engine/` | Grammaire construite depuis les JSON, parseur, état des équipements, sorties `show`, réseau. |
| `src/learn/` | Niveaux d'aide et maîtrise par commande. |
| `src/ui/` | Terminal xterm.js, exercices, topologie SVG, tableau de bord, administration. |
| `worker/` | API Cloudflare Worker + base D1 (comptes et progression). |

## Hébergement
- **Site** : GitHub Pages, déployé par `.github/workflows/pages.yml` à chaque push sur `main` (tests compris).
- **Connexion** : Discord OAuth2 en flux implicite, permission `identify` uniquement. Le Worker vérifie le jeton auprès de Discord, sans aucun secret côté serveur.
- **API** : Cloudflare Worker `ios-trainer-api` (https://ios-trainer-api.robocnop.workers.dev) et base D1 `ios-trainer`. Les comptes admin sont listés dans `ADMIN_IDS` (`worker/wrangler.toml`).
- **Configuration du site** : `.env.production` (`VITE_DISCORD_CLIENT_ID`, `VITE_API_URL`). Ces valeurs sont publiques.

📘 **[Documentation technique](DOCUMENTATION.md)** : architecture, ajout de commandes et d'exercices, déploiement, administration.
📝 **[Journal des changements](CHANGELOG.md)** : ce qui a été ajouté ou corrigé, version par version.

Le PDF du cours n'est pas publié. Pour travailler sur le contenu, place-le localement dans `docs/` (dossier ignoré par git).

## Licence
Copyright (C) 2026 Robocnop. Code sous licence [GNU GPL v3](LICENSE) ou toute version ultérieure : tu peux utiliser, modifier et redistribuer ce projet, à condition que toute version modifiée diffusée reste sous GPL avec son code source.

Projet personnel à but pédagogique, non affilié à Cisco Systems, Inc. Cisco, Cisco IOS et Packet Tracer sont des marques de Cisco Systems, Inc. Le simulateur reproduit le comportement de la CLI pour l'entraînement ; il ne contient aucun code ni logiciel Cisco.
