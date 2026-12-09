#!/usr/bin/env node
/**
 * ===========================================================================
 *  LES INDEX DES TICKETS SONT-ILS BIEN EN PLACE ?
 * ===========================================================================
 *
 *   npm run verifier:index-support            -- lecture seule, ne touche a rien
 *   npm run verifier:index-support -- --creer -- cree les index MANQUANTS
 *
 * POURQUOI CE SCRIPT EXISTE.
 *
 * `config/db.js` appelle `syncIndexes()` UNIQUEMENT EN DEVELOPPEMENT, et le
 * commentaire dit pourquoi : la construction d'un index peut bloquer une grosse
 * base. La precaution est juste. Mais elle a une consequence que rien ne
 * verifiait : EN PRODUCTION, UN INDEX DECLARE DANS UN SCHEMA PEUT NE PAS
 * EXISTER EN BASE.
 *
 * Pour un index de tri, cela coute de la lenteur. Pour un INDEX UNIQUE, cela
 * coute la garantie elle-meme. Le journal du projet affirme, au sujet de
 * `messageCourriel` : « le test est un raccourci, l'index est la garantie ».
 * Si l'index n'est pas la, il ne reste que le raccourci — une lecture suivie
 * d'une ecriture, que deux appels simultanes peuvent croiser. Le doublon
 * qu'on croyait impossible redevient possible, et silencieusement.
 *
 * CE SCRIPT NE SUPPRIME JAMAIS RIEN, et c'est la difference essentielle avec
 * `syncIndexes()`, qui retire les index absents des schemas. Lance sur une base
 * de production, `syncIndexes()` pourrait effacer un index pose a la main pour
 * une raison qu'aucun schema ne connait. Celui-ci ne fait qu'ajouter ce qui
 * manque, un index a la fois, et nomme ce qu'il fait.
 *
 * LA LECTURE EST LE DEFAUT. Rien n'est ecrit sans `--creer`.
 * ===========================================================================
 */

import mongoose from 'mongoose';

import { config } from '../src/config/env.js';
import Ticket from '../src/models/Ticket.js';

const creer = process.argv.includes('--creer');

/**
 * LE NOM QUE MONGOOSE DONNERAIT A CET INDEX.
 *
 * Sans `name` explicite, Mongoose compose le nom a partir des cles :
 * `champ_sens`, joints par des tirets bas. C'est cette regle qui a impose un
 * nom explicite a `file_envoi_instagram`, dont le motif de cles est identique
 * a celui de la file d'escalade : les deux auraient porte le meme nom.
 */
const nomDe = (cles, options) =>
  options?.name ??
  Object.entries(cles)
    .map(([champ, sens]) => `${champ}_${sens}`)
    .join('_');

const resume = (cles, options) => {
  const motif = JSON.stringify(cles);
  const marques = [];
  if (options?.unique) marques.push('UNIQUE');
  if (options?.partialFilterExpression) {
    marques.push(`partiel ${JSON.stringify(options.partialFilterExpression)}`);
  }
  if (options?.expireAfterSeconds !== undefined) {
    marques.push(`TTL ${options.expireAfterSeconds}s`);
  }
  return `${motif}${marques.length ? `  ${marques.join(' / ')}` : ''}`;
};

async function principal() {
  await mongoose.connect(config.mongoUri, { serverSelectionTimeoutMS: 10000 });

  /*
   * ON NOMME LA BASE, JAMAIS L'URI. Elle porte un mot de passe.
   */
  const base = mongoose.connection.name;
  const hebergee = /mongodb\+srv|\.mongodb\.net/i.test(config.mongoUri);
  console.log(`\nBase : ${base}  (${hebergee ? 'hebergee — ATLAS' : 'locale'})`);
  console.log(`Mode : ${creer ? 'CREATION des index manquants' : 'LECTURE SEULE'}\n`);

  const declares = Ticket.schema.indexes().map(([cles, options]) => ({
    nom: nomDe(cles, options),
    cles,
    options: options ?? {},
  }));

  const vivants = await Ticket.collection.indexes();
  const nomsVivants = new Set(vivants.map((i) => i.name));

  const manquants = [];
  console.log(`Index declares dans le schema Ticket : ${declares.length}`);
  for (const d of declares) {
    const present = nomsVivants.has(d.nom);
    if (!present) manquants.push(d);
    console.log(`  ${present ? 'PRESENT ' : 'MANQUANT'} ${d.nom.padEnd(28)} ${resume(d.cles, d.options)}`);
  }

  /*
   * LES INDEX EN BASE QUI NE SONT PLUS DANS AUCUN SCHEMA SONT SIGNALES, PAS
   * SUPPRIMES. Un index pose a la main sur une base de production a souvent
   * une raison que le code ignore ; c'est a un humain d'en decider.
   */
  const nomsDeclares = new Set(declares.map((d) => d.nom));
  const orphelins = vivants.filter((i) => i.name !== '_id_' && !nomsDeclares.has(i.name));
  if (orphelins.length > 0) {
    console.log(`\nIndex en base hors schema : ${orphelins.length} — SIGNALES, non supprimes`);
    for (const o of orphelins) console.log(`  HORS SCHEMA ${o.name}`);
  }

  if (manquants.length === 0) {
    console.log('\nRESULTAT : tous les index declares existent en base.');
    await mongoose.disconnect();
    return 0;
  }

  console.log(`\nRESULTAT : ${manquants.length} index manquant(s).`);
  const uniques = manquants.filter((m) => m.options.unique);
  if (uniques.length > 0) {
    console.log(
      `  Dont ${uniques.length} index UNIQUE : tant qu'il manque, la garantie d'unicite ` +
        'ne repose que sur la lecture prealable du service, que deux appels simultanes ' +
        'peuvent croiser.'
    );
  }

  if (!creer) {
    console.log('\n  Pour les creer : npm run verifier:index-support -- --creer');
    console.log('  Rien n a ete ecrit.');
    await mongoose.disconnect();
    return 1;
  }

  console.log('\nCreation, un index a la fois :');
  let echecs = 0;
  for (const m of manquants) {
    try {
      await Ticket.collection.createIndex(m.cles, { ...m.options, name: m.nom });
      console.log(`  CREE    ${m.nom}`);
    } catch (erreur) {
      echecs += 1;
      /*
       * LE CAS QUI COMPTE : un index unique refuse de se construire si la
       * collection contient deja des doublons. Le dire clairement, parce que
       * la reparation n'est pas technique — il faut choisir quel dossier garder.
       */
      const doublons = erreur?.code === 11000 || /duplicate key/i.test(erreur?.message ?? '');
      console.log(`  ECHEC   ${m.nom} : ${erreur.message}`);
      if (doublons) {
        console.log(
          '          La collection contient deja des valeurs en double sur ces cles. ' +
            'Il faut decider quels dossiers garder AVANT de reposer cet index.'
        );
      }
    }
  }

  await mongoose.disconnect();
  return echecs === 0 ? 0 : 1;
}

principal()
  .then((code) => process.exit(code))
  .catch(async (erreur) => {
    console.error(`\nECHEC : ${erreur.message}`);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
