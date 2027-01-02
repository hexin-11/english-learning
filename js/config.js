(function () {
  "use strict";

  const browser = typeof window !== "undefined" && typeof document !== "undefined";
  const useLocalAgent = browser && new URLSearchParams(window.location.search).get("agent") === "local";
  const localTutor = browser && ["127.0.0.1", "localhost"].includes(window.location.hostname)
    && document.querySelector('meta[name="xiaohe-local-tutor"]');

  // 默认连接 Cloudflare Worker；本地调试后端时使用 ?agent=local。
  // Gemini 密钥只保存在 Worker Secret 或本机 .env.local，绝不能写进此文件。
  const config = Object.freeze({
    // 与 Supabase Auth 中每个用户的邮件最小发送间隔保持一致。
    resetEmailCooldownSeconds: 60,
    agentApiBase: localTutor ? window.location.origin : useLocalAgent
      ? "http://127.0.0.1:8787"
      : "https://xiaohe-english-agent-hexin11.hexin20021111.workers.dev",

    // Supabase 项目 URL 与 publishable key 可以安全放在公开前端。
    // 不要在这里填写 secret key 或 service_role key。
    supabaseUrl: "https://ewtvmlyqwfykgvqlysqz.supabase.co",
    supabasePublishableKey: "sb_publishable_RAEpQOBzqwCKltQN9vFmLQ_16PpmQLr",

    // 在 Supabase Auth 中启用微信自定义 OAuth 后填写其 provider 标识，例如 custom:wechat。
    // 微信 AppSecret 只保存在 Supabase，不要写入这里或提交到 GitHub。
    wechatProvider: ""
  });
  if (browser) window.APP_CONFIG = config;
  if (typeof module === "object" && module.exports) module.exports = config;
})();
