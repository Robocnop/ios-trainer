# Documentation technique

Guide pour faire évoluer IOS Trainer : ajouter des commandes ou des exercices, comprendre le moteur, déployer et administrer.

## 1. Architecture

```
content/commands.json ─┐
content/ios-keywords.json ─┼─► grammar.ts (arbre de commandes par appareil / mode / type de port)
                         │        │
                         │        ▼
saisie ──► terminal.ts ──► session.ts ──► parser.ts (abréviations, ambiguïtés, ^, ?, Tab)
              │               │                │
              │               │                ▼
              │               │           handlers.ts ──► device.ts (état) ──► show.ts (sorties)
              │               │                                  │
              │               ▼                                  ▼
              │          coach.ts / progress.ts           network.ts (liens, VLAN, routage, NAT, ping)
              ▼
        exercises.ts ──► world.ts + checks.ts (validation sur l'état final)
```

| Fichier | Rôle |
|---|---|
| `src/engine/grammar.ts` | Construit l'arbre à partir des JSON. La syntaxe accepte `<arg>`, `[optionnel]` et `{a \| b}`. Les formes `no` sont générées depuis le champ `no`. Les mots-clés présents seulement dans `ios-keywords.json` deviennent des nœuds « non simulés ». |
| `src/engine/parser.ts` | `parse`, `help` (`?`), `complete` (Tab), `suggest` (suggestion grise) et `errorCandidates`. Un mot-clé tapé en entier l'emporte sur l'ambiguïté (`speed 10`). |
| `src/engine/session.ts` | Modes et prompts, `do`, repli sur les commandes globales depuis un sous-mode (comme IOS), questions interactives (mot de passe, `copy run start`, RSA), messages `%LINK`, `%LINEPROTO` et `%SYS`. |
| `src/engine/handlers.ts` | Un handler par `id` de commande. Il modifie l'état ou produit une sortie. |
| `src/engine/device.ts` | État d'un 2911 ou d'un 2960 : interfaces, VLANs, routes, ACL, NAT, lignes, startup-config. |
| `src/engine/show.ts` | Sorties `show` générées depuis l'état, au format Packet Tracer. |
| `src/engine/network.ts` | Topologie des scénarios : segments L2 (VLAN et trunk), routage, NAT overload, ping avec ARP. |
| `src/exam/result.ts` | Examen au résultat : sujets sans valeur imposée, exigences vérifiables, solutions d'exemple. |
| `src/ui/report.ts` | Rapport d'examen imprimable (note, schéma SVG final, correction, configuration de l'élève, solution). `buildReportHtml` est pure et testée ; `printReport` l'affiche dans une iframe cachée et appelle `print()` (« Enregistrer au format PDF »). Bouton « Exporter en PDF » après la remise ou l'abandon, pour les deux types d'examen. |
| `src/ipcalc/calc.ts` | Calculs IPv4 purs (méthode du cours « Adressage IPv4 ») : `analyse` (masque, wildcard, réseau, broadcast, plage, octet intéressant, taille de bloc, classe, qualification, étapes de la méthode), `prefixForHosts`, `split`, `vlsm`, `aggregate`, `overlaps`, `direct`, `longestMatch`, `pcProblem`. |
| `src/ipcalc/questions.ts` | Questions de calcul générées par graine (15 types en 4 groupes) avec correction champ par champ et indice ciblé. |
| `src/ipcalc/explain.ts` | Explication des erreurs d'adressage IOS (`Bad mask`, `overlaps with`, `%Inconsistent address and mask`) et plan d'adressage d'un équipement, pour le panneau de la console. |
| `src/ui/ipcalc.ts` | Vue « Calcul IP » : calculatrice, entraînement par séries, mémo. |
| `src/engine/pcconfig.ts` | Validation et application de la configuration IP d'un PC. |
| `src/learn/progress.ts` | Maîtrise par commande (boîtes de Leitner) et résultats des exercices, stockés dans le localStorage puis synchronisés. |
| `src/learn/coach.ts` | Règles des niveaux d'aide : Tab, `?`, suggestion grise, aide masquée pour une commande maîtrisée. |
| `src/cloud/` | Connexion Discord (flux implicite) et client de l'API. |
| `worker/worker.js` | API Cloudflare (D1) : `/me`, `/progress`, `/guest`, `/ping`, `/admin/users`, `/admin/guests`, `/admin/bans`, `/admin/commands`. |

## 2. Ajouter une commande

1. Dans `content/commands.json`, ajoute une entrée :
   ```json
   {
     "id": "mon-id",
     "syntaxe": "ip default-gateway <ipv4>",
     "modes": ["global"],
     "appareils": ["switch"],
     "arguments": [{ "nom": "passerelle", "type": "ipv4", "description": "…", "aide": "IP address of default gateway" }],
     "no": "no ip default-gateway",
     "description": "Description en français",
     "theme": "vlan",
     "source": "p. 6",
     "horsCours": false
   }
   ```
   - Les types d'arguments sont `ipv4`, `mask`, `wildcard`, `interface`, `subinterface`, `vlanId`, `vlanList`, `aclStd`, `number` (avec `min` et `max`), `word`, `line` et `host`.
   - En mode interface, `portTypes` limite la commande à certains types de ports : `routed`, `subif`, `switchport` ou `svi`.
   - Une commande qui n'est pas dans le PDF prend `"horsCours": true` et `"source": null`.
2. Dans `content/ios-keywords.json`, ajoute l'aide IOS (en anglais) de chaque mot-clé, dans le bon mode. Le test « chaque mot-clé simulé a son aide IOS » échoue s'il en manque une.
3. Dans `src/engine/handlers.ts`, ajoute le handler sous le même `id`. Le test « chaque commande a un handler » le vérifie.
4. Si la commande modifie la configuration, ajoute sa ligne dans `configBody()` de `src/engine/show.ts`.

Ne jamais inventer une syntaxe IOS : en cas de doute, il faut la vérifier dans Packet Tracer.

## 3. Ajouter un exercice

Les exercices se trouvent dans `content/exercises/` : `flash.json`, `taches.json`, `depannage.json` et `scenarios.json`.

**Flash :** on fournit `appareil`, `setup` (les commandes jouées avant de rendre la main) et `attendu`, qui accepte un ou plusieurs `{ cmd, negated?, args?, words? }`. `correction[0]` est la réponse affichée.

**Configuration et dépannage :** on fournit `setup` (pour un dépannage, c'est lui qui introduit l'erreur), `objectifs` (une liste de `{ texte, check }`) et `correction`.

**Scénario :** on fournit `devices` (avec des coordonnées `x` et `y` sur un canevas de 800×310, et `kind` qui vaut `router`, `switch` ou `pc`), `links` (paires `"R1:GigabitEthernet0/0"`), des objectifs avec `device`, et `correction` sous forme d'objet `{ "R1": [...], "S1": [...] }`. Un appareil `verrouille` est préconfiguré, par exemple le routeur du FAI.

Les types de vérification disponibles sont `hostname`, `ifaceIp`, `ifaceUp`, `enablePass`, `domain`, `rsa`, `sshVersion`, `user`, `vty`, `route`, `noRoute`, `acl`, `nat`, `natOverload`, `encap`, `vlan`, `access`, `trunk`, `speed`, `duplex`, `saved` et `ping` (`from`, `to`). Leur définition se trouve dans `src/exercises/types.ts`.

`npm test` contrôle automatiquement chaque exercice dans un environnement neuf : au moins un objectif doit être faux au départ, et la correction officielle doit les valider tous.

## 4. Niveaux d'aide et maîtrise

- **Guidé** : Tab, `?`, suggestion grise (acceptée avec →) et panneau des commandes possibles. Les réussites y comptent comme « vues ».
- **Entraînement** : Tab et `?`. Une commande tapée sans aide fait progresser sa maîtrise.
- **Examen** : aucune aide.
- **Maîtrise** : la boîte monte d'un cran seulement si la réussite est sans aide et que la date de révision est passée. Les délais sont de 30 s, 5 min, 1 j, 3 j, 7 j puis 21 j. À partir de la boîte 3, l'aide est masquée pour la commande.
- **Erreur** : une erreur qui vise au plus 3 commandes fait redescendre chacune sous le seuil de maîtrise, et son aide revient.

### Modes d'examen des exercices
Les exercices à objectifs (tous sauf `flash`) se font en deux modes, choisis dans l'en-tête de l'exercice. Le dernier choix est mémorisé (`examMode` dans la progression) et changer de mode relance l'exercice.

- **Avec plan** : les objectifs sont affichés et cochés en direct, l'exercice s'arrête dès qu'ils sont tous atteints (score 100). « Voir la solution » donne la proportion d'objectifs atteints à ce moment.
- **Sans plan** : seule la consigne est visible, avec un chrono. Les objectifs ne sont ni affichés ni cochés et rien ne se termine seul ; ils sont tout de même évalués en interne après chaque commande (envoi réel des pings pour la table NAT). « Rendre ma copie » calcule le score `round(100 × atteints / total)` (réussi à 100) et affiche le temps, les objectifs avec ✓/✗ et la correction. « Voir la solution » vaut abandon (score 0).

`ExerciseRecord` reçoit des champs optionnels : `best` (meilleur score, 0-100), `bestMode` (`plan` ou `libre`), `bestTime` (ms, temps du meilleur score) et `lastScore`. `Progress.recordExam` ne remplace le meilleur score que s'il est battu (à égalité, temps plus court). Le calcul du score et le formatage du chrono sont dans `src/exercises/score.ts`.

### Examen au résultat
Onglet « Examen », type « Au résultat (libre) » (l'autre type, « Situationnel », garde son plan d'adressage imposé). Le sujet ne donne que le câblage, d'éventuelles valeurs fournies par l'opérateur (adresse publique de R1, serveur Internet) et un cahier des charges fonctionnel. Adresses, masques, noms, numéros de VLAN et d'ACL sont libres ; seul le fonctionnement final est noté.

- **PC configurables** : un clic sur un PC ouvre le panneau « IP Configuration » (adresse, masque, passerelle). La validation est pure et testée (`src/engine/pcconfig.ts`) : IPv4 correcte, masque contigu, passerelle dans le réseau du poste, pas d'adresse de réseau ni de diffusion. `renderTopology` accepte un callback `onPc` pour rendre les PC cliquables ailleurs (les PC verrouillés ne le sont jamais).
- **Génération** (`src/exam/result.ts`, `generateResultExam(themes, graine)`) : même graine, même sujet. Le sujet contient la topologie, la liste d'exigences, et deux solutions complètes et différentes (`solutions[0]` est celle affichée après la remise ; `solutions[1]` sert aux tests).
- **Exigences** (`Requirement`) : une phrase du cahier des charges et une fonction `verify(world)` qui renvoie `null` si l'exigence est remplie, sinon ce qui manque (sans donner la solution). Familles : VLANs dédiés, nommés et isolés ; trunk ; routage inter-VLAN ; connectivité entre PC ; PC joignant leur routeur et liaisons actives ; routage entre R1 et R2 ; accès Internet et NAT overload (une seule adresse publique) ; gestion du switch (ping vers une interface VLAN) ; vitesse et duplex forcés ; noms distincts et `enable secret` ; SSH v2 avec compte local ; sauvegarde. Le thème « Vérifications » n'existe pas dans ce mode.
- **Correction** : à la remise, `gradeResult` envoie de vrais pings des PC vers le serveur (remplissage des tables NAT), puis évalue chaque exigence. La note est la proportion d'exigences acquises, sur 100. Après la remise, le détail liste ce qui manque et la « proposition de solution » est présentée comme un exemple parmi d'autres.
- **Classement** : un examen complet (tous les thèmes) enregistre son score avec `progress.recordExam('resultat', { mode: 'libre' })` ; le meilleur score est conservé. Un examen ciblé n'est pas compté. L'examen situationnel n'enregistre rien.
- **Ajouter une exigence** : dans `generateResultExam`, appeler `need(thème, texte, verify)` sous la condition qui la rend pertinente. Si elle demande de la configuration, ajouter les lignes correspondantes dans `solve()` (la fonction qui produit une solution à partir d'un tirage) ; `tests/result.test.ts` vérifie alors que les deux solutions de chaque sujet obtiennent 100 et qu'une copie vide n'obtient pas 100. Une exigence ne doit dépendre d'aucune valeur choisie par l'étudiant : elle s'appuie sur l'état réel (ping, VLAN d'un port, table NAT…).

### Calcul IP
Onglet « Calcul IP » (`#ip`, ou `#ip/<adresse/préfixe>` pour ouvrir directement une analyse), fondé sur le cours *Adressage IPv4* (A. Chapaux). Les deux parties du site s'appuient l'une sur l'autre.

- **Calculatrice** : saisie `a.b.c.d/n`, `a.b.c.d m.m.m.m` ou `a.b.c.d/m.m.m.m`. Affiche le résultat, le binaire (bits réseau et hôte, octet intéressant encadré), les étapes de la méthode choisie (octet intéressant en 9 étapes, ou méthode du pas en 5 étapes : `stepsPas` dans `calc.ts`), les blocs de l'octet intéressant et l'encadré **Côté Cisco** (`ip address`, `ip route`, `access-list` avec wildcard, et l'erreur IOS qu'on obtiendrait sur une adresse réseau ou de broadcast). Option « Cacher les résultats » pour calculer d'abord. Plus un comparateur « même réseau ou routeur ? » et un planificateur VLSM (du plus grand au plus petit).
- **Deux méthodes** (`CalcMethod` : `bloc` ou `pas`), choisies par un sélecteur commun à la calculatrice et à l'entraînement, mémorisé dans `localStorage` (`ios-trainer:ipcalc-method`). La graine seule détermine la question : la méthode ne change que la correction et les indices (par exemple « tu as arrondi au lieu de tronquer », « tu as divisé par le masque »). Le mémo résume les deux.
- **Entraînement** : séries de 10 questions tirées parmi les types cochés (`generateSeries(types, graine, 10, méthode)`), deux modes : *avec méthode* (méthode consultable avant de répondre) et *sans aide*. Chaque champ est corrigé avec un indice ciblé (par exemple « bonne taille de bloc mais mauvais multiple », « c'est la wildcard, pas le masque », « IOS n'accepte pas /n »). Les commandes IOS sont acceptées abrégées (`ip add`, `access`…).
- **Maîtrise** : chaque type de question a une boîte de Leitner sous la clé `ip:<type>` (dans `commands`, comme les commandes) ; une réponse juste sans avoir ouvert la méthode compte « sans aide ». Une série où **tous les types** sont cochés est enregistrée comme `ipcalc-serie` via `recordExam` et compte pour le classement (même barème que les exercices) ; une série ciblée ne compte pas.
- **Console** : `Session` garde `lastInput` / `lastOutput`. En modes Guidé et Entraînement, le panneau affiche « Adressage IP » : l'explication de la dernière erreur d'adressage IOS (avec un bouton vers la calculatrice) et le réseau, le broadcast et la plage de chaque interface adressée (cliquables). Rien en mode Examen.
- **Examen situationnel, thème « Calcul d'adressage »** : l'énoncé ne donne plus les passerelles, les réseaux des routes, les liaisons /30 complètes ni les wildcards ; seulement l'adresse et le masque des PC (en /n ou en décimal pointé selon le réseau) et des consignes du type « la dernière adresse utilisable du réseau des PC ». Les critères correspondants sont notés dans la compétence « Calcul d'adressage ». Choisi seul, ce thème ajoute l'adressage. Les passerelles ne sont pas affichées sur la topologie (`Exercise.passerellesCachees`). Absent de l'examen au résultat, où l'adressage est déjà libre.
- **Exercices** : `t-calcul-route`, `t-calcul-acl`, `s-calcul-vlsm` (plan VLSM à retrouver, passerelles cachées) et `s-calcul-masque` (dépannage d'un masque d'interface).
- **Ajouter un type de question** : écrire un générateur `(d: Dice, seed, m: CalcMethod) => Question` dans `src/ipcalc/questions.ts`, l'ajouter à `QTYPES` et `GENERATORS`. `tests/ipcalc-questions.test.ts` vérifie automatiquement, sur 300 graines, que la réponse attendue est acceptée, que les choix la contiennent et que les énoncés varient. Les commandes attendues et les erreurs IOS annoncées sont rejouées dans le moteur du simulateur.

### Export PDF d'un examen
Après « Rendre ma copie » ou « Abandonner », l'écran de fin des deux types d'examen propose « Exporter en PDF ». `buildReportHtml` (`src/ui/report.ts`, fonction pure testée dans `tests/report.test.ts`) construit un document A4 à fond blanc :
- en-tête : type d'examen, n° de sujet, thèmes, date, élève (nom Discord ou « Invité / mode local », fourni à `ExamView` par `main.ts`), niveau d'aide ;
- résultat : note /100 et nombre d'exigences acquises (au résultat) ou compétences acquises (situationnel), temps ; bandeau « Examen abandonné » le cas échéant ;
- schéma : clone du SVG de la topologie dans l'état final, recoloré pour l'impression ;
- détail de la correction (✓ acquis / ✗ non acquis, ce qui manque) ;
- configuration de l'élève (`configBody` de chaque équipement configurable, IP des PC ; le FAI préconfiguré est exclu) ;
- proposition de solution (`solutions[0]` au résultat, correction de référence en situationnel).

Tout texte saisi par l'élève passe par `escapeHtml`. `printReport` écrit le document dans une iframe cachée, donne le nom de fichier proposé (`IOS-Trainer_examen-<type>_sujet-<n>_<date>`) comme titre, puis appelle `print()` ; l'utilisateur choisit « Enregistrer au format PDF ». Aucune dépendance n'est ajoutée. Limite : la date imprimée est celle de l'export.

## 5. Déploiement

### Site (GitHub Pages)
Chaque push sur `main` lance `.github/workflows/pages.yml`, qui enchaîne `npm ci`, `npm test`, `npm run build` puis la publication. Si un test échoue, rien n'est publié.

La configuration publique se trouve dans `.env.production` :
```
VITE_DISCORD_CLIENT_ID=1577389351191707759
VITE_API_URL=https://ios-trainer-api.robocnop.workers.dev
```

### Classement
La vue « Classement » liste les utilisateurs connectés avec Discord. Barème, par exercice noté : `max(meilleur score sans plan, arrondi(meilleur score avec plan / 2))`. Un 100 sans plan vaut donc 100 points, un 100 avec plan 50. Les exercices `flash` n'ont pas de score et rapportent 0. `ExerciseRecord.bestByMode` garde le meilleur `{ score, time }` par mode ; un ancien record sans ce champ utilise `best` / `bestMode`. Le total est la somme, avec en plus le nombre d'exercices à 100 sans plan et le nombre d'exercices réussis.

Le calcul est dans `worker/scoring.js` (JS pur, importé par le Worker et par le client, typé par `scoring.d.ts`). `GET /leaderboard` (tout utilisateur authentifié) renvoie au plus 100 entrées `{ id, name, avatar, points, parfaitsSansPlan, reussis, updatedAt }`, triées par points décroissants puis `updatedAt` croissant, sans jamais exposer la progression brute. Le score est calculé à la lecture à partir de `progress.data` (pas de changement de schéma). Avant l'affichage, le client envoie la progression locale en attente.

Il faut redéployer le Worker (`npx wrangler deploy`) pour que le classement fonctionne en production. Limite : les scores viennent du client, il n'y a pas d'anti-triche côté serveur.

### API (Cloudflare Worker + D1)
- Le Worker s'appelle `ios-trainer-api`, la base D1 `ios-trainer` et le schéma est dans `worker/schema.sql`.
- Pour redéployer après une modification de `worker/worker.js` :
  ```bash
  cd worker
  npx wrangler login      # une seule fois
  npx wrangler deploy
  ```
- `wrangler login` ouvre une page Cloudflare dans le navigateur ; la connexion est mémorisée sur le PC. Le déploiement remplace immédiatement la version en ligne : l'ancienne reste disponible dans le tableau de bord Cloudflare (Workers > ios-trainer-api > Deployments) pour un retour arrière.
- Le site (GitHub Pages) et le Worker se déploient séparément : un merge sur `main` publie le site, pas l'API. Toute modification de `worker/` doit être suivie d'un `npx wrangler deploy`.
- Pour (re)créer les tables : `npx wrangler d1 execute ios-trainer --remote --file=schema.sql`.
- Le Worker ne stocke aucun secret. Il vérifie chaque jeton Discord auprès de `discord.com/api/users/@me` et garde le résultat en cache 10 minutes, sous forme d'empreinte SHA-256.

### Accès invité
- Le bouton « Continuer en invité » ouvre l'app sans compte. La progression reste en mémoire et disparaît au rechargement : rien n'est écrit dans le navigateur ni sur le serveur.
- À chaque entrée en invité, le site appelle `POST /guest` (sans jeton). Le Worker enregistre l'IP (`cf-connecting-ip`), le pays, le navigateur et l'heure dans la table `guests`. Seules les origines de `ALLOWED_ORIGINS` sont acceptées.
- Les visites de plus de 90 jours sont supprimées automatiquement. L'onglet Administration affiche les 500 plus récentes (`GET /admin/guests`, réservé aux admins).

### Modération
- Chaque onglet ouvert (invité ou compte Discord) appelle `POST /ping` toutes les 15 secondes : l'invité avec l'en-tête `x-guest-id` reçu de `/guest`, le compte avec son jeton. Le serveur met à jour la présence et renvoie les ordres en attente. Un visiteur est affiché « En ligne » s'il a pingué depuis moins de 45 secondes.
- **Expulser** et **Message** ajoutent un ordre dans la table `commands` (`POST /admin/commands`). Il est livré au prochain ping, donc en 15 secondes au plus, à tous les onglets ouverts de la cible. Un onglet ne reçoit que les ordres créés après son ouverture. Les ordres de plus de 24 heures sont supprimés.
- Une personne expulsée revient à la page de connexion ; un compte Discord est déconnecté mais peut se reconnecter.
- **Bannir l'IP** ajoute l'adresse dans la table `bans` (`/admin/bans`, GET, POST, DELETE). Une IP bannie ne peut plus entrer en invité ni utiliser un compte Discord ; les onglets déjà ouverts sont fermés au ping suivant. Les comptes admin ne sont jamais bloqués, pour ne pas pouvoir s'enfermer dehors. Un bannissement d'IP se contourne avec un VPN ou une autre connexion.
- Pour une base créée avant cette version, il faut appliquer une fois `worker/migrations/002-moderation.sql` **avant** de déployer le Worker.

### Administrateurs
Les ID Discord des admins sont dans `ADMIN_IDS` (`worker/wrangler.toml`), séparés par des virgules. Le compte admin actuel est `564871522750300160`. Il faut redéployer le Worker après une modification. La vérification est faite côté serveur : masquer l'onglet ne suffirait pas à protéger les données.

### Application Discord
- Elle se configure sur https://discord.com/developers/applications, sous OAuth2 puis Redirects.
- Les adresses déclarées doivent être identiques au caractère près, sans espace : `https://robocnop.github.io/ios-trainer/` et `http://localhost:5173/`. Il faut cliquer sur « Enregistrer les modifications ».
- Aucun Client Secret n'est utilisé.

### Origines autorisées (CORS)
Les adresses du site autorisées à appeler l'API sont dans `ALLOWED_ORIGINS` (`worker/wrangler.toml`). Il faut en ajouter une en cas de changement d'adresse du site.

## 6. Développement local

```bash
npm install
npm run dev
```
Sans `.env.development.local`, l'app démarre en **mode local**, sans compte et avec la progression dans le navigateur seulement. Pour tester la vraie connexion en local, crée `.env.development.local` avec les deux variables ci-dessus.

## 7. Points à vérifier dans Packet Tracer

Ces formats ont été écrits de mémoire. Ils sont à confirmer avec une capture de Packet Tracer :
- la position du `^` (début du mot fautif) ;
- l'absence d'en-tête pour `?` en `(config-if)` ;
- la plage « 360 to 2048 » de la question RSA ;
- `Vlan1` en « up / down » sans port actif ;
- les VLAN 1002 à 1005 affichés « active ».

Comportements du simulateur relevés lors de la chasse aux bugs, laissés tels quels faute de certitude sur Packet Tracer :
- Ctrl+C quitte aussi le mode configuration (la barre de touches l'annonce « Annuler la ligne ») ;
- après `no vlan 10`, les ports de ce VLAN restent « connected » dans `show interfaces status` (IOS les passe `inactive`) ;
- `vlan 1` puis `name x` renomme le VLAN 1, qu'IOS refuse ;
- `ping 127.0.0.1` échoue ;
- `no login local` met la ligne en `none` au lieu de revenir à `login` ;
- `Progress.reset()` efface aussi le mode d'examen mémorisé.

Le PDF du cours n'est pas publié. Pour travailler sur le contenu, place-le dans `docs/` (dossier ignoré par git).

## 8. Fidélité à Packet Tracer

Cible : routeur 2911 (IOS 15.1(4)M) et switch 2960 (IOS 15.0(2)SE) de Packet Tracer 8. Les formats sont du texte de terminal IOS reproduit à la main ; aucun fichier, dessin ni code de Cisco n'est utilisé (les icônes de la topologie sont dessinées en SVG dans `src/ui/topology.ts`).

Formats reproduits (tests dans `tests/session.test.ts`, section « fidélité Packet Tracer ») :
- Erreurs : `% Invalid input detected at '^' marker.` avec le `^` sous la bonne colonne (invite et `do` comptés), `% Incomplete command.`, `% Ambiguous command:  "xx"` (deux espaces), mot inconnu en EXEC : `Translating "xx"...domain server (255.255.255.255)`, ligne vide, `% Unknown command or computer name, or unable to find computer address`.
- `show running-config` : `Building configuration...`, `Current configuration : N bytes` (N calculé sur le corps), `version 15.1` / `15.0`, les trois lignes `no service …`, interfaces dans l'ordre physique, `line con 0`, `line aux 0` (routeur seulement), `line vty`, `end`.
- `show ip interface brief`, `show ip route` (en-tête Codes, `Gateway of last resort`, regroupement `is subnetted` / `is variably subnetted`, routes C, L, S, S*), `show vlan brief`, `show interfaces trunk`, `show interfaces status`, `show ip nat translations`, `ping`.
- `copy running-config startup-config` (`Destination filename [startup-config]?` puis `Building configuration...` et `[OK]`), `write memory`, `Press RETURN to get started!`, `Enter configuration commands, one per line.  End with CNTL/Z.`, `--More--`.
- Messages `%LINK-5-CHANGED` et `%LINEPROTO-5-UPDOWN` affichés seuls entre deux invites ; `%SYS-5-CONFIG_I` après `end` ou Ctrl+Z, précédé de la nouvelle invite.
- Prompts `Router>`, `Router#`, `(config)`, `(config-if)`, `(config-subif)`, `(config-line)`, `(config-vlan)`.

Écarts connus :
- Le `Translating` ne s'applique qu'à un mot seul ; PT le fait aussi avec des arguments.
- `show version`, `show interfaces` et autres commandes hors grammaire restent « non simulées ».
- Les voyants de la topologie sont verts ou rouges ; l'orange d'un port de switch fraîchement activé (phase de spanning-tree) n'est pas simulé.
- Le hash `enable secret` est factice, et le nombre d'octets de `show running-config` suit le texte généré, pas celui d'un vrai IOS.
- Le délai `.!!!!` du premier ping est reproduit, mais pas les temps aller-retour réels.

## 9. Mentions de pages du PDF (APM)

Le cours PDF n'est distribué qu'aux membres de l'APM. Le champ optionnel `apm` de `ProgressData` (synchronisé avec le reste via `PUT /progress`, format v1 inchangé) décide de l'affichage : `Progress.showCourseRefs` n'est vrai que si `apm === true`. Les invités n'ont jamais la question et gardent les mentions masquées.

- La question (`askApm` dans `src/main.ts`) n'apparaît qu'une fois la progression du compte récupérée et synchronisée, quand `shouldAskApm` est vrai (`apm` indéfini). Elle sert aussi aux comptes existants à leur prochaine connexion. Échap la repousse à la connexion suivante.
- Le choix se modifie à tout moment avec la case « Je fais partie de l'APM » de la pastille utilisateur ; les vues se mettent à jour immédiatement.
- La fusion invité vers compte (`Progress.merge`) ignore `apm` : le choix du compte prime.
- Masqué hors APM : pages dans la liste et l'en-tête des exercices, « Source : PDF » de la correction, étiquette du panneau d'aide, colonne « Source » et pages par thème de la vue Progression. « hors cours » et le lien « Cours : chapal.be » restent visibles. Les champs `source` des JSON ne sont pas modifiés.

## 10. Tests

`npm test` lance environ 900 tests Vitest, dont :
- `tests/ipcalc.test.ts` : les 16 exercices corrigés du cours *Adressage IPv4* servent de référence au moteur de calcul, plus 2000 adresses aléatoires ;
- `tests/fuzz.test.ts` : chaque commande de `commands.json`, sur routeur et switch, dans les 7 modes (exemple, abréviations, `no`, `?`, Tab, arguments manquants ou invalides, majuscules), plus 240 séquences aléatoires reproductibles. Invariants : aucune exception, prompt et mode cohérents, `show running-config` toujours calculable ;
- `tests/bugs.test.ts` : non-régressions de la chasse aux bugs (fusion des scores, liste de VLANs, cas réseau limites, données corrompues) ;
- `tests/result.test.ts` : pour 120 combinaisons de thèmes, les deux solutions de chaque sujet « au résultat » obtiennent 100, une copie vide non ;
- `tests/worker.test.ts` : API avec un store en mémoire (authentification, classement, invités, modération, corps invalides, CORS).

## 11. Méthode de travail

- Une branche et une pull request par évolution ; une PR qui dépend d'une autre la cible (`--base`) puis est recibée sur `main` une fois la première fusionnée.
- Aucun merge sans accord explicite du propriétaire du dépôt.
- Avant de créer une branche : `git fetch` puis partir de `origin/main` à jour (le dépôt peut évoluer depuis d'autres postes).
- Pas de réécriture d'historique partagé (`push --force`) : pour remettre une branche à jour, fusionner `main` dedans.
- Avant d'ouvrir une PR : `npm test`, `npm run build`, et vérification dans le navigateur des écrans touchés.
