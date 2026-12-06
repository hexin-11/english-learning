const RESULT_LIMIT = 5;
const QUERY_LIMIT = 200;
const TIMEOUT_MS = 9000;
const BAIDU_ENDPOINT = "https://qianfan.baidubce.com/v2/ai_search/web_search";
const MWMBL_ENDPOINT = "https://api.mwmbl.org/api/v2/search/";

function searchError(code, status, message) {
  return Object.assign(new Error(message), { code, status });
}

function singleLine(value) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim() : "";
}

function cleanResults(items, provider) {
  const results = [];
  const urls = new Set();
  for (const item of items) {
    if (typeof item?.url !== "string" || item.url.length > 350) continue;
    let url;
    try {
      url = new URL(item.url);
    } catch {
      continue;
    }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 350 || urls.has(url.href)) continue;
    urls.add(url.href);
    const snippet = provider === "baidu" ? item.snippet || item.content : item.content;
    results.push({
      title: singleLine(item.title).slice(0, 120) || url.hostname,
      url: url.href,
      snippet: singleLine(snippet).slice(0, 280)
    });
    if (results.length === RESULT_LIMIT) break;
  }
  return results;
}

export async function searchPublicWeb(query, { provider = "mwmbl", baiduApiKey, fetchImpl = (...args) => fetch(...args) } = {}) {
  const keywords = singleLine(query);
  if (!keywords || keywords.length > QUERY_LIMIT) {
    throw searchError("INVALID_SEARCH_QUERY", 400, "请输入 1 至 200 字的搜索关键词。");
  }
  if (provider !== "mwmbl" && provider !== "baidu") {
    throw searchError("INVALID_SEARCH_PROVIDER", 400, "请选择 Mwmbl 或百度搜索。");
  }

  const isBaidu = provider === "baidu";
  const name = isBaidu ? "百度" : "Mwmbl";
  const unavailable = () => searchError("SEARCH_UNAVAILABLE", 502, `${name} 搜索暂时不可用，请稍后重试。`);
  const apiKey = typeof baiduApiKey === "string" ? baiduApiKey.trim() : "";
  if (isBaidu && !apiKey) {
    throw searchError("BAIDU_NOT_CONFIGURED", 503, "百度搜索需要先配置百度千帆 API 密钥。你可以先使用联网搜索。");
  }

  const endpoint = new URL(isBaidu ? BAIDU_ENDPOINT : MWMBL_ENDPOINT);
  const options = { headers: { Accept: "application/json" }, redirect: "manual" };
  if (isBaidu) {
    options.method = "POST";
    options.headers.Authorization = `Bearer ${apiKey}`;
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify({
      messages: [{ role: "user", content: keywords }],
      search_source: "baidu_search_v2",
      resource_type_filter: [{ type: "web", top_k: RESULT_LIMIT }]
    });
  } else {
    endpoint.searchParams.set("q", keywords);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(endpoint, { ...options, signal: controller.signal });
    if (response.status === 429) {
      throw searchError("SEARCH_RATE_LIMITED", 429, `${name} 搜索请求过多，请稍后重试。`);
    }
    if (!response.ok) throw unavailable();
    const payload = await response.json();
    const items = isBaidu ? payload?.references : payload?.results;
    if (!Array.isArray(items)) throw unavailable();
    return { provider, results: cleanResults(items, provider) };
  } catch (error) {
    if (controller.signal.aborted) throw searchError("SEARCH_TIMEOUT", 504, `${name} 搜索超时，请稍后重试。`);
    if (error?.code === "SEARCH_RATE_LIMITED" || error?.code === "SEARCH_UNAVAILABLE") throw error;
    throw unavailable();
  } finally {
    clearTimeout(timeout);
  }
}
