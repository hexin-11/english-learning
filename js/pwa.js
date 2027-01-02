(function () {
  "use strict";

  // The local tutor bridge serves different HTML and must stay network-only.
  if (document.querySelector('meta[name="xiaohe-local-tutor"]') || !window.isSecureContext) return;
  const $ = id => document.getElementById("pwa-" + id);
  const locale = window.SiteI18n?.current() || "zh";
  const strings = {
    zh: {
      open: "安装小何", title: "安装小何英语", close: "关闭", install: "安装",
      description: "以后点一下小何图标，就能继续学习。",
      ios: ["在 Safari 中打开本页，轻点分享。", "选择「添加到主屏幕」。", "如有「作为网页 App 打开」，请开启，再点「添加」。"],
      mac: ["在 Safari 中打开本页，点击分享。", "选择「添加到程序坞」，再点「添加」。"],
      android: ["在 Chrome 中打开本页，点右上角菜单。", "选择「添加到主屏幕」或「安装应用」，再确认安装。"],
      desktop: ["用 Chrome 或 Edge 打开本页。", "点击地址栏的安装图标，或在浏览器菜单中选择安装此网站。"],
      ready: "已准备好离线打开。AI 对话和云同步需要联网。",
      online: "首次打开、AI 对话和云同步需要联网。",
      offline: "当前离线，可复习本机已有的内容。AI 对话和云同步暂不可用。",
      update: "小何有新版本。请先保存正在做的练习。", refresh: "刷新更新"
    },
    en: {
      open: "Install Xiaohe", title: "Install Xiaohe English", close: "Close", install: "Install",
      description: "Tap the cat icon to get back to studying.",
      ios: ["Open this page in Safari and tap Share.", "Choose Add to Home Screen.", "Turn on Open as Web App if shown, then tap Add."],
      mac: ["Open this page in Safari and click Share.", "Choose Add to Dock, then click Add."],
      android: ["Open this page in Chrome and tap the top-right menu.", "Choose Add to Home screen or Install app and confirm."],
      desktop: ["Open this page in Chrome or Edge.", "Use the install icon in the address bar or install this site from the browser menu."],
      ready: "Ready to open offline. AI chat and cloud sync require internet access.",
      online: "First launch, AI chat and cloud sync require internet access.",
      offline: "Offline. Review content on this device. AI chat and sync are unavailable.",
      update: "An update is ready. Save your work before refreshing.", refresh: "Update and reload"
    },
    ko: {
      open: "샤오허 설치", title: "샤오허 영어 설치", close: "닫기", install: "설치",
      description: "고양이 아이콘을 눌러 학습을 이어 가세요.",
      ios: ["Safari에서 이 페이지를 열고 공유를 누르세요.", "홈 화면에 추가를 선택하세요.", "웹 앱으로 열기가 보이면 켜고 추가를 누르세요."],
      mac: ["Safari에서 이 페이지를 열고 공유를 클릭하세요.", "Dock에 추가를 선택하고 추가를 클릭하세요."],
      android: ["Chrome에서 이 페이지를 열고 오른쪽 위 메뉴를 누르세요.", "홈 화면에 추가 또는 앱 설치를 선택하고 확인하세요."],
      desktop: ["Chrome 또는 Edge에서 이 페이지를 여세요.", "주소창의 설치 아이콘이나 브라우저 메뉴에서 앱을 설치하세요."],
      ready: "오프라인으로 열 수 있습니다. AI 채팅과 동기화에는 인터넷이 필요합니다.",
      online: "처음 열 때와 AI 채팅, 동기화 시 인터넷이 필요합니다.",
      offline: "오프라인 상태입니다. 이 기기에서 복습할 수 있지만 AI 채팅과 동기화는 사용할 수 없습니다.",
      update: "새 버전이 있습니다. 먼저 학습 내용을 저장하세요.", refresh: "업데이트 후 새로고침"
    },
    ja: {
      open: "小何をインストール", title: "小何英語をインストール", close: "閉じる", install: "インストール",
      description: "猫のアイコンをタップして学習を再開できます。",
      ios: ["Safari でこのページを開き、共有をタップします。", "「ホーム画面に追加」を選びます。", "「Webアプリとして開く」があればオンにして「追加」をタップします。"],
      mac: ["Safari でこのページを開き、共有をクリックします。", "「Dock に追加」を選び、「追加」をクリックします。"],
      android: ["Chrome でこのページを開き、右上のメニューをタップします。", "「ホーム画面に追加」または「アプリをインストール」を選び、確定します。"],
      desktop: ["Chrome または Edge でこのページを開きます。", "アドレスバーのアイコンかブラウザのメニューからインストールします。"],
      ready: "オフラインで開けます。AI チャットと同期には通信が必要です。",
      online: "初回起動、AI チャット、同期には通信が必要です。",
      offline: "オフラインです。端末の内容は復習できますが、AI チャットと同期は利用できません。",
      update: "新しいバージョンがあります。先に学習内容を保存してください。", refresh: "更新して再読み込み"
    }
  };
  const text = strings[locale] || strings.zh;
  const dialog = $("dialog");
  const standalone = matchMedia("(display-mode: standalone)");
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const macSafari = /Macintosh/.test(ua) && /Version\/.+Safari\//.test(ua);
  const instructions = ios ? text.ios : /Android/.test(ua) ? text.android : macSafari ? text.mac : text.desktop;
  let promptEvent = null;
  let installed = false;
  let registration;
  let refreshing = false;

  function updateAppearance() {
    document.querySelector('meta[name="theme-color"]').content =
      document.documentElement.dataset.theme === "dark" ? "#191919" : "#fbfbfa";
  }
  updateAppearance();
  new MutationObserver(updateAppearance).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  $("install").querySelector("span").textContent = text.open;
  $("title").textContent = text.title;
  $("description").textContent = text.description;
  $("close").setAttribute("aria-label", text.close);
  $("confirm").textContent = text.install;
  $("availability").textContent = text.online;
  $("refresh").textContent = text.refresh;
  for (const step of instructions) {
    const li = document.createElement("li");
    li.textContent = step;
    $("steps").append(li);
  }

  function showInstallOptions() {
    $("install").hidden = installed || standalone.matches || navigator.standalone === true;
    if ($("install").hidden && dialog.open) dialog.close();
    $("steps").hidden = !!promptEvent;
    $("confirm").hidden = !promptEvent;
  }
  showInstallOptions();
  standalone.addEventListener?.("change", showInstallOptions);
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    promptEvent = event;
    installed = false;
    showInstallOptions();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    promptEvent = null;
    showInstallOptions();
  });
  $("install").addEventListener("click", () => dialog.showModal());
  $("confirm").addEventListener("click", async () => {
    if (!promptEvent) return;
    const request = promptEvent;
    promptEvent = null;
    $("confirm").disabled = true;
    try {
      await request.prompt();
      if ((await request.userChoice).outcome === "accepted") dialog.close();
    } catch {
      // An expired or blocked prompt falls back to the browser instructions.
    } finally {
      $("confirm").disabled = false;
      showInstallOptions();
    }
  });

  function updateNotice() {
    const offline = !navigator.onLine;
    const waiting = registration?.waiting && navigator.serviceWorker.controller;
    $("notice").hidden = !offline && !waiting;
    $("notice-text").textContent = offline ? text.offline : waiting ? text.update : "";
    $("refresh").hidden = offline || !waiting;
  }
  updateNotice();
  window.addEventListener("offline", updateNotice);
  window.addEventListener("online", updateNotice);
  if (!("serviceWorker" in navigator)) return;

  $("refresh").addEventListener("click", () => {
    if (!registration?.waiting) return updateNotice();
    refreshing = true;
    registration.waiting.postMessage({ type: "SKIP_WAITING" });
  });
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) location.reload();
    else updateNotice();
  });

  async function register() {
    try {
      registration = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
      const watch = () => registration.installing?.addEventListener("statechange", updateNotice);
      registration.addEventListener("updatefound", watch);
      watch();
      updateNotice();
      await navigator.serviceWorker.ready;
      $("availability").textContent = text.ready;
    } catch {
      // Private browsing and some embedded browsers disallow service workers.
      if (!navigator.onLine) window.addEventListener("online", register, { once: true });
    }
  }
  register();
})();
