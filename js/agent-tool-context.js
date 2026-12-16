(function (install) {
  "use strict";

  if (typeof module === "object" && module.exports) {
    module.exports = install(require("./agent-context.js"));
  } else {
    window.XiaoHeToolContext = install(window.XiaoHeContext);
  }
})(function (context) {
  "use strict";

  const { compactText, jsonBytes, relevance, selectWithinBudget, utf8Bytes } = context;
  const TRACE_BUDGET_BYTES = 240000;
  const TOOL_SUMMARY_BUDGET_BYTES = 8000;
  const MUTATING_TOOLS = new Set([
    "create_lesson", "edit_lesson", "delete_lesson", "update_word_state", "export_lesson", "create_presentation"
  ]);
  const STATUS_FIELDS = /^(?:ok|error|status|verified|actionMayHaveRun|repeatedCallSkipped|denied|truncated|compacted)$/i;
  const IDENTIFIER_FIELDS = /^(?:id|\w+Id|name|title|query|english|lesson|word|action|number|operation|fileName|term|topic|url|.*Count)$/i;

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
    return importance + priority(`${key} ${textForRelevance(value)}`, task);
  }

  function compactValue(value, task, budget, depth) {
    if (budget < 1) return undefined;
    if (sizeOf(value) <= budget) return value;
    if (typeof value === "string") return compactText(value, task, budget, sizeOf) || undefined;
    if (!value || typeof value !== "object" || depth >= 8 || budget < 2) return undefined;

    const array = Array.isArray(value);
    const entries = Object.entries(value).map(([key, item], index) => ({
      key, item, index, score: fieldPriority(array ? "" : key, item, task)
    }));
    entries.sort((left, right) => right.score - left.score || left.index - right.index);
    const selected = [];
    let remaining = budget - 2;
    for (const entry of entries) {
      const keySize = array ? 0 : sizeOf(entry.key) + 1;
      const separatorSize = selected.length ? 1 : 0;
      const cleaned = compactValue(entry.item, task, remaining - keySize - separatorSize, depth + 1);
      if (cleaned === undefined) continue;
      selected.push({ ...entry, item: cleaned });
      remaining -= sizeOf(cleaned) + keySize + separatorSize;
      if (remaining <= 1) break;
    }
    if (!selected.length) return undefined;
    selected.sort((left, right) => left.index - right.index);
    return array ? selected.map(({ item }) => item) : Object.fromEntries(selected.map(({ key, item }) => [key, item]));
  }

  function compactToolObject(value, task, budget) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    if (sizeOf(value) <= budget) return value;
    const marker = { compacted: true };
    if (sizeOf(marker) > budget) return {};
    const compacted = compactValue(value, task, budget - sizeOf(marker) + 1, 0);
    return { ...compacted, ...marker };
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
      if (typeof result.error === "string") header.error = result.error;
      const remaining = share - sizeOf({ ...header, arguments: {}, result: {} }) + 4;
      const args = compactToolObject(call.args, task, Math.floor(remaining / 3));
      const output = compactToolObject(result, `${task}\n${textForRelevance(args)}`, remaining - sizeOf(args));
      return [{ score, line: JSON.stringify({ ...header, arguments: args, result: output }) }];
    });
    return selectWithinBudget(notes, budget, ({ score }) => score, ({ line }) => utf8Bytes(line))
      .map(({ line }) => line).join("\n");
  }

  function fitRound(round, task, budget) {
    if (sizeOf(round) <= budget) return round;
    const shell = { ...round, results: round.results.map((entry) => ({ ...entry, result: {} })) };
    const available = budget - sizeOf(shell);
    if (available < 0) return null;
    const share = 2 + Math.floor(available / Math.max(1, round.results.length));
    const results = round.results.map((entry, index) => ({
      ...entry,
      result: compactToolObject(entry.result, `${task}\n${textForRelevance(round.calls[index]?.args)}`, share)
    }));
    return { ...round, results };
  }

  function selectToolTrace(rounds, task, { budget = TRACE_BUDGET_BYTES, provider = rounds.at(-1)?.provider } = {}) {
    if (sizeOf(rounds) <= budget) return { trace: rounds, omitted: [] };
    const latest = rounds.at(-1);
    if (!latest) return { trace: [], omitted: [] };
    const latestFit = fitRound(latest, task, budget - 2);
    if (provider === "gemini") {
      // Gemini must receive its latest signed turns in sequence. Older results become task notes.
      if (!latestFit) return { trace: [], omitted: rounds };
      let start = rounds.length - 1;
      let remaining = budget - sizeOf(latestFit) - 2;
      while (start > 0) {
        const previous = rounds[start - 1];
        if (previous.provider && previous.provider !== "gemini") break;
        remaining -= sizeOf(previous) + 1;
        if (remaining < 0) break;
        start -= 1;
      }
      return { trace: [...rounds.slice(start, -1), latestFit], omitted: rounds.slice(0, start) };
    }

    const candidates = latestFit ? rounds.slice(0, -1) : rounds;
    const remaining = latestFit ? budget - sizeOf(latestFit) - 1 : budget;
    const selected = selectWithinBudget(candidates, remaining, (round) => Math.max(0, ...round.calls.map((call, index) =>
      toolStepPriority(call, round.results[index]?.result, task)
    )));
    const selectedRounds = new Set(selected);
    if (latestFit) selectedRounds.add(latest);
    return {
      trace: latestFit ? [...selected, latestFit] : selected,
      omitted: rounds.filter((round) => !selectedRounds.has(round))
    };
  }

  return Object.freeze({ TRACE_BUDGET_BYTES, TOOL_SUMMARY_BUDGET_BYTES, compactToolObject, summarizeToolSteps, toolStepPriority, selectToolTrace });
});
