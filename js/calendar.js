(function () {
  "use strict";

  const root = document.getElementById("study-calendar");
  const store = window.CalendarStore;
  if (!root || !store) return;
  const $ = id => root.querySelector("#cal-" + id);
  const lang = window.SiteI18n?.current() || "zh";
  const locale = document.documentElement.lang || "zh-CN";
  const messages = {
    zh: {
      title: "学习日历", add: "添加事项", today: "今天", prev: "上个月", next: "下个月",
      computer: "雅思机考", paper: "雅思纸笔", event: "重要事项", location: "雅思学术类考期",
      source: "查看官方考期", nearest: "最近考期", countdown: "倒计时", name: "事项名称", date: "日期",
      remove: "删除", cancel: "取消", save: "保存", edit: "编辑", editTitle: "编辑事项",
      confirm: "确定删除这条事项吗？", choose: "选择考试地点", hint: "选好地点后，日历会标记官方公布的学术类考期。",
      national: "这里显示英国文化教育协会的全国计划。选择城市可查看 IDP 考期，余位以报名页为准。", partial: "仅含官网展示的部分场次，余位以报名页为准。",
      loading: "正在更新考期", offline: "暂时无法更新，显示已保存的考期。", missing: "本月暂无可显示的考期。",
      updated: "数据日期", empty: "当天暂无事项", remind: "加入倒计时", added: "已加入",
      upcoming: "选中日期添加事项，就能看到还剩多少天。", days: "天", shortComputer: "机考", shortPaper: "纸笔",
      guest: "访客事项保存在本设备。登录后可在同一账号的设备间同步新建事项。", synced: "事项随账号同步，考试地点保存在当前浏览器。",
      failed: "无法保存，请检查登录状态和浏览器存储空间。", required: "请填写事项名称。"
    },
    en: {
      title: "Study calendar", add: "Add event", today: "Today", prev: "Previous month", next: "Next month",
      computer: "IELTS on computer", paper: "IELTS on paper", event: "Personal", location: "IELTS Academic dates",
      source: "Official dates", nearest: "Next test", countdown: "Countdown", name: "Event", date: "Date",
      remove: "Delete", cancel: "Cancel", save: "Save", edit: "Edit", editTitle: "Edit event",
      confirm: "Delete this event?", choose: "Select a location", hint: "Choose a location to display published Academic test dates.",
      national: "British Council national schedule. Select a city for IDP dates. Confirm seats when booking.", partial: "Only some published sessions are shown. Check availability when booking.",
      loading: "Updating dates", offline: "Update failed. Showing saved dates.", missing: "No dates available to show this month.",
      updated: "As of", empty: "No events on this day", remind: "Count down", added: "Added",
      upcoming: "Select a date and add an event to start a countdown.", days: " days", shortComputer: "PC", shortPaper: "Paper",
      guest: "Guest events stay on this device. Sign in to sync new events across devices.", synced: "Events sync with your account. Your test location stays in this browser.",
      failed: "Unable to save. Check your sign-in and browser storage.", required: "Enter an event name."
    },
    ko: {
      title: "학습 달력", add: "일정 추가", today: "오늘", prev: "이전 달", next: "다음 달",
      computer: "IELTS 컴퓨터", paper: "IELTS 지필", event: "중요 일정", location: "IELTS Academic 시험 일정",
      source: "공식 일정", nearest: "다음 시험", countdown: "디데이", name: "일정 이름", date: "날짜",
      remove: "삭제", cancel: "취소", save: "저장", edit: "수정", editTitle: "일정 수정",
      confirm: "이 일정을 삭제할까요?", choose: "시험 지역 선택", hint: "지역을 선택하면 아카데믹 시험 일정을 표시합니다.",
      national: "영국문화원 전국 일정입니다. IDP 일정은 도시를 선택하고 잔여 좌석은 접수 시 확인하세요.", partial: "공식 일정 일부만 표시됩니다. 잔여 좌석은 접수 시 확인하세요.",
      loading: "일정 업데이트 중", offline: "저장된 일정을 표시합니다.", missing: "이번 달에 표시할 시험 일정이 없습니다.",
      updated: "기준일", empty: "이날은 일정이 없습니다.", remind: "디데이 추가", added: "추가됨",
      upcoming: "날짜를 선택하고 일정을 추가하세요.", days: "일", shortComputer: "컴퓨터", shortPaper: "지필",
      guest: "게스트 일정은 이 기기에 저장됩니다. 로그인 후 추가한 일정은 기기 간에 동기화됩니다.", synced: "일정은 계정과 동기화되며 지역은 브라우저에 저장됩니다.",
      failed: "로그인 상태와 브라우저 저장 공간을 확인하세요.", required: "일정 이름을 입력하세요."
    },
    ja: {
      title: "学習カレンダー", add: "予定を追加", today: "今日", prev: "前月", next: "翌月",
      computer: "IELTS パソコン", paper: "IELTS 筆記", event: "重要な予定", location: "IELTS Academic 試験日",
      source: "公式日程", nearest: "次の試験", countdown: "カウントダウン", name: "予定の名前", date: "日付",
      remove: "削除", cancel: "キャンセル", save: "保存", edit: "編集", editTitle: "予定の編集",
      confirm: "この予定を削除しますか？", choose: "受験地を選択", hint: "受験地を選択すると公式試験日が表示されます。",
      national: "英国文化振興会の全国日程です。IDPの日程は都市を選択し、空席は予約時にご確認ください。", partial: "公式日程の一部です。空席は予約時にご確認ください。",
      loading: "更新中", offline: "保存済みの日程を表示しています。", missing: "今月は表示できる試験日がありません。",
      updated: "更新日", empty: "予定はありません", remind: "追加", added: "追加済み",
      upcoming: "日付を選んで予定を追加してください。", days: "日", shortComputer: "PC", shortPaper: "筆記",
      guest: "ゲストの予定は端末内に保存されます。ログイン後の予定は端末間で同期されます。", synced: "予定はアカウントと同期し、受験地はこのブラウザに保存されます。",
      failed: "ログイン状態とブラウザの空き容量をご確認ください。", required: "予定の名前を入力してください。"
    }
  };
  const examText = {
    zh: {
      region: "国家或地区", city: "城市", venue: "考点", any: "全部", allVenues: "全部考点", nationalPlan: "全国计划",
      published: "已公布", unpublished: "尚未公布", unsynced: "数据未同步", book: "官方报名", daysShown: "个考试日",
      direct: "该考点需到官方报名页查日期和余位。", notFound: "暂未同步到本月考期，不代表没有考试。",
      awaiting: "官网最近公布的全国计划尚未覆盖本月。", gap: "部分考点需在报名页单独查询。", checked: "上次核对",
      seeNational: "查看全国计划", noVenue: "暂无考点明细", currentOnly: "仅供参考，请重新核对考期。"
    },
    en: {
      region: "Country or region", city: "City", venue: "Test centre", any: "All", allVenues: "All centres", nationalPlan: "National schedule",
      published: "Published", unpublished: "Not announced yet", unsynced: "Not synced", book: "Book IELTS", daysShown: " test days",
      direct: "Check the official booking page for this centre’s dates and seats.", notFound: "No synced dates for this month. Tests may still be available.",
      awaiting: "The latest national schedule does not cover this month yet.", gap: "Some centres list dates only when booking.", checked: "Last checked",
      seeNational: "National schedule", noVenue: "No centre details", currentOnly: "Check the saved dates before booking."
    },
    ko: {
      region: "국가 또는 지역", city: "도시", venue: "시험장", any: "전체", allVenues: "모든 시험장", nationalPlan: "전국 일정",
      published: "발표됨", unpublished: "발표 전", unsynced: "미동기화", book: "공식 접수", daysShown: "일 시험",
      direct: "해당 시험장의 일정과 좌석은 공식 접수 페이지에서 확인하세요.", notFound: "동기화된 일정이 없어도 시험이 있을 수 있습니다.",
      awaiting: "전국 일정에 아직 이 달이 포함되지 않았습니다.", gap: "일부 시험장은 접수 페이지에서 확인하세요.", checked: "확인일",
      seeNational: "전국 일정 보기", noVenue: "시험장 정보 없음", currentOnly: "접수 전에 저장된 일정을 확인하세요."
    },
    ja: {
      region: "国・地域", city: "都市", venue: "試験会場", any: "すべて", allVenues: "全会場", nationalPlan: "全国日程",
      published: "公表済み", unpublished: "未発表", unsynced: "未同期", book: "公式申込", daysShown: "日間の試験",
      direct: "この会場の日程と空席は公式申込ページをご確認ください。", notFound: "未同期のため、試験がある可能性があります。",
      awaiting: "全国日程にはまだこの月が含まれていません。", gap: "一部の会場は申込ページでご確認ください。", checked: "確認日",
      seeNational: "全国日程を見る", noVenue: "会場情報なし", currentOnly: "保存された日程を再確認してください。"
    }
  };
  const t = { ...(messages[lang] || messages.zh), ...(examText[lang] || examText.zh) };
  root.querySelectorAll("[data-cal]").forEach(node => { node.textContent = t[node.dataset.cal]; });
  for (const id of ["prev", "next", "day-add"]) $(id).setAttribute("aria-label", id === "day-add" ? t.add : t[id]);
  const pad = n => String(n).padStart(2, "0");
  function localDay(now = new Date()) {
    return [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join("-");
  }
  // Calendar days have no time zone. UTC arithmetic avoids DST and travel offsets.
  const instant = day => new Date(day + "T00:00:00Z");
  const key = date => date.toISOString().slice(0, 10);
  const move = (day, count) => key(new Date(instant(day).getTime() + count * 86400000));
  const format = options => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  const monthLabel = format({ year: "numeric", month: "long" });
  const dateLabel = format({ month: "long", day: "numeric", weekday: "short" });
  const fullLabel = format({ year: "numeric", month: "short", day: "numeric" });
  const weekLabel = format({ weekday: lang === "en" ? "short" : "narrow" });
  const make = (tag, cls, text) => {
    const element = document.createElement(tag);
    if (cls) element.className = cls;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const button = (label, click, cls) => {
    const node = make("button", cls, label);
    node.type = "button";
    node.addEventListener("click", click);
    return node;
  };

  const directory = window.IELTSDirectory;
  const locations = directory.cities;
  const placeName = data => (lang === "ko" && data.labelKo) || (lang === "ja" && data.labelJa) ||
    (lang === "zh" ? data.label : data.labelEn || data.label);
  const locationSelect = $("location");
  const regionSelect = $("region"), venueSelect = $("venue");
  const regionNames = typeof Intl.DisplayNames === "function" && new Intl.DisplayNames(locale, { type: "region" });
  const regions = [...new Set(locations.map(p => p.region))];
  const providerName = provider => provider === "bc" ? "British Council" : "IDP";
  regionSelect.add(new Option(t.any, ""));
  for (const code of regions) {
    const name = code === "CN" && lang === "zh" ? "中国大陆" : regionNames?.of(code) || code;
    regionSelect.add(new Option(name, code));
  }
  function populate(place) {
    const city = place?.cityId ? directory.byId.get(place.cityId) : place;
    const region = city?.region || "";
    regionSelect.value = region;
    locationSelect.replaceChildren(new Option(t.choose, ""));
    for (const p of locations.filter(p => !region || p.region === region)) {
      const label = p.scope === "national" ? t.nationalPlan : placeName(p).split(" · ").at(-1);
      locationSelect.add(new Option(region ? label : placeName(p), p.id));
    }
    locationSelect.value = city?.id || "";
    const venues = directory.members.get(city?.id) || [];
    venueSelect.disabled = !venues.length;
    venueSelect.replaceChildren(new Option(!venues.length && city?.scope === "city" ? t.noVenue : t.allVenues, ""));
    for (const provider of ["idp", "bc"]) {
      const group = make("optgroup");
      group.label = providerName(provider);
      for (const item of venues.filter(v => v.provider === provider)) {
        group.append(new Option(placeName(item), item.id));
      }
      if (group.childElementCount) venueSelect.append(group);
    }
    venueSelect.value = place?.cityId ? place.id : "";
    const options = new Map();
    if (place) {
      for (const item of [place, ...(place.cityId ? [] : venues)]) {
        if (!options.has(item.provider) && item.bookingUrl) options.set(item.provider, item.bookingUrl);
        else if (item.provider === "bc" && item.bookingUrl && item.bookingUrl !== options.get("bc")) {
          options.set("bc", "https://ieltsregistration.britishcouncil.org/");
        }
      }
      if (place.id === "cn") options.set("idp", "https://sign.idpielts.cn/kaoshibaoming/");
    }
    $("booking").replaceChildren();
    for (const [provider, url] of options) {
      const link = make("a", "", (provider === "bc" ? "BC" : "IDP") + " " + t.book);
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = providerName(provider);
      $("booking").append(link);
    }
  }
  populate(null);
  for (let i = 0; i < 7; i++) $("week").append(make("span", "", weekLabel.format(Date.UTC(2024, 0, 1 + i))));

  let today = localDay();
  let selected = today;
  let place = null;
  let status = "";
  let inFlight;
  let lastCheck = 0;
  let editor = null;
  const types = ["computer", "paper"];
  const exams = day => place ? types.filter(mode => place[mode].includes(day)) : [];
  const examKey = (day, mode) => [place.id, mode, day].join("/");
  function showError(id, message = "") {
    $(id).textContent = message;
    $(id).hidden = !message;
  }

  function select(day, focus = false) {
    if (day < "1000-01-01" || day > "9999-12-31" || day.length !== 10) return;
    selected = day;
    render();
    if (focus) $("days").querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  }
  function changeMonth(offset, focus = false) {
    const date = instant(selected);
    const wanted = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() + offset + 1, 0);
    date.setUTCDate(Math.min(wanted, date.getUTCDate()));
    if (date.getUTCFullYear() >= 1000 && date.getUTCFullYear() <= 9999) select(key(date), focus);
  }

  function drawMonth(events) {
    const first = selected.slice(0, 8) + "01";
    const start = (instant(first).getUTCDay() + 6) % 7;
    const last = instant(first);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    const end = Math.ceil((last.getUTCDate() + start) / 7) * 7;
    $("month").textContent = monthLabel.format(instant(first));
    const cells = document.createDocumentFragment();
    for (let i = 0; i < end; i++) {
      const day = move(first, i - start);
      if (day < "1000-01-01" || day > "9999-12-31") { cells.append(make("span")); continue; }
      const cell = button("", () => select(day, true), "cal-date");
      cell.dataset.date = day;
      cell.tabIndex = day === selected ? 0 : -1;
      cell.setAttribute("aria-pressed", String(day === selected));
      if (day === today) cell.setAttribute("aria-current", "date");
      if (day.slice(0, 7) !== first.slice(0, 7)) cell.dataset.outside = "";
      cell.append(make("span", "cal-num", Number(day.slice(-2))));
      const items = events.filter(entry => entry.date === day);
      const names = [fullLabel.format(instant(day))];
      const modes = exams(day);
      for (const mode of modes) {
        names.push(t[mode]);
        cell.append(make("span", "cal-mark cal-" + mode, mode === "computer" ? t.shortComputer : t.shortPaper));
      }
      // A bookmarked test is already marked in its own color at this location.
      const other = items.filter(item => !modes.some(mode => item.examKey === examKey(day, mode)));
      names.push(...items.map(item => item.title));
      if (other.length) {
        const extra = other.length > 1 ? "+" + (other.length - 1) + " " : "";
        cell.append(make("span", "cal-mark cal-personal", extra + other[0].title));
      }
      cell.setAttribute("aria-label", names.join(", "));
      cells.append(cell);
    }
    $("days").replaceChildren(cells);
  }

  function drawExams() {
    const month = selected.slice(0, 7);
    const announcement = place?.bulletin && month >= place.bulletin.start && month <= place.bulletin.end;
    const historic = place?.region === "CN" && month > "2026-12" && !place.sources?.[month] && !place.cityId;
    const mainlandCity = historic && place.scope === "city";
    const citySchedule = mainlandCity && directory.members.get(place.id)?.find(v => v.feed === "idp-cn");
    $("source").hidden = Boolean(place?.region === "CN" &&
      ((place.bookingOnly && place.provider === "bc") || (mainlandCity && !citySchedule)));
    $("source").href = place?.sources?.[month] || (announcement ? place.bulletin.url : "") ||
      citySchedule?.source || (place?.id === "cn" && historic ? "https://www.chinaielts.org/press-office" : place?.source) ||
      "https://ielts.org/take-a-test/book-a-test";
    const all = place ? [...place.computer, ...place.paper].sort() : [];
    const nearest = all.find(day => day >= today);
    $("nearest").hidden = !nearest;
    $("nearest").onclick = nearest ? () => select(nearest) : null;
    $("state").hidden = !place;
    $("asof").textContent = "";
    if (!place) { $("coverage").textContent = t.hint; return; }
    const count = new Set(all.filter(day => day.startsWith(month))).size;
    const published = count || place.publishedMonths?.includes(month);
    const pending = !published && place.scope === "national" && place.bulletin && month > place.bulletin.end &&
      month >= today.slice(0, 7) && !status;
    // Absence from a partial list never proves that a month has no tests.
    const state = status === "loading" ? "loading" : status === "offline" ? "unsynced"
      : published ? "published" : pending ? "unpublished" : "unsynced";
    $("state").dataset.state = state;
    $("state").textContent = t[state] + (published && !status ? " · " + count + t.daysShown : "");
    if (place.checkedAt || (count && place.asOf)) {
      $("asof").textContent = (place.checkedAt ? t.checked : t.updated) + " " + (place.checkedAt || place.asOf);
    }
    const notes = [];
    if (status === "offline") notes.push(count ? t.offline : t.notFound);
    else if (pending) notes.push(t.awaiting);
    else if (!published && !status) notes.push(place.bookingOnly ? t.direct : t.notFound);
    if (place.scope === "national") notes.push(t.national);
    else if (count) notes.push(t.partial);
    if (place.partial && count) notes.push(t.gap);
    if (!count && place.region === "CN" && place.scope !== "national") {
      const national = directory.byId.get("cn");
      if (national) {
        $("nearest").hidden = false;
        $("nearest").textContent = t.seeNational;
        $("nearest").onclick = () => choose(national.id);
      }
    }
    $("coverage").textContent = notes.filter(Boolean).join(" ");
  }

  function drawAgenda(events) {
    $("day-label").textContent = dateLabel.format(instant(selected));
    const agenda = $("agenda");
    agenda.replaceChildren();
    for (const mode of exams(selected)) {
      const day = selected;
      const id = examKey(day, mode);
      const entry = { date: day, title: placeName(place) + " · " + t[mode], examKey: id };
      const row = make("div", "cal-item cal-" + mode);
      row.append(make("span", "", t[mode]));
      const existing = events.find(item => item.examKey === id);
      if (day >= today && !existing) row.append(button(t.remind, () => {
        try { store.save(entry); showError("error"); } catch { showError("error", t.failed); }
      }));
      agenda.append(row);
    }
    for (const item of events.filter(entry => entry.date === selected)) {
      const row = make("div", "cal-item cal-personal");
      const edit = button(t.edit, () => openForm(item));
      edit.setAttribute("aria-label", t.edit + " " + item.title);
      row.append(make("span", "", item.title), edit);
      agenda.append(row);
    }
    if (!agenda.childElementCount) agenda.append(make("p", "cal-note", t.empty));
    const counts = $("counts");
    counts.replaceChildren();
    for (const item of events) {
      if (item.date < today) continue;
      const days = (instant(item.date) - instant(today)) / 86400000;
      const row = button("", () => select(item.date, true), "cal-count");
      const title = make("span", "", item.title);
      title.append(make("small", "", fullLabel.format(instant(item.date))));
      const distance = make("b", "", days ? "" : t.today);
      if (days) distance.append(make("strong", "", days), lang === "en" && days === 1 ? " day" : t.days);
      row.append(title, distance);
      counts.append(row);
    }
    if (!counts.childElementCount) counts.append(make("p", "cal-note", t.upcoming));
  }

  function render() {
    const events = store.list();
    drawMonth(events);
    $("nearest").textContent = t.nearest;
    drawExams();
    drawAgenda(events);
    $("sync").textContent = window.CloudAuth?.isSignedIn?.() ? t.synced : t.guest;
  }

  // Only a catalog id goes to the Worker. Personal events never enter this request.
  async function refresh(force = false) {
    const saved = directory.byId.get(store.getLocation()) || null;
    if (saved?.id === place?.id && !force) { render(); return; }
    inFlight?.abort();
    if (place?.id !== saved?.id) {
      populate(saved);
      place = saved ? directory.snapshot(saved) : null;
    }
    status = place?.live ? "loading" : "";
    render();
    lastCheck = Date.now();
    if (!place?.live) return;
    const controller = new AbortController();
    inFlight = controller;
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const url = new URL("/api/ielts-dates", window.APP_CONFIG.agentApiBase);
      url.searchParams.set("location", saved.id);
      const response = await fetch(url, { signal: controller.signal, credentials: "omit" });
      if (!response.ok) throw new Error("dates");
      const data = await response.json();
      if (inFlight !== controller || saved.id !== place?.id) return;
      const validDay = value => typeof value === "string" && /^[1-9]\d{3}-\d\d-\d\d$/.test(value) &&
        Number.isFinite(instant(value).getTime()) && key(instant(value)) === value;
      if (data.id !== saved.id || !validDay(data.asOf) ||
        !types.every(type => Array.isArray(data[type]) && data[type].length <= 1500 && data[type].every(validDay))) throw new Error("format");
      const bulletin = data.bulletin;
      const validBulletin = saved.id === "cn" && validDay(bulletin?.start + "-01") &&
        validDay(bulletin?.end + "-01") && /^https:\/\/www\.chinaielts\.org\/press-office\/[\w-]+$/.test(bulletin.url);
      place = { ...saved, computer: data.computer, paper: data.paper, asOf: data.asOf,
        checkedAt: validDay(data.checkedAt) ? data.checkedAt : "", partial: Boolean(data.partial),
        publishedMonths: Array.isArray(data.publishedMonths) ? data.publishedMonths.filter(m => validDay(m + "-01")) : [],
        bulletin: validBulletin ? bulletin : null };
      status = data.stale ? "offline" : "";
    } catch {
      if (controller !== inFlight || saved.id !== place?.id) return;
      status = "offline";
    } finally { clearTimeout(timer); }
    const focused = $("days").contains(document.activeElement);
    render();
    if (focused) $("days").querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  }

  function openForm(item) {
    editor = { item, owner: window.AccountWorkspace?.currentOwner() };
    $("form-title").textContent = item ? t.editTitle : t.add;
    $("name").value = item?.title || "";
    $("date").value = item?.date || selected;
    $("delete").hidden = !item;
    showError("form-error");
    $("dialog").showModal();
    $("name").focus();
  }
  $("form").addEventListener("submit", event => {
    event.preventDefault();
    if (!editor || editor.owner !== window.AccountWorkspace?.currentOwner()) return $("dialog").close();
    const title = $("name").value.trim();
    const date = $("date").value;
    const item = editor.item;
    if (!title) return showError("form-error", t.required);
    try {
      store.save({ id: item?.id, title, date, examKey: date === item?.date ? item.examKey : "" });
      $("dialog").close();
      select(date, true);
    } catch { showError("form-error", t.failed); }
  });
  $("delete").addEventListener("click", () => {
    if (!editor?.item || editor.owner !== window.AccountWorkspace?.currentOwner() || !window.confirm(t.confirm)) return;
    try { store.remove(editor.item.id); $("dialog").close(); } catch { showError("form-error", t.failed); }
  });
  $("cancel").onclick = () => $("dialog").close();
  $("dialog").onclose = () => { editor = null; $("form").reset(); };
  root.querySelector("#calendar-add").onclick = $("day-add").onclick = () => openForm(null);
  $("prev").onclick = () => changeMonth(-1);
  $("next").onclick = () => changeMonth(1);
  $("today").onclick = () => select(today);
  $("days").addEventListener("keydown", event => {
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (event.key in offsets) select(move(selected, offsets[event.key]), true);
    else if (event.key === "PageUp" || event.key === "PageDown") changeMonth(event.key === "PageUp" ? -1 : 1, true);
    else return;
    event.preventDefault();
  });
  function choose(id) {
    try {
      if (store.getLocation() === id) populate(place);
      else store.setLocation(id);
      showError("error");
    } catch { populate(place); showError("error", t.failed); }
  }
  regionSelect.addEventListener("change", () => {
    choose(locations.find(p => p.region === regionSelect.value)?.id || "");
  });
  locationSelect.addEventListener("change", () => choose(locationSelect.value));
  venueSelect.addEventListener("change", () => choose(venueSelect.value || locationSelect.value));
  window.addEventListener("hexin:calendar-changed", () => {
    if (editor && editor.owner !== window.AccountWorkspace?.currentOwner()) $("dialog").close();
    refresh();
  });
  let midnight;
  function tick() {
    clearTimeout(midnight);
    const now = new Date();
    const newDay = localDay(now);
    if (selected === today) selected = newDay;
    const changed = today !== newDay;
    today = newDay;
    if (changed || Date.now() - lastCheck > 3600000) refresh(true);
    midnight = setTimeout(tick, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) - now + 200);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
  window.addEventListener("online", () => { if (status === "offline") refresh(true); });
  tick();
})();
