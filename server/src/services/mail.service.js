import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import nodemailer from 'nodemailer';

import { config, estProduction } from '../config/env.js';

/**
 * ===========================================================================
 *  ENVOI D'E-MAILS
 * ===========================================================================
 *
 * DEUX DESTINATIONS, ET LA SECONDE N'EXISTE PAS EN PRODUCTION.
 *
 *   SMTP (Gmail)          les adresses réelles
 *   boîte de dépôt        `server/.boite-mails/`, un fichier JSON par e-mail
 *
 * POURQUOI UNE BOÎTE DE DÉPÔT. Les suites de test créent des comptes jetables
 * en `@….local` — un domaine réservé (RFC 6762) qui ne reçoit aucun e-mail.
 * Les envoyer par Gmail produirait des rebonds, et un compte d'envoi qui
 * rebondit voit sa réputation baisser : ses vrais e-mails finissent en
 * indésirables. Les tests ont en revanche besoin de LIRE l'e-mail pour
 * suivre le lien. D'où la règle, hors production uniquement :
 *
 *   destinataire en .local            boîte de dépôt, jamais Gmail
 *   identifiants SMTP non renseignés  boîte de dépôt, avec un avertissement
 *
 * La boîte est ignorée par git : elle contient des liens de réinitialisation
 * valides — courts et à usage unique, mais valides.
 * ===========================================================================
 */

const BOITE = fileURLToPath(new URL('../../.boite-mails/', import.meta.url));

/**
 * DEUX FAÇONS DE S'AUTHENTIFIER AUPRÈS DE GMAIL, ET L'ORDRE N'EST PAS NEUTRE.
 *
 * OAuth2 D'ABORD, parce que c'est la méthode que Google recommande et la seule
 * qui reste ouverte à tous les comptes. La page des mots de passe d'application
 * exige la validation en deux étapes — qu'une clé d'accès NE remplace PAS — et
 * Google la ferme sur les comptes récents ou sous Protection avancée. Le
 * 6 octobre, elle répondait « Le paramètre que vous recherchez n'est pas
 * disponible pour votre compte » sur la boîte dédiée du projet.
 *
 * LE MOT DE PASSE D'APPLICATION RESTE ACCEPTÉ, en second : une installation qui
 * en détient déjà un ne doit pas cesser de fonctionner.
 *
 * LE MÊME CLIENT OAUTH SERT L'ASSISTANT DE MESSAGERIE (module 15). Un seul
 * mécanisme pour lire la boîte et pour en envoyer, au lieu de deux secrets de
 * natures différentes pour le même compte.
 */
const oauthConfigure = () => Boolean(
  config.mail.utilisateur &&
  config.mail.oauth?.clientId &&
  config.mail.oauth?.clientSecret &&
  config.mail.oauth?.refreshToken
);

const motDePasseConfigure = () => Boolean(config.mail.utilisateur && config.mail.motDePasse);

/** L'envoi est-il configuré, par l'une ou l'autre voie ? */
const smtpConfigure = () => oauthConfigure() || motDePasseConfigure();

/** Quel mode sera employé — utile aux diagnostics, et aux messages d'erreur. */
export function modeEnvoi() {
  if (oauthConfigure()) return 'oauth2';
  if (motDePasseConfigure()) return 'mot de passe';
  return 'aucun';
}

let transporteur = null;
function transporteurSmtp() {
  /*
   * NODEMAILER RAFRAÎCHIT LE JETON LUI-MÊME. On ne lui donne que le jeton de
   * RAFRAÎCHISSEMENT : il obtient un jeton d'accès quand il en a besoin, et le
   * renouvelle à l'expiration. Rien à planifier de notre côté.
   */
  const auth = oauthConfigure()
    ? {
        type: 'OAuth2',
        user: config.mail.utilisateur,
        clientId: config.mail.oauth.clientId,
        clientSecret: config.mail.oauth.clientSecret,
        refreshToken: config.mail.oauth.refreshToken,
      }
    : { user: config.mail.utilisateur, pass: config.mail.motDePasse };

  transporteur ??= nodemailer.createTransport({
    host: config.mail.hote,
    port: config.mail.port,
    secure: config.mail.securise,
    auth,
  });
  return transporteur;
}

/* ===========================================================================
 *  LE TRANSPORT PAR L'API GMAIL — `users.messages.send`
 * ===========================================================================
 *
 * DEUX AXES ORTHOGONAUX, ET LES CONFONDRE EMBROUILLE TOUT :
 *
 *   le MODE      comment on s'authentifie  → OAuth2, ou mot de passe
 *   le TRANSPORT par quel canal on sort    → SMTP, ou l'API Gmail
 *
 * `modeEnvoi()` ne répond donc QUE du premier, et son vocabulaire ne change
 * pas : `test:mot-de-passe` éprouve ses trois valeurs exactes.
 *
 * AUCUNE FONCTION N'EST AJOUTÉE AUX EXPORTS, et c'est une contrainte voulue :
 * `test:mot-de-passe` vérifie que ce service n'expose QUE
 * `destinationPour`, `envoyerMail`, `modeEnvoi` et `verifierSmtp` — « une
 * fonction de lecture, même pratique pour un diagnostic, ferait de cet
 * identifiant un outil d'inspection de la boîte ». Le transport se lit donc
 * dans le RETOUR de `verifierSmtp()`, pas par une nouvelle porte.
 */

/** 'api' si le transport est demandé ET possible, 'smtp' sinon. */
function transportEnvoi() {
  /*
   * L'API GMAIL EXIGE OAUTH2 : un mot de passe d'application ne l'ouvre pas.
   * Demander `api` sans OAuth2 configuré retomberait sinon sur une erreur
   * d'authentification obscure, alors que la cause est une configuration
   * incomplète. On préfère redescendre sur SMTP, qui sait faire les deux.
   */
  if (config.mail.transport === 'api' && oauthConfigure()) return 'api';
  return 'smtp';
}

let clientGmail = null;

async function clientApiGmail() {
  if (clientGmail) return clientGmail;

  /*
   * IMPORT DYNAMIQUE, ET POUR UNE RAISON MESURABLE. `googleapis` embarque les
   * descriptions de plusieurs centaines d'API Google. L'importer en tête de
   * fichier le chargerait à CHAQUE démarrage du serveur, y compris quand le
   * transport reste `smtp` — c'est-à-dire par défaut, donc presque toujours.
   */
  const { google } = await import('googleapis');

  const auth = new google.auth.OAuth2(
    config.mail.oauth.clientId,
    config.mail.oauth.clientSecret
  );
  auth.setCredentials({ refresh_token: config.mail.oauth.refreshToken });

  clientGmail = { api: google.gmail({ version: 'v1', auth }), auth };
  return clientGmail;
}

/**
 * Produit le message au format RFC 822, encodé en base64url.
 *
 * ON NE CONSTRUIT PAS LE MIME À LA MAIN, et ce serait l'erreur du débutant :
 * un sujet accentué doit être encodé en MIME *encoded-word*, un corps en texte
 * ET en HTML demande un `multipart/alternative` avec sa frontière, et une
 * ligne trop longue doit être repliée. Nodemailer fait déjà tout cela, et il
 * est déjà là.
 *
 * `streamTransport` + `buffer: true` lui demandent de COMPOSER sans envoyer :
 * il rend le message complet, que l'API Gmail accepte tel quel.
 *
 * `newline: 'unix'` est volontaire : l'API Gmail recompose les fins de ligne,
 * et laisser nodemailer écrire des CRLF sur un poste Windows ne ferait que
 * doubler ce travail.
 */
async function messageBrut(message) {
  const compositeur = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'unix',
  });
  const { message: tampon } = await compositeur.sendMail(message);

  // base64url : l'API refuse le base64 standard (`+`, `/` et le remplissage).
  return tampon
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function envoyerParApi(message) {
  const { api } = await clientApiGmail();
  await api.users.messages.send({
    userId: 'me', // « moi » = le compte qui a accordé l'autorisation
    requestBody: { raw: await messageBrut(message) },
  });
}

/**
 * Éprouve le transport API SANS RIEN ENVOYER, en deux temps.
 *
 *   1. ÉCHANGER le jeton de rafraîchissement contre un jeton d'accès. C'est ce
 *      qui échoue en `invalid_grant` quand Google a périmé le jeton — la panne
 *      du 14/11, et celle qui revient tous les sept jours tant que
 *      l'application reste « en test ».
 *
 *   2. LIRE LES PORTÉES RÉELLEMENT ACCORDÉES. Un jeton valide ne dit pas
 *      encore qu'il permet d'envoyer : après une réduction de portée mal
 *      conduite, il s'échangerait parfaitement et l'envoi échouerait quand
 *      même. `getTokenInfo()` demande à Google ce que CE jeton autorise, au
 *      lieu de le supposer d'après ce que le code a demandé un jour.
 */
const PORTEES_QUI_ENVOIENT = [
  'https://mail.google.com/',
  'https://www.googleapis.com/auth/gmail.send',
];

async function verifierTransportApi(mode) {
  const transport = 'api';
  try {
    const { auth } = await clientApiGmail();

    const { token } = await auth.getAccessToken();
    if (!token) {
      return { ok: false, mode, transport, raison: 'aucun jeton d’accès obtenu en échange' };
    }

    const infos = await auth.getTokenInfo(token);
    const portees = infos.scopes ?? [];
    const peutEnvoyer = portees.some((p) => PORTEES_QUI_ENVOIENT.includes(p));

    if (!peutEnvoyer) {
      return {
        ok: false,
        mode,
        transport,
        raison: `portée insuffisante pour envoyer : ${portees.join(' ') || 'aucune portée accordée'}`,
      };
    }
    return { ok: true, mode, transport, portees };
  } catch (erreur) {
    return { ok: false, mode, transport, raison: erreur.message };
  }
}

/** Destination d'un e-mail — la règle expliquée en tête de fichier. */
export function destinationPour(adresse) {
  if (estProduction) return 'smtp';
  if (/\.local$/i.test(adresse)) return 'boite';
  return smtpConfigure() ? 'smtp' : 'boite';
}

async function deposer(message) {
  await mkdir(BOITE, { recursive: true });
  const nom = `${Date.now()}-${message.to.replace(/[^a-z0-9@._-]/gi, '_')}.json`;
  await writeFile(join(BOITE, nom), JSON.stringify({ ...message, deposeLe: new Date() }, null, 2));
}

/**
 * Envoie un e-mail, ou le dépose.
 *
 * @param {{ a: string, sujet: string, texte: string, html: string }} message
 * @returns {Promise<'smtp'|'boite'>} la destination effective
 */
export async function envoyerMail({ a, sujet, texte, html }) {
  const message = { from: config.mail.expediteur, to: a, subject: sujet, text: texte, html };
  const destination = destinationPour(a);

  if (destination === 'boite') {
    if (!smtpConfigure() && !/\.local$/i.test(a)) {
      console.warn(
        `[MAIL] SMTP non configuré : l'e-mail « ${sujet} » est déposé dans server/.boite-mails/ au lieu d'être envoyé.`
      );
    }
    await deposer(message);
    return 'boite';
  }

  /*
   * LA BASCULE, ET ELLE TIENT EN DEUX LIGNES — c'est tout l'intérêt d'avoir
   * confié le MIME à nodemailer dans les deux cas.
   */
  if (transportEnvoi() === 'api') await envoyerParApi(message);
  else await transporteurSmtp().sendMail(message);

  /*
   * LA VALEUR DE RETOUR RESTE `'smtp'`, ET CE N'EST PAS UN OUBLI.
   *
   * Cette fonction répond à la question « où est parti ce courriel ? », et il
   * n'y a toujours que deux réponses qui changent quelque chose pour
   * l'appelant : parti pour de vrai, ou déposé dans la boîte locale. Rendre
   * `'api'` obligerait chaque appelant à connaître un détail de transport dont
   * aucun n'a besoin — et `destinationPour()`, qui annonce la destination
   * AVANT l'envoi, ne peut de toute façon pas la deviner.
   *
   * Qui veut savoir par quel canal le serveur sort le lit dans
   * `verifierSmtp().transport`, et la sonde `/api/health/envoi` l'expose.
   */
  return 'smtp';
}

/**
 * Vérifie la connexion SMTP, sans rien envoyer. Utile au démarrage d'un
 * diagnostic : identifiants refusés, port bloqué, certificat intercepté.
 */
export async function verifierSmtp() {
  const mode = modeEnvoi();
  const transport = transportEnvoi();

  if (mode === 'aucun') {
    return {
      ok: false,
      mode,
      transport,
      raison: 'aucune authentification configurée (ni OAuth2, ni mot de passe)',
    };
  }

  /*
   * EN MODE API, `verify()` DE NODEMAILER NE DIRAIT RIEN D'UTILE : il ouvrirait
   * une session SMTP, c'est-à-dire éprouverait un chemin que le serveur
   * n'emprunte plus. Il pourrait même réussir là où l'API échoue — après une
   * réduction de portée à `gmail.send`, SMTP serait refusé et l'API marcherait.
   * Un contrôle qui mesure autre chose que le chemin réel est pire qu'aucun.
   */
  if (transport === 'api') return verifierTransportApi(mode);

  try {
    await transporteurSmtp().verify();
    return { ok: true, mode, transport };
  } catch (erreur) {
    return { ok: false, mode, transport, raison: erreur.message };
  }
}
