"""Build the offline paired report without running inference."""
import json
from html import escape

from expanded_data import ROOT, digest, question
from experiment import save_report
from grammar_report import LABELS, TOPICS, SCRIPT, STYLE, VERDICTS, card, counts
import report_dual as previous

OUT = ROOT / "round6"
NAMES = {"baseline": "上一轮", "candidate": "本轮微调后"}


def read(stem):
    return json.loads((OUT / (stem + ".json")).read_text(encoding="utf8"))


def load_reviews():
    old_scores, old_decision = previous.read("comparison"), previous.read("decisions")
    reference = previous.previous_results()
    old_a = previous.read("judge_a")
    old_grades = {**old_a, **old_decision["resolutions"]}, previous.read("judge_main")
    metrics, notes = read("comparison"), read("decisions")
    a, b = read("judge_a"), read("judge_b")
    assert set(a) == set(b) == set(map(str, range(1, 73)))
    disagreements = {k for k in a if a[k] != b[k]}
    assert disagreements == set(notes["resolutions"])
    reviews = {**a, **notes["resolutions"]}, read("judge_main")
    results = []
    for i, key in enumerate(("fresh", "regression")):
        old = previous.evaluate_set(key, reference[i], old_grades[i], old_decision, old_scores)
        rows = [json.loads(line) for line in (OUT / (key + ".jsonl")).read_text(encoding="utf8").splitlines()]
        if not digest(rows) == metrics["outputs"][key] == notes["outputs"][key]:
            raise ValueError("Review does not match the recorded answers")
        assert len(old) == len(rows)
        assert set(reviews[i]) == {str(r["id"]) for r in rows if r["category"] == "grammar"}
        for row, before in zip(rows, old):
            assert all(row[k] == before[k] for k in ("id", "messages", "tools", "expected", "path", "category"))
            assert row["baseline"] == before["candidate"]
            if row["category"] == "grammar":
                prior = before["review"]["candidate"]
                grade = reviews[i][str(row["id"])]
                assert grade in VERDICTS
                if row["candidate"]["answer"] == row["baseline"]["answer"]:
                    grade = prior
                row["review"] = {"baseline": prior, "candidate": grade}
        results.append(rows)
    return results[0], results[1], metrics, notes, len(a)-len(disagreements)


def table(items):
    rows = []
    for title, count, old, new in items:
        style = "ok" if new > old else "bad" if new < old else ""
        diff = f"{new-old:+}" if new != old else "0"
        rows.append(f'<tr><th>{escape(title)}</th><td>{old}/{count}</td><td>{new}/{count}</td>'
                    f'<td class="{style}">{diff}</td></tr>')
    return ("<table><thead><tr><th>项目</th><th>上轮</th><th>本轮</th><th>增减</th></tr></thead>"
            "<tbody>" + "".join(rows) + "</tbody></table>")


def compare_answers(items, live):
    output = []
    for q, before, after, evidence in items:
        content = []
        for label, answer in zip(NAMES.values(), (before, after)):
            ok = answer["pass"] if live else answer["passed"]
            reply = escape(answer["reply" if live else "answer"])
            tag = '<span class="ok">通过</span>' if ok else '<span class="bad">未通过</span>'
            content.append(f"<div><b>{label}</b>　{tag}<p>{reply}</p></div>")
        output.append(f'<details><summary>{escape(q)}</summary><div class="answers">{"".join(content)}</div>'
                      f'<details><summary>查看工具返回</summary><pre>{escape(evidence)}</pre></details></details>')
    return "".join(output)


def tool_checks(before=previous.read, after=read):
    old, new, more = before("tools_dual"), after("tools_dual"), after("supplement")
    entries = []
    for a, b in zip(old["cases"], new["cases"]):
        assert all(a[k] == b[k] for k in ("question", "expected", "messages", "tool_result", "required", "forbidden"))
        entries.append((a["question"], a, b, json.dumps(a["tool_result"], ensure_ascii=False, indent=2)))
    assert len(entries) == 6
    totals = table([(label, 6, old[k], new[k]) for k, label in (
        ("correct_calls", "工具名和参数"), ("passed", "回答包含所需事实"))])
    more_rows = []
    sub = []
    coverage = {name: 0 for name in NAMES}
    for r in more["cases"]:
        more_rows.append((question(r["messages"]), r["baseline"], r["candidate"],
                          json.dumps(json.loads(r["messages"][-1]["content"]), ensure_ascii=False, indent=2)))
        # Additional descriptive check only. The original strict score stays intact.
        for name in NAMES:
            coverage[name] += all(item in r[name]["answer"] for item in r["reference"].split("、"))
    for name in ["list_lessons", "get_review_material", "get_learning_overview", "all"]:
        group = [r for r in more["cases"] if name == "all" or json.loads(r["messages"][1]["content"])["name"] == name]
        label = {"list_lessons": "课程名称", "get_review_material": "拼错的单词",
                 "get_learning_overview": "指定统计数字", "all": "合计"}[name]
        sub.append((label, len(group), *(sum(r[k]["passed"] for r in group) for k in NAMES)))
    return (totals + compare_answers(entries, True) + "<h2>补充检查</h2>"
            "<p>另测 12 道题，把完全相同的查询资料交给两版教学模型。课程和错词要求列全指定内容，"
            "不能混入其他词条或说明。统计题要求指定数字且没有其他数字。此组单独计分。</p>"
            f"<p>如果仅检查目标内容是否全部出现，允许多报和附加说明，上一轮有 {coverage['baseline']} 道达标，"
            f"本轮有 {coverage['candidate']} 道达标。下表采用较严格的原定规则。</p>" +
            table(sub) + compare_answers(more_rows, False))


def render():
    grammar, main, metrics, notes, agreement = load_reviews()
    summary = counts(grammar)
    strict = counts([r for r in main if "review" in r])
    per_topic = {name: counts([r for r in grammar if r["expected"]["topic"] == name]) for name in TOPICS}
    save_report(OUT / "review_summary.json", dict(fresh=summary, regression_grammar=strict, topics=per_topic,
                                                 reviewer_agreement=agreement))
    suite = metrics["regression"]
    overall = suite["all"]
    study = read("training")
    tools = read("tools_dual")
    table_main = table((LABELS[k], r["count"], r["baseline"], r["candidate"]) for k, r in suite.items())
    table_grammar = table((TOPICS.get(k, "合计"), s["count"], s["baseline"]["C"], s["candidate"]["C"])
                          for k, s in {**per_topic, "all": summary}.items())
    options = "".join(f"<option>{label}</option>" for k, label in {**TOPICS, **LABELS}.items() if k != "all")
    cards = "".join(card(r, True, notes["fresh_notes"], NAMES, "语法专项", compare=True) for r in grammar)
    cards += "".join(card(r, False, notes["regression_notes"], NAMES, "综合测试", compare=True) for r in main)
    page = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>小何 · 第六轮同题对比</title>
    <style>{STYLE}h3,pre,.answers p{{white-space:pre-wrap;overflow-wrap:anywhere}}
    @media(min-width:691px){{.answers{{grid-template-columns:1fr 1fr}}}}
    #controls{{font-size:14px}}select,input{{max-width:100%}}details{{margin:12px 0}}summary{{cursor:pointer}}
    .answers{{margin-top:12px}} header a{{color:#acf4ec;margin-right:18px}}</style>
    <main><header><small>小何英语　/　第六轮微调</small><h1>同一套题，两版双模型</h1>
    <div class="stats"><div>综合题自动通过<b>{overall['candidate']} / 300</b></div>
    <div>改句和理由均合格<b>{summary['candidate']['C']} / 72</b></div>
    <div>网站查询答全事实<b>{tools['passed']} / 6</b></div></div>
    <p>2B 选择工具，7B 教英语和整理查询结果。仅继续训练 7B 一轮。新增 {study['new_grammar']} 条语法示例和
    {study['new_grounding']} 条查询示例，另复习 {study['replay']} 条旧数据。所有测试各自计分。</p>
    <a href="#grammar">语法专项</a><a href="#queries">查询实测</a><a href="#detail">逐题对照</a></header>
    <section><h2>综合题自动评分</h2>{table_main}
    <p>新增通过 {overall['improved']} 题，退步 {overall['regressed']} 题。工具题按名称和参数计分。其余题目检查必要内容、重复和截断。
    另行复核其中的 54 道语法题，改句和理由均合格的题数从 {strict['baseline']['C']} 道变为 {strict['candidate']['C']} 道。</p></section>
    <section id="grammar"><h2>语法专项复核</h2>{table_grammar}
    <p>本轮有 {summary['candidate']['R']} 题改句可接受但理由未通过，{summary['candidate']['S']} 题改句未通过。
    两次模型辅助复核在 {agreement} 道题上判定一致。相同回答沿用上轮评分。每个语法点只有 8 题，
    题库已用于多次对照，结果不能代表真实教学准确率。</p></section>
    <section id="queries"><h2>网站课程与错词查询</h2>
    <p>调用网站的查询工具读取模拟课程。检查必要事实和冲突内容，自动通过仍可能有多余文字。展开问题可查看回答和工具返回。</p>
    {tool_checks()}</section>
    <h2 id="detail">逐题对照</h2><p>新增通过和退步按综合题自动评分或语法专项复核计算。筛选语法题是否通过时采用复核结果。</p>
    <div id="controls"><select id="group" aria-label="题组"><option>语法专项</option><option>综合测试</option><option value="">全部题组</option></select>
    <select id="topic" aria-label="题型"><option value="">全部题型</option>{options}</select>
    <select id="result" aria-label="本轮结果"><option value="">本轮所有结果</option>
    <option value="gain">新增通过</option><option value="loss">退步</option><option value="C">通过</option>
    <option value="R">理由未通过</option><option value="S">改句未通过</option><option value="fail">全部未通过</option></select>
    <input id="query" type="search" aria-label="搜索" placeholder="搜索题目和回答"><output id="count"></output></div>
    {cards}</main><script>{SCRIPT}</script></html>"""
    (OUT / "report.html").write_bytes(page.encode("utf-8"))


if __name__ == "__main__":
    render()
