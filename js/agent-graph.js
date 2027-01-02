(function () {
  "use strict";

  // The browser owns its learning tools. Only a model node can call the chat
  // service. No graph state, approvals or saved conversations go to LangSmith.
  const { Annotation, StateGraph, MemorySaver, START, END } = window.XiaoHeLangGraph;
  const State = Annotation.Root({
    lane: Annotation(), answer: Annotation(), paused: Annotation(),
    stalled: Annotation(), idle: Annotation(), pending: Annotation(),
    courses: Annotation(), knowledge: Annotation(), evidence: Annotation(),
    drill: Annotation(), turn: Annotation(), tokens: Annotation(),
    specialist: Annotation(), response: Annotation()
  });
  const hasPending = round => Boolean(round?.calls.some((call, i) => !round.results[i]));
  const modelNodes = ["bid", "consult", "teach", "practice", "review", "revise"];
  const finishOrPause = state => state.paused ? "pause" : state.answer ? END : null;
  const reserve = 384;

  // A fresh budget can solve a partially spent turn, but not an oversized
  // prompt. In the latter case condense only reference material, retaining
  // the original user message and the guard separating it from evidence.
  function fitPrompt(prompt, request, estimate, teamBudget) {
    const limit = teamBudget - reserve;
    if (estimate(prompt) <= limit) return prompt;
    if (prompt.history?.length !== 2 || prompt.history[1].role !== "assistant") return null;
    const withReference = content => ({ ...prompt, history: [prompt.history[0], { role: "assistant", content }] });
    const remaining = limit - estimate(withReference(""));
    if (remaining <= 0) return null;
    const short = window.XiaoHeContext.compactText(prompt.history[1].content, request, remaining,
      text => estimate(JSON.stringify(text)));
    return short && estimate(withReference(short)) <= limit ? withReference(short) : null;
  }

  function routeTurn({ turn }) {
    if (turn.actor === "browser") return "localExercise";
    if (turn.type === "bid") return "bid";
    if (turn.type === "ask") return "consult";
    if (turn.type === "revise") return "revise";
    return { teacher: "teach", practice: "practice", reviewer: "review" }[turn.job];
  }

  // Use an isolated native checkpoint for one decision. The user's approval
  // is never written into a reloadable checkpoint. A refresh asks again if
  // execution did not start. The tool journal protects an uncertain write.
  async function approve(prompt, checkActive) {
    const decision = Annotation.Root({ prompt: Annotation(), accepted: Annotation() });
    const graph = new StateGraph(decision)
      .addNode("inspect", state => ({ prompt: state.prompt }))
      .addNode("authorize", state => ({ accepted: state.accepted === true }))
      .addEdge(START, "inspect")
      .addEdge("inspect", "authorize")
      .addEdge("authorize", END)
      .compile({ checkpointer: new MemorySaver(), interruptBefore: ["authorize"] });
    const config = { configurable: { thread_id: "approval" } };
    await graph.invoke({ prompt }, config);
    const snapshot = await graph.getState(config);
    if (snapshot.next.length !== 1 || snapshot.next[0] !== "authorize" || snapshot.values.prompt !== prompt) {
      throw new Error("INVALID_APPROVAL_CHECKPOINT");
    }
    checkActive();
    const accepted = window.confirm(prompt) === true;
    checkActive();
    await graph.updateState(config, { accepted }, "inspect");
    const result = await graph.invoke(null, config);
    checkActive();
    return accepted && result.accepted === true;
  }

  // Plain, versioned task records are the durable checkpoint. On reload the
  // router derives its next safe node from validated evidence, never from a
  // serialized function, a model-provided node name or an old authorization.
  async function run(runtime) {
    const { task, active, timeLeft, checkpoint, maxIdle, teamBudget, agents, estimate, language } = runtime;
    const seen = new Map();
    let plan, sources, check;
    const quality = window.XiaoHeQuality;
    let tries = 0;
    const guard = () => {
      active();
      return timeLeft() > 0;
    };
    const retry = {
      maxAttempts: 2, initialInterval: 300, backoffFactor: 1, jitter: false, logWarning: false,
      retryOn: error => error?.retryable === true && timeLeft() > 2000
    };
    const step = (name, fn) => async state => {
      active();
      runtime.observe?.(name);
      const update = await fn(state);
      active();
      return update;
    };
    const save = (next, idle = 0) => {
      active();
      task.graph = { version: 1, next, idle };
      checkpoint();
    };
    const budget = () => ({ paused: "taskBudget" });
    const checkProgress = (state, changed) => {
      const idle = changed ? 0 : state.idle + 1;
      return idle >= maxIdle ? { idle, paused: "taskStalled" } : { idle };
    };

    const builder = new StateGraph(State)
      .addNode("restore", step("restore", state => {
        if (state.lane === "single" || state.lane === "explain") return { pending: false };
        const pending = hasPending(task.trace.at(-1));
        if (task.team) plan = runtime.teamPlan();
        task.pauseReason = "taskInterrupted";
        save(task.team ? "research" : pending ? "tools" : "retrieve", state.idle);
        return { pending };
      }))
      .addNode("single", step("single", async () => ({ answer: await runtime.single() })))
      // Exam excerpts never enter normal chat, memory, or tool routing.
      .addNode("explain", step("explain", async () => {
        if (!guard()) throw new Error("TIMEOUT");
        const result = await runtime.model({ specialist: runtime.explanation });
        return { answer: runtime.finish(result) };
      }), { retryPolicy: retry })
      .addNode("retrieve", step("retrieve", async () => {
        if (!guard()) return budget();
        sources = await runtime.retrieve();
        tries = 0;
        return { pending: false };
      }))
      .addNode("model", step("model", async state => {
        if (!guard()) return budget();
        if (tries++) runtime.retrying?.();
        const profile = quality?.profile(task, sources);
        let result;
        try {
          result = await runtime.model({ sources, stalled: state.stalled, holdDraft: Boolean(profile) });
        } catch (error) {
          if (error.code === "TIMEOUT" && !guard()) return budget();
          throw error;
        }
        active();
        if (!result.toolCalls.length) {
          if (!profile) return { answer: runtime.finish(result) };
          check = quality.assess(task, sources, result.reply, language, profile);
          if (check.specialist) return { response: result, specialist: check.specialist };
          return { answer: runtime.finish({ ...result, reply: check.reply }) };
        }
        const round = { calls: result.toolCalls, provider: result.provider, results: result.toolCalls.map(() => null) };
        task.trace.push(round);
        task.continuationProvider = result.provider;
        save("tools", state.idle);
        runtime.addSteps(round.calls.length);
        return { pending: true, stalled: false };
      }), { retryPolicy: retry })
      // A single optional check, never retried and never routed to tools.
      // Abort and account changes still take precedence over fallback text.
      .addNode("verify", step("verify", async state => {
        if (timeLeft() > 2000 && estimate(state.specialist) + reserve <= state.tokens) {
          let result;
          try {
            result = await runtime.model({ specialist: state.specialist });
          } catch {
            active();
          }
          active();
          const reply = quality.accept(check, result);
          if (reply) return { answer: runtime.finish(reply === check.reply ? state.response : { ...result, reply }) };
        }
        return { answer: runtime.finish({ ...state.response, reply: check.fallback || check.warning + "\n" + check.reply }) };
      }))
      .addNode("tools", step("tools", async state => {
        if (!guard()) return budget();
        const round = task.trace.at(-1);
        await runtime.tools(round);
        active();
        if (hasPending(round)) return budget();
        const progress = checkProgress(state, round.results.some(({ result }) => result.ok && !result.repeatedCallSkipped));
        save("retrieve", progress.idle);
        return { ...progress, pending: false };
      }))
      // Fan out independent, read-only lookups. Both nodes must finish
      // before assembling a prompt or allowing any specialist to volunteer.
      .addNode("courseResearch", step("courseResearch", async () => {
        if (!guard()) return { courses: null };
        return { courses: await runtime.research(plan) };
      }))
      .addNode("knowledgeLookup", step("knowledgeLookup", async () => ({
        knowledge: guard() ? await runtime.knowledge(plan) : []
      })))
      .addNode("assemble", step("assemble", state => {
        if (!state.courses || !guard()) return budget();
        if (state.courses.some(item => !item)) return { answer: { reply: agents.label("empty", language) } };
        const evidence = [...state.courses];
        if (state.knowledge.length) evidence.push({ knowledge: state.knowledge });
        const drill = plan.roles.includes("practice") && agents.vocabularyPractice(plan, evidence);
        if (drill && !plan.roles.includes("teacher") && !task.team.completed.length && !task.team.next) {
          return { answer: runtime.finish({ reply: drill, provider: "browser" }) };
        }
        return { evidence, drill };
      }))
      .addNode("assign", step("assign", state => {
        const current = task.team;
        if (current.completed.at(-1)?.role === "reviewer") {
          const review = current.completed.at(-1);
          const reply = agents.finalize(plan, agents.drafts(current), review.reply, language, state.evidence);
          return { answer: runtime.finish({ reply, provider: review.provider, model: review.model }) };
        }
        if (!guard()) return budget();
        const turn = agents.invite(plan, current, state.drill);
        runtime.show(turn);
        tries = 0;
        if (turn.actor === "browser") return { turn, specialist: null };
        const specialist = fitPrompt(agents.prompt(plan, current, turn, state.evidence, task.history),
          plan.request, estimate, teamBudget);
        if (!specialist) {
          const reply = ({ en: "This request exceeds one study session's budget. Please use fewer materials or a shorter request.",
            ko: "요청이 협업 한도를 넘었어요. 자료를 줄이거나 요청을 짧게 해 주세요.",
            ja: "協力学習の上限を超えました。資料を減らすか、依頼を短くしてください。" })[language] ||
            "这一步超出单次协作预算。请减少资料或缩短要求后再试。";
          return { answer: runtime.finish({ reply, provider: "browser" }) };
        }
        if (estimate(specialist) + reserve > state.tokens) return { paused: "taskTeamBudget" };
        return { turn, specialist };
      }))
      .addNode("localExercise", step("localExercise", state => ({
        response: { reply: state.drill, provider: "browser" }
      })))
      // A language correction is a separately budgeted text-only turn. It
      // cannot issue tools or retry itself, and only replaces a flawed draft.
      .addNode("repairExplanation", step("repairExplanation", async state => {
        const specialist = agents.repairPrompt(plan, state.specialist);
        if (!guard() || estimate(specialist) + reserve > state.tokens) return {};
        const response = await runtime.model({ specialist });
        const better = !quality?.unsafeRevision(response.reply) && !agents.needsExplanationRepair(plan, response.reply)
          && !/^(?:DELEGATE|TAKE|ASK|NOTE|BID|REVISE)\b/.test(response.reply);
        return { response: better ? response : state.response,
          tokens: state.tokens - estimate(specialist) - estimate(response.reply) };
      }))
      .addNode("record", step("record", state => {
        const changed = agents.applyTurn(plan, task.team, state.turn, state.response, state.evidence, seen);
        const progress = checkProgress(state, changed);
        save("assign", progress.idle);
        runtime.record(plan, state.turn);
        return progress;
      }))
      .addNode("pause", step("pause", state => {
        task.pauseReason = state.paused;
        save(task.team ? "research" : hasPending(task.trace.at(-1)) ? "tools" : "retrieve");
        return { answer: { paused: state.paused } };
      }));

    for (const name of modelNodes) {
      builder.addNode(name, step(name, async state => {
        if (!guard()) return budget();
        const spent = ++tries * estimate(state.specialist);
        if (spent + reserve > state.tokens) return { paused: "taskTeamBudget" };
        if (tries > 1) runtime.retrying?.();
        try {
          const response = await runtime.model({ specialist: state.specialist });
          return { response, tokens: state.tokens - spent - estimate(response.reply) };
        } catch (error) {
          if (error.code === "TIMEOUT" && timeLeft() < 2000) return budget();
          throw error;
        }
      }), { retryPolicy: retry });
      builder.addConditionalEdges(name, state => {
        if (state.paused) return "pause";
        if (name === "teach" && agents.needsExplanationRepair(plan, state.response.reply)) return "repairExplanation";
        return "record";
      }, ["pause", "record", "repairExplanation"]);
    }

    builder.addEdge(START, "restore")
      .addConditionalEdges("restore", state => {
        if (state.lane === "team") return ["courseResearch", "knowledgeLookup"];
        if (state.lane === "chat") return state.pending ? "tools" : "retrieve";
        return state.lane;
      }, ["single", "explain", "courseResearch", "knowledgeLookup", "tools", "retrieve"])
      .addEdge("single", END)
      .addEdge("explain", END)
      .addConditionalEdges("retrieve", state => state.paused ? "pause" : "model", ["pause", "model"])
      .addConditionalEdges("model", state => finishOrPause(state) || (state.specialist ? "verify" : "tools"), ["tools", "verify", "pause", END])
      .addEdge("verify", END)
      .addConditionalEdges("tools", state => state.paused ? "pause" : "retrieve", ["pause", "retrieve"])
      .addEdge(["courseResearch", "knowledgeLookup"], "assemble")
      .addConditionalEdges("assemble", state => finishOrPause(state) || "assign", ["assign", "pause", END])
      .addConditionalEdges("assign", state => finishOrPause(state) || routeTurn(state), [...modelNodes, "localExercise", "pause", END])
      .addEdge("localExercise", "record")
      .addEdge("repairExplanation", "record")
      .addConditionalEdges("record", state => state.paused ? "pause" : "assign", ["assign", "pause"])
      .addEdge("pause", END);

    const saved = task.graph;
    const stalled = task.pauseReason === "taskStalled";
    const idle = !stalled && saved?.version === 1 && Number.isSafeInteger(saved.idle) &&
      saved.idle >= 0 && saved.idle < maxIdle ? saved.idle : 0;
    let lane = task.team ? "team" : "chat";
    if (runtime.single) lane = "single";
    if (runtime.explanation) lane = "explain";
    const result = await builder.compile().invoke({ lane, stalled, idle, tokens: teamBudget }, {
      // Keep the library's default recursion guard from cutting off useful
      // work. Time, tokens and repeated outcomes determine when to pause.
      recursionLimit: Number.MAX_SAFE_INTEGER,
      configurable: { thread_id: task.owner + ":" + task.id }
    });
    return result.answer;
  }

  window.XiaoHeGraph = Object.freeze({ run, approve });
})();
