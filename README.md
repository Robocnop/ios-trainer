# IOS Trainer

Simulateur web de la CLI Cisco IOS (style Packet Tracer) pour mémoriser les commandes du cours.
Le contenu pédagogique vient de `docs/cours.pdf`.

## Avancement
- [x] Étape 1 : inventaire des commandes du PDF (`content/commands.json`)
- [x] Étape 2 : moteur CLI (modes, abréviations, Tab, ?, erreurs IOS, état des appareils, show)
- [x] Étape 3 : niveaux d'aide (Guidé / Entraînement / Examen), maîtrise par commande, tableau de bord
- [x] Étape 4 : exercices (flash, configuration, dépannage, scénarios avec topologie) validés sur l'état final, simulation réseau (VLAN, trunk, routage, NAT, ping)

## Lancer
```
npm install
npm run dev      # http://localhost:5173
npm test         # tests Vitest du parseur et des sessions
npm run build    # site statique dans dist/
```

## Organisation
- `content/commands.json` : commandes du cours (source PDF, page, mode, arguments, forme `no`)
- `content/ios-keywords.json` : aide IOS en anglais et mots-clés réels non simulés (pour les ambiguïtés et `?`)
- `src/engine/` : grammaire construite depuis les JSON, parseur, état des appareils, sorties `show`, session
- `src/ui/terminal.ts` : éditeur de ligne façon console IOS sur xterm.js
- `content/exercises/*.json` : exercices tirés du PDF ; `npm test` rejoue chaque correction et vérifie les objectifs
- `src/engine/network.ts` : liens, VLAN/trunk, routage statique, NAT overload et ping entre équipements

## En ligne
- Site : https://robocnop.github.io/ios-trainer/ (déployé par `.github/workflows/pages.yml` à chaque push sur `main`)
- Connexion obligatoire avec Discord (flux implicite, permission `identify`) ; la progression est enregistrée côté serveur.
- API : Cloudflare Worker `worker/worker.js` + base D1 (`worker/schema.sql`, `worker/wrangler.toml`). Les administrateurs sont listés dans `ADMIN_IDS`.
- Configuration du site : `.env.production` (`VITE_DISCORD_CLIENT_ID`, `VITE_API_URL`), valeurs publiques.
- Installable comme application (PWA) et utilisable hors ligne une fois visitée.

Le PDF du cours n'est pas publié : placez-le localement dans `docs/` (ignoré par git).
