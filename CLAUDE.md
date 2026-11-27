# Fspice — guide pour l'IA

Fspice (FouSpice) est un simulateur de circuits inspiré de Micro-Cap 12 : schéma interactif + ngspice.
Tu as le droit de tout lire, modifier, compiler et tester dans ce dépôt. Vérifie toujours ton travail avec `npm run check` avant de conclure.

## Architecture

| Couche | Fichiers | Rôle |
|---|---|---|
| UI React | `src/components/*.tsx`, `src/App.tsx`, `src/styles.css` | Éditeur SVG, inspecteur, analyse, courbes uPlot |
| Modèle | `src/model.ts` | Types `Doc/Part/Wire/Probe`, géométrie des broches, modèles de diodes |
| Netlister | `src/netlist.ts` | Union-find sur la grille → nœuds (étiquettes `NET` = noms), erreurs/avertissements, netlist SPICE |
| Analysis Limits | `src/analysis.ts`, `src/components/TracesPanel.tsx` | Courbes/mesures par mode, résolution `V()/I()` → vecteurs ngspice + `.save`, unités |
| État | `src/store.ts` | zustand, undo/redo (100 niveaux), autosave localStorage |
| Pont moteur | `src/engine.ts` | `invoke` Tauri, décodage binaire des fenêtres de données |
| Automatisation | `src/automation.ts` + `src-tauri/src/automation.rs` | Serveur TCP local → commandes exécutées dans l'UI |
| Moteur Rust | `src-tauri/src/ngspice.rs` | Chargement dynamique de `ngspice.dll` (API shared), `bg_run`, annulation, log |
| Données | `src-tauri/src/sim.rs` | Vecteurs bruts gardés (tran f32, AC complexe f64), séries évaluées f32, décimation min/max |
| Expressions | `src-tauri/src/expr.rs` | Parseur + évaluation réel/complexe, fonctions et mesures (tests unitaires inclus) |
| Interprétation | `src-tauri/src/interp.rs`, `src/components/InterpPanel.tsx`, `src/components/LocusPlot.tsx`, `src/sheets.ts`, `src/view.ts` | Lecture automatique des courbes (filtres, boucle ouverte, échelon, périodique), lieux Black/Nichols/Nyquist, fiches de cours |
| CLI | `src-tauri/src/bin/fspice-cli.rs` | Simulation headless d'une netlist → JSON + CSV |
| Outils | `scripts/fsp.ts`, `scripts/selftest.ts`, `mcp/fspice-mcp.ts` | CLI Node, tests, serveur MCP |

Règles de perf : on ne garde que les vecteurs sondés (`.save`), 3 résultats max en mémoire (`KEEP_RESULTS`), l'UI ne reçoit que ~2 points/pixel (min/max par bucket) et redemande une fenêtre au zoom.

## Format de circuit (`.fsp.json`)

Coordonnées en unités de grille (1 = 20 px). Broches d'un dipôle à rot 0 : (0,-2) = broche 1 (+ / anode) et (0,2) = broche 2.
Rotation k : k × 90° horaire, (x,y) → (-y,x). Masse : broche en (0,0).
Deux points sont reliés s'ils partagent un point de grille ou si un point est sur un fil (jonction en T).
Valeurs en suffixes SPICE : f p n u m k meg g. Attention : `M` = milli.

```json
{ "version": 1,
  "parts": [{ "id": "a1", "kind": "R", "name": "R1", "x": 4, "y": -4, "rot": 1, "value": "1k" }],
  "wires": [{ "id": "w1", "a": { "x": 0, "y": -4 }, "b": { "x": 2, "y": -4 } }],
  "probes": [{ "id": "p1", "type": "v", "at": { "x": 8, "y": -4 }, "color": "#6c9bff" },
             { "id": "p2", "type": "i", "part": "a1", "color": "#ffb547" }],
  "analysis": { "mode": "tran", "tran": { "tstop": "5m", "tstep": "1u", "tstart": "0" },
                "ac": { "fstart": "10", "fstop": "1meg", "ppd": "50" } } }
```

Kinds : `R C L D Q M OPAMP V I GND NET`. Broches (rot 0) : `Q` C(0,-2) B(-2,0) E(0,2) ; `M` D(0,-2) G(-2,0) S(0,2) ; `OPAMP` +(-3,1) −(-3,-1) V+(0,-2) V−(0,2) sortie(3,0).
`model` : nom d'un modèle intégré (`src/library.ts` : 1N4148 1N4007 1N5819 LED_RED 2N2222 2N3906 NPN PNP BS170 IRF540 IRF9540 IDEAL TL072 LM358 OPA_RR) ou importé (`doc.library` = fichiers `.lib` analysés par `parseLib`, texte inclus tel quel dans la netlist quand un de ses modèles est utilisé ; un `.subckt` à 5 broches sert d'ampli-op, ordre + − V+ V− sortie).
Ampli-op intégrés : modèle comportemental maison (gm + pôle dominant, limitation de slew, saturation aux rails). `IDEAL` = source E de gain 10⁶, V+/V− ignorés. `NET` = étiquette de nœud : `name` devient le nom du nœud (deux étiquettes identiques sont reliées, `0`/`gnd` = masse).
`analysis.rows.{tran,ac}` : courbes `{id, expr, plot: 1..4, color, on}`. `analysis.meas.{tran,ac}` : mesures `{id, expr}`. `D` a `model` (`1N4148 1N4007 1N5819 LED_RED`). `V`/`I` ont `src` (`dc`, `ac`, `wave: none|sin|pulse`, `sin{off,amp,freq}`, `pulse{v1,v2,td,tr,tf,pw,per}`).

## Expressions (Analysis Limits)

`V(n)`, `V(a,b)`, `I(R1)` · `+ - * / ^` · `T` `F` `PI` `J` `S` · suffixes SPICE (`1k`, `10u`).
Fonctions : `db ph mag re im gd d sd abs sqrt exp ln log sin cos tan atan sgn`, `max(a,b)` / `min(a,b)` élément par élément.
Mesures scalaires : `max min pp avg rms final first xmax xmin rise fall period freq at(e,x) cross/rcross/fcross(e,niveau) bw pm gm`.
En AC une expression complexe affichée telle quelle est tracée en dB. `avg`/`rms` sont pondérées par le pas de temps.
Flux : `plan()` (TS) résout les références → `run_sim(netlist, exprs)` → Rust évalue ; modifier une expression après simulation appelle `eval_exprs` sans relancer ngspice.

## Balayage (stepping)

`analysis.step = {on, part, param: value|dc|ac|amp|freq, mode: list|lin|log, from, to, by, count, list}` (`src/stepping.ts`, UI `StepPanel.tsx`).
Une netlist par valeur (max 40), exécutées en série par `run_sim_steps` (Rust `run_steps`). En transitoire `.options interp` aligne tous les pas sur la grille de `tstep`.
Séries renvoyées dans l'ordre pas × courbe ; mesures par pas dans `meta.steps[k].meas`.
`part: "TEMP"` / `param: "temp"` balaie la température (ligne `.temp`, rien si 27 °C).

## Lot 4 : performance, tolérances, température, bruit

- `sim.batch` (`src/montecarlo.ts` `Batch`) décrit un résultat multi-runs : `step` (values, unit, log), `mc` (parts, tols, devs[run][part]), `wc` (nominal, sens[meas][part], corners).
- Vues de `PlotPanel` : `perf` (mesures vs paramètre, `PerfPlot`), `hist` (histogrammes + μ, σ, ±3σ, rendement, corrélation, `HistPlot`), `wc` (tableau pire cas, `WcTable`) dans `components/BatchPlot.tsx`.
- Tolérance : `Part.tol` ("5%", "0.05") sur R/C/L, sinon `analysis.mc.deftol`. `analysis.mc = {on, kind: mc|wc, runs ≤ 500, dist: gauss|uniform, seed, deftol}`. Gauss : tol = 3σ, tronquée. Tirage 0 = nominal. PRNG mulberry32 (graine reproductible).
- Pire cas : `planSens` (nominal + chaque pièce à +tol) puis `planCorners` (pour chaque mesure, coin max et coin min selon le signe des sensibilités, coins dédupliqués). Deux appels `run_sim_steps` dans `App.run`.
- MC/pire cas prioritaires sur le balayage de paramètre (ignoré avec avertissement).
- Température globale `analysis.temp` (défaut "27").
- Bruit : mode `noise`, `analysis.noise = {out, ref, src}`, plage = `analysis.ac`. Netlist `.noise v(out[,ref]) SRC dec ppd f1 f2`. Rust : `Kind::Noise`, `RawPlot.totals` (plot noise2 → `meta.op.onoise_total/inoise_total`), spectre depuis noise1. Variables `ONOISE`/`INOISE` (V/√Hz), mesure `nrms(e[, f1, f2])`. Axe Y log pour les densités. Interprétation `interp::noise` (plancher, coin 1/f, coupure, pic, RMS).
- Automatisation : commande live `run` (= F9, renvoie stats/valeurs par pas/pire cas), outil MCP `fspice_run`.

## Exemples

`examples/*.fsp.json` sont générés par `npx tsx scripts/examples.ts` (qui les simule et vérifie les mesures) et chargés dans l'app par `src/examples.ts` (menu Exemples). Pour ajouter un exemple, l'écrire dans `scripts/examples.ts` avec la classe `Ex` puis relancer le script.

## Curseurs

Clic dans un tracé = curseur A, Maj+clic = B. `Ctrl+L` = A au prochain franchissement du niveau (défaut −3 sous le max, Ctrl+Maj+L = précédent), `Ctrl+M` / `Ctrl+Maj+M` = max/min visibles.
Logique : `src/cursor.ts` → commandes Rust `cursor_values`, `cursor_find` (`sim.rs` : `values_at`, `find_level`, `extremum`, pleine résolution).

## Analyses (lot 1)

- **Balayage DC** : `analysis.mode = "dc"`, `analysis.dc = {src, start, stop, step}` → `.dc` (pas signé automatiquement). Axe X = `sweepUnit()` (V ou A). Combinable avec « Paramètre » (stepping) pour les réseaux de caractéristiques. Interprétation `interp::dc` : linéaire, exponentielle (diode : V à 1/10 mA, rd, n), saturation (gain, zone linéaire, seuil), coude (Rce/Rds, ro, VA).
- **PWL** : `src.wave = "pwl"`, `src.pwl = {text, repeat}`. `src/pwl.ts` lit « t v » / CSV (`,` `;` tab, virgule décimale si `;`, en-têtes ignorés) et génère `PWL(...)` avec lignes `+`.
- **FFT** : `src-tauri/src/dsp.rs` (FFT radix-2, fenêtres rect/Hann/Blackman-Harris/flat-top). `coherent()` = analyse synchrone sur périodes entières (fondamentale, harmoniques, THD sans fuite), utilisée par la vue FFT et les mesures `thd(e[,t0])`, `fund(e[,t0])`. Vue `FftPlot` (uPlot), commande Tauri `fft`.
- **Export** : `src/exporter.ts` — CSV pleine résolution (commande `export_csv`), PNG (composition des canvas affichés + légende), SVG vectoriel (vue courbes).

## Modélisation (lot 2)

Onglet MODÉLISATION. Kinds `E G F H` (4 broches : sortie +, sortie −, commande +, commande −; F/H insèrent `V_<nom>_sense` 0 V entre les broches de commande), `B` (valeur `V=…`/`I=…`), `TF` (bloc H(s)), `SW` (`params` vt/vh/ron/roff → `.model SW`), `COMP` (`params` vhi/vlo/hyst, B tanh + rétroaction interne pour l'hystérésis). `spiceName()` force la lettre SPICE.
`src/laplace.ts` : parseur rationnel en s (suffixes SPICE, multiplication implicite `10s`, `^` entier), `roots()` (Durand-Kerner), `realize()` = forme canonique commandable avec intégrateurs C = 1/ω0 + sources B (normalisation de fréquence ω0 pour la stabilité numérique). Refuse les H(s) impropres.
Exemples 16 (asservissement moteur, gain de boucle V(y)/V(err)), 17 (Schmitt), 18 (AM source B), 19 (buck).

## Fenêtres et disposition

Espace de travail ancrable (dockview-react) : `src/components/Workspace.tsx` (registre `PANE_RENDER`, panneaux schematic/results/interp/journal/netlist/props/analysis/traces/library), `src/workspace.ts` (disposition par défaut, `toJSON` sauvegardé dans localStorage `fouspice.workspace.current.v1` à chaque changement, dispositions nommées, export/import JSON, `openPanel`/`togglePanel`). Menu « Disposition » dans la barre d'onglets du ruban.
Détacher : bouton ⧉ dans l'en-tête d'un groupe → fenêtre Tauri dont le label = id du panneau (`index.html#<id>` → `src/Detached.tsx`), le panneau est retiré du dock et réinséré à la fermeture. `src/sync.ts` synchronise les stores zustand (main/view/journal/layout) par événements `fs-sync`/`fs-hello`/`fs-cmd` (run, undo, redo, open:<panneau>). Capabilities : fenêtres `*`.
Journal (`src/journal.ts`) et netlist envoyée. `Meta.output` = sortie ngspice complète. Sélection multiple : clic droit glissé = rectangle, `store.multi`, Ctrl+A. Textes déplaçables : `Part.lbl` (n'affecte pas la netlist).

## Interprétation

`Ctrl+I` ou bouton « Interpréter » : panneau à droite des courbes. `interp::interpret(stored, expr, refs, mode, unit)` retire l'enveloppe `db()/ph()/mag()…`, évalue l'expression (complexe en AC) et classe :
- AC : passe-bas / passe-haut (ordre par pente glissante sur une décade, Q par la phase à ±90°), passe-bande (f0, B, Q), coupe-bande, plat, ou boucle ouverte (`mode = "loop"`, ou auto si gain statique ≥ 30 dB) → Mφ, MG, erreur statique, résonance et bande passante en boucle fermée calculées sur T/(1+T).
- Transitoire : périodique (tendance linéaire retirée, stationnarité vérifiée période par période, forme par facteur de crête), échelon (1er ordre via τ à 63 %, 2e ordre via D % et extrapolation d'Aitken si non stabilisé), sinon mesures générales. Si le signal change de sens (impulsion), analyse du premier front.
`interp::locus` renvoie f, dB, phase déroulée pour les vues Black / Nichols / Nyquist (`LocusPlot`, canvas, molette = zoom). Fiches de cours : `src/sheets.ts` (clés renvoyées dans `Interp.sheets`). `doc.meta.interp = "loop"` force la lecture en boucle ouverte à l'ouverture.
CLI : `fspice-cli c.cir --exprs e.json --interp "db(V(out)/V(in))" --mode auto|filter|loop`. MCP : `fspice_interpret`, `fspice_fft`.

## Distribution et mises à jour

- Installeur NSIS (installation utilisateur, sans droits admin), ngspice embarqué via `bundle.resources`.
- `tauri-plugin-updater` + `tauri-plugin-process` : `src/components/Updater.tsx` (bandeau, `checkUpdates`, `installUpdate`, `VersionTag`). Endpoint `https://github.com/IfLoud2/FouSpice/releases/latest/download/latest.json`, clé publique dans `plugins.updater.pubkey`.
- `.github/workflows/release.yml` : sur tag `v*`, build Windows + signature (secrets `TAURI_SIGNING_PRIVATE_KEY[_PASSWORD]`) + Release + `latest.json`, notes = message du tag annoté.
- Scripts : `npm run setup:updater` (clé + secrets), `npm run release -- X.Y.Z`, `npm run build:exe`.

## Tester

```bash
npm run check
npm run fsp -- netlist example
npm run fsp -- sim circuit.fsp.json ac --csv out.csv
npm run fsp -- cir test.cir
cargo run --bin fspice-cli --manifest-path src-tauri/Cargo.toml -- test.cir --exprs exprs.json
npm run fsp -- live ping
npm run fsp -- live get_doc
npm run fsp -- live set_doc @nouveau.json
npm run fsp -- live simulate '{"mode":"ac","points":400}'
npm run fsp -- live errors
```

`live errors` renvoie les erreurs JavaScript capturées dans l'interface (à consulter quand un affichage reste vide).

`live` pilote l'app ouverte (`npm run tauri dev`) via `127.0.0.1:47321` ; port et token dans `%APPDATA%\be.foudil.fouspice\automation.json`.
Le CSV renvoyé est une enveloppe min/max (2 points par bucket), pas un échantillonnage uniforme.

`exprs.json` = `{"traces": ["V(out)/V(in)"], "meas": ["bw(V(out)/V(in))"], "refs": {"V(OUT)": "out", "V(IN)": "in"}}` (`refs` : clé normalisée en majuscules → nom de vecteur ngspice en minuscules ; `npm run fsp -- sim` le génère automatiquement).

Le serveur MCP (`.mcp.json`) expose les mêmes actions : `fspice_status`, `fspice_get_circuit`, `fspice_set_circuit`, `fspice_netlist`, `fspice_simulate`, `fspice_undo`, `fspice_simulate_file`, `fspice_run_spice`.

## Ajouter un composant

1. `src/model.ts` : ajouter le kind dans `Kind`, `KINDS` (broches, boîte, raccourci), `defaultValue`.
2. `src/components/Symbols.tsx` : dessin SVG (dipôle vertical de y=-40 à y=40 px).
3. `src/netlist.ts` : ligne SPICE dans `buildNetlist` ; `src/analysis.ts` : vecteur courant dans `currentVec`.
4. `src/components/Inspector.tsx` : champs d'édition.
5. Ajouter un cas dans `scripts/selftest.ts`, puis `npm run check`.

## Feuille de route

Pont MATLAB (export .m/tf, import tf → bloc H(s), pilotage par script), éditeur (copier-coller, sous-circuits, dialogues natifs), bibliothèque (lot 6). Axe X personnalisé (courbes XY), runs parallèles, import `.lib`, sous-circuits, ampli-op/BJT/MOSFET, performance functions, mesures au curseur, sauvegarde fichier native (plugin dialog), portage macOS.
