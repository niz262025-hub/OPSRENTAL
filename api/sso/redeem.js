import { rentalAccessDisabled } from '../rental/authorization.js';
import { createPrivateKey, randomBytes, createHash, sign, createHmac } from "node:crypto";
import { authenticateMyopsPreview, myopsBrokerRequest } from './myops-origin.js';
import { boundOrganizationEnabled } from './session.js';
const TICKET = /^[A-Za-z0-9_-]{43}$/;
function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}
function signedRequest(ticket, privateKey, clock = Date.now, nonceFactory = () => randomBytes(24).toString("base64url")) {
  if (!TICKET.test(ticket)) throw new Error("invalid_ticket");
  const body = { ticket };
  const timestamp = String(clock());
  const nonce = nonceFactory();
  const path = "/api/app/redeem";
  const digest = createHash("sha256").update(canonicalJson(body)).digest("hex");
  const message = `POST\n${path}\nopsrental\ncurrent\n${timestamp}\n${nonce}\n${digest}`;
  const key = createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("invalid_key");
  const signature = sign(null, Buffer.from(message), key).toString("base64url");
  return { body, headers: { "content-type": "application/json", "x-myops-app-id": "opsrental", "x-myops-key-version": "current", "x-myops-timestamp": timestamp, "x-myops-nonce": nonce, "x-myops-signature": signature } };
}
export { signedRequest, canonicalJson };

function traceRedemption(stage, upstream) {
  if (process.env.VERCEL_ENV !== "preview") return;
  const id = upstream?.headers.get("x-vercel-id") ?? "";
  console.warn("opsrental_preview_redeem", {
    stage,
    status: upstream?.status ?? null,
    centralHandlerReached: upstream?.headers.get("x-myops-preview-redemption") === "central",
    deploymentProtectionReported: upstream?.headers.get("x-vercel-error") === "DEPLOYMENT_PROTECTION",
    correlation: /^[a-z0-9:.-]{1,160}$/i.test(id) ? id : null,
  });
}
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (rentalAccessDisabled()) {
    traceRedemption("access_disabled");
    return res.status(503).json({error:"Rental access temporarily disabled"});
  }
  if (req.method !== "POST") {
    traceRedemption("method_denied");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      if (!["https:", "http:"].includes(parsedOrigin.protocol) || parsedOrigin.host !== host || parsedOrigin.username || parsedOrigin.password) {
        traceRedemption("origin_denied");
        return res.status(403).json({ error: "Origin denied" });
      }
    } catch {
      traceRedemption("origin_denied");
      return res.status(403).json({ error: "Origin denied" });
    }
  }
  const ticket = req.body?.ticket;
  if (typeof ticket !== "string" || !TICKET.test(ticket) || Object.keys(req.body || {}).length !== 1) {
    traceRedemption("ticket_format_denied");
    return res.status(400).json({ error: "Invalid ticket" });
  }
  if (!process.env.MYOPS_APP_PRIVATE_KEY) {
    traceRedemption("signing_unconfigured");
    return res.status(503).json({ error: "SSO signing not configured" });
  }
  let stage = "signing_failed";
  try {
    const signed = signedRequest(ticket, process.env.MYOPS_APP_PRIVATE_KEY);
    stage = "broker_origin_configuration_failed";
    const brokerRequest = myopsBrokerRequest("/api/app/redeem", signed.headers);
    stage = "broker_preview_authentication_failed";
    const request = await authenticateMyopsPreview(brokerRequest);
    stage = "broker_signed_post_failed";
    const upstream = await fetch(request.url, {
      method: "POST", headers: request.headers, body: JSON.stringify(signed.body),
      redirect: "manual", cache: "no-store",
      signal: AbortSignal.timeout(process.env.VERCEL_ENV === "preview" ? 15000 : 8000)
    });
    if (!upstream.ok) {
      traceRedemption(upstream.status >= 300 && upstream.status < 400 ? "broker_redirect" : "broker_rejected", upstream);
      return res.status(upstream.status === 401 || upstream.status === 403 ? upstream.status : 503).json({ error: "MYOPS ticket rejected or unavailable" });
    }
    stage = "invalid_broker_grant";
    const payload = await upstream.json();
    if (payload.product !== "opsrental" || !payload.session_id || !payload.user_ref) throw new Error("invalid_response");
    if (boundOrganizationEnabled() && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.organization_id || '')) throw new Error('invalid_organization');
    // Bind the one-time MYOPS ticket to an opaque, HttpOnly app session.
    // The session is rechecked against MYOPS on every protected request.
    const secret = process.env.MYOPS_RENTAL_SESSION_SECRET;
    if (!secret || Buffer.byteLength(secret) < 32 || !/^[0-9a-f-]{36}$/i.test(payload.session_id)) {
      traceRedemption("session_configuration_unavailable");
      return res.status(503).json({ error: "Session configuration unavailable" });
    }
    const body = Buffer.from(JSON.stringify({ sid: payload.session_id, exp: Date.now() + 12 * 3600000, ...(boundOrganizationEnabled() ? { org: payload.organization_id.toLowerCase() } : {}) })).toString("base64url");
    const mac = createHmac("sha256", secret).update(body).digest("base64url");
    res.setHeader("Set-Cookie", `__Host-opsrental-session=${body}.${mac}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200`);
    return res.status(200).json({ verified: true, product: "opsrental", next: "/" });
  } catch {
    traceRedemption(stage);
    return res.status(503).json({ error: "SSO redemption unavailable" });
  }
}
