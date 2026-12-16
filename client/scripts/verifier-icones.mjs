#!/usr/bin/env node
/**
 * ===========================================================================
 *  CHAQUE ICÔNE DÉCLARÉE EXISTE-T-ELLE, ET SERA-T-ELLE SERVIE ?
 * ===========================================================================
 *
 *   npm run build && npm run verifier:icones
 *
 * POURQUOI CE CONTRÔLE EXISTE.
 *
 * Une icône peut échouer de deux manières, et aucune des deux ne se voit en
 * développement :
 *
 *   1. ELLE N'EST PAS DANS LE PAQUET. `index.html` la déclare, le fichier a
 *      été renommé ou n'a jamais été produit : le navigateur reçoit un 404 et
 *      affiche son icône par défaut. Personne ne regarde jamais la console
 *      pour un favicon.
 *
 *   2. ELLE EST DANS LE PAQUET, MAIS VERCEL SERT `index.html` À SA PLACE. La
 *      règle de réécriture envoie tout vers la page, sauf une liste de
 *      chemins. Une icône posée hors de cette liste est servie en HTML, avec
 *      un code 200 : rien n'échoue, et l'image ne s'affiche simplement pas.
 *      EN LOCAL, VITE SERT LE FICHIER DIRECTEMENT — le défaut n'apparaît donc
 *      QU'UNE FOIS DÉPLOYÉ, c'est-à-dire au pire moment.
 *
 * LA RÈGLE EST LUE DANS `vercel.json`, JAMAIS RECOPIÉE ICI. Un contrôle qui
 * porte son propre double de la configuration finit par éprouver une règle qui
 * n'existe plus, et il rend vert pour une raison fausse.
 * ===========================================================================
 */

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

const chemin = (relatif) => fileURLToPath(new URL('../' + relatif, import.meta.url));

const DIST = chemin('dist');
const dire = (s) => console.log(s);

let fautes = 0;
const ok = (texte) => dire('  \u001b[32mOK\u001b[0m    ' + texte);
const echec = (texte) => {
  fautes += 1;
  dire('  \u001b[31mECHEC\u001b[0m ' + texte);
};

if (!existsSync(`${DIST}/index.html`)) {
  console.error('\n\u001b[31mARRET\u001b[0m  client/dist/index.html est introuvable.');
  console.error('       Lancez `npm run build` avant ce controle : sans le paquet,');
  console.error('       toute verification passerait au vert sur un repertoire vide.\n');
  process.exit(1);
}

/* ---------- LA REGLE DE REECRITURE, LUE A LA SOURCE ---------- */

const vercel = JSON.parse(readFileSync(chemin('vercel.json'), 'utf8'));
const regle = vercel.rewrites?.find((r) => r.destination === '/index.html');
const enumeration = regle?.source?.match(/\(\?!([^)]+)\)/)?.[1];

if (!enumeration) {
  console.error('\n\u001b[31mARRET\u001b[0m  la regle de reecriture de vercel.json n a pas ete reconnue.\n');
  process.exit(1);
}

const horsReecriture = new RegExp('^/(' + enumeration + ')');

dire('\n=== Regle de reecriture lue dans vercel.json ===\n');
dire('  chemins servis tels quels : ' + enumeration.replace(/\\/g, ''));

/* ---------- LES ICONES DECLAREES ---------- */

const html = readFileSync(`${DIST}/index.html`, 'utf8');

/*
 * ON COLLECTE LES CHEMINS DEPUIS LE PAQUET CONSTRUIT, pas depuis le fichier
 * source : c'est le paquet qui sera deploye, et c'est lui qui peut differer.
 */
const declarees = new Set();

for (const [, valeur] of html.matchAll(/<link[^>]+href="(\/[^"]+)"/g)) declarees.add(valeur);
for (const [, valeur] of html.matchAll(/<meta[^>]+content="([^"]*\/icones\/[^"]+)"/g)) {
  declarees.add(valeur.replace(/^https?:\/\/[^/]+/, ''));
}

/* Le manifeste declare ses propres icones : elles comptent autant. */
const manifeste = [...declarees].find((c) => c.endsWith('.webmanifest'));
if (manifeste && existsSync(DIST + manifeste)) {
  const json = JSON.parse(readFileSync(DIST + manifeste, 'utf8'));
  for (const icone of json.icons ?? []) declarees.add(icone.src);
}

const chemins = [...declarees].filter((c) => !c.startsWith('/assets/'));

if (chemins.length === 0) {
  console.error('\n\u001b[31mARRET\u001b[0m  aucune icone declaree n a ete trouvee dans dist/index.html.');
  console.error('       Un controle qui ne trouve rien a verifier ne verifie rien.\n');
  process.exit(1);
}

dire('\n=== ' + chemins.length + ' chemin(s) declare(s), hors paquet hache ===\n');

for (const c of chemins.sort()) {
  const present = existsSync(DIST + c);
  const servi = horsReecriture.test(c);

  if (!present) {
    echec(c + '  —  ABSENT du paquet : le navigateur recevra un 404');
    continue;
  }
  if (!servi) {
    echec(c + '  —  present, mais REECRIT vers index.html : servi en HTML, code 200');
    continue;
  }
  const taille = Math.round(readFileSync(DIST + c).length / 102.4) / 10;
  ok(c.padEnd(36) + String(taille).padStart(6) + ' ko  present et servi tel quel');
}

/* ---------- LE LOGO DE VITE NE DOIT PLUS ETRE LA ---------- */

dire('');
if (existsSync(`${DIST}/favicon.svg`)) {
  echec('favicon.svg est encore dans le paquet : le logo du gabarit de depart');
} else {
  ok('aucun favicon.svg : le logo du gabarit de depart a bien disparu');
}

dire('');
if (fautes === 0) {
  dire('  Toutes les icones declarees existent et echappent a la reecriture.\n');
} else {
  dire('  \u001b[31m' + fautes + ' faute(s).\u001b[0m\n');
}
process.exitCode = fautes === 0 ? 0 : 1;
