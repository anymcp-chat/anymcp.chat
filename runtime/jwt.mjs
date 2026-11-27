// Verify a SaaS session JWT (ES256 or RS256) against the SaaS's JWKS. No dependencies.
import crypto from "node:crypto";

/** verifier({ jwksUrl, iss?, aud? }) → async (token) => claims | null */
export function verifier({ jwksUrl, iss, aud }) {
  let keys = [], fetchedAt = 0;
  async function publicKey(kid) {
    if (!keys.some((k) => k.kid === kid) && Date.now() - fetchedAt > 60_000) {
      fetchedAt = Date.now(); // at most one refetch a minute, so unknown kids can't hammer the JWKS
      keys = (await (await fetch(jwksUrl)).json()).keys ?? [];
    }
    const jwk = keys.find((k) => k.kid === kid);
    return jwk && crypto.createPublicKey({ key: jwk, format: "jwk" });
  }
  const part = (s) => JSON.parse(Buffer.from(s, "base64url").toString());
  return async (token) => {
    try {
      const [h, p, sig] = String(token).split(".");
      const head = part(h), claims = part(p);
      if (head.alg !== "ES256" && head.alg !== "RS256") return null;
      const key = await publicKey(head.kid);
      if (!key) return null;
      const ok = crypto.verify("sha256", Buffer.from(`${h}.${p}`), head.alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key, Buffer.from(sig, "base64url"));
      if (!ok || !(claims.exp * 1000 > Date.now()) || typeof claims.sub !== "string") return null;
      if ((iss && claims.iss !== iss) || (aud && ![].concat(claims.aud ?? []).includes(aud))) return null;
      return claims;
    } catch {
      return null;
    }
  };
}
