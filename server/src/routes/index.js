import { Router } from 'express';
import mongoose from 'mongoose';

import { serviceAutorise } from '../middlewares/service.middleware.js';
import { verifierSmtp } from '../services/mail.service.js';

import authRoutes from './auth.routes.js';
import userRoutes from './user.routes.js';
import adminRoutes from './admin.routes.js';
import postRoutes from './post.routes.js';
import commentRoutes from './comment.routes.js';
import storyRoutes from './story.routes.js';
import followRoutes from './follow.routes.js';
import stripeRoutes from './stripe.routes.js';
import subscriptionRoutes from './subscription.routes.js';
import geoRoutes from './geo.routes.js';
import eventRoutes from './event.routes.js';
import searchRoutes from './search.routes.js';
import messageRoutes from './message.routes.js';
import notificationRoutes from './notification.routes.js';
import supportRoutes from './support.routes.js';

const router = Router();

/**
 * Point de sante — GET /api/health
 *
 * Sert a trois choses :
 *  - verifier tout de suite qu'un deploiement est vivant,
 *  - donner a l'hebergeur (Render, Railway) une URL a sonder,
 *  - confirmer que la connexion Mongo est bien etablie et pas seulement
 *    que le processus Node tourne.
 */
router.get('/health', (req, res) => {
  const etatsMongo = ['deconnecte', 'connecte', 'connexion...', 'deconnexion...'];

  res.json({
    succes: true,
    message: 'API opérationnelle',
    horodatage: new Date().toISOString(),
    base: etatsMongo[mongoose.connection.readyState] || 'inconnu',
  });
});

/**
 * ===========================================================================
 *  SANTÉ DE L'ENVOI DE COURRIELS — GET /api/health/envoi
 * ===========================================================================
 *
 * Réservé à la surveillance. Protégé par la clé de service, donc par l'en-tête
 * `x-service-key` : sans elle, 401.
 *
 * POURQUOI CETTE ROUTE EXISTE.
 *
 * Le jeton Gmail expire, et jusqu'ici la panne se découvrait au moment où un
 * bouton échouait. Mesuré : **144 échecs en vingt-quatre heures** sans que
 * personne soit averti. Une sonde interrogeable permet de prévenir AVANT que
 * quelqu'un clique.
 *
 * TROIS DÉCISIONS, ET CHACUNE A SA RAISON :
 *
 *   1. ELLE REND 200 MÊME QUAND L'ENVOI EST EN PANNE, le verdict étant dans le
 *      corps. Un 503 confondrait deux choses différentes : « le contrôle a eu
 *      lieu et dit KO » et « le contrôle lui-même est injoignable ». Le second
 *      cas est une panne de serveur, pas une panne d'envoi, et il ne se soigne
 *      pas pareil.
 *
 *   2. LE MOTIF EST UN CODE COURT, JAMAIS LE MESSAGE BRUT. Le message de
 *      l'erreur peut porter des détails d'infrastructure ; un code suffit pour
 *      agir et ne peut rien divulguer.
 *
 *   3. LE RÉSULTAT EST GARDÉ SOIXANTE SECONDES. `verifierSmtp()` ouvre une
 *      vraie session authentifiée chez Google. Sans ce cache, qui détient la
 *      clé de service pourrait faire limiter le compte en interrogeant la
 *      sonde en boucle — une panne provoquée par l'outil censé la détecter.
 *
 * ELLE N'ENVOIE AUCUN COURRIEL : `verifierSmtp()` s'authentifie puis raccroche.
 */

/**
 * Traduit un message d'erreur en code court, sans rien en divulguer.
 *
 * EXPORTÉE POUR ÊTRE TESTÉE, comme `verdictEnvoi()` l'a été avant elle : c'est
 * une fonction pure, et la tester par la route exigerait de casser le jeton
 * pour chaque cas. Sept branches, sept assertions, aucun appel réseau.
 */
export function motifCourt(raison) {
  const r = String(raison ?? '');
  if (/aucune authentification/i.test(r)) return 'non_configure';
  if (/invalid_grant/i.test(r)) return 'jeton_expire';
  /*
   * LES DEUX MOTIFS PROPRES AU TRANSPORT PAR L'API, et ils se distinguent :
   *
   *   portee_insuffisante  le jeton s'échange très bien, mais il n'autorise
   *                        pas l'envoi. C'est la panne qu'une réduction de
   *                        portée mal conduite provoque — et elle ne ressemble
   *                        en rien à un jeton périmé, donc elle ne se soigne
   *                        pas pareil : il faut RÉAUTORISER, pas réémettre.
   *
   *   jeton_non_echange    Google a répondu sans rendre de jeton d'accès.
   */
  if (/portée insuffisante|portee insuffisante/i.test(r)) return 'portee_insuffisante';
  if (/aucun jeton d.accès obtenu|aucun jeton d.acces obtenu/i.test(r)) return 'jeton_non_echange';
  if (/535|BadCredentials|Username and Password not accepted/i.test(r)) return 'identifiants_refuses';
  if (/ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/i.test(r)) return 'reseau';
  if (/certificat|certificate|self[- ]signed/i.test(r)) return 'certificat';
  if (/internal_failure/i.test(r)) return 'google_indisponible';
  return 'autre';
}

const CACHE_MS = 60_000;
let dernierControle = null;

router.get('/health/envoi', serviceAutorise, async (req, res) => {
  const maintenant = Date.now();

  if (dernierControle && maintenant - dernierControle.quand < CACHE_MS) {
    return res.json({ ...dernierControle.reponse, cache: true });
  }

  const verdict = await verifierSmtp();
  const reponse = {
    envoi: verdict.ok ? 'OK' : 'KO',
    mode: verdict.mode,
    /*
     * LE TRANSPORT EST EXPOSÉ, ET IL LE FAUT POUR DEUX RAISONS.
     *
     *   1. SANS LUI, LA SURVEILLANCE NE SAIT PAS CE QUI A ÉTÉ MESURÉ. En mode
     *      `api`, cette sonde échange le jeton et lit les portées accordées ;
     *      en mode `smtp`, elle ouvre une session SMTP. Deux contrôles
     *      différents sous un même verdict « OK » — et celui qui lit doit
     *      savoir lequel a eu lieu.
     *
     *   2. IL REND LA BASCULE VÉRIFIABLE DE L'EXTÉRIEUR. Après avoir posé
     *      `MAIL_TRANSPORT=api` sur le serveur, c'est cette valeur qui dit si
     *      le service a bien relu sa configuration — un redémarrage oublié
     *      laisserait sinon croire la migration faite.
     *
     * Ce n'est pas un secret : le nom d'un canal technique n'apprend rien à
     * qui n'a pas déjà la clé de service.
     */
    transport: verdict.transport,
    horodatage: new Date(maintenant).toISOString(),
  };
  if (!verdict.ok) reponse.motif = motifCourt(verdict.raison);

  dernierControle = { quand: maintenant, reponse };
  return res.json({ ...reponse, cache: false });
});

/* -------------------------------------------------------------------
 *  Montage des sous-routeurs
 * ------------------------------------------------------------------- */

router.use('/auth', authRoutes); //      module 2
router.use('/users', userRoutes); //     module 4
router.use('/admin', adminRoutes); //    module 4
router.use('/posts', postRoutes); //     module 5
router.use('/comments', commentRoutes); //module 5
router.use('/stories', storyRoutes); //  module 5
router.use('/follows', followRoutes); //  module 6
router.use('/stripe', stripeRoutes); //   module 7 — configuration coach
router.use('/subscriptions', subscriptionRoutes); // module 7 — souscriptions
router.use('/geo', geoRoutes); //         module 8 — carte et proximité
router.use('/events', eventRoutes); //     module 9 — événements sportifs
router.use('/search', searchRoutes); //     module 10 — recherche
router.use('/messages', messageRoutes); //  module 11 — messagerie
router.use('/notifications', notificationRoutes); // module 12
router.use('/support', supportRoutes); //    module 15 — agents de support


export default router;
