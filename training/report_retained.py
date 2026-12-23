"""Review the latest answers and track the same questions from rounds five to seven."""
from collections import Counter
from html import escape
import json

from expanded_data import ROOT, digest
from experiment import save_report
from grammar_report import LABELS, TOPICS, SCRIPT, STYLE, VERDICTS, card
from report_refined import load_reviews as sixth_reviews, read as sixth, tool_checks


OUT = ROOT / "round7"
NAMES = {"fifth": "第五轮", "baseline": "第六轮", "candidate": "第七轮"}
LABEL = {"retained": "第六轮新通过，本轮保住", "lost": "第六轮新通过，本轮失分",
         "recovered": "第六轮退步，本轮恢复", "missed": "第六轮退步，尚未恢复",
         "slipped": "前两轮通过，本轮失分", "new": "首次通过",
         "stable": "三轮都通过", "unresolved": "三轮未通过"}


def read(stem):
    return json.loads((OUT / (stem + ".json")).read_text(encoding="utf8"))


def trajectory(first, second, last):
    if first and not second:
        return "recovered" if last else "missed"
    if second and not first:
        return "retained" if last else "lost"
    if first:
        return "stable" if last else "slipped"
    return "new" if last else "unresolved"


def verdicts(row, strict):
    return tuple(row["review"][k] == "C" if strict else bool(row[k]["passed"]) for k in NAMES)


def track(rows, strict):
    groups = {name: [] for name in LABEL}
    total = Counter()
    for r in rows:
        grades = verdicts(r, strict)
        groups[trajectory(*grades)].append(r["id"])
        total.update(k for k, success in zip(NAMES, grades) if success)
    values = {key: len(ids) for key, ids in groups.items()}
    return {"count": len(rows), **{k: total[k] for k in NAMES}, "groups": groups,
            "improved": values["recovered"] + values["new"],
            "regressed": values["lost"] + values["slipped"],
            "kept": values["stable"] + values["retained"],
            "prior_gains": values["retained"] + values["lost"],
            "prior_losses": values["recovered"] + values["missed"]}


def load_reviews():
    prior = sixth_reviews()
    metrics, notes = read("comparison"), read("decisions")
    a, b = read("judge_a"), read("judge_b")
    assert set(a) == set(b) == set(map(str, range(1, 73)))
    diff = {n for n in a if a[n] != b[n]}
    assert set(notes["resolutions"]) == diff
    grades = {**a, **notes["resolutions"]}, read("judge_main")
    result = []
    for i, key in enumerate(("fresh", "regression")):
        rows = [json.loads(line) for line in (OUT / (key + ".jsonl")).read_text(encoding="utf8").splitlines()]
        if not digest(rows) == metrics["outputs"][key] == notes["outputs"][key]:
            raise ValueError("Answer file does not match the review")
        assert len(rows) == len(prior[i])
        assert set(grades[i]) == {str(r["id"]) for r in rows if r["category"] == "grammar"}
        for r, old in zip(rows, prior[i]):
            assert all(r[k] == old[k] for k in ("category", "messages", "expected", "tools", "path", "id"))
            assert r["baseline"] == old["candidate"]
            r["fifth"] = old["baseline"]
            if r["category"] == "grammar":
                grade = grades[i][str(r["id"])]
                assert grade in VERDICTS
                for side in ("candidate", "baseline"):
                    if r["candidate"]["answer"] == old[side]["answer"]:
                        grade = old["review"][side]
                        break
                r["review"] = dict(fifth=old["review"]["baseline"], baseline=old["review"]["candidate"],
                                   candidate=grade)
        result.append(rows)
    return result[0], result[1], metrics, notes, 72-len(diff)


def table(items):
    lines = []
    for title, r in items:
        change = r["candidate"] - r["baseline"]
        css = "ok" if change > 0 else "bad" if change < 0 else ""
        scores = "".join(f'<td>{r[k]}/{r["count"]}</td>' for k in NAMES)
        delta = f"{change:+}" if change else "0"
        lines.append(f'<tr><th>{escape(title)}</th>{scores}<td class="{css}">{delta}</td></tr>')
    return ("<div class=wide><table><thead><tr><th>项目</th><th>第五轮</th><th>第六轮</th><th>第七轮</th>"
            "<th>比上轮</th></tr></thead><tbody>" + "".join(lines) + "</tbody></table></div>")


def retention(title, r):
    return (f'<tr><th>{title}</th><td>{r["kept"]}/{r["baseline"]}</td>'
            f'<td>{len(r["groups"]["retained"])}/{r["prior_gains"]}</td>'
            f'<td>{len(r["groups"]["recovered"])}/{r["prior_losses"]}</td></tr>')


def render():
    grammar, main, metrics, notes, agreement = load_reviews()
    g, m = track(grammar, True), track(main, False)
    strict = track([r for r in main if "review" in r], True)
    topics = {name: track([r for r in grammar if r["expected"]["topic"] == name], True) for name in TOPICS}
    parts = {name: track([r for r in main if r["category"] == name], False) for name in LABELS if name != "all"}
    for name, group in {**parts, "all": m}.items():
        assert all(group[k] == metrics["regression"][name][k] for k in ("baseline", "candidate", "improved", "regressed"))
    reasons = Counter(r["review"]["candidate"] for r in grammar)
    summary = dict(fresh=g, regression=m, regression_grammar=strict, topics=topics, categories=parts,
                   reviewer_agreement=agreement, verdicts=dict(reasons))
    save_report(OUT / "review_summary.json", summary)
    tr, tests, extra = read("training"), read("tools_dual"), read("supplement")
    main_table = table((LABELS[k], v) for k, v in {**parts, "all": m}.items())
    grammar_table = table((TOPICS.get(k, "合计"), v) for k, v in {**topics, "all": g}.items())
    cards = []
    for fresh, examples, section, key in [(True, grammar, "语法专项", "fresh_notes"),
                                          (False, main, "综合测试", "regression_notes")]:
        for row in examples:
            kind = trajectory(*verdicts(row, fresh))
            cards.append(card(row, fresh, notes[key], NAMES, section, compare=True, retention=kind))
    options = "".join(f"<option>{v}</option>" for k, v in {**TOPICS, **LABELS}.items() if k != "all")
    changes = "".join(f'<option value="{k}">{v}</option>' for k, v in LABEL.items())
    page = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>小何第七轮 · 旧题恢复与能力保留</title>
    <style>{STYLE}h3,pre,.answers p{{white-space:pre-wrap;overflow-wrap:anywhere}}
    #controls{{font-size:14px}}select,input{{max-width:100%}}details{{margin:12px 0}}summary{{cursor:pointer}}
    .wide{{overflow-x:auto}}.wide table{{white-space:nowrap}}.answers{{margin-top:12px}}
    header a{{color:#acf4ec;margin-right:14px}}.answers div:last-child{{background:#edf8f5}}
    @media(min-width:691px){{details>.answers{{grid-template-columns:1fr 1fr}}}}</style>
    <main><header><small>小何英语　/　第七轮微调　/　三轮同题对照</small><h1>哪些题重新答对了？</h1>
    <div class="stats"><div>综合题自动通过<b>{m['candidate']} / 300</b></div>
    <div>改句与理由均通过<b>{g['candidate']} / 72</b></div>
    <div>网站查询答全事实<b>{tests['passed']} / 6</b></div></div>
    <p>2B 继续选择工具。7B 从第六轮继续训练一轮，共 {tr['examples']:,} 条。
    其中 {tr['pre_r6_replay']} 条复习早期任务，{tr['r6_replay']} 条巩固第六轮的语法和查询练习，另有 {tr['new_examples']} 条新题。</p>
    <a href="#memory">旧题恢复</a><a href="#main">综合题</a><a href="#grammar">语法专项</a><a href="#tools">查询</a><a href="#detail">逐题对照</a></header>
    <section id="memory"><h2>保留与恢复</h2>
    <div class="wide"><table><thead><tr><th>题组</th><th>上轮通过，仍答对</th><th>上轮新通过，仍答对</th><th>上轮退步，已恢复</th></tr></thead>
    <tbody>{retention("综合题", m)}{retention("语法专项", g)}</tbody></table></div>
    <p>每个分母表示符合条件的题数。第六轮相对第五轮新增通过或退步的题，在第七轮逐题核对。第二列已经包含第三列的题，不重复计分。</p>
    <p>综合题本轮新增通过 {m['improved']} 道，退步 {m['regressed']} 道。语法专项新增通过 {g['improved']} 道，退步 {g['regressed']} 道。</p>
    <p>54 条文字验证样本的平均损失从 {tr['initial_teacher_loss']:.4f} 变为 {tr['final_teacher_loss']:.4f}。
    数值越低，模型对参考答案的预测越接近。各题组单独计分。</p></section>
    <section id="main"><h2>综合题自动评分</h2>{main_table}
    <p>另行复核其中 54 道语法题的改句和理由，三轮通过数分别为 {strict['fifth']}、{strict['baseline']} 和 {strict['candidate']}。</p></section>
    <section id="grammar"><h2>语法专项复核</h2>{grammar_table}
    <p>本轮有 {reasons['R']} 题改句可接受但解释未通过，{reasons['S']} 题未写出合格改句。
    两次独立模型复核有 {agreement} 题判定一致。相同回答沿用先前评分。题目经过多轮对照，分数不代表实际教学准确率。</p></section>
    <section id="tools"><h2>网站工具查询</h2><p>使用网站查询工具和相同模拟资料。展开问题可看第六轮和第七轮的原文。
    另测的 12 道查询题，本轮通过 {extra['results']['candidate']} 道。</p>{tool_checks(sixth,read)}</section>
    <h2 id="detail">逐题对照</h2><p>对比增减、保留和恢复时，综合题用自动分，语法专项用复核分。单独筛选语法题是否通过时使用复核分。</p>
    <div id="controls"><select id="group" aria-label="题组"><option>语法专项</option><option>综合测试</option><option value="">全部题组</option></select>
    <select id="topic" aria-label="题型"><option value="">全部题型</option>{options}</select>
    <select id="result" aria-label="表现"><option value="">全部结果</option><option value="gain">本轮新增通过</option>
    <option value="loss">本轮退步</option>{changes}<option value="C">通过</option>
    <option value="R">理由未通过</option><option value="S">改句未通过</option><option value="fail">全部未通过</option></select>
    <input id="query" type="search" aria-label="搜索" placeholder="搜索题目和回答"><output id="count"></output></div>
    {''.join(cards)}</main><script>{SCRIPT}</script></html>"""
    (OUT / "report.html").write_bytes(page.encode("utf8"))


if __name__ == "__main__":
    render()
