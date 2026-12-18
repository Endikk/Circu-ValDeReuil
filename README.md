# Circu Val-de-Reuil : priorités et pièges

Site statique pour repérer les priorités à droite, ronds-points, stops et zones d'attention autour du centre d'examen de Val-de-Reuil (zone de 30 min).

- `pipeline/` : récupération des données OpenStreetMap et détection des carrefours
- `data/curated/` : points validés à la main (jamais écrasés)
- `web/` : le site (Vite, TypeScript, MapLibre GL JS)
- `.github/workflows/update.yml` : mise à jour mensuelle automatique et déploiement GitHub Pages

Les priorités à droite sont déduites d'OpenStreetMap : elles sont à vérifier sur le terrain.

## Mise en ligne

Dans les réglages du dépôt : Settings, Pages, Source : **GitHub Actions**.
Puis onglet Actions, workflow « Mise à jour et déploiement », bouton Run workflow.

## Utilisation

- **Hors-ligne** : ouvre le site une fois avec du réseau, il reste ensuite utilisable sans connexion (le satellite a besoin du réseau). Sur téléphone, « Ajouter à l'écran d'accueil » l'installe comme une application.
- **Corriger un point** : dans la fiche d'un point, le lien « Corriger ce point » ouvre un ticket GitHub pré-rempli.
- **Ajouter un piège connu** : écris-le dans `data/curated/points.yml` (format décrit en commentaire dans le fichier). Il n'est jamais écrasé par la mise à jour automatique.
- **Développement** : `npm test` lance les tests, `npm run data` récupère les données (Overpass), `npm run dev` lance le site en local.
