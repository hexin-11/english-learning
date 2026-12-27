(function () {
  "use strict";

  const normalize = value => String(value ?? "").normalize("NFKC").trim().toLowerCase()
    .replace(/[’‘]/g, "'").replace(/[‐‑–]/g, "-").replace(/\s+/g, " ");
  function grade(questions, entries) {
    const rows = questions.map((question, index) => ({
      number: String(question.number), answer: String(entries[index] ?? "").trim(),
      key: question.answers, correct: false
    }));
    const groups = new Map();
    questions.forEach((question, index) => {
      const group = question.group ? "group-" + question.group : "single-" + index;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(index);
    });
    // A valid answer may match several slots. Find a one-to-one matching so a
    // duplicate never scores twice for one slot, even when order is arbitrary.
    for (const indexes of groups.values()) {
      const assigned = new Map();
      function match(i, seen) {
        const value = normalize(rows[i].answer);
        if (!value) return false;
        for (const j of indexes) {
          if (seen.has(j) || !questions[j].answers.some(option => value === normalize(option))) continue;
          seen.add(j);
          if (assigned.has(j) && !match(assigned.get(j), seen)) continue;
          assigned.set(j, i);
          return true;
        }
        return false;
      }
      for (const i of indexes) rows[i].correct = match(i, new Set());
      const unused = indexes.filter(i => !assigned.has(i));
      for (const i of indexes) if (!rows[i].correct) assigned.set(unused.shift(), i);
      for (const [j, i] of assigned) rows[i].key = questions[j].answers;
    }
    const score = rows.filter(item => item.correct).length;
    return { rows, score, total: rows.length, percent: rows.length ? Math.round(score / rows.length * 100) : null };
  }

  function reviewIndexes(questions, wrong) {
    const selected = new Set(wrong.map(String));
    const groups = new Set(questions.filter(q => q.group && selected.has(String(q.number))).map(q => q.group));
    return questions.flatMap((question, i) =>
      selected.has(String(question.number)) || groups.has(question.group) ? [i] : []);
  }
  const api = Object.freeze({ grade, reviewIndexes });
  if (typeof module !== "undefined") module.exports = api;
  if (typeof window !== "undefined") window.IELTSGrading = api;
})();
