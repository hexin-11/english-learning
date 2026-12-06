(function () {
  "use strict";

  const launcher = document.getElementById("agent-launcher");
  if (!launcher) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const edge = 10;
  let position = { x: 0, y: 0 };
  let activePointer = null;
  let hovered = false;
  let timer = null;
  let frame = null;
  let trips = 0;

  function clamp(value, low, high) {
    return Math.min(Math.max(value, low), Math.max(low, high));
  }

  function geometry() {
    const bounds = launcher.getBoundingClientRect();
    const left = bounds.left - position.x;
    const top = bounds.top - position.y;
    const maxLeft = Math.max(0, window.innerWidth - bounds.width);
    const maxTop = Math.max(0, window.innerHeight - bounds.height);
    return { left, top, maxLeft, maxTop };
  }

  function setPosition(x, y, homeLeft) {
    position = { x, y };
    launcher.style.translate = x || y ? `${x}px ${y}px` : "";
    if (Number.isFinite(homeLeft)) launcher.classList.toggle("is-near-left", homeLeft + x < 150);
  }

  function blocked() {
    return reducedMotion.matches
      || document.hidden
      || hovered
      || activePointer !== null
      || launcher.getAttribute("aria-expanded") === "true"
      || launcher.classList.contains("is-dragging")
      || launcher.matches(":focus-visible")
      || Boolean(document.querySelector("dialog[open], #word-popover:not([hidden])"));
  }

  function stop() {
    if (timer !== null) window.clearTimeout(timer);
    if (frame !== null) window.cancelAnimationFrame(frame);
    timer = null;
    frame = null;
    delete launcher.dataset.catMotion;
    delete launcher.dataset.catFacing;
  }

  function later(delay, action) {
    timer = window.setTimeout(() => {
      timer = null;
      if (!blocked()) action();
      else stop();
    }, delay);
  }

  function rest() {
    stop();
    if (!blocked()) later(4800 + Math.random() * 4200, explore);
  }

  function destination(home) {
    const xLow = Math.min(edge, home.maxLeft / 2) - home.left;
    const xHigh = home.maxLeft - Math.min(edge, home.maxLeft / 2) - home.left;
    if (Math.abs(position.x) > 8 || Math.abs(position.y) > 8) {
      return { x: clamp(0, xLow, xHigh), y: 0 };
    }
    const preferredDirection = home.left > home.maxLeft / 2 ? -1 : 1;
    const maxDistance = window.innerWidth < 600 ? 118 : 178;
    const distance = maxDistance * (0.68 + Math.random() * 0.32);
    const x = clamp(preferredDirection * distance, xLow, xHigh);
    const y = clamp(-5 - Math.random() * 11, -home.top, home.maxTop - home.top);
    return { x, y };
  }

  function lookAround() {
    launcher.dataset.catMotion = "looking";
    later(1350, rest);
  }

  function explore() {
    const home = geometry();
    const target = destination(home);
    const origin = position;
    const distance = Math.hypot(target.x - origin.x, target.y - origin.y);
    if (distance < 24 || (trips > 0 && trips % 2 === 0 && Math.abs(position.x) <= 8)) {
      lookAround();
      trips = 0;
      return;
    }

    launcher.dataset.catFacing = target.x < origin.x ? "left" : "right";
    launcher.dataset.catMotion = "ready";
    later(260, () => {
      launcher.dataset.catMotion = "running";
      const duration = 650 + distance * 2.7;
      let started;
      function stride(timestamp) {
        if (blocked()) { stop(); return; }
        started ??= timestamp;
        const time = Math.min(1, (timestamp - started) / duration);
        const progress = time * time * (3 - 2 * time);
        setPosition(origin.x + (target.x - origin.x) * progress, origin.y + (target.y - origin.y) * progress, home.left);
        if (time < 1) {
          frame = window.requestAnimationFrame(stride);
          return;
        }
        frame = null;
        trips += 1;
        launcher.dataset.catMotion = "settling";
        later(400, rest);
      }
      frame = window.requestAnimationFrame(stride);
    });
  }

  function syncMotion() {
    if (blocked()) stop();
    else if (timer === null && frame === null) rest();
  }

  function holdLocation() {
    const ref = geometry();
    // The assistant's existing drag handler will measure the exact spot where it was pressed.
    const left = clamp(ref.left + position.x, 0, ref.maxLeft);
    const top = clamp(ref.top + position.y, 0, ref.maxTop);
    launcher.style.left = `${left}px`;
    launcher.style.top = `${top}px`;
    launcher.style.right = "auto";
    launcher.style.bottom = "auto";
    setPosition(0, 0, left);
  }

  launcher.addEventListener("pointerenter", (event) => {
    if (event.pointerType !== "mouse") return;
    hovered = true;
    syncMotion();
  });
  launcher.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "mouse") return;
    hovered = false;
    syncMotion();
  });
  launcher.addEventListener("pointerdown", (event) => {
    if (event.isPrimary === false || (event.pointerType === "mouse" && event.button !== 0)) return;
    activePointer = event.pointerId;
    stop();
    if (position.x || position.y) holdLocation();
  }, { capture: true });
  function releasePointer(event) {
    if (activePointer !== event.pointerId) return;
    activePointer = null;
    syncMotion();
  }
  window.addEventListener("pointerup", releasePointer);
  window.addEventListener("pointercancel", releasePointer);
  launcher.addEventListener("lostpointercapture", releasePointer);
  launcher.addEventListener("focus", syncMotion);
  launcher.addEventListener("blur", () => window.requestAnimationFrame(syncMotion));

  const visibilityObserver = new MutationObserver(syncMotion);
  visibilityObserver.observe(launcher, { attributes: true, attributeFilter: ["aria-expanded"] });
  document.querySelectorAll("dialog, #word-popover").forEach((element) => {
    visibilityObserver.observe(element, { attributes: true, attributeFilter: ["open", "hidden"] });
  });
  document.addEventListener("visibilitychange", syncMotion);
  reducedMotion.addEventListener("change", syncMotion);
  window.addEventListener("resize", () => {
    stop();
    const home = geometry();
    setPosition(0, 0, home.left);
    if (home.left < 0 || home.left > home.maxLeft || home.top < 0 || home.top > home.maxTop) holdLocation();
    syncMotion();
  });

  if (!blocked()) later(2300, explore);
})();
