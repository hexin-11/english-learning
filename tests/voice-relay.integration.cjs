"use strict";

// node tests/voice-relay.integration.cjs              (simulated models)
// node tests/voice-relay.integration.cjs --real       (desktop readiness only)
// node tests/voice-relay.integration.cjs --real reference.pcm
// The optional file must contain 3-10 seconds of mono 24 kHz PCM16LE.
// All network traffic stays on loopback. Never load production credentials.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { buildSync } = require("esbuild");
const { Miniflare, Response } = require("miniflare");
const WebSocket = require("ws");
const { startBridge } = require("../server/tutor-bridge");

const real = process.argv[2] === "--real";
const provider = "local-qwen-voice";
const key = randomBytes(32).toString("hex");
const owner = "Bearer test." + randomBytes(32).toString("hex") + ".owner";
const email = "owner@example.test";

const simulated = {
  stop() {},
  async run({ action }) {
    if (action === "check") return { provider, action, ready: true };
    if (action === "prepare") return { provider, action, voiceId: "f".repeat(64), transcript: "Example." };
    return { provider, action, audio: "A".repeat(1920000) };
  }
};

async function test() {
  const worker = path.resolve(__dirname, "../worker");
  const config = JSON.parse(fs.readFileSync(path.join(worker, "wrangler.jsonc"), "utf8"));
  const script = buildSync({
    entryPoints: [path.join(worker, config.main)], bundle: true, format: "esm", write: false
  }).outputFiles[0].text;
  const mf = new Miniflare({
    host: "127.0.0.1", script, modules: true, compatibilityDate: config.compatibility_date,
    durableObjects: { TUTOR_RELAY: { className: "TutorRelay", useSQLite: true } },
    bindings: { TUTOR_RELAY_SECRET: key, TUTOR_OWNER_EMAIL: email },
    outboundService: async (request) => {
      if (new URL(request.url).pathname !== "/auth/v1/user" || request.headers.get("Authorization") !== owner) {
        return new Response(null, { status: 403 });
      }
      return Response.json({ id: "test", email, email_confirmed_at: "confirmed" });
    }
  });
  let stop;
  try {
    const endpoint = new URL("/api/tutor/connect", await mf.ready);
    assert.equal(endpoint.hostname, "127.0.0.1");
    endpoint.protocol = "ws:";
    let socket;
    class LoopbackSocket extends WebSocket {
      constructor(_remote, options) {
        super(endpoint, { ...options, agent: false });
        socket = this;
      }
    }
    stop = await startBridge("TUTOR_RELAY_SECRET=" + key, {
      Socket: LoopbackSocket, service: { stop() {} }, voiceService: real ? undefined : simulated
    });
    await once(socket, "open", { signal: AbortSignal.timeout(10000) });
    const post = (route, token, data) => mf.dispatchFetch("https://local.example/api/" + route, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: token },
      body: JSON.stringify(data)
    });
    const probe = await post("tutor/voice-check", "Bearer " + key, {});
    assert.equal(probe.status, 200, "desktop voice service not ready");
    assert.deepEqual(await probe.json(), { provider, action: "check", ready: true });
    console.log(real ? "Local model readiness check passed." : "Simulated voice service connected.");
    if (real && !process.argv[3]) return;
    const reference = real ? fs.readFileSync(process.argv[3]) : Buffer.alloc(480000, 12);
    assert.ok(reference.length >= 144000 && reference.length <= 480000 && reference.length % 2 === 0);
    const request = async (data) => {
      const start = Date.now();
      const response = await post("voice", owner, data);
      assert.equal(response.status, 200, data.action + " failed");
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      const result = await response.json();
      assert.equal(result.provider, provider);
      assert.equal(result.action, data.action);
      console.log(data.action, Date.now() - start, "ms");
      return result;
    };
    const { voiceId, transcript } = await request({ action: "prepare", audio: reference.toString("base64") });
    assert.ok(/^[0-9a-f]{64}$/.test(voiceId) && transcript.trim().length > 0);
    const { audio } = await request({ action: "speak", voiceId, text: "Good morning. How are you today?" });
    const samples = Buffer.from(audio, "base64");
    assert.ok(samples.length && samples.length % 2 === 0 && samples.length <= 1440000);
    if (real) assert.ok(samples.some((byte) => byte !== 0), "silent response");
    else assert.equal(audio.length, 1920000);
    console.log("Voice relay passed.", samples.length / 48000, "seconds");
  } finally {
    stop?.();
    await mf.dispose();
  }
}
test().catch((error) => { console.error(error); process.exitCode = 1; });
