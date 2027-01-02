(function (install) {
  "use strict";

  if (typeof module === "object" && module.exports) {
    module.exports = install(require("./agent-context.js"));
  } else {
    window.XiaoHeToolContext = install(window.XiaoHeContext);
  }
})(function (context) {
  "use strict";

  const {
    compactText, estimateTokens, instructionPriority, jsonBytes, relevance, selectHistory, selectWithinBudget,
    tokenBudget, utf8Bytes
  } = context;
  const TRACE_BUDGET_BYTES = 240000;
  const TOOL_SUMMARY_BUDGET_BYTES = 8000;
  const MUTATING_TOOLS = new Set([
    "create_lesson", "edit_lesson", "delete_lesson", "update_word_state", "export_lesson", "create_presentation"
  ]);
  const STATUS_FIELDS = /^(?:ok|tool|error|status|verified|actionMayHaveRun|repeatedCallSkipped|denied|truncated|compacted|blockedActions|explicitAction)$/i;
  const IDENTIFIER_FIELDS = /^(?:id|\w+Id|name|title|query|english|lesson|word|action|number|operation|fileName|term|topic|url|.*Count|role|order|type|similarity)$/i;

  function textForRelevance(value) {
    if (typeof value === "string") return value;
    try {
      return JSON.stringify(value) || "";
    } catch (_error) {
      return "";
    }
  }

  function sizeOf(value) {
    try {
      return jsonBytes(value);
    } catch (_error) {
      return Infinity;
    }
  }

  function priority(text, task) {
    return Math.min(100, relevance(text, task));
  }

  function fieldPriority(key, value, task) {
    const importance = STATUS_FIELDS.test(key) ? 1000 : IDENTIFIER_FIELDS.test(key) ? 200 : 0;
    // Keep cross-language matches and corrections even without literal overlap.
    const semantic = !key && Number.isFinite(value?.similarity) ? Math.max(0, Math.min(1, value.similarity)) * 20 : 0;
    const instruction = !key && value?.role === "user" && typeof value.text === "string"
      ? instructionPriority(value.text) : 0;
    return importance + semantic + instruction + priority(`${key} ${textForRelevance(value)}`, task);
  }

  function compactValue(value, task, budget, depth, measure) {
    if (budget < 1) return undefined;
    if (measure(value) <= budget) return value;
    if (typeof value === "string") return compactText(value, task, budget, measure) || undefined;
    if (!value || typeof value !== "object" || depth >= 8 || budget < 2) return undefined;

    const array = Array.isArray(value);
    const entries = Object.entries(value).map(([key, item], index) => ({
      key, item, index, score: fieldPriority(array ? "" : key, item, task)
    }));
    entries.sort((left, right) => right.score - left.score || left.index - right.index);
    const selected = [];
    let remaining = budget - 2;
    for (const entry of entries) {
      const keySize = array ? 0 : measure(entry.key) + 1;
      const separatorSize = selected.length ? 1 : 0;
      const cleaned = compactValue(entry.item, task, remaining - keySize - separatorSize, depth + 1, measure);
      if (cleaned === undefined) continue;
      selected.push({ ...entry, item: cleaned });
      remaining -= measure(cleaned) + keySize + separatorSize;
      if (remaining <= 1) break;
    }
    if (!selected.length) return undefined;
    selected.sort((left, right) => left.index - right.index);
    return array ? selected.map(({ item }) => item) : Object.fromEntries(selected.map(({ key, item }) => [key, item]));
  }

  function compactToolObject(value, task, budget, measure = sizeOf) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    if (measure(value) <= budget) return value;
    const marker = { compacted: true };
    if (measure(marker) > budget) return {};
    const compacted = compactValue(value, task, budget - measure(marker) + 1, 0, measure);
    return { ...compacted, ...marker };
  }

  // Allocate space across independently retrieved sources before the course index.
  // A lengthy list of lessons must not crowd out a correction or a user preference.
  function compactLearningContext(value, task, budget, measure = sizeOf) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    if (measure(value) <= budget) return value;
    const selected = { compacted: true };
    let available = budget - measure(selected);
    if (available < 0) return {};
    const weights = { requestIntent: 2, retrievalNotice: 2, studyPlan: 3, teachingGuide: 2, memory: 2, historySummary: 2, relevantLessons: 5, ieltsKnowledge: 5 };
    const other = { ...value };
    const active = Object.keys(weights).filter((key) => value[key] != null);
    let total = active.reduce((sum, key) => sum + weights[key], 0);
    for (const key of active) {
      delete other[key];
      const overhead = measure(key) + 2;
      const allowance = Math.floor(available * weights[key] / total) - overhead;
      total -= weights[key];
      let source = value[key];
      if (key === "requestIntent" && measure(source) > allowance) {
        // The current message is always sent separately in full.
        source = { ...source };
        delete source.latestMessage;
      }
      let part = compactValue(source, task, allowance, 0, measure);
      if (key === "historySummary" && Array.isArray(part)) {
        part = part.filter((item) => typeof item === "string" || (item?.role && item.text));
      }
      if (part === undefined) continue;
      selected[key] = part;
      available -= measure(part) + overhead;
    }
    const extras = compactValue(other, task, available + 1, 0, measure);
    return { ...extras, ...selected };
  }

  function toolStepPriority(call, result, task) {
    if (!result || result.repeatedCallSkipped) return -1;
    const taskMatch = priority(`${call?.name || ""} ${textForRelevance(call?.args)} ${textForRelevance(result)}`, task);
    if (result.actionMayHaveRun) return 900 + taskMatch;
    if (MUTATING_TOOLS.has(call?.name)) return (result.ok ? 800 : 600) + taskMatch;
    return (result.ok ? 10 : 0) + taskMatch * 3;
  }

  function summarizeToolSteps(rounds, task, budget = TOOL_SUMMARY_BUDGET_BYTES) {
    const steps = rounds.flatMap((round) => round.calls.flatMap((call, index) => {
      const result = round.results[index]?.result;
      const score = toolStepPriority(call, result, task);
      return score >= 0 ? [{ call, result, score }] : [];
    }));
    const share = Math.min(budget, Math.max(640, Math.floor(budget / Math.sqrt(steps.length))));
    const notes = steps.flatMap(({ call, result, score }) => {
      const header = {
        tool: call.name,
        status: result.actionMayHaveRun ? "may_have_run" : result.ok ? "completed" : "failed"
      };
      if (typeof result.error === "string" && sizeOf(result.error) < share / 3) header.error = result.error;
      const remaining = share - sizeOf({ ...header, arguments: {}, result: {} }) + 4;
      const args = compactToolObject(call.args, task, Math.floor(remaining / 3));
      const output = compactToolObject(result, `${task}\n${textForRelevance(args)}`, remaining - sizeOf(args));
      return [{ score, line: JSON.stringify({ ...header, arguments: args, result: output }) }];
    });
    return selectWithinBudget(notes, budget, ({ score }) => score, ({ line }) => utf8Bytes(line))
      .map(({ line }) => line).join("\n");
  }

  function fitRound(round, task, budget, measure) {
    if (measure(round) <= budget) return round;
    const shell = { ...round, results: round.results.map((entry) => ({ ...entry, result: {} })) };
    const available = budget - measure(shell);
    if (available < 0) return null;
    const share = 2 + Math.floor(available / Math.max(1, round.results.length));
    const results = round.results.map((entry, index) => ({
      ...entry,
      result: compactToolObject(entry.result, `${task}\n${textForRelevance(round.calls[index]?.args)}`, share, measure)
    }));
    return { ...round, results };
  }

  function selectToolTrace(rounds, task, { budget = TRACE_BUDGET_BYTES, provider = rounds.at(-1)?.provider, measure = sizeOf } = {}) {
    if (measure(rounds) <= budget) return { trace: rounds, omitted: [] };
    const latest = rounds.at(-1);
    if (!latest) return { trace: [], omitted: [] };
    const latestFit = fitRound(latest, task, budget - 2, measure);
    if (provider === "gemini") {
      // Gemini must receive its latest signed turns in sequence. Older results become task notes.
      if (!latestFit) return { trace: [], omitted: rounds };
      let start = rounds.length - 1;
      let remaining = budget - measure(latestFit) - 2;
      while (start > 0) {
        const previous = rounds[start - 1];
        if (previous.provider && previous.provider !== "gemini") break;
        remaining -= measure(previous) + 1;
        if (remaining < 0) break;
        start -= 1;
      }
      return { trace: [...rounds.slice(start, -1), latestFit], omitted: rounds.slice(0, start) };
    }

    const candidates = latestFit ? rounds.slice(0, -1) : rounds;
    const remaining = latestFit ? budget - measure(latestFit) - 1 : budget;
    const selected = selectWithinBudget(candidates, remaining, (round) => Math.max(0, ...round.calls.map((call, index) =>
      toolStepPriority(call, round.results[index]?.result, task)
    )), measure);
    const selectedRounds = new Set(selected);
    if (latestFit) selectedRounds.add(latest);
    return {
      trace: latestFit ? [...selected, latestFit] : selected,
      omitted: rounds.filter((round) => !selectedRounds.has(round))
    };
  }

  function selectProgressLines(value, task, budget = TOOL_SUMMARY_BUDGET_BYTES, measure = utf8Bytes) {
    if (typeof value !== "string" || budget <= 0) return "";
    const progress = value.trim();
    if (measure(progress) <= budget) return progress;
    const candidates = progress.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      if (line.startsWith("Resumed after repeated")) return { line, score: 1000 };
      if (line.startsWith('{"tool":')) {
        try {
          const step = JSON.parse(line);
          const score = toolStepPriority({ name: step.tool, args: step.arguments }, {
            ...step.result,
            ok: step.status === "completed",
            actionMayHaveRun: step.status === "may_have_run"
          }, task);
          if (measure(line) > budget - 2) {
            const record = { tool: step.tool, status: step.status, arguments: step.arguments, result: step.result };
            const cost = (value) => measure(JSON.stringify(value));
            const compacted = compactToolObject(record, task, budget - 2, cost);
            if (compacted.tool && compacted.status) line = JSON.stringify(compacted);
          }
          return { line, score };
        } catch { /* Older clients could send plain text notes. */ }
      }
      return { line, score: relevance(line, task) };
    });
    const newline = measure("\n");
    return selectWithinBudget(candidates, budget, ({ score }) => score, ({ line }) => measure(line) + newline - 1)
      .map(({ line }) => line).join("\n");
  }

  function jsonTokens(value) {
    return estimateTokens(JSON.stringify(value));
  }

  function traceTokens(value) {
    // Account for function-call and response wrappers introduced during provider conversion.
    const rounds = Array.isArray(value) ? value : [value];
    return jsonTokens(value) + rounds.reduce((cost, round) => {
      return cost + (Array.isArray(round?.calls) ? 24 * round.calls.length : 0);
    }, 0);
  }

  function budgetContext(input, task, options = {}) {
    const rounds = input.trace || [];
    const provider = options.provider || rounds.at(-1)?.provider || "browser";
    const budget = tokenBudget(task, {
      ...options, provider, hasTrace: rounds.length > 0,
      tools: input.finalOnly ? [] : options.tools
    });
    const { available } = budget;
    const history = selectHistory(input.history, task);
    const learning = compactLearningContext(input.context, task, 14000);
    // Leave space for both prior user instructions and fresh retrieval. Unused
    // shares flow to the other sources so short histories are never padded.
    const historyFloor = Math.min(estimateTokens(history), Math.floor(available * 0.25));
    const learningFloor = Math.min(estimateTokens(learning), Math.floor(available * 0.30));
    const flexible = available - historyFloor - learningFloor;
    const needsSummary = traceTokens(rounds) + estimateTokens(input.earlierSteps) > flexible;
    const progressFloor = Math.min(Math.floor(available * 0.20),
      estimateTokens(input.earlierSteps) + (needsSummary ? 1024 : 0));
    const { trace, omitted } = selectToolTrace(rounds, task, {
      budget: flexible - progressFloor, provider, measure: traceTokens
    });
    const traceCost = trace.length ? traceTokens(trace) : 0;
    const progressLimit = flexible - traceCost;
    const summary = summarizeToolSteps(omitted, task,
      Math.min(TOOL_SUMMARY_BUDGET_BYTES, Math.max(0, progressLimit * 2)));
    const notes = [input.earlierSteps, summary].filter(Boolean).join("\n");
    const earlierSteps = selectProgressLines(selectProgressLines(notes, task), task, progressLimit, estimateTokens);
    const afterTools = available - traceCost - estimateTokens(earlierSteps);
    const context = compactLearningContext(learning, task, afterTools - historyFloor, jsonTokens);
    const contextCost = Object.keys(context).length ? jsonTokens(context) : 0;
    const selected = selectHistory(history, task, afterTools - contextCost, (item) => jsonTokens(item) + 5);
    const historyCost = selected.length ? estimateTokens(selected) + selected.length * 5 : 0;
    return {
      history: selected, context, trace, earlierSteps, finalOnly: Boolean(input.finalOnly),
      budget: { ...budget, used: traceCost + contextCost + historyCost + estimateTokens(earlierSteps) }
    };
  }

  return Object.freeze({
    TRACE_BUDGET_BYTES, TOOL_SUMMARY_BUDGET_BYTES, compactToolObject, compactLearningContext,
    summarizeToolSteps, toolStepPriority, selectToolTrace, selectProgressLines, budgetContext
  });
});
