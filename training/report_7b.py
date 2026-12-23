"""Build the offline comparison from saved responses and model-assisted annotations."""
from html import escape
import json
from expanded_data import ROOT, digest
from experiment import save_report
from grammar_report import LABELS, SCRIPT, STYLE, TOPICS, VERDICTS, card, counts, reviewed

OUT = ROOT / "round4"
NAMES = {"baseline": "2B 语法专项版", "candidate": "7B 微调版"}


def read(name):
    return json.loads((OUT / (name + ".json")).read_text(encoding="utf8"))


def restore(key, prior, grades, decision, metrics):
    rows = [json.loads(line) for line in (OUT / (key + ".jsonl")).read_text(encoding="utf8").splitlines()]
    fingerprint = digest(rows)
    if fingerprint != decision[key + "_sha256"] or fingerprint != metrics[key + "_sha256"]:
        raise ValueError("Reassess the new answers before publishing a review.")
    assert len(rows) == len(prior)
    assert set(grades) == {str(r["id"]) for r in rows if r["category"] == "grammar"}
    for before, row in zip(prior, rows):
        assert (row["baseline"], row["messages"], row["expected"]) == (
            before["candidate"], before["messages"], before["expected"])
        if row["category"] == "grammar":
            verdict = grades[str(row["id"])]
            assert verdict in VERDICTS
            row["review"] = {"baseline": before["review"]["candidate"], "candidate": verdict}
    return rows


def aggregate():
    prior, original, _, _ = reviewed()
    a, b = read("judge_a"), read("judge_b")
    decision = read("decisions")
    assert set(a) == set(b) == set(map(str, range(1, 73)))
    conflicts = {key for key in a if a[key] != b[key]}
    assert conflicts == set(decision["resolutions"])
    metrics = read("comparison")
    special = restore("fresh", prior, {**a, **decision["resolutions"]}, decision, metrics)
    main = restore("regression", original, read("judge_main"), decision, metrics)
    summary = {
        "fresh": counts(special),
        "regression_grammar": counts([r for r in main if r["category"] == "grammar"]),
        "by_topic": {k: counts([r for r in special if r["expected"]["topic"] == k]) for k in TOPICS},
        "reviewer_agreement": len(a) - len(conflicts),
    }
    return special, main, summary, metrics, decision


def table(rows):
    return ("<table><thead><tr><th>题型</th><th>题数</th><th>2B</th><th>7B</th><th>增减</th></tr></thead><tbody>"
            + "".join(f'<tr><th>{label}</th><td>{n}</td><td>{old}</td><td>{new}</td>'
                      f'<td class="{"ok" if new >= old else "bad"}">{new - old:+d}</td></tr>'
                      for label, n, old, new in rows) + "</tbody></table>")


def tool_section(metrics):
    small, big = read("tools_2b"), read("tools_7b")
    assert small["adapter_sha256"] == metrics["baseline_sha256"]
    assert big["adapter_sha256"] == metrics["candidate_sha256"]
    assert small["total"] == big["total"] == len(small["cases"]) == len(big["cases"])
    lines = []
    for x, y in zip(small["cases"], big["cases"]):
        assert x["question"] == y["question"] and x["expected"] == y["expected"]
        lines.append(f'<details><summary>{escape(x["question"])}</summary>')
        lines.append("<p>预期调用　" + escape(json.dumps(x["expected"], ensure_ascii=False)) + "</p>")
        for variant, case in [("2B", x), ("7B", y)]:
            status = "通过" if case["pass"] else "回答未通过" if case["call_pass"] else "调用未通过"
            calls = json.dumps(case["toolCalls"], ensure_ascii=False)
            lines.append(f'<p><b>{variant}　{status}</b><br>{escape(calls)}<br>{escape(case["reply"])}</p>')
        lines.append("</details>")
    return f"""<section><h2>网站工具实测</h2><p>使用两节模拟课程和合成错词，运行网站的查询代码。
    先核对工具和参数，再把查询结果交回模型，检查最终回答。共 {big['total']} 个场景，单独计分。</p>
    <p>2B 选对工具和参数 {small['correct_calls']} 次，完整通过 {small['passed']} 次。
    7B 选对工具和参数 {big['correct_calls']} 次，完整通过 {big['passed']} 次。</p>{''.join(lines)}</section>"""


def render():
    special, main, stats, metrics, notes = aggregate()
    save_report(OUT / "review_summary.json", stats)
    total, grammar = stats["fresh"], stats["regression_grammar"]
    hits, suite = metrics["fresh_sentence_hits"], metrics["regression"]
    topics = table((name, s["count"], s["baseline"]["C"], s["candidate"]["C"])
                   for k, name in {**TOPICS, "all": "合计"}.items()
                   for s in [total if k == "all" else stats["by_topic"][k]])
    regression = table((LABELS[k], s["count"], s["baseline"], s["candidate"]) for k, s in suite.items())
    cards = "".join(card(row, True, notes["fresh_notes"], NAMES, "语法专项") for row in special)
    cards += "".join(card(row, False, notes["regression_notes"], NAMES, "综合测试") for row in main)
    options = "".join(f"<option>{v}</option>" for k, v in {**TOPICS, **LABELS}.items() if k != "all")
    html = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>小何第四轮微调 · 2B 和 7B 对比</title><style>{STYLE}
    @media(min-width:691px){{.answers,.stats{{grid-template-columns:1fr 1fr}}}}
    h3{{white-space:pre-line}}#controls{{font-size:14px}}select{{max-width:100%}}</style>
    <main><header><small>小何英语　/　第四轮本地实验　/　Qwen2-VL</small>
    <h1>更大的模型能否讲清语法？</h1>
    <div class="stats"><div>2B 语法专项版<b>{total['baseline']['C']} / 72</b>整题通过</div>
    <div>7B 微调版<b>{total['candidate']['C']} / 72</b>整题通过</div></div>
    <p>题目、提示、工具开关和评分规则相同。两套题分别计分，另附网站工具实测。</p></header>
    <section><h2>72 道语法题 · 改句和理由都正确</h2>{topics}
    <p>7B 有 {total['candidate']['R']} 道改句可接受但理由未通过，另有 {total['candidate']['S']} 道未给出合格改句。
    只检查是否出现参考改句，2B 命中 {hits['baseline']} 道，7B 命中 {hits['candidate']} 道。</p>
    <p>沿用 2B 上轮复核记录。两次独立的模型复核未提供 7B 的版本信息，
    有 {stats['reviewer_agreement']} 份判断一致，分歧另行审阅。每类仅 8 题，未经过英语教师独立认证。</p></section>
    <section><h2>300 道综合题 · 自动检查</h2>{regression}
    <p>与 2B 相比，7B 新增通过 {suite['all']['improved']} 道，退步 {suite['all']['regressed']} 道。
    工具题核对工具名和参数，文字题检查指定内容。单独复核其中的 54 道语法题后，2B 和 7B
    分别有 {grammar['baseline']['C']} 道和 {grammar['candidate']['C']} 道改句与理由都正确。</p></section>
    {tool_section(metrics)}
    <aside>本轮使用同一批 2742 条合成样本。2B 继承了更早的微调结果，7B 从基础权重新建适配器，
    用 4 位量化训练一轮。两者的训练经历和精度不同，分数差异不能单独归因于模型大小。未修改线上服务。</aside>
    <h2>逐题比较</h2><div id="controls">
    <select id="group" aria-label="题组"><option>语法专项</option><option>综合测试</option><option value="">全部题组</option></select>
    <select id="topic" aria-label="题型"><option value="">全部题型</option>{options}</select>
    <select id="result" aria-label="7B 判定"><option value="">7B 全部结果</option><option value="C">通过</option>
    <option value="R">理由未通过</option><option value="S">改句未通过</option><option value="fail">全部未通过</option></select>
    <input id="query" type="search" aria-label="搜索" placeholder="搜索题目和回答"><output id="count"></output></div>
    {cards}</main><script>{SCRIPT}</script></html>"""
    (OUT / "report.html").write_bytes(html.encode("utf8"))


if __name__ == "__main__":
    render()
