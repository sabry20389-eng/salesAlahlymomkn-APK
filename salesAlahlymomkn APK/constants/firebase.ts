import { FirebaseApp, getApp, initializeApp } from 'firebase/app';
import { Firestore, getFirestore } from 'firebase/firestore';

const firebaseConfig = {

};

let firebaseApp: FirebaseApp;
let firestoreDb: Firestore;

export const initFirebase = () => {
  try {
    firebaseApp = getApp();
  } catch {
    firebaseApp = initializeApp(firebaseConfig);
  }
  firestoreDb = getFirestore(firebaseApp);
  return { app: firebaseApp, db: firestoreDb };
};

const { db } = initFirebase();
export { db };
