# container-panel

> Nom provisoire.

Extension GNOME Shell (51+) pour un accès rapide aux conteneurs **Podman** et **Docker** depuis la barre du haut.

## Fonctionnalités (v0.1)

- Nombre de conteneurs actifs dans le panneau
- Liste **en temps réel** (flux `/events`) pour chaque moteur détecté : statut, image, uptime, santé, projet compose
- Reconnexion automatique si le moteur redémarre (backoff 1 → 30 s, immédiat à l'ouverture du menu)
- Le menu se met à jour sans se refermer (éléments réutilisés)
- Stats CPU / RAM sur chaque conteneur actif, détail (processus, réseau) dans le sous-menu.
  Demandées toutes les 2 s **uniquement quand le menu est ouvert**
- Regroupement par **projet compose** (labels de docker compose / podman-compose) et par **pod** Podman :
  en-tête repliable avec nombre de conteneurs actifs, stats cumulées, boutons « tout démarrer / tout arrêter ».
  Les services sont affichés sous leur nom de service ; le conteneur « infra » des pods est masqué
- Démarrer / arrêter / redémarrer / mettre en pause, avec état « arrêt en cours… »
- Ports cliquables (ouverts dans le navigateur)
- Ouvrir un shell (`exec -it`) ou suivre les logs dans le terminal
- Copier l'ID
- Bouton pour activer `podman.socket` s'il est inactif

## Architecture

Voir [docs/adr/0001-backend-api-socket.md](docs/adr/0001-backend-api-socket.md).

```
extension.js          enable()/disable()
backend/client.js     API compatible Docker sur socket Unix (Soup 3) — sans dépendance au Shell
backend/detect.js     détection des sockets, activation de podman.socket
model/grouping.js     regroupement compose / pod (fonctions pures)
model/stats.js        stats CPU/RAM, interrogées seulement menu ouvert — sans dépendance au Shell
model/store.js        état en direct : /events → re-list (debounce) → 'changed' — sans dépendance au Shell
ui/indicator.js       bouton du panneau + menu, réconcilié avec le store
ui/containerItem.js   un conteneur (sous-menu mis à jour sur place)
ui/groupItem.js       en-tête d'un projet compose ou d'un pod
prefs.js              préférences Adw
```

## Développement

```bash
systemctl --user enable --now podman.socket   # une fois
gjs -m tests/smoke.js                          # teste le backend sans le Shell
gjs -m tests/smoke.js --events 30              # écoute les événements 30 s
gjs -m tests/store.js 30                       # affiche chaque changement du store pendant 30 s
gjs -m tests/stats.js 10                       # stats des conteneurs actifs pendant 10 s
gjs -m tests/grouping.js                       # tests unitaires du regroupement
tests/run-headless.sh                          # test de bout en bout dans un GNOME Shell headless isolé
tools/install-dev.sh                           # lien dans ~/.local/share/gnome-shell/extensions
```

`tests/run-headless.sh` lance un GNOME Shell headless avec son propre bus D-Bus, son dconf et son
dossier d'extensions, plus une extension de test (`tests/harness@container-panel`) qui ouvre le menu,
arrête et redémarre un conteneur `cp-test`, puis désactive et réactive l'extension.
Il crée aussi un faux projet compose `cp-demo`. Nettoyer ensuite :
`podman rm -f cp-test cp-demo-web-1 cp-demo-db-1`.

Sous Wayland, GNOME Shell ne recharge le code d'une extension qu'après une déconnexion.
Pour itérer sans quitter sa session :

```bash
sudo dnf install mutter-devkit   # une fois
tools/run-nested.sh              # GNOME Shell dans une fenêtre, avec le code actuel
tools/run-nested.sh --reset      # idem, en repartant des réglages par défaut
```

Fermer la fenêtre et relancer pour tester la dernière version. Les réglages du Shell en fenêtre
sont dans une base dconf séparée (`~/.config/dconf/container_panel_nested`) : la vraie session
n'est pas modifiée.

Logs : `journalctl -f -o cat /usr/bin/gnome-shell`

## Feuille de route

- [x] Squelette ESM, client socket, détection
- [x] Store + flux `/events` avec reconnexion (backoff)
- [x] Test de bout en bout headless
- [x] Regroupement par pod / projet compose
- [x] Stats CPU/RAM à l'ouverture du menu
- [ ] Images, volumes, suppression avec confirmation
- [ ] Traduction française (gettext)
- [ ] Trouver un nom plus cool
