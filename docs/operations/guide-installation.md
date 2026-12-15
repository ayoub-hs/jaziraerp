# Guide d’installation — JaziraERP

Installation pas à pas sur un PC Linux du magasin. Pour le détail
exploitation (systemd, mises à jour, restauration, contrôles), voir le
[runbook de production](production-runbook.md). Pour l’utilisation
quotidienne, voir le [manuel utilisateur](../manuel-utilisateur.md).

> Le dépôt est sous licence MIT (fichier `LICENSE`). L’application n’est
> pas un logiciel de caisse certifié ; validez les réglages fiscaux avec
> votre comptable avant toute déclaration officielle.

## 1. Prérequis

- Linux x64, Node.js **22 LTS**, npm.
- Outils de compilation pour `better-sqlite3` : `python3`, `make`, `g++`.
- Fuseau horaire `Africa/Tunis` sur l’horloge du serveur.
- Un emplacement pour la base et un support pour les sauvegardes
  (disque local + copie USB/NAS recommandée dès le départ).

## 2. Récupérer et construire

```bash
mkdir -p /opt/jazira-erp
cd /opt/jazira-erp
git clone <votre-dépôt> .
git checkout inventory-v2
npm ci            # installation complète : tsx est requis au démarrage
npm run build     # construit l’interface dans dist/
```

## 3. Configurer l’environnement

```bash
export NODE_ENV=production
export HOST=127.0.0.1
export PORT=3000
export DATABASE_PATH=/var/lib/jazira-erp/erp.sqlite
export BACKUP_DIR=/var/backups/jazira
export TZ=Africa/Tunis
```

Créez ces dossiers avec l’utilisateur du service et des permissions
restrictives (`700`). Le serveur reste lié à `127.0.0.1` par défaut ;
exposez-le uniquement via votre réseau privé (Tailscale) ou un proxy
HTTPS de confiance. L’authentification est toujours exigée : il n’existe
pas de mode sans connexion.

## 4. Vérifier avant le premier démarrage

```bash
npm run ops:preflight -- --db "$DATABASE_PATH" --backups "$BACKUP_DIR"
```

Ce contrôle est en lecture sur la base : il valide le schéma, les
sauvegardes présentes et les migrations en attente sur une copie.

## 5. Démarrer et créer le compte administrateur

```bash
npm start
```

Puis ouvrez `http://127.0.0.1:3000` sur le serveur :

1. **Première configuration :** choisissez un PIN (4 chiffres) — il devient
   le premier compte administrateur — et un mot de passe maître
   (8 caractères minimum imposés par le serveur, valeurs courantes
   rejetées ; utilisez-en un long). Conservez le mot de passe maître hors
   ligne : il sert aussi à restaurer une sauvegarde.
2. Complétez l’identité de l’entreprise et le matricule fiscal
   (Paramètres → Entreprise).
3. Choisissez les modules utiles (onboarding administrateur).
4. En **Paramètres → Fiscalité**, laissez les profils en brouillon tant
   que le registre légal n’est pas signé avec votre comptable.
5. Importez ou créez le catalogue, saisissez le stock d’ouverture
   (achat ou ajustement daté d’une période ouverte), créez les comptes
   caissiers réels.

## 6. Sauvegarde externe (obligatoire ou explicitement ignorée)

Dans **Paramètres → Sauvegardes** :

1. Montez le support USB/NAS sur le serveur.
2. Indiquez son chemin, cliquez **Tester accès**, enregistrez.
3. Activez la copie automatique à chaque rapport Z si vous le souhaitez,
   puis lancez une première sauvegarde immédiate.

La préparation de l’installation reste **bloquée** tant qu’aucun chemin
n’a été testé (ou qu’aucune copie n’existe), sauf si vous cochez
explicitement « Ignorer la copie externe ». Le tableau de bord avertit
ensuite quand la dernière copie dépasse 48 heures.

## 7. Service systemd (recommandé)

Les modèles sont dans `deploy/` (`jazira-erp.service`, logrotate).
Copiez-les dans `/etc/systemd/system/`, adaptez l’utilisateur et les
chemins, puis :

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now jazira-erp
sudo systemctl status jazira-erp
```

Gardez `WorkingDirectory` à la racine du dépôt : le service de sauvegarde
écrit dans `$BACKUP_DIR` (ou `cwd/backups`) et lit `server/db/schema.sql`
depuis cette racine.

## 8. Application Android (optionnel)

```bash
npm run build
npx cap sync android
cd android
export JAVA_HOME=~/jdk-21
./gradlew assembleDebug        # APK de développement (signature debug)
```

Pour une distribution réelle, signez avec votre propre keystore via les
variables d’environnement `JAZIRA_KEYSTORE_PATH`, `JAZIRA_KEYSTORE_PASSWORD`,
`JAZIRA_KEY_ALIAS`, `JAZIRA_KEY_PASSWORD` — jamais commitées dans le dépôt
(`*.jks`/`*.keystore` sont ignorés par git). Détail et génération de la
keystore : section « Android client » du `README.md`.

## 9. Mises à jour et retour arrière

Voir le §6 du [runbook](production-runbook.md) : sauvegarde préalable,
`git pull --ff-only`, `npm ci`, `npm run build`, `ops:preflight`,
redémarrage, test fumée (connexion, ouverture de caisse, une vente, un
remboursement, rapports). En cas de problème, redéployer le commit
précédent suffit en général (le schéma est additif) ; ne restaurez la
sauvegarde que si une migration est irréversible.

## 10. Jetons d’appareil (rappel sécurité)

Un appareil de caisse reçoit à la connexion (avec `device_id`) un jeton
valable **90 jours glissants**, envoyé en `X-Device-Token`. C’est une
credential caissier complète pour qui le détient (jamais un accès
administrateur). Révocation : **Sécurité & journal** (administrateur),
rotation du PIN du caissier, ou restauration de la base.
