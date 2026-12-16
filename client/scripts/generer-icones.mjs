#!/usr/bin/env node
/**
 * ===========================================================================
 *  LES ICÔNES DE COACHCONNECT, PRODUITES À PARTIR DES DEUX SOURCES
 * ===========================================================================
 *
 *   npm run generer:icones
 *
 * POURQUOI UN SCRIPT, ET PAS SIX FICHIERS POSÉS À LA MAIN.
 *
 * Les icônes d'un site sont des DÉRIVÉS : six tailles du même dessin. Posées
 * à la main, elles divergent au premier changement de logo — on en remplace
 * quatre, on en oublie deux, et c'est la plus petite, celle que personne ne
 * regarde, qui garde l'ancienne marque pendant des mois. Avec ce script, la
 * source fait autorité et les dérivés se refont en une commande.
 *
 * POURQUOI CHROMIUM PLUTÔT QU'UNE BIBLIOTHÈQUE D'IMAGES.
 *
 * Ni `sharp` ni `jimp` ne sont installés, et les ajouter pour redimensionner
 * six fichiers une fois par an serait cher : `sharp` embarque un binaire natif
 * par plateforme. Playwright, lui, est DÉJÀ une dépendance de développement du
 * client — les dix-neuf suites navigateur s'en servent. Son rééchantillonnage
 * est celui d'un navigateur, c'est-à-dire exactement celui qui affichera les
 * icônes.
 *
 * ───────────────────────────────────────────────────────────────────────────
 *  TROIS DÉCISIONS QUI NE SE DEVINENT PAS EN LISANT LE RÉSULTAT
 * ───────────────────────────────────────────────────────────────────────────
 *
 * 1. L'ICÔNE APPLE EST SUR FOND BLANC, et c'est volontaire. iOS n'honore pas
 *    la transparence d'un `apple-touch-icon` : il l'aplatit sur du NOIR. Un
 *    symbole gris foncé sur fond noir disparaît. Les autres icônes gardent
 *    leur transparence, parce que leurs plateformes la respectent.
 *
 * 2. L'IMAGE OPEN GRAPH EST EN PAYSAGE 1200x630, sur fond blanc. Les réseaux
 *    sociaux recadrent une image carrée sans prévenir, en général en coupant
 *    le haut et le bas : le mot « CoachConnect », qui est sous le symbole,
 *    serait le premier perdu. Le logo est donc posé ENTIER dans un cadre à la
 *    bonne proportion, plutôt que livré carré en espérant un bon recadrage.
 *
 * 3. LA SOURCE N'EST PAS SERVIE. Les deux fichiers de 1024 px vivent dans
 *    `src/assets/`, pas dans `public/` : ce qui est dans `public/` est copié
 *    tel quel dans le paquet et téléchargé par les visiteurs. Un favicon de
 *    139 ko pour afficher 32 pixels serait absurde.
 * ===========================================================================
 */

import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

const chemin = (relatif) => fileURLToPath(new URL('../' + relatif, import.meta.url));

const SOURCES = {
  complet: chemin('src/assets/marque/logo-coachconnect.png'),
  icone: chemin('src/assets/marque/logo-coachconnect-icone.png'),
};

/**
 * Chaque cible dit SA raison d'être, parce qu'une liste de tailles sans
 * destinataire est impossible à maintenir : on n'ose plus rien retirer.
 */
const CIBLES = [
  {
    fichier: 'favicon-32.png',
    source: 'icone',
    largeur: 32,
    hauteur: 32,
    fond: null,
    pourquoi: 'onglet du navigateur',
  },
  {
    fichier: 'apple-touch-icon-180.png',
    source: 'icone',
    largeur: 180,
    hauteur: 180,
    fond: '#ffffff',
    marge: 0.14,
    pourquoi: 'ecran d accueil iOS — fond blanc OBLIGATOIRE, voir en-tete',
  },
  {
    fichier: 'icone-192.png',
    source: 'icone',
    largeur: 192,
    hauteur: 192,
    fond: null,
    pourquoi: 'manifeste, taille courante Android',
  },
  {
    fichier: 'icone-512.png',
    source: 'icone',
    largeur: 512,
    hauteur: 512,
    fond: null,
    pourquoi: 'manifeste, ecran de lancement',
  },
  {
    /*
     * L'ICONE « MASQUABLE » D'ANDROID, ET POURQUOI ELLE EST A PART.
     *
     * Android ne pose pas l'icone telle quelle : il la DECOUPE a la forme du
     * lanceur — cercle, goutte, carre arrondi, selon le constructeur. Une
     * icone transparente a bords vifs s'y retrouve rognee, et c'est ainsi
     * qu'un logo finit en petit dessin dans un rond blanc.
     *
     * LA ZONE DE SECURITE EST UN CERCLE de 80 % du cote : tout ce qui est
     * dedans survit a n'importe quel masque. Le symbole est donc dessine a
     * 80 % et centre, et le fond est PLEIN — un fond transparent serait
     * rempli de noir par certains lanceurs, exactement comme sur iOS.
     *
     * Elle ne remplace pas `icone-512` : celle-ci garde `purpose: any`, pour
     * les contextes qui affichent l'icone sans la masquer.
     */
    fichier: 'icone-maskable-512.png',
    source: 'icone',
    largeur: 512,
    hauteur: 512,
    fond: '#ffffff',
    marge: 0.1,
    pourquoi: 'Android — decoupee par le lanceur, zone de securite de 80 %',
  },
  {
    fichier: 'og-1200x630.png',
    source: 'complet',
    largeur: 1200,
    hauteur: 630,
    fond: '#ffffff',
    hauteurLogo: 470,
    pourquoi: 'partage sur les reseaux sociaux et les messageries',
  },

  /*
   * LES DEUX TAILLES DE L'INTERFACE, ET POURQUOI ELLES NE SONT PAS LA SOURCE.
   *
   * La premiere version importait directement les fichiers de 1024 px dans les
   * composants. Le paquet construit l'a dit tout de suite : 90 ko telecharges
   * pour afficher un symbole de 32 px dans la barre de navigation, et 139 ko
   * pour un logo de 112 px sur la page de connexion. Le navigateur reduit
   * l'image sans se plaindre — c'est bien le probleme, rien ne proteste.
   *
   * CHAQUE TAILLE EST LE DOUBLE DE SA TAILLE D'AFFICHAGE, pour les ecrans a
   * double densite, qui sont la norme sur telephone et sur portable recent.
   * Au-dela, on paierait des pixels que personne ne voit.
   */
  {
    fichier: 'symbole-64.png',
    source: 'icone',
    largeur: 64,
    hauteur: 64,
    fond: null,
    dossier: 'src/assets/marque/rendus',
    pourquoi: 'barre de navigation — affiche a 32 px, double densite',
  },
  {
    fichier: 'logo-256.png',
    source: 'complet',
    largeur: 256,
    hauteur: 256,
    fond: null,
    dossier: 'src/assets/marque/rendus',
    pourquoi: 'pages de connexion et d inscription — affiche a 112 px',
  },
];

const SORTIE = chemin('public/icones');

/* ------------------------------------------------------------------ */

for (const [nom, fichier] of Object.entries(SOURCES)) {
  if (!existsSync(fichier)) {
    console.error(`\nARRET : la source « ${nom} » est introuvable.\n  ${fichier}\n`);
    process.exit(1);
  }
}

/** Deux destinations : `public/` pour les URL stables, `src/` pour le paquet. */
const dossierDe = (cible) => (cible.dossier ? chemin(cible.dossier) : SORTIE);

for (const cible of CIBLES) {
  const dossier = dossierDe(cible);
  if (!existsSync(dossier)) mkdirSync(dossier, { recursive: true });
}

/*
 * L'IMAGE EST PASSÉE EN BASE64 DANS LA PAGE, et non par une URL `file://`.
 * Sous Windows, un chemin `C:\...` transformé en URL de fichier est une source
 * d'échecs silencieux : l'image ne charge pas, la capture rend un carré vide,
 * et rien ne proteste. En base64, il n'y a plus de chemin à interpréter.
 */
const enBase64 = (fichier) =>
  'data:image/png;base64,' + readFileSync(fichier).toString('base64');

const donnees = {
  complet: enBase64(SOURCES.complet),
  icone: enBase64(SOURCES.icone),
};

const navigateur = await chromium.launch();
const resultats = [];

try {
  for (const cible of CIBLES) {
    const { fichier, source, largeur, hauteur, fond, marge = 0, hauteurLogo } = cible;

    const cote = hauteurLogo ?? Math.round(Math.min(largeur, hauteur) * (1 - 2 * marge));

    const page = await navigateur.newPage({
      viewport: { width: largeur, height: hauteur },
      deviceScaleFactor: 1,
    });

    await page.setContent(`<!doctype html><html><head><style>
      html, body { margin: 0; padding: 0; width: 100%; height: 100%;
                   background: ${fond ?? 'transparent'}; }
      body { display: flex; align-items: center; justify-content: center; }
      img  { display: block; height: ${cote}px; width: auto; }
    </style></head><body><img src="${donnees[source]}" alt=""></body></html>`);

    /*
     * ON ATTEND LE DÉCODAGE, on ne le suppose pas. `setContent` rend la main
     * quand le DOM est prêt, ce qui n'est pas quand l'image est DÉCODÉE : sans
     * cette attente, la capture peut saisir la page avant le premier rendu de
     * l'image et produire un fichier vide — qui a l'air d'un fichier valide.
     */
    await page.evaluate(() => document.querySelector('img').decode());

    const tampon = await page.screenshot({ omitBackground: fond === null });
    writeFileSync(`${dossierDe(cible)}/${fichier}`, tampon);
    await page.close();

    resultats.push({
      ou: cible.dossier ?? 'public/icones',
      fichier,
      largeur: tampon.readUInt32BE(16),
      hauteur: tampon.readUInt32BE(20),
      ko: Math.round(tampon.length / 102.4) / 10,
      fond: fond ?? 'transparent',
      pourquoi: cible.pourquoi,
    });
  }
} finally {
  await navigateur.close();
}

/*
 * ON RELIT LES DIMENSIONS DANS LES OCTETS PRODUITS, et on ne se contente pas
 * de réafficher les tailles demandées : c'est la différence entre « j'ai
 * demandé 192 » et « le fichier fait 192 ».
 */
console.log('\n=== Images produites ===\n');
let faute = 0;
let ouPrecedent = null;
for (const r of resultats) {
  if (r.ou !== ouPrecedent) {
    console.log(`  --- client/${r.ou} ---`);
    ouPrecedent = r.ou;
  }
  const attendu = CIBLES.find((c) => c.fichier === r.fichier);
  const conforme = r.largeur === attendu.largeur && r.hauteur === attendu.hauteur;
  if (!conforme) faute += 1;
  console.log(
    `  ${conforme ? 'OK  ' : 'ECHEC'} ${r.fichier.padEnd(26)} ${String(r.largeur).padStart(4)}x${String(r.hauteur).padEnd(4)}` +
      `  ${String(r.ko).padStart(5)} ko  fond ${r.fond}`,
  );
  console.log(`       ${r.pourquoi}`);
}

console.log('');
process.exitCode = faute === 0 ? 0 : 1;
