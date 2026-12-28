"use strict";

const fs = require("node:fs");
const https = require("node:https");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const WebSocket = require("ws");
const { eligible, tutorProfile, hasTutorAdapters, pythonService, tutorReply } = require("./local-tutor");

const ENDPOINT = "wss://xiaohe-english-agent-hexin11.hexin20021111.workers.dev/api/tutor/connect";
const MAX_BYTES = 512 * 1024;
const HEARTBEAT_MS = 30000;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const FIELDS = new Set(["message", "history", "context", "trace", "earlierSteps", "finalOnly", "teamRole"]);
const READ = new Set(["get_learning_overview", "list_lessons", "get_lesson_detail",
  "search_course", "lookup_dictionary_word", "get_review_material"]);

function validRequest({ task, body, timeout }, isTeamRole) {
  return typeof task === "string" && task.trim() && task.length <= 2000
    && Number.isSafeInteger(timeout) && timeout > 0
    && body && typeof body === "object" && !Array.isArray(body)
    && Object.keys(body).every((key) => FIELDS.has(key))
    && (body.teamRole === undefined || isTeamRole(body.teamRole))
    && (body.message === undefined || body.message === task)
    && (body.history === undefined || (Array.isArray(body.history) && body.history.every((entry) =>
      ["user", "assistant"].includes(entry?.role) && typeof entry.content === "string")))
    && (body.trace === undefined || (Array.isArray(body.trace) && body.trace.every((round) =>
      Array.isArray(round?.calls) && round.calls.every((call) => READ.has(call?.name)))))
    && eligible(body, task);
}

function localVoiceService() {
  const pythonPath = process.env.XIAOHE_VOICE_PYTHON
    || path.join(os.homedir(), ".xiaohe", "voice-env", "Scripts", "python.exe");
  const script = path.join(__dirname, "qwen_voice.py");
  if (!fs.existsSync(pythonPath) || !fs.existsSync(script)) return null;
  return pythonService([script], { pythonPath, idleTimeout: 300000 });
}

// The relay accepts read-only queries, fixed audio operations and public
// IELTS browser tasks selected from the locally installed catalogue.
// It cannot choose an endpoint, executable, checkpoint or file path.
async function startBridge(config, {
  Socket = WebSocket, timers = globalThis, service, voiceService = localVoiceService(),
  browserRunner = (body, options) => require("./ielts-browser").runBrowserTask(body, options)
} = {}) {
  const secret = /^TUTOR_RELAY_SECRET=([0-9A-Fa-f]{64})(?:\r?\n)?$/.exec(config)?.[1];
  if (!secret) throw new Error("INVALID_BRIDGE_KEY");
  if (!service) {
    const profile = tutorProfile(process.argv.includes("--dual-r7") ? { XIAOHE_TUTOR_MODEL: "dual-r7" } : process.env);
    if (profile.adapters && !hasTutorAdapters(profile)) throw new Error("LOCAL_MODEL_UNAVAILABLE");
    service = pythonService(profile.args);
  }
  const tools = await import("../worker/src/tools.mjs");
  const { VOICE_REQUEST_BYTES, VOICE_REPLY_BYTES, VOICE_TIMEOUT, validVoiceRequest, validVoiceResult } =
    await import("../worker/src/voice-protocol.mjs");
  const { BROWSER_REQUEST_BYTES, BROWSER_REPLY_BYTES, BROWSER_TIMEOUT, validBrowserRequest, validBrowserResult } =
    await import("../worker/src/browser-protocol.mjs");
  const maxPayload = voiceService ? VOICE_REQUEST_BYTES : MAX_BYTES;
  let current;
  let timer;
  let stopped = false;
  let backoff = 1000;
  let active;
  let runningBrowser;
  let loaded;

  function send(socket, text) {
    if (socket !== current || socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(text, (error) => { if (error) socket.terminate(); });
    } catch {
      socket.terminate();
    }
  }

  async function submit(socket, request) {
    const { id, body, task, timeout } = request;
    const fail = () => send(socket, JSON.stringify({ id, error: "UNAVAILABLE" }));
    if (active) return fail();
    if (request.kind === "browser") {
      if (Object.keys(request).length !== 4 || timeout !== BROWSER_TIMEOUT || !validBrowserRequest(body, true)) return fail();
      active = socket;
      const taskController = new AbortController();
      runningBrowser = taskController;
      const timer = setTimeout(() => taskController.abort(), timeout);
      try {
        // Keep the Python model loaded. Playwright uses its own isolated process.
        const result = await browserRunner(body, { signal: taskController.signal });
        if (taskController.signal.aborted || !validBrowserResult(body, result)) return fail();
        const payload = JSON.stringify({ id, result });
        if (Buffer.byteLength(payload) > BROWSER_REPLY_BYTES) return fail();
        send(socket, payload);
      } catch { fail(); }
      finally {
        clearTimeout(timer);
        if (runningBrowser === taskController) runningBrowser = null;
        if (active === socket) active = null;
      }
      return;
    }
    const voice = request.kind === "voice";
    if (voice) {
      if (!voiceService || Object.keys(request).length !== 4 || !validVoiceRequest(body, true)
        || !Number.isSafeInteger(timeout) || timeout <= 0 || timeout > VOICE_TIMEOUT) return fail();
    } else if (request.kind !== undefined || !validRequest(request, tools.isTeamRole)) return fail();
    active = socket;
    try {
      const next = voice ? voiceService : service;
      if (loaded && loaded !== next) {
        await loaded.stop();
        if (active !== socket) return;
      }
      loaded = next;
      let result;
      if (voice) {
        // The line ID belongs to the Python process, never to the external socket.
        const { id: lineId, ...reply } = await voiceService.run(body, timeout);
        if (!validVoiceResult(body.action, reply)) return fail();
        result = reply;
      } else {
        result = await tutorReply(service, tools, body, task, Math.min(timeout, 45000));
      }
      const payload = JSON.stringify({ id, result });
      if (Buffer.byteLength(payload) > (voice ? VOICE_REPLY_BYTES : MAX_BYTES)) return fail();
      send(socket, payload);
    } catch (error) {
      if (voice && body.action === "speak" && error?.message === "VOICE_NOT_FOUND") {
        send(socket, JSON.stringify({ id, result: { error: "VOICE_NOT_FOUND" } }));
      } else fail();
    } finally {
      if (active === socket) active = null;
    }
  }

  function retry() {
    if (stopped) return;
    timer = timers.setTimeout(connect, backoff + Math.floor(Math.random() * 500));
    backoff = Math.min(backoff * 2, 60000);
  }

  function connect() {
    if (stopped) return;
    let socket;
    try {
      socket = new Socket(ENDPOINT, {
        // Use the same Node HTTPS proxy settings as the authenticated check.
        agent: https.globalAgent,
        headers: { Authorization: "Bearer " + secret }, followRedirects: false,
        handshakeTimeout: 12000, maxPayload, perMessageDeflate: false
      });
    } catch {
      retry();
      return;
    }
    current = socket;
    let awaitingPong = false;
    function ping() {
      if (socket !== current) return;
      if (awaitingPong) return socket.terminate();
      awaitingPong = true;
      timer = timers.setTimeout(ping, HEARTBEAT_MS);
      send(socket, "ping");
    }
    socket.once("open", () => {
      if (socket === current) timer = timers.setTimeout(ping, HEARTBEAT_MS);
    });
    socket.on("message", (data, binary) => {
      if (socket !== current || binary || data.length > maxPayload) return;
      const text = data.toString("utf8");
      if (text === "pong") {
        awaitingPong = false;
        backoff = 1000;
        return;
      }
      let request;
      try { request = JSON.parse(text); } catch { return; }
      if (request?.kind === "browser" && Buffer.byteLength(text) > BROWSER_REQUEST_BYTES) return;
      if (request?.kind !== "voice" && data.length > MAX_BYTES) return;
      if (typeof request?.id === "string" && UUID.test(request.id)) {
        submit(socket, request).catch(() => socket.terminate());
      }
    });
    socket.on("error", () => socket.terminate());
    socket.once("close", () => {
      if (socket !== current) return;
      current = null;
      timers.clearTimeout(timer);
      if (active === socket) {
        runningBrowser?.abort();
        active = null;
        loaded?.stop();
        loaded = null;
      }
      retry();
    });
  }

  connect();
  return () => {
    stopped = true;
    timers.clearTimeout(timer);
    runningBrowser?.abort();
    current?.terminate();
    loaded?.stop();
    loaded = null;
  };
}

async function main() {
  const file = path.join(os.homedir(), ".xiaohe", "tutor-bridge.env");
  if (process.argv.includes("--setup")) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, "TUTOR_RELAY_SECRET=" + crypto.randomBytes(32).toString("hex") + "\n",
        { flag: "wx", mode: 0o600 });
    }
    console.log("本机连接配置已就绪。");
    return;
  }
  const config = fs.readFileSync(file, "utf8");
  const voiceCheck = process.argv.includes("--voice-check");
  const browserCheck = process.argv.includes("--browser-check");
  if (browserCheck || voiceCheck || process.argv.includes("--check")) {
    const secret = /^TUTOR_RELAY_SECRET=([0-9a-f]{64})\s*$/.exec(config)?.[1];
    if (!secret) throw new Error("INVALID_BRIDGE_KEY");
    const checkPath = browserCheck ? "/browser-check" : voiceCheck ? "/voice-check" : "/check";
    const response = await fetch(ENDPOINT.replace("wss:", "https:").replace("/connect", checkPath), {
      method: "POST", headers: { Authorization: "Bearer " + secret },
      redirect: "error", signal: AbortSignal.timeout(voiceCheck ? 95000 : 55000)
    });
    if (!response.ok) {
      console.error("本机连接检查失败", response.status);
      process.exitCode = 1;
      return;
    }
    const result = await response.json();
    if (browserCheck) {
      const { validBrowserResult } = await import("../worker/src/browser-protocol.mjs");
      if (!validBrowserResult({ action: "check" }, result)) throw new Error("UNEXPECTED_BROWSER_RESULT");
      console.log("本机 Playwright 浏览器检查通过。");
      return;
    }
    if (voiceCheck) {
      const { validVoiceResult } = await import("../worker/src/voice-protocol.mjs");
      if (!validVoiceResult("check", result)) throw new Error("UNEXPECTED_VOICE_RESULT");
      console.log("本机语音服务检查通过。");
      return;
    }
    const tool = result.toolCalls?.[0]?.name;
    if (result.provider !== "local-qwen" || tool !== "list_lessons") throw new Error("UNEXPECTED_TUTOR_RESULT");
    console.log("本机连接检查通过", result.model, tool);
    return;
  }
  const stop = await startBridge(config);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

if (require.main === module) main().catch(() => {
  console.error("小何本机连接未启动，请检查连接密钥和运行环境。");
  process.exitCode = 1;
});

module.exports = { startBridge };
