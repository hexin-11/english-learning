import config from "../../js/config.js";
import {
  VOICE_TIMEOUT, VOICE_REQUEST_BYTES, VOICE_REPLY_BYTES, validVoiceRequest, validVoiceResult
} from "./voice-protocol.mjs";
import {
  BROWSER_TIMEOUT, BROWSER_REQUEST_BYTES, BROWSER_REPLY_BYTES, validBrowserRequest, validBrowserResult
} from "./browser-protocol.mjs";

const READ = new Set(["get_learning_overview", "list_lessons", "get_lesson_detail",
  "search_course", "lookup_dictionary_word", "get_review_material"]);
const TUTOR_MODELS = new Set([
  "Qwen2-VL-2B-Instruct+xiaohe-lora",
  "Qwen2-VL-7B-Instruct+xiaohe-lora",
  "Qwen2-VL-2B+7B-Instruct+xiaohe-lora"
]);
const unavailable = () => new Response(null, { status: 503 });

// No chat or session data is written to Durable Object storage. Cloudflare keeps
// the outbound desktop connection alive across idle periods.
export class TutorRelay {
  constructor(ctx) {
    this.ctx = ctx;
    this.waiting = null;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request) {
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      for (const old of this.ctx.getWebSockets()) {
        this.disconnect(old);
        try { old.close(1000, "Replaced"); } catch { /* Already closed */ }
      }
      this.ctx.acceptWebSocket(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (request.method !== "POST") return unavailable();
    const { kind, task, body, timeout } = await request.json();
    const socket = this.ctx.getWebSockets().find((ws) => ws.readyState === 1);
    if (!socket || this.waiting) return unavailable();
    const voice = kind === "voice";
    const browser = kind === "browser";
    if (kind !== undefined && !voice && !browser) return unavailable();
    if (voice && (!validVoiceRequest(body, true) || timeout !== VOICE_TIMEOUT)) return unavailable();
    if (browser && (!validBrowserRequest(body, true) || timeout !== BROWSER_TIMEOUT)) return unavailable();
    const id = crypto.randomUUID();
    const payload = JSON.stringify(voice || browser ? { id, kind, body, timeout } : { id, task, body, timeout });
    const requestLimit = browser ? BROWSER_REQUEST_BYTES : voice ? VOICE_REQUEST_BYTES : 512 * 1024;
    if (new TextEncoder().encode(payload).length > requestLimit) return unavailable();
    return new Promise((resolve) => {
      const finish = (result) => {
        if (this.waiting?.id !== id) return;
        clearTimeout(timer);
        this.waiting = null;
        resolve(result ? Response.json(result) : unavailable());
      };
      const timer = setTimeout(() => finish(null), voice ? VOICE_TIMEOUT : timeout + 1000);
      this.waiting = { socket, id, finish, browser, replyLimit: browser ? BROWSER_REPLY_BYTES : voice ? VOICE_REPLY_BYTES : 65536 };
      try { socket.send(payload); } catch { finish(null); }
    });
  }

  webSocketMessage(socket, message) {
    const pending = this.waiting;
    if (!pending || pending.socket !== socket || typeof message !== "string" || message.length > pending.replyLimit) return;
    let reply;
    try { reply = JSON.parse(message); } catch { return; }
    if (reply?.id === pending.id) {
      if (pending.browser && new TextEncoder().encode(message).length > pending.replyLimit) pending.finish(null);
      else pending.finish(reply.result);
    }
  }

  disconnect(socket) {
    if (this.waiting?.socket === socket) this.waiting.finish(null);
  }

  webSocketClose(socket) {
    this.disconnect(socket);
    try { socket.close(1000); } catch { /* Already closed */ }
  }

  webSocketError(socket) { this.webSocketClose(socket); }
}

function relay(env) {
  return env.TUTOR_RELAY.get(env.TUTOR_RELAY.idFromName("owner"));
}

async function bridgeAuthorized(request, env) {
  const key = env.TUTOR_RELAY_SECRET;
  const token = request.headers.get("Authorization") || "";
  if (!env.TUTOR_RELAY || !/^[a-f0-9]{64}$/i.test(key) || !/^Bearer [a-f0-9]{64}$/i.test(token)) return false;
  const digest = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [actual, expected] = await Promise.all([digest(token.slice(7)), digest(key)]);
  return actual.reduce((diff, byte, i) => diff | (byte ^ expected[i]), 0) === 0;
}

export async function verifiedOwnerId(request, env) {
  const token = request.headers.get("Authorization") || "";
  if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(token) || token.length > 8192 || !env.TUTOR_OWNER_EMAIL) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const response = await fetch(config.supabaseUrl + "/auth/v1/user", {
      headers: { apikey: config.supabasePublishableKey, Authorization: token },
      // Workers requires manual redirect handling to avoid forwarding credentials.
      signal: controller.signal, redirect: "manual", cache: "no-store"
    });
    if (!response.ok) return false;
    const user = await response.json();
    return typeof user?.id === "string" && user.email_confirmed_at && !user.is_anonymous
      && user.email?.toLowerCase() === env.TUTOR_OWNER_EMAIL.toLowerCase() && user.id;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function isOwner(request, env) {
  return Boolean(await verifiedOwnerId(request, env));
}

async function infer(env, task, context, timeout) {
  const { history, trace, earlierSteps, finalOnly, teamRole } = context;
  const body = { message: task, history, trace, context: context.context, earlierSteps, finalOnly, teamRole };
  const response = await relay(env).fetch("https://tutor.internal/infer", {
    method: "POST", body: JSON.stringify({ task, body, timeout })
  });
  if (!response.ok) return null;
  const result = await response.json();
  const calls = result?.toolCalls;
  if (result?.provider !== "local-qwen" || !TUTOR_MODELS.has(result.model)
    || !Array.isArray(calls) || calls.length > 1 || (calls.length && (finalOnly || trace.length))
    || calls.some((c) => !READ.has(c?.name) || !c.args || typeof c.args !== "object" || Array.isArray(c.args))
    || typeof result.reply !== "string" || (!result.reply.trim() && !calls.length)) return null;
  return { provider: result.provider, model: result.model, reply: result.reply, toolCalls: calls };
}

export async function mobileTutor(request, env, task, context, budget, ownerVerification) {
  const intent = context.context?.requestIntent;
  if (!env.TUTOR_RELAY || !env.TUTOR_RELAY_SECRET || !request.headers.has("Authorization")
    || intent?.explicitAction || intent?.blockedActions?.length || budget < 7000
    || context.trace.some((round) => round.provider !== "local-qwen" || round.calls.some((c) => !READ.has(c.name)))) return null;
  const start = Date.now();
  try {
    if (!await (ownerVerification ?? isOwner(request, env))) return null;
    const timeout = Math.min(45000, Math.floor(budget - (Date.now() - start) - 4500));
    if (timeout < 1000) return null;
    return await infer(env, task, context, timeout);
  } catch {
    return null;
  }
}

function privateJson(value, status, cors) {
  return Response.json(value, { status, headers: { ...cors, "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff" } });
}

async function voiceResponse(env, body, cors) {
  try {
    const response = await relay(env).fetch("https://tutor.internal/voice", {
      method: "POST", body: JSON.stringify({ kind: "voice", body, timeout: VOICE_TIMEOUT })
    });
    const result = response.ok && await response.json();
    if (validVoiceResult(body.action, result)) return privateJson(result, result.error ? 404 : 200, cors);
  } catch { /* Do not expose model details, prompts or audio. */ }
  return privateJson({ error: "VOICE_UNAVAILABLE" }, 503, cors);
}

export async function readPrivateBody(request, limit, cors) {
  const fail = (status, error) => ({ response: privateJson({ error }, status, cors) });
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return fail(415, "INVALID_CONTENT_TYPE");
  }
  if (Number(request.headers.get("Content-Length")) > limit) return fail(413, "BODY_TOO_LARGE");
  let body;
  try {
    // Content-Length may be omitted on streamed requests. Bound the actual
    // bytes before parsing, and never send the login token to the desktop.
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let text = "";
    let bytes = 0;
    for await (const chunk of request.body) {
      bytes += chunk.byteLength;
      if (bytes > limit) return fail(413, "BODY_TOO_LARGE");
      text += decoder.decode(chunk, { stream: true });
    }
    body = JSON.parse(text + decoder.decode());
  } catch {
    return fail(400, "INVALID_JSON");
  }
  return { body };
}

export async function mobileVoice(request, env, cors) {
  const fail = (status, error) => privateJson({ error }, status, cors);
  if (request.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED");
  if (!env.TUTOR_RELAY || !env.TUTOR_RELAY_SECRET) return fail(503, "VOICE_UNAVAILABLE");
  const ownerId = request.headers.get("Origin") !== "null" && await verifiedOwnerId(request, env);
  if (!ownerId) return fail(403, "FORBIDDEN");
  const { body, response } = await readPrivateBody(request, VOICE_REQUEST_BYTES, cors);
  if (response) return response;
  // Resolve an incomplete profile without sending audio or waking the desktop.
  if (body?.action === "authorize" && Object.keys(body).length === 1) {
    return privateJson({ action: "authorize", ownerId }, 200, cors);
  }
  if (!validVoiceRequest(body)) return fail(400, "INVALID_VOICE_REQUEST");
  return voiceResponse(env, body, cors);
}

async function browserResponse(env, body, cors, runLocal) {
  try {
    let result;
    if (runLocal) {
      result = await runLocal(body);
    } else {
      const response = await relay(env).fetch("https://tutor.internal/browser", {
        method: "POST", body: JSON.stringify({ kind: "browser", body, timeout: BROWSER_TIMEOUT })
      });
      if (response.ok) result = await response.json();
    }
    if (validBrowserResult(body, result) &&
        new TextEncoder().encode(JSON.stringify(result)).length <= BROWSER_REPLY_BYTES) {
      return privateJson(result, 200, cors);
    }
  } catch { /* Do not forward URLs, browser errors or desktop paths. */ }
  return privateJson({ error: "BROWSER_UNAVAILABLE" }, 503, cors);
}

// Worker and loopback server share the same identity and request checks.
// The desktop receives a validated catalogue selection, never an access token.
export async function mobileBrowser(request, env, cors, runLocal) {
  const fail = (status, error) => privateJson({ error }, status, cors);
  if (request.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED");
  if (!runLocal && (!env.TUTOR_RELAY || !env.TUTOR_RELAY_SECRET)) return fail(503, "BROWSER_UNAVAILABLE");
  const origin = request.headers.get("Origin");
  if (!origin || origin === "null" || !await isOwner(request, env)) return fail(403, "FORBIDDEN");
  const { body, response } = await readPrivateBody(request, BROWSER_REQUEST_BYTES, cors);
  if (response) return response;
  if (!validBrowserRequest(body)) return fail(400, "INVALID_BROWSER_REQUEST");
  return browserResponse(env, body, cors, runLocal);
}

export async function bridgeRequest(request, env, path) {
  if (!await bridgeAuthorized(request, env)) return new Response(null, { status: 403 });
  if (path === "/api/tutor/connect" && request.method === "GET"
    && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
    return relay(env).fetch("https://tutor.internal/connect", { headers: { Upgrade: "websocket" } });
  }
  // Fixed synthetic probe. No login token, arbitrary prompt or real course data.
  if (path === "/api/tutor/browser-check" && request.method === "POST") {
    return browserResponse(env, { action: "check" });
  }
  if (path === "/api/tutor/voice-check" && request.method === "POST") {
    return voiceResponse(env, { action: "check" });
  }
  if (path === "/api/tutor/check" && request.method === "POST") {
    const result = await infer(env, "请列出我有哪些课程", {
      history: [], trace: [], context: {}, earlierSteps: "", finalOnly: false
    }, 45000);
    return result ? Response.json(result, { headers: { "Cache-Control": "no-store" } }) : unavailable();
  }
  return new Response(null, { status: 404 });
}
