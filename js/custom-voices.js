(function () {
  "use strict";

  const engineUrl = new URL("voice-engine.mjs?v=20261206voices", document.currentScript.src);
  const databaseName = "hexin-custom-voices";
  const selectionKey = "hexin-custom-voice-selection:";
  const errorMessages = {
    INVALID_AUDIO: "speech.invalidAudio",
    AUDIO_TOO_SHORT: "speech.audioTooShort",
    AUDIO_TOO_LARGE: "speech.audioTooLarge",
    PLAYBACK_BLOCKED: "speech.playbackBlocked"
  };

  let databasePromise;
  let enginePromise;
  let engine;

  function openDatabase() {
    if (!databasePromise) {
      databasePromise = new Promise((resolve, reject) => {
        const request = window.indexedDB.open(databaseName, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore("voices", { keyPath: "id" }).createIndex("owner", "owner");
        };
        request.onsuccess = () => {
          const database = request.result;
          database.onversionchange = () => {
            database.close();
            databasePromise = undefined;
          };
          resolve(database);
        };
        request.onerror = () => reject(request.error);
      }).catch(() => {
        databasePromise = undefined;
        throw new Error("VOICE_STORAGE_FAILED");
      });
    }
    return databasePromise;
  }

  async function accessVoices(mode, operation) {
    const database = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction("voices", mode);
      const request = operation(transaction.objectStore("voices"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(new Error("VOICE_STORAGE_FAILED"));
    });
  }

  function loadEngine() {
    if (!enginePromise) {
      enginePromise = import(engineUrl.href).then((module) => {
        engine = module;
        return engine;
      }).catch((error) => {
        enginePromise = undefined;
        throw error;
      });
    }
    return enginePromise;
  }

  function ownerId() {
    return window.AccountWorkspace?.currentOwner() || "guest";
  }

  function init({ onChange, onStatus }) {
    const addButton = document.getElementById("add-custom-voice");
    const renameButton = document.getElementById("rename-custom-voice");
    const dialog = document.getElementById("custom-voice-dialog");
    if (!addButton || !renameButton || !dialog) return null;

    const title = document.getElementById("custom-voice-title");
    const form = document.getElementById("custom-voice-form");
    const nameInput = document.getElementById("custom-voice-name");
    const dropArea = document.getElementById("custom-voice-drop");
    const fileInput = document.getElementById("custom-voice-file");
    const fileName = document.getElementById("custom-voice-file-name");
    const status = document.getElementById("custom-voice-status");
    const submit = document.getElementById("custom-voice-submit");
    const cancel = document.getElementById("custom-voice-cancel");

    let owner;
    let voices = [];
    let selectedId = "";
    let editingId = "";
    let file;
    let formVersion = 0;
    let playbackVersion = 0;

    const t = (key, variables) => window.SiteI18n.t(key, variables);
    const selected = () => voices.find((voice) => voice.id === selectedId);

    function render() {
      renameButton.hidden = !selected();
      onChange();
    }

    function select(id) {
      selectedId = voices.some((voice) => voice.id === id) ? id : "";
      try {
        if (selectedId) window.localStorage.setItem(selectionKey + owner, selectedId);
        else window.localStorage.removeItem(selectionKey + owner);
      } catch (_error) {
        // Selection can still be used until the current page is closed.
      }
      if (selectedId) loadEngine().catch(() => {});
      render();
    }

    async function loadWorkspace() {
      const current = ownerId();
      if (owner === current) return;
      stop();
      if (dialog.open) dialog.close();
      owner = current;
      voices = [];
      selectedId = "";
      render();

      let savedVoices;
      try {
        savedVoices = await accessVoices("readonly", (store) => store.index("owner").getAll(current));
      } catch (_error) {
        return;
      }
      if (owner !== current) return;
      voices = savedVoices.sort((left, right) => left.createdAt - right.createdAt);
      try { selectedId = window.localStorage.getItem(selectionKey + current) || ""; } catch (_error) { /* optional */ }
      if (selected()) loadEngine().catch(() => {});
      render();
    }

    function setFormText(element, key) {
      element.dataset.i18n = key;
      element.textContent = t(key);
    }

    function openForm(voice) {
      formVersion += 1;
      editingId = voice?.id || "";
      file = undefined;
      form.reset();
      fileName.textContent = "";
      nameInput.value = voice?.name || "";
      dropArea.hidden = Boolean(voice);
      nameInput.disabled = false;
      fileInput.disabled = Boolean(voice);
      submit.disabled = false;
      status.textContent = "";
      setFormText(title, voice ? "speech.renameTitle" : "speech.cloneTitle");
      setFormText(submit, voice ? "speech.saveVoiceName" : "speech.cloneSave");
      dialog.showModal();
      (voice ? nameInput : fileInput).focus();
    }

    function setFile(nextFile) {
      file = nextFile;
      fileName.textContent = file?.name || "";
      if (file && !nameInput.value.trim()) nameInput.value = file.name.replace(/\.[^.]+$/, "").trim().slice(0, 60);
      status.textContent = "";
    }

    function messageFor(error) {
      return error?.message === "VOICE_STORAGE_FAILED" || error?.name === "QuotaExceededError"
        ? "speech.voiceStorageFailed"
        : errorMessages[error?.message] || "speech.cloneUnavailable";
    }

    async function submitForm(event) {
      event.preventDefault();
      if (submit.disabled) return;
      const name = nameInput.value.trim();
      const editing = editingId && voices.find((voice) => voice.id === editingId);
      if (!name || (!editing && !file)) {
        status.textContent = t(name ? "speech.audioRequired" : "speech.voiceNameRequired");
        (name ? fileInput : nameInput).focus();
        return;
      }

      const current = owner;
      const version = formVersion;
      const stillOpen = () => version === formVersion && dialog.open && current === ownerId();
      const onProgress = (key, variables) => {
        if (stillOpen()) status.textContent = t(key, variables);
      };
      const sampleFile = file;
      submit.disabled = nameInput.disabled = fileInput.disabled = true;
      try {
        let voice;
        if (editing) {
          voice = { ...editing, name };
        } else {
          onProgress("speech.clonePreparing");
          await openDatabase();
          const runtime = await loadEngine();
          if (!stillOpen()) return;
          const reference = await runtime.createVoice(sampleFile, { onStatus: onProgress });
          voice = { id: `custom:${window.crypto.randomUUID()}`, owner: current, name, createdAt: Date.now(), reference };
        }
        if (!stillOpen()) return;
        await accessVoices("readwrite", (store) => store.put(voice));
        if (owner !== current) return;
        voices = editing ? voices.map((existing) => existing.id === voice.id ? voice : existing) : [...voices, voice];
        if (!stillOpen()) { render(); return; }
        select(voice.id);
        dialog.close();
        onStatus(editing ? "speech.customRenamed" : "speech.customSaved", { name });
      } catch (error) {
        onProgress(messageFor(error));
      } finally {
        if (stillOpen()) {
          submit.disabled = nameInput.disabled = false;
          fileInput.disabled = Boolean(editing);
        }
      }
    }

    function stop() {
      playbackVersion += 1;
      engine?.stopVoice();
    }

    async function speak(voice, text, rate) {
      const version = ++playbackVersion;
      const onProgress = (key, variables) => {
        if (version === playbackVersion) onStatus(key, variables);
      };
      try {
        const runtime = engine || await loadEngine();
        if (version !== playbackVersion) return;
        await runtime.unlockPlayback();
        if (version !== playbackVersion) return;
        onProgress("speech.clonePreparing");
        await runtime.speakVoice(voice.reference, text, { rate, onStatus: onProgress });
        onProgress("speech.cloneDone");
      } catch (error) {
        onProgress(messageFor(error));
      }
    }

    addButton.addEventListener("click", () => openForm());
    renameButton.addEventListener("click", () => {
      const voice = selected();
      if (voice) openForm(voice);
    });
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      if (dialog.open) return;
      formVersion += 1;
      file = undefined;
      fileInput.value = "";
      fileName.textContent = "";
      dropArea.classList.remove("is-dragging");
    });
    form.addEventListener("submit", submitForm);
    fileInput.addEventListener("change", () => setFile(fileInput.files[0]));
    dropArea.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (!fileInput.disabled) dropArea.classList.add("is-dragging");
    });
    dropArea.addEventListener("dragleave", (event) => {
      if (!(event.relatedTarget instanceof Node) || !dropArea.contains(event.relatedTarget)) {
        dropArea.classList.remove("is-dragging");
      }
    });
    dropArea.addEventListener("drop", (event) => {
      event.preventDefault();
      dropArea.classList.remove("is-dragging");
      const dropped = event.dataTransfer.files[0];
      if (dropped && !fileInput.disabled) setFile(dropped);
    });
    window.addEventListener("hexin:auth-changed", loadWorkspace);
    window.addEventListener("storage", loadWorkspace);
    loadWorkspace();

    return { list: () => voices, selected, select, speak, stop };
  }

  window.CustomVoices = { init };
})();
