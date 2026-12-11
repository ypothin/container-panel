# Container Panel

[English](README.md) · **Français**

Extension GNOME Shell pour gérer vos conteneurs **Podman** et **Docker** depuis la barre du haut :
voir ce qui tourne, combien de ressources ça consomme, et démarrer, arrêter, ouvrir un shell ou lire
les logs en deux clics.

<p align="center">
  <img src="docs/screenshot-menu.png" alt="Menu de l'extension : un projet compose « shop » déplié avec ses services db et web, les stats CPU et RAM, et les actions du conteneur web" width="360">
</p>

## Fonctionnalités

**Vue d'ensemble**
- Icône dans la barre du haut avec le nombre de conteneurs actifs.
- Liste mise à jour **en temps réel**. Le menu reste ouvert pendant les changements.
- Une pastille indique l'état d'un coup d'œil : verte (actif), jaune (en pause, ou santé en cours
  de vérification), orange (unhealthy), grise (arrêté), cercle vide (jamais démarré).
- Pour chaque conteneur : état, image, uptime, santé (healthcheck), ports publiés.
- Podman et Docker en même temps si les deux sont présents.

**Ressources**
- CPU et mémoire sur chaque conteneur actif. Le sous-menu ajoute le nombre de processus et le trafic réseau.
- Comme dans `docker stats`, 100 % représente un cœur entier.
- Les stats ne sont demandées que **pendant que le menu est ouvert**.

**Actions**
- Démarrer, arrêter, redémarrer, mettre en pause ou reprendre.
- Ouvrir un shell dans le conteneur, ou suivre ses logs, dans votre terminal.
- Ouvrir un port publié dans le navigateur.
- Copier l'identifiant du conteneur.
- **Supprimer** un conteneur arrêté, après confirmation. La boîte rappelle ce qui est perdu (les
  fichiers modifiés dans le conteneur) et ce qui est gardé (l'image, les volumes nommés). Une case
  permet de supprimer aussi ses volumes anonymes, décochée par défaut. Un conteneur en cours
  d'exécution n'a pas cette action : il faut d'abord l'arrêter. Si un autre conteneur en dépend
  (`--requires`), Podman refuse et le message indique lequel supprimer d'abord.

**Images et volumes**
- Deux sous-menus en bas du menu, avec le nombre et la taille totale.
- Chaque image ou volume affiche sa taille et les conteneurs qui l'utilisent, même arrêtés.
- Ce qui n'est utilisé par aucun conteneur peut être supprimé : un premier clic sur la corbeille
  affiche « Supprimer ? », un second clic dans les 4 secondes confirme. Rien n'est jamais forcé : une
  image ou un volume encore utilisé n'a pas de bouton, et le moteur refuserait de toute façon.
- Supprimer une image taguée retire ce tag. L'image elle-même disparaît quand c'était son dernier tag.

**Notifications**
- Un conteneur **s'arrête anormalement** : plantage (code de sortie autre que 0 ou qu'un signal d'arrêt),
  ou tué par manque de mémoire. La notification propose **Show logs** et **Restart**.
- Un conteneur **reste unhealthy** pendant 20 s. Une base qui rate quelques checks pendant son
  démarrage ne déclenche rien.
- Les arrêts demandés depuis l'extension ne sont jamais signalés. Un conteneur qui plante en boucle
  n'est signalé qu'une fois toutes les 2 minutes.

**Projets compose et pods**
- Les conteneurs sont regroupés par projet compose (docker compose ou podman-compose) et par pod Podman.
- Pour chaque groupe : nombre de conteneurs actifs (`2/3`) et stats cumulées. On replie ou déplie le groupe d'un clic sur son en-tête.
- Les boutons ▶ et ■ démarrent ou arrêtent tout le groupe **dans l'ordre des dépendances**. Au démarrage, l'extension attend qu'une base soit « healthy » avant de lancer l'application qui en dépend. L'arrêt se fait dans l'ordre inverse.
- Les services s'affichent sous leur nom de service compose. Le conteneur technique « infra » des pods est masqué.

## Prérequis

- **GNOME Shell 51**.
- **Podman 4 ou plus récent** (rootless ou rootful), et/ou **Docker**.
- **L'API du moteur doit être accessible par son socket** :
  - Podman rootless : `systemctl --user enable --now podman.socket`. L'extension propose aussi un bouton pour l'activer.
  - Docker : être membre du groupe `docker`, ou utiliser Docker rootless.
- Un terminal pour le shell et les logs. Par défaut c'est Ptyxis, qu'on peut changer dans les préférences.

L'extension cherche les sockets dans cet ordre : `$DOCKER_HOST` (s'il pointe vers un socket Unix),
`$XDG_RUNTIME_DIR/podman/podman.sock`, `$XDG_RUNTIME_DIR/docker.sock`, `/var/run/docker.sock`,
puis `/run/podman/podman.sock`.

## Installation

### Depuis les sources

```bash
git clone <url-du-dépôt> container-panel
cd container-panel
tools/install-dev.sh
```

Le script crée un lien dans `~/.local/share/gnome-shell/extensions/` et compile le schéma des réglages.
Ensuite, **déconnectez-vous et reconnectez-vous** : sous Wayland, GNOME Shell ne charge une nouvelle
extension qu'à l'ouverture de session. Activez-la ensuite :

```bash
gnome-extensions enable container-panel@th3_cre4tor
```

### Depuis une archive

```bash
tools/pack.sh                                   # crée dist/container-panel@th3_cre4tor.shell-extension.zip
gnome-extensions install --force dist/container-panel@th3_cre4tor.shell-extension.zip
```

Puis déconnexion, reconnexion et `gnome-extensions enable`, comme ci-dessus.

## Utilisation

- **Cliquez sur l'icône** pour ouvrir la liste. Les conteneurs actifs apparaissent en premier.
- **Cliquez sur un conteneur** pour voir ses détails et ses actions.
- **Cliquez sur l'en-tête d'un groupe** pour le replier ou le déplier. Les boutons ▶ et ■ agissent sur tout le groupe.
- Pendant une action, le conteneur indique ce qui se passe : « stopping… », ou « waiting for db… » quand il attend une dépendance.
- En cas d'échec, une notification explique pourquoi, par exemple « mig exited with code 3 ».

## Préférences

Ouvrez-les depuis le menu (**Preferences**) ou avec `gnome-extensions prefs container-panel@th3_cre4tor`.

| Réglage | Effet | Valeur par défaut |
|---|---|---|
| Container engine | Moteurs affichés : tous ceux trouvés, Podman seul ou Docker seul | Auto |
| Top bar icon | Icône de la barre du haut, parmi plusieurs dessins ou celle de votre thème d'icônes | Conteneur vertical |
| Show stopped containers | Afficher aussi les conteneurs arrêtés | Oui |
| Container stopped unexpectedly | Notifier les plantages et les manques de mémoire | Oui |
| Container became unhealthy | Notifier un conteneur resté unhealthy 20 s | Oui |
| Terminal command | Terminal lancé pour le shell et les logs, appelé ainsi : `<terminal> -- <commande>` | `ptyxis` |

## Ressources et confidentialité

- L'extension ne parle qu'au **socket local** du moteur : aucun accès réseau, aucune donnée envoyée ailleurs.
- **Au repos, rien n'est interrogé en boucle.** Les changements arrivent par le flux d'événements du moteur, et la liste n'est relue que lorsqu'un événement la modifie.
- Les stats ne sont demandées que pendant que le menu est ouvert, une fois toutes les 2 s.
- Les images et volumes sont relus à chaque ouverture du menu (quatre requêtes par moteur), pas en continu.
- Si le moteur s'arrête, l'extension se reconnecte toute seule. Elle réessaie après 1 s, puis attend un peu plus à chaque échec, jusqu'à 30 s au maximum. Elle réessaie aussi immédiatement à chaque ouverture du menu.

## Dépannage

| Symptôme | Solution |
|---|---|
| « No container engine reachable » | Le socket n'est pas actif : `systemctl --user enable --now podman.socket`, ou bouton « Enable Podman socket » dans le menu |
| Docker n'apparaît pas | Vérifier l'accès au socket : `docker ps` doit marcher sans `sudo` (groupe `docker`) |
| L'extension n'apparaît pas après installation | Se déconnecter puis se reconnecter (Wayland), puis `gnome-extensions enable …` |
| « Open shell » ou « Follow logs » n'ouvre rien | Régler le terminal dans les préférences. Il doit accepter `-- <commande>` (Ptyxis, GNOME Console, GNOME Terminal) |
| Une modification du code n'est pas prise en compte | GNOME Shell garde le code en mémoire : se reconnecter, ou tester avec `tools/run-nested.sh` (voir Développement) |
| Autre problème | Les logs : `journalctl -f -o cat /usr/bin/gnome-shell` |

**Limites connues**
- Pour un projet **podman-compose**, les conditions « healthy » de `depends_on` ne sont pas enregistrées sur les conteneurs. « Tout démarrer » attend donc seulement que les dépendances soient démarrées.
- L'option compose `restart: true` n'est pas gérée. Elle sert à redémarrer les conteneurs dépendants quand une dépendance redémarre.
- Un `docker stop` ou `podman stop` lancé en ligne de commande sur une application qui sort avec un
  code d'erreur quand elle reçoit SIGTERM est signalé comme un plantage. Depuis l'extension, ce n'est
  pas le cas.
- Pendant que le menu est ouvert, le texte d'uptime (« Up 5 minutes ») n'est pas mis à jour. Il est rafraîchi à chaque ouverture.

## Langues

L'interface est disponible en **anglais** (langue source) et en **français**. Elle suit la langue de
votre session. Les textes d'état rédigés par le moteur lui-même (« Up 3 hours », « Exited (0) 5 minutes
ago ») restent en anglais.

## Développement

### Architecture

Deux choix structurants : l'extension parle aux moteurs par l'**API REST compatible Docker sur leur
socket Unix** (un seul client pour Podman et Docker, pas d'analyse de la sortie des commandes,
événements en direct), et « tout démarrer / tout arrêter » suit l'**ordre des dépendances** que
docker compose et podman-compose enregistrent sur les conteneurs.

```
extension.js            enable() / disable()
prefs.js                préférences (libadwaita)
po/                     traductions (gettext)
backend/
  client.js             API compatible Docker sur socket Unix (libsoup 3)
  detect.js             recherche des sockets, activation de podman.socket
model/
  store.js              état en direct : flux /events → relecture de la liste → signal 'changed'
  stats.js              stats CPU/RAM, uniquement menu ouvert
  grouping.js           regroupement par projet compose / pod
  dependencies.js       lecture des dépendances, vagues de démarrage
  groupRunner.js        tout démarrer / tout arrêter dans l'ordre des dépendances
  alerts.js             ce qui mérite une notification (plantage, mémoire, unhealthy)
  resources.js          lignes des sous-menus images et volumes
  ports.js              lien navigateur d'un port publié (IPv6, UDP)
ui/
  indicator.js          bouton de la barre du haut et menu
  containerItem.js      ligne d'un conteneur et son sous-menu
  groupItem.js          en-tête d'un projet compose ou d'un pod
  notifier.js           notifications GNOME avec actions
  removeDialog.js       confirmation avant suppression d'un conteneur
  resourcesMenu.js      sous-menus images et volumes
  style.js              opacités communes
icons/                  icônes symboliques de la barre du haut
schemas/                schéma GSettings
```

`backend/` et `model/` n'importent rien de GNOME Shell : ils se testent avec `gjs` seul.

### Tester sans se déconnecter

```bash
sudo dnf install mutter-devkit   # une fois
tools/run-nested.sh              # GNOME Shell dans une fenêtre, avec le code actuel
tools/run-nested.sh --reset      # idem, en repartant des réglages par défaut
```

Fermez la fenêtre et relancez pour tester la dernière version. Les réglages de ce Shell en fenêtre
sont dans une base dconf séparée (`~/.config/dconf/container_panel_nested`) : votre session n'est pas modifiée.

### Traductions

Les textes sont extraits avec gettext dans `po/container-panel.pot`. Chaque langue a son fichier
`po/<langue>.po`.

```bash
tools/update-po.sh      # après avoir modifié des textes : met à jour le .pot et les .po
tools/compile-po.sh     # compile vers locale/ (fait aussi par install-dev, run-nested et pack)
```

Pour ajouter une langue :
`msginit --locale=de_DE.UTF-8 --input=po/container-panel.pot --output=po/de.po`, puis traduire le fichier.

### Vérification du code (lint)

ESLint vérifie le code avec ses règles recommandées, adaptées à GJS (configuration dans
`eslint.config.js`). Il faut Node.js, utilisé seulement pour le développement : rien de Node n'entre
dans l'extension.

```bash
npm install        # une fois : installe ESLint dans node_modules/
npm run lint
```

### Tests

```bash
gjs -m tests/grouping.js                   # tests unitaires : regroupement
gjs -m tests/dependencies.js               # tests unitaires : dépendances et vagues
gjs -m tests/alerts.js                     # tests unitaires : détection des notifications
gjs -m tests/resources.js                  # tests unitaires : images et volumes
gjs -m tests/ports.js                      # tests unitaires : liens des ports
gjs -m tests/smoke.js [--events 30]        # client contre le moteur réel (et flux d'événements)
gjs -m tests/store.js 30                   # affiche chaque changement du store
gjs -m tests/stats.js 10                   # stats des conteneurs actifs
gjs -m tests/runner.js start|stop PROJET   # démarre / arrête un projet compose, avec chronologie
tests/run-headless.sh                      # test de bout en bout dans un GNOME Shell headless isolé
```

`tests/run-headless.sh` lance un GNOME Shell sans écran, avec son propre bus D-Bus, son dconf et son
dossier d'extensions. Une extension de test (`tests/harness@container-panel`) y pilote le vrai menu :
actions, groupes, dépendances, notifications, images et volumes, suppression, désactivation puis réactivation. Le script crée des conteneurs de test
sur le Podman local ; supprimez-les ensuite :

```bash
podman rm -f cp-test cp-demo-web-1 cp-demo-db-1 cp-dc-web-1 cp-dc-mig-1 cp-dc-db-1 \
  cp-crash cp-oom cp-unh cp-term cp-vol-ctr cp-rm-app cp-rm-db
podman volume rm cp-vol-used cp-vol-unused
```

### Intégration continue et versions

Les GitHub Actions (`.github/workflows/`) tournent dans un conteneur Fedora 45, qui fournit GNOME Shell 51 :

- **CI** (à chaque push et pull request) : `tools/ci.sh`, c'est-à-dire lint, tests unitaires,
  scripts shell, compilation stricte du schéma, traductions (complètes, modèle à jour avec le code)
  et construction de l'archive. L'archive est jointe au run. `tools/ci.sh` donne le même résultat en local.
- **Release** (sur un tag `v*`) : les mêmes vérifications, puis une release GitHub avec l'archive jointe.
- **Dependabot** met à jour les actions et ESLint, une fois par mois.

Les tests qui ont besoin d'un moteur en marche (`tests/run-headless.sh`, `tests/smoke.js`…) ne sont pas lancés par la CI.

Pour publier une version : mettre à jour `version-name` dans `metadata.json`, commiter, puis

```bash
git tag v0.2.0 && git push origin v0.2.0
```

La release échoue si le tag ne correspond pas à `version-name`.

## Feuille de route

- [x] Liste en temps réel, actions, ports, shell et logs
- [x] Stats CPU et RAM
- [x] Regroupement compose / pod, démarrage et arrêt dans l'ordre des dépendances
- [x] Notification quand un conteneur s'arrête anormalement ou reste unhealthy
- [x] Traduction française (et anglais, langue source)
- [x] Images et volumes : taille, utilisation, suppression de ce qui est inutilisé
- [x] Suppression de conteneur avec confirmation
- [ ] Publication sur extensions.gnome.org

## Licence

[GNU GPL version 2 ou ultérieure](LICENSE) (`GPL-2.0-or-later`), comme GNOME Shell.

L'extension est un logiciel libre et gratuit : vous pouvez l'utiliser, l'étudier, la modifier et la
redistribuer. Une version modifiée que vous distribuez doit rester sous la même licence, avec son code
source.
