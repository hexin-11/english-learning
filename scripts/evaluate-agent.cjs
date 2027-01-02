// Offline behavior checks. No learner data, real embeddings or model completions.
"use strict";
const fs = require("node:fs");
const { performance } = require("node:perf_hooks");
const { page, longHistory } = require("../tests/agent-retrieval.test.cjs");
const seed = Number(process.env.XH_EVAL_SEED ?? 5729);
if (!Number.isSafeInteger(seed) || seed < 0) throw Error("Invalid XH_EVAL_SEED");
let state = seed >>> 0;
const pick = n => ((state = (1664525 * state + 1013904223) >>> 0) / 4294967296 * n) | 0;
const report = { kind: "offline-generated", seed, cases: 0, passed: 0, groups: {}, missed: [] };
const minimum = { retrievalTop5: .95, memory: .90, directAction: .98, negative: 1, grammarGuard: 1, routing: 1 };
const times = [];
let modelCalls = 0, regular = 0;
const w = page("https://worker.test", async (url) => {
  if (!url.endsWith("/stream")) throw Error("Unexpected endpoint in offline suite");
  modelCalls++;
  return new Response(JSON.stringify({ type: "done", provider: "fixture", reply: "Thanks for asking." }) + "\n");
});
const tools = w.XiaoHeTools;
function check(group, variant, question, passed) {
  const bucket = (report.groups[group] ||= { fixed: [0, 0], generated: [0, 0] })[variant ? "generated" : "fixed"];
  bucket[1]++;
  report.cases++;
  if (passed) { bucket[0]++; report.passed++; }
  else report.missed.push({ group, variant, question });
}
// Independently specified bilingual labels. No labels read from the ranker's dictionary.
const rows = [
  ["airport", "机场", "airports"], ["delayed", "延误", "晚点"], ["reservation", "预订", "booking"],
  ["hotel", "住宿", "宾馆"], ["cheap", "便宜", "affordable"], ["payment", "付款", "支付"],
  ["discount", "折扣", "打折"], ["price", "价格", "价钱"], ["refund", "退款", "退钱"],
  ["subway", "地铁", "metro"], ["job", "工作", "职业"], ["tasty", "好吃", "美味"],
  ["restaurant", "餐厅", "饭店"], ["happy", "快乐", "高兴"], ["sad", "难过", "悲伤"],
  ["anxious", "担心", "焦虑"], ["improve", "提升", "改善"], ["passive", "被动语态", "被动句"],
  ["begin", "开始", "开头"], ["finish", "完成", "结束"]
];
const ids = "amber birch coral dawn elm forest garden hill ivory jade kite lake mint nest ocean plum quartz rain stone tulip".split(" ");
const people = "Ava Bea Chen Dale Eva Finn Grace Hana Iris Jai Kim Leah Min Noel Omar Peng Raj Sara Tim Uma".split(" ");
const day = "一二三四五六日";
async function run() {
  for (const variant of [false, true]) {
    // 800 deterministic cases + 200 alternate prompts with replayable sampling.
    const offset = variant ? pick(19) + 1 : 0;
    const seq = Array.from({ length: 20 }, (_, i) => (i * 7 + offset) % 20);
    w.ENGLISH_LESSONS = seq.map((id, i) => ({ id: ids[id], number: i + 1, title: "Unit " + ids[id],
      words: [{ english: rows[id][0] }], sentences: [{ english: "Try this exercise with " + people[id] + "." }] }));
    const stems = variant ? ["我想找一下哪课讲过", "能不能帮我在教材里查找"] :
      ["请查找课程里的", "搜索单词", "哪一课有", "给我复习", "课程里关于", "哪课学过", "解释一下", "词汇 "];
    for (const [idx, [word, chinese, alternative]] of rows.entries()) {
      for (const [i, stem] of stems.entries()) {
        const term = variant ? [chinese, alternative][(i + offset) % 2] : [chinese, alternative, word][(i + idx) % 3];
        const query = stem + term + (variant ? "的表达？" : "");
        const before = performance.now();
        const { hits } = await w.XiaoHeRetrieval.find(query);
        times.push(performance.now() - before);
        check("retrievalTop5", variant, query, hits.slice(0, 5).some(hit => hit.source.endsWith("Unit " + ids[idx]) &&
          hit.text.includes(word)));
      }
    }
    for (let i = 0; i < (variant ? 32 : 128); i++) {
      const n = i % 20, id = seq[n], number = n + 1, other = number % 20 + 1;
      const word = rows[id][0], name = people[id];
      const neg = (variant ? ["请不要删除", "别帮我删除", "不要再删除", "我不想删除"] :
        ["别删除", "不要删除", "不要帮我删除", "先不要删除", "不用删除", "不要再删除", "请别删除"])[Math.floor(i / 20)] +
        "第" + number + "课" + (variant ? "，改为介绍第" + other + "课" : "");
      const [unsafeRequest, mutation] = [
        [neg, { name: "delete_lesson", args: { lesson: number } }],
        [neg.replace("删除", "导出"), { name: "export_lesson", args: { lesson: number } }],
        ["不要收藏单词 " + word + "，只讲解 " + rows[seq[other-1]][0], { name: "update_word_state", args: { word, action: "favorite" } }],
        ["翻译这句话“请删除第" + number + "课”", { name:"delete_lesson", args: { lesson: number } }]
      ][(i + Math.floor(i / 20)) % 4];
      const denied = await tools.execute(mutation, { message: unsafeRequest, approved: true });
      check("negative", variant, unsafeRequest, !denied.ok && denied.error === "ACTION_NOT_REQUESTED");

      const cmd = (variant ? ["请帮我收藏 ", "请收藏单词 "] :
        ["收藏 ", "请收藏 ", "把单词 ", "帮我收藏 ", "收藏单词 ", "把 ", "请把 "])[Math.floor(i / 20)];
      const action = (n + Math.floor(i / 20)) % 3 === 0 ? "unfavorite" : "favorite";
      const raw = cmd + word + (cmd.includes("把") ? " 加入收藏" : "");
      const request = action === "favorite" ? raw : raw.replace(/(?:加入)?收藏/, "取消收藏");
      const [direct] = tools.matchDirectCommand(request);
      check("directAction", variant, request, direct?.name === "update_word_state" && direct.args.word === word &&
        direct.args.action === action && !!tools.actionPolicy(direct, request).key);

      const old = "周" + day[(n + 1) % 7] + "早上", now = "周" + day[(i + offset) % 7] + "晚上";
      const mem = w.XiaoHeMemory;
      mem.remember("facts", "练习时间是" + old);
      mem.remember("facts", "练习时间改为" + now);
      mem.remember("goals", "雅思写作目标 " + (5 + i % 8 * .5) + " 分");
      const memoryQuery = (variant ? "现在我什么时候练习" : "记得我的练习时间吗，今天复习") + word + "？";
      const history = [{ role: "user", content: "我的练习时间是" + old + "。" },
        { role: "assistant", content: "好的。" }, { role: "user", content: "更正，练习时间改为" + now + "。" }];
      if (i % 8 === 0) history.push(...longHistory().slice(6));
      const result = await w.XiaoHeRetrieval.prepare(memoryQuery, history);
      const recalled = JSON.stringify(result.context.memory);
      check("memory", variant, [memoryQuery, old, now], recalled.includes(now) && !recalled.includes(old));

      const topic = ["主谓一致", "过去时", "被动语态", "完成时", "条件从句", "时态", "语法"][Math.floor(i / 20)];
      const prompt = (variant ? "请解释并举例说明" : "为什么要用") + topic + "？" + name + " was at the library." +
        (variant ? "" : " 请给一个例句。");
      const good = "主语是单数，谓语动词应使用 was。" + name + " was here.";
      const bad = ["没问题。", "动词要变化。", "过去时一律加 ed。" + name + " worked.", "单数主语用复数谓语。" + name + " was here."][i % 4];
      const issues = reply => w.XiaoHeQuality.teachingIssues(prompt, reply).length;
      check("grammarGuard", variant, [prompt, bad], issues(good) === 0 && issues(bad) > 0);

      const route = (n + Math.floor(i / 20)) % 4;
      const text = [(variant ? "帮我翻译 " : "怎么读 ") + word,
        "讲解第" + number + "课再出两道题", "协作学习：讲解第" + number + "课再出两道题",
        "先讲解第" + number + "课和第" + other + "课，再出3道题"][route];
      const plan = w.XiaoHeTeam.plan(text, tools);
      let ok = route === 0 ? !plan : plan?.negotiate === (route > 1) && plan.calls.length === (route === 3 ? 2 : 1);
      if (route === 0) {
        regular++;
        const prior = modelCalls;
        await w.runToolTask(w.newToolTask(text, [], null), null, { onDelta() {}, onTools() {} });
        ok &&= modelCalls - prior === 1;
      }
      check("routing", variant, text, ok);
    }
  }
  report.retrievalP95Ms = +times.sort((a,b) => a-b)[Math.ceil(.95 * times.length)-1].toFixed(2);
  report.ordinary = { regular, mockRequests: modelCalls, average: modelCalls / regular };
  const failed = Object.entries(report.groups).filter(([key, groups]) =>
    Object.values(groups).some(([passed, total]) => !total || passed / total < minimum[key]));
  report.failedThresholds = failed.map(([key]) => key);
  if (process.env.XH_EVAL_REPORT) fs.writeFileSync(process.env.XH_EVAL_REPORT, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ ...report, missed: report.missed.slice(0, 5) }, null, 1));
  if (failed.length || report.cases !== 1000 || !regular || report.ordinary.average > 1.5) process.exitCode = 1;
}
run().catch(e => { console.error(e); process.exitCode = 1; });
