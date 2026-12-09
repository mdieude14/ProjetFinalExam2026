/**
 * ===========================================================================
 *  SUPPORT AUTOMATISÉ — module 15
 * ===========================================================================
 *
 *   npm run test:support
 *
 * CE QUE CETTE SUITE DÉFEND.
 *
 * Le module introduit une nouveauté dans le projet : un appelant qui n'est
 * PAS un utilisateur. L'orchestrateur n8n se présente avec une clé de
 * service, et la question qui décide de tout est : jusqu'où cette clé va-t-elle ?
 *
 * La réponse doit être « deux routes, pas une de plus ». La tentation était
 * de donner à n8n un jeton d'administrateur pour lui faire relever la file ;
 * cela lui aurait ouvert du même coup la VÉRIFICATION DES DIPLÔMES — donc le
 * droit de décider qui peut vendre — et la DÉSACTIVATION DES COMPTES.
 *
 * Les vérifications marquées en gras sont celles qui échoueraient si
 * quelqu'un élargissait la portée de cette clé sans y penser. Ce sont les
 * plus importantes de la suite : elles ne prouvent pas qu'une fonction
 * marche, elles prouvent qu'une porte reste fermée.
 * ===========================================================================
 */

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const API = 'http://localhost:5000/api';
const DOM = '@supporttest.local';
const MDP = 'MotDePasse123';
const S = Date.now();

const resultats = [];
let sectionCourante = '';
const section = (nom) => { sectionCourante = nom; };
const ok = (libelle, condition, detail = '') =>
  resultats.push({ section: sectionCourante, libelle, ok: Boolean(condition), detail });

function afficher(interrompu) {
  let derniere = null;
  for (const r of resultats) {
    if (r.section !== derniere) { console.log(`\n--- ${r.section} ---`); derniere = r.section; }
    console.log(`${r.ok ? 'OK   ' : 'ECHEC'} ${r.libelle}${r.detail ? '  -> ' + r.detail : ''}`);
  }
  const echecs = resultats.filter((r) => !r.ok).length;
  console.log(
    `\n${resultats.length - echecs}/${resultats.length} vérifications réussies` +
      (interrompu ? `\nINTERROMPU : ${interrompu}` : '')
  );
  return echecs;
}

process.on('uncaughtException', (e) => { afficher(e.message); process.exit(1); });
process.on('unhandledRejection', (e) => { afficher(e?.message || e); process.exit(1); });

/**
 * Appel HTTP. `cleService` ajoute l'en-tête de relève ; `cleAgent` celui qui
 * authentifie ce que l'agent écrit — il s'AJOUTE au jeton, il ne le remplace pas.
 */
async function appel(chemin, { methode = 'GET', corps, token, cleService, cleAgent } = {}) {
  const h = {};
  if (token) h.Authorization = `Bearer ${token}`;
  if (cleService) h['x-service-key'] = cleService;
  if (cleAgent) h['x-agent-key'] = cleAgent;
  if (corps) h['Content-Type'] = 'application/json';

  const r = await fetch(API + chemin, {
    method: methode,
    headers: h,
    body: corps ? JSON.stringify(corps) : undefined,
  });
  const t = await r.text();
  return { statut: r.status, texte: t, json: (() => { try { return JSON.parse(t); } catch { return null; } })() };
}

/* ------------------------------ Base ------------------------------ */

const requireServeur = createRequire(new URL('../package.json', import.meta.url));
const { MongoClient } = requireServeur('mongodb');

const env = readFileSync(new URL('../.env', import.meta.url), 'utf8');
const lireEnv = (cle) => {
  const ligne = env.split(/\r?\n/).find((l) => l.startsWith(`${cle}=`));
  return ligne ? ligne.slice(cle.length + 1).trim().replace(/^["']|["']$/g, '') : null;
};

const CLE_SERVICE = lireEnv('SUPPORT_SERVICE_KEY');
if (!CLE_SERVICE) {
  console.error('SUPPORT_SERVICE_KEY absente de server/.env — la suite ne peut pas s’exécuter.');
  process.exit(1);
}

const CLE_AGENT = lireEnv('SUPPORT_AGENT_KEY');
if (!CLE_AGENT) {
  console.error('SUPPORT_AGENT_KEY absente de server/.env — la suite ne peut pas s’exécuter.');
  process.exit(1);
}

const clientMongo = new MongoClient(lireEnv('MONGO_URI'), { serverSelectionTimeoutMS: 8000 });
await clientMongo.connect();
const bdd = clientMongo.db();

const motifTest = /@supporttest[.]local$/;

/*
 * LE MARQUEUR DES DOSSIERS INSTAGRAM DE LA SUITE.
 *
 * Un identifiant Meta est numérique : impossible d'y glisser un préfixe
 * « test ». Le pseudo, lui, est libre — c'est donc lui qui porte la marque,
 * et le ménage s'y accroche.
 */
const MOTIF_PSEUDO_IG = /^ctest\d+$/;

async function purger() {
  /*
   * DEUX CANAUX SANS COMPTE, DONC UN MÉNAGE QUE LA BOUCLE PAR COMPTE NE FAIT PAS.
   *
   * Le ménage ci-dessous ne voit que les dossiers qui ont un `auteur`. Un
   * dossier `courriel` et un dossier `instagram` n'en ont aucun — c'est leur
   * définition même, et `auteur` y est explicitement facultatif. Sans cette
   * première requête, chaque passage de la suite laisserait derrière lui des
   * dossiers ESCALADÉS ET NON ANNONCÉS, que la relève servirait ensuite à
   * l'exploitant : une référence Telegram qui ne pointe vers rien.
   */
  await bdd.collection('tickets').deleteMany({
    $or: [
      { courrielAuteur: motifTest },
      { canal: 'instagram', 'instagram.pseudo': MOTIF_PSEUDO_IG },
    ],
  });

  const comptes = await bdd.collection('users')
    .find({ email: motifTest }, { projection: { _id: 1 } }).toArray();
  const ids = comptes.map((u) => u._id);
  if (ids.length === 0) return 0;
  await bdd.collection('tickets').deleteMany({ auteur: { $in: ids } });
  await bdd.collection('users').deleteMany({ _id: { $in: ids } });
  return ids.length;
}

await purger();

/* --------------------------- Jeu de comptes --------------------------- */

const inscrire = async (pseudo, prenom, type = 'utilisateur') => {
  const r = await appel('/auth/register', {
    methode: 'POST',
    corps: { type, prenom, nom: 'Support', pseudo, ville: 'Lyon',
             email: `${pseudo}${DOM}`, password: MDP },
  });
  if (r.statut !== 201) throw new Error(`${pseudo} : ${r.statut} ${r.texte.slice(0, 160)}`);
  return { token: r.json.accessToken, id: r.json.utilisateur._id, pseudo };
};

const alice = await inscrire(`alice${S}`, 'Alice');
const bruno = await inscrire(`bruno${S}`, 'Bruno');

/* ================================================================== *
 *  1 — ZONE UTILISATEUR
 * ================================================================== */

section('Création d’un ticket');

// Le parcours normal : n8n écrit AVEC le jeton d'Alice ET la clé d'agent.
const cree = await appel('/support/tickets', {
  methode: 'POST',
  token: alice.token,
  cleAgent: CLE_AGENT,
  corps: {
    question: 'Comment faire vérifier mon diplôme ?',
    origine: '/profil/diplome',
    intention: 'usage',
    reponse: 'Déposez votre justificatif depuis l’écran « Mon diplôme ».',
    outils: [{ outil: 'GET /users/me', statut: 200, dureeMs: 42 }],
  },
});
ok('ticket créé', cree.statut === 201, `statut ${cree.statut}`);
ok('il est rendu résolu, pas escaladé', cree.json?.ticket?.statut === 'resolu',
  cree.json?.ticket?.statut);

const idTicket = cree.json?.ticket?._id;

const enBase = await bdd.collection('tickets').findOne({
  _id: new (requireServeur('mongodb').ObjectId)(String(idTicket)),
});
ok('**l’auteur vient du jeton, pas du corps**',
  String(enBase?.auteur) === String(alice.id), 'auteur = Alice');
ok('le rôle est enregistré', enBase?.roleAuteur === 'utilisateur', enBase?.roleAuteur);
ok('l’outil appelé est tracé', enBase?.outils?.[0]?.outil === 'GET /users/me');

/*
 * ON N'ENREGISTRE PAS CE QUE L'OUTIL A RENVOYÉ. Recopier la réponse de
 * `/users/me` dupliquerait une donnée personnelle hors des quatre vues de
 * sérialisation qui la protègent, et créerait une seconde source de vérité.
 */
ok('**mais pas ce qu’il a renvoyé**',
  enBase?.outils?.[0]?.reponse === undefined && enBase?.outils?.[0]?.contenu === undefined);

/* ================================================================== *
 *  LE BROUILLON PROPOSÉ PAR L'AGENT, À L'ESCALADE
 *
 *  Ajouté le 26 octobre. Le widget escaladait sans rien proposer : le
 *  back-office affichait un textarea vide, et l'exploitant écrivait tout.
 *  L'agent rédige désormais un brouillon quand le dossier escalade.
 *
 *  TROIS CONDITIONS, ET CHACUNE PROTÈGE D'UN ABUS DIFFÉRENT. Sans la clé
 *  d'agent, l'appelant détient le même jeton que n8n : il pourrait se
 *  préparer un brouillon flatteur et le présenter comme la proposition de
 *  l'agent. Sur un dossier résolu, un brouillon ferait apparaître dans
 *  l'onglet d'audit un texte que personne n'est censé envoyer. Et sous dix
 *  signes, ce n'est pas un brouillon : mieux vaut un champ franchement vide.
 * ================================================================== */

const ObjectIdTest = requireServeur('mongodb').ObjectId;
/* `relireDossier` et non `dossier` : ce dernier nom est déjà pris plus bas. */
const relireDossier = async (id) =>
  bdd.collection('tickets').findOne({ _id: new ObjectIdTest(String(id)) });

const BROUILLON = 'Bonjour, votre demande est bien arrivée et nous l’examinons. L’équipe CoachConnect.';

/*
 * UN COMPTE DÉDIÉ, ET C'EST UNE LEÇON PAYÉE. Ces quatre dossiers avaient
 * d'abord été créés au nom d'Alice : son décompte est passé de deux à six, et
 * l'assertion de cloisonnement « Alice voit ses deux tickets » est tombée. Elle
 * avait raison de tomber. Une épreuve qui modifie le jeu de données d'une autre
 * ne teste plus ce qu'elle croit : elle teste l'ordre d'exécution.
 */
const daphne = await inscrire(`daphne${S}`, 'Daphné');

/* --- avec la clé d'agent, et le dossier escalade : le brouillon est gardé --- */
const avecBrouillon = await appel('/support/tickets', {
  methode: 'POST',
  token: daphne.token,
  cleAgent: CLE_AGENT,
  corps: {
    question: 'Je veux le remboursement de mon abonnement premium.',
    intention: 'decision',
    reponse: 'Votre demande est transmise.',
    brouillonReponse: BROUILLON,
  },
});
ok('dossier escaladé créé', avecBrouillon.statut === 201, `statut ${avecBrouillon.statut}`);
ok('une intention « decision » escalade toujours',
  avecBrouillon.json?.ticket?.statut === 'escalade', avecBrouillon.json?.ticket?.statut);

const dEscalade = await relireDossier(avecBrouillon.json?.ticket?._id);
ok('**le brouillon de l’agent est enregistré**', dEscalade?.brouillonReponse === BROUILLON,
  `${String(dEscalade?.brouillonReponse ?? '').length} signes`);
ok('la date du brouillon est posée', dEscalade?.brouillonLe instanceof Date);
/*
 * `traitePar` DOIT RESTER VIDE. Le renseigner attribuerait le texte à un
 * administrateur qui ne l'a pas écrit — c'est l'agent qui a rédigé. Le canal
 * courriel suit la même règle depuis le 18 octobre.
 */
ok('**`traitePar` reste vide — aucun humain n’a rédigé**',
  dEscalade?.traitePar === undefined || dEscalade?.traitePar === null,
  String(dEscalade?.traitePar));

/* --- sans la clé d'agent : le brouillon est ignoré --- */
const sansCleAgent = await appel('/support/tickets', {
  methode: 'POST',
  token: daphne.token,
  corps: {
    question: 'Je demande un remboursement immédiat.',
    brouillonReponse: 'L’équipe vous accorde le remboursement. L’équipe CoachConnect.',
  },
});
ok('dossier créé sans clé d’agent', sansCleAgent.statut === 201, `statut ${sansCleAgent.statut}`);
const dSansCle = await relireDossier(sansCleAgent.json?.ticket?._id);
ok('**sans clé d’agent, le brouillon est IGNORÉ** — sinon on se rédige sa propre promesse',
  !dSansCle?.brouillonReponse, `${String(dSansCle?.brouillonReponse ?? '').length} signes`);

/* --- dossier résolu : le brouillon est ignoré --- */
const surResolu = await appel('/support/tickets', {
  methode: 'POST',
  token: daphne.token,
  cleAgent: CLE_AGENT,
  corps: {
    question: 'Où vois-je mes abonnements ?',
    intention: 'usage',
    reponse: 'Depuis le menu de votre compte, « Mes abonnements ».',
    brouillonReponse: BROUILLON,
  },
});
const dResolu = await relireDossier(surResolu.json?.ticket?._id);
ok('le dossier est bien résolu', dResolu?.statut === 'resolu', dResolu?.statut);
ok('**sur un dossier résolu, le brouillon est IGNORÉ** — personne ne doit l’envoyer',
  !dResolu?.brouillonReponse, `${String(dResolu?.brouillonReponse ?? '').length} signes`);

/* --- sous dix signes : ignoré --- */
const tropCourt = await appel('/support/tickets', {
  methode: 'POST',
  token: daphne.token,
  cleAgent: CLE_AGENT,
  corps: {
    question: 'Je conteste un prélèvement.',
    intention: 'decision',
    reponse: 'Transmis.',
    brouillonReponse: 'Bonjour.',
  },
});
const dCourt = await relireDossier(tropCourt.json?.ticket?._id);
ok('**un brouillon de moins de dix signes est IGNORÉ** — un champ vide est plus honnête',
  !dCourt?.brouillonReponse, `« ${String(dCourt?.brouillonReponse ?? '')} »`);
ok('mais le dossier existe quand même — la question n’est jamais perdue',
  dCourt?.statut === 'escalade', dCourt?.statut);

section('Escalade décidée par le serveur');

const escalade = await appel('/support/tickets', {
  methode: 'POST',
  token: alice.token,
  cleAgent: CLE_AGENT,
  corps: {
    question: 'Je veux être remboursé de mon abonnement.',
    intention: 'decision',
    reponse: 'Je transmets votre demande.',
  },
});
/*
 * L'AGENT N'A RIEN DEMANDÉ ICI : pas de `motifEscalade` dans le corps. Un
 * modèle de langage peut se laisser convaincre de ne pas escalader ; c'est
 * le service qui tranche, pas lui.
 */
ok('**une intention « decision » escalade, même sans que l’agent le demande**',
  escalade.json?.ticket?.statut === 'escalade', escalade.json?.ticket?.statut);

const idEscalade = escalade.json?.ticket?._id;

section('Cloisonnement entre utilisateurs');

const mesTickets = await appel('/support/tickets', { token: alice.token });
ok('Alice voit ses deux tickets', mesTickets.json?.elements?.length === 2,
  `${mesTickets.json?.elements?.length} ticket(s)`);

const brunoListe = await appel('/support/tickets', { token: bruno.token });
ok('Bruno n’en voit aucun', brunoListe.json?.elements?.length === 0,
  `${brunoListe.json?.elements?.length} ticket(s)`);

const vol = await appel(`/support/tickets/${idTicket}`, { token: bruno.token });
/*
 * 404 ET NON 403. Un 403 dirait « il existe, mais il n'est pas à vous » et
 * confirmerait donc son existence — même raisonnement qu'au module 9 pour
 * les ressources nominatives.
 */
ok('**le ticket d’Alice est introuvable pour Bruno — 404, pas 403**',
  vol.statut === 404, `statut ${vol.statut}`);

const anonyme = await appel('/support/tickets', { methode: 'POST', corps: { question: 'test' } });
ok('un visiteur anonyme ne peut pas créer de ticket', anonyme.statut === 401,
  `statut ${anonyme.statut}`);

/* ================================================================== *
 *  2 — ZONE SERVICE : LA CLÉ, ET SA PORTÉE
 * ================================================================== */

section('La clé de service — ce qu’elle ouvre');

const sansCle = await appel('/support/service/a-notifier');
ok('sans clé, la relève est refusée', sansCle.statut === 401, `statut ${sansCle.statut}`);

const mauvaiseCle = await appel('/support/service/a-notifier', { cleService: 'x'.repeat(64) });
ok('avec une mauvaise clé, refusée aussi', mauvaiseCle.statut === 401, `statut ${mauvaiseCle.statut}`);

/*
 * ======================================================================
 *  POURQUOI CETTE RELÈVE DEMANDE `?reserves=1`
 * ======================================================================
 *
 * Depuis le 30 octobre 2026, la file écarte par défaut les dossiers dont
 * l'auteur porte une adresse en domaine RÉSERVÉ — `.local`, `.test`,
 * `.invalid`, `.example` (RFC 2606 et 6761). Ce sont ceux des suites de
 * tests, et ils ne doivent pas alerter l'exploitant.
 *
 * LE DÉFAUT QUE CELA CORRIGE. Une suite crée un dossier escaladé, la relève
 * envoie son alerte sur Telegram, puis la suite supprime le dossier en fin de
 * passage. L'exploitant répond à une alerte QUI NE POINTE VERS RIEN, et le bot
 * lui dit qu'aucun dossier ne porte cette référence. Constaté sur la référence
 * `bc7b0f49`, auteur `…@supportfront.local` : à l'instant de la lecture, le
 * dossier ET le compte avaient disparu.
 *
 * Les comptes de CETTE suite vivent sur `@supporttest.local`. Elle doit donc
 * demander explicitement à voir les dossiers écartés — et le faire est en soi
 * une vérification : le drapeau existe, il est opt-in, et le défaut est le
 * comportement sûr.
 * ======================================================================
 */
const releve = await appel('/support/service/a-notifier?reserves=1', { cleService: CLE_SERVICE });
ok('avec la bonne clé, la relève répond', releve.statut === 200, `statut ${releve.statut}`);
ok('elle ramène le ticket escaladé',
  releve.json?.tickets?.some((t) => String(t._id) === String(idEscalade)),
  `${releve.json?.nombre} ticket(s)`);
ok('et pas le ticket résolu',
  !releve.json?.tickets?.some((t) => String(t._id) === String(idTicket)));

/*
 * ET SANS LE DRAPEAU, LE MÊME DOSSIER DOIT ÊTRE ÉCARTÉ. C'est la moitié de la
 * garantie : sans cette vérification, le filtre pourrait être retiré demain
 * sans qu'aucun test ne tombe, et les alertes fantômes reviendraient.
 *
 * L'ABSENCE EST ANCRÉE SUR UNE PRÉSENCE : on exige d'abord que la route
 * réponde 200 et que le drapeau, lui, ramène bien le dossier. Sans cet
 * ancrage, une route cassée rendrait une liste vide et cette vérification
 * passerait au vert en ayant mesuré le néant.
 */
const releveFiltree = await appel('/support/service/a-notifier', { cleService: CLE_SERVICE });
const ancre =
  releveFiltree.statut === 200 &&
  releve.json?.tickets?.some((t) => String(t._id) === String(idEscalade));
ok('**sans le drapeau, un dossier en domaine RÉSERVÉ est écarté de la file**',
  ancre && !releveFiltree.json?.tickets?.some((t) => String(t._id) === String(idEscalade)),
  ancre ? '' : 'ANCRAGE MANQUANT : une absence ne conclut rien sur une liste vide');

/* ------------------------------------------------------------------ *
 *  OÙ LA RELÈVE DOIT-ELLE ANNONCER
 *
 *  LA PANNE QUI A MOTIVÉ CETTE SECTION. La conversation de destination
 *  vivait dans un champ de l'éditeur n8n, saisie une fois à la main.
 *  Régénérer le workflow l'a effacée : n8n a classé le nœud « en défaut »
 *  et a REFUSÉ d'exécuter la relève pendant des heures, sans qu'aucune
 *  escalade ne parte et sans que rien ne le signale. Ce qui ne peut pas
 *  être régénéré ne doit pas vivre dans un workflow.
 * ------------------------------------------------------------------ */
section('La clé de service — où annoncer les escalades');

ok('**la relève rend aussi les destinations** — plus rien à recopier dans n8n',
  Array.isArray(releve.json?.destinations), typeof releve.json?.destinations);

const exploitant = await inscrire(`exploit${S}`, 'Exploitant');
const CONVERSATION_TEST = String(700000000 + (S % 100000000));

const majExploitant = (champs) =>
  bdd.collection('users').updateOne({ pseudo: exploitant.pseudo }, { $set: champs });

const destinations = async () =>
  (await appel('/support/service/a-notifier', { cleService: CLE_SERVICE })).json?.destinations ?? [];

const yFigure = async () =>
  (await destinations()).some((d) => d.conversation === CONVERSATION_TEST);

await majExploitant({ 'telegram.conversation': CONVERSATION_TEST });
ok('**un compte ORDINAIRE rattaché ne reçoit pas les escalades** — la console est à l’équipe',
  (await yFigure()) === false);

await majExploitant({ type: 'admin' });
ok('un administrateur rattaché y figure', (await yFigure()) === true);

const ligne = (await destinations()).find((d) => d.conversation === CONVERSATION_TEST);
ok('avec son pseudo, pour qu’une exécution n8n soit lisible', ligne?.pseudo === exploitant.pseudo);

await majExploitant({ isActive: false });
ok('**un compte désactivé cesse de recevoir** — sans qu’il faille penser à le délier',
  (await yFigure()) === false);

await majExploitant({ isActive: true });
await bdd.collection('users').updateOne(
  { pseudo: exploitant.pseudo },
  { $unset: { 'telegram.conversation': 1 } }
);
ok('et délier suffit à ne plus rien recevoir', (await yFigure()) === false);

/*
 * L'AIDE PUBLIQUE, POUR LES CANAUX SANS IDENTITÉ (Telegram, courriel).
 *
 * Ces canaux n'apportent aucun jeton : un compte Telegram ne prouve rien,
 * une adresse d'expéditeur se falsifie. Ils lisent donc la base de
 * connaissances avec le rôle le moins doté — jamais celui d'un coach.
 */
section('La clé de service — l’aide publique');

const fichesSansCle = await appel('/support/service/fiches/recherche?q=story');
ok('sans clé, la recherche de service est refusée', fichesSansCle.statut === 401,
  `statut ${fichesSansCle.statut}`);

const fichesService = await appel('/support/service/fiches/recherche?q=comment publier une story',
  { cleService: CLE_SERVICE });
ok('avec la bonne clé, elle répond', fichesService.statut === 200, `statut ${fichesService.statut}`);
ok('et trouve la fiche attendue',
  fichesService.json?.resultats?.[0]?.slug === 'publier-une-story',
  fichesService.json?.resultats?.[0]?.slug ?? 'rien');
ok('**elle rend la fiche ENTIÈRE, pas un extrait** — le canal n’a pas de second appel à faire',
  typeof fichesService.json?.resultats?.[0]?.corps === 'string' &&
  fichesService.json.resultats[0].corps.length > 100,
  `${fichesService.json?.resultats?.[0]?.corps?.length ?? 0} caractères`);

const fichesBornees = await appel('/support/service/fiches/recherche?q=story&limite=10',
  { cleService: CLE_SERVICE });
ok('**le lot est borné à trois fiches** — elles partent dans un prompt facturé au jeton',
  (fichesBornees.json?.resultats?.length ?? 99) <= 3,
  `${fichesBornees.json?.resultats?.length} fiche(s)`);

/*
 * LE POINT QUI COMPTE : un canal anonyme ne doit pas recevoir les fiches
 * réservées aux coachs. La question ci-dessous ramène une fiche coach quand
 * elle est posée par un coach authentifié (vérifié plus haut dans la suite).
 */
const COACH_SEULEMENT = [
  'activer-les-paiements-stripe',
  'faire-verifier-son-diplome',
  'organiser-un-evenement',
  'suivre-ses-revenus',
  'vendre-du-contenu-premium',
];

const questionDeCoach = 'activer les paiements stripe et vendre du contenu premium a mes abonnes';

const coachTemoin = await inscrire(`coachsvc${S}`, 'Coach', 'coach');

const fichesCoachAuthentifie = await appel(
  `/support/fiches/recherche?q=${encodeURIComponent(questionDeCoach)}`,
  { token: coachTemoin.token }
);
ok('témoin : un coach authentifié reçoit bien ses fiches réservées',
  (fichesCoachAuthentifie.json?.resultats ?? []).some((f) => COACH_SEULEMENT.includes(f.slug)),
  (fichesCoachAuthentifie.json?.resultats ?? []).map((f) => f.slug).join(', ') || 'rien');

const fichesCoachParService = await appel(
  `/support/service/fiches/recherche?q=${encodeURIComponent(questionDeCoach)}`,
  { cleService: CLE_SERVICE }
);
/*
 * LA RÉPONSE DOIT ÊTRE UN VRAI 200 AVEC DE VRAIES FICHES. Se contenter de
 * « aucune fiche coach » laisserait passer une route cassée : un 404 rend une
 * liste vide, qui ne contient évidemment aucune fiche coach. La vérification
 * exigerait alors précisément ce qu'elle est censée détecter.
 */
const rendues = fichesCoachParService.json?.resultats ?? [];
ok('**la même question par la route de service ne rend AUCUNE fiche coach**',
  fichesCoachParService.statut === 200 &&
  rendues.length > 0 &&
  rendues.every((f) => !COACH_SEULEMENT.includes(f.slug)),
  `statut ${fichesCoachParService.statut} — ${rendues.map((f) => f.slug).join(', ') || 'aucune fiche'}`);

const fichesParCleAgent = await appel('/support/service/fiches/recherche?q=story',
  { cleService: CLE_AGENT });
ok('**la clé d’agent n’ouvre pas non plus l’aide de service**', fichesParCleAgent.statut === 401,
  `statut ${fichesParCleAgent.statut}`);

const rechercheSansQuestion = await appel('/support/service/fiches/recherche',
  { cleService: CLE_SERVICE });
ok('une recherche sans question est refusée', rechercheSansQuestion.statut === 400,
  `statut ${rechercheSansQuestion.statut}`);

section('La clé de service — ce qu’elle N’ouvre PAS');

/*
 * LE CŒUR DE LA SUITE.
 *
 * Ces quatre vérifications prouvent qu'un orchestrateur compromis ne peut pas
 * certifier de faux coachs ni désactiver des comptes. Elles échoueraient si
 * quelqu'un remplaçait la clé de service par un jeton d'administrateur — ce
 * qui était la conception initiale, et l'erreur que ce module corrige.
 */
for (const [libelle, chemin, methode] of [
  ['la file de modération', '/admin/signalements', 'GET'],
  ['la file des diplômes', '/admin/diplomes', 'GET'],
  ['les statistiques globales', '/admin/stats', 'GET'],
  ['la file des tickets du back-office', '/admin/support/tickets', 'GET'],
]) {
  const r = await appel(chemin, { methode, cleService: CLE_SERVICE });
  ok(`**${libelle} reste fermée à la clé de service**`, r.statut === 401,
    `statut ${r.statut}`);
}

/*
 * ET L'INVERSE : trancher un dossier n'existe pas sur la route de service.
 * Instruire est une décision humaine.
 */
const tentativeTrancher = await appel(`/support/service/tickets/${idEscalade}`, {
  methode: 'PATCH',
  cleService: CLE_SERVICE,
  corps: { decision: 'remboursé' },
});
ok('**aucune route de service ne permet de trancher un dossier**',
  tentativeTrancher.statut === 404, `statut ${tentativeTrancher.statut}`);

section('Relève et marquage — deux appels distincts');

const marque = await appel('/support/service/notifies', {
  methode: 'POST',
  cleService: CLE_SERVICE,
  corps: { ids: [idEscalade] },
});
ok('le marquage répond', marque.statut === 200, `statut ${marque.statut}`);
ok('un ticket marqué', marque.json?.marques === 1, `${marque.json?.marques}`);

const releve2 = await appel('/support/service/a-notifier', { cleService: CLE_SERVICE });
ok('**le ticket annoncé ne remonte plus**',
  !releve2.json?.tickets?.some((t) => String(t._id) === String(idEscalade)),
  `${releve2.json?.nombre} ticket(s)`);

const remarque = await appel('/support/service/notifies', {
  methode: 'POST',
  cleService: CLE_SERVICE,
  corps: { ids: [idEscalade] },
});
ok('remarquer un ticket déjà annoncé ne change rien', remarque.json?.marques === 0,
  `${remarque.json?.marques}`);

/* ================================================================== *
 *  3 — ZONE EXPLOITANT
 * ================================================================== */

section('Back-office — un humain, pas un service');

const fileParAlice = await appel('/admin/support/tickets', { token: alice.token });
ok('**un compte ordinaire n’accède pas à la file**', fileParAlice.statut === 403,
  `statut ${fileParAlice.statut}`);

await bdd.collection('users').insertOne({
  type: 'admin', nom: 'Support', prenom: 'Admin',
  pseudo: `adminsup${S}`, email: `adminsup${S}${DOM}`,
  password: (await import('bcryptjs')).default.hashSync(MDP, 12),
  isActive: true, createdAt: new Date(), updatedAt: new Date(),
});

const cxAdmin = await appel('/auth/login', {
  methode: 'POST',
  corps: { identifiant: `adminsup${S}`, password: MDP },
});
ok('connexion du compte administrateur', cxAdmin.statut === 200, `statut ${cxAdmin.statut}`);
const jetonAdmin = cxAdmin.json?.accessToken;

const file = await appel('/admin/support/tickets?statut=escalade', { token: jetonAdmin });
ok('l’administrateur reçoit la file', file.statut === 200, `statut ${file.statut}`);

const dossier = file.json?.elements?.find((t) => String(t._id) === String(idEscalade));
ok('le dossier escaladé y figure', Boolean(dossier));
ok('avec l’auteur identifié', dossier?.auteur?.pseudo === alice.pseudo, dossier?.auteur?.pseudo);
ok('et le motif d’escalade', Boolean(dossier?.motifEscalade), dossier?.motifEscalade);

/*
 * UN AUTEUR SUPPRIMÉ NE FAIT PAS TOMBER LA FILE. Mongoose laisse alors le
 * champ peuplé à `null` tout en le déclarant peuplé ; lire `._id` dessus
 * levait une erreur, et la file entière renvoyait 500 pour un seul ticket.
 */
const carole = await inscrire(`carole${S}`, 'Carole');
await appel('/support/tickets', {
  methode: 'POST',
  token: carole.token,
  corps: { question: 'Je conteste un refus de diplôme.', intention: 'decision' },
});
await bdd.collection('users').deleteOne({
  _id: new (requireServeur('mongodb').ObjectId)(String(carole.id)),
});
const fileOrpheline = await appel('/admin/support/tickets?statut=escalade', { token: jetonAdmin });
ok('**la file s’affiche encore quand l’auteur d’un ticket a été supprimé**',
  fileOrpheline.statut === 200, `statut ${fileOrpheline.statut}`);
ok('et les autres dossiers y figurent toujours',
  Boolean(fileOrpheline.json?.elements?.some((t) => String(t._id) === String(idEscalade))));
// Le compte n'existe plus : la purge par domaine ne retrouverait pas son ticket.
await bdd.collection('tickets').deleteMany({
  auteur: new (requireServeur('mongodb').ObjectId)(String(carole.id)),
});

section('Instruction du dossier');

const sansDecision = await appel(`/admin/support/tickets/${idEscalade}`, {
  methode: 'PATCH', token: jetonAdmin, corps: {},
});
ok('une décision vide est refusée', sansDecision.statut === 400, `statut ${sansDecision.statut}`);

const tranche = await appel(`/admin/support/tickets/${idEscalade}`, {
  methode: 'PATCH',
  token: jetonAdmin,
  corps: { decision: 'Remboursement accordé, traité par Stripe.', statut: 'clos' },
});
ok('**le dossier est instruit**', tranche.statut === 200, `statut ${tranche.statut}`);
ok('il passe en « clos »', tranche.json?.ticket?.statut === 'clos', tranche.json?.ticket?.statut);
ok('l’instructeur est tracé', Boolean(tranche.json?.ticket?.traitePar));

const apres = await bdd.collection('tickets').findOne({
  _id: new (requireServeur('mongodb').ObjectId)(String(idEscalade)),
});
ok('le dossier est CONSERVÉ, pas supprimé', Boolean(apres));

const vuAuteur = await appel(`/support/tickets/${idEscalade}`, { token: alice.token });
ok('Alice voit la décision', vuAuteur.json?.ticket?.decision?.includes('Remboursement'));
/*
 * La vue de l'auteur omet `traitePar` : savoir QUEL administrateur a traité
 * son dossier n'apporte rien à l'utilisateur et expose une identité interne.
 */
ok('**mais pas quel administrateur l’a traitée**',
  vuAuteur.json?.ticket?.traitePar === undefined);

const deuxFois = await appel(`/admin/support/tickets/${idEscalade}`, {
  methode: 'PATCH', token: jetonAdmin, corps: { decision: 'Encore une décision' },
});
ok('un dossier clos ne se tranche pas deux fois', deuxFois.statut === 409,
  `statut ${deuxFois.statut}`);

section('Une décision humaine ne s’écrase pas');

/*
 * LE DÉFAUT QUE CETTE SECTION DÉFEND. Seul le statut « clos » était protégé
 * contre une seconde décision. Un dossier instruit en « resolu » pouvait
 * l'être à nouveau : la seconde décision remplaçait la première, ET
 * `traitePar` avec elle — l'historique perdait jusqu'à l'identité de celui
 * qui avait tranché. Le scénario réel : deux administrateurs, un même dossier.
 */
await bdd.collection('users').insertOne({
  type: 'admin', nom: 'Support', prenom: 'Second',
  pseudo: `adminbis${S}`, email: `adminbis${S}${DOM}`,
  password: (await import('bcryptjs')).default.hashSync(MDP, 12),
  isActive: true, createdAt: new Date(), updatedAt: new Date(),
});
const cxSecond = await appel('/auth/login', {
  methode: 'POST',
  corps: { identifiant: `adminbis${S}`, password: MDP },
});
const jetonSecond = cxSecond.json?.accessToken;

const premiere = await appel(`/admin/support/tickets/${idTicket}`, {
  methode: 'PATCH',
  token: jetonAdmin,
  corps: { decision: 'Réponse de l’agent relue et confirmée.', statut: 'resolu' },
});
ok('un premier administrateur instruit un dossier en « resolu »', premiere.statut === 200,
  `statut ${premiere.statut}`);

const seconde = await appel(`/admin/support/tickets/${idTicket}`, {
  methode: 'PATCH',
  token: jetonSecond,
  corps: { decision: 'Une autre décision.', statut: 'resolu' },
});
ok('**un second administrateur ne peut pas le trancher à nouveau**', seconde.statut === 409,
  `statut ${seconde.statut}`);

const instruit = await bdd.collection('tickets').findOne({
  _id: new (requireServeur('mongodb').ObjectId)(String(idTicket)),
});
ok('**la première décision est intacte**',
  instruit?.decision === 'Réponse de l’agent relue et confirmée.', instruit?.decision);
ok('**et l’identité de celui qui l’a prise aussi**',
  String(instruit?.traitePar) === String(cxAdmin.json?.utilisateur?._id));

/*
 * DEUX DÉCISIONS AU MÊME INSTANT. Une vérification suivie d'un enregistrement
 * laisserait passer les deux, et le dernier écrirait par-dessus l'autre. Les
 * deux requêtes partent ensemble : exactement une doit aboutir.
 */
const simultane = await appel('/support/tickets', {
  methode: 'POST',
  token: alice.token,
  corps: { question: 'Je conteste la désactivation de mon compte.', intention: 'decision' },
});
const idSimultane = simultane.json?.ticket?._id;

const [decisionA, decisionB] = await Promise.all([
  appel(`/admin/support/tickets/${idSimultane}`, {
    methode: 'PATCH', token: jetonAdmin, corps: { decision: 'Décision du premier.' },
  }),
  appel(`/admin/support/tickets/${idSimultane}`, {
    methode: 'PATCH', token: jetonSecond, corps: { decision: 'Décision du second.' },
  }),
]);
const statuts = [decisionA.statut, decisionB.statut].sort();
ok('**deux décisions simultanées : une seule aboutit**',
  statuts[0] === 200 && statuts[1] === 409, `statuts ${statuts.join(' et ')}`);

const gagnante = decisionA.statut === 200 ? decisionA : decisionB;
const retenu = await bdd.collection('tickets').findOne({
  _id: new (requireServeur('mongodb').ObjectId)(String(idSimultane)),
});
ok('et la base garde celle qui a abouti', retenu?.decision === gagnante.json?.ticket?.decision,
  retenu?.decision);

/* ================================================================== *
 *  CE QUE L'AGENT ÉCRIT EST AUTHENTIFIÉ
 * ================================================================== */

/*
 * LE DÉFAUT QUE CETTE SECTION DÉFEND. La création d'un ticket n'exigeait que
 * le jeton de l'utilisateur — celui avec lequel n8n agit, mais que
 * l'utilisateur détient aussi. N'importe qui pouvait donc écrire lui-même
 * « l'agent m'a promis un remboursement » et le présenter au back-office
 * comme une réponse de l'agent.
 *
 * Placée APRÈS la relève : un ticket sans agent s'escalade, et fausserait
 * les comptes de tickets à annoncer vérifiés plus haut.
 */
section('Ce que l’agent écrit est authentifié');

const usurpation = await appel('/support/tickets', {
  methode: 'POST',
  token: alice.token,
  corps: {
    question: 'Où en est mon remboursement ?',
    intention: 'usage',
    reponse: 'L’agent confirme : remboursement de 500 € accordé.',
    outils: [{ outil: 'GET /stripe/premium/revenus', statut: 200, dureeMs: 10 }],
  },
});
ok('sans clé d’agent, le ticket est tout de même enregistré', usurpation.statut === 201,
  `statut ${usurpation.statut}`);

const usurpe = await bdd.collection('tickets').findOne({
  _id: new (requireServeur('mongodb').ObjectId)(String(usurpation.json?.ticket?._id)),
});
ok('**mais la « réponse de l’agent » fournie par l’utilisateur est ignorée**',
  usurpe?.reponse === undefined, usurpe?.reponse);
ok('**et les outils déclarés aussi**', (usurpe?.outils?.length ?? 0) === 0,
  `${usurpe?.outils?.length} outil(s)`);
ok('**il est marqué comme écrit sans agent**', usurpe?.ecritParAgent === false,
  String(usurpe?.ecritParAgent));

/*
 * SEUL L'AGENT PEUT CLASSER UN TICKET « RÉSOLU ». Sans lui, personne n'a
 * répondu : un ticket « usage » créé directement irait dans « Non escaladés »
 * sans que personne ne le lise jamais. Il remonte donc à un humain.
 */
ok('**sans agent, le ticket remonte à un humain au lieu d’être « résolu »**',
  usurpe?.statut === 'escalade', usurpe?.statut);
ok('avec un motif qui dit pourquoi', usurpe?.motifEscalade === 'demande sans agent',
  usurpe?.motifEscalade);

const mauvaiseCleAgent = await appel('/support/tickets', {
  methode: 'POST',
  token: alice.token,
  cleAgent: 'f'.repeat(64),
  corps: { question: 'Question avec une fausse clé', intention: 'usage', reponse: 'Faux.' },
});
ok('**une clé d’agent fausse est refusée, pas ignorée en silence**', mauvaiseCleAgent.statut === 401,
  `statut ${mauvaiseCleAgent.statut}`);

/*
 * LES DEUX CLÉS NE SONT PAS INTERCHANGEABLES. L'agent du widget est exposé à
 * du contenu non fiable ; il ne doit pas pouvoir relever la file de
 * l'exploitant. Et la clé de relève n'authentifie pas une réponse d'agent.
 */
const releveParAgent = await appel('/support/service/a-notifier', { cleService: CLE_AGENT });
ok('**la clé d’agent n’ouvre pas la relève des escalades**', releveParAgent.statut === 401,
  `statut ${releveParAgent.statut}`);

const agentParCleReleve = await appel('/support/tickets', {
  methode: 'POST',
  token: alice.token,
  cleAgent: CLE_SERVICE,
  corps: { question: 'Question avec la clé de relève', intention: 'usage', reponse: 'Faux.' },
});
ok('**la clé de relève n’authentifie pas l’agent**', agentParCleReleve.statut === 401,
  `statut ${agentParCleReleve.statut}`);

const parAgent = await bdd.collection('tickets').findOne({ _id: enBase?._id });
ok('avec la clé, le ticket est marqué comme écrit par l’agent', parAgent?.ecritParAgent === true,
  String(parAgent?.ecritParAgent));

const vueExploitant = await appel('/admin/support/tickets?statut=escalade', { token: jetonAdmin });
const carteUsurpee = vueExploitant.json?.elements?.find(
  (t) => String(t._id) === String(usurpation.json?.ticket?._id)
);
ok('le back-office reçoit l’information', carteUsurpee?.ecritParAgent === false);

section('Les deux clés doivent différer — vérifié au démarrage');

/*
 * UNE RECOMMANDATION NE SUFFIT PAS. Copier la même valeur dans les deux
 * variables est l'erreur naturelle ; elle annulerait toute la séparation. La
 * configuration est chargée dans un processus à part, avec deux clés
 * identiques : il doit refuser de démarrer.
 */
const { spawnSync } = await import('node:child_process');
const chargerConfig = (cles) => spawnSync(
  process.execPath,
  ['--input-type=module', '-e', "await import('./src/config/env.js'); console.log('CONFIG CHARGEE');"],
  {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, NODE_ENV: 'development', ...cles },
    encoding: 'utf8',
    timeout: 20000,
  }
);

const identiques = chargerConfig({ SUPPORT_SERVICE_KEY: 'meme-valeur', SUPPORT_AGENT_KEY: 'meme-valeur' });
ok('**deux clés identiques : l’API refuse de démarrer**',
  identiques.status === 1 && !identiques.stdout.includes('CONFIG CHARGEE'),
  `code ${identiques.status}`);
ok('avec un message qui dit quoi corriger',
  /SUPPORT_AGENT_KEY/.test(identiques.stderr) && /SUPPORT_SERVICE_KEY/.test(identiques.stderr));

const differentes = chargerConfig({ SUPPORT_SERVICE_KEY: 'valeur-a', SUPPORT_AGENT_KEY: 'valeur-b' });
ok('deux clés différentes : démarrage normal',
  differentes.status === 0 && differentes.stdout.includes('CONFIG CHARGEE'),
  `code ${differentes.status}`);

/* ------------------------------------------------------------------ *
 *  L'ADRESSE PUBLIQUE, DISTINCTE DES ORIGINES CORS
 * ------------------------------------------------------------------ */

/*
 * POURQUOI CES VÉRIFICATIONS EXISTENT.
 *
 * `CLIENT_URL` servait deux choses : qui a le droit d'ENTRER (CORS, toute la
 * liste) et l'adresse publique pour tout ce qui SORT (Stripe, liens des
 * courriels — la PREMIÈRE seulement).
 *
 * Le piège, mesuré le 27 octobre : `CLIENT_URL` contenait déjà deux origines
 * locales. Ajouter le domaine de production À LA FIN — le geste naturel,
 * puisqu'il s'agit d'autoriser une origine de plus — aurait renvoyé les
 * acheteurs sur `localhost` après paiement et fait partir de VRAIS courriels
 * de réinitialisation avec un lien mort. Sans qu'aucune erreur ne remonte.
 */
const lireUrlPublique = (cles) => spawnSync(
  process.execPath,
  ['--input-type=module', '-e',
   "const { config } = await import('./src/config/env.js'); console.log('URL=' + config.urlPublique);"],
  {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, NODE_ENV: 'development', ...cles },
    encoding: 'utf8',
    timeout: 20000,
  }
);

const valeurUrl = (r) => (String(r.stdout ?? '').match(/URL=(\S+)/) ?? [])[1] ?? '';

const urlSansPublic = lireUrlPublique({
  CLIENT_URL: 'http://localhost:5173,http://localhost:4173',
  PUBLIC_URL: '',
});
ok('**sans `PUBLIC_URL`, le comportement d’avant est conservé** — la première origine',
  valeurUrl(urlSansPublic) === 'http://localhost:5173', valeurUrl(urlSansPublic));

const urlDepuisPublic = lireUrlPublique({
  CLIENT_URL: 'http://localhost:5173,http://localhost:4173',
  PUBLIC_URL: 'https://coachconnect.example',
});
ok('`PUBLIC_URL` prend le dessus quand elle est renseignée',
  valeurUrl(urlDepuisPublic) === 'https://coachconnect.example', valeurUrl(urlDepuisPublic));

/*
 * LE CAS QUI COMPTE : le domaine de production ajouté EN DERNIER dans
 * `CLIENT_URL`, sans `PUBLIC_URL`. C'est exactement le geste qu'on ferait pour
 * autoriser une origine de plus — et il laissait l'adresse publique sur
 * `localhost`.
 */
const domaineEnDernier = lireUrlPublique({
  CLIENT_URL: 'http://localhost:5173,https://coachconnect.example',
  PUBLIC_URL: '',
});
ok('**le domaine ajouté en dernier ne devient PAS l’adresse publique** — le piège est réel',
  valeurUrl(domaineEnDernier) === 'http://localhost:5173', valeurUrl(domaineEnDernier));

/*
 * ET C'EST POURQUOI LA PRODUCTION REFUSE DE DÉMARRER SUR UNE ADRESSE LOCALE.
 *
 * Même raisonnement que les secrets JWT trop faibles : un serveur qui démarre à
 * moitié configuré est plus dur à diagnostiquer qu'un serveur qui refuse en
 * disant quoi corriger. Ici la panne serait pire que silencieuse — elle serait
 * invisible DEPUIS LE SERVEUR, puisque c'est l'utilisateur qui reçoit le lien
 * mort.
 */
const urlEnProduction = spawnSync(
  process.execPath,
  ['--input-type=module', '-e', "await import('./src/config/env.js'); console.log('CONFIG CHARGEE');"],
  {
    cwd: new URL('..', import.meta.url),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      CLIENT_URL: 'http://localhost:5173,https://coachconnect.example',
      PUBLIC_URL: '',
      JWT_ACCESS_SECRET: 'x'.repeat(40),
      JWT_REFRESH_SECRET: 'y'.repeat(40),
    },
    encoding: 'utf8',
    timeout: 20000,
  }
);

ok('**en production, une adresse publique locale empêche le démarrage**',
  urlEnProduction.status === 1 && !String(urlEnProduction.stdout).includes('CONFIG CHARGEE'),
  `code ${urlEnProduction.status}`);

ok('et le message nomme les deux variables à corriger',
  /PUBLIC_URL/.test(urlEnProduction.stderr) && /CLIENT_URL/.test(urlEnProduction.stderr));

/* ================================================================== *
 *  BASE DE CONNAISSANCES
 * ================================================================== */

section('Base de connaissances — accès et cloisonnement');

const sansJeton = await appel('/support/fiches');
ok('un visiteur anonyme ne lit pas les fiches', sansJeton.statut === 401, `statut ${sansJeton.statut}`);

const coachKb = await inscrire(`coachkb${S}`, 'Coach', 'coach');
const catCoach = await appel('/support/fiches', { token: coachKb.token });
const catSportif = await appel('/support/fiches', { token: alice.token });

ok('le catalogue d’un coach compte une vingtaine de fiches', catCoach.json?.total >= 20,
  `${catCoach.json?.total} fiches`);
ok('**un sportif ne reçoit aucune fiche réservée aux coachs**',
  catSportif.json?.fiches?.length > 0 && catSportif.json.fiches.every((f) => f.public !== 'coach'),
  `${catSportif.json?.total} fiches`);
ok('et un coach aucune fiche réservée aux sportifs',
  catCoach.json?.fiches?.every((f) => f.public !== 'sportif'));

const story = await appel(`/support/fiches/recherche?q=${encodeURIComponent('comment je publie une story ?')}`,
  { token: alice.token });
ok('la recherche répond — `/recherche` n’est pas pris pour un identifiant', story.statut === 200,
  `statut ${story.statut}`);
ok('« comment je publie une story ? » ramène la bonne fiche en tête',
  story.json?.resultats?.[0]?.slug === 'publier-une-story', story.json?.resultats?.[0]?.slug);
ok('avec un extrait et les écrans concernés',
  Boolean(story.json?.resultats?.[0]?.extrait) && story.json?.resultats?.[0]?.ecrans?.includes('/home'));

const diplomeSportif = await appel(`/support/fiches/recherche?q=${encodeURIComponent('faire valider mon diplôme')}`,
  { token: alice.token });
ok('**une question de coach posée par un sportif ne lui sert pas la fiche coach**',
  !diplomeSportif.json?.resultats?.some((r) => r.slug === 'faire-verifier-son-diplome'));

const ficheCoachParSportif = await appel('/support/fiches/faire-verifier-son-diplome', { token: alice.token });
ok('lire une fiche coach en sportif : 404, comme une fiche inexistante',
  ficheCoachParSportif.statut === 404, `statut ${ficheCoachParSportif.statut}`);
const ficheCoach = await appel('/support/fiches/faire-verifier-son-diplome', { token: coachKb.token });
ok('le coach la lit entière', ficheCoach.statut === 200 && ficheCoach.json?.fiche?.corps?.length > 100);

const horsSujet = await appel(`/support/fiches/recherche?q=${encodeURIComponent('capitale de la Mongolie')}`,
  { token: alice.token });
ok('**une question hors sujet ne ramène rien, plutôt que la moins mauvaise fiche**',
  horsSujet.json?.resultats?.length === 0, `${horsSujet.json?.resultats?.length} résultat(s)`);

const sansQuestion = await appel('/support/fiches/recherche', { token: alice.token });
ok('une recherche sans question est refusée', sansQuestion.statut === 400, `statut ${sansQuestion.statut}`);
const slugInvalide = await appel('/support/fiches/Pas_Un_Slug', { token: alice.token });
ok('un identifiant qui n’a pas la forme d’un nom de fiche est refusé', slugInvalide.statut === 400,
  `statut ${slugInvalide.statut}`);

section('Base de connaissances — les fiches elles-mêmes');

const kb = await import('../src/services/connaissances.service.js');

ok('**aucune fiche écartée au chargement**', kb.fichesRejetees.length === 0,
  kb.fichesRejetees.map((r) => `${r.fichier} : ${r.raison}`).join(' ; '));

/*
 * UNE FICHE QUI CITE UN ÉCRAN INEXISTANT MENT À L'UTILISATEUR. Les écrans
 * déclarés en en-tête sont confrontés aux routes réellement déclarées dans le
 * routeur du client : renommer une page sans corriger ses fiches fait échouer
 * cette vérification.
 */
const routesClient = new Set(
  [...readFileSync(new URL('../../client/src/App.jsx', import.meta.url), 'utf8')
    .matchAll(/path="([^"]+)"/g)].map((m) => m[1])
);
const ecransInconnus = kb.catalogue('admin')
  .flatMap((f) => f.ecrans.map((e) => ({ slug: f.slug, ecran: e })))
  .filter(({ ecran }) => !routesClient.has(ecran));
ok('**chaque écran cité par une fiche existe dans le routeur du client**', ecransInconnus.length === 0,
  ecransInconnus.map((x) => `${x.slug} → ${x.ecran}`).join(' ; ') || `${routesClient.size} routes connues`);

/*
 * DEUX BANCS D'ESSAI, ET ILS N'ONT PAS LE MÊME STATUT.
 *
 * Le banc de RÉGLAGE a servi à ajuster le score (rareté, pluriel) et les
 * mots-clés : sa réussite est en partie construite. Le banc TÉMOIN a été écrit
 * après les réglages et n'a servi à aucun : c'est lui qui mesure ce que la
 * recherche vaut sur une question qu'on n'avait pas prévue.
 *
 * Les seuils sont ceux mesurés à la mise en place — ce sont des garde-fous
 * contre une régression, pas des objectifs. Et le témoin, désormais connu,
 * n'est plus aveugle : un futur réglage devra s'évaluer sur un nouveau banc.
 *
 * Le critère qui compte est « dans les trois premières » : l'agent reçoit
 * trois extraits et choisit.
 */
const BANC_REGLAGE = [
  ['utilisateur', 'comment je publie une story ?', 'publier-une-story'],
  ['utilisateur', 'ma caméra ne marche pas', 'publier-une-story'],
  ['utilisateur', 'je veux arrêter mon abonnement premium', 'resilier-un-abonnement-premium'],
  ['utilisateur', 'je veux être remboursé', 'demander-un-remboursement'],
  ['utilisateur', "j'ai payé mais je ne vois toujours pas les vidéos du coach", 'contenu-premium-verrouille'],
  ['utilisateur', 'comment payer pour avoir accès au contenu d’un coach', 'sabonner-au-premium'],
  ['utilisateur', "j'ai oublié mon mot de passe", 'connexion-et-mot-de-passe'],
  ['utilisateur', 'comment changer ma photo de profil', 'modifier-son-profil'],
  ['utilisateur', 'je veux que seuls mes amis voient mes posts', 'profil-prive-et-demandes-de-suivi'],
  ['utilisateur', "quelqu'un me harcèle en message", 'bloquer-restreindre-signaler'],
  ['utilisateur', "je n'arrive pas à envoyer une vidéo dans la messagerie", 'messagerie'],
  ['utilisateur', 'comment trouver un coach près de chez moi', 'carte-et-autour-de-moi'],
  ['utilisateur', "comment s'inscrire à une sortie running", 'participer-a-un-evenement'],
  ['utilisateur', 'quelle différence entre abonnés et mes abonnements', 'abonnes-abonnements-et-mes-abonnements'],
  ['utilisateur', 'je veux supprimer mon compte', 'desactiver-son-compte'],
  ['utilisateur', 'comment mettre un commentaire', 'aimer-et-commenter'],
  ['utilisateur', 'je ne trouve pas une personne dans la recherche', 'rechercher'],
  ['coach', 'comment faire valider mon diplôme', 'faire-verifier-son-diplome'],
  ['coach', 'mon diplôme a été refusé pourquoi', 'faire-verifier-son-diplome'],
  ['coach', 'comment recevoir les paiements sur mon compte bancaire', 'activer-les-paiements-stripe'],
  ['coach', 'le lien stripe a expiré', 'activer-les-paiements-stripe'],
  ['coach', 'comment changer mon prix mensuel', 'vendre-du-contenu-premium'],
  ['coach', "l'option contenu premium est grisée", 'vendre-du-contenu-premium'],
  ['coach', "combien j'ai gagné ce mois-ci", 'suivre-ses-revenus'],
  ['coach', 'comment créer un événement', 'organiser-un-evenement'],
  ['coach', 'je dois annuler ma séance de samedi à cause de la météo', 'organiser-un-evenement'],
  ['coach', "je n'apparais pas sur la carte", 'carte-et-autour-de-moi'],

  /*
   * LES DEUX FICHES DU 6 NOVEMBRE, ET ELLES ENTRENT ICI, PAS DANS LE TÉMOIN.
   *
   * `contacter-le-service-client` et `demander-un-remboursement` comblaient
   * deux trous réels : aucune fiche ne disait comment joindre l'équipe, et le
   * remboursement n'était qu'une mention dans la fiche de résiliation.
   *
   * ET LA PREMIÈRE VERSION DE LA FICHE DE CONTACT A FAIT TOMBER LE TÉMOIN de
   * 14/15 à 13/15 : elle répétait « réponse » quatre fois dans son corps et
   * le portait en mot-clé, si bien qu'elle raflait « la personne ne peut pas
   * me répondre » à la fiche `messagerie`. Resserrée — « réponse » décrit le
   * mécanisme, pas l'intention de qui cherche à joindre le support — le
   * témoin est revenu à 14/15, SA MESURE DE RÉFÉRENCE exacte, établie en
   * retirant les deux fiches pour comparer.
   *
   *   LA LEÇON : une fiche nouvelle ne s'évalue pas à ce qu'elle trouve, mais
   *   à ce qu'elle VOLE aux autres. Un ajout qui sert sa propre question et
   *   dégrade quinze autres est une régression.
   *
   * Le témoin n'est donc plus aveugle pour ces deux fiches : il a servi à
   * détecter cette collision. C'est consigné pour que personne ne lui prête
   * plus d'autorité qu'il n'en a.
   */
  ['utilisateur', 'comment contacter le service client', 'contacter-le-service-client'],
  ['utilisateur', 'comment joindre le support', 'contacter-le-service-client'],
  ['utilisateur', 'je veux parler à quelqu’un de l’équipe', 'contacter-le-service-client'],
  ['utilisateur', 'je veux faire une réclamation', 'contacter-le-service-client'],
  ['coach', 'comment contacter le service client', 'contacter-le-service-client'],
  ['utilisateur', 'comment me faire rembourser mon abonnement', 'demander-un-remboursement'],
  ['utilisateur', "j'ai été débité deux fois je veux mon argent", 'demander-un-remboursement'],
];

const BANC_TEMOIN = [
  ['utilisateur', 'où je vois quand mon abonnement se renouvelle', 'abonnes-abonnements-et-mes-abonnements'],
  ['utilisateur', 'comment ne plus suivre quelqu’un', 'suivre-un-profil'],
  ['utilisateur', 'je ne reçois pas de notifications', 'notifications'],
  ['utilisateur', 'mon pseudo ne me plaît plus', 'modifier-son-profil'],
  ['utilisateur', 'la carte ne me localise pas', 'carte-et-autour-de-moi'],
  ['utilisateur', 'la personne ne peut pas me répondre', 'messagerie'],
  ['utilisateur', 'combien de temps reste une story', 'publier-une-story'],
  ['utilisateur', 'mon fichier est trop lourd pour publier', 'publier-une-publication'],
  ['utilisateur', 'comment accepter une demande de suivi', 'profil-prive-et-demandes-de-suivi'],
  ['utilisateur', 'je me suis fait débiter deux fois', 'sabonner-au-premium'],
  ['utilisateur', 'le cours est complet', 'participer-a-un-evenement'],
  ['utilisateur', 'mon compte a été désactivé', 'desactiver-son-compte'],
  ['coach', 'pourquoi je ne peux pas organiser de sortie', 'organiser-un-evenement'],
  ['coach', 'quand est-ce que stripe me verse l’argent', 'suivre-ses-revenus'],
  ['coach', 'comment réserver une séance à mes abonnés payants', 'vendre-du-contenu-premium'],
];

const mesurer = (banc) => banc.reduce((m, [role, question, attendu]) => {
  const rang = kb.rechercher(question, role, { limite: 3 }).findIndex((r) => r.slug === attendu);
  if (rang === 0) m.tete += 1;
  if (rang >= 0) m.trois += 1;
  else m.manques.push(question);
  return m;
}, { tete: 0, trois: 0, manques: [] });

const reglage = mesurer(BANC_REGLAGE);
ok('banc de réglage : la bonne fiche dans les trois premières, 34 fois sur 34',
  reglage.trois === BANC_REGLAGE.length,
  `${reglage.trois}/${BANC_REGLAGE.length} (en tête : ${reglage.tete})` +
    (reglage.manques.length ? ` — manquées : ${reglage.manques.join(' | ')}` : ''));

const temoin = mesurer(BANC_TEMOIN);
ok('**banc témoin : dans les trois premières au moins 14 fois sur 15**', temoin.trois >= 14,
  `${temoin.trois}/${BANC_TEMOIN.length} (en tête : ${temoin.tete})` +
    (temoin.manques.length ? ` — manquées : ${temoin.manques.join(' | ')}` : ''));

/* ================================================================== *
 *  7 — LE BACK-OFFICE : TRI, PAGINATION, SUPPRESSION, PROVENANCE
 * ================================================================== */

/*
 * UN COMPTE DÉDIÉ, ET C'EST UNE LEÇON PAYÉE.
 *
 * Un jeu de données ajouté au compte d'Alice a cassé, le 25 octobre, une
 * assertion de cloisonnement qui comptait SES dossiers — et elle avait raison
 * de tomber. Une épreuve qui modifie le jeu de données d'une autre teste
 * l'ordre d'exécution, pas le code.
 */
const elias = await inscrire(`elias${S}`, 'Elias');

section('Back-office — ordre de tri');

/*
 * TROIS DOSSIERS, CRÉÉS DANS UN ORDRE CONNU. On attend entre chacun : Mongo
 * horodate à la milliseconde, et trois créations d'affilée peuvent partager
 * le même instant — le tri serait alors indéterminé, et l'épreuve mesurerait
 * la vitesse de la machine.
 */
const dossiersTri = [];
for (const rang of ['premier', 'deuxieme', 'troisieme']) {
  const r = await appel('/support/tickets', {
    methode: 'POST',
    token: elias.token,
    cleAgent: CLE_AGENT,
    corps: {
      question: `Question ${rang} pour le tri du back-office`,
      intention: 'decision',
      reponse: 'Un conseiller prend le relais.',
      brouillonReponse: `Bonjour Elias, nous reprenons votre demande ${rang}.`,
    },
  });
  if (r.statut !== 201) throw new Error(`tri ${rang} : ${r.statut} ${r.texte.slice(0, 160)}`);
  dossiersTri.push(r.json.ticket._id);
  // 5 ms suffisent à séparer deux horodatages, sans allonger la suite.
  await new Promise((r2) => setTimeout(r2, 5));
}

const mesDossiers = (liste) =>
  (liste ?? []).map((t) => t._id).filter((id) => dossiersTri.includes(id));

const ordreDefaut = await appel('/admin/support/tickets?statut=escalade&limite=50', { token: jetonAdmin });
ok('file de l’exploitant -> 200', ordreDefaut.statut === 200);

/*
 * LE DÉFAUT A CHANGÉ LE 26 OCTOBRE : du plus récent au plus ancien.
 *
 * Le code triait du plus ancien au plus récent, avec un raisonnement juste
 * pour « À traiter » — une file se traite dans l'ordre d'arrivée. Mais les
 * onglets « Traiter » et « Non escaladés » sont des ARCHIVES, où l'on vient
 * voir ce que l'agent vient de faire. D'où un paramètre, et ce défaut.
 */
ok('**le plus récent arrive en tête par défaut**',
  mesDossiers(ordreDefaut.json?.elements)[0] === dossiersTri[2],
  `attendu ${dossiersTri[2]?.slice(-6)}, reçu ${mesDossiers(ordreDefaut.json?.elements)[0]?.slice(-6)}`);

const ordreAncien = await appel('/admin/support/tickets?statut=escalade&limite=50&ordre=ancien', { token: jetonAdmin });

ok('**`ordre=ancien` rend l’ordre d’arrivée** — « À traiter » reste une file pour qui le veut',
  ordreAncien.statut === 200 &&
  mesDossiers(ordreAncien.json?.elements)[0] === dossiersTri[0],
  `attendu ${dossiersTri[0]?.slice(-6)}, reçu ${mesDossiers(ordreAncien.json?.elements)[0]?.slice(-6)}`);

ok('les deux ordres rendent les mêmes dossiers, dans l’ordre inverse',
  JSON.stringify(mesDossiers(ordreDefaut.json?.elements)) ===
  JSON.stringify([...mesDossiers(ordreAncien.json?.elements)].reverse()));

/*
 * UN ORDRE INVENTÉ EST REFUSÉ À L'ENTRÉE, et c'est le point de cette
 * vérification : la valeur vient de l'URL. Sans liste fermée, un tri sur un
 * champ non indexé suffirait à faire ramper la file, et un tri sur un champ
 * inexistant rendrait un ordre arbitraire sans le dire.
 */
const ordreInvalide = await appel('/admin/support/tickets?ordre=par-couleur', { token: jetonAdmin });
ok('**un ordre hors liste -> 400**, jamais un tri silencieux',
  ordreInvalide.statut === 400, `statut ${ordreInvalide.statut}`);

section('Back-office — pagination');

const pageUn = await appel('/admin/support/tickets?statut=escalade&limite=2&page=1', { token: jetonAdmin });
const pageDeux = await appel('/admin/support/tickets?statut=escalade&limite=2&page=2', { token: jetonAdmin });

ok('la pagination est annoncée par le serveur',
  pageUn.statut === 200 &&
  pageUn.json?.pagination?.limite === 2 &&
  typeof pageUn.json?.pagination?.pages === 'number',
  JSON.stringify(pageUn.json?.pagination));

ok('une page rend au plus `limite` dossiers',
  (pageUn.json?.elements ?? []).length <= 2,
  `${(pageUn.json?.elements ?? []).length} dossier(s)`);

ok('**deux pages ne partagent aucun dossier** — sinon l’exploitant traiterait deux fois le même',
  pageDeux.statut === 200 &&
  (pageUn.json?.elements ?? []).every(
    (a) => !(pageDeux.json?.elements ?? []).some((b) => b._id === a._id)
  ));

ok('`aSuivante` dit la vérité sur la dernière page',
  pageUn.json?.pagination?.aSuivante ===
  (pageUn.json.pagination.page * pageUn.json.pagination.limite < pageUn.json.pagination.total));

section('Back-office — provenance du brouillon');

/*
 * `ecritParAgent` NE RÉPOND PAS À LA QUESTION : il dit qui a écrit la réponse
 * automatique, au moment de la création, et ne change jamais. Un brouillon, lui,
 * se réécrit. Sans `brouillonParAgent`, un texte proposé par le modèle et un
 * texte écrit par l'exploitant ont la même apparence dans le champ — et le
 * texte part tel quel.
 */
const provenance = await relireDossier(dossiersTri[0]);

ok('**un brouillon déposé par l’agent est marqué comme tel**',
  provenance?.brouillonParAgent === true && (provenance?.brouillonReponse ?? '').length >= 10);

const apresClavier = await appel(`/admin/support/tickets/${dossiersTri[0]}/brouillon`, {
  methode: 'PATCH',
  token: jetonAdmin,
  corps: { texte: 'Bonjour Elias, voici la réponse relue et corrigée par un humain.' },
});

ok('réécriture du brouillon au clavier -> 200', apresClavier.statut === 200);

/*
 * LE TEXTE N'EST PLUS CELUI DE L'AGENT, même si l'exploitant n'a changé qu'un
 * mot. On ne peut pas savoir ce qu'il a conservé, et prétendre « proposé par
 * l'agent » sur un texte relu serait faux dans le seul sens qui compte : il
 * l'a validé des yeux.
 */
ok('**la marque tombe dès que l’exploitant écrit** — l’avertissement ne devient pas un ornement',
  apresClavier.json?.dossier?.brouillonParAgent === false,
  String(apresClavier.json?.dossier?.brouillonParAgent));

section('Back-office — suppression d’un dossier');

/*
 * UN DOSSIER « resolu » : l'agent a répondu seul, sans escalade. C'est le
 * second cas que le porteur du projet a demandé de pouvoir supprimer — les
 * échanges auxquels l'IA a répondu automatiquement.
 */
const repondu = await appel('/support/tickets', {
  methode: 'POST',
  token: elias.token,
  cleAgent: CLE_AGENT,
  corps: {
    question: 'Comment je publie une story ?',
    intention: 'usage',
    reponse: 'Depuis le fil, le bouton « + » ouvre le compositeur.',
  },
});
ok('un dossier répondu par l’agent est créé en « resolu »',
  repondu.statut === 201 && repondu.json?.ticket?.statut === 'resolu',
  repondu.json?.ticket?.statut);

const suppressionSansAdmin = await appel(`/admin/support/tickets/${repondu.json?.ticket?._id}`, {
  methode: 'DELETE',
  token: elias.token,
});
ok('**supprimer sans être administrateur -> 403**', suppressionSansAdmin.statut === 403,
  `statut ${suppressionSansAdmin.statut}`);

const suppressionSansJeton = await appel(`/admin/support/tickets/${repondu.json?.ticket?._id}`, {
  methode: 'DELETE',
});
ok('**et sans jeton du tout -> 401**', suppressionSansJeton.statut === 401,
  `statut ${suppressionSansJeton.statut}`);

/*
 * LA CLÉ DE SERVICE N'OUVRE PAS CETTE ROUTE, et c'est le même invariant que
 * pour l'instruction d'un dossier. Un agent qui pourrait effacer ses propres
 * dossiers effacerait la trace de ce qu'il a répondu — c'est-à-dire exactement
 * ce que l'onglet « Non escaladés » sert à relire.
 */
const suppressionParAgent = await appel(`/admin/support/tickets/${repondu.json?.ticket?._id}`, {
  methode: 'DELETE',
  cleService: CLE_SERVICE,
});
ok('**la clé de service ne supprime rien** — l’agent ne peut pas effacer sa propre trace',
  suppressionParAgent.statut === 401, `statut ${suppressionParAgent.statut}`);

const suppression = await appel(`/admin/support/tickets/${repondu.json?.ticket?._id}`, {
  methode: 'DELETE',
  token: jetonAdmin,
});
ok('suppression d’un dossier répondu -> 200', suppression.statut === 200,
  suppression.json?.message ?? `statut ${suppression.statut}`);

ok('**le dossier a réellement disparu de la base**',
  (await relireDossier(repondu.json?.ticket?._id)) === null);

/*
 * LE CAS QUI COMPTE VRAIMENT : un dossier en attente n'est PAS supprimable.
 *
 * Un dossier `escalade` est une demande à laquelle personne n'a encore
 * répondu. Le supprimer ferait disparaître la question de quelqu'un sans que
 * quelqu'un l'ait lue — c'est le seul cas qu'un back-office ne doit jamais
 * permettre d'un clic.
 */
const suppressionEscalade = await appel(`/admin/support/tickets/${dossiersTri[1]}`, {
  methode: 'DELETE',
  token: jetonAdmin,
});
ok('**un dossier en attente de réponse -> 409**, et le motif le dit',
  suppressionEscalade.statut === 409 &&
  /attend/.test(suppressionEscalade.json?.message ?? ''),
  suppressionEscalade.json?.message ?? `statut ${suppressionEscalade.statut}`);

ok('**et il est toujours là** — un refus ne doit rien avoir effacé en chemin',
  (await relireDossier(dossiersTri[1])) !== null);

/* Un dossier instruit : l'autre cas supprimable. */
const clotureAvantSuppression = await appel(`/admin/support/tickets/${dossiersTri[2]}`, {
  methode: 'PATCH',
  token: jetonAdmin,
  corps: { decision: 'Dossier traité, remboursement accordé.' },
});
ok('traitement du dossier avant suppression -> 200', clotureAvantSuppression.statut === 200);

const suppressionClos = await appel(`/admin/support/tickets/${dossiersTri[2]}`, {
  methode: 'DELETE',
  token: jetonAdmin,
});
ok('suppression d’un dossier traité -> 200', suppressionClos.statut === 200,
  suppressionClos.json?.message ?? `statut ${suppressionClos.statut}`);

const suppressionInconnue = await appel(`/admin/support/tickets/${dossiersTri[2]}`, {
  methode: 'DELETE',
  token: jetonAdmin,
});
ok('**un second appel -> 404**, et non 200 ni 409 — « introuvable » n’est pas « pas supprimable »',
  suppressionInconnue.statut === 404, `statut ${suppressionInconnue.statut}`);

const suppressionMalFormee = await appel('/admin/support/tickets/pas-un-identifiant', {
  methode: 'DELETE',
  token: jetonAdmin,
});
ok('un identifiant mal formé -> 400, à l’entrée', suppressionMalFormee.statut === 400,
  `statut ${suppressionMalFormee.statut}`);

/* ================================================================== *
 *  LE CANAL INSTAGRAM
 * ================================================================== *
 *
 *  CE QUE CETTE SECTION DÉFEND, ET POURQUOI C'EST DIFFÉRENT DU RESTE.
 *
 *  Sur les deux autres canaux, valider une réponse VEUT DIRE L'ENVOYER : le
 *  serveur parle à l'utilisateur. Sur Instagram, il ne peut pas — le jeton
 *  Meta reste dans n8n. Valider veut donc dire « METTRE EN FILE », et tout
 *  l'enjeu est qu'aucune partie du code ne confonde les deux.
 *
 *  Les vérifications en gras sont celles qui échoueraient si cette confusion
 *  s'installait : un dossier clos sans que rien ne soit parti, un « réponse
 *  envoyée » affiché à l'auteur, un courriel expédié vers une adresse qui
 *  n'existe pas, ou une file qui tourne sans fin sur un envoi impossible.
 * ================================================================== */

const { existsSync, readdirSync, unlinkSync } = await import('node:fs');
const { join } = await import('node:path');
const { fileURLToPath: versChemin } = await import('node:url');
const BOITE = versChemin(new URL('../.boite-mails/', import.meta.url));

section('Instagram — le dépôt par n8n');

const PSEUDO_IG = `ctest${S}`;
let compteurIG = 0;
/* Un identifiant Meta est numérique : on en fabrique d'uniques depuis l'horodatage. */
const idIG = () => `${S}${String((compteurIG += 1)).padStart(3, '0')}`;
/* Un `mid` ne l'est pas : c'est une chaîne encodée, sans deux-points. */
const midIG = (suffixe) => `aWdfZG1fMToxNzg0MTQwNDA4${S}${suffixe}==`;

const deposerIG = (corps) =>
  appel('/support/service/instagram', { methode: 'POST', cleService: CLE_SERVICE, corps });
const parCleIG = (cle) => bdd.collection('tickets').findOne({ 'instagram.cleSource': cle });

/*
 * LE TÉMOIN COURRIEL, DÉPOSÉ MAINTENANT ET UTILISÉ DEUX FOIS PLUS BAS.
 *
 * Il sert d'ancrage à deux affirmations d'ABSENCE, qui ne prouveraient rien
 * sans lui : « un dossier Instagram passe le filtre des domaines réservés »
 * (lui doit être écarté du même appel) et « aucun courriel n'est parti »
 * (lui doit en faire partir un, mesuré par le même compteur).
 */
const COURRIEL_TEMOIN = `temoin${S}${DOM}`;
const depotTemoin = await appel('/support/service/courriel', {
  methode: 'POST',
  cleService: CLE_SERVICE,
  corps: {
    expediteur: COURRIEL_TEMOIN,
    sujet: 'Témoin de mesure',
    question: 'Comment résilier mon abonnement ?',
    brouillon: BROUILLON,
    messageId: `temoin-${S}`,
  },
});
ok('témoin : un dossier COURRIEL est déposé -> 201', depotTemoin.statut === 201,
  `statut ${depotTemoin.statut}`);
const idTemoin = depotTemoin.json?.dossier?._id;

/* ----- 1. Un commentaire ----- */

const CLE_COM = idIG();
const corpsCom = {
  type: 'commentaire',
  idCommentaire: CLE_COM,
  idExpediteur: idIG(),
  pseudo: `@${PSEUDO_IG}`,
  lienPublication: 'https://www.instagram.com/p/Cabc123XYZ/',
  question: 'Est-ce que l’abonnement coach se résilie à tout moment ?',
  brouillon: BROUILLON,
};

const depotCom = await deposerIG(corpsCom);
ok('un commentaire déposé -> 201', depotCom.statut === 201, `statut ${depotCom.statut}`);
const idCom = depotCom.json?.dossier?._id;

const dCom = await parCleIG(CLE_COM);
ok('le canal vaut « instagram » en base', dCom?.canal === 'instagram', dCom?.canal);
ok('le dossier entre dans la file d’annonce Telegram EXISTANTE — escaladé, non annoncé',
  dCom?.statut === 'escalade' && dCom?.notifieExploitant === false,
  `${dCom?.statut} / notifie=${dCom?.notifieExploitant}`);
ok('la clé d’idempotence est l’identifiant du COMMENTAIRE',
  dCom?.instagram?.cleSource === CLE_COM, dCom?.instagram?.cleSource);
ok('le brouillon de l’agent est conservé, et signé comme tel',
  dCom?.brouillonReponse === BROUILLON && dCom?.brouillonOrigine === 'agent',
  dCom?.brouillonOrigine);
ok('**aucune adresse ni aucun compte n’a été inventé** — ce canal n’en a pas',
  !dCom?.courrielAuteur && !dCom?.auteur,
  `courriel=${dCom?.courrielAuteur} auteur=${dCom?.auteur}`);
ok('l’arobase du pseudo a été retirée à l’entrée',
  dCom?.instagram?.pseudo === PSEUDO_IG, dCom?.instagram?.pseudo);
ok('le motif d’escalade dit d’où vient la demande',
  /commentaire reçu sur Instagram/.test(dCom?.motifEscalade ?? ''), dCom?.motifEscalade);

/* ----- 2. Idempotence ----- */

const depotBis = await deposerIG(corpsCom);
ok('le MÊME identifiant redéposé -> 200, et non 201', depotBis.statut === 200,
  `statut ${depotBis.statut}`);
ok('la réponse le dit : nouveau = false', depotBis.json?.nouveau === false,
  String(depotBis.json?.nouveau));
ok('et c’est le même dossier qui est rendu',
  String(depotBis.json?.dossier?._id) === String(idCom));
const combienCom = await bdd.collection('tickets').countDocuments({ 'instagram.cleSource': CLE_COM });
ok('**un seul dossier en base** — l’index unique partiel a tenu', combienCom === 1,
  `${combienCom} dossier(s)`);

/* ----- 3. Un rejeu n'écrase pas le travail de l'humain ----- */

const TEXTE_HUMAIN =
  'Oui, la résiliation est possible à tout moment depuis votre espace, sans frais.';
const corrige = await appel(`/admin/support/tickets/${idCom}/brouillon`, {
  methode: 'PATCH',
  token: jetonAdmin,
  corps: { texte: TEXTE_HUMAIN },
});
ok('l’exploitant réécrit le brouillon -> 200', corrige.statut === 200, `statut ${corrige.statut}`);

await deposerIG({ ...corpsCom, brouillon: 'Un autre brouillon d’agent, arrivé plus tard.' });
const apresRejeu = await parCleIG(CLE_COM);
ok('**un rejeu de n8n n’écrase PAS le brouillon relu par l’humain**',
  apresRejeu?.brouillonReponse === TEXTE_HUMAIN,
  (apresRejeu?.brouillonReponse ?? '').slice(0, 45));

/* ----- 4. Un message privé ----- */

const CLE_MSG = midIG('AAx');
const IGSID = idIG();
const RECU_LE = new Date(Date.now() - 2 * 3600 * 1000);

const depotMsg = await deposerIG({
  type: 'message',
  idMessage: CLE_MSG,
  idExpediteur: IGSID,
  pseudo: PSEUDO_IG,
  recuLe: RECU_LE.toISOString(),
  question: 'Bonjour, je n’arrive pas à réserver une séance pour samedi.',
  brouillon: BROUILLON,
});
ok('un message privé déposé -> 201', depotMsg.statut === 201, `statut ${depotMsg.statut}`);
const idMsg = depotMsg.json?.dossier?._id;

const dMsg = await parCleIG(CLE_MSG);
ok(`un mid non numérique de ${CLE_MSG.length} signes est accepté`, Boolean(dMsg),
  dMsg ? '' : 'dossier introuvable');
ok('la clé d’idempotence est le `mid`, pas l’IGSID',
  dMsg?.instagram?.cleSource === CLE_MSG && dMsg?.instagram?.cleSource !== IGSID);
ok('l’IGSID est rangé comme ADRESSE de réponse',
  dMsg?.instagram?.idExpediteur === IGSID, dMsg?.instagram?.idExpediteur);
ok('aucun identifiant de commentaire sur un message privé',
  dMsg?.instagram?.idCommentaire === undefined, String(dMsg?.instagram?.idCommentaire));

const attenduAvant = new Date(RECU_LE.getTime() + 24 * 3600 * 1000).toISOString();
ok('« à répondre avant … » = réception + 24 h',
  depotMsg.json?.dossier?.repondreAvant &&
    new Date(depotMsg.json.dossier.repondreAvant).toISOString() === attenduAvant,
  String(depotMsg.json?.dossier?.repondreAvant));

/* La même personne qui réécrit : un SECOND dossier, et sans brouillon. */
const CLE_MSG2 = midIG('BBy');
const depotMsg2 = await deposerIG({
  type: 'message',
  idMessage: CLE_MSG2,
  idExpediteur: IGSID,
  pseudo: PSEUDO_IG,
  recuLe: new Date().toISOString(),
  question: 'Et pour dimanche matin, c’est possible ?',
});
ok('**la MÊME personne qui réécrit obtient un SECOND dossier** — la clé désigne un envoi, pas un auteur',
  depotMsg2.statut === 201, `statut ${depotMsg2.statut}`);
const dMsg2 = await parCleIG(CLE_MSG2);
ok('un dépôt SANS brouillon est accepté, et s’escalade quand même',
  dMsg2?.statut === 'escalade' && !dMsg2?.brouillonReponse,
  `${dMsg2?.statut} / "${dMsg2?.brouillonReponse ?? ''}"`);

/* Un brouillon trop court vaut « pas de brouillon ». */
const CLE_COURT = idIG();
await deposerIG({
  type: 'commentaire',
  idCommentaire: CLE_COURT,
  pseudo: PSEUDO_IG,
  question: 'Vous proposez du padel ?',
  brouillon: 'Oui !',
});
const dCourtIG = await parCleIG(CLE_COURT);
ok('**un brouillon de cinq signes est ignoré, pas stocké** — « Oui ! » ne doit pas pouvoir être validé tel quel',
  !dCourtIG?.brouillonReponse, `"${dCourtIG?.brouillonReponse ?? ''}"`);
ok('mais la demande, elle, est bien enregistrée', dCourtIG?.statut === 'escalade', dCourtIG?.statut);

/* ================================================================== *
 *  LA PORTE RESTE FERMÉE
 * ================================================================== */

section('Instagram — la porte reste fermée');

const sansCleIG = await appel('/support/service/instagram', {
  methode: 'POST',
  corps: { type: 'commentaire', idCommentaire: idIG(), question: 'Bonjour, une question.' },
});
ok('**dépôt sans clé de service -> 401**', sansCleIG.statut === 401, `statut ${sansCleIG.statut}`);

const fileSansCle = await appel('/support/service/instagram/a-envoyer');
ok('**file sans clé de service -> 401**', fileSansCle.statut === 401, `statut ${fileSansCle.statut}`);

const accuseSansCle = await appel('/support/service/instagram/envoyes', {
  methode: 'POST',
  corps: { envois: [{ id: String(idCom), ok: true }] },
});
ok('**accusé sans clé de service -> 401**', accuseSansCle.statut === 401,
  `statut ${accuseSansCle.statut}`);

const mauvaiseCleIG = await appel('/support/service/instagram/a-envoyer', {
  cleService: 'une-cle-qui-n-existe-pas',
});
ok('une clé erronée -> 401, et non 403', mauvaiseCleIG.statut === 401, `statut ${mauvaiseCleIG.statut}`);

/*
 * UN JETON D'ADMINISTRATEUR N'OUVRE PAS CES ROUTES, et c'est délibéré :
 * `serviceAutorise` s'utilise SEUL. Un humain passe par le back-office.
 */
const avecJeton = await appel('/support/service/instagram/a-envoyer', { token: jetonAdmin });
ok('**même un jeton d’administrateur ne les ouvre pas** — la clé de service seule les gouverne',
  avecJeton.statut === 401, `statut ${avecJeton.statut}`);

const avantInvalides = await bdd.collection('tickets').countDocuments({ canal: 'instagram' });

const entreesInvalides = [
  ['sans type', { idCommentaire: idIG(), question: 'Bonjour, une question.' }],
  ['type hors liste', { type: 'story', idCommentaire: idIG(), question: 'Bonjour, une question.' }],
  ['commentaire sans identifiant', { type: 'commentaire', question: 'Bonjour, une question.' }],
  ['identifiant non numérique', { type: 'commentaire', idCommentaire: 'abc123', question: 'Bonjour.' }],
  ['identifiant de 40 chiffres', { type: 'commentaire', idCommentaire: '1'.repeat(40), question: 'Bonjour.' }],
  ['message sans expéditeur', { type: 'message', idMessage: midIG('ZZz'), recuLe: new Date().toISOString(), question: 'Bonjour.' }],
  ['message sans date de réception', { type: 'message', idMessage: midIG('YYy'), idExpediteur: idIG(), question: 'Bonjour.' }],
  ['message avec une date illisible', { type: 'message', idMessage: midIG('XXx'), idExpediteur: idIG(), recuLe: 'hier', question: 'Bonjour.' }],
  ['pseudo invalide', { type: 'commentaire', idCommentaire: idIG(), pseudo: 'pas un pseudo !', question: 'Bonjour.' }],
  ['lien en http', { type: 'commentaire', idCommentaire: idIG(), lienPublication: 'http://instagram.com/p/x', question: 'Bonjour.' }],
  ['question trop courte', { type: 'commentaire', idCommentaire: idIG(), question: '?' }],
  ['brouillon de 4001 signes', { type: 'commentaire', idCommentaire: idIG(), question: 'Bonjour.', brouillon: 'x'.repeat(4001) }],
];

for (const [nom, corps] of entreesInvalides) {
  const r = await deposerIG(corps);
  ok(`refusé à l’entrée : ${nom} -> 400`, r.statut === 400, `statut ${r.statut}`);
}

const apresInvalides = await bdd.collection('tickets').countDocuments({ canal: 'instagram' });
ok('**et aucune de ces douze entrées n’a créé de dossier** — le refus est à l’entrée, pas en base',
  apresInvalides === avantInvalides, `${avantInvalides} -> ${apresInvalides}`);

/* ================================================================== *
 *  L'ANNONCE TELEGRAM
 * ================================================================== */

section('Instagram — l’annonce Telegram');

const releveIG = await appel('/support/service/a-notifier?limite=50', { cleService: CLE_SERVICE });
ok('la relève répond 200', releveIG.statut === 200, `statut ${releveIG.statut}`);

const relevesIG = releveIG.json?.tickets ?? [];
const ligneCom = relevesIG.find((t) => String(t._id) === String(idCom));
const temoinReleve = relevesIG.some((t) => String(t._id) === String(idTemoin));

/*
 * LE POINT LE PLUS FRAGILE DE TOUT LE CANAL, ET IL SE MESURE ICI.
 *
 * La relève écarte les dossiers dont l'adresse est en domaine réservé. Un
 * dossier Instagram n'a AUCUNE adresse — ni compte peuplé, ni `courrielAuteur`.
 * Si le filtre l'écartait au même titre qu'une adresse de test, le canal
 * entier serait MUET : les dossiers s'empileraient en « escalade », aucune
 * annonce ne partirait, et rien ne le signalerait.
 *
 * LES DEUX VÉRIFICATIONS VONT PAR PAIRE, sur le MÊME appel : le dossier
 * Instagram est présent, le témoin courriel en `.local` est absent. Seule la
 * paire conclut — la présence seule pourrait venir d'un filtre qui ne filtre
 * plus rien.
 */
ok('**un dossier Instagram figure dans la relève SANS le drapeau `reserves`**',
  Boolean(ligneCom), `${relevesIG.length} dossier(s) relevés`);
ok('**ancrage : dans le MÊME appel, le témoin courriel en domaine réservé est bien écarté**',
  temoinReleve === false,
  temoinReleve ? 'le filtre des domaines réservés ne joue plus : la ligne ci-dessus ne prouve rien' : '');

ok('la relève sert le canal — de quoi écrire « 📸 Instagram » à la place d’une adresse',
  ligneCom?.canal === 'instagram', ligneCom?.canal);
ok('et le type — de quoi distinguer « commentaire » de « message privé »',
  ligneCom?.instagram?.type === 'commentaire', ligneCom?.instagram?.type);
ok('et le pseudo — de quoi écrire « @pseudo »',
  ligneCom?.instagram?.pseudo === PSEUDO_IG, ligneCom?.instagram?.pseudo);
ok('et le lien de la publication, pour relire le contexte',
  ligneCom?.instagram?.lienPublication === corpsCom.lienPublication,
  ligneCom?.instagram?.lienPublication);
ok('**aucune adresse de courriel n’est servie pour un dossier Instagram**',
  !ligneCom?.courrielAuteur, String(ligneCom?.courrielAuteur));

const ligneMsg = relevesIG.find((t) => String(t._id) === String(idMsg));
ok('et « à répondre avant … » accompagne un message privé',
  Boolean(ligneMsg?.repondreAvant), String(ligneMsg?.repondreAvant));
ok('tandis qu’un commentaire n’en porte pas — il n’a pas cette fenêtre',
  ligneCom?.repondreAvant === undefined, String(ligneCom?.repondreAvant));

/* ================================================================== *
 *  LA VALIDATION NE POSTE RIEN
 * ================================================================== */

section('Instagram — la validation met en file, elle n’envoie pas');

const mailsTest = () =>
  existsSync(BOITE) ? readdirSync(BOITE).filter((n) => n.includes('supporttest.local')) : [];
const avantEnvois = mailsTest().length;

/* Le témoin : la MÊME mesure doit savoir voir un envoi. */
const envoiTemoin = await appel(`/admin/support/tickets/${idTemoin}/envoyer`, {
  methode: 'POST',
  token: jetonAdmin,
});
ok('témoin : valider un dossier COURRIEL -> 200', envoiTemoin.statut === 200,
  `statut ${envoiTemoin.statut}`);
ok('témoin : et le canal rendu est « boite »', envoiTemoin.json?.canal === 'boite',
  String(envoiTemoin.json?.canal));
const apresTemoin = mailsTest().length;
ok('**témoin : la mesure DÉTECTE bien un envoi** — sans quoi « aucun courriel » ne prouverait rien',
  apresTemoin === avantEnvois + 1, `${avantEnvois} -> ${apresTemoin}`);

/* Et maintenant Instagram, avec le même compteur. */
const envoiCom = await appel(`/admin/support/tickets/${idCom}/envoyer`, {
  methode: 'POST',
  token: jetonAdmin,
});
ok('valider un dossier Instagram -> 200', envoiCom.statut === 200, `statut ${envoiCom.statut}`);
ok('et le canal rendu est « instagram »', envoiCom.json?.canal === 'instagram',
  String(envoiCom.json?.canal));
ok('**AUCUN courriel n’est parti** — mesuré par le compteur que le témoin vient de valider',
  mailsTest().length === apresTemoin, `${apresTemoin} -> ${mailsTest().length}`);

const comValide = await relireDossier(idCom);
ok('le statut passe à « a_envoyer_instagram », pas à « clos »',
  comValide?.statut === 'a_envoyer_instagram', comValide?.statut);
ok('**`reponseEnvoyeeLe` reste VIDE** — rien n’est parti, et le widget ne doit pas dire l’inverse',
  !comValide?.reponseEnvoyeeLe, String(comValide?.reponseEnvoyeeLe));
ok('**`reponseCanal` reste VIDE** — il ne s’écrit qu’au retour de n8n',
  !comValide?.reponseCanal, String(comValide?.reponseCanal));
ok('le texte mis en file est celui que l’humain avait relu',
  comValide?.reponseExploitant === TEXTE_HUMAIN,
  (comValide?.reponseExploitant ?? '').slice(0, 45));
ok('et l’exploitant qui a validé est nommé',
  Boolean(comValide?.traitePar) && Boolean(comValide?.traiteLe));

const envoiEncore = await appel(`/admin/support/tickets/${idCom}/envoyer`, {
  methode: 'POST',
  token: jetonAdmin,
});
ok('**une seconde validation -> 409** — le verrou porte sur le statut, puisque rien n’est parti',
  envoiEncore.statut === 409, `statut ${envoiEncore.statut}`);

/*
 * LA PORTE TELEGRAM, SERVIE PAR LA MÊME BIFURCATION.
 *
 * Deux points d'entrée valident un brouillon. Le branchement vit dans le
 * service, pas dans les contrôleurs, précisément pour qu'ils ne puissent pas
 * diverger : cette vérification est ce qui le prouve.
 */
await majExploitant({ 'telegram.conversation': CONVERSATION_TEST });
const envoiTelegram = await appel(`/support/service/tickets/${String(idMsg).slice(-8)}/envoyer`, {
  methode: 'POST',
  cleService: CLE_SERVICE,
  corps: { conversation: CONVERSATION_TEST },
});
ok('**la validation depuis TELEGRAM prend la même bifurcation** -> 200, canal « instagram »',
  envoiTelegram.statut === 200 && envoiTelegram.json?.canal === 'instagram',
  `statut ${envoiTelegram.statut}, canal ${envoiTelegram.json?.canal}`);
const msgValide = await relireDossier(idMsg);
ok('et le dossier est en file, sans date d’envoi',
  msgValide?.statut === 'a_envoyer_instagram' && !msgValide?.reponseEnvoyeeLe,
  msgValide?.statut);

/* ================================================================== *
 *  LA FILE DES RÉPONSES À POSTER
 * ================================================================== */

section('Instagram — la file des réponses à poster');

const fileIG = await appel('/support/service/instagram/a-envoyer', { cleService: CLE_SERVICE });
ok('la file répond 200', fileIG.statut === 200, `statut ${fileIG.statut}`);

const envoisIG = fileIG.json?.envois ?? [];
const eCom = envoisIG.find((e) => String(e.id) === String(idCom));
const eMsg = envoisIG.find((e) => String(e.id) === String(idMsg));
ok('les deux dossiers validés y figurent', Boolean(eCom) && Boolean(eMsg),
  `${envoisIG.length} dans la file`);
ok('le plus ancien d’abord — c’est une file d’attente, pas une archive',
  Boolean(eCom) && Boolean(eMsg) && envoisIG.indexOf(eCom) < envoisIG.indexOf(eMsg));
ok('un commentaire porte l’identifiant du commentaire', eCom?.idCommentaire === CLE_COM,
  String(eCom?.idCommentaire));
ok('**et PAS d’IGSID** — n8n n’a aucun choix à faire, donc aucun moyen de se tromper',
  eCom?.idExpediteur === undefined, String(eCom?.idExpediteur));
ok('un message privé porte l’IGSID', eMsg?.idExpediteur === IGSID, String(eMsg?.idExpediteur));
ok('**et PAS d’identifiant de commentaire**', eMsg?.idCommentaire === undefined,
  String(eMsg?.idCommentaire));
ok('le texte à poster est le texte validé', eCom?.texte === TEXTE_HUMAIN,
  (eCom?.texte ?? '').slice(0, 45));
ok('**la clé d’idempotence n’est pas servie** — elle ne sert pas à envoyer',
  eCom !== undefined && !('cleSource' in eCom));
ok('la référence courte accompagne, pour que le journal de n8n soit lisible',
  eCom?.reference === String(idCom).slice(-8), eCom?.reference);
ok('le compteur d’essais est servi, à zéro', eCom?.essais === 0, String(eCom?.essais));

const fileUne = await appel('/support/service/instagram/a-envoyer?limite=1', {
  cleService: CLE_SERVICE,
});
ok('la limite est respectée', (fileUne.json?.envois ?? []).length === 1,
  String(fileUne.json?.envois?.length));
const fileTrop = await appel('/support/service/instagram/a-envoyer?limite=50', {
  cleService: CLE_SERVICE,
});
ok('une limite au-delà de 20 -> 400', fileTrop.statut === 400, `statut ${fileTrop.statut}`);

/* ================================================================== *
 *  LES ACCUSÉS D'ENVOI
 * ================================================================== */

section('Instagram — les accusés d’envoi');

const accuser = (envois) =>
  appel('/support/service/instagram/envoyes', {
    methode: 'POST',
    cleService: CLE_SERVICE,
    corps: { envois },
  });

const accuseOk = await accuser([{ id: String(idCom), ok: true }]);
ok('un accusé « posté » -> 200', accuseOk.statut === 200, `statut ${accuseOk.statut}`);
ok('l’état rendu est « clos »', accuseOk.json?.resultats?.[0]?.etat === 'clos',
  accuseOk.json?.resultats?.[0]?.etat);

const comClos = await relireDossier(idCom);
ok('le dossier est clos', comClos?.statut === 'clos', comClos?.statut);
ok('**`reponseCanal` vaut ENFIN « instagram »** — écrit au retour de n8n, pas à la validation',
  comClos?.reponseCanal === 'instagram', comClos?.reponseCanal);
ok('la date d’envoi est posée, des deux côtés',
  Boolean(comClos?.reponseEnvoyeeLe) && Boolean(comClos?.instagram?.envoyeLe));

const fileApresOk = await appel('/support/service/instagram/a-envoyer', { cleService: CLE_SERVICE });
ok('et il a quitté la file',
  !(fileApresOk.json?.envois ?? []).some((e) => String(e.id) === String(idCom)),
  `${fileApresOk.json?.envois?.length ?? 0} restant(s)`);

const rejeu = await accuser([{ id: String(idCom), ok: true }]);
ok('**un accusé REJOUÉ est ignoré** — il ne rouvre rien et ne recompte rien',
  rejeu.json?.resultats?.[0]?.etat === 'ignore' && rejeu.json?.traites === 0,
  `etat ${rejeu.json?.resultats?.[0]?.etat}, traites ${rejeu.json?.traites}`);
const comApresRejeu = await relireDossier(idCom);
ok('et le dossier n’a pas bougé d’un champ',
  comApresRejeu?.statut === 'clos' &&
    String(comApresRejeu?.reponseEnvoyeeLe) === String(comClos?.reponseEnvoyeeLe));

/* ----- Les trois essais ----- */

for (const essai of [1, 2]) {
  const r = await accuser([
    { id: String(idMsg), ok: false, erreur: 'Service temporairement indisponible' },
  ]);
  const d = await relireDossier(idMsg);
  ok(`échec n°${essai} : le dossier RESTE en file`, d?.statut === 'a_envoyer_instagram', d?.statut);
  ok(`échec n°${essai} : l’essai est compté`, d?.instagram?.essais === essai,
    String(d?.instagram?.essais));
  ok(`échec n°${essai} : l’erreur est gardée, en clair`,
    /indisponible/.test(d?.instagram?.derniereErreur ?? ''), d?.instagram?.derniereErreur);
  ok(`échec n°${essai} : l’état rendu le dit`,
    r.json?.resultats?.[0]?.etat === 'a_envoyer_instagram', r.json?.resultats?.[0]?.etat);
}

const troisieme = await accuser([
  { id: String(idMsg), ok: false, erreur: 'Service temporairement indisponible' },
]);
const msgEchec = await relireDossier(idMsg);
ok('**au troisième échec, le dossier passe en « echec_envoi »** — la file ne tourne pas sans fin',
  msgEchec?.statut === 'echec_envoi', msgEchec?.statut);
ok('trois essais comptés, pas quatre', msgEchec?.instagram?.essais === 3,
  String(msgEchec?.instagram?.essais));
ok('l’état rendu le dit aussi', troisieme.json?.resultats?.[0]?.etat === 'echec_envoi',
  troisieme.json?.resultats?.[0]?.etat);
const fileApresEchec = await appel('/support/service/instagram/a-envoyer', {
  cleService: CLE_SERVICE,
});
ok('et il a quitté la file',
  !(fileApresEchec.json?.envois ?? []).some((e) => String(e.id) === String(idMsg)));

const accuseMalForme = await accuser([{ id: String(idCom), ok: 'oui' }]);
ok('un `ok` qui n’est pas un booléen -> 400', accuseMalForme.statut === 400,
  `statut ${accuseMalForme.statut}`);
const accuseVide = await accuser([]);
ok('un lot vide -> 400', accuseVide.statut === 400, `statut ${accuseVide.statut}`);

/* ================================================================== *
 *  LA FENÊTRE DE 24 H NE SE RÉESSAIE PAS
 * ================================================================== */

section('Instagram — la fenêtre de 24 h');

/** Dépose un message privé, le valide, et rend son identifiant. */
async function dossierEnFile(suffixe, heuresEcoulees) {
  const cle = midIG(suffixe);
  const depot = await deposerIG({
    type: 'message',
    idMessage: cle,
    idExpediteur: idIG(),
    pseudo: PSEUDO_IG,
    recuLe: new Date(Date.now() - heuresEcoulees * 3600 * 1000).toISOString(),
    question: 'Bonjour, une question sur les tarifs des séances.',
    brouillon: BROUILLON,
  });
  const id = depot.json?.dossier?._id;
  await appel(`/admin/support/tickets/${id}/envoyer`, { methode: 'POST', token: jetonAdmin });
  return { id, depot };
}

const tard = await dossierEnFile('T1a', 30);
ok('un message reçu il y a 30 h est accepté au dépôt -> 201', tard.depot.statut === 201,
  `statut ${tard.depot.statut}`);
ok('et son « à répondre avant … » est déjà passé',
  new Date(tard.depot.json?.dossier?.repondreAvant).getTime() < Date.now(),
  String(tard.depot.json?.dossier?.repondreAvant));

const koFenetre = await accuser([
  {
    id: String(tard.id),
    ok: false,
    fenetreDepassee: true,
    erreur: 'This message is sent outside of allowed window',
  },
]);
const dTard = await relireDossier(tard.id);
ok('**le délai dépassé passe DIRECTEMENT en « echec_envoi »**, sans attendre trois essais',
  dTard?.statut === 'echec_envoi', dTard?.statut);
ok('un seul essai compté, et non trois', dTard?.instagram?.essais === 1,
  String(dTard?.instagram?.essais));
ok('le motif est lisible par un humain, pas un code Meta',
  /délai de 24 h dépassé/.test(dTard?.instagram?.derniereErreur ?? ''),
  dTard?.instagram?.derniereErreur);
ok('l’état rendu le dit', koFenetre.json?.resultats?.[0]?.etat === 'echec_envoi',
  koFenetre.json?.resultats?.[0]?.etat);

/* Le repli : sans le drapeau, le texte de Meta suffit. */
const tard2 = await dossierEnFile('T2b', 30);
await accuser([
  {
    id: String(tard2.id),
    ok: false,
    erreur: 'Error 2534022: This message is sent outside of allowed window',
  },
]);
ok('**sans le drapeau, le repli lit la signature de Meta dans le texte**',
  (await relireDossier(tard2.id))?.statut === 'echec_envoi');

/*
 * LE CONTRE-TEST, ET IL COMPTE AUTANT QUE LES DEUX PRÉCÉDENTS.
 *
 * Une expression trop gourmande — qui chercherait « 24 h » dans un texte
 * libre — classerait comme DÉFINITIVE une panne passagère qui mentionne la
 * durée en passant. Le dossier serait abandonné au premier échec alors qu'un
 * second essai l'aurait fait partir.
 */
const passager = await dossierEnFile('T3c', 1);
await accuser([
  {
    id: String(passager.id),
    ok: false,
    erreur: 'Le service a mis plus de 24 h a repondre, reessayez',
  },
]);
const dPassager = await relireDossier(passager.id);
ok('**une panne qui mentionne « 24 h » n’est PAS classée comme délai dépassé**',
  dPassager?.statut === 'a_envoyer_instagram', dPassager?.statut);
ok('elle garde donc ses trois essais', dPassager?.instagram?.essais === 1,
  String(dPassager?.instagram?.essais));

/* ================================================================== *
 *  UN ÉCHEC NE SE PERD PAS
 * ================================================================== */

section('Instagram — un échec reste visible dans le back-office');

const fileEchec = await appel('/admin/support/tickets?statut=echec_envoi', { token: jetonAdmin });
ok('le back-office sait filtrer sur « echec_envoi » -> 200', fileEchec.statut === 200,
  `statut ${fileEchec.statut}`);
const vuEchec = (fileEchec.json?.elements ?? []).find((t) => String(t._id) === String(idMsg));
ok('**le dossier abandonné y figure** — il n’est pas perdu, quelqu’un peut le reprendre',
  Boolean(vuEchec), `${fileEchec.json?.elements?.length ?? 0} dossier(s) en échec`);
ok('avec le motif de l’échec sous les yeux',
  /indisponible/.test(vuEchec?.instagram?.derniereErreur ?? ''),
  vuEchec?.instagram?.derniereErreur);
ok('et le texte qui n’a pas pu partir', vuEchec?.reponseExploitant === BROUILLON,
  (vuEchec?.reponseExploitant ?? '').slice(0, 45));

const fileEnAttente = await appel('/admin/support/tickets?statut=a_envoyer_instagram', {
  token: jetonAdmin,
});
ok('« a_envoyer_instagram » est filtrable aussi -> 200', fileEnAttente.statut === 200,
  `statut ${fileEnAttente.statut}`);
ok('et le dossier en attente de repost y figure',
  (fileEnAttente.json?.elements ?? []).some((t) => String(t._id) === String(passager.id)));

const statutInvente = await appel('/admin/support/tickets?statut=a_envoyer_tiktok', {
  token: jetonAdmin,
});
ok('**un statut inventé -> 400** — la liste reste fermée', statutInvente.statut === 400,
  `statut ${statutInvente.statut}`);

/* Remise en état : on délie la conversation et on vide la boîte de dépôt. */
await bdd.collection('users').updateOne(
  { pseudo: exploitant.pseudo },
  { $unset: { 'telegram.conversation': 1 } }
);
for (const f of mailsTest()) {
  try { unlinkSync(join(BOITE, f)); } catch { /* déjà parti */ }
}

/* ------------------------------ Fin ------------------------------ */

const supprimes = await purger();
await clientMongo.close();

console.log('\n============ SUPPORT AUTOMATISÉ — MODULE 15 ============');
const echecs = afficher();
console.log(`\n  (${supprimes} compte(s) de test supprimés, tickets compris)`);
process.exit(echecs > 0 ? 1 : 0);
