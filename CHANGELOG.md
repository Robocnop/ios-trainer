# Journal des changements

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
