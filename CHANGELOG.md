# Journal des changements

## 2026-12-13

### Ajouts
- **Calcul IP, deuxième méthode** : la méthode du pas en 5 étapes (pas par doublement depuis /30, masque = 256 − pas, octet ÷ pas tronqué × pas, puis vérification) est proposée à côté de la méthode de l'octet intéressant. Le choix vaut pour la calculatrice et l'entraînement ; en série, la correction et les indices suivent la méthode choisie (arrondi au lieu de tronquer, division par le masque au lieu du pas). Le mémo présente les deux méthodes et les erreurs fréquentes.

## 2026-12-04

### Ajouts
- **Calcul IP** : nouvel onglet basé sur le cours *Adressage IPv4*. Calculatrice pas à pas (binaire, octet intéressant, taille de bloc, méthode en 9 étapes) qui traduit chaque résultat en commandes Cisco (`ip address`, `ip route`, `access-list` avec wildcard), comparateur de postes, planificateur VLSM et mémo (table CIDR, masques, plages, puissances de 2).
- **Séries de calcul générées** : 15 types de questions (binaire, plages, analyse complète, hôte valide, même réseau, préfixe pour N hôtes, découpage, VLSM, agrégation, chevauchement, wildcard, calcul → commande IOS, lecture de `show ip route`, erreurs IOS, dépannage d'un poste), corrigées champ par champ avec un indice sur l'étape ratée. Maîtrise par type dans « Progression » ; une série complète compte pour le classement.
- **Console → calcul** : en Guidé et Entraînement, le panneau explique les erreurs `Bad mask`, `overlaps with` et `%Inconsistent address and mask`, montre réseau, broadcast et plage de chaque interface et ouvre la calculatrice.
- **Examen situationnel** : nouveau thème « Calcul d'adressage » (passerelles, réseaux des routes, liaisons et wildcards à déduire de l'adresse et du masque des PC).
- **4 exercices** de calcul appliqué à IOS : route vers un /20, wildcard d'ACL, plan VLSM à deux routeurs, masque d'interface erroné.

## 2026-12-03

### Ajouts
- **Modes d'exercice avec plan / sans plan** (#2) : en sans plan, seule la consigne est visible avec un chrono ; la copie est notée sur 100 à la remise. Le meilleur score, son mode et son temps sont conservés par exercice.
- **Classement** (#3) : nouvel onglet, points par exercice = max(meilleur sans plan, meilleur avec plan / 2), calculés par le Worker (`GET /leaderboard`) avec des scores bornés à 0-100.
- **Pied de page** (#4) : date de dernière mise à jour du site, lien vers le dépôt et vers chapal.be (auteur du cours), dans le menu et sur l'écran de connexion.
- **Examen au résultat** (#6) : cahier des charges fonctionnel, valeurs libres (adresses, noms, VLAN, ACL), correction sur le fonctionnement réel du réseau. PC configurables via un panneau « IP Configuration ». L'onglet s'appelle désormais « Examen ».
- **Fidélité à Packet Tracer** (#7, #9) : messages IOS alignés (ambiguïté, mot inconnu, messages de liaison, `show interfaces status`), icônes routeur, switch et PC redessinées.
- **Export PDF des examens** (#10) : rapport imprimable avec note, schéma final, exigences acquises ou non, configuration de l'élève et proposition de solution. « Abandonner » mène à un écran de fin.
- **Question APM** (#11) : les pages du cours PDF ne s'affichent que pour les membres de l'APM ; question posée à la connexion (ou à la prochaine pour les comptes existants), masquées pour les invités, modifiables depuis la pastille utilisateur.

### Corrections
- Avatar vide dans la fiche admin : taille d'image refusée par le CDN Discord (#5).
- NAT overload : seul le premier PC derrière l'adresse publique recevait les réponses (#6).
- Fusion invité → compte qui effaçait les meilleurs scores du compte (#8).
- `switchport trunk allowed vlan` avec une très grande plage qui figeait l'onglet ; numéros de VLAN limités à 1-4094 (#8).
- Worker : progression avec `commands: null` acceptée puis bloquante (#8).
- N° de sujet aberrant affiché « Infinity », avatar mal formé qui cassait le classement, fuite d'observateurs de redimensionnement, page d'erreur mise en cache par le service worker (#8).

### Déploiements
- Worker `ios-trainer-api` redéployé deux fois (classement, puis validation de la progression). Aucune migration de base nécessaire.
- Les anciennes réussites (antérieures aux notes) valent 0 point au classement tant que l'exercice n'est pas refait.
