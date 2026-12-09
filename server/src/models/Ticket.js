import { Schema, model } from 'mongoose';

/**
 * ===========================================================================
 *  TICKET DE SUPPORT — le journal de l'agent
 * ===========================================================================
 *
 * POURQUOI UNE COLLECTION À PART, ET NON UN `Signalement`.
 * Les deux ont un cycle de vie et un statut, et la ressemblance s'arrête là.
 * Un signalement vise UN AUTRE COMPTE et relève de la modération : il porte
 * une cible, et la personne signalée ne doit jamais savoir qui l'a signalée.
 * Un ticket ne vise personne — c'est une question sur son propre usage du
 * produit, et son auteur doit au contraire pouvoir le relire.
 *
 * Les confondre obligerait à laisser vide le champ `cible` sur la moitié des
 * documents, et à faire cohabiter deux règles de visibilité opposées dans la
 * même collection.
 *
 * POURQUOI CE JOURNAL EXISTE.
 * Un agent qui répond sans laisser de trace est une boîte noire. On doit
 * pouvoir répondre à trois questions, des semaines plus tard : qu'a-t-on
 * demandé, qu'a consulté l'agent pour répondre, et qu'a-t-il répondu. Sans
 * ces réponses, on ne peut ni corriger une erreur, ni prouver qu'il n'y en a
 * pas eu.
 *
 * C'EST AUSSI LA BOÎTE AUX LETTRES ENTRE LES DEUX ZONES DE CONFIANCE. La zone
 * utilisateur — joignable depuis le widget — n'écrit que des tickets. La zone
 * exploitant les relève. Aucun agent n'appelle directement un autre agent :
 * le lien est asynchrone, et il ne passe que par cette collection.
 * ===========================================================================
 */

/**
 * INTENTIONS FERMÉES, ET NON UN CHAMP LIBRE.
 *
 * C'est l'aiguillage du workflow, pas une étiquette décorative : la valeur
 * décide de ce qui se passe ensuite. Une liste bornée la rend vérifiable —
 * un test peut affirmer qu'une demande de remboursement part bien en
 * escalade, ce qu'une phrase libre ne permettrait pas.
 */
export const INTENTIONS = [
  'usage', //       « comment publier une story ? » — base de connaissances seule
  'contextuel', //  « pourquoi ce contenu est-il verrouillé ? » — outils en lecture
  'decision', //    « je veux être remboursé » — escalade humaine obligatoire
  'hors_sujet', //  ce qui ne concerne pas le produit
];

/**
 * PAR OÙ LA DEMANDE EST ARRIVÉE — liste fermée, et nommée.
 *
 * `widget`    tapée dans l'application, derrière un jeton : l'auteur est un
 *             compte connu.
 * `courriel`  écrite à la boîte de support, par quelqu'un qui n'a peut-être
 *             aucun compte.
 * `instagram` commentaire ou message privé du compte @coachconnect_officiel,
 *             relevé par n8n. Pas de compte non plus, et pas même une
 *             adresse : la réponse repart par Instagram, pas par courriel.
 */
export const CANAUX = ['widget', 'courriel', 'instagram'];

/**
 * LES CANAUX QUI N'ONT AUCUN COMPTE DERRIÈRE EUX.
 *
 * `auteur` et `roleAuteur` se déduisent d'un jeton ; ces canaux-là arrivent
 * derrière la clé de SERVICE, sans utilisateur. Exiger un compte fermerait la
 * porte à ces demandes, ou obligerait à en inventer un.
 *
 * POURQUOI UNE LISTE PLUTÔT QUE DEUX COMPARAISONS. Les deux `required`
 * ci-dessous testaient `this.canal !== 'courriel'`. Ajouter un canal
 * imposerait d'y écrire une seconde négation, dans deux endroits distincts —
 * et d'y penser les deux fois. Le quatrième canal n'aura qu'une entrée à
 * ajouter ici.
 */
export const CANAUX_SANS_COMPTE = ['courriel', 'instagram'];

/** Le ticket est ouvert, tranché par l'agent, ou remonté à un humain. */
export const STATUTS = [
  'ouvert',
  'resolu',
  'escalade',
  'clos',

  /*
   * LES DEUX STATUTS DE LA FILE INSTAGRAM, ET POURQUOI `clos` NE SUFFIT PAS.
   *
   * Sur le courriel, valider ET envoyer sont le même instant : `envoyerReponse`
   * passe le dossier à `clos` parce que le message est parti. Sur Instagram, le
   * serveur ne détient aucun jeton Meta — il DÉPOSE le texte validé, et c'est
   * n8n qui l'envoie. Entre les deux, le dossier est dans un état qui n'existait
   * pas : relu par un humain, et pas encore parti.
   *
   *   `a_envoyer_instagram`  validé, en attente de n8n. C'est la file que
   *                          `/service/instagram/a-envoyer` sert.
   *   `echec_envoi`          n8n a renoncé — trois refus, ou la fenêtre de
   *                          24 h de Meta dépassée.
   *
   * LE CONFONDRE AVEC `clos` AURAIT ANNONCÉ UN ENVOI QUI N'A PAS EU LIEU, ce
   * que ce modèle refuse déjà ailleurs — voir `reponseCanal`.
   *
   * ET LES DEUX SONT FILTRABLES AU BACK-OFFICE SANS RIEN DE PLUS :
   * `reglesFileTickets` valide sur `[...STATUTS, 'tous']`, donc un dossier en
   * échec reste consultable au lieu de disparaître de l'écran.
   */
  'a_envoyer_instagram',
  'echec_envoi',
];

/**
 * LE PARCOURS CHOISI DANS LE WIDGET — une indication, pas une vérité.
 *
 * La personne clique « Contacter le support client » ou « Question
 * d'utilisation », ou ne clique sur rien. C'est elle qui remplit ce champ :
 * il dit ce qu'elle a demandé, jamais ce qui est vrai de sa demande. Le
 * classement de l'intention reste au classifieur, qui lit le CONTENU.
 *
 * LISTE FERMÉE, ET POUR UNE RAISON PRÉCISE. « support » déclenche une escalade
 * forcée (voir `escaladeForcee`). Un champ libre laisserait un appelant
 * inventer une valeur, et le jour où une troisième voie s'ajoutera, l'enum
 * fera échouer l'écriture au lieu de l'accepter en silence.
 *
 * ABSENT N'EST PAS UNE FAUTE : aucun choix n'a jamais été obligatoire dans le
 * widget. Pas de `default` donc — « rien choisi » et « a choisi usage » sont
 * deux faits différents, et les confondre fausserait les statistiques.
 */
export const PARCOURS = ['support', 'usage'];

/**
 * Trace d'un outil appelé par l'agent pendant sa réponse.
 *
 * ON ENREGISTRE L'APPEL, JAMAIS SA RÉPONSE. Le contenu renvoyé par
 * `/users/me` ou `/stripe/premium/revenus` est une donnée personnelle : la
 * recopier ici la dupliquerait hors de son modèle d'origine, et hors des
 * quatre vues de sérialisation qui la protègent. Savoir QUE l'agent a
 * consulté le statut du diplôme suffit à l'audit ; savoir CE QU'IL A LU
 * créerait une seconde source de vérité à protéger.
 */
const appelOutilSchema = new Schema(
  {
    outil: { type: String, required: true, trim: true, maxlength: 80 },
    statut: { type: Number }, // code HTTP rendu par l'API
    dureeMs: { type: Number, min: 0 },
  },
  { _id: false }
);

/**
 * ===========================================================================
 *  CE QUI VIENT D'INSTAGRAM — et le serveur n'y détient aucun jeton
 * ===========================================================================
 *
 * DEUX FORMES, UN SEUL CANAL. Un commentaire est public et se répond sous la
 * publication ; un message privé est une conversation. Les deux arrivent par
 * le même chemin et suivent le même parcours — annonce Telegram, brouillon,
 * validation — mais la réponse ne repart pas au même endroit, et c'est n8n
 * qui sait le faire.
 *
 * AUCUN JETON META NE VIT ICI. Le serveur dépose le texte validé dans une
 * file ; n8n, qui détient le jeton, la relève. La file EST la frontière, et
 * c'est ce qui fait qu'une compromission du serveur ne donne pas la parole
 * sur le compte Instagram.
 * ===========================================================================
 */
const instagramSchema = new Schema(
  {
    type: {
      type: String,
      enum: ['commentaire', 'message'],
      required: true,
    },

    /**
     * LA CLÉ D'IDEMPOTENCE, ET ELLE DÉSIGNE CE QUI A ÉTÉ DIT, JAMAIS QUI L'A DIT.
     *
     * L'identifiant du commentaire pour un commentaire, celui du MESSAGE (`mid`)
     * pour un message privé.
     *
     * ⚠️ LA PRENDRE SUR L'EXPÉDITEUR AURAIT ÉTÉ UN PIÈGE : l'IGSID identifie une
     * personne, pas un envoi. La même personne qui écrit une seconde fois
     * n'obtiendrait jamais de second dossier — sa clé serait déjà prise, et sa
     * demande serait silencieusement rattachée à la précédente.
     *
     * MÊME IDIOME QUE `messageCourriel`, et pas un second : un index unique
     * partiel. La garantie est structurelle, pas procédurale — voir le
     * commentaire de ce champ-là.
     */
    /*
     * DEUX CENTS SIGNES, PAS SOIXANTE-QUATRE, et la raison tient au `mid`.
     *
     * Un identifiant de commentaire Meta est court — dix-sept ou dix-huit
     * chiffres. Le `mid` d'un message privé, lui, est une longue chaîne encodée
     * qui dépasse couramment la centaine de signes. Une borne à 64 aurait donc
     * laissé passer tous les commentaires et refusé tous les messages privés —
     * la moitié du canal, et la moitié la plus difficile à diagnostiquer, car
     * l'erreur serait venue du modèle et non de l'appelant.
     *
     * MÊME BORNE QUE `messageCourriel`, qui porte la même sorte de valeur :
     * l'identifiant opaque d'un message chez un tiers.
     */
    cleSource: { type: String, required: true, trim: true, maxlength: 200 },

    /** Le commentaire auquel répondre. Forme Meta : des chiffres seulement. */
    idCommentaire: { type: String, trim: true, maxlength: 32, match: /^\d+$/ },

    /** L'IGSID de l'expéditeur — l'ADRESSE de réponse d'un message privé. */
    idExpediteur: { type: String, trim: true, maxlength: 32, match: /^\d+$/ },

    /**
     * Le pseudo, tel qu'Instagram le donne. Il tient lieu de nom dans l'annonce
     * Telegram, là où le canal courriel affiche une adresse. 30 signes : la
     * borne d'Instagram lui-même.
     */
    pseudo: { type: String, trim: true, maxlength: 30 },

    /** Facultatif : la publication commentée, pour retrouver le contexte. */
    lienPublication: { type: String, trim: true, maxlength: 300 },

    /**
     * QUAND LE MESSAGE EST ARRIVÉ, ET C'EST UNE ÉCHÉANCE, PAS UNE STATISTIQUE.
     *
     * Meta n'autorise la réponse à un message privé que dans les 24 heures qui
     * suivent le dernier message de la personne. Passé ce délai, Instagram
     * refuse l'envoi — et le dossier n'est pas récupérable par une relance.
     *
     * C'est n8n qui fournit cette date : lui seul a lu l'horodatage de Meta. La
     * recalculer à la création serait fausse dès qu'une relève prend du retard.
     */
    recuLe: { type: Date },

    /**
     * COMBIEN DE FOIS n8n A ESSAYÉ. Trois refus et le dossier passe en
     * `echec_envoi` : sans compteur, un envoi impossible se rejouerait
     * indéfiniment et la file ne se viderait jamais.
     */
    essais: { type: Number, default: 0, min: 0 },

    /** Le dernier refus, tel que Meta l’a formulé. Cité, jamais deviné. */
    derniereErreur: { type: String, trim: true, maxlength: 300 },

    /** Quand n8n a confirmé l’envoi. */
    envoyeLe: { type: Date },
  },
  { _id: false }
);

/**
 * LA FENÊTRE DE RÉPONSE DE META, EN HEURES. Elle ne vit qu'ici : l'annonce
 * Telegram reçoit une ÉCHÉANCE calculée, pas la constante à recalculer de son
 * côté. Deux exemplaires de cette règle divergeraient le jour où Meta la
 * changerait.
 */
export const FENETRE_INSTAGRAM_H = 24;

const ticketSchema = new Schema(
  {
    /**
     * PAR OÙ LA DEMANDE EST ARRIVÉE, et c'est ce qui décide si elle a un compte.
     *
     * `widget` : tapée dans l'application, derrière un jeton. L'auteur est donc
     * toujours un compte connu, et les règles ci-dessous l'exigent.
     *
     * `courriel` : écrite à la boîte de support par quelqu'un qui n'a peut-être
     * aucun compte — un prospect, un partenaire, ou un utilisateur qui écrit
     * depuis une autre adresse que la sienne. Exiger un compte fermerait la
     * porte à ces gens, ou obligerait à leur en inventer un.
     */
    canal: {
      type: String,
      enum: CANAUX,
      default: 'widget',
      index: true,
    },

    /**
     * CE QUI VIENT D'INSTAGRAM — requis sur ce canal, absent sur les autres.
     *
     * Le `required` conditionnel est ce qui empêche un dossier `instagram` sans
     * clé de source : il serait alors hors de l'index unique — qui ne contraint
     * que les documents portant le champ — donc sans protection contre le
     * doublon, et sans destinataire pour la réponse.
     */
    instagram: {
      type: instagramSchema,
      required: function () {
        return this.canal === 'instagram';
      },
    },

    /**
     * L'ADRESSE QUI A ÉCRIT, pour le canal `courriel` uniquement.
     *
     * C'est à elle que repart la réponse. On ne cherche volontairement PAS à
     * la rattacher à un compte existant : il suffirait de falsifier un en-tête
     * `From` pour ouvrir un dossier au nom d'autrui. Répondre à l'adresse qui
     * a écrit est le comportement le moins surprenant, et le seul sûr.
     */
    courrielAuteur: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: [254, 'Adresse trop longue'], // RFC 5321
    },

    /*
     * L'IDENTIFIANT DU MESSAGE GMAIL, ET IL SERT DE CLÉ D'IDEMPOTENCE.
     *
     * POURQUOI ICI PLUTÔT QU'UN LIBELLÉ DANS GMAIL. Marquer le courriel traité
     * côté Gmail demande quatre opérations réseau — créer le libellé, lire la
     * liste, résoudre son identifiant, l'appliquer — et chacune peut échouer. Si
     * la dernière échoue, le courriel reste éligible : la relève le reprend au
     * passage suivant, crée un second dossier et rappelle le modèle. Toutes les
     * dix minutes, en silence.
     *
     * UN INDEX UNIQUE, LUI, NE PEUT PAS « ÉCHOUER À S'APPLIQUER » : soit
     * l'insertion passe, soit elle est refusée. La garantie est structurelle et
     * non procédurale, et elle tient même si la recherche Gmail rend trop de
     * résultats — ce qui arrivera le jour où la fenêtre sera élargie. C'est
     * l'idiome que ce projet emploie déjà pour les événements Stripe
     * (`ProcessedWebhook`) : un seul idiome d'idempotence, pas deux.
     */
    messageCourriel: {
      type: String,
      trim: true,
      maxlength: [200, 'Identifiant de message trop long'],
    },

    /**
     * L'AUTEUR EST DÉDUIT DU JETON, JAMAIS DU CORPS DE LA REQUÊTE.
     * Le contrôleur pose `req.user._id`. Accepter un identifiant envoyé par
     * l'appelant laisserait n'importe qui écrire un ticket au nom d'un autre.
     *
     * CET INVARIANT RESTE ENTIER POUR LE WIDGET. Seul le canal `courriel`,
     * derrière la clé de service, se passe de compte — et il n'accepte alors
     * qu'une adresse, jamais un identifiant d'utilisateur.
     */
    auteur: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: function () {
        return !CANAUX_SANS_COMPTE.includes(this.canal);
      },
      index: true,
    },

    /** Le rôle au moment de la demande : un coach et un sportif n'ont pas les mêmes questions. */
    roleAuteur: {
      type: String,
      enum: ['utilisateur', 'coach', 'admin'],
      required: function () {
        return !CANAUX_SANS_COMPTE.includes(this.canal);
      },
    },

    question: {
      type: String,
      required: [true, 'La question est requise'],
      trim: true,
      maxlength: [2000, 'La question ne peut dépasser 2000 caractères'],
    },

    /**
     * L'écran d'où la question part. La même phrase n'appelle pas la même
     * réponse selon qu'elle est tapée depuis « Mon diplôme » ou depuis le fil.
     */
    origine: { type: String, trim: true, maxlength: 120 },

    intention: { type: String, enum: INTENTIONS, index: true },

    /* -------------------- Ce que la personne a demandé -------------------- */

    /**
     * LE PARCOURS, TEL QUE LA PERSONNE L'A CHOISI. Voir `PARCOURS`.
     * Indexé : l'exploitant filtrera sur « les demandes au support client ».
     */
    parcours: { type: String, enum: PARCOURS, index: true },

    /**
     * L'OBJET QUE LA PERSONNE A ÉCRIT, sur le parcours « support » seulement.
     *
     * POURQUOI UN CHAMP, ET NON UN OBJET COLLÉ À LA QUESTION. `question` est
     * bornée à 2000 signes et part telle quelle au modèle ; y préfixer l'objet
     * ferait dépasser la borne sans que la cause soit visible, et mélangerait
     * dans un même champ ce que la personne a RÉSUMÉ et ce qu'elle a RACONTÉ.
     * Séparés, le back-office peut présenter une file lisible : un objet par
     * ligne, le récit au clic.
     *
     * MÊME BORNE QUE `origine` : les deux tiennent sur une ligne de liste.
     */
    objet: { type: String, trim: true, maxlength: 120 },

    reponse: { type: String, trim: true, maxlength: 4000 },

    /** Ce que l'agent a consulté pour répondre — voir `appelOutilSchema`. */
    outils: { type: [appelOutilSchema], default: [] },

    /**
     * L'AGENT A-T-IL ÉCRIT CE TICKET ? Vrai seulement si la clé d'agent a été
     * présentée. Faux, `reponse` et `outils` sont vides par construction :
     * le back-office peut alors afficher « réponse de l'agent » sans mentir.
     */
    ecritParAgent: { type: Boolean, default: false },

    statut: {
      type: String,
      enum: STATUTS,
      default: 'ouvert',
      index: true,
    },

    /* ---------------------- Escalade vers un humain ---------------------- */

    /**
     * POURQUOI UN MOTIF D'ESCALADE SÉPARÉ DE L'INTENTION.
     * Une demande de remboursement s'escalade par nature. Mais une question
     * contextuelle peut s'escalader aussi — quand l'agent ne sait pas, ou
     * quand l'utilisateur insiste. L'intention dit ce qui a été demandé ; ce
     * champ dit pourquoi un humain a été appelé.
     */
    motifEscalade: { type: String, trim: true, maxlength: 300 },
    escaladeLe: { type: Date },

    /**
     * L'ESCALADE A-T-ELLE ÉTÉ DEMANDÉE PAR LA PERSONNE ?
     *
     * Vrai quand `parcours` vaut « support » : elle a explicitement demandé
     * l'équipe, et le service escalade alors sans consulter le classifieur.
     *
     * POURQUOI LE TRACER AU LIEU DE LE DÉDUIRE DE `parcours`. L'exploitant
     * n'ouvre pas le même dossier selon l'origine de l'escalade. Décidée par
     * le classifieur, elle signifie « l'agent a jugé qu'il ne savait pas » :
     * la réponse de l'agent est à relire. Demandée par la personne, elle
     * signifie « je veux un humain » : il n'y a rien à arbitrer, il y a à
     * répondre. Le déduire marcherait aujourd'hui et cesserait de marcher le
     * jour où un parcours « support » n'escaladerait plus systématiquement.
     *
     * CE CHAMP N'EST JAMAIS ACCEPTÉ DU CORPS DE LA REQUÊTE : le service le
     * calcule depuis `parcours`. Sinon un appelant pourrait réclamer la trace
     * sans l'escalade, ou l'inverse, et les deux se contrediraient en base.
     */
    escaladeForcee: { type: Boolean, default: false },

    /** L'administrateur qui a repris le dossier. */
    traitePar: { type: Schema.Types.ObjectId, ref: 'User' },
    traiteLe: { type: Date },
    decision: { type: String, trim: true, maxlength: 2000 },

    /**
     * LA RÉPONSE ÉCRITE À LA PERSONNE, EN DEUX TEMPS.
     *
     * `decision` est une note interne, lisible dans le back-office. Ce qui suit
     * est destiné à l'utilisateur, et suit un chemin délibérément en deux
     * étapes : l'agent RÉDIGE un brouillon à partir des mots de l'exploitant,
     * puis l'exploitant le VALIDE. Rien ne part sans cette validation.
     *
     * POURQUOI DEUX CHAMPS ET NON UN SEUL, passé de « brouillon » à « envoyé ».
     * Un seul champ ne dirait pas si le texte parti est bien celui qui a été
     * relu : une reformulation arrivée entre-temps l'écraserait sans trace.
     * Le brouillon se réécrit autant qu'on veut ; `reponseExploitant` n'est
     * écrit qu'une fois, au moment de l'envoi, et ne change plus.
     */
    brouillonReponse: { type: String, trim: true, maxlength: 4000 },

    /*
     * CE QUE L’EXPLOITANT A FAIT CORRIGER, ET CE QUE ÇA A DONNÉ.
     *
     * Jusqu’ici, dicter « raccourcis et enlève la formule de politesse »
     * produisait un nouveau brouillon qui ÉCRASAIT le précédent. La
     * consigne, elle, n’était stockée nulle part : elle servait une fois,
     * puis disparaissait. L’agent recommençait donc la même maladresse au
     * dossier suivant, indéfiniment.
     *
     * ON NE GARDE QUE LES CORRECTIONS, PAS LES PREMIERS JETS. Un premier
     * brouillon n’apprend rien : c’est l’ÉCART entre « avant » et « après »,
     * sous une consigne donnée, qui dit ce que l’équipe change
     * systématiquement.
     *
     * BORNÉ À DIX. Un dossier qui tourne en rond ne doit pas faire enfler
     * indéfiniment son document, et les dix dernières corrections suffisent
     * largement à voir une habitude. `$slice: -10` s’en charge à l’écriture.
     */
    historiqueBrouillons: {
      type: [
        {
          _id: false,
          consigne: { type: String, trim: true, maxlength: 2000 },
          avant: { type: String, trim: true, maxlength: 4000 },
          apres: { type: String, trim: true, maxlength: 4000 },
          le: { type: Date, default: Date.now },
        },
      ],
      default: undefined,
      select: false,
    },
    brouillonLe: { type: Date },

    /**
     * QUI A ÉCRIT LE BROUILLON QUI EST ACTUELLEMENT EN BASE.
     *
     * `ecritParAgent` NE RÉPOND PAS À CETTE QUESTION : il dit qui a écrit la
     * RÉPONSE automatique, au moment de la création du dossier, et ne change
     * jamais ensuite. Un brouillon, lui, se réécrit — par l'agent d'abord, puis
     * par l'exploitant au clavier ou en dictant au bot.
     *
     * POURQUOI L'EXPLOITANT A BESOIN DE LE SAVOIR. Un texte proposé par un
     * modèle de langage se relit ; un texte qu'on a écrit soi-même se relit
     * moins. Sans cette distinction, les deux ont exactement la même apparence
     * dans le champ — et le jour où l'on revient sur un dossier ouvert la
     * veille, plus rien ne dit si ces mots sont les siens.
     *
     * TROIS ÉCRITURES, DEUX VALEURS : `true` à la création par l'agent (widget
     * et courriel), `false` dès que `enregistrerBrouillon` passe par là, quelle
     * que soit la voie — back-office ou Telegram, c'est un humain dans les deux
     * cas.
     */
    brouillonParAgent: { type: Boolean, default: false },

    /**
     * PAR OÙ CE BROUILLON EST ARRIVÉ, et c'est une autre question que « par qui ».
     *
     * `brouillonParAgent` dit si le texte sort du modèle sans qu'un humain l'ait
     * relu. Il ne dit pas d'où vient le geste. Or les deux voies ne se relisent
     * pas de la même façon : un brouillon né d'une amorce envoyée sur Telegram
     * a été dicté de mémoire, souvent depuis un téléphone, sans le dossier sous
     * les yeux ; un brouillon tapé dans le back-office a été écrit en regardant
     * la demande.
     *
     * Sans ce champ, le back-office affichait les deux à l'identique — et pour
     * le brouillon venu de Telegram, il n'affichait RIEN du tout, parce que
     * `brouillonParAgent` y vaut `false` comme pour une saisie au clavier.
     *
     *   `agent`       posé à la création, par le widget ou le courriel
     *   `telegram`    rédigé par le modèle à partir d'une amorce Telegram
     *   `back-office` tapé au clavier dans l'écran de modération
     */
    brouillonOrigine: {
      type: String,
      enum: ['agent', 'telegram', 'back-office'],
    },

    reponseExploitant: { type: String, trim: true, maxlength: 4000 },
    reponseEnvoyeeLe: { type: Date },

    /**
     * Par où la réponse est réellement partie : `smtp` vers la boîte de la
     * personne, `boite` vers le dossier de dépôt local quand SMTP n'est pas
     * configuré. On l'enregistre pour ne pas annoncer un envoi qui n'a pas eu
     * lieu — l'écart se voit, au lieu de se deviner.
     */
    reponseCanal: { type: String, enum: ['smtp', 'boite', 'instagram'] },

    /** Quand l'auteur a vu, dans le widget, qu'une réponse lui était partie. */
    vueParAuteurLe: { type: Date },

    /** Passe à vrai quand l'assistant personnel a signalé le ticket sur Telegram. */
    notifieExploitant: { type: Boolean, default: false },
  },
  { timestamps: true }
);

/* ------------------------------------------------------------------ *
 *  INDEX
 * ------------------------------------------------------------------ */

/** « Mes tickets », du plus récent au plus ancien. */
ticketSchema.index({ auteur: 1, createdAt: -1 });

/**
 * La file de l'exploitant : les tickets escaladés, les plus anciens d'abord.
 *
 * INDEX PARTIEL, comme la file de modération du module 14. Un ticket résolu
 * par l'agent n'a aucune raison d'alourdir l'index de la file d'attente, et
 * ils seront de loin les plus nombreux.
 */
ticketSchema.index(
  { statut: 1, createdAt: 1 },
  { partialFilterExpression: { statut: 'escalade' } }
);

/**
 * Ce que l'assistant personnel doit relever : escaladé et pas encore annoncé.
 *
 * C'est la requête que la zone exploitant lancera en boucle ; sans cet index
 * elle balaierait toute la collection à chaque passage.
 */
ticketSchema.index(
  { notifieExploitant: 1, createdAt: 1 },
  { partialFilterExpression: { statut: 'escalade', notifieExploitant: false } }
);

/**
 * L'IDEMPOTENCE DE LA RELÈVE DU COURRIEL : un message Gmail, un dossier.
 *
 * PARTIEL, ET C'EST INDISPENSABLE. Un index unique ordinaire traiterait tous les
 * documents sans `messageCourriel` comme portant la même valeur — `null` — et
 * refuserait le second. Autrement dit : il interdirait d'avoir plus d'UN dossier
 * du widget dans toute la base. Le filtre partiel ne contraint que les documents
 * qui portent effectivement le champ.
 *
 * `$exists: true` ET NON `{ $ne: null }`, parce que Mongoose n'écrit pas un
 * champ laissé à `undefined` : les dossiers du widget n'ont pas la clé du tout,
 * et c'est exactement ce que ce filtre doit laisser passer.
 */
ticketSchema.index(
  { messageCourriel: 1 },
  { unique: true, partialFilterExpression: { messageCourriel: { $exists: true } } }
);

/**
 * L'IDEMPOTENCE DE LA RELÈVE INSTAGRAM : un commentaire ou un message, un dossier.
 *
 * MÊME IDIOME QUE CI-DESSUS, ET C'EST VOLONTAIRE — un seul idiome d'idempotence
 * dans ce projet, pas deux. Unique et PARTIEL : sans le filtre, tous les dossiers
 * du widget et du courriel compteraient comme portant la même valeur absente, et
 * la base n’en accepterait qu’un seul en tout.
 *
 * `$exists: true` ET NON `{ $ne: null }`, pour la raison écrite plus haut :
 * Mongoose n'écrit pas un champ laissé à `undefined`, donc les dossiers des deux
 * autres canaux ne portent pas la clé du tout.
 */
ticketSchema.index(
  { 'instagram.cleSource': 1 },
  {
    unique: true,
    partialFilterExpression: { 'instagram.cleSource': { $exists: true } },
  }
);

/**
 * LA FILE D'ENVOI INSTAGRAM, les plus anciens d'abord.
 *
 * PARTIEL, comme la file d'annonce : les dossiers en attente d'envoi seront
 * toujours une poignée face à des milliers de dossiers clos, et un index plein
 * les ferait tous porter le poids de cette requête.
 */
ticketSchema.index(
  { statut: 1, createdAt: 1 },
  {
    /*
     * UN NOM EXPLICITE, ET IL EST OBLIGATOIRE ICI. Cet index a le MÊME motif de
     * clés que la file d'escalade ci-dessus, et seul son filtre partiel diffère.
     * Sans nom, Mongoose en déduirait `statut_1_createdAt_1` pour les deux, et le
     * second serait refusé par MongoDB — ou, pire, silencieusement confondu avec
     * le premier, donc jamais utilisé par la file d'envoi.
     */
    name: 'file_envoi_instagram',
    partialFilterExpression: { statut: 'a_envoyer_instagram' },
  }
);

/* ------------------------------------------------------------------ *
 *  MÉTHODES
 * ------------------------------------------------------------------ */

/**
 * Vue rendue à l'auteur du ticket.
 *
 * Elle omet délibérément `traitePar` : savoir QUEL administrateur a traité
 * son dossier n'apporte rien à l'utilisateur et expose une identité interne.
 * La décision, elle, lui revient de droit.
 */
/**
 * RÉFÉRENCE COURTE D'UN DOSSIER — les huit derniers signes de l'identifiant.
 *
 * Elle sert à retrouver un ticket depuis un message Telegram : l'exploitant
 * répond au message d'escalade, et c'est cette référence, lue dans le texte
 * cité, qui dit de quel dossier il s'agit.
 *
 * LES HUIT DERNIERS, ET NON LES HUIT PREMIERS. Un identifiant MongoDB commence
 * par l'horodatage : deux tickets créés la même seconde partageraient leurs
 * premiers signes. La fin porte un compteur et de l'aléa — elle distingue.
 */
export const referenceDe = (id) => String(id).slice(-8);

ticketSchema.methods.versionAuteur = function () {
  return {
    _id: this._id,
    reference: referenceDe(this._id),
    question: this.question,
    origine: this.origine,
    intention: this.intention,
    reponse: this.reponse,
    statut: this.statut,
    decision: this.decision,
    createdAt: this.createdAt,
    traiteLe: this.traiteLe,
    /*
     * L'AUTEUR APPREND QU'UNE RÉPONSE LUI EST PARTIE, PAS SON CONTENU. Le texte
     * voyage par courriel, dans sa boîte ; le widget n'en est que l'avis. Le
     * recopier ici ferait deux exemplaires à tenir cohérents pour rien.
     */
    reponseEnvoyeeLe: this.reponseEnvoyeeLe,
    vueParAuteurLe: this.vueParAuteurLe,
  };
};

/**
 * Vue destinée à l'exploitant — back-office et assistant personnel.
 *
 * Elle ajoute l'auteur, les outils consultés et le motif d'escalade : de quoi
 * instruire un dossier sans avoir à interroger la base à côté.
 */
ticketSchema.methods.versionExploitant = function () {
  /*
   * UN COMPTE SUPPRIMÉ NE DOIT PAS FAIRE TOMBER LA FILE. Si la personne
   * référencée n'existe plus, Mongoose laisse le champ peuplé à `null` tout
   * en le déclarant peuplé : lire `._id` dessus lèverait une erreur, et c'est
   * la file entière qui ne s'afficherait plus pour un seul ticket.
   */
  const auteur = this.populated('auteur') && this.auteur
    ? {
        _id: this.auteur._id,
        pseudo: this.auteur.pseudo,
        nom: this.auteur.nom,
        prenom: this.auteur.prenom,
        type: this.auteur.type,
        avatar: this.auteur.avatar,
        /*
         * L'ADRESSE N'APPARAÎT QUE DANS LA VUE EXPLOITANT. C'est à elle que
         * part la réponse, et c'est elle qui permet de reconnaître la personne
         * quand deux pseudos se ressemblent. Elle ne figure ni dans la vue de
         * l'auteur, ni dans aucune vue publique.
         */
        email: this.auteur.email,
      }
    : this.auteur;

  const traitePar = this.populated('traitePar') && this.traitePar
    ? { _id: this.traitePar._id, pseudo: this.traitePar.pseudo }
    : this.traitePar;

  return {
    _id: this._id,
    reference: referenceDe(this._id),
    auteur,
    roleAuteur: this.roleAuteur,
    /*
     * LE CANAL ET L'ADRESSE VONT ENSEMBLE. Sur `courriel`, `auteur` est vide
     * par construction : sans ces deux champs, le back-office afficherait un
     * dossier sans savoir à qui il répond, et l'exploitant devrait deviner.
     */
    canal: this.canal,
    courrielAuteur: this.courrielAuteur,
    /*
     * CE QUI VIENT D'INSTAGRAM TIENT LIEU D'ADRESSE. Sur ce canal, `auteur` et
     * `courrielAuteur` sont vides tous les deux : sans ce bloc, l'annonce
     * Telegram et le back-office afficheraient un dossier sans savoir à qui il
     * répond.
     */
    instagram: this.instagram,
    /*
     * L'ÉCHÉANCE, CALCULÉE ICI ET NULLE PART AILLEURS.
     *
     * Meta refuse une réponse à un message privé passé 24 h. L'annonce Telegram
     * doit pouvoir écrire « à répondre avant … » — mais lui faire refaire le
     * calcul mettrait la règle de Meta à deux endroits, et le jour où elle
     * change, un seul des deux serait corrigé.
     *
     * ABSENTE QUAND `recuLe` L'EST, et ce n'est pas une omission : un commentaire
     * n'a pas de fenêtre de réponse. Un champ toujours présent laisserait croire
     * à une échéance là où il n’y en a aucune.
     */
    repondreAvant:
      this.instagram?.recuLe
        ? new Date(this.instagram.recuLe.getTime() + FENETRE_INSTAGRAM_H * 3600 * 1000)
        : undefined,
    /*
     * LE PARCOURS, L'OBJET ET L'ESCALADE FORCÉE VONT ENSEMBLE DANS LA VUE.
     * Sans l'escalade forcée, l'exploitant verrait « support client » sans
     * savoir si c'est ce clic qui a remonté le dossier ou le classifieur.
     */
    parcours: this.parcours,
    objet: this.objet,
    escaladeForcee: this.escaladeForcee,
    question: this.question,
    origine: this.origine,
    intention: this.intention,
    reponse: this.reponse,
    outils: this.outils,
    ecritParAgent: this.ecritParAgent,
    statut: this.statut,
    motifEscalade: this.motifEscalade,
    escaladeLe: this.escaladeLe,
    traitePar,
    traiteLe: this.traiteLe,
    decision: this.decision,
    brouillonReponse: this.brouillonReponse,
    brouillonLe: this.brouillonLe,
    brouillonParAgent: this.brouillonParAgent,
    brouillonOrigine: this.brouillonOrigine,
    reponseExploitant: this.reponseExploitant,
    reponseEnvoyeeLe: this.reponseEnvoyeeLe,
    reponseCanal: this.reponseCanal,
    notifieExploitant: this.notifieExploitant,
    createdAt: this.createdAt,
  };
};

export const Ticket = model('Ticket', ticketSchema);
export default Ticket;
