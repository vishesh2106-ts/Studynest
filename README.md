# StudyNest

A minimal, dark, GitHub Pages-ready study workspace for two people. It includes a YouTube lecture queue, personal tasks, study tracking, Pomodoro timer, original generated ambient sounds, saved Google Meet links, and an optional Firebase-powered shared study room with live chat, shared tasks, Meet invitations, presence and WebRTC camera streams.

## Quick start

1. Use GitHub Pages or a local HTTP static server to serve `index.html`. Direct `file://` opening is not supported because the app uses JavaScript modules and camera access requires a secure context.
2. Personal features work without Firebase. Shared rooms, shared chat/tasks and camera signalling require the one-time Firebase setup in [`FIREBASE_SETUP.md`](FIREBASE_SETUP.md).
3. Upload the contents of this folder to a GitHub repository and enable GitHub Pages (Settings → Pages → Deploy from a branch → `main` → `/ (root)`). See [`GITHUB_PAGES.md`](GITHUB_PAGES.md).

## What's implemented

- YouTube IFrame API player with queue and supported playback-rate controls.
- Shorts URL rejection and a simplified lecture-only shell. YouTube may still show platform-owned overlays or end-screen content; embeds cannot remove every YouTube-controlled element.
- Personal tasks saved locally; shared tasks synced through Firebase Realtime Database.
- Study timer driven by actual YouTube playback events, plus manual tracking. A short cross-tab lease prevents two open tabs from counting the same second twice; manual tracking can take priority over lecture events.
- Pomodoro timer with persisted countdown.
- Original procedural piano, lo-fi, rain-like ambience and white noise via Web Audio API. These are generated locally and do not fetch copyrighted tracks.
- Saved Google Meet URLs with validation.
- Firebase email/password auth, private two-person room invitation, live room chat, typing status, shared tasks, notifications and presence.
- WebRTC camera/microphone stream between the two room members. Video is peer-to-peer and is not recorded or stored.
- App-level lecture focus mode so the remote camera tile can remain visible.

## Important limitations

- GitHub Pages hosts static files only. Firebase is used for shared backend features; Supabase is not used.
- In-app notifications are real-time while the recipient has StudyNest open. Browser notifications can appear while the page is backgrounded after permission is granted. True push when the page/browser is closed is not configured in this starter project; that needs Firebase Cloud Messaging plus a trusted sender (for example, a Cloud Function).
- WebRTC includes public STUN servers. Some networks require a TURN relay for camera connections to succeed. Add a TURN service and short-lived credentials for reliable cross-network calls; do not commit long-lived TURN secrets into this public repository.
- YouTube only permits the supported features of its embedded player. Some videos disable embedding, and the application cannot completely suppress all YouTube overlays/recommendations.
- Camera/microphone access requires HTTPS and explicit user permission. GitHub Pages provides HTTPS.
- Audio continues while navigating within the page; browsers may suspend audio in power-saving modes or when the page is closed.

## Project structure

```text
studynest/
├── index.html
├── manifest.json
├── service-worker.js
├── firebase.json
├── database.rules.json
├── .nojekyll
├── assets/icon.svg
├── css/styles.css
└── js/
    ├── app.js
    ├── audio.js
    ├── firebase-client.js
    └── firebase-config.js
```

See `FIREBASE_SETUP.md` before using shared features.


## Parallel Study mode

- Each signed-in room member keeps an independent lecture player, queue, playback position, and local study timer. Loading or pausing a lecture on one device does not control the other device.
- Use **Parallel study** above the player to enter the app's immersive study view. It is intentionally app-level focus, not the browser's native video fullscreen, so the camera tiles remain visible over the lecture.
- Camera and microphone permission are requested only after pressing **Camera + mic**. The small controls in Parallel Study let you toggle your camera or microphone, or exit the immersive view.
- Both people must join the same private room and enable their cameras for two-way video. WebRTC currently uses public STUN servers; some networks may require a separately configured TURN relay.
