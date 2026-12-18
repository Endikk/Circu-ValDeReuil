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
