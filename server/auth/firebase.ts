import { JwtVerifier } from 'aws-jwt-verify';
import type { TokenVerifier } from './middleware.js';

/** Chaves públicas com que o Firebase Auth assina os ID tokens. */
const FIREBASE_JWKS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

/**
 * Valida o ID token do Firebase Auth (assinatura, emissor = projeto, audiência = projeto e validade).
 * Traz sub (uid), email, email_verified, name e picture.
 */
export function createFirebaseVerifier(projectId: string): TokenVerifier {
  const verifier = JwtVerifier.create({
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
    jwksUri: FIREBASE_JWKS,
  });
  return { verify: async (token) => (await verifier.verify(token)) as Awaited<ReturnType<TokenVerifier['verify']>> };
}
