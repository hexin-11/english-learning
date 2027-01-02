# 何鑫天下第一帅

一个以 GitHub Pages 为前端、可选轻量 Node.js 后端的英语学习网站。包含第一课到第五课的单词、音标、中文释义、语法例句与文章内容，适合在手机和电脑上点读、搜索、复习，并可通过“小何”学习助手练习英语。

## 功能

- 首页学习概览：课程总数、单词总数、已掌握数量、收藏数量和最近学习课程
- 课程学习：逐课展开/收起、完整中文翻译、整句朗读、隐藏中文自测
- 分级课程编辑：管理员可维护全站公共课程；普通用户只能改名、删除或增删自己新建和导入的私人课程
- 本地课程导入：选择或拖放 PDF、DOCX、图片，在浏览器中自动提取词表和中英句子，预览修改后生成第六课及后续课程
- 扫描件识别：扫描 PDF 与图片可使用浏览器 OCR；原文件不会上传或保存
- 逐词点读：点击句中单词弹出音标、词性和多条中英文释义，保留原句中文翻译，并可直接选择美式或英式朗读
- 双层单词搜索：课程词库支持中英文搜索，课程外英文可继续查询在线词典
- 在线词典结果：音标、中文直译、多个词性、各词性下的多条中英文释义及美式/英式朗读
- 单词卡：正面显示英文和音标，背面显示课程中文释义、多个词性与对应义项；支持课程筛选、打乱顺序，并自动加载经过语义筛选、带来源标注的单词参考图片，可手动“换一张”并记住选择
- 拼写练习：支持单词、短语和完整句子听写，可按课程筛选，提供提示、跳过、答案检查、正确率和连续正确统计
- 学习状态：已掌握、待复习、最近学习记录，以及可从课程卡片直接加入的独立收藏夹
- 朗读设置：列出当前设备和浏览器提供的英语声音，支持添加和命名自定义声音、美式/英式切换、语速调整和停止朗读
- 多语言界面：支持中文、English、한국어、日本語，课程教材内容保持原有中英对照
- 课程导出：可将全部课程或单独一课连同当前学习状态导出为 PDF 或 Word 兼容的 `.doc` 文件
- 外观设置：白色简洁界面、个人头像、响应式布局、浅色/深色模式，以及带雨滴溅射和飘雪效果的动态天气氛围
- 小何自主学习 Agent：右下角原创黑白猫咪悬浮入口，保留手绘原型并带有呼吸、轻摆与点击笑脸动画；支持自由拖动、英语对话、句子批改、单词与语法解释、图片识别和四种界面语言。Agent 可读取真实学习概况与课程、搜索课程、多步规划、创建和编辑课程、更新单词状态、切换页面、导出 PDF/Word，并生成可下载的 PowerPoint 文件；修改后会自动核验结果，同时使用账号隔离的长期学习记忆和课程相关性检索
- 账号与云同步：提供独立注册、密码登录、找回密码和账号设置页面；首次注册验证邮箱后，同一账号会在不同手机和电脑之间自动实时同步聊天、结构化课程、课程修改、收藏和学习进度
- 管理员控制台：管理员登录后才显示“管理台”，可选择并发布全站公共课程、查看经过遮挡的账号列表；数据库 RLS 会阻止普通用户发布
- 轻量后端：原生 Node.js HTTP 服务调用 Gemini Developer API，支持高分辨率多模态识图，并包含来源白名单、图片格式与大小校验、频率限制、超时控制和安全错误信息

未登录时使用独立的访客工作区；登录后会切换到该账号自己的个人资料、聊天、课程与学习记录。退出前网站会先同步最新快照，成功后清除这台设备当前页面中的私人数据并恢复“访客”头像与网名，因此共用设备不会继续显示上一个账号的内容。课程导入所用的原始 PDF、Word 和图片不会上传。只有用户主动附加给小何识别的图片会在浏览器压缩后，经自有后端发送给 Gemini 用于本次回答；图片不会写入聊天记录、Supabase 或 Git 仓库。只有小何服务端需要 `GEMINI_API_KEY`，该密钥不会进入网页代码或 GitHub Pages。

## 项目结构

```text
.
├── index.html
├── assets/
│   ├── avatar.jpg
│   └── xiaohe-handdrawn.png
├── css/
│   └── style.css
├── js/
│   ├── admin.js
│   ├── app.js
│   ├── cloud-sync.js
│   ├── dictionary.js
│   ├── exporter.js
│   ├── i18n.js
│   ├── images.js
│   ├── importer.js
│   ├── agent-memory.js
│   ├── agent.js
│   ├── agent-tools.js
│   ├── config.js
│   ├── lesson-editor.js
│   ├── public-content.js
│   ├── speech.js
│   ├── spelling.js
│   ├── storage.js
│   └── weather.js
├── data/
│   ├── lessons.js
│   └── pronunciations.js
├── server/
│   ├── prompt.js
│   └── server.js
├── supabase/
│   ├── schema.sql
│   └── promote-admin.sql
├── .env.example
├── package.json
└── README.md
```

## 本地运行

在项目根目录启动任意静态文件服务器，例如：

```bash
python -m http.server 4173 --bind 127.0.0.1
```

然后访问 `http://127.0.0.1:4173/`。

也可以直接打开 `index.html`，但使用本地静态服务器更接近 GitHub Pages 的运行方式。

### 启动小何后端

需要 Node.js 20 或更高版本。真实密钥只写在项目根目录的 `.env.local`：

```dotenv
GEMINI_API_KEY=你的密钥
GEMINI_MODEL=gemini-flash-latest
PORT=8787
HOST=0.0.0.0
ALLOWED_ORIGINS=http://127.0.0.1:4173,http://localhost:4173,https://hexin-11.github.io
```

`.env.local` 已被 `.gitignore` 排除，不会被正常提交。不要把真实密钥写入 `js/config.js`、HTML、提交记录或聊天消息。启动后端：

```bash
npm start
```

网页默认连接公开的 Cloudflare Worker。需要调试本地 Node.js 后端时，访问 `http://127.0.0.1:4173/?agent=local`，它会连接 `http://127.0.0.1:8787`。可用 `http://127.0.0.1:8787/health` 检查本地后端是否启动；该接口不会显示密钥。

打开小何后，可点击输入框左侧的图片按钮、粘贴截图或把图片拖进输入框。网页会把 JPG、PNG、WebP 压缩为不超过约 1.4 MB 的 JPEG，并保留最长 2048 像素用于小字和截图识别；后端再使用 Gemini 高媒体分辨率完成画面理解。图片只参与当前一轮请求，刷新页面后不会从聊天记录恢复。

### 本机微调版

在具备模型和显卡的电脑上，用 `npm run tutor:local` 启动本机版，打开 `http://127.0.0.1:8787/`。本机后端同时提供网页，只监听回环地址。可通过 `XIAOHE_PYTHON` 指定 Python 解释器。默认先找当前用户的 Miniconda 环境 `u`，没有时使用系统的 Python。

本机用多语言 MPNet 计算向量，用经过 LoRA 微调的 Qwen2-VL-2B-Instruct 处理教学和六类只读工具。运行前需要在本机缓存 `sentence-transformers/paraphrase-multilingual-mpnet-base-v2` 和 Qwen 基础模型，并准备好适配器。模型按需启动，空闲三分钟后释放。训练只使用自编样本，具体步骤和已知错误见 [训练记录](training/README.md)。

本机模式仍可能使用原来的在线服务。图片、涉及修改的请求，以及本机模型无法处理的文字请求会交给已经配置的后端。联网词典和网页搜索也需要网络。本机适配器不会随 Worker 发布。没有把用户课程写进模型参数。

### 在手机上使用电脑的微调模型

打开 [英语学习网站](https://hexin-11.github.io/english-learning/)，用本人的私课账号登录。Worker 向 Supabase 验证登录身份和已验证的账号邮箱。符合条件的文字请求会通过加密连接交给本人电脑。聊天头部显示「微调版」表示这次答复来自本机 Qwen。没有私课权限、电脑休眠或断线、推理失败时，网页会使用原来的云端服务。图片和写操作继续走原来的处理流程。

连接由电脑主动发起，无需开放电脑的公网端口。Worker 不向电脑发送登录令牌，中转服务不把对话写入数据库。电脑只接受限定的文字推理请求和可选的语音任务，读取课程的工具由网页执行。不要把连接密钥放进网页代码或仓库。

首次配置时，在项目根目录执行下列 PowerShell 命令。密钥文件保存在当前系统用户的个人目录。部署时只需要传入这一份密钥，已有 Worker 的其他密钥保留。

```powershell
node server/tutor-bridge.js --setup
npm run worker:deploy -- --secrets-file "$HOME/.xiaohe/tutor-bridge.env"
npm run tutor:bridge
```

重启电脑后，使用 `npm run tutor:bridge:r7` 启动第七轮双模型和教学检查，并保持运行。没有指定模型时，原命令 `npm run tutor:bridge` 使用 2B 模型。断网后会自动重连。另开终端运行 `node server/tutor-bridge.js --check` 可以用固定测试题验证连接和工具选择，不会读取真实课程。

如果电脑需要代理才能访问 Worker，在支持环境代理的 Node.js 版本中，先给启动服务和运行检查的终端设置 `HTTPS_PROXY` 和 `NODE_USE_ENV_PROXY=1`。使用自己信任的代理地址。无需修改网站配置，也无需在手机安装模型。

### 记忆和语义检索

浏览器和后端都估算 Token 消耗。系统提示、工具声明、图片和回答先占用预算，剩余部分按任务分给对话、工具结果、课程和记忆。模型切换时重新计算。估算值用于控制输入规模，实际计量取决于服务商的分词器。

小何保留当前任务的工具进度，从完整对话中挑选相关轮次，再从未入选的历史中抽取重要原句，保留发言人和顺序。系统会优先考虑明确更正、长期偏好、目标和当前问题。识别到同一事项的明确更正时，默认采用更新的说法。询问最初的计划时会从原记录查找。摘要按问题重新计算，无需再调用一次生成模型。

本机微调模式默认启用语义检索。连接 Worker 时，在小何输入框上方点「语义检索」并确认，可临时使用 [Cloudflare BGE-M3](https://developers.cloudflare.com/workers-ai/models/bge-m3/)。问题、历史、记忆、课程和雅思资料片段会分批发送给 Cloudflare 计算向量，使用 Workers AI 额度。普通聊天仍按原流程发送筛选后的上下文。问题、对话和记忆的向量只在当前页缓存，关闭检索、清空聊天或切换账号时清除。

课程和工具搜索按当前账号可见的最新内容匹配。精确结果与语义候选分开返回。浏览器在当前向量索引中计算余弦相似度，并结合字面匹配、重要性和记忆时间评分。每次任务执行最多为向量请求分配约 6400 个输入 Token。新内容分批补充，资料很多时首次检索可能无法覆盖全部内容。请求失败、超时或额度不足时仍可按关键词检索。

本机首次加载语义检索模型较慢时，浏览器等候最多 16 秒，然后先用关键词检索。模型可在后台继续加载，从首次请求起最多 120 秒。浏览器暂停语义检索 60 秒后，下次提问可以复用已加载的模型。超时的检索结果不会混入新回答。

### 小何知识库

在小何聊天或雅思练习页打开知识库。可以直接用关键词查找，也可以选择保存位置，再点「建立或补充索引」。这会在本设备为当前账号持续开启语义检索。每批有用量限制，按页面进度继续补充。每个账号和模型最多保存 4096 条课程和雅思资料的向量及指纹。停用会保留索引，选择对应保存位置再点「清空所选索引」可以删除。

- 本机用 IndexedDB 保存。选择本机保存仍由当前的向量模型计算，网站默认使用 Cloudflare。本地 MPNet 的向量仅在本机复用。
- 云端使用 1024 维 BGE-M3。登录后先检查 Supabase 的 pgvector 接口。只有接口缺失且通过私课账号验证时，才改用 Cloudflare 私有 SQLite 库。网络错误和权限错误不会切换数据库。云端不保存原题或聊天文本。另一台设备要登录同一账号，选择云端并能读取同一份资料，才能复用对应向量。
- 管理员可在对应 Supabase 项目执行 [向量表和检索函数](supabase/agent-vectors.sql)。匿名会话不能读写云端索引。启用 pgvector 后，在各设备刷新网页，选择云端并点「建立或补充索引」。已连接备用库的旧页面会保留原连接，刷新后才重新选择。切换数据库不会自动迁移或删除旧向量，清空操作只影响当前选中的库。
- 默认可查课程词句、语法笔记、雅思公开题组信息和错题号。交卷后可预览并勾选题干、原文、听力文字稿及小何讲解。手动摘录只保存在本机，重做期间不参与本组检索。移除摘录和清空向量索引分开操作。小何会按问题检索，回答下方可展开雅思资料来源。

### 雅思官网助手

在关联的电脑上安装 Chrome 和项目依赖，保持 `npm run tutor:bridge:r7` 运行。可用 `node server/tutor-bridge.js --browser-check` 检查线上连接及 Chrome 启动。手机和电脑用本人的私课账号登录后，在雅思练习或聊天的「官网助手」选择任务，也可直接对小何输入以下指令。

- `官网查询：雅思听力` 读取公开网页和原文链接。
- `官网查询：首尔 2027年1月 雅思考期` 按地点和月份查询学术类机考、纸笔场次。部分地区只有已发布的日期，页面标明数据时间和缺失情况。实际余位请核对报名页。
- `官网下载：l01 音频` 核对指定文件并返回官方链接。需要保存时，在官网助手选「核对下载文件」，再点「确认下载」。若浏览器不允许跨站下载，可以打开原文件。

Playwright 每次使用独立的临时浏览器，只访问预先列出的公开来源。它不会使用个人浏览器的登录状态，也不代办报名、付款或操作任意网址。官网助手返回的内容留在聊天记录中，不会自动送进下一轮模型上下文。

`npm run test:knowledge` 运行离线自动测试。`npm run test:knowledge-browser` 用 Chrome 检查桌面和手机页面。`npm run test:official-live` 访问实际官网核对样题、音频和考期。

`npm test` 运行不依赖真实模型的自动测试。`npm run test:tutor` 会另起一个临时本地端口，禁用第三方对话模型，用真实的本机 MPNet 和微调模型检查跨语言检索、教学、课程读取以及长对话中的更正。

### 首页学习日历

在首页下方选择地点查看雅思学术类考期。蓝色标记机考，紫色标记纸笔考试，绿色标记自己的事项。点日期后可以添加事项，也可以把考试加入倒计时。倒计时按设备所在时区的自然日计算。访客事项仅存本机，登录后新增的事项随账号同步，地点选择按浏览器和账号保存。

选择国家或地区、城市和考点。考点按 IDP 和 British Council 分组。城市可以汇总多处考点，选择某个考点后只显示该考点确认过的日期。中国大陆全国计划独立显示。每个地点都有官方报名入口，请在报名时确认场次和余位。

- 已公布表示找到了所选地点当月的官方日期，或官网明确列出了当月安排。部分列表只覆盖近期场次。
- 尚未公布仅用于已核对的全国公告尚未覆盖的后续月份。
- 数据未同步表示当月数据缺失、过期或官网暂时无法读取。上次成功获取的日期会保留供参考。没有标记的日期也可能有考试。

`data/ielts-directory.js` 统一管理地点和来源。`GET /api/ielts-dates?location=kr-seoul-gangnam-idp` 查询单一考点。Worker 的 Cron Trigger 每 15 分钟执行一批，每个已接入的来源每天轮到一次。每个来源的最近结果保存在 `ExamSchedule` Durable Object。可直接同步 IDP 的学术类结构化场次、日本英检协会发布的英国文化教育协会合作考点月历，以及雅思中国大陆全国考期公告。纯图片公告需要单独核对日期。仅在交互报名系统展示考期、尚无可读取日历的考点保留报名入口。

IDP 中国大陆的场次需要浏览器渲染。`.github/workflows/ielts-mainland.yml` 每天北京时间 04:23 计划运行 Playwright，只读取公开的学术类机考列表。验证结果后将日期保存到 `ielts-calendar` 分支的 `idp-cn.json`，不会改动网站主分支。Worker 按上海日期检查数据时效并逐个核对考点。可在 GitHub Actions 手动运行该任务。运行 `npm run test:calendar` 检查数据和定时刷新，运行 `npm run test:calendar-browser` 测试手机和电脑界面。

### 雅思练习

从导航栏打开「雅思」或访问 [网页题库](https://hexin-11.github.io/english-learning/#ielts)。样题目录在 `data/ielts-practice.js`，试卷和录音从雅思官网和 IDP 加载。若试卷预览失败，可从页面打开原件。公开样题按题型归类，未标成某年实考真题。

听力和阅读按答对题数给分。多种答案写法以每题的答案表为准，忽略大小写、首尾空格和全半角差异。可交换顺序的题按组核对，同一个答案位置只能得一次分。漏答和答错都会进入错题库，答对后移出。练习正确率不能换算为正式雅思成绩。写作和口语提供自评材料。

点「小何讲解」后，先检查自动选出的题干和原文片段，可自行补充或修改。点「发送给小何」才会发送本题的文字、作答和答案。讲解只调用只读教学角色，不发送整份 PDF、音频或其他题的答卷。片段可能不完整，判分和解释请与官网答案对照。

登录后，官方客观题的最近答卷、错题和练习成绩随账号同步。访客记录只保存在当前浏览器。自有试卷可从「导入历年试卷」加入，选择年份、PDF、标准答案及可选的听力 MP3。自有文件和对应记录只存当前浏览器，按账号隔离。清除网站数据前请保留原件。

### LangGraph 任务调度

网站在浏览器运行 LangGraph JS。普通对话先检索课程和记忆，再由模型决定直接回答或请求工具。每批工具执行后，图会检查任务进度和剩余时间。协作学习会并行查询课程、错词和相关雅思资料，待查询完成后再分工。模型可以提议、请教、转交、复核和要求修改。明确的官网查询和收藏命令单独执行。雅思单题讲解不能调用工具，也不会把试卷写进对话历史。

当用户用中文要求讲解语法时，如果讲解员只给了英文内容，或把任务说明翻译成了英文，图会在预算允许时要求它重写一次。明确要求翻译或使用英文时跳过这一步。重写仍受原来的只读权限限制。

网页按账号在当前设备保存任务进度，包括工具结果、分工、草稿和暂停原因。重开网页后点「继续任务」，小何会重新检查操作权限，从未完成的步骤继续。以前版本暂停的任务也能恢复。恢复任务需要使用原来的设备和浏览器，图片需要重新选择。停用本地存储时，进度只能留在当前页。

有确认要求的操作会先在独立的 LangGraph 子图暂停，确认后才执行。确认结果只在内存中有效。执行写操作前会先记录状态，执行后再核验。若写入期间中断，恢复时会提示用户核对结果，不会自动重做。针对尚未开始输出的模型请求，连接失败或收到临时网关错误时最多重试一次。额度不足、已输出部分回复、工具写入和官网操作都不会触发这种重试。

- 调度代码在 [agent-graph.js](js/agent-graph.js)，页面和工具适配在 [agent.js](js/agent.js)，分工规则在 [agent-team.js](js/agent-team.js)。
- `npm ci` 后运行 `npm run build:langgraph` 可生成随网站发布的浏览器包及许可说明。运行时不需要第三方包托管服务或 LangSmith 账号。
- `npm run test:graph` 校验构建产物、动态分工、并行查询和重试。安装 Chrome 后运行 `npm run test:graph-browser` 检查手机和桌面布局下的操作确认、刷新恢复与写入去重。

### 小何的协作学习

在小何的快捷提问中点「协作学习」，编辑好问题后发送。也可以直接输入「结合第 3 课讲解语法，再出 3 道练习，先不给答案」。单独问词义、上传图片和修改课程仍按原流程处理。

浏览器从用户要求中识别交付内容和可读取的课程、错词范围。讲解员、命题员、复核员可跨角色接单。首先有两名成员分别提出负责人、优先级和目标，第二位可以对第一份提议提出不同安排。浏览器按有效提议的优先级选出先做的工作。没有有效提议时使用默认分工。执行中成员可以转交任务、请同伴补充资料、指定下一位成员。复核由未撰写当前草稿的成员完成，可以要求退修。无法确认复核结果时标注初稿。点回复下方「查看协作分工」可以查看最近 20 条动作，草稿和内部提示不进入聊天记录。

一次讲解加出题通常需要 5 次模型请求，发生请教或修订时会增加。可直接验证的简单词汇填空仍可在本机完成。每次执行有 120 秒时间预算，浏览器也会估算收发文本的用量，上限为 20,000 个 Token。估算不包含服务端系统提示和重试。余额不足、超时或连续三轮没有实质进展时，点「继续任务」可沿用已完成的工作。协作角色没有写入工具权限，不能编辑课程。普通对话保留原来的工具和确认流程。

本机双模型模式保留 2B 的工具选择。协作中明确指定的课号和错词由浏览器直接查询。讲解使用微调后的 7B，出题和复核复用已加载的 7B 基础模型。云端沿用原有的模型调度。更新网站时需要同时更新 Worker，使用手机连接本机模型时还要重启本机桥接服务。

### 小何 Agent 的执行范围

模型选择工具，浏览器执行工具并返回实际结果。每次开始或继续任务时，小何有 120 秒的执行预算。连续三轮没有新进展、用完时间或模型暂时不可用时，任务会暂停。点「继续任务」可以带着已完成的结果接着做。进度保存在当前浏览器和账号下。刷新后要继续图片任务时，请重新附上原图。

读取概况、列出课程、读取课程详情和课程搜索会自动执行。用户直接指定单词并明确要求收藏或取消收藏时可以直接执行。其他写入、导出和下载需要按项确认。网页会核对本轮请求、操作类型和目标。否定、翻译、假设和含糊请求可能需要重新说明。拒绝的操作不会通过改变参数或恢复任务再次执行。修改后会重新读取状态核验结果。

用户明确说“记住”或表达英语学习目标、发音与讲解偏好时，小何会写入账号隔离的长期学习记忆；登录后该记忆和聊天记录一起进入 Supabase 快照并在设备间同步，退出账号后会从当前页面清除。每次提问还会在浏览器中计算课程相关性，只把匹配的单词与句子片段放入上下文；信息不足时再调用课程详情或搜索工具，避免根据课程标题猜测。

目前可执行的工具包括：

- 学习概况、课程列表、课程详情和课程内容搜索
- 创建课程、修改课名、添加单词或中英句子、删除可编辑课程
- 收藏、取消收藏、标记掌握或待复习
- 打开首页、课程、搜索、收藏、单词卡和拼写页面
- 导出课程 PDF/Word
- 按主题生成黑白简洁风格的 `.pptx` 学习演示并下载；首次使用会从 CDN 按需加载 PptxGenJS

这些能力只在当前英语学习网站和用户已授权的数据范围内执行。小何不会静默控制任意外部网站，也不会自行读取电脑文件、邮箱或其他账号；这类能力需要为每个外部服务单独接入受限工具、身份授权、审计记录和人工确认。长时间任务以后可继续接入 Cloudflare Workflows，使任务支持重试、暂停和人工审批。

### 部署小何后端

公开后端使用 Cloudflare Workers，避免 Render 免费服务休眠后长时间唤醒。Worker 代码位于 `worker/`，Gemini 密钥只保存在 Cloudflare Secret 中。

```bash
npm install
npx wrangler login
npm run worker:secret
npm run worker:deploy
```

公共文字任务按 Gemini、Cloudflare Workers AI 和已配置的 Groq 的顺序选择模型。正在执行的任务优先沿用上一次成功的可用模型。模型限流或额度不足时，后端会暂时跳过该模型，并带上已完成的工具结果切到其他可用模型。聊天图片识别和课程 OCR 使用 Gemini。

公开 Worker 的 `CHAT_VENDOR_MODE` 为 `off`，暂停豆包和 DeepSeek。要恢复 APInex 提供的 `free/deepseek-v4.1-flash`，将 `CHAT_VENDOR_MODE` 设为 `free`，确认生产环境已有 `APINEX_API_KEY` 密钥，再部署 Worker。小何切换到这个模型时，文字请求会发给 APInex。免费额度用完时自动切到下一个可用模型。[APInex 免费模型与额度说明](https://apinex.bond/guides/free-llm-api-keys-for-developers-complete-list)

按需执行对应的密钥命令，在 Wrangler 的提示里输入密钥，然后部署 Worker。

```bash
npx wrangler secret put APINEX_API_KEY --config worker/wrangler.jsonc
npm run worker:secret:groq
npm run worker:deploy
```

执行 `npm run worker:secret` 时在终端安全输入 `GEMINI_API_KEY`，不要把密钥写进 `worker/wrangler.jsonc`、`js/config.js` 或提交到 GitHub。当前公开地址为 `https://xiaohe-english-agent-hexin11.hexin20021111.workers.dev`；访问 `/health` 可以检查 `configured`、`runtime` 和 `capabilities.vision`。`render.yaml` 暂时保留为回滚方案，但网页不再连接 Render。

#### 站长专用的 OpenAI 接口

此功能默认关闭。站长登录后，小何优先尝试符合条件的本机微调模型。本机未响应时，可用 OpenAI Responses API 处理文字任务，再按公共顺序回退。开启后，本次任务所需的对话、课程检索结果和工具步骤可能发送给 OpenAI。请求设置了 `store: false`，沿用网站的权限检查与操作确认。站长身份由 Worker 向 Supabase 验证。访客及其他账号不会使用这把密钥。

在绑定了赠送额度的组织下创建项目密钥。密钥以 `OPENAI_API_KEY` 存为 Cloudflare Worker Secret。确认账单后才将 Worker 开关 `OPENAI_ENABLED` 设为字符串 `true`。如需让手动配置在后续部署中保留，可将开关也作为 Secret 保存。默认模型为 `gpt-5.4-mini`，可通过 `OPENAI_MODEL` 指定支持 Responses 和函数调用的模型。不要把密钥放进静态网页或版本库。

`/health` 中的 `capabilities.ownerOpenAI` 仅代表配置已就绪。打开小何，在聊天窗顶部选择模型。站长登录后可手动选择 GPT-6.3 Astra、GPT-6.2 Sol、GPT-6.1 Terra、GPT-5.4 mini、GPT-5.4、GPT-5.4 nano 和已配置的本机微调模型。本机微调需要电脑在线并运行服务。公共选项按配置显示 Gemini 和 Cloudflare Workers AI。模型列表由 `GET /api/chat/models` 按账号权限返回，每次请求都会核验私有模型的访问权限。

默认仍为自动选择。增加 GPT-6 系列不会改变自动调度或提高每次请求的输出上限。三款新模型使用 `low` 推理强度，手动选择后按对应模型的 API 价格计费。菜单显示小何支持的模型，能否调用还取决于 OpenAI 项目权限和可用额度。

选择会按账号保存在当前浏览器中。手动指定的模型不可用时，任务会暂停。切换模型后点「继续任务」可保留已完成的步骤。图片识别请选自动或 Gemini。回复旁会显示实际使用的模型。运行 `npm run test:openai` 和 `npm run test:models-browser` 可在模拟环境中验证权限和模型切换，不消耗额度。

赠送额度到期或耗尽后，已有付费余额或自动充值可能产生费用。若只使用赠送额度，请检查接收组织的[账单设置](https://platform.openai.com/settings/organization/billing/overview)。自动模式在模型返回额度不足时会回退，但这一机制无法区分赠送额度与已购额度。详见[官方额度说明](https://developers.openai.com/api/docs/guides/chatgpt-api-credits)。

### 联网搜索公开网页

在小何的聊天框输入 `联网搜索：BBC Learning English`。默认使用免密钥的 [Mwmbl](https://developer.mwmbl.org/)，返回公开网页的摘要和原文链接。搜索服务只会收到输入的关键词。

将 `BAIDU_QIANFAN_API_KEY` 配置为 Worker Secret 后，也可以输入 `百度搜索：雅思口语练习`，使用[百度千帆的网页搜索](https://cloud.baidu.com/doc/qianfan-api/s/wmwbk70bv)。本地 Node 后端可在 `.env.local` 中配置同名环境变量。

```bash
npm run worker:secret:baidu
```

### 配置账号与云数据库

云同步使用 Supabase Auth 和 Postgres。未配置时账号入口会显示“云同步尚未配置”，其他本地功能不受影响。

1. 在 Supabase 创建项目。
2. 打开 `SQL Editor`，运行 [`supabase/schema.sql`](supabase/schema.sql)。该脚本会创建 `user_snapshots`、`profiles`、`site_content` 三张表，并启用 Row Level Security：每个用户只能访问自己的同步快照，只有管理员能发布全站公共课程。
3. 在项目的 `Connect` 或 `Settings → API Keys` 中复制 Project URL 与 **Publishable key**。
4. 修改 `js/config.js`：

```js
supabaseUrl: "https://你的项目.supabase.co",
supabasePublishableKey: "sb_publishable_你的公开客户端密钥",
wechatProvider: ""
```

5. 在 `Authentication → URL Configuration` 中添加：

```text
http://127.0.0.1:4173/
http://127.0.0.1:4173/?auth=recovery
https://hexin-11.github.io/english-learning/
https://hexin-11.github.io/english-learning/?auth=recovery
```

6. 邮箱采用“注册时验证邮箱，之后使用密码登录”。请在 `Authentication → Sign In / Providers → Email` 保持邮箱登录和 `Confirm email` 开启，并继续使用已经配置好的自定义 SMTP。注册邮件使用 `Authentication → Emails → Confirm sign up` 模板；“设置或忘记密码”使用 `Reset password` 模板。两个模板都必须保留 `{{ .ConfirmationURL }}` 链接。Supabase 只负责加密认证，密码不会写入网页代码、`profiles` 或 `user_snapshots`。
   将 [重置邮件模板](supabase/templates/recovery.html) 填入 Supabase 的 `Authentication / Emails / Reset password` 正文并保存。邮件标题可以保留 `Reset your password`。按钮和可复制网址都使用 Supabase 生成的一次性验证链接。不能用网站首页或 `{{ .RedirectTo }}` 代替。发布 GitHub Pages 或 Worker 不会更新邮件模板。用测试邮箱重新申请后，检查最新邮件的按钮和网址是否指向同一个验证地址。
7. 已经通过旧版邮箱验证码登录过的账号不需要重新注册。打开网站登录页，点击“设置或忘记密码”，在邮件链接打开的页面设置一次密码即可。登录后的“账号设置”可以修改密码或发送邮箱变更确认；用户 ID、管理员角色和学习数据不会因此改变。
8. 在 SQL Editor 运行 [`supabase/enable-password-auth-and-private-owner.sql`](supabase/enable-password-auth-and-private-owner.sql)，确保第 1–5 课绑定到原 Gmail 用户 ID。这样该账号以后修改登录邮箱，私人课程也会继续保留。

### 设置第一个管理员

普通注册账号默认都是 `user`，不会看到管理台，也不能修改全站公共课程。设置站主账号时：

1. 先在网站完成一次注册并验证邮箱，让 `profiles` 表生成该账号。
2. 打开 [`supabase/promote-admin.sql`](supabase/promote-admin.sql)，把 `YOUR_ADMIN_EMAIL` 替换成需要设为管理员的登录邮箱。
3. 在 Supabase `SQL Editor` 运行修改后的脚本。
4. 回到网站退出再登录，或刷新页面。顶部会出现“管理台”，账号窗口会显示“管理员”。
5. 在管理台勾选需要公开的课程，再连续点击两次“发布为全站公共课程”。

不需要维护两套网站或两个注册页面：所有人使用同一个登录入口，Supabase 中的角色决定登录后显示普通学习页面还是额外的管理员控制台。前端隐藏按钮只是交互层，真正的发布权限由数据库 RLS 强制执行。

### 可选：启用微信登录

微信登录没有在前端保存 AppSecret。正式启用前需要：

1. 在微信开放平台申请并通过网站应用审核，取得 AppID 与 AppSecret，并配置授权回调域名。
2. 在 Supabase `Authentication → Providers` 新建自定义 OAuth2 Provider，标识使用 `custom:wechat`。微信账号通常不返回邮箱，配置时需要允许邮箱为空。
3. 将 Supabase 显示的 Callback URL 填入微信开放平台，并在 Supabase 保存微信 OAuth 的授权、Token 和用户信息端点。
4. 仅在配置完成后，将 `js/config.js` 中的 `wechatProvider` 改为：

```js
wechatProvider: "custom:wechat"
```

AppSecret 只保存在 Supabase 服务端配置中，绝不能写入 `js/config.js`、`.env.example` 或公开仓库。手机号短信登录目前未启用，因此不会产生验证码短信费用。

Publishable key 是给网页客户端使用的公开低权限密钥，安全性由登录会话和数据库 RLS 策略保证。绝不能把 Supabase Secret key、`service_role` key 或数据库密码写入前端。

首次启用账号隔离时，已经登录的原账号会自动接管升级前的本机记录。之后每次登录都会清除访客工作区并读取该账号自己的云端快照；本机修改会自动上传，并通过 Supabase Realtime 通知同账号的其他设备立即检查更新。若实时连接暂时不可用，页面会每 15 秒兜底检查，并在重新联网或切回页面时立即检查。只有两台设备同时修改产生冲突时才需要人工选择版本。退出时会先同步，若同步失败则暂停退出，避免无提示地丢失学习记录。

## 维护课程内容

课程数据集中保存在 `data/lessons.js`。课文中常用单词的本地发音条目保存在 `data/pronunciations.js`。新增课程时，沿用现有的课程对象结构并填写：

- `id`、`number`、`title`
- `wordSectionTitle`、`readingTitle`
- `words`：英文、音标、中文释义
- `sentences`：英文句子和中文翻译

页面统计、课程列表、搜索和单词卡会自动读取课程数据，无需在多个文件中重复维护。也可以直接在“课程”页面导入自己的学习资料；确认后的结构化课程保存在当前浏览器的 `localStorage`，原始 PDF、Word 或图片不会保存。

管理员可在网页中修改公开课程，并从管理台发布到 `site_content`；普通用户打开公共课程时只能学习、点读、收藏和记录进度，不会看到修改或删除入口。课程卡片右侧的拖动把手支持鼠标、触摸和键盘上下键排序，新建或导入的课时固定放在列表最前面；顺序保存在课程编辑状态中，登录后同步到该账号自己的 `user_snapshots`。每个人仍可使用课时旁边的加号、文件导入功能创建私人课程，私人课程的改名、整课删除和内容增删先保存在 `localStorage`，不会被其他账号看到。所有删除和全站发布操作都采用二次点击确认。

第一至第五课被标记为 `hexin20021111@gmail.com` 的账号专属课程：其他账号和访客不会加载，管理台不会列出，发布接口也会再次过滤。若旧版本曾把它们写入 `site_content`，请在 SQL Editor 运行 [`supabase/remove-private-lessons-from-public.sql`](supabase/remove-private-lessons-from-public.sql) 清除旧公共副本；该脚本不会修改任何用户的 `user_snapshots`。

## 安装小何英语

用系统浏览器打开[小何英语](https://hexin-11.github.io/english-learning/)，点击首页的「安装小何」。安装后可以从桌面启动，浏览器和安装版可能需要分别登录。换设备前请先确认云同步已完成。访客学习记录和本机导入的文件不会随安装自动迁移。

- iPhone 和 iPad 在 Safari 的分享菜单里选择「添加到主屏幕」，看到「作为网页 App 打开」时将它开启。
- 安卓在 Chrome 菜单中选择「添加到主屏幕」或「安装应用」。
- 电脑可以用 Chrome 或 Edge 的安装入口。Mac 也可以在支持的 Safari 版本中使用「添加到程序坞」。

安装后请先联网打开一次。离线时可重新打开首页和练习页面，复习已经存在这台设备上的内容。首次登录、云同步、在线词典、AI 对话以及未下载的模型和音频需要网络。清除站点数据会移除离线缓存，也可能清除尚未同步的本地记录。

## 部署到 GitHub Pages

修改静态文件后，运行 `npm run build:pwa` 并一同提交 `sw.js`。运行 `npm run check:pwa` 可检查离线版本是否匹配。安装了 Chrome 时可用 `npm run test:pwa` 在本地检查安装提示、离线重开、缓存隔离和恢复联网。线上有更新时可保存练习后点击「刷新更新」，或关闭所有小何页面再重开。

1. 将项目提交并推送到 GitHub 仓库。
2. 打开仓库的 `Settings → Pages`。
3. 在 `Build and deployment` 中选择 `Deploy from a branch`。
4. 选择需要发布的分支以及 `/ (root)`，保存设置。

前端仍只使用相对路径，可直接运行在 GitHub Pages。Supabase Auth 与云数据库可以直接从 GitHub Pages 前端访问；小何由独立的 Cloudflare Worker 提供 HTTPS 接口。`js/config.js` 只包含公开的 Worker 地址，Gemini 密钥保存在 Cloudflare Secret 中，不会进入前端或 GitHub。

## 浏览器说明

系统朗读使用浏览器 `SpeechSynthesis`。网页会在打开后多次读取设备声音，也可以点击「刷新」。可用英语声音的数量取决于操作系统和浏览器。未登录时使用「访客」资料。登录的设备可以同步头像、网名和学习记录。

朗读设置分别列出设备、内置和自定义声音。支持 WebAssembly、Web Worker 和 Web Audio 的浏览器可选用八个内置英语音色。选择后点「试听」会按需下载模型和预设，共约 220 MB。设备声音不需要这个模型。

在「英语声音」下可以用两种方式添加自己的声音或已明确获授权的声音。

- 点「录音」并允许使用麦克风。可以照着示例读 5 至 10 秒。至少录 3 秒，可手动停止，录满 10 秒自动停止。录好后可以回放原声、重录。录音时关闭弹窗或切到后台会丢弃当次录音并释放麦克风。请使用支持录音的浏览器打开 HTTPS 网站或本机回环地址。
- 点「导入音频」，选择或拖入一段清晰的单人录音，建议 5 至 10 秒，文件上限 20 MB。导入文件不需要麦克风权限。

录音、生成和试听时都可以填写名称。重录会保留手填名称，默认名称会自动加序号以区分多段录音。确认授权后，输入新的英文句子，点「生成并试听」。满意后点「生成并保存」，即可用新音色点读课程。

打开「英语声音」列表，单击选择声音，双击自定义声音的名称即可直接编辑，手机也可以长按。按回车或点到输入框外保存，按 Esc 取消。使用键盘时可用方向键选中一行并按 F2 编辑。也可以直接双击当前显示的自定义名称。改名不切换朗读声音，也不需要重新生成。

「听原声」播放保存的参考片段，「试听」用选中的音色合成新句子。词典和单词弹窗的「当前声音」也使用所选音色。明确标为美式或英式的按钮仍使用设备发音。如果原声含有背景人声、音乐或回声，建议在安静处用自然的语气重新录一段完整英文。

录音时，网页会请求关闭通话降噪、回声消除和自动增益，具体取决于设备支持。浏览器选取连续、有效声音较多的片段，适当调高偏低的音量。末尾的处理参照 [Pocket TTS 的参考录音处理方法](https://github.com/kyutai-labs/pocket-tts/blob/main/pocket_tts/data/audio_utils.py)，保留很短的停顿。旧录音在使用时重新处理，原有记录不被覆盖。自定义声音按原速试听，便于和「听原声」对比。课程朗读保留设置的语速，并通过 WSOLA 保留音高。

「按原声校准」默认开启，按录音分别保存设置。浏览器会比较原声和合成语音的音高与各频段的能量，在有足够人声时小幅调整。校正音高最多一个半音，过短或不可靠的样本会跳过。原始录音保持不变。可切换开关后再次试听，比较同一句的效果。「上次试听」会显示实际播放的模型。

浏览器会先合成完整短句再播放，首次开口可能需要多等几秒。超过 280 个字符的长文可在自然停顿处分段播放。网页会在内存中保留最近生成的最多 8 条短音频，每条最长 12 秒，5 分钟后清除。切换账号或离开页面也会清除。相同录音、模型和文字可以复用合成结果，改变语速或切换校准不必重新生成。

默认由浏览器在本机合成。导入音色首次下载约 170 MB，和内置声音共用大部分文件。参考音频片段按账号保存在当前浏览器的 IndexedDB 中，不随学习记录上传。在其他设备或其他浏览器使用时需要重新导入或录音。音色相似程度因录音和模型而异。

使用 [Kyutai Pocket TTS](https://huggingface.co/kyutai/pocket-tts) 和 [vlapky 的 ONNX 版本](https://huggingface.co/vlapky/pocket-tts-onnx)，模型按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 提供。项目内的 [pocket-tts-js](vendor/pocket-tts-js/LICENSE) 调整了加载、重试和音色缓存逻辑。

#### 在电脑上生成自定义声音

登录私课账号后，在「英语声音」选中已有录音，点「开启并试听」。也可以在录音框里勾选「电脑高保真 Qwen3-TTS」。这个选项默认关闭，按账号保存在当前浏览器。录音框打开后完成登录验证或从另一个标签开启时，当前录音仍需在框内手动勾选才能发送。网页会在试听完成时注明实际使用的模型。高保真试听失败会提示重试，想听浏览器版本可取消勾选。

开启后，首次使用新旧自定义音色时，网页把选取的 3 至 10 秒参考片段经 Cloudflare 转发到本人的电脑。[Qwen3-ASR 0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B) 识别原话，[Qwen3-TTS 1.7B Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base) 结合文字、音频编码和说话人特征生成英文朗读。针对同一音色和文本固定采样种子，减少重复朗读的音色变化。建议用自然语速录一句完整的英文，先试听并核对转写。

后续朗读通常只传音色标识和英文文本。「听原声」始终在浏览器中播放。课程朗读遇到电脑离线、忙碌、推理超时或文本超出支持范围时，网页提示并尝试使用浏览器的 Pocket TTS。电脑每次处理最多 280 个字符的英文，生成最长 30 秒的音频。模型空闲 5 分钟会释放显存，切换教学和语音时也会释放上一个模型。

电脑不另存原始波形。转写、音频编码和说话人特征保存在个人目录的 `.xiaohe/voice-prompts`，最多保留最近创建的 64 份，包括只试听过的音色。这些数据可以复现声音，请像录音一样保管。关闭选项会停止后续发送，已有缓存仍会保留。可在服务停止时清空该目录，下次启用后会按需重新提取。

安装时使用 Windows、Python 3.11、uv 和支持 CUDA 12.4 的 NVIDIA 显卡。语音环境与教学模型相互独立。两个 Qwen 包声明的 Transformers 补丁版本不同，以下命令单独安装推理依赖，再用同一个已测试的 4.57.6 版本运行。模型权重约 6.42 GB。下载脚本会核对三个权重文件的 SHA-256。

```powershell
$voice = "$HOME\.xiaohe\voice-env"
$py = "$voice\Scripts\python.exe"
uv venv --python 3.11 $voice
uv pip install --python $py --index https://download.pytorch.org/whl/cu124 torch==2.6.0+cu124 torchaudio==2.6.0+cu124
uv pip install --python $py -r server/voice-requirements.txt
uv pip install --python $py --no-deps qwen-asr==0.0.6 qwen-tts==0.1.1
& $py -B server/download_voice.py
& $py -B tests/qwen_voice_test.py
npm run test:voice-relay -- --real
```

按照上文配置并启动一个 `npm run tutor:bridge:r7` 进程。另开终端执行 `node server/tutor-bridge.js --voice-check`，检查线上中转、依赖、模型文件和显卡。该检查不读取录音。运行 `npm run test:voice-relay -- --real 录音.pcm` 可在本机通过模拟登录和真实语音模型测试生成，输入须为 24 kHz 单声道 PCM16LE 原始数据。使用测试录音时也会生成电脑音色缓存。

课程内容、学习进度和中英文课程搜索都可在本机完成。查询课程外的英文单词时需要联网，输入内容会发送至 [Free Dictionary API](https://dictionaryapi.dev/) 获取音标和英文释义，并发送至 [MyMemory](https://mymemory.translated.net/doc/spec.php) 获取中文直译。单词卡图片通过 [Openverse](https://openverse.org/) 检索，结合课程词义、图片标题和标签进行相关度筛选，并显示作者、许可和来源链接；具体词优先使用直接匹配的实物照片，抽象词使用经过限定的生活情景图，低置信度结果则改用包含中文词义的黑白概念卡，不会强行展示错误图片。候选图片、人工选择和相邻卡片预加载都会保存在当前浏览器中，以减少重复请求和等待。以上服务均无需在项目中配置 API key。

导入功能按需从 CDN 加载 [PDF.js](https://mozilla.github.io/pdf.js/)（PDF 文字与页面渲染）、[Mammoth](https://github.com/mwilliamson/mammoth.js)（DOCX 纯文本提取）和 [Tesseract.js](https://github.com/naptha/tesseract.js)（图片与扫描页 OCR）。PDF 导出按需加载 html2pdf.js；因此首次导出 PDF 也需要联网，Word 兼容文件可直接在浏览器中生成。文件内容只在当前浏览器中处理；首次使用对应解析器时需要联网。旧版 `.doc` 请先另存为 `.docx`。OCR 不支持手写文字，识别结果应在预览区核对后保存。

## 发音数据说明

课程词表优先显示教材中原有音标；课文逐词弹层的补充北美英语音标由 [CMU Pronouncing Dictionary](https://github.com/cmusphinx/cmudict) 派生。CMUdict 版权归 Carnegie Mellon University 所有，项目文件中保留了其许可与免责声明摘要，完整条款以源仓库 `LICENSE` 为准。英式与美式的实际朗读由浏览器中对应地区的系统语音生成。
