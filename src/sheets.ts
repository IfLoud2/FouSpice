export interface Sheet {
  title: string;
  read: string[];
  formulas: string[];
  traps?: string[];
}

export const SHEETS: Record<string, Sheet> = {
  bode: {
    title: "Diagramme de Bode",
    read: [
      "Deux courbes en fonction de la fréquence (axe log) : le module |H| en dB et la phase arg(H) en degrés.",
      "Chaque pôle fait plier le module de −20 dB/déc et retire 90° de phase ; chaque zéro fait l'inverse (+20 dB/déc, +90°).",
      "La fréquence de coupure fc est là où le module a perdu 3 dB par rapport à la bande passante (×0,707 en tension, ½ en puissance).",
      "Le gain statique se lit à gauche (f → 0), le comportement haute fréquence à droite.",
    ],
    formulas: ["G_dB = 20·log10(|Vs/Ve|)", "−3 dB ⇔ ×1/√2 ≈ 0,707", "+20 dB = ×10 · +6 dB ≈ ×2", "Ordre n ⇒ pente ±20·n dB/déc, phase ±90°·n"],
    traps: ["Un module en dB négatif signifie une atténuation, pas un signal négatif.", "Une phase de départ à ±180° indique un montage inverseur."],
  },
  filtre1: {
    title: "Filtre du 1er ordre",
    read: [
      "Une seule constante de temps τ = RC (ou L/R) : pente de ±20 dB/déc, phase qui varie de 90° au total.",
      "À fc, le module vaut −3 dB et la phase est à mi-chemin (−45° pour un passe-bas, +45° pour un passe-haut).",
      "En temporel, la réponse à un échelon est une exponentielle : 63 % à t = τ, 95 % à 3τ.",
    ],
    formulas: ["H(jω) = K / (1 + jω/ωc)", "fc = 1/(2πRC)", "τ = 1/(2π·fc)", "tr(10–90 %) = 2,2·τ ≈ 0,35/fc"],
  },
  filtre2: {
    title: "Filtre du 2e ordre",
    read: [
      "Deux pôles : pente de ±40 dB/déc et 180° de rotation de phase au total.",
      "La phase vaut ±90° à la fréquence propre f0 ; le module à f0 relatif au gain statique donne Q.",
      "Q > 0,707 : bosse de résonance avant la coupure. Q = 0,707 : Butterworth (le plus plat). Q < 0,707 : plus amorti, coupure plus douce.",
    ],
    formulas: ["H = K / (1 − (ω/ω0)² + j·ω/(Q·ω0))", "ζ = 1/(2Q)", "Mr = Q/√(1 − 1/(4Q²)) si Q > 0,707", "Sallen-Key égal : f0 = 1/(2π√(R1R2C1C2))"],
    traps: ["À f0 le gain n'est pas forcément −3 dB : ça n'est vrai que pour Q = 0,707."],
  },
  passebande: {
    title: "Passe-bande / coupe-bande",
    read: [
      "Le passe-bande monte (+20 dB/déc par zéro), culmine à f0 puis redescend.",
      "La bande passante B se mesure entre les deux points à −3 dB sous le maximum.",
      "Q = f0/B : plus Q est grand, plus le filtre est sélectif (étroit).",
      "Le coupe-bande (réjecteur) fait l'inverse : creux profond à f0.",
    ],
    formulas: ["Q = f0 / (fh − fl)", "f0 = √(fl·fh)", "RLC série : f0 = 1/(2π√(LC)), Q = (1/R)·√(L/C)"],
  },
  boucle: {
    title: "Stabilité d'une boucle : marges",
    read: [
      "On trace le gain de boucle ouverte T = C·G·H (tout le tour de la boucle), pas la réponse en boucle fermée.",
      "Marge de phase Mφ : à la fréquence où |T| = 0 dB, distance entre la phase et −180°.",
      "Marge de gain MG : à la fréquence où la phase vaut −180°, de combien de dB |T| est sous 0 dB.",
      "Repères : Mφ ≥ 45° et MG ≥ 6 dB pour une boucle saine ; Mφ ≈ 60° donne ≈ 10 % de dépassement.",
    ],
    formulas: ["Mφ = 180° + arg T(fc0)", "MG = −|T(f−180)|dB", "ζ_BF ≈ Mφ/100 (Mφ < 70°)", "Erreur statique (échelon) = 1/(1+K), nulle avec un intégrateur"],
    traps: ["Les marges ne valent que si la boucle ouverte est elle-même stable (critère de Bode simplifié)."],
  },
  black: {
    title: "Lieu de Black (Black-Nichols)",
    read: [
      "Même information que Bode, mais en une seule courbe : abscisse = phase (°), ordonnée = gain (dB), graduée en fréquence.",
      "Le point critique est (−180°, 0 dB). La courbe doit le laisser à sa droite quand f augmente (parcours de haut en bas).",
      "Mφ : écart horizontal entre la courbe et le point critique, à hauteur de 0 dB.",
      "MG : écart vertical entre la courbe et le point critique, sur la verticale −180°.",
    ],
    formulas: ["x = arg T(jω), y = 20·log|T(jω)|", "Point critique (−180°, 0 dB)"],
  },
  nichols: {
    title: "Abaque de Nichols",
    read: [
      "C'est le lieu de Black avec, en fond, les courbes où le gain en boucle fermée |T/(1+T)| est constant.",
      "Le contour tangent à la courbe donne la résonance de la boucle fermée Mr.",
      "Le contour à −3 dB coupe la courbe à la bande passante de la boucle fermée.",
      "Repère classique : rester à l'extérieur du contour +2,3 dB (Mr ≈ 1,3) pour un bon amortissement.",
    ],
    formulas: ["|F| = |T| / |1 + T|", "Mr = max |F| (dB)", "Mr = 2,3 dB ⇔ ζ ≈ 0,43"],
  },
  nyquist: {
    title: "Lieu de Nyquist",
    read: [
      "Plan complexe : partie réelle de T(jω) en abscisse, partie imaginaire en ordonnée, f croissant le long de la courbe.",
      "Le point critique est −1. Boucle ouverte stable : la boucle fermée est stable si le lieu ne fait pas le tour de −1.",
      "Mφ : angle entre −1 et l'endroit où la courbe coupe le cercle unité. MG : 1/|distance| à l'intersection avec l'axe réel négatif.",
      "La marge de module (distance minimale à −1) résume la robustesse ; viser ≥ 0,5.",
    ],
    formulas: ["T(jω) = Re + j·Im", "MG = 1/|T(jω−180)|", "Marge de module = min |1 + T(jω)|"],
    traps: ["Le tracé en pointillés est le symétrique (fréquences négatives), utile pour compter les tours."],
  },
  indicielle: {
    title: "Réponse indicielle (à un échelon)",
    read: [
      "Valeur finale : régime permanent ; Δ = valeur finale − valeur initiale.",
      "Temps de montée 10–90 % : rapidité. Temps de réponse à 5 % : instant après lequel la sortie reste dans ±5 % de Δ.",
      "Dépassement D : de combien le pic dépasse la valeur finale, en % de Δ.",
    ],
    formulas: ["D = (ymax − yf)/Δ", "tr5% ≈ 3τ (1er ordre) · ≈ 3/(ζωn) (2e ordre)"],
  },
  indicielle1: {
    title: "Échelon sur un 1er ordre",
    read: [
      "Tangente à l'origine non nulle, aucune oscillation, aucun dépassement.",
      "τ se lit à 63 % de Δ ; la tangente à l'origine coupe la valeur finale à t = τ.",
    ],
    formulas: ["y(t) = y0 + Δ·(1 − e^(−t/τ))", "63 % à τ · 86 % à 2τ · 95 % à 3τ · 99 % à 5τ"],
  },
  indicielle2: {
    title: "Échelon sur un 2e ordre",
    read: [
      "ζ < 1 : sous-amorti, oscillations amorties à la pseudo-période Td. ζ ≥ 1 : apériodique, démarrage en S sans dépassement.",
      "Le dépassement ne dépend que de ζ ; l'instant du pic donne ωn.",
      "ζ ≈ 0,7 : meilleur compromis (≈ 5 % de dépassement, temps de réponse minimal).",
    ],
    formulas: ["D = e^(−πζ/√(1−ζ²))", "ζ = −ln D / √(π² + ln² D)", "tp = π / (ωn·√(1−ζ²))", "Td = 2π/ωd, ωd = ωn·√(1−ζ²)"],
  },
  periodique: {
    title: "Signal périodique",
    read: [
      "Période T entre deux fronts identiques, f = 1/T.",
      "Valeur moyenne = composante continue (DC). Valeur efficace = équivalent thermique (ce que mesure un multimètre TRMS).",
      "Le facteur de crête (crête / efficace de la partie alternative) trahit la forme : sinus 1,41 · carré 1 · triangle 1,73.",
    ],
    formulas: ["Veff² = Vmoy² + Veff,AC²", "Sinus : Veff = Vcrête/√2", "Carré : Vmoy = α·Vhaut (α = rapport cyclique)"],
  },
  ecretage: {
    title: "Écrêtage / saturation",
    read: [
      "Les sommets plats montrent que la sortie a atteint une limite : rails d'alimentation d'un AOP, saturation ou blocage d'un transistor.",
      "Le signal n'est plus linéaire : apparition d'harmoniques (distorsion).",
      "Remède : réduire l'amplitude d'entrée ou le gain, ou augmenter l'alimentation (AOP rail-to-rail sinon ≈ 1,5 V sous les rails).",
    ],
    formulas: ["Sortie max AOP ≈ Vcc − Vsat", "Plage linéaire : |Ve·G| < Vsat"],
  },
  redressement: {
    title: "Redressement et filtrage",
    read: [
      "Simple alternance : une diode ne laisse passer qu'une demi-période ; l'ondulation est à f réseau.",
      "Pont de Graetz : les deux alternances sont redressées ; l'ondulation est à 2·f réseau.",
      "Le condensateur de filtrage se recharge à chaque crête puis se décharge dans la charge : ondulation en dents de scie.",
    ],
    formulas: ["ΔV ≈ I / (f_ond · C)", "Vcrête ≈ Vmax − n·Vd (n = 1 ou 2 diodes)", "Taux d'ondulation = ΔVpp / Vmoy"],
  },
  dc: {
    title: "Balayage DC (caractéristique de transfert)",
    read: [
      "On fait varier lentement une source continue et on relève une tension ou un courant : pas de condensateur ni d'inductance qui interviennent (régime statique).",
      "La pente locale est le gain petit signal (V/V), la conductance (A/V = S) ou la résistance (V/A = Ω) au point considéré.",
      "Les paliers plats signalent une saturation ; une montée brutale, un seuil (diode, comparateur, transistor qui conduit).",
    ],
    formulas: ["Gain petit signal = dVs/dVe", "Résistance dynamique = dV/dI", "Point de repos : intersection avec la droite de charge"],
  },
  diode: {
    title: "Caractéristique de la diode",
    read: [
      "Le courant suit une exponentielle : quasi nul sous le seuil (≈ 0,6 V pour le silicium), puis il croît d'une décade tous les ≈ 60·n mV.",
      "Au-delà, la résistance série limite la croissance et la courbe devient presque droite.",
      "La résistance dynamique rd = n·VT/I fixe le gain des étages à diode ou à jonction base-émetteur.",
    ],
    formulas: ["I = Is·(e^(V/(n·VT)) − 1)", "VT = kT/q ≈ 25,9 mV à 27 °C", "rd = n·VT / I", "ΔV ≈ 60 mV × n par décade de courant"],
  },
  transistor: {
    title: "Réseau de caractéristiques d'un transistor",
    read: [
      "Bipolaire, Ic(Vce) à IB fixé : à gauche la zone de saturation (Vce < ≈ 0,2 V, la pente est raide), ensuite la zone active où Ic ≈ β·IB presque constant.",
      "La légère pente en zone active vient de l'effet Early : en prolongeant les droites vers la gauche, elles se coupent vers −VA.",
      "MOSFET, Id(Vds) à Vgs fixé : zone ohmique (Rds(on)) puis zone de saturation (source de courant).",
      "On trace ensuite la droite de charge (Vcc, Vcc/Rc) : son intersection avec la courbe donne le point de repos.",
    ],
    formulas: ["β = Ic / IB", "ro ≈ VA / Ic", "Droite de charge : Ic = (Vcc − Vce)/Rc"],
  },
  fft: {
    title: "Spectre (FFT) et distorsion",
    read: [
      "La FFT décompose le signal en sinusoïdes : chaque pic est une fréquence présente, sa hauteur son amplitude.",
      "Un sinus pur donne un seul pic (F). Toute non-linéarité (écrêtage, diode, transistor) crée des harmoniques à 2F, 3F… ; une non-linéarité symétrique ne crée que les impaires.",
      "La THD compare l'énergie des harmoniques à celle du fondamental : < 0,1 % audio hi-fi, 1 % à peine audible, > 10 % forte distorsion.",
      "Analyse le régime établi (2e moitié ou zoom) : le transitoire de démarrage fausse le spectre. La fenêtre réduit les « fuites » entre raies ; flat-top donne les amplitudes les plus justes.",
    ],
    formulas: ["THD = √(A2² + A3² + …) / A1", "dBc = 20·log(Ah / A1)", "Δf = 1 / durée analysée", "Carré : Ah = A1/h (impaires seulement)"],
    traps: ["Résolution : pour séparer deux raies proches de Δf, il faut au moins 1/Δf de signal.", "Pas de simulation trop grand = harmoniques hautes fausses : réduis « Pas max »."],
  },
  bruit: {
    title: "Analyse de bruit",
    read: [
      "Courbe de densité spectrale en V/√Hz en fonction de f (axes log) : ONOISE en sortie, INOISE ramené à l'entrée (ONOISE divisé par le gain).",
      "Bruit blanc (thermique des résistances, grenaille des jonctions) = plateau ; bruit en 1/f (scintillement) = remontée en basse fréquence, la densité suit 1/√f.",
      "Le coin 1/f est la fréquence où les deux contributions sont égales ; en dessous, le bruit basse fréquence domine.",
      "Le RMS se lit en intégrant le carré de la densité sur la bande utile : réduire la bande réduit le bruit en √B.",
    ],
    formulas: ["e_R = √(4kTR) ≈ 4 nV/√Hz pour 1 kΩ à 25 °C", "V_rms = √(∫ e²(f) df)", "Bruit blanc : V_rms = e·√B", "RC : V_rms = √(kT/C)", "Crête-crête ≈ 6,6 × RMS"],
    traps: ["INOISE n'a de sens que si la source d'entrée a une amplitude AC non nulle.", "Un pic de densité en sortie trahit une résonance ou une marge de phase faible."],
  },
  mc: {
    title: "Monte Carlo et pire cas",
    read: [
      "Monte Carlo : chaque tirage donne à chaque composant une valeur aléatoire dans sa tolérance ; l'histogramme montre la dispersion réelle d'une production.",
      "Gauss avec tol = 3σ : 99,7 % des composants dans la tolérance, la majorité près du nominal. Uniforme : plus pessimiste.",
      "Pire cas : tous les composants poussés en même temps dans le sens défavorable. Borne garantie mais très improbable.",
      "La corrélation (ou la sensibilité) indique quels composants méritent une tolérance plus serrée.",
    ],
    formulas: ["σ_rel ≈ √(Σ (S_i · σ_i)²)", "S_i = (ΔM/M)/(Δx_i/x_i)", "Rendement = part des tirages dans [min, max]", "μ ± 3σ ≈ 99,7 % de la production"],
    traps: ["Une distribution bimodale ou très asymétrique signale un circuit non linéaire ou à la limite de fonctionnement.", "Pire cas par sensibilités : valable si la mesure est monotone sur la plage de tolérance."],
  },
};
