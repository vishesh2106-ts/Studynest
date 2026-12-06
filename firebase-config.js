// Copy your Firebase Web App config from Firebase Console → Project settings → Your apps.
// Firebase config values are public client identifiers; never put service-account keys here.
export const firebaseConfig = {
  apiKey: "AIzaSyD9QWVnwEx8ObWc92A9co5uZ2FBb6M7RRQ",
  authDomain: "studynest-245a6.firebaseapp.com",
  databaseURL: "https://studynest-245a6-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "studynest-245a6",
  appId: "1:83118183392:web:c8f50262747851f78ed185",
  messagingSenderId: "83118183392"
};

export const rtcIceServers = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" }
  // Add a TURN server here for reliable connections across restrictive networks.
  // Do not commit long-lived TURN credentials to a public GitHub repository.
];

export function isFirebaseConfigured() {
  return Boolean(firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith("YOUR_") &&
    firebaseConfig.projectId && !firebaseConfig.projectId.startsWith("YOUR_") &&
    firebaseConfig.databaseURL && !firebaseConfig.databaseURL.includes("YOUR_PROJECT_ID"));
}
