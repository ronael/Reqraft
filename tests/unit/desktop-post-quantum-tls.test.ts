import { describe, expect, it, vi } from "vitest";
import {
  POST_QUANTUM_ECDH_CURVE,
  preferPostQuantumKeyExchange,
  type TlsDefaultsLike,
} from "@/apps/desktop/main/post-quantum-tls.js";

const fakeTls = (createSecureContext: TlsDefaultsLike["createSecureContext"]): TlsDefaultsLike => ({
  DEFAULT_ECDH_CURVE: "auto",
  createSecureContext,
});

describe("post-quantum key exchange in the desktop main process", () => {
  it("offers the hybrid first and keeps X25519 for servers without it", () => {
    const [first, ...others] = POST_QUANTUM_ECDH_CURVE.split(":");

    expect(first).toBe("X25519MLKEM768");
    expect(others).toContain("X25519");
  });

  it("sets the default once the TLS library accepts the groups", () => {
    const createSecureContext = vi.fn(() => ({}));
    const tls = fakeTls(createSecureContext);

    expect(preferPostQuantumKeyExchange(tls)).toBe(true);
    expect(createSecureContext).toHaveBeenCalledWith({ ecdhCurve: POST_QUANTUM_ECDH_CURVE });
    expect(tls.DEFAULT_ECDH_CURVE).toBe(POST_QUANTUM_ECDH_CURVE);
  });

  it("keeps the default when the TLS library does not know the hybrid", () => {
    const tls = fakeTls(() => {
      throw new Error("Failed to set ECDH curve");
    });

    expect(preferPostQuantumKeyExchange(tls)).toBe(false);
    expect(tls.DEFAULT_ECDH_CURVE).toBe("auto");
  });
});
