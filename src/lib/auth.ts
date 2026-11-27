import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  type User,
} from 'firebase/auth';

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const auth = getAuth(initializeApp(config));
auth.languageCode = 'pt';

export const isGoogleLoginEnabled = Boolean(config.apiKey);

/** Usuário que pode usar o sistema: Google sempre verificado; e-mail/senha só depois do link de confirmação. */
export const isUsable = (u: User | null): u is User => !!u && u.emailVerified;

/** Abre o popup do Google; a sessão chega pelo onAuthStateChanged no AppContext. */
export async function loginWithGoogle() {
  await signInWithPopup(auth, new GoogleAuthProvider());
}

/** ID token (traz email/name) — o Firebase renova sozinho quando expira. */
export async function getIdToken(): Promise<string | null> {
  await auth.authStateReady();
  return isUsable(auth.currentUser) ? auth.currentUser.getIdToken() : null;
}

/**
 * Links dos e-mails (confirmar e-mail / nova senha) abrem a página do próprio sistema (AuthAction),
 * não a padrão do Firebase: com handleCodeInApp o Firebase manda para esta URL com ?mode=&oobCode=.
 */
const actionLink = () => ({ url: `${window.location.origin}/acao`, handleCodeInApp: true });

/** Erro com `code` no formato do Firebase, para cair no authErrorMessage. */
const authError = (code: string) => Object.assign(new Error(code), { code });

export async function login(email: string, password: string) {
  const { user } = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  if (!user.emailVerified) {
    // Reenvia o link e não deixa a sessão aberta até confirmar o e-mail.
    await sendEmailVerification(user, actionLink()).catch(() => {});
    await signOut(auth);
    throw authError('auth/email-not-verified');
  }
}

/** Cadastro pelo próprio usuário: o Firebase manda um link para confirmar o e-mail. */
export async function register(name: string, email: string, password: string) {
  const { user } = await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  await updateProfile(user, { displayName: name.trim() });
  await sendEmailVerification(user, actionLink());
  await signOut(auth);
}

/** Reenvia o link de confirmação (precisa da senha para achar a conta). */
export async function resendRegistrationCode(email: string, password: string) {
  const { user } = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  if (!user.emailVerified) await sendEmailVerification(user, actionLink());
  await signOut(auth);
}

/** Manda o link do Firebase para criar uma nova senha. */
export const requestPasswordReset = (email: string) => sendPasswordResetEmail(auth, email.trim().toLowerCase(), actionLink());

export const logout = () => signOut(auth);

/** Link do e-mail do Firebase (URL de ação apontando para o site): /?mode=...&oobCode=... */
export const authActionParams = () => {
  const p = new URLSearchParams(window.location.search);
  const mode = p.get('mode');
  const code = p.get('oobCode');
  return mode && code ? { mode, code } : null;
};

/** Mensagens em português para os erros do Firebase Auth. */
export function authErrorMessage(e: unknown): string {
  switch ((e as { code?: string })?.code) {
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return 'E-mail ou senha incorretos.';
    case 'auth/email-not-verified':
      return 'Confirme seu e-mail pelo link que enviamos (acabamos de reenviar) e tente de novo.';
    case 'auth/email-already-in-use':
      return 'Este e-mail já está cadastrado. Faça login ou use "Esqueceu a senha?".';
    case 'auth/invalid-email':
      return 'E-mail inválido.';
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements':
      return 'A senha precisa ter ao menos 8 caracteres, com letras minúsculas e números.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas. Aguarde alguns minutos e tente novamente.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Login com Google cancelado.';
    case 'auth/popup-blocked':
      return 'O navegador bloqueou a janela do Google. Permita pop-ups para este site.';
    case 'auth/missing-password':
      return 'Informe e-mail e senha.';
    case 'auth/network-request-failed':
      return 'Sem conexão. Verifique a internet e tente de novo.';
    default:
      return (e as Error)?.message || 'Ocorreu um erro. Tente novamente.';
  }
}
