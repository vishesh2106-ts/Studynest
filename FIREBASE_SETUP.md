# Firebase setup (no Supabase)

StudyNest uses Firebase Authentication and Firebase Realtime Database for shared room data. Your personal tasks, lecture queue, saved Meet links, timer and audio preferences work locally without Firebase.

## 1. Create a Firebase project

1. Open the Firebase Console and create a project.
2. Add a **Web app** in Project settings.
3. Copy its Firebase web configuration.
4. In **Authentication → Sign-in method**, enable **Email/Password**.
5. In **Realtime Database**, create a database. Choose a region and copy the database URL.
6. In **Realtime Database → Rules**, paste the contents of `database.rules.json` and publish them.

Do not use test mode rules such as public read/write access.

## 2. Add your web config

Open `js/firebase-config.js` and replace the placeholder strings with the values from Firebase Console. Example format:

```js
export const firebaseConfig = {
  apiKey: "AIza...",
  authDomain: "your-project.firebaseapp.com",
  databaseURL: "https://your-project-default-rtdb.firebaseio.com",
  projectId: "your-project",
  appId: "1:123456789:web:abcdef",
  messagingSenderId: "123456789"
};
```

Use the exact `databaseURL` shown in your Realtime Database console; the hostname can vary by region. Firebase web config is intended for the browser. Never paste a service-account JSON, private key or Admin SDK credentials into this file.

## 3. Add the GitHub Pages domain

In Firebase Authentication → Settings → Authorized domains, add your Pages host, for example:

```text
your-github-username.github.io
```

Do not include `https://` or a repository path. Also add any custom domain you later connect.

## 4. Test the two-person room

1. Deploy the site to GitHub Pages.
2. On the first device, create a StudyNest account and sign in.
3. Press **Create room**, then copy the invitation URL.
4. On the second device/browser, open the URL, create a different account, and join.
5. Test chat and shared tasks before enabling cameras.
6. Both people can then press **Camera** and allow access. Microphone can be muted separately.

A room invitation is a secret-link style invite. Share it privately with the intended partner. The database rules restrict room content to the two room members and only allow one guest slot.

## 5. WebRTC reliability (TURN)

The app includes public Google STUN endpoints, which are enough for many networks but not all. Some Wi-Fi/mobile networks require a TURN relay.

For reliable calls, configure a TURN service that issues short-lived credentials. Put those temporary credentials into a secure backend response (such as a Firebase Callable Cloud Function) rather than committing a permanent TURN username/password in GitHub. Then add the returned ICE server list to the app's WebRTC configuration.

## 6. Notifications

Meet invitations and room messages appear as live in-app notifications while StudyNest is open. The browser Notification API can also show notifications while the page is backgrounded after permission is granted. This starter does not claim push delivery after the browser is fully closed. To add that later, configure Firebase Cloud Messaging and a trusted sender such as a Cloud Function; never place an FCM server key in frontend code.

## 7. Security reminders

- Keep `database.rules.json` deployed; do not switch the database to public access.
- Firebase client config is not an admin secret, but it must be paired with restrictive database rules.
- Do not share room invite URLs publicly.
- Do not commit service-account keys or long-lived TURN credentials.
- Review database rules in Firebase Rules Playground before sharing the app widely.
