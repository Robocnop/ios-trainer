# IOS Trainer

Simulateur web de la CLI Cisco IOS (style Packet Tracer) pour mémoriser les commandes du cours.
Le contenu pédagogique vient de `docs/cours.pdf`.

## Avancement
- [x] Étape 1 : inventaire des commandes du PDF (`content/commands.json`)
- [x] Étape 2 : moteur CLI (modes, abréviations, Tab, ?, erreurs IOS, état des appareils, show)
- [x] Étape 3 : niveaux d'aide (Guidé / Entraînement / Examen), maîtrise par commande, tableau de bord
- [ ] Étape 4 : exercices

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
