#!/usr/bin/env node
/**
 * ===========================================================================
 *  SUITE — LES PAGES DE CONFIDENTIALITÉ
 * ===========================================================================
 *
 *   npm run test:confidentialite        (depuis client/)
 *
 * CE QUE CETTE SUITE PROUVE, ET POURQUOI CHAQUE POINT EST LÀ.
 *
 *  1. LA PAGE S'OUVRE SANS SESSION. C'est l'exigence qui fait passer ou rater
 *     la vérification Google : son relecteur n'a pas de compte. Le test visite
 *     l'adresse sans jeton et vérifie que l'URL N'A PAS BOUGÉ — une
 *     redirection vers /login serait un refus de vérification.
 *
 *  2. ELLE EST HORS DES DEUX GARDES, vérifié sur le SOURCE et non dans le
 *     navigateur. Sous `PublicRoute`, un connecté serait renvoyé vers
 *     l'accueil et ne pourrait plus relire la politique qu'il a acceptée.
 *     Ce cas ne peut pas être joué dans le navigateur : la session tient dans
 *     un cookie httpOnly que React ne peut ni lire ni écrire, donc poser un
 *     faux jeton ne simulerait rien et le test passerait au vert sans avoir
 *     mesuré ce qu'il affirme. On éprouve donc la cause — la structure du
 *     routage — et le commentaire de la section 2 le détaille.
 *
 *  3. AUCUNE INFORMATION D'INFRASTRUCTURE N'Y FIGURE. Exigence explicite : une
 *     politique de confidentialité est une page publique et indexée, et les
 *     robots qui balaient les ports la lisent comme les autres.
 *
 *     LA DISTINCTION QUE CE TEST FAIT RESPECTER, et elle est fine :
 *       INTERDIT  nom de machine, adresse IP, port, hébergeur du serveur,
 *                 brique technique interne (relais, conteneur, automate).
 *       AUTORISÉ  le nom des sous-traitants de DONNÉES (Stripe, Cloudinary,
 *                 Google, Atlas…), que le RGPD oblige au contraire à nommer.
 *     « Stripe traite les paiements » est une obligation légale ; « l'API
 *     tourne sur telle machine » n'apprend rien à l'utilisateur et beaucoup à
 *     un attaquant.
 *
 *  4. LE LIEN EXISTE LÀ OÙ ON LE CHERCHERA. `/` renvoie vers `/home`, qui
 *     exige une session : l'écran de connexion est le SEUL écran public, donc
 *     le seul endroit où le relecteur de Google verra un lien.
 *
 * ---------------------------------------------------------------------------
 *  POURQUOI UN SERVEUR STATIQUE ÉCRIT ICI, ET NON `vite preview`
 * ---------------------------------------------------------------------------
 *
 * Trois raisons :
 *   - il reproduit la RÈGLE DE RÉÉCRITURE de `vercel.json` — qu'il LIT dans ce
 *     fichier plutôt que de la recopier —, donc il éprouve la production et
 *     pas seulement le serveur de développement ;
 *   - il écoute sur 127.0.0.1, alors que Vite n'écoute qu'en IPv6 sur ce
 *     poste — leçon déjà payée ;
 *   - il n'a besoin ni de l'API, ni de Mongo : la page n'appelle aucun
 *     service. La suite tourne donc sans la pile.
 *
 * ⚠️ ELLE EXIGE QUE `npm run build` AIT ÉTÉ LANCÉ : elle sert `dist/`. Si le
 * dossier manque, elle le dit et échoue, au lieu de valider le vide — un
 * contrôle d'absence sur une page introuvable passerait tout au vert.
 */

import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile, access } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ICI = dirname(fileURLToPath(import.meta.url));
const DIST = join(ICI, '..', 'dist');

/**
 * La page jumelle, dans le dépôt du portfolio.
 *
 * ELLE EST HORS DE CE DÉPÔT, donc le contrôle est FACULTATIF : sur une autre
 * machine, ou pour quelqu'un qui n'a pas ce second dépôt, le chemin n'existe
 * pas. La suite l'annonce alors comme non éprouvée au lieu d'échouer — mais
 * elle ne prétend jamais l'avoir vérifiée.
 */
const PAGE_PORTFOLIO = join(
  process.env.USERPROFILE || process.env.HOME || '',
  'Documents',
  'PortFolio3Dbis',
  'public',
  'politique-confidentialite.html'
);

const resultats = [];
const verifier = (nom, attendu, obtenu) => {
  const ok = JSON.stringify(attendu) === JSON.stringify(obtenu);
  resultats.push({ nom, ok });
  console.log(`  ${ok ? '\u001b[32mOK  \u001b[0m' : '\u001b[31mECHEC\u001b[0m'} ${nom}`);
  if (!ok) console.log(`        attendu ${JSON.stringify(attendu)}, obtenu ${JSON.stringify(obtenu)}`);
};
const titre = (s) => console.log(`\n\u001b[1;34m${s}\u001b[0m`);
const note = (s) => console.log(`  \u001b[33mNOTE\u001b[0m  ${s}`);

/* -------------------------------------------------------------------------
 *  CE QUI NE DOIT JAMAIS APPARAÎTRE DANS UNE PAGE PUBLIQUE
 * ------------------------------------------------------------------------- */

const INTERDITS = [
  // Le nom de machine et l'adresse du serveur, sous toutes leurs formes. Les
  // motifs sont volontairement GÉNÉRIQUES : écrire le vrai nom d'hôte dans un
  // fichier suivi par git serait recopier ici ce qu'on veut cacher là-bas.
  [/srv\d{5,}/i, 'un nom de machine (srv…)'],
  [/\bhstgr\b/i, 'le domaine technique de l’hébergeur'],
  [/hostinger/i, 'le nom de l’hébergeur du serveur'],
  [/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, 'une adresse IP'],
  [/:(?:5000|5678|5173|8080|27017)\b/, 'un numéro de port interne'],
  [/\bcaddy\b/i, 'le relais interne'],
  [/\bdocker\b/i, 'la couche de conteneurs'],
  [/\bn8n\b/i, 'l’automate interne'],
  [/mongodb\+srv/i, 'une chaîne de connexion à la base'],
  [/\bnginx\b|\btraefik\b/i, 'un serveur frontal'],
];

/* -------------------------------------------------------------------------
 *  UN SERVEUR STATIQUE QUI SE COMPORTE COMME VERCEL
 * ------------------------------------------------------------------------- */

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

/*
 * LA REGLE DE REECRITURE EST LUE DANS `vercel.json`, PAS RECOPIEE ICI.
 *
 * Elle l'etait, et les deux ont diverge le jour ou une famille de fichiers a
 * ete ajoutee a l'exclusion : le test continuait d'eprouver une regle qui
 * n'existait plus, donc il validait une configuration qu'il ne lisait plus.
 * Un double d'une valeur de configuration finit toujours par mentir ; la seule
 * question est quand.
 *
 * Le motif de Vercel est une negation en tete de chemin — `/((?!a|b|c).*)` —
 * donc ce qui est EXCLU de la reecriture est exactement ce que la parenthese
 * negative enumere. On extrait cette enumeration, et on la rejoue telle quelle.
 */
const REECRITURE = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'))
  .rewrites.find((r) => r.destination === '/index.html');

const enumeration = REECRITURE?.source?.match(/\(\?!([^)]+)\)/)?.[1];
if (!enumeration) {
  console.error('\n\u001b[31mARRET\u001b[0m  la regle de reecriture de vercel.json n a pas ete reconnue.');
  console.error('       Sans elle, ce serveur de test ne reproduit plus la production,');
  console.error('       et tout controle d absence passerait au vert pour une mauvaise raison.\n');
  process.exit(1);
}

/** Reproduit `rewrites` de vercel.json : tout vers index.html, sauf ceci. */
const HORS_REECRITURE = new RegExp('^/(' + enumeration + ')');

async function demarrerServeur() {
  try {
    await access(join(DIST, 'index.html'));
  } catch {
    console.error('\n\u001b[31mARRET\u001b[0m  client/dist/index.html est introuvable.');
    console.error('       Lancez `npm run build` avant cette suite : sans le paquet,');
    console.error('       tout controle d absence passerait au vert sur une page vide.\n');
    process.exit(1);
  }

  const serveur = createServer(async (req, res) => {
    const chemin = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const cible = HORS_REECRITURE.test(chemin) ? chemin : '/index.html';
    try {
      const contenu = await readFile(join(DIST, cible));
      res.writeHead(200, { 'Content-Type': TYPES[extname(cible)] || 'application/octet-stream' });
      res.end(contenu);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('introuvable');
    }
  });

  await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
  return { serveur, base: `http://127.0.0.1:${serveur.address().port}` };
}

/* -------------------------------------------------------------------------
 *  LA SUITE
 * ------------------------------------------------------------------------- */

const { serveur, base } = await demarrerServeur();
const navigateur = await chromium.launch();

try {
  /* === 1 === */
  titre('=== 1. LA PAGE S OUVRE SANS SESSION (ce que verra Google) ===');

  const vierge = await navigateur.newContext();
  const p1 = await vierge.newPage();
  await p1.goto(`${base}/confidentialite`, { waitUntil: 'networkidle' });

  verifier(
    'l URL n a pas bouge (pas de renvoi vers /login)',
    '/confidentialite',
    new URL(p1.url()).pathname
  );

  const texteSansSession = (await p1.locator('body').innerText()).trim();

  // L'ANCRAGE DE PRESENCE, ET IL EST INDISPENSABLE.
  //
  // Les controles d'absence qui suivent seraient TOUS au vert sur une page
  // blanche : on ne trouve rien dans rien. On etablit donc d'abord que la page
  // porte reellement son contenu, et seulement ensuite on y cherche ce qui ne
  // doit pas y etre. Lecon deja payee sur un controle de confidentialite de ce
  // projet.
  verifier('le titre est affiche', true, /Politique de confidentialité/i.test(texteSansSession));
  verifier('le contenu est consequent (> 2500 caracteres)', true, texteSansSession.length > 2500);
  verifier('la section des droits est la', true, /droit d.accès/i.test(texteSansSession));
  verifier('la mention d usage limité de Google est la', true, /usage limité/i.test(texteSansSession));
  console.log(`        (${texteSansSession.length} caracteres lus : l absence sera mesuree sur du contenu)`);

  /* === 2 === */
  titre('=== 2. ELLE EST HORS DES DEUX GARDES (lu dans le source) ===');

  /*
   * POURQUOI CE POINT EST VERIFIE SUR LE SOURCE ET NON DANS LE NAVIGATEUR.
   *
   * Le cas « un utilisateur DEJA CONNECTE doit pouvoir relire la politique »
   * demanderait d'ouvrir une session. Or la session de ce projet tient dans un
   * COOKIE httpOnly que React ne peut ni lire ni ecrire (AuthContext, l.18), et
   * `estConnecte` vaut `Boolean(utilisateur)`, c'est-a-dire le resultat d'un
   * appel a l'API.
   *
   * Poser un jeton dans `localStorage` ne simulerait donc RIEN : le contexte
   * resterait « non connecte », la page s'afficherait, et le test passerait au
   * vert sans avoir rien eprouve. Un faux vert, et de la pire espece : celui
   * qui affirme exactement ce qu'il n'a pas mesure.
   *
   * On verifie donc la STRUCTURE, qui est la cause : la route est-elle
   * declaree hors du bloc `PublicRoute` et hors du bloc `ProtectedRoute` ? Si
   * quelqu'un la deplace un jour sous une garde, ce test tombe.
   */
  const sourceApp = await readFile(join(ICI, '..', 'src', 'App.jsx'), 'utf8');

  /**
   * Fin du bloc `<Route …>` ouvert a `depart`, en equilibrant les balises.
   *
   * ⚠️ UN PREMIER JET PAR EXPRESSION REGULIERE S'EST TROMPE, et la facon dont
   * il s'est trompe vaut d'etre gardee : le motif `<Route[^>]*?(\/)?>` lisait
   * `<Route element={<PublicRoute />}>` comme une balise AUTO-FERMANTE, parce
   * que le `/>` de l'attribut arrive avant le `>` de la balise. Le bloc n'etait
   * donc jamais ouvert, sa fin tombait a la fin du fichier, et la route
   * paraissait enfermee dedans. Deux assertions voisines passaient quand meme,
   * par accident : la route etudiee est declaree AVANT ces blocs.
   *
   * D'ou cet automate, qui suit la PROFONDEUR DES ACCOLADES : le `>` qui
   * termine une balise est celui rencontre hors de toute accolade.
   */
  const finDuBloc = (texte, depart) => {
    let profondeur = 0;
    let i = depart;

    while (i < texte.length) {
      if (texte.startsWith('</Route>', i)) {
        profondeur -= 1;
        if (profondeur === 0) return i;
        i += 8;
        continue;
      }

      if (/^<Route\b/.test(texte.slice(i, i + 7))) {
        let j = i + 6;
        let accolades = 0;
        let autoFermante = false;
        while (j < texte.length) {
          const c = texte[j];
          if (c === '{') accolades += 1;
          else if (c === '}') accolades -= 1;
          else if (c === '>' && accolades === 0) {
            // La balise se termine ici ; `/` juste avant signifie auto-fermante.
            autoFermante = texte.slice(0, j).trimEnd().endsWith('/');
            break;
          }
          j += 1;
        }
        if (!autoFermante) profondeur += 1;
        i = j + 1;
        continue;
      }

      i += 1;
    }
    return texte.length;
  };

  /**
   * L'ANALYSEUR EST LUI-MEME EPROUVE, SUR DES CAS DONT LA REPONSE EST CONNUE.
   *
   * Sans cela, un analyseur casse qui repondrait toujours « hors du bloc »
   * validerait la route etudiee sans rien avoir mesure — et c'est exactement ce
   * qui vient d'arriver au premier jet, a l'envers. Trois temoins :
   * `/login` est sous `PublicRoute`, `/home` sous `ProtectedRoute`, et
   * `/reinitialiser-mot-de-passe` hors des deux.
   */
  const dansLeBloc = (garde, chemin) => {
    const debut = sourceApp.indexOf(`<Route element={<${garde} />}>`);
    if (debut < 0) return null;
    const fin = finDuBloc(sourceApp, debut);
    const pos = sourceApp.indexOf(`path="${chemin}"`);
    if (pos < 0) return null;
    return pos > debut && pos < fin;
  };

  titre('=== 2a. L ANALYSEUR DE ROUTAGE, EPROUVE SUR DES TEMOINS ===');
  verifier('/login est bien SOUS PublicRoute', true, dansLeBloc('PublicRoute', '/login'));
  verifier('/home est bien SOUS ProtectedRoute', true, dansLeBloc('ProtectedRoute', '/home'));
  verifier(
    '/home n est PAS sous PublicRoute',
    false,
    dansLeBloc('PublicRoute', '/home')
  );
  verifier(
    '/reinitialiser-mot-de-passe est hors des deux',
    [false, false],
    [
      dansLeBloc('PublicRoute', '/reinitialiser-mot-de-passe'),
      dansLeBloc('ProtectedRoute', '/reinitialiser-mot-de-passe'),
    ]
  );

  titre('=== 2b. ET LA ROUTE ETUDIEE, MESUREE PAR LE MEME ANALYSEUR ===');

  verifier(
    'la route est bien declaree dans App.jsx',
    true,
    sourceApp.includes('path="/confidentialite"')
  );
  verifier('/confidentialite est HORS de PublicRoute', false, dansLeBloc('PublicRoute', '/confidentialite'));
  verifier('/confidentialite est HORS de ProtectedRoute', false, dansLeBloc('ProtectedRoute', '/confidentialite'));
  verifier('elle n est pas non plus sous Layout', false, dansLeBloc('Layout', '/confidentialite'));

  /* === 3 === */
  titre('=== 3. AUCUNE INFORMATION D INFRASTRUCTURE (sur du contenu etabli) ===');

  for (const [motif, libelle] of INTERDITS) {
    verifier(`ne divulgue pas ${libelle}`.padEnd(46), false, motif.test(texteSansSession));
  }

  titre('=== 3bis. ET LES SOUS-TRAITANTS SONT BIEN NOMMES (obligation RGPD) ===');
  for (const nom of ['Stripe', 'Cloudinary', 'Google', 'Atlas']) {
    verifier(`${nom} est nomme comme destinataire`.padEnd(46), true, texteSansSession.includes(nom));
  }

  /* === 4 === */
  titre('=== 4. LE LIEN EXISTE SUR LE SEUL ECRAN PUBLIC ===');

  const p3 = await (await navigateur.newContext()).newPage();
  await p3.goto(`${base}/login`, { waitUntil: 'networkidle' });

  const lienConnexion = p3.getByRole('link', { name: /politique de confidentialité/i });
  verifier('un lien est present sur /login', 1, await lienConnexion.count());

  await lienConnexion.first().click();
  await p3.waitForURL(/\/confidentialite$/, { timeout: 10_000 });
  verifier('il mene bien a la page', '/confidentialite', new URL(p3.url()).pathname);

  const p4 = await (await navigateur.newContext()).newPage();
  await p4.goto(`${base}/register`, { waitUntil: 'networkidle' });
  verifier(
    'un lien est present sur /register (moment du consentement)',
    1,
    await p4.getByRole('link', { name: /politique de confidentialité/i }).count()
  );

  /* === 5 === */
  titre('=== 5. LA PAGE JUMELLE DU PORTFOLIO ===');

  let texteJumelle = null;
  try {
    await access(PAGE_PORTFOLIO);
    const p5 = await (await navigateur.newContext()).newPage();
    await p5.goto(pathToFileURL(PAGE_PORTFOLIO).href, { waitUntil: 'load' });
    texteJumelle = (await p5.locator('body').innerText()).trim();
  } catch {
    texteJumelle = null;
  }

  if (texteJumelle === null) {
    note('page du portfolio absente de cette machine : NON EPROUVEE.');
    note('Elle vit dans un autre depot ; ce n est pas un echec, mais ce n est pas');
    note('une validation non plus.');
  } else {
    verifier('le titre est affiche', true, /Politique de confidentialité/i.test(texteJumelle));
    verifier('le contenu est consequent (> 2000 caracteres)', true, texteJumelle.length > 2000);
    verifier('la mention d usage limité y est', true, /usage limité/i.test(texteJumelle));
    verifier('les acces Google y sont decrits', true, /Gmail/.test(texteJumelle));
    for (const [motif, libelle] of INTERDITS) {
      verifier(`ne divulgue pas ${libelle}`.padEnd(46), false, motif.test(texteJumelle));
    }
  }

  /* === 6 === */
  titre('=== 6. RIEN NE DOIT PARTIR AVEC UN MARQUEUR NON REMPLI ===');

  /*
   * CE CONTROLE N'ECHOUE PAS, ET C'EST VOULU.
   *
   * Les marqueurs « À REMPLIR » sont des decisions qui ne m'appartiennent pas
   * (quelle adresse de contact publier). Les traiter comme un echec bloquerait
   * la suite entiere sur une question ouverte ; les ignorer laisserait publier
   * une politique sans contact — refusee par Google et sans valeur juridique.
   * On les COMPTE donc, bien visiblement.
   */
  const marqueursAppli = (texteSansSession.match(/À REMPLIR/g) || []).length;
  const marqueursJumelle = texteJumelle ? (texteJumelle.match(/À REMPLIR/g) || []).length : 0;

  /*
   * DEUX POIDS, ET DEUX RAISONS.
   *
   * La page de l'application est COMPLÈTE : son adresse de contact est connue
   * et renseignée. Un marqueur qui y réapparaîtrait serait une régression, donc
   * un ÉCHEC — c'est la seule façon d'empêcher une publication muette.
   *
   * Celle du portfolio attend encore une valeur qui ne se trouve pas dans ce
   * dépôt : le nom exact de l'application dans la console Google. En faire un
   * échec bloquerait la suite sur une question ouverte ; l'ignorer laisserait
   * publier une page incomplète. On AVERTIT, bien visiblement.
   */
  verifier('la page de l application ne porte plus aucun marqueur', 0, marqueursAppli);
  verifier(
    'elle affiche une adresse de contact joignable',
    true,
    /[\w.+-]+@[\w.-]+\.\w{2,}/.test(texteSansSession)
  );

  if (marqueursJumelle) {
    note(`${marqueursJumelle} marqueur(s) restant sur la page du portfolio :`);
    note('le nom exact de l application dans la console Google. NE PAS LA PUBLIER AVANT.');
  } else if (texteJumelle !== null) {
    console.log('  \u001b[32mOK  \u001b[0m aucun marqueur restant : les deux pages sont publiables');
  }
} finally {
  await navigateur.close();
  serveur.close();
}

const echecs = resultats.filter((r) => !r.ok).length;
titre(`=== ${resultats.length - echecs}/${resultats.length} au vert, ${echecs} echec(s) ===`);

/*
 * LA LIGNE QUE LE LANCEUR SAIT LIRE, ET SON ABSENCE M'A COUTE UN FAUX ECHEC.
 *
 * `scripts/test-tout.mjs` l.819 extrait le score avec
 * `/(\d+)\/(\d+) vérifications réussies/`, et sa decision est
 * `if (code === 0 && score)`. Cette suite rendait bien 0, mais son bilan
 * s'ecrivait « 46/46 au vert » : le score etait donc ILLISIBLE, et la campagne
 * l'a classee en ECHEC alors que ses 46 assertions etaient toutes passees.
 *
 * PIRE QUE LE FAUX ECHEC : ses 46 verifications etaient ABSENTES du total de la
 * campagne. Une suite que le lanceur ne sait pas lire ne protege personne — elle
 * figure dans le registre, elle s'execute, et son resultat ne compte pas.
 *
 * Le libelle exact, accents compris, fait donc partie du contrat.
 */
console.log(`\n${resultats.length - echecs}/${resultats.length} vérifications réussies\n`);

process.exitCode = echecs ? 1 : 0;
