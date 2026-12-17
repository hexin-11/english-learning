import XiaoHeContext from "../../js/agent-context.js";

const MODEL = "@cf/baai/bge-m3";

export function validTexts(texts, limit = 16) {
  return Array.isArray(texts) && texts.length > 0 && texts.length <= limit
    && texts.every((text) => typeof text === "string" && text.trim() && text.length <= 600)
    && XiaoHeContext.estimateTokens(texts) <= 4096;
}

export async function createEmbeddings(env, texts) {
  if (!validTexts(texts, 64)) return { status: 400, body: { error: "INVALID_TEXTS" } };
  if (typeof env.AI?.run !== "function") return { status: 503, body: { error: "EMBEDDING_UNAVAILABLE" } };
  const controller = new AbortController();
  let timer;
  try {
    const result = await Promise.race([
      env.AI.run(MODEL, { text: texts }, { signal: controller.signal }),
      new Promise((_, reject) => { timer = setTimeout(() => {
        controller.abort();
        reject(new Error("TIMEOUT"));
      }, 4000); })
    ]);
    const data = result?.data;
    if (!Array.isArray(data) || data.length !== texts.length || !data.every((row) =>
      Array.isArray(row) && row.length === 1024 && row.every(Number.isFinite))) {
      throw new Error("INVALID_VECTOR");
    }
    // Cosine similarity is scale-invariant. Quantize each row before transfer.
    const quantized = data.map((row) => {
      const scale = Math.max(...row.map(Math.abs)) || 1;
      return row.map((x) => Math.round(127 * x / scale));
    });
    return { status: 200, body: { model: MODEL, data: quantized } };
  } catch {
    return { status: 503, body: { error: "EMBEDDING_UNAVAILABLE" } };
  } finally {
    clearTimeout(timer);
  }
}
