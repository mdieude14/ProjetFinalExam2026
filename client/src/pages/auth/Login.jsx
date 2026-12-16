import { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import useAuth from '@/hooks/useAuth';
import { traiterErreurApi } from '@/utils/erreurs';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';
import Alert from '@/components/ui/Alert';
import logoMarque from '@/assets/marque/rendus/logo-256.png';

/**
 * Page de connexion — /login
 *
 * Le champ « identifiant » accepte indifferemment un email ou un pseudo,
 * comme le back-end. Imposer a l'utilisateur de se souvenir de la forme
 * exacte sous laquelle il s'est inscrit est une friction inutile.
 */
export default function Login() {
  const { connexion } = useAuth();
  const naviguer = useNavigate();
  const emplacement = useLocation();

  const [champs, setChamps] = useState({ identifiant: '', password: '' });
  const [erreurs, setErreurs] = useState({});
  const [erreurGlobale, setErreurGlobale] = useState(null);
  const [chargement, setChargement] = useState(false);

  // Page que l'utilisateur voulait atteindre avant d'etre redirige ici
  // par ProtectedRoute. A defaut, le fil d'actualite.
  const destination = emplacement.state?.depuis?.pathname || '/home';

  // Message laissé par une page précédente — la réinitialisation du mot de
  // passe, qui renvoie ici une fois le nouveau mot de passe enregistré.
  const messageSucces = emplacement.state?.message;

  const modifier = (champ) => (evenement) => {
    setChamps((precedent) => ({ ...precedent, [champ]: evenement.target.value }));
    // L'erreur disparait des que l'utilisateur corrige : laisser un message
    // rouge sous un champ qu'il est en train de reecrire est deroutant.
    if (erreurs[champ]) {
      setErreurs((precedent) => ({ ...precedent, [champ]: null }));
    }
  };

  const soumettre = async (evenement) => {
    evenement.preventDefault();
    setErreurs({});
    setErreurGlobale(null);
    setChargement(true);

    try {
      await connexion(champs.identifiant, champs.password);
      naviguer(destination, { replace: true });
    } catch (erreur) {
      const { parChamp, global } = traiterErreurApi(erreur);
      setErreurs(parChamp);
      setErreurGlobale(global);
    } finally {
      setChargement(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-ardoise-50 px-4 py-10">
      <div className="w-full max-w-md">
        {/* En-tete */}
        <div className="mb-8 text-center">
          {/*
            ICI LE LOGO COMPLET, parce que la place ne manque pas : c'est le
            seul endroit de l'application ou la marque dispose d'une page
            entiere, et le format carre du logo y est a son avantage.

            L'IMAGE EST DANS LE `h1`, ET SON `alt` EST LE NOM DE LA MARQUE.
            Le titre de niveau 1 garde ainsi son nom accessible : un lecteur
            d'ecran annonce « titre niveau 1, CoachConnect », exactement comme
            avec le texte qui etait la avant. Remplacer un titre par une image
            sans `alt` aurait supprime le titre de la page pour une partie des
            visiteurs — et pour les moteurs de recherche.

            `width` et `height` portent les dimensions REELLES du fichier :
            le navigateur reserve la place avant d'avoir telecharge l'image,
            et le formulaire ne sursaute pas a l'affichage.
          */}
          <h1 className="flex justify-center">
            <img
              src={logoMarque}
              alt="CoachConnect"
              width="256"
              height="256"
              className="h-28 w-auto"
            />
          </h1>
          <p className="mt-2 text-sm text-ardoise-500">
            Retrouvez votre communauté sportive
          </p>
        </div>

        {/* Carte du formulaire */}
        <div className="rounded-carte border border-ardoise-200 bg-white p-6 shadow-sm sm:p-8">
          <h2 className="mb-6 text-xl font-bold text-ardoise-900">Connexion</h2>

          {messageSucces && !erreurGlobale && (
            <Alert variante="succes" className="mb-5">
              {messageSucces}
            </Alert>
          )}

          {erreurGlobale && (
            <Alert variante="erreur" className="mb-5">
              {erreurGlobale}
            </Alert>
          )}

          {/* noValidate desactive les bulles natives du navigateur, dont le
              style est incoherent d'un navigateur a l'autre et qui ne sont
              pas traduites. La validation reste assuree par le serveur. */}
          <form onSubmit={soumettre} noValidate className="space-y-4">
            <Input
              libelle="Email ou pseudo"
              name="identifiant"
              value={champs.identifiant}
              onChange={modifier('identifiant')}
              erreur={erreurs.identifiant}
              placeholder="julie@exemple.fr"
              autoComplete="username"
              autoFocus
              required
            />

            <Input
              libelle="Mot de passe"
              name="password"
              type="password"
              value={champs.password}
              onChange={modifier('password')}
              erreur={erreurs.password}
              placeholder="••••••••"
              autoComplete="current-password"
              required
            />

            {/* Sous le champ concerné, là où l'on cherche quand on ne se
                souvient plus : pas en bas de page, après l'échec. */}
            <div className="-mt-2 text-right">
              <Link
                to="/mot-de-passe-oublie"
                className="text-sm font-medium text-marque-600 hover:text-marque-700 hover:underline"
              >
                Mot de passe oublié ?
              </Link>
            </div>

            <Button
              type="submit"
              pleineLargeur
              taille="lg"
              chargement={chargement}
              className="mt-2"
            >
              {chargement ? 'Connexion...' : 'Se connecter'}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-ardoise-500">
            Pas encore de compte ?{' '}
            <Link
              to="/register"
              className="font-semibold text-marque-600 hover:text-marque-700 hover:underline"
            >
              Créer un compte
            </Link>
          </p>

          {/*
            LE LIEN VERS LA POLITIQUE EST ICI PARCE QUE C'EST LE SEUL ÉCRAN
            PUBLIC. `/` renvoie vers `/home`, qui exige une session : un
            visiteur — ou le relecteur de Google — atterrit donc toujours sur
            cette page. Un lien placé derrière la connexion serait invisible
            pour eux, et la vérification de l'application serait refusée.
          */}
          <p className="mt-4 text-center text-xs text-ardoise-400">
            <Link to="/confidentialite" className="hover:text-ardoise-600 hover:underline">
              Politique de confidentialité
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
