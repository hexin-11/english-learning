// Optional hardware test. Disable all remote providers, including values from .env.local.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { page, recall, longHistory, revisedHistory } = require("./agent-retrieval.test.cjs");
const { tutorProfile } = require("../server/local-tutor");
process.argv.push("--local-tutor");
Object.assign(process.env, { GEMINI_API_KEY: "", GROQ_API_KEY: "", CHAT_VENDOR_MODE: "off" });
const { server } = require("../server/server.js");

async function run() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const endpoint = "http://127.0.0.1:" + server.address().port;
  const health = await (await fetch(endpoint + "/health")).json();
  assert.ok(health.capabilities.localTutor, "Train the adapter before running the local tutor tests");
  assert.equal(health.model, tutorProfile().model);
  const root = await (await fetch(endpoint)).text();
  assert.match(root, /xiaohe-local-tutor/);
  for (const [, file] of root.matchAll(/(?:src|href)="((?:css|js|data|assets|vendor)\/[^"]+)"/g)) {
    const asset = await fetch(endpoint + "/" + file);
    assert.equal(asset.status, 200, file);
    await asset.arrayBuffer();
  }
  for (const file of ["/.env.local", "/server/server.js", "/training/training.json", "/.git/config"]) {
    assert.equal((await fetch(endpoint + file)).status, 404);
  }
  const request = async (url, options) => {
    assert.ok(url.startsWith(endpoint + "/api/"));
    const response = await fetch(url, options);
    if (!response.ok) throw new Error(await response.text());
    return response;
  };
  console.log("MPNet", await recall(page(endpoint, request)));
  const crossLanguage = page(endpoint, request);
  crossLanguage.ENGLISH_LESSONS = [
    { number: 1, id: "x", title: "A", sentences: [{ english: "I missed my connecting flight because my plane arrived late." }] },
    { number: 2, id: "y", title: "B", sentences: [{ english: "I booked a hotel room in London." }] },
    { number: 3, id: "z", title: "C", sentences: [{ english: "I had lunch with my friends." }] }
  ];
  const matched = await crossLanguage.XiaoHeRetrieval.search("飞机晚点让我没赶上下一班航班");
  assert.equal(matched[0]?.id, "x");
  console.log("Cross-language sentence", matched[0].similarity);
  const chat = async (message, trace = [], context = {}, history = []) => {
    const response = await request(endpoint + "/api/chat/stream", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, trace, context, history })
    });
    const result = JSON.parse(await response.text());
    assert.equal(result.provider, "local-qwen");
    assert.equal(result.model, health.model);
    console.log(message, result.model, result.toolCalls, result.reply);
    return result;
  };
  const site = page(endpoint, request);
  const message = "请列出我有哪些课程";
  const { context } = await site.XiaoHeRetrieval.prepare(message, []);
  const answer = await chat(message, [], context);
  assert.equal(answer.toolCalls[0]?.name, "list_lessons");
  const call = answer.toolCalls[0];
  const result = await site.XiaoHeTools.execute(call);
  assert.equal(result.lessons.length, 3);
  const grounded = await chat(message, [{ provider: "local-qwen", calls: [call], results: [
    { id: call.id, name: call.name, result }
  ] }], context);
  assert.match(grounded.reply, /Food|Time|Travel/);
  assert.equal(grounded.toolCalls.length, 0);
  const teaching = await chat("He have a pen. 这句话哪里有错？");
  assert.match(teaching.reply, /He has a pen/i);
  assert.doesNotMatch(teaching.reply, /用 be/);
  const followup = "我之前把练习时间改成了什么时候？";
  const recallContext = await site.XiaoHeRetrieval.prepare(followup, longHistory());
  const remembered = await chat(followup, [], recallContext.context, recallContext.history);
  assert.match(remembered.reply, /周五|星期五|Friday/i);
  const initial = "练习时间最初是什么时候？";
  const earlier = await site.XiaoHeRetrieval.prepare(initial, longHistory());
  assert.match((await chat(initial, [], earlier.context, earlier.history)).reply, /周三|星期三|Wednesday/i);
  if (process.env.XIAOHE_TUTOR_MODEL === "dual-r7") {
    const agreement = await chat("请改正下面这句话中用错的一个词，写出完整英文句子，再用中文说明原因。\nThe only key to the cabinets hang beside the door.");
    assert.match(agreement.reply, /key to the cabinets hangs/);
    assert.match(agreement.reply, /中心词 key|主语.{0,10}key/);
    assert.doesNotMatch(agreement.reply, /冠词/);
    const forms = await chat("不规则动词 break 的过去式和过去分词怎么拼？");
    assert.match(forms.reply, /\bbroke\b.*\bbroken\b/);
    const spelling = await chat("动词 study 的一般现在时第三人称单数形式怎么写？请说明拼写规则。");
    assert.match(spelling.reply, /studies.*辅音字母.*y.*i.*es/);
    const past = await chat("请改正这个问句中的一处错误，并解释原因。Did you saw my bag this morning?");
    assert.match(past.reply, /Did you see my bag this morning\?[\s\S]*原形\s*see/i);
    const sentence = await chat("写一个含 polite 的英语句子并译成中文。");
    assert.match(sentence.reply, /\bpolite\b.*[.!?][\s\S]*[礼貌客气]/i);
    for (const [question, expected] of [[initial, /周一|星期一|Monday/i], [followup, /周二|星期二|Tuesday/i]]) {
      const input = await site.XiaoHeRetrieval.prepare(question, revisedHistory());
      const response = await chat(question, [], input.context, input.history);
      assert.match(response.reply, expected);
      assert.doesNotMatch(response.reply, /周[三四五六日]|星期[三四五六日]/);
    }
    const team = page(endpoint, request);
    const runTeam = async (question) => {
      const task = team.newToolTask(question, [], null);
      const response = await team.runToolTask(task, null, {});
      assert.equal(response.provider, "local-qwen");
      assert.ok(task.team.completed.every((step) => step.provider === "local-qwen"));
      assert.equal(task.team.completed.at(-1).role, "reviewer");
      return response.reply;
    };
    const quiz = await runTeam("协作学习：请讲解一般过去时，再出两道填空题，先不给答案。");
    assert.match(quiz, /过去时/);
    assert.equal(quiz.match(/（　）/g)?.length, 2);
    assert.doesNotMatch(quiz, /答案|题数或格式/);
    const counted = await runTeam("协作学习：讲解一般过去时，给我两道填空题，先不要答案。");
    assert.match(counted, /过去时/);
    assert.equal(counted.match(/（　）/g)?.length, 2);
    assert.doesNotMatch(counted, /答案|题数或格式/);
    const correction = await runTeam("协作学习：He have a pen. 帮我改错并说说理由。");
    assert.match(correction, /He has a pen/i);
    assert.match(correction, /第三人称|三单/);
    console.log("Local dual-r7 study team passed grammar, exercise and review checks.");
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
