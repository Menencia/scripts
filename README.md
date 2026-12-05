# Scripts

Userscripts pour [Tampermonkey](https://www.tampermonkey.net/).

| Script | Installation |
| --- | --- |
| **Swords and Shrugs : meilleure offre XP**<br>À la [taverne](https://swordsandshrugs.com/tavern), met en évidence l'offre qui rapporte le plus d'XP par point de Motivation, parmi celles que ta Motivation permet de payer. Au survol de « Accepter », un popup détaille les ratios XP et Or, et l'objet éventuellement promis. | [➡️ Installer](https://raw.githubusercontent.com/Menencia/scripts/main/swordsandshrugs-best-xp/swordsandshrugs-best-xp.user.js) |
| **Swords & Shrugs — Suivi des combats**<br>Dans l'[arène](https://swordsandshrugs.com/arena?tab=fight), enregistre tes défis et leur vainqueur, puis affiche sur chaque adversaire ta chance de victoire et met en évidence le meilleur choix. Un rapport donne le bilan des 10 derniers jours, avec synchronisation facultative entre ordinateurs via un gist GitHub. | [➡️ Installer](https://raw.githubusercontent.com/Menencia/scripts/main/swordsandshrugs-arena-fights/swordsandshrugs-arena-fights.user.js) |

## Développement

- Chaque script a son dossier, avec deux fichiers :
  - `<nom>.user.js` : le script publié. Tampermonkey le met à jour tout seul depuis la branche `main` (via `@updateURL` / `@downloadURL`), ce qui suppose que le repo reste public. Pour forcer la vérification : *Tableau de bord → Vérifier les mises à jour*.
  - `<nom>.loader.user.js` : loader de dev qui charge la copie locale (`@require file://…`) à chaque rechargement de page. Il faut autoriser l'accès aux URL de fichiers pour Tampermonkey dans les réglages de l'extension, et adapter le chemin du `@require` à l'ordinateur.
- **Publier** : incrémenter `@version` dans l'en-tête du script (sinon Tampermonkey ne propose pas la mise à jour), commit, puis `git push` sur `main`.
- **Nouveau script** : créer son dossier sur le même modèle, faire pointer `@updateURL` / `@downloadURL` vers `https://raw.githubusercontent.com/Menencia/scripts/main/<dossier>/<nom>.user.js`, et l'ajouter au tableau ci-dessus.
- Ne pas renommer un fichier `.user.js` déjà publié : les copies installées ne trouveraient plus leurs mises à jour.
