import { body, param, query } from 'express-validator';

import { INTENTIONS, PARCOURS, STATUTS } from '../models/Ticket.js';

/**
 * ===========================================================================
 *  VALIDATION DES ROUTES DE SUPPORT
 * ===========================================================================
 *
 * CE QUI ARRIVE ICI VIENT D'UN AGENT, DONC D'UN MODÈLE DE LANGAGE.
 * C'est la différence avec les autres validateurs du projet, où la donnée
 * vient d'un formulaire. Un modèle peut inventer une valeur d'énumération
 * plausible — `intention: "facturation"` — sans la moindre mauvaise
 * intention. La liste fermée n'est donc pas une formalité : c'est le seul
 * endroit qui garantit que l'aiguillage du workflow reste vérifiable.
 * ===========================================================================
 */

/** Création d'un ticket par la zone utilisateur. */
export const reglesCreationTicket = [
  body('question')
    .exists().withMessage('La question est requise').bail()
    .isString().trim()
    .isLength({ min: 3, max: 2000 })
    .withMessage('La question doit contenir entre 3 et 2000 caractères'),

  body('origine').optional().isString().trim().isLength({ max: 120 }),

  body('intention')
    .optional()
    .isIn(INTENTIONS)
    .withMessage(`L'intention doit valoir : ${INTENTIONS.join(', ')}`),

  /*
   * LE PARCOURS ET L'OBJET SONT TOLÉRÉS À `null`, et ce n'est pas du laxisme.
   *
   * Le widget envoie les quatre champs à chaque appel, `parcours: null` et
   * `objet: null` compris quand aucun choix n'a été fait : une charge de forme
   * constante est plus simple à lire dans un journal que quatre formes
   * possibles. `optional()` seul écarte `undefined` mais pas `null`, et un
   * `null` tomberait alors sur `isIn` — un 400 pour la demande la plus
   * ordinaire de toutes, celle où la personne n'a rien choisi.
   *
   * CE VALIDATEUR NE DÉCIDE DE RIEN. Il borne la forme. C'est le service qui
   * tire les conséquences de « support », et lui seul : voir `escaladeForcee`.
   *
   * ET `escaladeForcee` N'EST PAS VALIDÉ ICI PARCE QU'IL N'EST PAS ACCEPTÉ.
   * Le service le calcule depuis `parcours`. L'admettre dans le corps
   * permettrait de réclamer la trace « la personne a demandé l'équipe » sans
   * avoir emprunté le parcours — une ligne fausse dans l'audit du back-office.
   */
  body('parcours')
    .optional({ values: 'null' })
    .isIn(PARCOURS)
    .withMessage(`Le parcours doit valoir : ${PARCOURS.join(', ')}`),

  body('objet')
    .optional({ values: 'null' })
    .isString().trim()
    .isLength({ max: 120 })
    .withMessage('L’objet ne peut dépasser 120 caractères'),

  body('reponse').optional().isString().trim().isLength({ max: 4000 }),

  /*
   * LE BROUILLON PROPOSÉ À L'EXPLOITANT, quand le dossier escalade.
   *
   * MÊMES BORNES QUE `reponse`, et ce n'est pas un hasard : les deux finissent
   * dans le même champ de 4000 signes du modèle, et c'est le même modèle de
   * langage qui les produit. Une borne plus large ferait échouer l'écriture en
   * base après que l'agent a payé sa rédaction.
   *
   * LE SERVICE DÉCIDE S'IL LE GARDE, pas ce validateur : il l'ignore sans clé
   * d'agent, et sur un dossier non escaladé. Valider ici ne vaut autorisation
   * de rien — c'est une borne de forme, pas un droit d'écriture.
   */
  body('brouillonReponse').optional().isString().trim().isLength({ max: 4000 }),

  /*
   * LES OUTILS SONT UNE TRACE, PAS UNE COMMANDE. On borne le tableau pour
   * qu'un agent en boucle ne puisse pas gonfler indéfiniment un document —
   * vingt appels suffisent largement à répondre à une question de support.
   */
  body('outils').optional().isArray({ max: 20 })
    .withMessage('Au plus 20 appels d’outil par ticket'),
  body('outils.*.outil').optional().isString().trim().isLength({ max: 80 }),
  body('outils.*.statut').optional().isInt({ min: 100, max: 599 }).toInt(),
  body('outils.*.dureeMs').optional().isInt({ min: 0, max: 600000 }).toInt(),

  body('motifEscalade').optional().isString().trim().isLength({ max: 300 }),
];

/** Lecture paginée. */
export const reglesListeTickets = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limite').optional().isInt({ min: 1, max: 50 }).toInt(),
];

export const reglesIdTicket = [
  param('id').isMongoId().withMessage('Identifiant de ticket invalide'),
];

/** File de l'exploitant, filtrable par statut. */
export const reglesFileTickets = [
  query('statut')
    .optional()
    .isIn([...STATUTS, 'tous'])
    .withMessage(`Le statut doit valoir : ${[...STATUTS, 'tous'].join(', ')}`),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limite').optional().isInt({ min: 1, max: 50 }).toInt(),

  /*
   * L'ORDRE DE TRI, EN LISTE FERMÉE.
   *
   * Deux valeurs, et le service les traduit lui-même en `{ createdAt: ±1 }` :
   * à aucun moment une chaîne venue de l'URL n'atteint un champ de tri. C'est
   * la même raison que la liste fermée des intentions en tête de ce fichier,
   * mais contre un risque différent — ici, un tri sur un champ non indexé
   * suffirait à faire ramper la file, et un tri sur un champ inexistant
   * rendrait un ordre arbitraire sans le dire.
   */
  query('ordre')
    .optional()
    .isIn(['recent', 'ancien'])
    .withMessage('L’ordre doit valoir « recent » ou « ancien »'),
];

/**
 * Instruction d'un dossier par un administrateur humain.
 *
 * LA DÉCISION EST OBLIGATOIRE, comme pour un refus de diplôme au module 4.
 * Clore un dossier sans motif laisserait l'utilisateur devant un statut sans
 * explication, et l'administration sans trace de son propre raisonnement.
 */
export const reglesDecisionTicket = [
  param('id').isMongoId().withMessage('Identifiant de ticket invalide'),

  body('decision')
    .exists().withMessage('La décision est requise').bail()
    .isString().trim()
    .isLength({ min: 3, max: 2000 })
    .withMessage('La décision doit contenir entre 3 et 2000 caractères'),

  body('statut')
    .optional()
    .isIn(['clos', 'resolu'])
    .withMessage('Le statut doit valoir « clos » ou « resolu »'),
];

/**
 * Marquage des tickets annoncés, par le service.
 *
 * On borne la taille du lot : un appel qui marquerait mille tickets d'un coup
 * signalerait une boucle défectueuse plutôt qu'un usage normal.
 */
export const reglesMarquageNotifies = [
  body('ids')
    .exists().withMessage('La liste d’identifiants est requise').bail()
    .isArray({ min: 1, max: 50 })
    .withMessage('Entre 1 et 50 identifiants'),
  body('ids.*').isMongoId().withMessage('Identifiant de ticket invalide'),
];

/** Relève par le service : on borne ce qu'un passage peut ramener. */
export const reglesReleve = [
  query('limite').optional().isInt({ min: 1, max: 50 }).toInt(),
];

/**
 * Recherche dans la base de connaissances. La question vient d'un agent qui
 * reformule celle de l'utilisateur : bornée, pour qu'un texte collé entier ne
 * devienne pas une recherche sur cinq cents mots.
 */
export const reglesRechercheFiches = [
  query('q')
    .exists().withMessage('La question est requise').bail()
    .isString().trim()
    .isLength({ min: 2, max: 500 })
    .withMessage('La question doit contenir entre 2 et 500 caractères'),
  query('limite').optional().isInt({ min: 1, max: 10 }).toInt(),
];

/** Identifiant de fiche : le nom de son fichier, rien qui ressemble à un chemin. */
export const reglesSlugFiche = [
  param('slug')
    .isLength({ max: 80 })
    .matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .withMessage('Identifiant de fiche invalide'),
];

/* ------------------------------------------------------------------ *
 *  RATTACHEMENT TELEGRAM
 * ------------------------------------------------------------------ */

/*
 * UNE CONVERSATION PRIVÉE, ET SEULEMENT ELLE.
 *
 * Telegram numérote les conversations privées en POSITIF (c'est l'identifiant
 * de la personne) et les groupes en NÉGATIF. Refuser le signe moins ici, c'est
 * refuser qu'un groupe soit jamais rattaché à un compte — ce qui exposerait
 * les données de ce compte à tous ses membres. Le workflow le vérifie aussi ;
 * l'API ne compte pas sur lui.
 *
 * L'identifiant arrive en nombre dans un corps JSON, en texte dans une URL :
 * on le ramène à une chaîne, la seule forme stockée (voir le modèle User).
 */
const conversationPrivee = (champ) =>
  champ
    .exists().withMessage('La conversation est requise').bail()
    .customSanitizer((v) => String(v).trim())
    .matches(/^[1-9]\d{0,19}$/)
    .withMessage('Seule une conversation privée peut être rattachée');

export const reglesLierTelegram = [
  body('code')
    .exists().withMessage('Le code est requis').bail()
    .isString().isLength({ min: 8, max: 12 })
    .withMessage('Code invalide ou expiré'),
  conversationPrivee(body('conversation')),
];

export const reglesDelierTelegram = [conversationPrivee(body('conversation'))];

export const reglesCompteTelegram = [conversationPrivee(query('conversation'))];

/* ------------------------------------------------------------------ *
 *  RÉPONDRE À LA PERSONNE
 * ------------------------------------------------------------------ */

/**
 * La référence courte d'un dossier : huit signes hexadécimaux, les derniers de
 * son identifiant. Bornée ici pour qu'une valeur fantaisiste n'atteigne jamais
 * la base.
 */
const referenceDossier = param('reference')
  .exists().withMessage('La référence est requise').bail()
  .customSanitizer((v) => String(v).trim().toLowerCase())
  .matches(/^[0-9a-f]{8}$/)
  .withMessage('Référence invalide');

/**
 * Le texte d'un brouillon, quel que soit le champ qui le porte.
 *
 * DIX SIGNES AU MINIMUM : « ok » n'est pas une réponse, et une validation
 * accidentelle sur un message vide partirait chez un utilisateur.
 *
 * PARAMÉTRÉE PAR LE CHAMP, comme `conversationPrivee` plus haut, parce que
 * trois points d'entrée déposent un brouillon sous deux noms différents —
 * `texte` depuis Telegram et le back-office, `brouillon` depuis le courriel.
 * Une borne recopiée aurait fini par diverger de l'une des trois.
 */
const BROUILLON_MIN = 10;
const BROUILLON_MAX = 4000;
const MESSAGE_BROUILLON = `Le brouillon doit contenir entre ${BROUILLON_MIN} et ${BROUILLON_MAX} caractères`;

const texteBrouillon = (champ) =>
  champ
    .exists().withMessage('Le texte est requis').bail()
    .isString().trim()
    .isLength({ min: BROUILLON_MIN, max: BROUILLON_MAX })
    .withMessage(MESSAGE_BROUILLON);

/**
 * LE MÊME TEXTE QUAND IL EST FACULTATIF — ET SANS LE MINIMUM, DÉLIBÉRÉMENT.
 *
 * Le minimum de dix signes garde la VALIDATION, pas le DÉPÔT. Il existe pour
 * qu'un humain ne parte pas chez un utilisateur avec « ok » : il a donc sa
 * place sur les routes où l'on valide un brouillon, et nulle part ailleurs.
 *
 * L'IMPOSER AU DÉPÔT COÛTERAIT LA DEMANDE ELLE-MÊME. Le dépôt Instagram arrive
 * avec un brouillon d'agent qui n'est qu'une commodité : si le modèle rend
 * trois mots, ou rien, refuser l'appel en 400 jetterait le commentaire de la
 * personne avec le brouillon raté. Le dépôt ne borne donc que le HAUT — contre
 * une charge démesurée — et laisse le service décider qu'un texte trop court
 * vaut « pas de brouillon » : l'exploitant le rédigera depuis Telegram, ce qui
 * est exactement le parcours d'escalade existant.
 */
const brouillonFacultatif = (champ) =>
  champ
    .optional({ values: 'falsy' })
    .isString().trim()
    .isLength({ max: BROUILLON_MAX })
    .withMessage(`Le brouillon ne peut dépasser ${BROUILLON_MAX} caractères`);

/*
 * LA CONSIGNE EST FACULTATIVE, et doit le rester : un premier brouillon
 * n’en a pas, et l’exiger casserait le chemin nominal. Elle ne sert qu’à
 * l’historique des corrections, jamais au texte produit.
 */
export const reglesConsigneBrouillon = body('consigne')
  .optional()
  .isString()
  .trim()
  .isLength({ max: 2000 });

export const reglesDossierService = [referenceDossier, conversationPrivee(query('conversation'))];

export const reglesBrouillonService = [
  referenceDossier,
  conversationPrivee(body('conversation')),
  texteBrouillon(body('texte')),
];

export const reglesEnvoiService = [referenceDossier, conversationPrivee(body('conversation'))];

export const reglesBrouillonAdmin = [
  param('id').isMongoId().withMessage('Identifiant de ticket invalide'),
  texteBrouillon(body('texte')),
];

/**
 * Dépôt d'une demande arrivée par COURRIEL, brouillon compris.
 *
 * PAS DE `conversation` ICI, et c'est délibéré : les autres routes de service
 * l'exigent parce qu'un administrateur agit depuis Telegram. Ici, personne
 * n'agit — l'assistant dépose, et la validation viendra plus tard, d'un humain.
 *
 * L'ADRESSE EST LA SEULE IDENTITÉ DE CETTE PERSONNE, puisqu'elle n'a pas
 * forcément de compte : c'est à elle que partira la réponse. Une adresse mal
 * formée produirait un dossier impossible à clore — brouillon relu, validé,
 * puis envoi en échec. On la refuse à l'entrée plutôt qu'au bout.
 */
export const reglesCourrielService = [
  body('expediteur')
    .exists().withMessage('L’adresse de l’expéditeur est requise').bail()
    .isString().trim()
    .customSanitizer((v) => String(v).toLowerCase())
    .isEmail().withMessage('Adresse d’expéditeur invalide')
    .isLength({ max: 254 }).withMessage('Adresse d’expéditeur trop longue'),

  body('sujet').optional().isString().trim().isLength({ max: 120 }),

  /*
   * L'IDENTIFIANT DU MESSAGE GMAIL — LA CLÉ D'IDEMPOTENCE.
   *
   * OPTIONNEL, ET DÉLIBÉRÉMENT. Un dépôt sans identifiant reste accepté : il
   * crée simplement un dossier sans protection contre le doublon, ce qui est le
   * comportement d'avant le 26 octobre. Le rendre obligatoire ferait échouer
   * tout appelant qui ne l'envoie pas encore — et ferait perdre la demande d'une
   * personne pour une raison purement technique.
   *
   * BORNÉ À 200 SIGNES, comme le champ du modèle. Gmail en rend une vingtaine
   * en hexadécimal ; la marge couvre un éventuel changement de format sans
   * laisser passer une valeur arbitrairement longue dans un champ indexé.
   */
  body('messageId').optional().isString().trim().isLength({ max: 200 }),

  body('question')
    .exists().withMessage('La question est requise').bail()
    .isString().trim()
    .isLength({ min: 3, max: 2000 })
    .withMessage('La question doit contenir entre 3 et 2000 caractères'),

  texteBrouillon(body('brouillon')),
];

/* ------------------------------------------------------------------ *
 *  CANAL INSTAGRAM
 * ------------------------------------------------------------------ */

/*
 * CE QUI DISTINGUE INSTAGRAM DU COURRIEL, DU POINT DE VUE DE LA VALIDATION.
 *
 * Le courriel n'a qu'une identité : l'adresse. Instagram en a DEUX FORMES, et
 * elles ne se ressemblent pas. Un commentaire se répond en citant le
 * COMMENTAIRE ; un message privé se répond en écrivant à la PERSONNE. L'une
 * des deux est obligatoire, selon `type`, et jamais les deux — d'où les règles
 * conditionnelles ci-dessous plutôt qu'un lot de champs tous facultatifs.
 *
 * TOUS FACULTATIFS AURAIT ÉTÉ LE PIÈGE : un dépôt sans aucun identifiant
 * aurait été accepté, puis mis en file, puis refusé par Meta au moment de
 * l'envoi — c'est-à-dire après que l'exploitant a rédigé et validé sa réponse.
 * On refuse à l'entrée ce qui ne pourra pas partir à la sortie.
 */

/**
 * LES IDENTIFIANTS META NE SE VALIDENT PAS TOUS DE LA MÊME FAÇON, et c'est la
 * première chose à savoir ici.
 *
 * UN IDENTIFIANT DE COMMENTAIRE ET UN IGSID SONT NUMÉRIQUES — dix-sept ou
 * dix-huit chiffres. On les refuse dès qu'ils portent autre chose.
 *
 * UN `mid` DE MESSAGE PRIVÉ NE L'EST PAS : c'est une chaîne encodée, longue,
 * qui mêle lettres, chiffres et signes de l'alphabet base64. Lui appliquer la
 * règle numérique aurait refusé tous les messages privés — et le canal aurait
 * marché pour les commentaires seuls, ce qui est la panne la plus coûteuse à
 * comprendre : à moitié silencieuse.
 */
const identifiantNumerique = (champ, nom) =>
  champ
    .customSanitizer((v) => String(v ?? '').trim())
    .matches(/^\d{1,32}$/)
    .withMessage(`${nom} doit être numérique`);

const identifiantOpaque = (champ, nom) =>
  champ
    .isString().trim()
    .matches(/^[A-Za-z0-9_=+/-]{6,200}$/)
    .withMessage(`${nom} est invalide`);

/**
 * Dépôt d'une demande arrivée par INSTAGRAM. Appelé par n8n, clé de service.
 *
 * PAS DE `conversation` ICI, pour la même raison que le courriel : personne
 * n'agit encore. L'assistant dépose, un humain validera plus tard.
 */
export const reglesInstagramService = [
  /*
   * `type` EST VALIDÉ EN PREMIER, ET CE N'EST PAS UN HASARD : les règles qui
   * suivent se conditionnent à sa valeur. express-validator exécute les
   * maillons dans l'ordre du tableau et réécrit la valeur assainie dans la
   * requête ; `trim` doit donc avoir eu lieu avant que les `.if` ne la lisent,
   * sinon un « commentaire » avec une espace ne déclencherait aucune branche
   * et le dépôt passerait sans aucun identifiant.
   */
  body('type')
    .exists().withMessage('Le type est requis').bail()
    .isString().trim()
    .isIn(['commentaire', 'message'])
    .withMessage('Le type doit valoir « commentaire » ou « message »'),

  identifiantNumerique(
    body('idCommentaire')
      .if(body('type').equals('commentaire'))
      .exists().withMessage('L’identifiant du commentaire est requis').bail(),
    'L’identifiant du commentaire'
  ),

  identifiantOpaque(
    body('idMessage')
      .if(body('type').equals('message'))
      .exists().withMessage('L’identifiant du message est requis').bail(),
    'L’identifiant du message'
  ),

  /*
   * L'IGSID EST L'ADRESSE DE RÉPONSE D'UN MESSAGE PRIVÉ : sans lui, la réponse
   * validée n'a nulle part où aller. Obligatoire pour un message, accepté mais
   * facultatif pour un commentaire, où il n'est qu'une indication d'auteur.
   */
  identifiantNumerique(
    body('idExpediteur')
      .if(body('type').equals('message'))
      .exists().withMessage('L’identifiant de l’expéditeur est requis').bail(),
    'L’identifiant de l’expéditeur'
  ),
  identifiantNumerique(
    body('idExpediteur').if(body('type').equals('commentaire')).optional({ values: 'falsy' }),
    'L’identifiant de l’expéditeur'
  ),

  /*
   * LA DATE DE RÉCEPTION EST OBLIGATOIRE POUR UN MESSAGE PRIVÉ, parce que Meta
   * n'autorise la réponse que dans les vingt-quatre heures qui suivent. Sans
   * elle, l'API ne peut ni afficher « à répondre avant … » dans l'annonce
   * Telegram, ni comprendre un refus d'envoi. Facultative pour un commentaire :
   * une réponse publique n'a pas cette fenêtre.
   */
  body('recuLe')
    .if(body('type').equals('message'))
    .exists().withMessage('La date de réception est requise').bail()
    .isISO8601().withMessage('Date de réception invalide')
    .toDate(),
  body('recuLe')
    .if(body('type').equals('commentaire'))
    .optional({ values: 'falsy' })
    .isISO8601().withMessage('Date de réception invalide')
    .toDate(),

  /*
   * LE PSEUDO EST CE QUE L'EXPLOITANT VERRA DANS TELEGRAM, à la place d'une
   * adresse mail. Instagram le compose de lettres, chiffres, points et tirets
   * bas, trente signes au plus. L'arobase est retirée plutôt que refusée : les
   * deux formes circulent, et un dépôt n'a pas à échouer sur une convention
   * d'écriture.
   */
  body('pseudo')
    .optional({ values: 'falsy' })
    .customSanitizer((v) => String(v ?? '').trim().replace(/^@+/, ''))
    .matches(/^[A-Za-z0-9._]{1,30}$/)
    .withMessage('Pseudo Instagram invalide'),

  /*
   * LE LIEN DE LA PUBLICATION EST UN CONFORT DE RELECTURE, jamais une donnée
   * dont dépend l'envoi. On exige quand même https : un lien en http dans un
   * message Telegram serait un lien qu'on invite l'exploitant à suivre.
   */
  body('lienPublication')
    .optional({ values: 'falsy' })
    .isString().trim()
    .isLength({ max: 300 })
    .isURL({ protocols: ['https'], require_protocol: true })
    .withMessage('Lien de publication invalide'),

  body('question')
    .exists().withMessage('La question est requise').bail()
    .isString().trim()
    .isLength({ min: 3, max: 2000 })
    .withMessage('La question doit contenir entre 3 et 2000 caractères'),

  body('motifEscalade').optional({ values: 'falsy' }).isString().trim().isLength({ max: 300 }),

  brouillonFacultatif(body('brouillon')),
];

/**
 * La file des réponses à poster. Vingt au plus, comme le demande le plan : au
 * delà, c'est une boucle de n8n qui tourne, pas un usage normal.
 */
export const reglesInstagramAEnvoyer = [
  query('limite').optional().isInt({ min: 1, max: 20 }).toInt(),
];

/**
 * Les accusés d'envoi renvoyés par n8n.
 *
 * LE LOT EST BORNÉ À VINGT, exactement la limite de la file ci-dessus : un
 * accusé ne peut pas porter sur plus de dossiers qu'un passage n'en distribue.
 *
 * `ok` EXIGE UN VRAI BOOLÉEN, pas une valeur qui y ressemble. Un `"false"`
 * texte, ou un `0`, serait lu comme vrai par un `if` ordinaire et clorait un
 * dossier dont la réponse n'est jamais partie — la panne exacte que le champ
 * `reponseCanal` du modèle existe pour empêcher.
 */
export const reglesInstagramEnvoyes = [
  body('envois')
    .exists().withMessage('La liste des envois est requise').bail()
    .isArray({ min: 1, max: 20 })
    .withMessage('Entre 1 et 20 accusés'),

  body('envois.*.id').isMongoId().withMessage('Identifiant de ticket invalide'),

  body('envois.*.ok')
    .exists().withMessage('L’issue de l’envoi est requise').bail()
    .isBoolean({ strict: true })
    .withMessage('L’issue de l’envoi doit être un booléen')
    .toBoolean(),

  body('envois.*.erreur')
    .optional({ values: 'falsy' })
    .isString().trim()
    .isLength({ max: 300 }),

  /*
   * LE DRAPEAU DE LA FENÊTRE DE VINGT-QUATRE HEURES, ET POURQUOI IL EST EXPLICITE.
   *
   * Un délai dépassé ne se réessaie pas : trois tentatives de plus échoueront
   * de la même façon, et le dossier n'en sortira pas plus clos. Il faut donc le
   * distinguer d'une panne passagère.
   *
   * LE DEVINER DANS LE TEXTE DE L'ERREUR SERAIT FRAGILE : la formulation de
   * Meta peut changer, et elle est traduite. n8n, qui lit le code d'erreur,
   * peut le dire sans ambiguïté. Le service garde une lecture du texte en
   * dernier recours, mais ce drapeau est le chemin sûr.
   */
  body('envois.*.fenetreDepassee')
    .optional()
    .isBoolean({ strict: true })
    .withMessage('Le drapeau de fenêtre dépassée doit être un booléen')
    .toBoolean(),
];
