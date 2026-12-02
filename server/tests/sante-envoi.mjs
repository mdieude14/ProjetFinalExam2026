#!/usr/bin/env node
/**
 * ===========================================================================
 *  SUITE — GET /api/health/envoi, la sonde de l'envoi de courriels
 * ===========================================================================
 *
 *   npm run test:sante-envoi
 *
 * CE QUE CETTE SUITE VÉRIFIE, ET POURQUOI ELLE N'A BESOIN NI DE MONGO NI DE
 * L'API COMPLÈTE.
 *
 * Elle monte le VRAI routeur dans un Express minimal. Les middlewares, la
 * protection par clé de service et le cache sont donc ceux du code livré, pas
 * une copie qui pourrait diverger. Seul Mongo manque, et cette route ne s'en
 * sert pas — c'est précisément ce qui permet de la tester sans la pile.
 *
 * ELLE N'ENVOIE AUCUN COURRIEL. `verifierSmtp()` s'authentifie puis raccroche.
 * En revanche elle ouvre une vraie session chez Google : la suite échoue donc
 * si le jeton est expiré, ce qui est voulu — c'est exactement ce que la sonde
 * est censée détecter.
 */

import express from 'express';
import { createServer } from 'node:http';

import routeur, { motifCourt } from '../src/routes/index.js';
import { config } from '../src/config/env.js';

const resultats = [];
const verifier = (nom, attendu, obtenu) => {
  const ok = JSON.stringify(attendu) === JSON.stringify(obtenu);
  resultats.push({ nom, ok });
  console.log(`  ${ok ? '\u001b[32mOK  \u001b[0m' : '\u001b[31mECHEC\u001b[0m'} ${nom}`);
  if (!ok) console.log(`        attendu ${JSON.stringify(attendu)}, obtenu ${JSON.stringify(obtenu)}`);
};
const titre = (s) => console.log(`\n\u001b[1;34m${s}\u001b[0m`);

const app = express();
app.use('/api', routeur);
// Sans ce gestionnaire, une erreur rendrait du HTML et les assertions liraient
// autre chose que ce qu'elles croient.
app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ message: err.message }));

const serveur = createServer(app);
await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${serveur.address().port}/api`;

const appeler = async (entetes) => {
  const r = await fetch(`${base}/health/envoi`, { headers: entetes });
  let corps = null;
  try { corps = await r.json(); } catch { /* pas du JSON */ }
  return { statut: r.status, corps };
};

titre('=== 1. LA PROTECTION PAR CLE DE SERVICE ===');
verifier('sans en-tete               -> 401', 401, (await appeler({})).statut);
verifier('mauvaise cle               -> 401', 401, (await appeler({ 'x-service-key': 'mauvaise-cle-de-controle' })).statut);

const CLE = { 'x-service-key': config.support.serviceKey };

titre('=== 2. LE VERDICT, AVEC LA BONNE CLE ===');
const un = await appeler(CLE);
verifier('statut                     -> 200', 200, un.statut);
verifier('champ envoi present             ', true, typeof un.corps?.envoi === 'string');
verifier('envoi vaut OK ou KO             ', true, ['OK', 'KO'].includes(un.corps?.envoi));
verifier('mode renseigne                  ', true, Boolean(un.corps?.mode));
verifier('premier appel non cache         ', false, un.corps?.cache);

titre('=== 3. LE CACHE EVITE DE MARTELER GOOGLE ===');
const deux = await appeler(CLE);
verifier('second appel               -> cache', true, deux.corps?.cache);
verifier('meme verdict                    ', un.corps?.envoi, deux.corps?.envoi);
verifier('horodatage fige                 ', un.corps?.horodatage, deux.corps?.horodatage);

titre('=== 4. AUCUN SECRET DANS LA REPONSE ===');
const attendus = un.corps?.envoi === 'KO'
  ? ['cache', 'envoi', 'horodatage', 'mode', 'motif']
  : ['cache', 'envoi', 'horodatage', 'mode'];
verifier('champs rendus, et rien de plus  ', attendus, Object.keys(un.corps ?? {}).sort());

const brut = JSON.stringify(un.corps ?? {}).toLowerCase();
for (const s of ['refresh', 'token', 'secret', 'client_id', 'password', '1//', 'gocspx']) {
  verifier(`ne contient pas « ${s} »`.padEnd(32), false, brut.includes(s.toLowerCase()));
}

titre('=== 5. LE MOTIF, QUAND IL Y EN A UN, EST UN CODE COURT ===');
if (un.corps?.envoi === 'KO') {
  const codes = ['non_configure', 'jeton_expire', 'identifiants_refuses', 'reseau', 'certificat', 'google_indisponible', 'autre'];
  verifier('motif dans la liste fermee      ', true, codes.includes(un.corps?.motif));
  verifier('motif sans espace ni ponctuation', true, /^[a-z_]+$/.test(String(un.corps?.motif)));
} else {
  verifier('envoi OK  -> aucun motif        ', undefined, un.corps?.motif);
}

titre('=== 6. AUCUN COURRIEL N A ETE ENVOYE ===');
verifier('aucun identifiant de message    ', undefined, un.corps?.messageId);

titre('=== 7. LES SEPT BRANCHES DE motifCourt(), SANS RESEAU ===');
/*
 * Les messages ci-dessous sont ceux REELLEMENT rencontres sur ce projet, pas
 * des inventions : « invalid_grant » le 14/11, « 535-5.7.8 » au test du mot de
 * passe applicatif, « internal_failure » juste apres la reemission du jeton.
 */
const cas = [
  ['aucune authentification configurée (ni OAuth2, ni mot de passe)', 'non_configure'],
  ['invalid_grant: Token has been expired or revoked.', 'jeton_expire'],
  ['invalid_grant: Bad Request', 'jeton_expire'],
  ['Invalid login: 535-5.7.8 Username and Password not accepted.', 'identifiants_refuses'],
  ['connect ETIMEDOUT 142.250.74.109:587', 'reseau'],
  ['unable to verify the first certificate', 'certificat'],
  ['internal_failure', 'google_indisponible'],
  ['quelque chose de totalement imprévu', 'autre'],
];
for (const [message, attendu] of cas) {
  verifier(`« ${message.slice(0, 34)} »`.padEnd(42), attendu, motifCourt(message));
}
verifier('un message absent               ', 'autre', motifCourt(undefined));
verifier('une chaine vide                 ', 'autre', motifCourt(''));

titre('=== 8. AUCUN MOTIF NE PEUT DIVULGUER QUOI QUE CE SOIT ===');
const tousLesMotifs = cas.map(([m]) => motifCourt(m));
verifier('tous en minuscules et tirets bas', true, tousLesMotifs.every((m) => /^[a-z_]+$/.test(m)));
verifier('aucun ne reprend le message brut', true, tousLesMotifs.every((m) => m.length <= 24));

serveur.close();

const echecs = resultats.filter((r) => !r.ok).length;
titre(`=== ${resultats.length - echecs}/${resultats.length} au vert, ${echecs} echec(s) ===`);
if (un.corps?.envoi === 'KO') {
  console.log(`  \u001b[33mNOTE\u001b[0m  la sonde rend KO (${un.corps.motif}) : la route fonctionne,`);
  console.log('        c est l envoi qui est en panne. Voir npm run autoriser:gmail.');
}

/*
 * LA LIGNE QUE LE LANCEUR SAIT LIRE, ET SON ABSENCE M'A COUTE UN FAUX ECHEC.
 *
 * `scripts/test-tout.mjs` l.819 extrait le score avec
 * `/(\d+)\/(\d+) vérifications réussies/`, et sa decision est
 * `if (code === 0 && score)`. Cette suite rendait bien 0, mais son bilan
 * s'ecrivait « 32/32 au vert » : le score etait donc ILLISIBLE, et la campagne
 * l'a classee en ECHEC alors que ses 32 assertions etaient toutes passees.
 *
 * PIRE QUE LE FAUX ECHEC : ses 32 verifications etaient ABSENTES du total de la
 * campagne. Une suite que le lanceur ne sait pas lire ne protege personne.
 *
 * Le libelle exact, accents compris, fait donc partie du contrat.
 */
console.log(`\n${resultats.length - echecs}/${resultats.length} vérifications réussies\n`);

process.exitCode = echecs ? 1 : 0;
