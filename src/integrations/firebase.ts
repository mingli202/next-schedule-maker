import { initializeApp } from "firebase/app";
import { GoogleAuthProvider, getAuth as getAuthFirebase } from "firebase/auth";

const isProd = import.meta.env.VITE_ENV === "prod";

const config = isProd
  ? {
      apiKey: import.meta.env.VITE_apiKey,
      authDomain: import.meta.env.VITE_authDomain,
      databaseURL: import.meta.env.VITE_databaseURL,
      projectId: import.meta.env.VITE_projectId,
      storageBucket: import.meta.env.VITE_storageBucket,
      messagingSenderId: import.meta.env.VITE_messagingSenderId,
      appId: import.meta.env.VITE_appId,
      measurementId: import.meta.env.VITE_measurementId,
    }
  : {
      apiKey: import.meta.env.VITE_DEV_apiKey,
      authDomain: import.meta.env.VITE_DEV_authDomain,
      databaseURL: import.meta.env.VITE_DEV_databaseURL,
      projectId: import.meta.env.VITE_DEV_projectId,
      storageBucket: import.meta.env.VITE_DEV_storageBucket,
      messagingSenderId: import.meta.env.VITE_DEV_messagingSenderId,
      appId: import.meta.env.VITE_DEV_appId,
    };

const app = initializeApp(config);
const provider = new GoogleAuthProvider();

const getAuth = () => getAuthFirebase(app);

export { app, getAuth, provider };

/**
 * The Firebase error code (e.g. auth/wrong-password) of the given error, never
 * its message, which can contain user data
 * */
export function firebaseErrorCode(error: unknown) {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : "unknown";
}
