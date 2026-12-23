"""Create an offline, searchable comparison from the recorded answers."""
from html import escape
import json

from expanded_data import RESULTS, digest, question


LABELS = dict(tool="工具选择和参数", grammar="语法纠错和解释", translation="双向翻译",
              teaching="用法和例句", negation="遵守否定要求", grounding="引用查询结果",
              memory="对话中记住更正", all="合计")
NAMES = dict(base="基础模型", baseline="旧版 · 318 条", candidate="新版 · 1500 条")
CHANGE = {(False, True): "新增通过", (True, False): "新版退步",
          (True, True): "均通过", (False, False): "均未通过"}
ISSUES = dict(wrong_arguments="参数不符", wrong_tool="工具或调用格式不符", empty="空回答",
              length_limit="达到输出上限", unexpected_call="疑似多余调用", repetition="重复输出",
              missing_phrase="未命中短语")


def answer_box(name, result):
    status = "通过" if result["passed"] else "未通过"
    reasons = "、".join(ISSUES.get(code, "未满足条件 " + code.split("_")[-1]) for code in result["issues"])
    return (f'<div><strong>{NAMES[name]}</strong> <span class="{"ok" if result["passed"] else "bad"}">{status}</span>'
            f'<p>{escape(result["answer"]) or "（空回答）"}</p><small>{escape(reasons)}</small></div>')


def card(row, notes):
    group = row["category"]
    change = CHANGE[row["baseline"]["passed"], row["candidate"]["passed"]]
    q = escape(question(row["messages"]))
    answers = "".join(answer_box(key, row[key]) for key in NAMES)
    history = ""
    if len(row["messages"]) > 1:
        roles = {"user": "学生", "assistant": "小何", "tool": "模拟工具"}
        history = "<details><summary>查看完整输入</summary>" + "".join(
            f"<p><b>{roles[msg['role']]}</b>　{escape(msg['content'])}</p>" for msg in row["messages"]
        ) + "</details>"
    rule = row["expected"]
    expected = json.dumps(rule, ensure_ascii=False) if isinstance(rule, dict) else "\n".join(rule)
    note = notes.get(str(row["id"]))
    review = f'<aside><b>复核</b>　{escape(note)}</aside>' if note else ""
    return f"""<article data-group="{group}" data-state="{change}" data-fail="{int(not row['candidate']['passed'])}">
    <small>#{row['id']:03d}　{LABELS[group]}　·　{change}</small><h3>{q}</h3>{history}
    <div class="answers">{answers}</div>{review}
    <details><summary>查看自动评分条件</summary><pre>{escape(expected)}</pre></details></article>"""


def table_row(group, stats):
    change = stats["candidate"] - stats["baseline"]
    numbers = "".join(f"<td>{stats[name]}</td>" for name in NAMES)
    return (f'<tr><th>{LABELS[group]}</th><td>{stats["count"]}</td>{numbers}'
            f'<td class="{"bad" if change < 0 else "ok"}">{change:+d}</td></tr>')


def render():
    metrics = json.loads((RESULTS / "comparison.json").read_text(encoding="utf-8"))
    rows = [json.loads(line) for line in (RESULTS / "answers.jsonl").read_text(encoding="utf-8").splitlines()]
    test = metrics["test"]
    total = test["all"]
    n = total["count"]
    assert len(rows) == n + metrics["legacy22"]["all"]["count"]
    assert digest([(r["category"], r["messages"], r["expected"], r["tools"]) for r in rows[:n]]) == metrics["holdout_sha256"]
    for name in NAMES:
        assert sum(r[name]["passed"] for r in rows[:n]) == total[name]
    review_file = RESULTS / "review.json"
    review = json.loads(review_file.read_text(encoding="utf-8")) if review_file.exists() else {}
    if review.get("answers_sha256") != digest(rows):
        review = {}
    notes = review.get("notes", {})
    comment = f'<aside>{escape(review["summary"])}</aside>' if notes else ""
    reviewed = "<option>有复核批注</option>" if notes else ""
    stats = "".join(f'<div>{label}<b>{total[key]} / {n}</b>{total[key] / n:.1%} 通过</div>'
                    for key, label in NAMES.items())
    table = "".join(table_row(k, test[k]) for k in LABELS)
    options = "".join(f'<option value="{k}">{v}</option>' for k, v in LABELS.items() if k != "all")
    filters = "".join(f"<option>{item}</option>" for item in CHANGE.values())
    legacy = metrics["legacy22"]["all"]
    single_note = ""
    single_file = RESULTS / "legacy_single.json"
    if single_file.exists():
        original = json.loads(single_file.read_text(encoding="utf-8"))
        if all(original[k] == metrics[k] for k in ("baseline_sha256", "candidate_sha256")):
            counts = [sum(g["passed"] for g in original["results"][k].values()) for k in NAMES]
            single_note = f"沿用原来的逐题方式，三版分别通过 {counts[0]}、{counts[1]} 和 {counts[2]} 道。"
    page = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>小何微调对比 · 300 道独立测试题</title><style>{STYLE}</style>
    <main><header><small>英语学习助手　 /　 Qwen2-VL-2B　 /　 本地评估</small>
    <h1>小何微调对比</h1><div class="stats">{stats}</div>
    <p>同一套 {n} 道合成题。旧版未通过、新版通过的有 <b>{total['improved']}</b> 道，
    旧版通过、新版未通过的有 <b>{total['regressed']}</b> 道。通过率变化为 <b>{total['delta_pp']:+.2f}</b> 个百分点。</p></header>
    <section><h2>各类题目通过数</h2><table><thead><tr><th>类别</th><th>题数</th>
    <th>基础</th><th>旧版</th><th>新版</th><th>增减</th></tr></thead><tbody>{table}</tbody></table>
    <p>同一基础模型，三轮训练后按 80 道验证题选取权重。此处只比较模型原始回答。
    工具题核对工具名和全部参数，文字题按正则表达式检查，并排除截断、明显重复和意外调用。
    关键词可能漏掉正确译法，也可能放过错误解释。记忆题给出了完整对话，查询题使用模拟结果。分数不能代表线上准确率。</p>
    <p>另用批量方式复测旧题 {legacy['count']} 道，基础模型、旧版和新版分别通过 {legacy['base']}、{legacy['baseline']} 和 {legacy['candidate']} 道。
    {single_note}旧题的输出上限和判分规则不同，未计入上表。</p>{comment}</section>
    <h2>逐题比较</h2><div id="controls"><select id="group" aria-label="题型"><option value="">全部题型</option>{options}</select>
    <select id="state" aria-label="变化"><option value="">所有结果</option>{reviewed}<option>新版未通过</option>{filters}</select>
    <input id="query" type="search" aria-label="搜索题目和回答" placeholder="搜索题目和回答">
    <output id="count">{n} 题</output></div>
    {''.join(card(row, notes) for row in rows[:n])}</main><script>{SCRIPT}</script></html>"""
    (RESULTS / "report.html").write_bytes(page.encode("utf-8"))


STYLE = """
*{box-sizing:border-box}body{margin:0;background:#f4f6f8;color:#132b40;font:16px/1.65 system-ui,sans-serif}
main{max-width:1080px;margin:auto;padding:26px 16px}header,section,article{border:1px solid #dae2e9;border-radius:16px;
background:white;padding:24px;margin:14px 0;overflow-wrap:anywhere}header{background:#122d42;color:white}
h1,h2,h3{line-height:1.4;margin:10px 0 16px}header small{color:#9cddda}small,summary{color:#516477}
.stats,.answers{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.stats div,.answers div{padding:14px;border-radius:10px;background:#f3f6f8;min-width:0}
.stats div{background:#213f56}.stats div:last-child{background:#0b6764}.stats b{display:block;font-size:28px}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{text-align:right;padding:9px 6px;border-bottom:1px solid #dae2e9}th:first-child{text-align:left}
tbody tr:last-child{background:#f3f6f8;font-weight:700}.bad{color:#b04128}.ok{color:#00675e}
aside{margin:14px 0 4px;padding:14px;background:#fff7df;border-left:3px solid #c79138;color:#614722}
#controls{display:flex;position:sticky;top:0;padding:12px 0;gap:8px;background:#f4f6f8;align-items:center;flex-wrap:wrap}
input,select{font:inherit;padding:8px;border-radius:8px;border:1px solid #bdcbd6;background:white;color:inherit}
input{flex:1;min-width:145px}details{margin:10px 0}summary{cursor:pointer}pre,article p{white-space:pre-wrap;overflow-wrap:anywhere}
@media(max-width:690px){main{padding:10px}header,section,article{padding:14px}.stats,.answers{grid-template-columns:1fr}
.stats div{padding:6px 9px;display:flex;justify-content:space-between;align-items:center;font-size:13px}
.stats b{font-size:17px}th,td{padding:7px 3px;font-size:13px}select{flex:1;font-size:14px}input{flex-basis:75%}}
"""
SCRIPT = """
const group=document.querySelector('#group'), state=document.querySelector('#state'), query=document.querySelector('#query');
const cards=[...document.querySelectorAll('article')];
function filter(){
  const q=query.value.trim().toLowerCase();
  let shown=0;
  for(const card of cards){
    const d=card.dataset;
    const match=state.value==='有复核批注' ? card.querySelector('aside') :
      state.value==='新版未通过' ? d.fail==='1' : (!state.value || d.state===state.value);
    card.hidden=!(match && (!group.value || d.group===group.value) && (!q || card.textContent.toLowerCase().includes(q)));
    if(!card.hidden)shown++;
  }
  document.querySelector('#count').textContent=shown+' 题';
}
for(const field of [group,state,query])field.addEventListener('input',filter);
"""


if __name__ == "__main__":
    render()
