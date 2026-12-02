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
import { spawnSync } from 'node:child_process';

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
  ? ['cache', 'envoi', 'horodatage', 'mode', 'motif', 'transport']
  : ['cache', 'envoi', 'horodatage', 'mode', 'transport'];
verifier('champs rendus, et rien de plus  ', attendus, Object.keys(un.corps ?? {}).sort());

/*
 * LES PORTEES ACCORDEES NE DOIVENT PAS SORTIR.
 *
 * `verifierSmtp()` les rend dans son verdict en mode API — c'est utile au
 * diagnostic cote serveur. Mais la sonde est interrogeable par qui detient la
 * cle de service : publier la liste des portees accordees renseignerait sur
 * l'etendue exacte de l'acces dont ce compte dispose.
 */
verifier('les portees accordees ne sortent pas ', undefined, un.corps?.portees);

const brut = JSON.stringify(un.corps ?? {}).toLowerCase();
for (const s of ['refresh', 'token', 'secret', 'client_id', 'password', '1//', 'gocspx']) {
  verifier(`ne contient pas « ${s} »`.padEnd(32), false, brut.includes(s.toLowerCase()));
}

titre('=== 5. LE MOTIF, QUAND IL Y EN A UN, EST UN CODE COURT ===');
if (un.corps?.envoi === 'KO') {
  const codes = ['non_configure', 'jeton_expire', 'portee_insuffisante', 'jeton_non_echange',
    'identifiants_refuses', 'reseau', 'certificat', 'google_indisponible', 'autre'];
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
  /*
   * LES DEUX MOTIFS DU TRANSPORT PAR L'API, et leur distinction est le fond du
   * sujet : un jeton qui s'echange PARFAITEMENT mais n'autorise pas l'envoi ne
   * se soigne pas comme un jeton perime. Il faut REAUTORISER, pas reemettre.
   * Confondre les deux ferait tourner en rond pendant des heures.
   */
  ['portée insuffisante pour envoyer : https://www.googleapis.com/auth/gmail.readonly', 'portee_insuffisante'],
  ['portée insuffisante pour envoyer : aucune portée accordée', 'portee_insuffisante'],
  ['aucun jeton d’accès obtenu en échange', 'jeton_non_echange'],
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

titre('=== 9. LA BASCULE DE TRANSPORT, ET SON REPLI ===');
/*
 * POURQUOI UN SOUS-PROCESSUS, ET NON UNE VARIABLE CHANGEE A CHAUD.
 *
 * `config` est construite A L'IMPORT de `env.js`, une fois pour tout le
 * processus. Ecrire `process.env.MAIL_TRANSPORT = 'api'` ici ne changerait donc
 * RIEN : le module est deja charge, et le test passerait au vert en croyant
 * avoir bascule. C'est le precedent de `modeAvec()` dans `test:mot-de-passe`,
 * et pour exactement la meme raison.
 *
 * LA TROISIEME ASSERTION EST LA PLUS IMPORTANTE : demander `api` sans OAuth2
 * configure doit REDESCENDRE sur SMTP, qui sait s'authentifier par mot de
 * passe. Sans ce repli, une configuration incomplete produirait une erreur
 * d'authentification obscure alors que la cause est ailleurs.
 */
const verdictAvec = (variables) => {
  const r = spawnSync(
    process.execPath,
    ['--input-type=module', '-e',
      "const m = await import('./src/services/mail.service.js');" +
      'const v = await m.verifierSmtp();' +
      "console.log('@@' + JSON.stringify({ mode: v.mode, transport: v.transport }));"],
    {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, ...variables },
      encoding: 'utf8',
      timeout: 60_000,
    }
  );
  const ligne = (r.stdout || '').split('\n').find((l) => l.includes('@@'));
  try { return JSON.parse(ligne.slice(ligne.indexOf('@@') + 2)); }
  catch { return { erreur: (r.stderr || '').trim().split('\n')[0] || `code ${r.status}` }; }
};

const sansOAuth = {
  GOOGLE_OAUTH_CLIENT_ID: '',
  GOOGLE_OAUTH_CLIENT_SECRET: '',
  GOOGLE_OAUTH_REFRESH_TOKEN: '',
};

verifier('MAIL_TRANSPORT absent   -> smtp', 'smtp', verdictAvec({ MAIL_TRANSPORT: '' }).transport);
verifier('MAIL_TRANSPORT=smtp     -> smtp', 'smtp', verdictAvec({ MAIL_TRANSPORT: 'smtp' }).transport);
verifier('MAIL_TRANSPORT=api      -> api ', 'api', verdictAvec({ MAIL_TRANSPORT: 'api' }).transport);
verifier('  « API » en majuscules -> api ', 'api', verdictAvec({ MAIL_TRANSPORT: '  API  ' }).transport);
verifier('api SANS OAuth2         -> repli smtp', 'smtp',
  verdictAvec({ MAIL_TRANSPORT: 'api', SMTP_PASS: 'abcdabcdabcdabcd', ...sansOAuth }).transport);
verifier('et le MODE reste inchange par la bascule', 'oauth2',
  verdictAvec({ MAIL_TRANSPORT: 'api' }).mode);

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
