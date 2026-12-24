/**
 * Post-quantum key exchange for the main process's own connections.
 *
 * Provider calls leave from the main process through Node's `fetch`. The Node
 * that Electron 43 bundles runs on BoringSSL, which does not offer
 * X25519MLKEM768 by default (Electron 45's does), so those connections used a
 * classical X25519 exchange: recorded today, they could be decrypted once a
 * large quantum computer exists. Offering the hybrid first costs nothing with
 * a server that does not know it: the server picks X25519, as before.
 *
 * To see what a runtime negotiates, fetch any Cloudflare `/cdn-cgi/trace`
 * page and read its `kex=` line.
 */
import tls from "node:tls";

/** The hybrid first, then the classical groups BoringSSL offers by default. */
export const POST_QUANTUM_ECDH_CURVE = "X25519MLKEM768:X25519:P-256:P-384";

/** Minimal slice of `node:tls`, injected for testability. */
export interface TlsDefaultsLike {
  DEFAULT_ECDH_CURVE: string;
  createSecureContext(options: { ecdhCurve: string }): unknown;
}

/**
 * Makes every later TLS connection of this process offer the hybrid first.
 * A TLS library that does not know the group keeps its default, since an
 * unknown group would make every connection fail. Returns whether the hybrid
 * is now offered.
 */
export function preferPostQuantumKeyExchange(target: TlsDefaultsLike = tls): boolean {
  try {
    target.createSecureContext({ ecdhCurve: POST_QUANTUM_ECDH_CURVE });
  } catch {
    return false;
  }
  target.DEFAULT_ECDH_CURVE = POST_QUANTUM_ECDH_CURVE;
  return true;
}
