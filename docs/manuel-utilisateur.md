# Manuel utilisateur — JaziraERP (caisse + back-office)

Guide court pour le personnel du magasin. Pour l’installation, la mise à
jour et les sauvegardes, voir le
[guide d’installation](operations/guide-installation.md) et le
[runbook de production](operations/production-runbook.md).

> L’application n’est **pas** un logiciel de caisse certifié (ni NACEF, ni
> El Fatoora). Les mentions fiscales restent à valider avec votre comptable
> avant toute déclaration officielle.

---

## 1. Se connecter

- **Premier démarrage :** l’assistant de configuration demande un PIN
  (4 chiffres) et un mot de passe maître (8 caractères minimum). Le PIN
  devient le premier compte **administrateur** ; conservez le mot de passe
  maître en lieu sûr — il sert aussi à restaurer une sauvegarde.
- **Ensuite :** ouvrez la caisse avec votre PIN. La session caissier dure
  7 jours ; l’appareil reçoit aussi un jeton de 90 jours (renouvelé à
  chaque usage) qui permet de continuer hors-ligne. Une session
  administrateur dure 12 heures (inactivité : 15 minutes).
- Quiconque détient le jeton d’appareil peut agir comme ce caissier :
  ne le partagez pas. Un administrateur peut le révoquer dans
  **Sécurité & journal**.

## 2. La caisse (vente)

- Recherchez par nom, code ou code-barres (touche `/` ou F1). Un scan de
  code-barres ajoute directement l’article.
- Cliquez un article pour l’ajouter. Pour les variantes (tailles…),
  choisissez d’abord l’option, puis l’unité (pièce, pack, kg…).
- La ligne active se modifie dans le panneau de droite : **Quantité**,
  **Prix**, **Remise** (F2 = article libre, F3 = recherche de prix,
  F4 = client).
- Client : bouton client au-dessus du total. « Client passager » convient
  aux ventes sans compte. Portefeuille et crédit exigent un compte client.
- Encaissement : `Ctrl+Entrée`, ou `Ctrl+Maj+Entrée` pour un encaissement
  espèces exact rapide. Le bouton `?` affiche tous les raccourcis.
- **Ticket ou facture :** un ticket est un reçu. Une facture (A4) ajoute
  toujours le droit de timbre de **1,000 DT** ; le total facture est le
  montant TTC **+ 1,000 DT** à régler. Un ticket peut être facturé plus
  tard (facture différée, réservée à l’administrateur).
- Les moyens de paiement activés dépendent des réglages du magasin
  (espèces, carte, chèque, traite, virement, portefeuille, crédit).
  Un chèque ou une traite crée une **créance** : elle n’est payée que
  lorsque l’effet est encaissé.
- Remboursement : depuis l’historique des ventes (back-office) ou les
  outils de la caisse. Un avoir (document AV-…) est créé automatiquement ;
  le stock revient en rayon sauf si vous cochez « ne pas remettre en stock »
  (marchandise endommagée/expirée — motif obligatoire). Un remboursement
  espèces au-delà des espèces réellement reçues exige un administrateur.

### Vente hors-ligne

- Sans serveur, la caisse continue : les ventes sont mises en file et
  synchronisées dès le retour du réseau. Ne fermez pas le navigateur avant
  la synchronisation si la file n’est pas vide (badge « À revoir » /
  compteur de synchronisation dans l’en-tête).
- L’écran d’accueil hors-ligne du back-office affiche : « Le back-office
  nécessite le serveur. La caisse continue hors-ligne. »
- Si le serveur refuse une vente rejouée (ex. solde portefeuille insuffisant
  au moment de la synchronisation), elle reste en **revue** (bouton de la
  file hors-ligne) avec le motif du serveur et le détail de la vente
  d’origine. Un administrateur peut l’**annuler** avec un motif, ou la
  **corriger** (quantités/lignes et règlements) et la renvoyer : la vente
  corrigée part comme un nouvel enregistrement lié à l’original, qui est
  conservé. Un caissier a besoin du PIN d’un responsable pour corriger.

### Ouverture, clôture et comptage aveugle

- Chaque appareil choisit son comptoir (caisse) à l’ouverture. Deux
  appareils sur le même comptoir partagent le tiroir et le comptage :
  utilisez un comptoir différent par appareil.
- À la clôture, comptez physiquement les espèces et saisissez le montant :
  le système ne montre **jamais** le montant attendu avant votre saisie
  (comptage aveugle). Le rapport Z officiel est produit après la clôture
  (et après synchronisation si vous avez fermé hors-ligne).
- Une sortie de caisse importante peut exiger le PIN d’un responsable
  (seuil réglé par le magasin, 100,000 DT par défaut).

## 3. Le back-office

Accès par le menu latéral (sur téléphone : bouton **Menu**, sections
groupées). Les articles marqués « administrateur » exigent une session
administrateur.

| Section | À quoi elle sert |
|---|---|
| Tableau de bord | Totaux du jour (nets de remboursements) et préparation de l’installation |
| Ventes | Historique, réimpressions, factures/BL, remboursements et avoirs |
| Commandes | Commandes clients et conversion en vente |
| Clôtures de caisse | Sessions, rapport Z, écarts après clôture |
| Catalogue & articles | Articles, variantes, prix, codes-barres, stock par emplacement, inventaires, réservations, SAV/garantie |
| Matières premières / Production | Nomenclatures, ordres de production, lots |
| Consignes | Contenants consignés par client |
| Clients & créances | Comptes, portefeuille, dettes, encaissements |
| Fournisseurs & achats | Achats, retours fournisseurs (AVF), dettes fournisseurs |
| Chèques & traites | Effets à encaisser, impayés, annulations |
| Retenues & TEJ | Certificats de retenue à la source et déclarations TEJ |
| Rapports | Ventes, TVA, marges, ancienneté des créances, stock… |
| Caissiers / Sécurité & journal | Comptes, sessions, appareils (jetons), journal d’audit |
| Sauvegardes | Sauvegardes locales et copie externe (USB/NAS) |
| Paramètres | Entreprise, fiscalité, paiements, modules, apparence |

- **Catalogue :** une famille regroupe des variantes (ex. « 1L », « 5L ») ;
  le stock, le prix et le code-barres vivent au niveau de chaque référence
  (SKU). Un article sans famille est normal — pas besoin d’en créer un.
- **Prix toujours TTC.** Les montants s’affichent en dinars à 3 décimales.
- **Périodes clôturées :** une fois un mois verrouillé (Fiscalité), on ne
  peut plus y enregistrer de vente, remboursement ou achat daté dans ce
  mois (les ventes hors-ligne déjà faites sont acceptées et marquées).
- **Documents légaux** (factures, bons de livraison, avoirs) : numérotation
  définitive, jamais supprimés. L’annulation exige un administrateur et un
  motif, et elle est bloquée en période verrouillée.

## 4. Sauvegardes (à ne pas sauter)

1. Dans **Paramètres → Sauvegardes**, indiquez un dossier sur USB/NAS
   monté sur le serveur, cliquez **Tester accès**, puis enregistrez.
2. Activez éventuellement la copie externe automatique à chaque rapport Z.
3. Si vous ne voulez pas de copie externe, cochez explicitement
   « Ignorer la copie externe » — sinon la préparation reste bloquée.
4. Le tableau de bord vous avertit quand la dernière copie externe
   dépasse **48 heures**. Une sauvegarde qui n’existe que sur le PC de la
   caisse n’est pas une sauvegarde.
5. **Restauration :** fermez toutes les caisses avant de restaurer
   (sinon refus `OPEN_SESSIONS`). Sur une installation configurée, le mot
   de passe maître est demandé ; sur une installation jamais configurée,
   un code de récupération à usage unique est écrit dans un fichier
   réservé au serveur à côté de la base.

## 5. Dépannage courant

| Symptôme | Que faire |
|---|---|
| Le back-office affiche « nécessite le serveur » | Le serveur est injoignable : la caisse continue hors-ligne ; vérifiez le serveur, puis « Réessayer » |
| Badge de revue > 0 après reconnexion | Ouvrez la file hors-ligne, lisez le motif, corrigez ou faites annuler par un administrateur |
| « Session verrouillée » | Déverrouillez la caisse (PIN) ou reconnectez-vous |
| Imprimante muette | Vérifiez l’imprimante (allumée, papier), la largeur réglée (58/80 mm), et refaites un ticket test |
| Stock négatif sur un article | Autorisé par défaut (réglage par article) : réceptionnez le stock au plus vite ; les rapports signalent les négatifs |
| Montant attendu inconnu à la clôture | Normal : comptage aveugle. Comptez le tiroir, saisissez, puis confirmez |
| Appareil perdu ou volé | Un administrateur révoque son jeton dans **Sécurité & journal** ; changez aussi le PIN du caissier concerné |

---

*Licence : MIT — voir le fichier `LICENSE` à la racine du dépôt.*
