"""Render both sets of answers without using the GPU or changing raw results."""
from html import escape
import json

from expanded_data import digest, question
from grammar_experiment import OUT, blind_order, save_report
from report import LABELS, STYLE

NAMES = {"baseline": "上一版", "candidate": "语法专项版"}
TOPICS = dict(agreement="主谓一致", be="be 动词", modal="情态动词", auxiliary="助动词",
              past="一般过去时", progressive="进行时", article="冠词", plural="名词复数",
              participle="现在完成时")
VERDICTS = dict(C="改句和理由均通过", R="改句可接受，理由未通过", S="完整改句未通过")


def load(name):
    return json.loads((OUT / (name + ".json")).read_text(encoding="utf8"))


def read_rows(name):
    return [json.loads(line) for line in (OUT / (name + ".jsonl")).read_text(encoding="utf8").splitlines()]


def attach(rows, grades):
    assert {str(r["id"]) for r in rows if r["category"] == "grammar"} == set(grades)
    for row in rows:
        if row["category"] == "grammar":
            labels = grades[str(row["id"])]
            assert len(labels) == 2 and all(label in VERDICTS for label in labels)
            row["review"] = dict(zip(blind_order(row["id"]), labels))


def counts(rows):
    result = {"count": len(rows)}
    for name in NAMES:
        result[name] = {k: sum(row["review"][name] == k for row in rows) for k in VERDICTS}
    result["improved"] = sum(r["review"]["candidate"] == "C" and r["review"]["baseline"] != "C" for r in rows)
    result["regressed"] = sum(r["review"]["candidate"] != "C" and r["review"]["baseline"] == "C" for r in rows)
    return result


def reviewed():
    fresh, previous = read_rows("fresh"), read_rows("regression")
    notes = load("review")
    if digest(fresh) != notes["fresh_sha256"] or digest(previous) != notes["regression_sha256"]:
        raise ValueError("Answers changed. Reassess the blind outputs before reusing grades.")
    one, two = load("judge_alpha"), load("judge_beta")
    assert set(one) == set(two)
    assert {k for k in one if one[k] != two[k]} == set(notes["adjudication"])
    attach(fresh, {**one, **notes["adjudication"]})
    attach(previous, load("judge_old"))
    stats = {"fresh": counts(fresh), "previous": counts([r for r in previous if "review" in r]),
             "by_topic": {topic: counts([r for r in fresh if r["expected"]["topic"] == topic]) for topic in TOPICS},
             "agreement_on_responses": sum(a == b for key in one for a, b in zip(one[key], two[key]))}
    return fresh, previous, notes, stats


def card(row, fresh, notes, names=NAMES, group=None, compare=False, retention=""):
    key = str(row["id"])
    topic = TOPICS[row["expected"]["topic"]] if fresh else LABELS[row["category"]]
    group = group or ("新题" if fresh else "原题")
    note = notes.get(key, "")
    body = []
    for name, label in names.items():
        res = row[name]
        auto = "" if fresh else ("自动通过" if res["passed"] else "自动未通过")
        grade = row.get("review", {}).get(name)
        passed = grade == "C" if grade else res["passed"]
        status = VERDICTS.get(grade, auto)
        detail = auto if grade else ""
        body.append(f'<div><b>{label}</b>　<span class="{"ok" if passed else "bad"}">{status}</span>'
                    f'<p>{escape(res["answer"])}</p><small>{detail}</small></div>')
    reference = ""
    if fresh:
        ref = row["expected"]
        reference = f'<p>参考改句　{escape(ref["sentence"])}<br>理由　{escape(ref["reason"])}</p>'
    elif row["category"] == "tool":
        reference = f'<p>预期调用　{escape(json.dumps(row["expected"], ensure_ascii=False))}</p>'
    elif len(row["messages"]) > 1:
        reference = "<details><summary>查看完整输入</summary>" + "".join(
            f'<p>{escape(m["role"])}　{escape(m["content"])}</p>' for m in row["messages"]) + "</details>"
    review = f"<aside>{escape(note)}</aside>" if note else ""
    outcome = row.get("review", {}).get("candidate", "C" if row["candidate"].get("passed") else "F")
    change, badge = "", ""
    if compare:
        before, after = (row["review"][v] == "C" if fresh else row[v]["passed"]
                         for v in ("baseline", "candidate"))
        if before != after:
            change = "gain" if after else "loss"
            badge = "　新增通过" if after else "　退步"
    extra = f' data-retention="{escape(retention)}"' if retention else ""
    return f"""<article data-group="{group}" data-result="{outcome}" data-topic="{topic}" data-change="{change}"{extra}>
    <small>{group} {key}　·　{topic}{badge}</small><h3>{escape(question(row["messages"]))}</h3>
    <div class="answers">{''.join(body)}</div>{reference}{review}</article>"""


def render():
    fresh, previous, notes, stats = reviewed()
    metrics = load("comparison")
    save_report(OUT / "review_summary.json", stats)
    rows = []
    for name, topic in {**TOPICS, "all": "合计"}.items():
        s = stats["fresh"] if name == "all" else stats["by_topic"][name]
        rows.append(f'<tr><th>{topic}</th><td>{s["count"]}</td><td>{s["baseline"]["C"]}</td>'
                    f'<td>{s["candidate"]["C"]}</td><td>{s["candidate"]["R"]}</td></tr>')
    old = metrics["regression"]
    regress = "".join(f'<tr><th>{LABELS[k]}</th><td>{s["count"]}</td><td>{s["baseline"]}</td>'
                      f'<td>{s["candidate"]}</td></tr>' for k, s in old.items())
    options = "".join(f"<option>{t}</option>" for t in list(TOPICS.values()) + list(LABELS.values())[:-1])
    cards = "".join(card(r, True, notes["fresh_notes"]) for r in fresh)
    cards += "".join(card(r, False, notes["regression_notes"]) for r in previous)
    s, before = stats["fresh"], stats["previous"]
    page = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>小何第三轮微调 · 语法解释复核</title>
    <style>{STYLE}h3{{white-space:pre-line}}@media(min-width:691px){{.answers{{grid-template-columns:1fr 1fr}}}}
    #controls{{font-size:14px}}select{{max-width:100%}}</style>
    <main><header><small>小何英语　/　第三轮微调　/　离线测试</small><h1>小何能讲清楚为什么吗？</h1>
    <div class="stats"><div>上一版整题通过<b>{s['baseline']['C']} / 72</b></div>
    <div>专项版整题通过<b>{s['candidate']['C']} / 72</b></div>
    <div>专项版改句可以，理由未通过<b>{s['candidate']['R']} / 72</b></div></div>
    <p>全新 72 题，逐题打乱两版答案的顺序。改句和解释均正确才计为通过。</p></header>
    <section><h2>新题 · 语法专项复核</h2>
    <table><thead><tr><th>类别</th><th>题数</th><th>上版通过</th><th>新版通过</th><th>新版仅改句通过</th></tr></thead>
    <tbody>{''.join(rows)}</tbody></table>
    <p>两次独立的模型盲评在 144 份回答中有 {stats['agreement_on_responses']} 份判断一致。另见新题 32 的分歧说明。
    复核可以接受同义表达。这是合成测试，未经过英语教师独立认证。每类只有 8 道题。</p>
    <p>只看回答是否包含目标英文句子，上一版命中 {metrics['fresh_sentence_hits']['baseline']} 道，新版命中
    {metrics['fresh_sentence_hits']['candidate']} 道。此项不判断理由。</p></section>
    <section><h2>原题 · 300 道自动检查</h2><table><thead><tr><th>类别</th><th>题数</th><th>上版</th><th>新版</th></tr></thead>
    <tbody>{regress}</tbody></table>
    <p>沿用原有评分规则。此前已用这批题分析错误，所以只看是否进步或退步。单独复核其中 54 道语法题时，
    上一版和新版分别有 {before['baseline']['C']} 道和 {before['candidate']['C']} 道改句与理由均通过。
    原题与新题分开计分。</p></section>
    <h2>逐题对照</h2><div id="controls">
    <select aria-label="题组" id="group"><option>新题</option><option>原题</option><option value="">全部题组</option></select>
    <select aria-label="类别" id="topic"><option value="">全部类别</option>{options}</select>
    <select aria-label="专项版结果" id="result"><option value="">新版所有结果</option><option value="C">通过</option>
    <option value="R">仅改句通过</option><option value="S">改句未通过</option><option value="fail">全部未通过</option></select>
    <input id="query" type="search" aria-label="搜索" placeholder="搜索问题或回答">
    <output id="count"></output></div>{cards}</main><script>{SCRIPT}</script></html>"""
    (OUT / "report.html").write_bytes(page.encode("utf8"))


SCRIPT = """
const [group,topic,result,query,count]=['group','topic','result','query','count'].map(x=>document.getElementById(x));
const cards=[...document.querySelectorAll('article')];
function filter(){
  let n=0;
  const q=query.value.toLowerCase().trim();
  for(const card of cards){
    const d=card.dataset;
    const ok=result.value==='fail' ? d.result!=='C' :
      (!result.value || d.result===result.value || d.change===result.value || d.retention===result.value);
    card.hidden=!(ok && (!group.value || group.value===d.group) && (!topic.value || d.topic===topic.value)
      && (!q || card.textContent.toLowerCase().includes(q)));
    if(!card.hidden)n++;
  }
  count.textContent=n+' 题';
}
group.addEventListener('change',()=>{topic.value='';filter()});
topic.addEventListener('change',()=>{if(topic.value)group.value='';filter()});
for(const field of [group,topic,result,query])field.addEventListener('input',filter);
filter();
"""


if __name__ == "__main__":
    render()
