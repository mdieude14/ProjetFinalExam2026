import { Link } from 'react-router-dom';

/**
 * ===========================================================================
 *  POLITIQUE DE CONFIDENTIALITÉ — /confidentialite
 * ===========================================================================
 *
 * CETTE PAGE EST PUBLIQUE, ET C'EST UNE EXIGENCE, PAS UN CHOIX.
 *
 * Elle est déclarée dans `App.jsx` HORS de `ProtectedRoute` et HORS de
 * `PublicRoute` — exactement comme `/reinitialiser-mot-de-passe`, et pour une
 * raison voisine :
 *
 *   - hors de `ProtectedRoute`, parce que Google vérifie l'adresse SANS
 *     compte : derrière la garde, son relecteur verrait l'écran de connexion
 *     et la vérification serait refusée ;
 *   - hors de `PublicRoute`, parce qu'un utilisateur DÉJÀ CONNECTÉ doit
 *     pouvoir la relire ; sous cette garde, il serait renvoyé vers l'accueil.
 *
 * ELLE N'UTILISE PAS `Layout`. La barre de navigation suppose une session
 * ouverte ; un visiteur sans compte la ferait échouer.
 *
 * CE QUE CETTE PAGE NE DIT PAS, ET VOLONTAIREMENT.
 *
 * Aucun nom de serveur, aucune adresse IP, aucun port, aucun nom d'hébergeur.
 * Une politique de confidentialité est une page publique et indexée : y écrire
 * l'adresse d'une machine, c'est la livrer aux robots qui balaient les ports.
 *
 * EN REVANCHE ELLE NOMME LES SOUS-TRAITANTS, et ce n'est pas une contradiction.
 * Le RGPD impose de dire à qui les données sont transmises et si elles sortent
 * de l'Union européenne. « Stripe traite les paiements » est une obligation
 * légale ; « l'API tourne sur telle machine à telle adresse » est un
 * renseignement d'infrastructure qui n'apprend rien à l'utilisateur et beaucoup
 * à un attaquant. La ligne est là.
 *
 * TOUT CE QUI EST ÉCRIT ICI A ÉTÉ MESURÉ DANS LE CODE, pas supposé : les champs
 * viennent de `User.js`, les durées des index TTL (`Story.js`, `Notification.js`),
 * et la désactivation de `desactiverCompte()` — qui DÉSACTIVE sans effacer,
 * d'où la formulation en deux temps au paragraphe des droits.
 */

/** Dernière révision de ce texte. À changer à chaque modification de fond. */
const DERNIERE_MISE_A_JOUR = '1er décembre 2026';

/**
 * Adresse de contact pour l'exercice des droits.
 *
 * UNE ADRESSE DÉDIÉE AU SERVICE, ET C'EST UN CHOIX DÉLIBÉRÉ. Dès que cette
 * page est en ligne, l'adresse qu'elle porte est lisible par tous les
 * moissonneurs du web ; une adresse de service se remplace ou se filtre, une
 * adresse personnelle se subit.
 */
const COURRIEL_CONTACT = 'support.coachconnect.app@gmail.com';

/** Identité du responsable du traitement. */
const RESPONSABLE = 'Martin Dieudé';

const DONNEES = [
  {
    quoi: 'Nom, prénom, pseudonyme, adresse de courriel',
    pourquoi: 'Créer votre compte, vous identifier, vous contacter',
  },
  {
    quoi: 'Mot de passe',
    pourquoi:
      'Vous connecter. Il n’est jamais conservé en clair : seule une empreinte irréversible est enregistrée, et personne — pas même l’administrateur — ne peut le relire',
  },
  {
    quoi: 'Photo de profil, présentation, sports pratiqués, ville',
    pourquoi: 'Remplir votre profil et vous rendre trouvable par les autres membres',
  },
  {
    quoi: 'Position géographique approximative',
    pourquoi: 'Vous proposer des coachs et des événements près de vous (voir la section suivante)',
  },
  {
    quoi: 'Publications, commentaires, stories, messages',
    pourquoi: 'Faire fonctionner le fil, la messagerie et les éphémères',
  },
  {
    quoi: 'Justificatif de diplôme, pour les coachs',
    pourquoi:
      'Vérifier une qualification déclarée. Il n’est lu que par un administrateur, au moment de la vérification',
  },
  {
    quoi: 'Abonnements et paiements',
    pourquoi:
      'Gérer les souscriptions aux offres des coachs. Aucune donnée bancaire ne transite par nos serveurs ni n’y est conservée : la saisie de la carte a lieu chez notre prestataire de paiement',
  },
  {
    quoi: 'Signalements et demandes d’assistance',
    pourquoi: 'Traiter les abus et répondre à vos questions',
  },
];

const SOUS_TRAITANTS = [
  {
    role: 'Hébergement de la base de données',
    service: 'MongoDB Atlas',
    lieu: 'Union européenne',
  },
  {
    role: 'Stockage des images et des justificatifs',
    service: 'Cloudinary',
    lieu: 'Hors Union européenne, encadré par les clauses contractuelles types',
  },
  {
    role: 'Paiements et versements aux coachs',
    service: 'Stripe',
    lieu: 'Hors Union européenne, encadré par les clauses contractuelles types',
  },
  {
    role: 'Envoi des courriels du service',
    service: 'Google (Gmail)',
    lieu: 'Hors Union européenne, encadré par les clauses contractuelles types',
  },
  {
    role: 'Rédaction assistée des réponses d’assistance',
    service: 'Anthropic (Claude)',
    lieu: 'Hors Union européenne, encadré par les clauses contractuelles types',
  },
  {
    role: 'Canal d’assistance de l’équipe',
    service: 'Telegram',
    lieu: 'Hors Union européenne',
  },
];

const DUREES = [
  ['Votre compte et votre profil', 'Jusqu’à ce que vous demandiez leur effacement'],
  ['Les stories', '24 heures, puis suppression automatique'],
  ['Les notifications lues', '30 jours, puis suppression automatique'],
  ['Les messages et publications', 'Jusqu’à ce que vous les supprimiez, ou avec votre compte'],
  [
    'Les justificatifs de diplôme',
    'Le temps de la vérification, puis conservés comme preuve de la décision',
  ],
  [
    'Les traces de paiement',
    'Conservées par notre prestataire de paiement selon ses obligations comptables',
  ],
];

function Section({ numero, titre, children }) {
  return (
    <section className="mt-10">
      <h2 className="text-lg font-bold text-ardoise-900">
        <span className="text-marque-500">{numero}.</span> {titre}
      </h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-ardoise-600">{children}</div>
    </section>
  );
}

export default function Confidentialite() {
  return (
    <div className="min-h-screen bg-ardoise-50 px-4 py-10">
      <div className="mx-auto max-w-3xl rounded-2xl bg-white px-6 py-8 shadow-sm sm:px-10">
        <header className="border-b border-ardoise-100 pb-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-marque-500">
            CoachConnect
          </p>
          <h1 className="mt-1 text-2xl font-extrabold text-ardoise-900">
            Politique de confidentialité
          </h1>
          <p className="mt-2 text-sm text-ardoise-500">
            Dernière mise à jour : {DERNIERE_MISE_A_JOUR}
          </p>
          <p className="mt-4 text-sm leading-relaxed text-ardoise-600">
            CoachConnect met en relation des coachs sportifs et des personnes qui cherchent à
            s’entraîner. Cette page explique quelles données nous traitons, pourquoi, à qui elles
            sont transmises, combien de temps elles sont gardées, et comment reprendre la main
            dessus. Elle est écrite pour être lue, pas pour être signée sans la lire.
          </p>
        </header>

        <Section numero="1" titre="Qui est responsable">
          <p>
            Le responsable du traitement est <strong>{RESPONSABLE}</strong>, pour le service
            CoachConnect. Pour toute question sur vos données ou pour exercer vos droits, écrivez à{' '}
            <strong>{COURRIEL_CONTACT}</strong>.
          </p>
          <p>
            CoachConnect est un projet développé dans un cadre pédagogique. Cela ne change rien à
            vos droits : ils s’appliquent de la même manière.
          </p>
        </Section>

        <Section numero="2" titre="Quelles données, et pourquoi">
          <p>
            Nous ne collectons que ce qui sert à faire fonctionner le service. Aucune donnée n’est
            vendue, ni louée, ni transmise à des annonceurs.
          </p>
          <div className="overflow-hidden rounded-xl border border-ardoise-100">
            <table className="w-full text-left text-sm">
              <thead className="bg-ardoise-50 text-xs uppercase tracking-wide text-ardoise-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Donnée</th>
                  <th className="px-4 py-3 font-semibold">Pourquoi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ardoise-100">
                {DONNEES.map((d) => (
                  <tr key={d.quoi}>
                    <td className="px-4 py-3 align-top font-medium text-ardoise-800">{d.quoi}</td>
                    <td className="px-4 py-3 align-top text-ardoise-600">{d.pourquoi}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            La base légale est l’exécution du contrat qui nous lie lorsque vous utilisez le service,
            et votre consentement pour ce qui est facultatif — au premier rang duquel votre
            position.
          </p>
        </Section>

        <Section numero="3" titre="Votre position sur la carte">
          <p>
            C’est la donnée la plus sensible du service, et elle est traitée comme telle.
          </p>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>Votre apparition sur la carte est désactivée par défaut.</strong> Elle ne
              s’active que si vous le demandez, et vous pouvez la couper à tout moment dans vos
              réglages.
            </li>
            <li>
              <strong>Votre position exacte n’est jamais publiée.</strong> Elle est arrondie avant
              d’être transmise aux autres membres. Deux personnes du même quartier apparaissent au
              même endroit : la carte dit « près d’ici », jamais « à cette adresse ».
            </li>
            <li>
              Vous pouvez indiquer une simple ville au lieu d’autoriser votre navigateur à donner
              votre position.
            </li>
          </ul>
        </Section>

        <Section numero="4" titre="À qui vos données sont transmises">
          <p>
            Pour fonctionner, le service s’appuie sur des prestataires. Chacun ne reçoit que ce qui
            lui est nécessaire, et aucun n’est autorisé à s’en servir à d’autres fins.
          </p>
          <div className="overflow-hidden rounded-xl border border-ardoise-100">
            <table className="w-full text-left text-sm">
              <thead className="bg-ardoise-50 text-xs uppercase tracking-wide text-ardoise-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Pour quoi</th>
                  <th className="px-4 py-3 font-semibold">Prestataire</th>
                  <th className="px-4 py-3 font-semibold">Où</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ardoise-100">
                {SOUS_TRAITANTS.map((s) => (
                  <tr key={s.service}>
                    <td className="px-4 py-3 align-top text-ardoise-600">{s.role}</td>
                    <td className="px-4 py-3 align-top font-medium text-ardoise-800">{s.service}</td>
                    <td className="px-4 py-3 align-top text-ardoise-500">{s.lieu}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Lorsqu’un transfert a lieu hors de l’Union européenne, il est encadré par les clauses
            contractuelles types de la Commission européenne.
          </p>
        </Section>

        <Section numero="5" titre="Combien de temps nous les gardons">
          <p>
            Plusieurs suppressions sont automatiques : elles sont faites par la base de données
            elle-même, sans intervention humaine, donc sans oubli possible.
          </p>
          <div className="overflow-hidden rounded-xl border border-ardoise-100">
            <table className="w-full text-left text-sm">
              <tbody className="divide-y divide-ardoise-100">
                {DUREES.map(([quoi, combien]) => (
                  <tr key={quoi}>
                    <td className="px-4 py-3 align-top font-medium text-ardoise-800">{quoi}</td>
                    <td className="px-4 py-3 align-top text-ardoise-600">{combien}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section numero="6" titre="Les courriels que nous vous envoyons">
          <p>
            CoachConnect vous écrit pour des raisons de service : confirmer une inscription,
            réinitialiser un mot de passe, répondre à une demande d’assistance. Ces courriels
            partent d’une boîte Gmail dédiée au service, à laquelle l’application accède avec une
            autorisation que vous pouvez consulter dans les réglages de sécurité de votre propre
            compte Google si vous en avez un.
          </p>
          <p>
            <strong>
              L’usage que CoachConnect fait des données reçues des interfaces de programmation de
              Google respecte la{' '}
              <a
                href="https://developers.google.com/terms/api-services-user-data-policy"
                target="_blank"
                rel="noreferrer noopener"
                className="font-semibold text-marque-600 hover:underline"
              >
                politique relative aux données utilisateur des services d’API Google
              </a>
              , y compris ses exigences d’usage limité.
            </strong>{' '}
            Concrètement : cet accès ne sert qu’à envoyer les courriels du service. Il ne sert pas à
            lire votre courrier, pas à entraîner un modèle, pas à de la publicité, et ces données ne
            sont transmises à personne d’autre que les prestataires nécessaires à l’envoi.
          </p>
          <p>
            Nous ne vous envoyons pas de courriels commerciaux. Si cela devait changer, ce serait
            avec votre accord préalable et avec un moyen de vous désinscrire.
          </p>
        </Section>

        <Section numero="7" titre="Vos droits, et comment les exercer">
          <p>
            Vous disposez d’un droit d’accès, de rectification, d’effacement, de limitation,
            d’opposition et de portabilité sur vos données.
          </p>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>Rectifier</strong> : la plupart de vos informations se modifient directement
              dans vos réglages.
            </li>
            <li>
              <strong>Désactiver votre compte</strong> : c’est immédiat, depuis vos réglages. Votre
              profil cesse d’être accessible et vos sessions ouvertes sont coupées.
            </li>
            <li>
              <strong>Faire effacer définitivement vos données</strong> : la désactivation ne les
              efface pas de nos bases. Pour un effacement complet, écrivez à{' '}
              <strong>{COURRIEL_CONTACT}</strong> ; nous y procédons sous trente jours et vous le
              confirmons.
            </li>
            <li>
              <strong>Obtenir une copie de vos données</strong> : sur simple demande à la même
              adresse.
            </li>
          </ul>
          <p>
            Si une réponse ne vous satisfait pas, vous pouvez saisir la Commission nationale de
            l’informatique et des libertés (CNIL),{' '}
            <a
              href="https://www.cnil.fr/fr/plaintes"
              target="_blank"
              rel="noreferrer noopener"
              className="font-semibold text-marque-600 hover:underline"
            >
              cnil.fr
            </a>
            .
          </p>
        </Section>

        <Section numero="8" titre="Sécurité">
          <p>
            Les échanges entre votre appareil et le service sont chiffrés. Les mots de passe ne sont
            conservés que sous forme d’empreinte irréversible. L’accès aux données d’administration
            est restreint aux comptes qui en ont besoin.
          </p>
          <p>
            Aucun service n’est à l’abri d’un incident. Si une violation de données présentait un
            risque pour vous, vous en seriez informé, ainsi que l’autorité compétente.
          </p>
        </Section>

        <Section numero="9" titre="Mineurs">
          <p>
            Le service n’est pas destiné aux personnes de moins de quinze ans. Si vous constatez
            qu’un compte a été créé par un enfant, signalez-le à {COURRIEL_CONTACT} : il sera
            supprimé.
          </p>
        </Section>

        <Section numero="10" titre="Modifications de cette politique">
          <p>
            Cette page peut évoluer avec le service. La date de dernière mise à jour figure en haut.
            Un changement qui modifierait la nature de ce que nous traitons vous serait signalé dans
            l’application avant qu’il prenne effet.
          </p>
        </Section>

        <footer className="mt-10 flex flex-col items-start gap-3 border-t border-ardoise-100 pt-6 text-sm text-ardoise-500 sm:flex-row sm:items-center sm:justify-between">
          <p>
            Une question&nbsp;? <strong>{COURRIEL_CONTACT}</strong>
          </p>
          <Link
            to="/login"
            className="font-semibold text-marque-600 hover:text-marque-700 hover:underline"
          >
            Retour à la connexion
          </Link>
        </footer>
      </div>
    </div>
  );
}
