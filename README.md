# Fspice

Simulateur de circuits moderne inspiré de Micro-Cap 12 : schéma interactif, ngspice, Dynamic DC, transitoire et AC.
Tauri 2 (Rust) + React. Léger : pas d'Electron, données décimées côté Rust, seuls les nœuds sondés sont enregistrés.

## Télécharger

Installeur Windows : page [Releases](https://github.com/IfLoud2/FouSpice/releases/latest), fichier `FouSpice_x.y.z_x64-setup.exe`.
L'installeur embarque ngspice ; rien d'autre à installer. Windows SmartScreen peut avertir (exécutable non signé) : « Informations complémentaires » → « Exécuter quand même ».

## Compiler depuis les sources (Windows)

Prérequis, une seule fois :

```powershell
winget install Rustlang.Rustup
winget install Microsoft.VisualStudio.2022.BuildTools --override "--quiet --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install OpenJS.NodeJS.LTS
winget install 7zip.7zip
```

Puis dans ce dossier :

```powershell
npm install
npm run setup:ngspice
npm run tauri dev
```

Installeur local (`src-tauri\target\release\bundle\nsis\`) :

```powershell
npm run tauri build
```

## Utilisation

| Touche | Action |
|---|---|
| `R` `C` `L` `D` `V` `I` `G` | Placer un composant (clic, `Espace` pour tourner) |
| `W` | Fil (clic par clic, `/` change le coude, `Échap` termine) |
| `P` | Sonde : clic sur un nœud = tension, sur un composant = courant |
| `F9` | Simuler / arrêter |
| `Suppr`, `Ctrl+Z`, `Ctrl+Y` | Effacer, annuler, rétablir |
| `F` | Tout voir · molette = zoom · clic droit glissé = déplacer la vue |

Dans les courbes : glisser pour zoomer (les données sont rechargées à pleine résolution), double-clic pour revenir à la vue complète.

## Accès IA

- `CLAUDE.md` : architecture, format de fichier, commandes de test.
- `npm run check` : TypeScript, tests Rust, autotest de simulation.
- `npm run fsp -- …` : netlist, simulation headless, pilotage de l'app ouverte.
- `.mcp.json` : serveur MCP `fspice` chargé automatiquement par Claude Code dans ce dossier.

Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json`) :

```json
{ "mcpServers": { "fspice": { "command": "node", "args": ["C:\\Users\\noahf\\Documents\\FouSpice\\node_modules\\tsx\\dist\\cli.mjs", "C:\\Users\\noahf\\Documents\\FouSpice\\mcp\\fspice-mcp.ts"] } } }
```

Les outils headless (`fspice_simulate_file`, `fspice_run_spice`) demandent `npm run cli:build` une fois.

## Mises à jour automatiques

L'application vérifie au démarrage `latest.json` de la dernière Release GitHub. Si une version plus récente existe, un bandeau propose « Installer et redémarrer ». Cliquer sur le numéro de version (à côté de « Fspice ») force la vérification. Les mises à jour sont signées (clé de signature Tauri, indépendante d'un certificat Windows).

Une seule fois :

```powershell
npm run setup:updater
```

Génère `~/.tauri/fouspice.key`, écrit la clé publique dans `tauri.conf.json` et enregistre la clé privée et son mot de passe dans les secrets GitHub. Sauvegarder cette clé hors du PC : sans elle, les versions installées ne peuvent plus être mises à jour.

## Publier une version

```powershell
npm run release -- 0.2.0
```

Met la version dans `package.json`, `tauri.conf.json` et `Cargo.toml`, demande les nouveautés (affichées dans le bandeau de mise à jour), commit, tag `v0.2.0`, push. GitHub Actions compile l'installeur, le signe, publie la Release et `latest.json`.

Installeur local signé : `npm run build:exe`.

## Licences

ngspice (BSD modifiée) est redistribué tel quel dans l'installeur. dockview, uPlot, React, zustand : MIT. Tauri : MIT/Apache-2.0.
