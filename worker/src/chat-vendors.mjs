const DIRECT_VENDORS = [
  {
    id: "doubao",
    endpoint: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
    keyVar: "ARK_API_KEY",
    modelVar: "ARK_MODEL"
  },
  {
    id: "deepseek",
    endpoint: "https://api.deepseek.com/chat/completions",
    keyVar: "DEEPSEEK_API_KEY",
    modelVar: "DEEPSEEK_MODEL",
    defaultModel: "deepseek-flash"
  }
];

const FREE_DEEPSEEK = {
  id: "deepseek",
  endpoint: "https://api.apinex.bond/v1/chat/completions",
  keyVar: "APINEX_API_KEY",
  defaultModel: "free/deepseek-v4.1-flash"
};

function readSetting(env, name) {
  return typeof env?.[name] === "string" ? env[name].trim() : "";
}

function selectedVendors(env) {
  const mode = readSetting(env, "CHAT_VENDOR_MODE");
  if (mode === "free") return [FREE_DEEPSEEK];
  return !mode || mode === "direct" ? DIRECT_VENDORS : [];
}

function vendorKey(env, vendor) {
  if (vendor === FREE_DEEPSEEK) return readSetting(env, vendor.keyVar);
  const ark = readSetting(env, "ARK_API_KEY");
  const deepseek = readSetting(env, "DEEPSEEK_API_KEY");
  const arkLooksLikeDeepSeek = /^sk-[A-Za-z0-9]{20,}$/.test(ark);
  // Ark documents both a legacy UUID and a newer ark-UUID-suffix format.
  const deepSeekLooksLikeArk = /^(?:ark-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:-[A-Za-z0-9]+)?$/i.test(deepseek);
  if (arkLooksLikeDeepSeek && deepSeekLooksLikeArk) return vendor.id === "doubao" ? deepseek : ark;
  if ((vendor.id === "doubao" && arkLooksLikeDeepSeek) || (vendor.id === "deepseek" && deepSeekLooksLikeArk)) return "";
  return readSetting(env, vendor.keyVar);
}

function vendorModel(env, vendor) {
  return (vendor.modelVar && readSetting(env, vendor.modelVar)) || vendor.defaultModel || "";
}

export function configuredChatVendors(env) {
  return selectedVendors(env).flatMap((vendor) => {
    const model = vendorModel(env, vendor);
    return vendorKey(env, vendor) && model ? [{ id: vendor.id, model }] : [];
  });
}

function vendorError(code, statusCode, upstreamStatus = 0, retryAfterMs) {
  const error = new Error(code);
  error.statusCode = statusCode;
  error.upstreamStatus = upstreamStatus;
  if (retryAfterMs !== undefined) error.retryAfterMs = retryAfterMs;
  return error;
}

function retryDelay(value) {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) {
    const milliseconds = Number(value) * 1000;
    return Number.isSafeInteger(milliseconds) ? milliseconds : undefined;
  }
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(0, time - Date.now()) : undefined;
}

function classifyHttpError(response, payload, provider) {
  const status = response.status;
  const code = String(payload?.error?.code || "");
  const cooldown = retryDelay(response.headers.get("retry-after"));
  const arkQuota = /^(?:QuotaExceeded(?:\.|$)|AccountQuotaExceeded$|SetLimitExceeded$|ModelAccountTpdRateLimitExceeded$|AccountOverdueError$|OperationDenied\.ServiceOverdue$)/i;
  if (status === 402 || (provider === "doubao" && arkQuota.test(code)) ||
      (provider === "openai" && ["insufficient_quota", "credit_balance_exhausted", "billing_hard_limit_reached"].includes(code))) {
    return vendorError("QUOTA_EXHAUSTED", 429, status, cooldown);
  }
  if (status === 429) return vendorError("RATE_LIMITED", 429, status, cooldown);
  if (provider === "doubao" && ["ModelNotOpen", "InvalidEndpointOrModel.ModelIDAccessDisabled"].includes(code)) {
    return vendorError("MODEL_NOT_ENABLED", 503, status);
  }
  if ([401, 403, 404].includes(status)) return vendorError("AGENT_NOT_CONFIGURED", 503, status);
  return vendorError("UPSTREAM_UNAVAILABLE", 502, status, cooldown);
}

function parseToolCalls(calls, tools, status) {
  if (!tools.length || !Array.isArray(calls)) return [];
  const allowedNames = new Set(tools.map((tool) => tool?.function?.name));
  const seenIds = new Set();
  return calls.map((call) => {
    const id = typeof call?.id === "string" ? call.id.trim() : "";
    const name = call?.function?.name;
    let args;
    try {
      args = JSON.parse(call?.function?.arguments);
    } catch {
      throw vendorError("EMPTY_RESPONSE", 502, status);
    }
    if (!id || seenIds.has(id) || !name || !allowedNames.has(name) || !args || typeof args !== "object" || Array.isArray(args)) {
      throw vendorError("EMPTY_RESPONSE", 502, status);
    }
    seenIds.add(id);
    return { id, name, args };
  });
}

const GPT6_MODELS = ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra"];
export const OPENAI_MODEL_CHOICES = Object.freeze([
  ...GPT6_MODELS, "gpt-5.4-mini", "gpt-5.4", "gpt-5.4-nano"
]);

// This provider is never added to the public model list or selected by CHAT_VENDOR_MODE.
// The caller must also verify the owner before adding it to a request's providers.
export function privateOpenAI(env, choice = "openai") {
  if (readSetting(env, "OPENAI_ENABLED") !== "true" || !readSetting(env, "OPENAI_API_KEY") || !env.TUTOR_OWNER_EMAIL) return null;
  if (choice !== "openai") return OPENAI_MODEL_CHOICES.includes(choice) ? { id: "openai", model: choice, choice } : null;
  return { id: "openai", model: readSetting(env, "OPENAI_MODEL") || "gpt-5.4-mini" };
}

function responsesInput(messages) {
  // Replay only the fitted history. No server-side conversation IDs or
  // account tokens need to go to the model to resume a multi-step task.
  return messages.flatMap(message => {
    if (message.role === "tool") {
      return [{ type: "function_call_output", call_id: message.tool_call_id, output: message.content }];
    }
    if (message.tool_calls) {
      return message.tool_calls.map(call => ({
        type: "function_call", call_id: call.id, name: call.function.name, arguments: call.function.arguments
      }));
    }
    return [message];
  });
}

export async function requestOpenAI(env, { messages, tools = [], maxTokens, signal, modelChoice }) {
  const vendor = privateOpenAI(env, modelChoice);
  if (!vendor) throw vendorError("AGENT_NOT_CONFIGURED", 503);
  const [system, ...input] = messages;
  let response, payload;
  try {
    response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      redirect: "manual",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${readSetting(env, "OPENAI_API_KEY")}`
      },
      body: JSON.stringify({
        model: vendor.model, store: false, max_output_tokens: maxTokens,
        // Leave room for the answer within the tutor's shared reasoning and output budget.
        ...(GPT6_MODELS.includes(vendor.model) ? { reasoning: { effort: "low" } } : {}),
        instructions: system.content, input: responsesInput(input),
        ...(tools.length ? {
          // Several lesson fields are optional in the existing tool schemas.
          tools: tools.map(tool => ({ type: "function", ...tool.function, strict: false })),
          parallel_tool_calls: false
        } : {})
      }),
      signal
    });
    payload = await response.json().catch(() => null);
  } catch {
    throw vendorError("UPSTREAM_UNAVAILABLE", 502);
  }
  if (!response.ok) throw classifyHttpError(response, payload, "openai");
  if (payload?.status !== "completed" || !Array.isArray(payload.output)) {
    throw vendorError("EMPTY_RESPONSE", 502);
  }
  const calls = [], parts = [];
  for (const item of payload.output) {
    if (item?.type === "function_call") {
      if (!tools.length || (item.status && item.status !== "completed")) throw vendorError("EMPTY_RESPONSE", 502);
      calls.push({ id: item.call_id, function: { name: item.name, arguments: item.arguments } });
    } else if (item?.type === "message" && Array.isArray(item.content)) {
      for (const part of item.content) {
        if (part?.type === "output_text" && typeof part.text === "string") parts.push(part.text);
        if (part?.type === "refusal" && typeof part.refusal === "string") parts.push(part.refusal);
      }
    }
  }
  const toolCalls = parseToolCalls(calls, tools, response.status);
  const reply = parts.join("\n").trim();
  if (!reply && !toolCalls.length) throw vendorError("EMPTY_RESPONSE", 502);
  return { reply, toolCalls, requestId: response.headers.get("x-request-id") || "unavailable" };
}

export async function requestVendorChat(env, provider, { messages, tools = [], maxTokens, signal, fetchImpl = (...args) => fetch(...args) }) {
  const vendor = selectedVendors(env).find(({ id }) => id === provider);
  const key = vendor && vendorKey(env, vendor);
  const model = vendor && vendorModel(env, vendor);
  if (!key || !model) throw vendorError("AGENT_NOT_CONFIGURED", 503);

  let response;
  let payload;
  try {
    response = await fetchImpl(vendor.endpoint, {
      method: "POST",
      redirect: "manual",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${key}`
      },
      body: JSON.stringify({
        model,
        messages,
        thinking: { type: "disabled" },
        ...(Number.isInteger(maxTokens) && maxTokens > 0 ? { max_tokens: maxTokens } : {}),
        ...(tools.length ? { tools, tool_choice: "auto" } : {})
      }),
      signal
    });
    payload = await response.json();
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    if (!response || response.ok) throw vendorError("UPSTREAM_UNAVAILABLE", 502, response?.status);
  }
  if (!response.ok) throw classifyHttpError(response, payload, provider);

  const choice = payload?.choices?.[0];
  const finishReason = choice?.finish_reason;
  if (finishReason && finishReason !== "stop" && finishReason !== "tool_calls") {
    throw vendorError("EMPTY_RESPONSE", 502, response.status);
  }
  const message = choice?.message;
  const toolCalls = parseToolCalls(message?.tool_calls, tools, response.status);
  const reply = typeof message?.content === "string" ? message.content.trim() : "";
  if (finishReason === "tool_calls" && !toolCalls.length) throw vendorError("EMPTY_RESPONSE", 502, response.status);
  if (!reply && !toolCalls.length) throw vendorError("EMPTY_RESPONSE", 502, response.status);
  const requestId = response.headers.get("x-request-id") || response.headers.get("x-tt-logid")
    || (typeof payload?.id === "string" ? payload.id : "unavailable");
  return { reply, toolCalls, requestId };
}
