"""Render the three-way comparison without model access or new inference."""
import json
from html import escape
from statistics import median

from expanded_data import ROOT, digest
from experiment import save_report
from grammar_report import LABELS, TOPICS, SCRIPT, STYLE, VERDICTS, card
from report_7b import aggregate as previous_results

OUT = ROOT / "round5"
NAMES = {"small": "2B", "baseline": "7B", "candidate": "双模型"}


def read(filename):
    return json.loads((OUT / (filename + ".json")).read_text(encoding="utf8"))


def evaluate_set(key, reference, grades, notes, metrics):
    rows = [json.loads(line) for line in (OUT / (key + ".jsonl")).read_text(encoding="utf8").splitlines()]
    assert digest(rows) == notes["outputs"][key] == metrics["outputs"][key]
    assert len(rows) == len(reference)
    assert set(grades) == {str(r["id"]) for r in rows if r["category"] == "grammar"}
    for r, prior in zip(rows, reference):
        assert r["small"] == prior["baseline"] and r["baseline"] == prior["candidate"]
        if r["category"] != "grammar":
            continue
        # Identical raw replies always receive the same verdict across models.
        current = grades[str(r["id"])]
        assert current in VERDICTS
        r["review"] = {"small": prior["review"]["baseline"], "baseline": prior["review"]["candidate"]}
        for name in ("baseline", "small"):
            if r["candidate"]["answer"] == r[name]["answer"]:
                current = r["review"][name]
                break
        r["review"]["candidate"] = current
    return rows


def graded(rows):
    stats = {"count": len(rows)}
    for k in NAMES:
        stats[k] = sum(r["review"][k] == "C" for r in rows)
    stats["reason_failed"] = sum(r["review"]["candidate"] == "R" for r in rows)
    stats["sentence_failed"] = sum(r["review"]["candidate"] == "S" for r in rows)
    stats["gains"] = [r["id"] for r in rows if r["review"]["baseline"] != "C" and r["review"]["candidate"] == "C"]
    stats["losses"] = [r["id"] for r in rows if r["review"]["baseline"] == "C" and r["review"]["candidate"] != "C"]
    return stats


def table(items):
    lines = []
    for label, s in items:
        cells = "".join(f"<td>{s[n]}</td>" for n in NAMES)
        lines.append(f'<tr><th>{label}</th><td>{s["count"]}</td>{cells}</tr>')
    return ("<table><thead><tr><th>类别</th><th>题数</th><th>2B</th><th>7B</th><th>双模型</th>"
            "</tr></thead><tbody>" + "".join(lines) + "</tbody></table>")


def tool_results():
    tools = [json.loads((ROOT / "round4" / f"tools_{size}.json").read_text(encoding="utf8"))
             for size in ("2b", "7b")] + [read("tools_dual")]
    stats = table((title, {"count": 6, **{k: t[key] for k, t in zip(NAMES, tools)}})
                  for key, title in [("correct_calls", "选对工具和参数"), ("passed", "回答包含所需事实")])
    details = []
    for cases in zip(*(t["cases"] for t in tools)):
        assert all(c["question"] == cases[0]["question"] and c["expected"] == cases[0]["expected"] for c in cases)
        details.append("<details><summary>" + escape(cases[0]["question"]) + "</summary>")
        for name, item in zip(NAMES.values(), cases):
            status = "通过" if item["pass"] else "回答未通过" if item["call_pass"] else "调用未通过"
            calls = escape(json.dumps(item["toolCalls"], ensure_ascii=False))
            details.append(f'<p><b>{name}　{status}</b><br>{calls}<br>{escape(item["reply"])}</p>')
        details.append("</details>")
    return stats + "".join(details)


def render():
    metrics, review = read("comparison"), read("decisions")
    prior_grammar, prior_main, *_ = previous_results()
    a, b = read("judge_a"), read("judge_b")
    assert set(a) == set(b) == set(map(str, range(1, 73)))
    assert set(review["resolutions"]) == {k for k in a if a[k] != b[k]}
    grammar = evaluate_set("fresh", prior_grammar, {**a, **review["resolutions"]}, review, metrics)
    main = evaluate_set("regression", prior_main, read("judge_main"), review, metrics)
    by_topic = {k: graded([r for r in grammar if r["expected"]["topic"] == k]) for k in TOPICS}
    g, m = graded(grammar), graded([r for r in main if "review" in r])
    runtime = read("runtime")
    loaded, times = set(), []
    for measurement in runtime["measurements"]:
        for stage in measurement["stages"]:
            if stage["to"] in loaded:
                times.append(stage["seconds"])
            loaded.add(stage["to"])
    summary = {"fresh": g, "regression_grammar": m, "topics": by_topic,
               "warm_switch_median_seconds": round(median(times), 3), "switch_count": len(times)}
    save_report(OUT / "review_summary.json", summary)
    suite = metrics["regression"]
    auto = table((LABELS[k], s) for k, s in suite.items())
    topics = table([(TOPICS[k], s) for k, s in by_topic.items()] + [("合计", g)])
    options = "".join(f"<option>{v}</option>" for k, v in {**TOPICS, **LABELS}.items() if k != "all")
    cards = "".join(card(r, True, review["fresh_notes"], NAMES, "语法专项", compare=True) for r in grammar)
    cards += "".join(card(r, False, review["regression_notes"], NAMES, "综合测试", compare=True) for r in main)
    page = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>小何 · 双模型对比</title><style>{STYLE}h3{{white-space:pre-line}}
    #controls{{font-size:14px}}select{{max-width:100%}}.answers p{{overflow-wrap:anywhere}}</style>
    <main><header><small>小何英语　/　双模型实测　/　同题对照</small>
    <h1>2B 选工具，7B 讲英语</h1><div class="stats">
    <div>综合题自动通过<b>{suite['all']['candidate']} / 300</b></div>
    <div>改句与理由均通过<b>{g['candidate']} / 72</b></div>
    <div>查询回答包含所需事实<b>{read('tools_dual')['passed']} / 6</b></div></div>
    <p>按请求中的工具权限和 2B 的输出决定由谁处理。7B 只生成文字。两套题和网站工具实测各自计分。</p></header>
    <section><h2>综合测试</h2>{auto}<p>与单用 7B 相比，新增通过 {suite['all']['improved']} 题，
    退步 {suite['all']['regressed']} 题。工具题核对工具和全部参数，文字题按上轮规则检查回答。</p>
    <p>另行复核其中 54 道语法题，2B、7B 和双模型的改句与解释均合格的题数分别为
    {m['small']}、{m['baseline']} 和 {m['candidate']}。</p></section>
    <section><h2>语法专项复核</h2>{topics}
    <p>双模型有 {g['reason_failed']} 题改句可以接受但解释不合格，{g['sentence_failed']} 题改句不合格。
    复用原有单模型回答与评分，双模型重新推理。采用模型辅助复核，文字相同沿用原评分。
    每个语法点只有 8 题，分数不代表真实教学准确率。</p></section>
    <section><h2>课程与错词查询</h2>{tool_results()}
    <p>通过网站的 JavaScript 工具查询两节合成课程和错词。只核对要求的事实，回复可能仍有多余内容。
    例如，双模型列错词时给出了两个单词，但同时带出了内部编号。</p>
    <p>本机显卡 {escape(runtime['device'])}，模型加载完成后 {len(times)} 次切换的耗时中位数为
    {summary['warm_switch_median_seconds']} 秒。单进程显存分配峰值 {runtime['peak_allocated_bytes']/1e9:.2f} GB。</p></section>
    <h2>逐题比较</h2>
    <p>新增通过和退步均与单用 7B 对比，综合题按自动评分，专项按复核结果。筛选语法题的通过与否时采用复核结果。</p>
    <div id="controls">
    <select id="group" aria-label="题组"><option>语法专项</option><option>综合测试</option><option value="">全部题组</option></select>
    <select id="topic" aria-label="题型"><option value="">全部题型</option>{options}</select>
    <select id="result" aria-label="双模型判定"><option value="">双模型所有结果</option>
    <option value="gain">比 7B 新增通过</option><option value="loss">比 7B 退步</option><option value="C">通过</option>
    <option value="R">理由未通过</option><option value="S">改句未通过</option><option value="fail">全部未通过</option></select>
    <input id="query" type="search" aria-label="搜索" placeholder="搜索题目和回答"><output id="count"></output></div>
    {cards}</main><script>{SCRIPT}</script></html>"""
    (OUT / "report.html").write_bytes(page.encode("utf8"))


if __name__ == "__main__":
    render()
