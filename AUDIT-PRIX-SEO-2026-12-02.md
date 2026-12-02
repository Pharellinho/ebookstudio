# Plan EbookStudio : prix « comme getebook » et site propre pour le SEO

*Audit en lecture seule, 2 déc. 2026. Aucun fichier modifié.*

**Deux faits d'abord.** (1) Le CLAUDE.md n'est plus à jour : la production (commit eb24e06) affiche déjà la nouvelle landing, avec l'ancienne grille « Studio $29 / Studio Plus $49 », et non plus le site waitlist. Aucune offre fondateur à $19 n'apparaît sur les pages en ligne. (2) La branche `credits-wip` reprend **déjà presque exactement** le système de getebook. Pour les prix, il reste surtout à rendre les textes honnêtes. Côté SEO, le plus urgent est de **déployer la branche**, une fois corrigés quelques bloquants.

---

## 1. PRIX

### Le système getebook.ai (vu le 2 déc. 2026)
- **Un seul plan payant, Pro**, facturé au mois. Pas d'option annuelle sur la page de prix.
- **Six paliers** : $29/300 crédits (« Most Popular »), $39/500, $49/750, $59/1000, $79/1500, $99/2000. Toutes les fonctions sont incluses dans chaque palier.
- **Coût en crédits par ebook** (création / régénération) : Lead Magnet 25/13, Research Report 30/15, How-To 35/18, Workbook 35/18, Course 45/23, Novel 60/30.
- **Gratuit** : on construit et on prévisualise sans payer, sans carte. Télécharger demande Pro.
- **Règles** : les crédits repartent à zéro chaque mois, rien n'est reporté. Une montée de palier se paie au prorata. Le site promet « Downgrade or cancel in one click ». Après résiliation, l'accès reste ouvert jusqu'à la fin de la période payée. Aucun remboursement.
- **Rien n'est publié** pour les couvertures, les images ou les livres de coloriage. Pas de recharge de crédits sur la page de prix.
- **Côté marketing** : témoignages invérifiables avec des revenus, et un calcul gonflé (« 2 ventes à $14.99 paient le plan »).

### Leur système et le nôtre (branche)
| Point | getebook | Nous (branche) | Écart |
|---|---|---|---|
| Plans | Pro seul, 6 paliers | Free + Pro, mêmes 6 paliers | aucun sur les prix |
| Crédits par format | 25/30/35/35/45/60 | identiques, plus Coloriage à 40 | aucun |
| Régénération | colonne « Regen » (environ la moitié du prix) | **pas développée**, mais le texte la promet | **à corriger** |
| Couvertures / coloriage / réécriture | non publiés | 15 / 40 / 3, encore **PROPOSÉS** | à valider |
| Gratuit | aperçu gratuit, téléchargement payant | 1 ebook complet lisible à l'écran, export avec Pro | équivalent, plus clair chez nous |
| Annuel | non | non | aucun |
| Report des crédits | non | non | aucun |
| Montée de palier | au prorata | au prorata (pas dit dans la FAQ) | une phrase à ajouter |
| Descente de palier | « en un clic » | impossible : il faut résilier puis se réabonner | **le texte promet trop** |
| Résiliation | accès jusqu'à la fin de la période (dans la FAQ) | rien dans la FAQ de la page de prix | à ajouter |
| Recharges | non (seulement évoquées dans leurs CGU) | non | aucun |
| Remboursement | jamais | jamais, sauf obligation légale, et crédits rendus si une génération échoue | on garde |
| Choix du palier | grille de 6 cartes cliquables | menu déroulant | cosmétique |
| Calcul de rentabilité | gonflé (prix public) | honnête (redevance KDP de 70 %) | **on garde le nôtre** |

### Recommandation : ce qu'il faut changer
1. **Ne pas toucher aux prix ni aux crédits.** Ils sont déjà identiques.
2. **Régénération**, ma décision :
   - **Maintenant** : aucune colonne « Regen ». Remplacer « Regenerate anything for a fraction of the credits » par ce qui existe vraiment : modifier le texte gratuitement dans le studio, et relancer 3 couvertures pour 15 crédits. Faire de même dans how-it-works, for-authors et les CGU.
   - **Plus tard** : développer la régénération d'un chapitre au prix de `regenCredits` (13/15/18/18/23/30, comme getebook), et **seulement ensuite** ajouter la colonne.
3. **Pharell valide les trois prix proposés** : relance de couvertures 15, livre de coloriage 40, réécriture de chapitre 3. Les publier ensuite sous le tableau, dans une ligne « Autres actions ». Le coloriage à 40 est déjà affiché publiquement alors qu'il n'est pas validé.
4. **Descente de palier** : en attendant, changer le badge en « Move up a tier anytime (prorated), cancel anytime ». Plus tard, pour faire comme getebook, programmer la descente à la date de renouvellement (Stripe schedule). ⚠️ Cela touche la facturation, sur laquelle une autre équipe travaille en ce moment : à coordonner.
5. **Ajouter à la FAQ de la page de prix** :
   - « Can I cancel anytime? » (Pro et crédits restent actifs jusqu'à la fin du mois payé ; à vérifier en conditions réelles avant de l'écrire) ;
   - la phrase sur le prorata ;
   - « Do unused credits roll over? » en question séparée ;
   - « Une génération qui échoue rend ses crédits ».
6. **Liste Pro** : ajouter « Credits refresh every month ». Ne jamais écrire « unlimited exports », car l'export est limité à 5 par heure. Ne pas ajouter « Priority support » ni « Analytics » puisque ces fonctions n'existent pas.
7. **Choix du palier** (optionnel) : remplacer le menu déroulant par une grille de 6 cartes aux couleurs miel, et un bouton « Get Pro · $29/mo ».

### Ce qu'on garde différent, et pourquoi
- **La carte Free avec la limite « 1 livre »** : c'est plus honnête, et c'est notre meilleure accroche.
- **Le calcul de rentabilité honnête** : pas de chiffres gonflés.
- **Aucun témoignage ni « 12 000+ creators »**, et pas de badge « Most popular » tant qu'il n'y a pas de vraies données (règle du projet).
- **Pas d'offre annuelle ni de recharges** : getebook n'en vend pas non plus.
- **Le titre « Your first book is free »** : il correspond mieux à « income, not software ».

**Non vérifiable** : comment getebook gère vraiment une descente de palier ; si ses packs ponctuels et son offre annuelle existent (ils ne sont mentionnés que dans ses CGU) ; ses coûts cachés pour les couvertures et le coloriage ; certaines réponses de sa FAQ, chargées en JavaScript. Chez nous, il reste à tester connecté que les crédits restent utilisables après une résiliation.

---

## 2. SEO : ce qui est faux aujourd'hui EN LIGNE, et ce qui est faux seulement dans la BRANCHE

### En ligne aujourd'hui (ce que Google voit)
1. **CRITIQUE** : /terms dit « There is no free plan », alors que /pricing et l'accueil disent « first book free ».
2. **ÉLEVÉ** : la FAQ de l'accueil **et** son FAQPage JSON-LD répondent « Is there a free plan? → No ».
3. **ÉLEVÉ** : /pricing montre encore l'ancien modèle (Studio / Studio Plus, colonne Régénération, calcul gonflé à $121, schéma 29–49 sur 2 offres).
4. **ÉLEVÉ** : aucune page publique n'est mise en cache (`private, no-store`, MISS). Toutes sont recalculées à chaque visite, à cause de Clerk dans l'en-tête.
5. Autres textes obsolètes : « six formats » alors qu'il y en a 7, « 8 lead magnets » au lieu de 12, coloriage « EPUB/DOCX », titre de l'accueil avec la marque en double, /welcome « You are on the list ».

**Tout cela est corrigé dans la branche** : il suffit de la déployer. Si le déploiement doit attendre plus de quelques jours, corriger seulement la phrase des CGU directement sur `main`.

### Faux en ligne ET dans la branche (à corriger avant de déployer)
- **ÉLEVÉ** : l'image de partage (OG/Twitter) affiche toujours « Join the waitlist ».
- **ÉLEVÉ** : toutes les pages partagent le titre, la description et l'URL OG de l'accueil. Les articles de blog n'ont pas d'image OG.
- **ÉLEVÉ** : la politique de confidentialité décrit encore la waitlist, le parrainage et l'offre fondateur. La date « Last updated » est fausse (c'est la date du jour).
- **ÉLEVÉ, contenu** : les articles de blog sont trop maigres (environ 200 mots, affichés « 7 min read »). Les 7 pages de formats sont des copies de gabarit (environ 40 mots uniques chacune).
- **MOYEN** : page 404 nue ; lastmod du sitemap faux ; meta description de l'accueil sans « first book free » ; maillage interne faible ; pages qui se font concurrence ; titres et H1 sans mot-clé ; e-mail de contact Gmail avec la faute « studiai ».
- **BAS** : SearchAction inexistante ; robots qui bloque des pages déjà en noindex ; favicon.ico absent ; fichiers inutiles dans public/ ; hiérarchie des titres H1/H2/H3 ; « Chapters 12–16 » sur le coloriage ; « Instagram/TikTok » présentés comme des boutiques ; pas de BreadcrumbList.

### Faux seulement dans la branche (nouveau modèle)
- **ÉLEVÉ** : promesse « Regenerate anything » alors que la fonction n'existe pas.
- **ÉLEVÉ** : CGU décalées par rapport à la facturation réelle (clause waitlist, recharges « if offered », prorata et descente non décrits, crédits à 0 en cas d'impayé).
- **ÉLEVÉ** : le roman est annoncé à « 150–300 pages », mais le générateur en produit environ 120. Les exemples de l'accueil (142 et 22 pages) sortent des fourchettes des formats.
- **MOYEN** : le badge « Change tier » laisse croire qu'on peut descendre de palier ; le prix du coloriage (40) est publié sans être validé.
- **ÉLEVÉ, performance** : Clerk est chargé sur toutes les pages publiques (environ 130 Ko br de plus, plus 160 Ko de chunks).
- **MOYEN, performance** : page-flip chargé d'office ; une couverture située sous la ligne de flottaison est préchargée en priorité ; 4 polices préchargées partout ; platforms.tsx est un composant client sans raison.

---

## 3. Ordre de travail recommandé
1. **Décisions de Pharell (30 min)** : valider 15 / 40 / 3 ; choisir l'option « pas de colonne Regen pour l'instant » ; choisir le slogan (« Write it once… » ou « Create once, get paid forever ») ; choisir l'adresse e-mail de contact.
2. **Bloquants à corriger dans la branche avant le déploiement (1 à 2 jours)** :
   - textes sur la régénération et la descente de palier, et FAQ de la page de prix ;
   - réécriture des CGU et de la confidentialité, avec des dates réelles ;
   - image OG « Start your first book » ;
   - OG/Twitter propres à chaque page ;
   - pages du roman et exemples réalistes ; suppression de « unlimited » ; e-mail unique.
   - Puis `npm run build`, et vérifier /, /pricing, /ebook-types, /sitemap.xml et /robots.txt.
3. **Déployer la branche.** Cela corrige les 5 problèmes visibles en ligne et active le cache. Ensuite : `curl -I` pour vérifier le HIT du cache, et demander la réindexation de /, /pricing et /terms dans Search Console.
4. **Performance (1 jour, risqué)** : sortir Clerk des pages publiques, puis tester à la main la connexion, l'inscription, la déconnexion et « Open studio ». Charger page-flip à la demande, retirer le preload d'image, mettre preload:false sur 2 polices.
5. **Contenu (plusieurs semaines)** : enrichir les 7 pages de formats (600 à 1 000 mots, titres pensés pour la recherche). Étoffer les 3 articles ou les passer en noindex. Créer une page « make money selling ebooks ». Ajouter des liens internes depuis l'accueil et le menu.
6. **Finitions** : page 404 de marque, lastmod réel, données structurées (offres par palier, Breadcrumb, retrait de la SearchAction), robots, favicon, nettoyage de public/ et du code waitlist (avec l'accord de Pharell).
7. **Plus tard** : régénération de chapitre puis colonne Regen ; descente de palier programmée ; grille de cartes pour le choix du palier.