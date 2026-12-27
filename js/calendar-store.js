(function () {
  "use strict";

  const EVENTS = "hexin-calendar-events:v1";
  const GUEST_EVENTS = EVENTS + ":guest";
  const LOCATION = "hexin-calendar-location:v1:";

  // Signed-in events use the existing private workspace snapshot. A guest
  // can start planning while login is still being checked without importing
  // those plans into whichever account signs in next.
  function owner() {
    const id = window.AccountWorkspace?.currentOwner?.() || "guest";
    const auth = window.CloudAuth?.getState?.();
    if (auth?.signedIn && id !== auth.userId) return "";
    if (auth && !auth.signedIn && id !== "guest") return "";
    return id;
  }

  function eventKey() {
    const id = owner();
    if (!id) throw new Error("CALENDAR_ACCOUNT_CHANGED");
    return id === "guest" ? GUEST_EVENTS : EVENTS;
  }

  function validDate(date) {
    if (typeof date !== "string" || !/^[1-9]\d{3}-\d\d-\d\d$/.test(date)) return false;
    const day = new Date(date + "T00:00:00Z");
    return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date;
  }

  function validEvent(entry) {
    return typeof entry?.id === "string" && entry.id.length > 0 && entry.id.length <= 100
      && validDate(entry.date)
      && typeof entry.title === "string" && entry.title.trim() && entry.title.length <= 120
      && (entry.examKey === undefined || (typeof entry.examKey === "string" && entry.examKey.length <= 220));
  }

  function read(key) {
    const items = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(items) || !items.every(validEvent)) throw new Error("INVALID_CALENDAR_DATA");
    return items;
  }

  function list() {
    try {
      return read(eventKey()).sort((a, b) => a.date.localeCompare(b.date));
    } catch {
      // Malformed data or blocked storage must not prevent the calendar
      // from rendering. Writes still fail instead of overwriting that data.
      return [];
    }
  }

  function notify() {
    window.dispatchEvent(new CustomEvent("hexin:calendar-changed"));
  }

  function write(key, items) {
    if (key !== eventKey()) throw new Error("CALENDAR_ACCOUNT_CHANGED");
    if (items.length) window.localStorage.setItem(key, JSON.stringify(items));
    else window.localStorage.removeItem(key);
    if (key === EVENTS) window.dispatchEvent(new CustomEvent("hexin:data-changed", { detail: { key } }));
    notify();
  }

  function save(input) {
    const key = eventKey();
    const items = read(key);
    const index = items.findIndex(item => item.id === input?.id);
    if (input?.id && index < 0) throw new Error("CALENDAR_EVENT_NOT_FOUND");
    const previous = items[index];
    const entry = {
      id: previous?.id || window.crypto.randomUUID(),
      date: input?.date,
      title: typeof input?.title === "string" ? input.title.trim() : ""
    };
    const examKey = input?.examKey ?? previous?.examKey;
    if (examKey) entry.examKey = examKey;
    if (!validEvent(entry)) throw new Error("INVALID_CALENDAR_EVENT");
    if (examKey) {
      const duplicate = items.find(item => item.examKey === examKey && item.id !== entry.id);
      if (duplicate) {
        if (previous) throw new Error("DUPLICATE_CALENDAR_EXAM");
        return duplicate;
      }
    }
    if (previous) items[index] = entry;
    else items.push(entry);
    write(key, items);
    return entry;
  }

  function remove(id) {
    const key = eventKey();
    const items = read(key);
    const index = items.findIndex(item => item.id === id);
    if (index < 0) return false;
    items.splice(index, 1);
    write(key, items);
    return true;
  }

  function getLocation() {
    const id = owner();
    try {
      const value = id && window.localStorage.getItem(LOCATION + id);
      return value && value.length <= 180 ? value : "";
    } catch {
      return "";
    }
  }

  function setLocation(value) {
    const id = owner();
    if (!id) throw new Error("CALENDAR_ACCOUNT_CHANGED");
    if (typeof value !== "string" || value.length > 180) throw new Error("INVALID_CALENDAR_LOCATION");
    if (getLocation() === value) return;
    if (value) window.localStorage.setItem(LOCATION + id, value);
    else window.localStorage.removeItem(LOCATION + id);
    notify();
  }

  window.addEventListener("storage", event => {
    if (!event.key || event.key === EVENTS || event.key === GUEST_EVENTS ||
        event.key === "hexin-active-workspace:v1" || event.key === LOCATION + owner()) notify();
  });
  window.addEventListener("hexin:auth-changed", notify);
  window.CalendarStore = Object.freeze({ list, save, remove, getLocation, setLocation });
})();
