# Phase 5 — hardware validation checklist (owner-executed)

> Status: **prepared, not executed.** No physical hardware was available in
> the audit environment, so no item below is claimed verified. The shop
> printer is a **POS58** (58 mm thermal ESC/POS) — earlier documents that
> named an “MPT-II” as the tested model were wrong and have been corrected
> (README). Fill in Date / Résultat / Notes per line during the handover
> session, then this file becomes the evidence record.

Preparation: deployed server reachable from the test devices
(Tailscale/VPN or shop LAN per your network policy), POS58 loaded with
58 mm paper, drawer connected, scanner paired/charged, Android phone with
the APK installed, a test counter/cashier session you can afford to
mess up, and this file open.

## 1. POS58 thermal printer — browser (PC)

- [ ] Caisse → one cash sale → **Imprimer le ticket** (browser path).
  Ticket prints complete: accents lisibles (café, reçu, €/– symbols where
  used), articles/prix alignés sur 58 mm, total, tender, rendu, coupe propre.
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Rapport X (intérimaire) et rapport Z (clôture) s’impriment lisibles
  et complets (toutes les lignes de règlement).
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Réglage largeur (Paramètres → Documents, 58 vs 80 mm) : le 58 mm est
  bien sélectionné ; un ticket forcé en 80 mm déborde (contrôle négatif).
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________

## 2. POS58 via Android (Bluetooth)

- [ ] Appairer la POS58 dans les réglages Android ; noter le nom Bluetooth
  affiché exactement : ______________________
  (Le code cherche d’abord un appareil nommé « MPT-II » puis prend le
  premier appareil appairé — voir le finding ci-dessous.)
- [ ] Depuis l’application Android : impression d’un ticket de test.
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Impression après redémarrage de l’app (reconnexion automatique).
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________

## 3. Tiroir-caisse

- [ ] Le tiroir s’ouvre après une vente espèces.
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Le tiroir **ne** s’ouvre pas après une vente 100 % carte/portefeuille.
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Ouverture manuelle (Outils → tiroir) exige le PIN responsable
  selon le réglage d’approbation.
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________

## 4. Lecture de codes-barres

- [ ] Douchette USB (mode clavier) : scan d’un article → ajouté au panier,
  sans double scan ni perte de focus après l’ouverture d’un dialogue.
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Scan d’un code-barres **pack** (ex. pack de 6) : quantité/colis corrects.
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Scanner caméra (Outils → Scanner caméra) sur Android : autorisation,
  lecture, ajout au panier.
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________

## 5. Téléphone Android — parcours complet

- [ ] Installation de l’APK signé (build de production, pas debug), premier
  lancement, URL du serveur enregistrée.
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Connexion caissier, ouverture de session sur un comptoir dédié au
  téléphone (pas celui du PC).
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Vente en ligne complète (article, client portefeuille, encaissement).
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Mode avion : vente hors-ligne encaissée, puis retour réseau →
  synchronisation unique (vérifier dans l’historique : un seul ticket,
  stock déduit une fois).
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Clôture hors-ligne (comptage aveugle), puis rapport Z après sync.
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________

## 6. Coupure de courant / redémarrage serveur

- [ ] Pendant une vente en cours sur le PC : couper l’alimentation du
  serveur (ou `systemctl stop jazira-erp` en test), redémarrer.
  Attendu : la vente est soit totalement enregistrée, soit absente —
  jamais à moitié ; la session de caisse est intacte ou proprement
  fermée ; les totaux Z concordent après rapprochement.
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________
- [ ] Couper le réseau pendant une synchronisation hors-ligne, restaurer :
  aucune vente en double, aucune perte (file de revue si refus).
  Date: ______ Résultat: ☐ OK ☐ Échec — Notes: ______________________

## Finding code (correction proposée, non appliquée — approbation requise)

`src/services/hardware/nativeSpp.ts` cherche par défaut un appareil nommé
**« MPT-II »** (`autoConnect(nameHint = 'MPT-II')`, message
« Appairez la MPT-II… »), avec repli sur le premier appareil appairé —
ce qui rend le cas mono-imprimante fonctionnel mais peut sélectionner la
mauvaise imprimante si plusieurs appareils sont appairés, et affiche un
modèle erroné à l’utilisateur. Correction proposée (uniquement si vous
approuvez) : défaut `POS58` + message neutre (« l’imprimante
thermique »). Aucun changement de code n’a été fait dans cette passe.
