# The push relay

Phones only take notifications signed with the app maker's keys: Firebase's for Android, Apple's for iPhone and iPad. A Zomello Server someone runs can't hold those keys, so it sends phones' notifications here, and the relay signs them and passes them on. Each one is locked with the phone's own key, so the relay can't read it. It keeps nothing and logs only counts. Browsers don't need it: servers send to them directly.

Servers use `https://push.zombeatzmedia.com` unless they set `ZOMELLO_PUSH_RELAY`. The relay is the same program as the server: `zomello-server relay`.

## What you need

1. **Firebase (Android):** in the [Firebase console](https://console.firebase.google.com), make a project and add an Android app with the package name `com.zombeatz.zomello`.
   - Download its `google-services.json` and put it in `src-tauri/gen/android/app/` (it's ignored by git). For GitHub's builds, paste its contents into a repository secret named `GOOGLE_SERVICES_JSON`.
   - **Project settings > Service accounts > Generate new private key**: this is the relay's `firebase.json`. Keep it secret.
2. **Apple (iPhone and iPad):** at [developer.apple.com](https://developer.apple.com/account/resources):
   - **Keys > +**, tick **Apple Push Notifications service (APNs)**, download the `.p8` (only once) and note its Key ID. Your Team ID is under **Membership**. The `.p8` is the relay's `apple.p8`. Keep it secret.
   - **Identifiers:** turn on **Push Notifications** and **App Groups** (`group.com.zombeatz.zomello`) for `com.zombeatz.zomello`, and add `com.zombeatz.zomello.notifications` (the part that unlocks notifications) with the same App Group.
   - On the Mac, run `xcodegen` in `src-tauri/gen/apple` so Xcode gets the new NotificationService target, then build as usual.
3. **A small Linux server** with ports 22, 80 and 443 open, and a DNS **A** record for `push.zombeatzmedia.com` pointing at it (DNS only on Cloudflare).

## Putting it up

On a computer with Docker, from this repository:

```bash
docker build --platform linux/amd64 -t zomello-relay .
docker save zomello-relay | gzip | ssh root@203.0.113.10 'gunzip | docker load'
ssh root@203.0.113.10 'mkdir -p zomello-relay/keys'
scp deploy/push-relay/docker-compose.yml root@203.0.113.10:zomello-relay/
scp firebase.json apple.p8 root@203.0.113.10:zomello-relay/keys/
```

Then on the server, in `zomello-relay`, make a `.env` file:

```
SITE=push.zombeatzmedia.com
APNS_KEY_ID=ABC123DEFG
APNS_TEAM_ID=XYZ987TEAM
```

(your own Key ID and Team ID), and start it with `docker compose up -d`. `docker compose logs relay` should say "Android on, iPhone and iPad on". `https://push.zombeatzmedia.com/health` answers `ok`.

## Limits

Each phone gets at most 120 notifications an hour, and each server sends at most 5000 an hour. A phone that's gone (the app was removed) is reported back, and the server forgets it.
