import { firebaseConfig, isFirebaseConfigured } from "./firebase-config.js";

let client = null;

export async function getFirebase() {
  if (!isFirebaseConfigured()) return null;
  if (client) return client;

  const [appSdk, authSdk, dbSdk] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js"),
    import("https://www.gstatic.com/firebasejs/11.6.0/firebase-database.js")
  ]);

  const app = appSdk.initializeApp(firebaseConfig);
  const auth = authSdk.getAuth(app);
  await authSdk.setPersistence(auth, authSdk.browserLocalPersistence);
  const db = dbSdk.getDatabase(app);

  client = { app, auth, db, authSdk, dbSdk };
  return client;
}
