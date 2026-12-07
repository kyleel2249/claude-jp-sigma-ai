import { FirebaseApp, initializeApp } from "firebase/app";
import { Auth, browserLocalPersistence, getAuth, indexedDBLocalPersistence, initializeAuth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

const cfg = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};
export const configured = Boolean(cfg.apiKey && cfg.projectId);

/**
 * Email/password only, so no popup/redirect resolver. getAuth() would load Google's gapi script and an auth iframe
 * on mobile browsers and in the Android WebView; the site's Content-Security-Policy blocks both.
 */
function makeAuth(a: FirebaseApp): Auth {
  try { return initializeAuth(a, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] }); }
  catch { return getAuth(a); }
}

const app = configured ? initializeApp(cfg) : null;
export const auth = app ? makeAuth(app) : null;
export const db = app ? getFirestore(app) : null;
