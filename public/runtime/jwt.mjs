// Verify a SaaS session JWT (ES256 or RS256) against the SaaS's JWKS with WebCrypto, so the same
// file runs in Node (the runtime) and on Cloudflare (the service). No dependencies.

const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const part = (s) => JSON.parse(new TextDecoder().decode(b64u(s)));
const ALGS = {
  ES256: { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" },
  RS256: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
};

/** verifier({ jwksUrl, iss?, aud? }) → async (token) => claims | null */
export function verifier({ jwksUrl, iss, aud }) {
  let keys = [], fetchedAt = 0, pending = null;
  return async (token) => {
    try {
      const [h, p, sig] = String(token).split(".");
      const head = part(h), claims = part(p), alg = ALGS[head.alg];
      if (!alg) return null;
      if (!keys.some((k) => k.kid === head.kid)) {
        // At most one refetch a minute, so unknown kids can't hammer the JWKS. Requests meanwhile wait for it (the bar's
        // first calls after setup come together); a failed fetch can be retried at once.
        if (!pending && Date.now() - fetchedAt > 60_000)
          (fetchedAt = Date.now()), (pending = fetch(jwksUrl).then((r) => r.json()).then((j) => void (keys = j.keys ?? [])).catch(() => void (fetchedAt = 0)).finally(() => (pending = null)));
        await pending;
      }
      const jwk = keys.find((k) => k.kid === head.kid);
      if (!jwk) return null;
      const { kty, crv, x, y, n, e } = jwk;
      const key = await crypto.subtle.importKey("jwk", { kty, crv, x, y, n, e }, alg, false, ["verify"]);
      const ok = await crypto.subtle.verify(alg, key, b64u(sig), new TextEncoder().encode(`${h}.${p}`));
      if (!ok || !(claims.exp * 1000 > Date.now()) || typeof claims.sub !== "string") return null;
      if ((iss && claims.iss !== iss) || (aud && ![].concat(claims.aud ?? []).includes(aud))) return null;
      return claims;
    } catch {
      return null;
    }
  };
}
