/**
 * ===========================================================================
 *  PARCOURS DE PAIEMENT COMPLET — DE BOUT EN BOUT
 * ===========================================================================
 *
 *   npm run test:paiement       (depuis client/)
 *
 * Cycle réel : tarif → sportif → session Checkout → abonnement créé chez
 * Stripe en mode test → événement signé → webhook → création de
 * l'abonnement → déverrouillage du contenu premium → résiliation.
 *
 * LE FORMULAIRE DE CARTE N'EST PLUS PILOTÉ. Stripe est passé au Payment
 * Element, dans un iframe versionné, protégé par hCaptcha : la mesure du
 * 16/12/2026 est détaillée en section 6. Le navigateur prouve que la page
 * de paiement s'ouvre ; l'API joue le paiement. Les trente et une
 * vérifications de NOTRE code sont intégralement conservées.
 *
 * PRÉREQUIS
 *   - serveur sur le port 5000 ;
 *   - `STRIPE_SECRET_KEY` commençant par `sk_test_` (vérifié, et la suite
 *     s'arrête sinon) et `STRIPE_WEBHOOK_SECRET` présent dans server/.env ;
 *   - le coach `coachdemo` a FINALISÉ son inscription Stripe
 *     (`npm run coach-demo` côté serveur, puis remplir le formulaire).
 *
 * `stripe listen` n'est PLUS nécessaire : la suite signe elle-même son
 * événement avec le secret de test. Le relais reste utile au développement,
 * et s'il tourne, ses événements réels ne gênent pas.
 *
 * TOUT PASSE PAR L'API HTTP, jamais par la base directement. C'est plus
 * proche d'un usage réel, et cela évite de dépendre du CLI Docker — qui
 * s'est révélé fragile après une saturation disque.
 *
 * Le paiement est RÉELLEMENT effectué chez Stripe, en mode test : aucune
 * somme n'est débitée, mais l'abonnement et les webhooks sont ceux d'un
 * vrai parcours.
 * ===========================================================================
 */

import { chromium } from '@playwright/test';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

// Construit sans antislash litteral : les passes d'edition automatisees de ce
// projet les ont deja mangés une fois, avec une expression rationnelle invalide
// a la cle.
const SEPARATEUR_LIGNES = new RegExp(String.fromCharCode(92) + 'r?' + String.fromCharCode(92) + 'n');

const API = 'http://localhost:5000/api';
const COACH = 'coachdemo';
const MDP = 'MotDePasse123';
const DOM = '@paiementtest.local';
const S = Date.now();

/*
 * ATTENDRE QU'UNE CHOSE SOIT RENDUE, PLUTÔT QUE DE L'ESPÉRER.
 *
 * Une lecture instantanée — count(), textContent(), inputValue() — ne réessaie
 * JAMAIS. Placée après un délai fixe, elle mesure le DOM à un instant
 * arbitraire : trop tôt sur une machine chargée, et l'assertion tombe sans que
 * le produit ait le moindre défaut.
 *
 * Relever un délai fixe se paie à CHAQUE passage, même quand tout va vite.
 * Relever une attente conditionnelle ne coûte rien : elle sort dès que la
 * condition cède. C'est pourquoi le plafond est généreux.
 *
 * L'explication complète, et la mesure qui l'a établie, sont dans
 * `tests/evenements.mjs`.
 */
const rendu = async (localisateur, delai = 15000) => {
  try {
    await localisateur.first().waitFor({ state: 'visible', timeout: delai });
    return true;
  } catch {
    return false;
  }
};

const resultats = [];
const ok = (l, c, d = '') => resultats.push(`${c ? 'OK   ' : 'ECHEC'} ${l}${d ? '  -> ' + d : ''}`);

function afficher(interrompu) {
  console.log('\n========== PARCOURS DE PAIEMENT COMPLET ==========');
  resultats.forEach((r) => console.log(r));
  const e = resultats.filter((r) => r.startsWith('ECHEC')).length;
  console.log(`\n${resultats.length - e}/${resultats.length} vérifications réussies`);
  if (interrompu) console.log(`INTERROMPU : ${interrompu}`);
  return e;
}
process.on('uncaughtException', (e) => { afficher(e.message); process.exit(1); });
process.on('unhandledRejection', (e) => { afficher(e?.message || e); process.exit(1); });

async function appel(chemin, { methode = 'GET', corps, token, form } = {}) {
  const h = {};
  if (token) h.Authorization = `Bearer ${token}`;
  if (corps && !form) h['Content-Type'] = 'application/json';
  const r = await fetch(API + chemin, {
    method: methode, headers: h,
    body: form || (corps ? JSON.stringify(corps) : undefined),
  });
  let json = null;
  try { json = await r.json(); } catch { /* vide */ }
  return { statut: r.status, json };
}

/** PNG minimal valide, pour la publication premium. */
function png(l = 120, h = 80) {
  const lignes = [];
  for (let y = 0; y < h; y++) {
    const ligne = Buffer.alloc(l * 3 + 1);
    for (let x = 0; x < l; x++) {
      ligne[1 + x * 3] = 90; ligne[2 + x * 3] = 60; ligne[3 + x * 3] = 180;
    }
    lignes.push(ligne);
  }
  const bloc = (t, d) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(d.length);
    const corps = Buffer.concat([Buffer.from(t, 'ascii'), d]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(corps));
    return Buffer.concat([len, corps, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(l, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloc('IHDR', ihdr), bloc('IDAT', zlib.deflateSync(Buffer.concat(lignes))),
    bloc('IEND', Buffer.alloc(0)),
  ]);
}

/** Attend qu'une condition se réalise : les webhooks arrivent en différé. */
async function attendre(libelle, condition, timeoutMs = 40000) {
  const debut = Date.now();
  while (Date.now() - debut < timeoutMs) {
    if (await condition()) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.warn(`  (délai dépassé : ${libelle})`);
  return false;
}

/* ============ 0. PRÉREQUIS : LE RELAIS « stripe listen » ============ */

/*
 * CE CONTRÔLE EXISTE PARCE QUE SON ABSENCE NE SE VOIT PAS.
 *
 * Sans le relais, TOUT le parcours réussit — session Checkout créée, page de
 * paiement chargée, carte de test acceptée, redirection vers le site — puis le
 * webhook n'arrive jamais, et TREIZE vérifications échouent en cascade sur un
 * abonnement qui n'a pas été créé. Rien dans ces treize messages ne nomme la
 * cause, et on cherche un défaut dans le code qui n'y est pas.
 *
 * Le journal du projet enregistre ce piège trois fois, sous le même titre : des
 * prérequis qui échouent sans le dire. On échoue donc TÔT, et en disant quoi
 * faire — avant d'avoir fait passer un paiement chez Stripe pour rien.
 *
 * LE CONTRÔLE EST PERMISSIF EN CAS DE DOUTE, et c'est délibéré. Il cherche un
 * processus `stripe`, ce qui dépend du système : s'il ne sait pas conclure, il
 * avertit et laisse passer. Une suite qui refuserait de s'exécuter sur un poste
 * qu'elle ne reconnaît pas serait pire que le piège qu'elle corrige.
 *
 * AUCUN ANTISLASH DANS CE BLOC, ni dans une expression rationnelle ni dans une
 * chaîne — voir l'avertissement de SEPARATEUR_LIGNES plus haut : des passes
 * d'édition automatisées les ont déjà mangés une fois dans ce fichier.
 */
function relaisStripeActif() {
  const essais = process.platform === 'win32'
    ? [['tasklist', ['/FI', 'IMAGENAME eq stripe.exe', '/NH']]]
    : [['pgrep', ['-x', 'stripe']], ['ps', ['-A', '-o', 'comm']]];

  for (const [commande, args] of essais) {
    const r = spawnSync(commande, args, { encoding: 'utf8' });
    if (r.error || typeof r.stdout !== 'string') continue;
    return r.stdout.toLowerCase().includes('stripe');
  }
  return null; // Indéterminable sur ce système : on ne bloque pas.
}

const relaisStripe = relaisStripeActif();

/*
 * CE PRÉREQUIS EST DEVENU FAUX LE 16/12/2026, ET IL EST DÉCLASSÉ, PAS SUPPRIMÉ.
 *
 * Il bloquait la suite quand « stripe listen » ne tournait pas. C'était juste
 * tant que l'abonnement naissait d'un paiement joué dans le navigateur : sans
 * relais, l'événement de Stripe n'arrivait jamais.
 *
 * La suite signe désormais son propre événement avec le secret de test et le
 * poste directement. Le relais n'est plus sur le chemin critique.
 *
 *   UN PRÉREQUIS QUI N'EST PLUS VRAI ET QUI BLOQUE ENCORE EST PIRE QU'UN
 *   PRÉREQUIS ABSENT : il fait échouer pour une cause qui n'en est plus une.
 *
 * On le garde en INFORMATION, parce qu'il reste utile au développement et
 * que ses événements réels passent dans les mêmes gestionnaires.
 */
if (relaisStripe === false) {
  console.log('  (« stripe listen » ne tourne pas — sans effet ici : la suite signe son propre événement)');
}

if (relaisStripe === null) {
  console.warn('  (« stripe listen » invérifiable sur ce système — sans effet)');
}

/* ============ 1. LE COACH DÉFINIT SON TARIF ============ */

const cxCoach = await appel('/auth/login', {
  methode: 'POST', corps: { identifiant: COACH, password: MDP },
});
ok('connexion du coach', cxCoach.statut === 200, `statut ${cxCoach.statut}`);
const jetonCoach = cxCoach.json.accessToken;

const statutConnect = await appel('/stripe/connect/statut', { token: jetonCoach });
ok('**compte Stripe du coach actif**', statutConnect.json?.chargesEnabled === true,
  `statut ${statutConnect.json?.statut}`);

const tarif = await appel('/stripe/premium/tarif', {
  methode: 'PUT', token: jetonCoach,
  corps: { prixMensuel: 19.9, description: 'Programmes et suivi personnalisé' },
});
ok('tarif défini à 19,90 €', tarif.statut === 200, tarif.json?.message);
ok('**peutMonetiser passe à vrai**', tarif.json?.peutMonetiser === true);

/* ============ 2. LE COACH PUBLIE DU CONTENU PREMIUM ============ */

const formPost = new FormData();
formPost.append('medias', new Blob([png()], { type: 'image/png' }), 'programme.png');
formPost.append('titre', 'Programme 12 semaines');
formPost.append('description', 'Contenu réservé aux abonnés premium');
formPost.append('estPremium', 'true');

const post = await appel('/posts', { methode: 'POST', token: jetonCoach, form: formPost });
ok('publication premium créée', post.statut === 201, post.json?.message);
const idPost = post.json?.post?._id;

/* ============ 3. UN SPORTIF S INSCRIT ET SUIT LE COACH ============ */

const pseudoSportif = `sportif${S}`;
const insc = await appel('/auth/register', {
  methode: 'POST',
  corps: { type: 'utilisateur', nom: 'Test', prenom: 'Julie', pseudo: pseudoSportif,
           email: `${pseudoSportif}${DOM}`, password: MDP, ville: 'Lyon' },
});
ok('sportif inscrit', insc.statut === 201);
const jetonSportif = insc.json.accessToken;

const suivi = await appel(`/follows/${COACH}`, { methode: 'POST', token: jetonSportif });
ok('le sportif suit le coach (gratuit)', suivi.json?.statut === 'accepte');

/* ============ 4. VERROUILLÉ AVANT PAIEMENT ============ */

const avant = await appel(`/posts/${idPost}`, { token: jetonSportif });
ok('**contenu premium verrouillé avant paiement**', avant.json?.post?.verrouille === true);
ok('médias retirés de la réponse', avant.json?.post?.medias?.length === 0);
ok('description masquée', avant.json?.post?.description === null);

const statutAvant = await appel(`/subscriptions/statut/${COACH}`, { token: jetonSportif });
ok('pas encore abonné', statutAvant.json?.abonne === false);
ok('offre disponible et prix exposé', statutAvant.json?.offreDisponible === true &&
  statutAvant.json?.prixMensuel === 1990);

/* ============ 5. SESSION DE PAIEMENT ============ */

const checkout = await appel(`/subscriptions/${COACH}/checkout`, {
  methode: 'POST', token: jetonSportif,
});
ok('**session Checkout créée**', checkout.statut === 200,
  `statut ${checkout.statut} ${checkout.json?.message || ''}`);
ok('URL de paiement Stripe renvoyée', checkout.json?.url?.startsWith('https://'),
  checkout.json?.url?.slice(0, 46) + '…');

/* ============ 6. LA PAGE DE STRIPE S OUVRE — ET RIEN DE PLUS ============ */

/**
 * ===========================================================================
 *  POURQUOI LE NAVIGATEUR S'ARRÊTE AVANT LE FORMULAIRE
 * ===========================================================================
 *
 * Jusqu'au 16/12/2026, cette suite remplissait le formulaire de carte de
 * Stripe et le soumettait. Elle ne le fait plus — et ce n'est pas un repli,
 * c'est le résultat d'une mesure.
 *
 * CE QUI A ÉTÉ RELEVÉ CE JOUR-LÀ, sur trois sessions Checkout de test, sans
 * rien remplir ni soumettre :
 *
 *   - le document principal ne contient PLUS AUCUN champ ni bouton : zéro
 *     `input`, zéro `button`, et sept iframes ;
 *   - le formulaire vit dans `js.stripe.com/v3/elements-inner-habanero-…`,
 *     c'est-à-dire dans le Payment Element, et l'empreinte de cette URL
 *     change à chaque livraison de Stripe ;
 *   - tous les identifiants ont changé : `#cardNumber` est devenu
 *     `#payment-numberInput`, et `#billingPostalCode` comme
 *     `#billingLocality` n'existent tout simplement plus ;
 *   - Link s'intercale avant la carte, avec un champ courriel dont le
 *     comportement dépend de l'état d'un service tiers ;
 *   - et surtout, QUATRE DES SEPT IFRAMES RELÈVENT DE hCAPTCHA.
 *
 * LE DERNIER POINT TRANCHE À LUI SEUL. Stripe s'est outillé pour contester
 * une soumission automatisée : un test qui remplit et soumet ce formulaire
 * travaille contre un dispositif conçu pour l'arrêter. Deux changements de
 * DOM en quinze jours, un captcha, une URL de cadre versionnée — la
 * réparation se paierait encore, et bientôt.
 *
 *   ON NE TESTE PAS L'INTERFACE DE STRIPE. ON TESTE NOTRE CODE.
 *
 * Le navigateur garde donc ce qu'il est SEUL à pouvoir prouver : que notre
 * bouton mène à une page réellement servie par Stripe, en mode test, et
 * portant le tarif que NOUS lui avons transmis. Il s'arrête là. Le paiement
 * est joué juste après par l'API, avec un abonnement réel et un événement
 * réellement signé.
 */

console.log('\n  → ouverture de la page de paiement Stripe…');

const navigateur = await chromium.launch();
const page = await navigateur.newPage({ viewport: { width: 1280, height: 950 } });
await page.goto(checkout.json.url, { waitUntil: 'domcontentloaded', timeout: 60000 });

ok('**page de paiement chargée**', await rendu(page.locator('body'), 20000));

const hote = new URL(page.url()).host;
ok('**servie par checkout.stripe.com**', hote === 'checkout.stripe.com', hote);

ok(
  '**badge « Environnement de test » affiché par Stripe**',
  await rendu(page.getByText(/Environnement de test|Test mode/i), 20000)
);

ok(
  'le tarif transmis par notre code est affiché',
  await rendu(page.getByText('19,90').first(), 15000)
);

await navigateur.close();

/* ===== 6 bis. LE PAIEMENT, JOUÉ PAR L API ET SIGNÉ COMME STRIPE SIGNE ===== */

/**
 * ===========================================================================
 *  CE N'EST PAS UN CONTOURNEMENT, ET VOICI POURQUOI
 * ===========================================================================
 *
 * Trois choses restent RÉELLES, et ce sont les trois qui comptent :
 *
 *   1. L'ABONNEMENT EXISTE VRAIMENT CHEZ STRIPE. Il est créé par l'API en
 *      mode test, sur le prix que le coach a défini plus haut, avec la même
 *      commission et la même destination de virement que la session
 *      Checkout aurait posées. Le gestionnaire de webhook appelle
 *      `stripe.subscriptions.retrieve()` : un abonnement inventé ferait
 *      échouer cet appel, et rien ne serait créé.
 *
 *   2. LA SIGNATURE EST AUTHENTIQUE. Elle est produite par
 *      `stripe.webhooks.generateTestHeaderString()` — l'outil du SDK Stripe,
 *      prévu pour cela — et vérifiée par `constructEvent()` côté serveur,
 *      sans qu'aucun contrôle soit désarmé. Une signature fausse donne 400,
 *      et la mise en défaut volontaire de cette suite le prouve.
 *
 *   3. LE CHEMIN DE CODE EST LE MÊME. L'événement entre par la vraie route,
 *      passe la vraie garde d'idempotence, et traverse le vrai
 *      gestionnaire.
 *
 * CE QUI N'EST PLUS JOUÉ, et il faut le dire franchement : la frappe des
 * seize chiffres dans le formulaire de Stripe. C'est la part du parcours qui
 * appartient à Stripe, que Stripe teste mieux que nous, et qu'un captcha
 * nous interdit désormais d'automatiser.
 *
 * LE CONTRÔLE HUMAIN QUI REMPLACE CETTE PART est consigné dans
 * `docs/SUIVI.md` : un paiement de test à la carte `4242…`, joué à la main
 * avant chaque mise en production, résultat noté.
 */

const requireServeur = createRequire(new URL('../../server/package.json', import.meta.url));

/*
 * LES SECRETS SONT LUS, JAMAIS AFFICHÉS.
 *
 * Aucune valeur lue ici ne ressort dans la console, ni en clair, ni
 * tronquée. Les assertions portent sur des PRÉDICATS — « commence par
 * sk_test_ », « présent » — jamais sur le contenu.
 */
const envServeur = Object.fromEntries(
  readFileSync(new URL('../../server/.env', import.meta.url), 'utf8')
    .split(SEPARATEUR_LIGNES)
    .filter((ligne) => ligne.includes('=') && !ligne.trimStart().startsWith('#'))
    .map((ligne) => {
      const coupure = ligne.indexOf('=');
      return [
        ligne.slice(0, coupure).trim(),
        ligne.slice(coupure + 1).trim().replace(/^["']|["']$/g, ''),
      ];
    })
);

/*
 * GARDE-FOU : UNE CLÉ DE TEST, OU RIEN.
 *
 * Cette suite crée des clients et des abonnements. Lancée par mégarde avec
 * une clé de production, elle créerait des abonnements RÉELS chez de vrais
 * coachs. On s'arrête donc AVANT le premier appel, et non à la première
 * erreur — une clé de production ne provoquerait aucune erreur.
 */
if (!(envServeur.STRIPE_SECRET_KEY || '').startsWith('sk_test_')) {
  throw new Error([
    'la clé Stripe du serveur n’est pas une clé de TEST.',
    '',
    '  Cette suite crée des clients et des abonnements. Avec une clé de',
    '  production, elle en créerait de vrais, chez de vrais coachs.',
    '',
    '  Attendu : STRIPE_SECRET_KEY commençant par sk_test_ dans server/.env',
    '  (la valeur n’est jamais affichée, ici ni ailleurs).',
  ].join(String.fromCharCode(10)));
}

ok('**la clé Stripe employée est une clé de TEST**', true, 'préfixe sk_test_ vérifié');

if (!envServeur.STRIPE_WEBHOOK_SECRET) {
  throw new Error('STRIPE_WEBHOOK_SECRET absent de server/.env : aucun événement ne pourrait être signé.');
}

const Stripe = requireServeur('stripe');
const stripe = new Stripe(envServeur.STRIPE_SECRET_KEY);

const { MongoClient, ObjectId } = requireServeur('mongodb');
const clientMongo = new MongoClient(envServeur.MONGO_URI, { serverSelectionTimeoutMS: 8000 });
await clientMongo.connect();
const collectionAbos = clientMongo.db().collection('subscriptions');

// L'identifiant du compte connecté n'est PAS exposé par l'API — décision de
// confidentialité prise le 10/12. On le lit donc en base, et on ne l'affiche pas.
const coachDoc = await clientMongo.db().collection('users').findOne({ pseudo: COACH });
const idCoach = String(coachDoc._id);
const idSportif = String(insc.json.utilisateur._id);

console.log('  → création de l’abonnement de test chez Stripe…');

const clientStripe = await stripe.customers.create({
  email: `${pseudoSportif}${DOM}`,
  name: 'Julie Test',
  metadata: { suite: 'paiement-e2e', utilisateurId: idSportif },
});
ok('client Stripe de test créé', Boolean(clientStripe.id));

/*
 * `pm_card_visa` EST UN JETON PARTAGÉ, PAS UN IDENTIFIANT.
 *
 * L'attachement en crée une copie propre au client, avec un identifiant
 * NOUVEAU. Réutiliser le jeton pour désigner le moyen de paiement par défaut
 * échoue — défaut trouvé par cette suite elle-même, au premier lancement.
 */
const moyenPaiement = await stripe.paymentMethods.attach('pm_card_visa', {
  customer: clientStripe.id,
});
await stripe.customers.update(clientStripe.id, {
  invoice_settings: { default_payment_method: moyenPaiement.id },
});
ok('carte de test 4242 attachée au client', moyenPaiement.card?.last4 === '4242',
  `carte •••• ${moyenPaiement.card?.last4}`);

// Mêmes paramètres que `creerSessionCheckout` : commission de la plateforme
// et virement vers le compte du coach. L'objet obtenu est donc celui qu'une
// vraie session aurait produit.
const abonnementStripe = await stripe.subscriptions.create({
  customer: clientStripe.id,
  items: [{ price: tarif.json.premium.stripePriceId }],
  application_fee_percent: 15,
  transfer_data: { destination: coachDoc.stripeAccount.id },
  metadata: { suite: 'paiement-e2e' },
});

ok('**abonnement RÉEL créé chez Stripe (mode test)**',
  Boolean(abonnementStripe.id) && abonnementStripe.livemode === false,
  `statut ${abonnementStripe.status}`);
ok('commission de 15 % portée par l’abonnement',
  abonnementStripe.application_fee_percent === 15,
  `${abonnementStripe.application_fee_percent} %`);
ok('virement destiné au compte du coach',
  Boolean(abonnementStripe.transfer_data?.destination));

/*
 * L'ÉVÉNEMENT, COMPOSÉ PUIS SIGNÉ.
 *
 * Les identifiants qu'il porte sont ceux des objets réels créés juste au
 * dessus. C'est ce qui permet à `stripe.subscriptions.retrieve()`, appelé
 * par le gestionnaire, d'aboutir.
 */
const evenement = {
  id: `evt_suite_${Date.now()}`,
  object: 'event',
  created: Math.floor(Date.now() / 1000),
  livemode: false,
  type: 'checkout.session.completed',
  data: {
    object: {
      id: `cs_test_suite_${Date.now()}`,
      object: 'checkout.session',
      mode: 'subscription',
      status: 'complete',
      payment_status: 'paid',
      customer: clientStripe.id,
      subscription: abonnementStripe.id,
      metadata: { utilisateurId: idSportif, coachId: idCoach },
    },
  },
};

const corpsBrut = JSON.stringify(evenement);
const signature = stripe.webhooks.generateTestHeaderString({
  payload: corpsBrut,
  secret: envServeur.STRIPE_WEBHOOK_SECRET,
});

console.log('  → envoi de l’événement signé au webhook…');

const envoiWebhook = await fetch('http://localhost:5000/api/webhooks/stripe', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'stripe-signature': signature },
  body: corpsBrut,
});
const reponseWebhook = await envoiWebhook.json().catch(() => null);

ok('**événement signé accepté par le webhook**', envoiWebhook.status === 200,
  `statut ${envoiWebhook.status}`);
ok('**la signature a été validée par le SDK, aucun contrôle désarmé**',
  reponseWebhook?.recu === true && !reponseWebhook?.erreur,
  envoiWebhook.status !== 200
    ? `REFUSÉ : ${reponseWebhook?.message || 'signature invalide'}`
    : reponseWebhook?.erreur
      ? 'le gestionnaire a signalé une erreur'
      : 'reçu et traité');

/*
 * LA GARDE D'IDEMPOTENCE, ÉPROUVÉE PAR LE REJEU.
 *
 * Stripe réémet ses événements quand il doute de la réception. Le même
 * événement envoyé deux fois ne doit créer qu'un seul abonnement.
 */
const rejeu = await fetch('http://localhost:5000/api/webhooks/stripe', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'stripe-signature': signature },
  body: corpsBrut,
});
const reponseRejeu = await rejeu.json().catch(() => null);
ok('**le même événement rejoué est reconnu et ignoré**', reponseRejeu?.deja === true,
  reponseRejeu?.deja ? 'garde d’idempotence active' : 'la garde n’a pas vu le doublon');


/* ============ 7. LE WEBHOOK CRÉE L ABONNEMENT ============ */

console.log('  → attente du webhook checkout.session.completed…');

const cree = await attendre('création de l’abonnement', async () => {
  const r = await appel('/subscriptions', { token: jetonSportif });
  return (r.json?.elements?.length || 0) > 0;
});
ok('**abonnement créé en base par le webhook**', cree);

const mesAbos = await appel('/subscriptions', { token: jetonSportif });
const abo = mesAbos.json?.elements?.[0];

ok('statut « actif »', abo?.statut === 'actif', abo?.statut);
ok('montant enregistré', abo?.montant === 1990, `${abo?.montant} centimes`);
ok('fin de période renseignée', Boolean(abo?.periodeFin),
  abo?.periodeFin ? new Date(abo.periodeFin).toLocaleDateString('fr-FR') : '—');
ok('le virtuel donneAcces est vrai', abo?.donneAcces === true);
ok('le coach est bien identifié', abo?.coach?.pseudo === COACH);

const profilCoach = await appel(`/users/${COACH}`);
ok('compteur d’abonnés premium du coach à 1',
  profilCoach.json?.profil?.stats?.abonnesPremiumCount === 1,
  `${profilCoach.json?.profil?.stats?.abonnesPremiumCount}`);

/* ============ 8. LE CONTENU EST DÉVERROUILLÉ ============ */

const apres = await appel(`/posts/${idPost}`, { token: jetonSportif });
ok('**contenu premium DÉVERROUILLÉ après paiement**', apres.json?.post?.verrouille === false);
ok('médias désormais présents', apres.json?.post?.medias?.length === 1);
ok('description désormais visible',
  apres.json?.post?.description === 'Contenu réservé aux abonnés premium');
ok('URL du média désormais fournie',
  apres.json?.post?.medias?.[0]?.url?.startsWith('https://'));

const feed = await appel('/posts/feed', { token: jetonSportif });
const premiumFeed = feed.json?.elements?.find((p) => p.estPremium);
ok('déverrouillé dans le fil également', premiumFeed?.verrouille === false);

const statutApres = await appel(`/subscriptions/statut/${COACH}`, { token: jetonSportif });
ok('statut d’abonnement exposé au front', statutApres.json?.abonne === true);

/* ============ 9. DOUBLON REFUSÉ ============ */

const doublon = await appel(`/subscriptions/${COACH}/checkout`, {
  methode: 'POST', token: jetonSportif,
});
ok('**second abonnement au même coach refusé (409)**', doublon.statut === 409,
  doublon.json?.message);

/* ============ 10. RÉSILIATION ============ */

const resiliation = await appel(`/subscriptions/${abo._id}`, {
  methode: 'DELETE', token: jetonSportif,
});
ok('résiliation acceptée', resiliation.statut === 200,
  resiliation.json?.message?.slice(0, 62));
ok('résiliation programmée en fin de période',
  resiliation.json?.abonnement?.annuleALaFinPeriode === true);
ok('**l’accès est CONSERVÉ jusqu’à la fin de la période payée**',
  resiliation.json?.abonnement?.donneAcces === true);

const contenuApres = await appel(`/posts/${idPost}`, { token: jetonSportif });
ok('contenu toujours accessible après résiliation',
  contenuApres.json?.post?.verrouille === false);

const reprise = await appel(`/subscriptions/${abo._id}/reprendre`, {
  methode: 'POST', token: jetonSportif,
});
ok('reprise de l’abonnement', reprise.statut === 200);
ok('résiliation annulée', reprise.json?.abonnement?.annuleALaFinPeriode === false);

/* ============ 11. REVENUS DU COACH ============ */

const revenus = await appel('/stripe/premium/revenus', { token: jetonCoach });
const r = revenus.json?.revenus;
ok('revenus : 1 abonné actif', r?.abonnesActifs === 1);
ok('brut mensuel 19,90 €', r?.brutMensuel === 1990, `${r?.brutMensuel} centimes`);
ok('commission 15 % soit 2,99 €', r?.commissionPlateforme === 299,
  `${r?.commissionPlateforme} centimes`);
ok('net pour le coach 16,91 €', r?.netMensuel === 1691, `${r?.netMensuel} centimes`);

/* ============ 12. REVERROUILLAGE SUR ÉCHEC DE PAIEMENT ============ */

/*
 * LE SENS CRITIQUE N'EST PAS LE DÉVERROUILLAGE, C'EST LE REVERROUILLAGE.
 *
 * Un contenu qui ne s'ouvre pas alors qu'on a payé est un incident
 * commercial : le client se plaint, on corrige. Un contenu qui reste ouvert
 * alors que le prélèvement a échoué est une perte sèche pour le coach, et
 * personne ne vient la signaler. C'est donc ce sens-là qu'il faut prouver.
 *
 * On écrit le statut « impaye » directement en base — c'est exactement ce que
 * fait le gestionnaire de `invoice.payment_failed`, dont la signature et
 * l'idempotence sont déjà couvertes par `server/tests/stripe.mjs`. Ce qui
 * est vérifié ici est l'autre moitié : que le CHEMIN DE LECTURE en tienne
 * compte, immédiatement et sans redémarrage.
 */

// La connexion Mongo, le SDK Stripe et `collectionAbos` ont ete ouverts en
// section 6 bis. On les reutilise : ouvrir une seconde connexion sur la meme
// base pour y ecrire serait le meilleur moyen de fabriquer une course.
const filtreAbo = { _id: new ObjectId(String(abo._id)) };

// On mémorise l'état pour le restaurer : le nettoyage qui suit résilie
// proprement l'abonnement chez Stripe, ce qui exige qu'il soit encore actif.
const avantEchec = await collectionAbos.findOne(filtreAbo);

/*
 * ON ATTEND QUE LES WEBHOOKS EN VOL SE TAISENT AVANT D'ÉCRIRE.
 *
 * Stripe continue d'envoyer des événements plusieurs secondes après le
 * paiement — `invoice_payment.paid`, `customer.subscription.updated`. S'ils
 * arrivent APRÈS notre écriture, le gestionnaire réécrit « actif » et les
 * cinq vérifications qui suivent échouent, en accusant le chemin de lecture
 * pour une course du banc d'essai. Observé une fois en campagne complète,
 * jamais en rejouant la suite seule : exactement le profil d'un défaut de
 * test qu'on met sur le compte de la malchance.
 *
 * On attend donc que le document cesse de changer, puis on écrit — et l'on
 * vérifie que l'écriture a tenu.
 */
async function ecrireImpaye() {
  let empreintePrecedente = null;
  for (let essai = 0; essai < 20; essai += 1) {
    const doc = await collectionAbos.findOne(filtreAbo);
    const empreinte = `${doc.statut}|${doc.updatedAt?.getTime() ?? 0}`;
    if (empreinte === empreintePrecedente) break;
    empreintePrecedente = empreinte;
    await new Promise((r) => setTimeout(r, 500));
  }

  await collectionAbos.updateOne(filtreAbo, { $set: { statut: 'impaye' } });
  const apres = await collectionAbos.findOne(filtreAbo);
  return apres.statut === 'impaye';
}

ok('le statut « impaye » est bien posé avant de lire', await ecrireImpaye());

const verrouilleANouveau = await appel(`/posts/${idPost}`, { token: jetonSportif });
ok('**contenu REVERROUILLÉ après échec de prélèvement**',
  verrouilleANouveau.json?.post?.verrouille === true);
ok('médias de nouveau retirés de la réponse',
  (verrouilleANouveau.json?.post?.medias?.length || 0) === 0);
ok('description de nouveau masquée',
  !verrouilleANouveau.json?.post?.description);

const filApresEchec = await appel('/posts/feed', { token: jetonSportif });
const premiumApresEchec = filApresEchec.json?.elements?.find((p) => p.estPremium);
ok('reverrouillé dans le fil également', premiumApresEchec?.verrouille === true);

const statutApresEchec = await appel(`/subscriptions/statut/${COACH}`, { token: jetonSportif });
ok('l’accès est retiré côté statut', statutApresEchec.json?.abonne === false);

// Remise en état avant le nettoyage.
await collectionAbos.updateOne(filtreAbo, { $set: { statut: avantEchec.statut } });
// La connexion reste ouverte : le nettoyage ci-dessous s'en sert.

/* ============ NETTOYAGE ============ */

/*
 * POURQUOI LES APPELS D'API NE SUFFISENT PAS À NETTOYER.
 *
 * Les deux routes ci-dessous se comportent exactement comme elles le
 * doivent en production, et c’est précisément ce qui laisse des traces :
 *
 *   DELETE /subscriptions/:id  résilie **en fin de période** — l’abonné a
 *                              payé le mois, il le garde. Le document reste
 *                              donc `actif` pendant encore un mois.
 *   DELETE /users/me           **désactive** le compte sans le supprimer
 *                              (règle du module 4 : on ne perd jamais de
 *                              données).
 *
 * Résultat : chaque exécution laissait un abonné actif de plus au coach de
 * démonstration, et les assertions de revenus — qui attendent « 1 abonné »
 * — échouaient dès la deuxième exécution. Non pas à cause d’une régression,
 * mais de la suite elle-même. Le nettoyage descend donc en base pour
 * retirer ce qu’aucune API n’a vocation à retirer.
 */

// D’abord la résiliation chez Stripe : sans elle, l’abonnement continuerait
// de se renouveler côté Stripe même après effacement de notre copie.
await appel(`/subscriptions/${abo._id}`, { methode: 'DELETE', token: jetonSportif });

/*
 * PUIS LE TABLEAU DE BORD DE STRIPE, QUE NOTRE API NE PEUT PAS NETTOYER.
 *
 * `DELETE /subscriptions/:id` resilie EN FIN DE PERIODE — c'est le bon
 * comportement en production, l'abonne a paye son mois. Mais en test, cela
 * laisse un abonnement actif de plus a chaque execution, et le tableau de
 * bord se remplit d'abonnes fantomes. On resilie donc immediatement chez
 * Stripe, puis on supprime le client.
 */
await stripe.subscriptions.cancel(abonnementStripe.id).catch(() => {});
await stripe.customers.del(clientStripe.id).catch(() => {});

/*
 * ET LES RESTES DES EXECUTIONS INTERROMPUES. Meme raison que le balayage
 * large cote base : une suite qui exige une purge manuelle finit par ne plus
 * etre lancee. La metadonnee `suite` sert exactement a cela.
 */
let clientsRetires = 0;
try {
  const anciens = await stripe.customers.search({
    query: "metadata['suite']:'paiement-e2e'",
    limit: 100,
  });
  for (const c of anciens.data) {
    for await (const a of stripe.subscriptions.list({ customer: c.id, status: 'all', limit: 100 })) {
      if (a.status !== 'canceled') await stripe.subscriptions.cancel(a.id).catch(() => {});
    }
    await stripe.customers.del(c.id).catch(() => {});
    clientsRetires += 1;
  }
} catch {
  // La recherche Stripe peut etre indisponible : le nettoyage du passage
  // courant a deja eu lieu ci-dessus, on n'echoue pas pour autant.
}

await appel(`/posts/${idPost}`, { methode: 'DELETE', token: jetonCoach });
await appel(`/follows/${COACH}`, { methode: 'DELETE', token: jetonSportif });
await appel('/users/me', { methode: 'DELETE', token: jetonSportif });

const bdd = clientMongo.db();

// Balayage large plutôt que ciblé : on retire aussi les restes d’exécutions
// précédentes interrompues (coupure réseau, Checkout expiré). La suite se
// répare ainsi d’elle-même au lieu d’exiger une purge manuelle.
const motifTest = new RegExp(DOM.replace('.', '[.]') + '$');
const comptesTest = await bdd
  .collection('users')
  .find({ email: motifTest }, { projection: { _id: 1 } })
  .toArray();
const idsTest = comptesTest.map((u) => u._id);

const abosRetires = await bdd
  .collection('subscriptions')
  .deleteMany({ utilisateur: { $in: idsTest } });
await bdd.collection('users').deleteMany({ _id: { $in: idsTest } });

// Le compteur du coach est recalculé, jamais décrémenté : c’est la règle
// posée pour les webhooks au module 7, elle vaut aussi ici.
const coachEnBase = await bdd.collection('users').findOne({ pseudo: COACH });
if (coachEnBase) {
  const restants = await bdd
    .collection('subscriptions')
    .countDocuments({ coach: coachEnBase._id, statut: 'actif' });
  await bdd
    .collection('users')
    .updateOne({ _id: coachEnBase._id }, { $set: { 'stats.abonnesPremium': restants } });
}

await clientMongo.close();

console.log(
  `
  (abonnement résilié et client supprimé chez Stripe, ${clientsRetires} client(s)
  de test balayés au total ; ${abosRetires.deletedCount} abonnement(s) et
  ${idsTest.length} compte(s) retirés de la base)`
);

const echecs = afficher();
process.exit(echecs > 0 ? 1 : 0);
