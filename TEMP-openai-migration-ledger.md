# 小何的 GPT-6 手动选项

用户要求在现有选项上增加 GPT-6.3 Astra、GPT-6.2 Sol 和 GPT-6.1 Terra。此次只发布这一项功能。保留原服务、密钥、权限、费用控制和默认设置。无需迁移供应商、切换框架或新建项目。

## 接口与范围

| 使用场景 | 实现与限制 | 验证 |
| --- | --- | --- |
| 网页和 PWA | 在 `js/agent-models.js` 显示三个新名称，继续按浏览器和账号保存选择。只有登录并通过站长权限校验后才显示 GPT。 | `npm run test:models-browser`、`npm run test:pwa` |
| 文字教学、雅思讲解、协作和工具调用 | `worker/src/chat-vendors.mjs` 为三款模型增加明确的 ID，复用 `/v1/responses`、授权检查、历史记录和工具。手选失败后由用户决定是否换模型。 | `npm run test:openai`、`npm run test:graph-browser` |
| 自动模式和其他供应商 | OpenAI 默认仍用 `gpt-5.4-mini`，除非另行配置。保留 GPT-5.4 系列、本机微调、Gemini 和 Cloudflare。图片仍交给 Gemini。本机开发服务不转发私有 GPT。 | `npm test` |
| 服务端与账号 | 继续在 Worker 验证账号并读取现有密钥。只接受允许列表中的模型。菜单说明网站支持的选项，不能证明某个 API 项目拥有额度或访问权限。 | 访客、失效会话、越权和限额测试 |

## 接口决策

- 直接调用 OpenAI Responses API，无需 Chat Completions 转换、新 SDK 或中间商。保留现有 NDJSON 回复格式。此次不增加上游流式连接、WebSocket 或后台执行。
- 官方模型说明见 [Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra)、[Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol)、[Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra)。三款模型都支持函数调用。使用 `low` 推理强度，给可见回答留出空间。普通和深入任务分别沿用 900 和 1500 个输出 token 的上限，包含推理。没有更改旧模型参数、处理层级、详细程度和计费设置。
- 继续使用 `store: false`，按次重发指令和压缩过的对话、工具记录。项目的数据驻留和零数据保留资格未核实。本次不变更缓存键、保留期、缓存断点或统计。没有新增会话标识、推理记录存储、推理摘要和工具前言。
- 维持现有上下文压缩、回复解析和错误处理。保留既有项目指令和文件名。无需更改消息阶段、结构化输出和工具协议。每轮继续按声明的工具执行，禁止并行工具调用，保留操作确认。不扩展工具搜索、编程式调用或外部操作权限。

## 验证记录

完整的 npm test 套件通过。模型菜单在 320、390、1280 像素下通过浏览器测试，涵盖名称、模型切换、刷新、暂停恢复和退出隔离。PWA、LangGraph 和协作浏览器测试通过。模型请求和异常响应均用模拟服务测试。Cloudflare 正式环境已确认只向访客列出公共选项，拒绝三种未登录的 GPT-6 请求。实际账号可用性需要按项目另行实测。
