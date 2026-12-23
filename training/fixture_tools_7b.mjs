// One offline browser-tool call. No page, account, dictionary, or model service.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { tutorReply } from "../server/local-tutor.js";
import * as tools from "../worker/src/tools.mjs";

const { question, call } = JSON.parse(readFileSync(0, "utf8"));
if (!["list_lessons", "get_lesson_detail", "search_course", "get_review_material"].includes(call.name)) {
  throw new Error("Unsupported fixture tool");
}

const window = {
  ENGLISH_LESSONS: [
    {
      id: "coast", number: 64, title: "岩岸潮汐",
      words: [
        { _id: "a", english: "starfish", chinese: "海星" },
        { _id: "b", english: "seaweed", chinese: "海藻" }
      ],
      sentences: [{ english: "Milo found a shell under the pier.", chinese: "米洛在码头下找到了一枚贝壳。" }]
    },
    {
      id: "cabin", number: 87, title: "林中木屋",
      words: [
        { _id: "a", english: "chimney", chinese: "烟囱" },
        { _id: "b", english: "lantern", chinese: "灯笼" }
      ],
      sentences: [{ english: "Ada left a brass key under the mat.", chinese: "艾达把一把黄铜钥匙放在了垫子下面。" }]
    }
  ],
  LearningStorage: {
    getState: () => ({ mastered: ["coast:a"], review: ["cabin:b"] })
  },
  localStorage: {
    getItem: key => key === "hexin-spelling-preferences:v1"
      ? JSON.stringify({ mistakes: { word: ["word:coast:b", "word:cabin:a"] } }) : null
  },
  location: { hash: "#lessons" }
};
const source = readFileSync(new URL("../js/agent-tools.js", import.meta.url), "utf8");
runInNewContext(source, { window }, { filename: "agent-tools.js" });
const result = await window.XiaoHeTools.execute(call, { message: question });

// Capture the exact follow-up input built by the local tutor, including the
// compact search/list evidence. The placeholder response is discarded here.
let request;
const capture = { run(input) { request = input; return { reply: "captured" }; } };
const context = { lessonIndex: window.XiaoHeTools.context().lessonIndex };
const results = [{ id: call.id, name: call.name, result }];
const trace = [{ provider: "local-qwen", calls: [call], results }];
await tutorReply(capture, tools, { context, trace }, question);
if (request.tools.length || request.messages.at(-1)?.role !== "tool") {
  throw new Error("Missing tool evidence");
}
process.stdout.write(JSON.stringify({ result, request }));
