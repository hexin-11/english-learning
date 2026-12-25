(function () {
  "use strict";

  const engineUrl = new URL("voice-engine.mjs?v=20261227timbre", document.currentScript.src);
  // Names in the pinned english_2026-04 bundle. No model download on page load.
  const audioContextClass = window.AudioContext || window.webkitAudioContext;
  const supported = Boolean(audioContextClass && window.Worker && window.WebAssembly);
  const presets = supported ? ["alba", "azelma", "cosette", "eponine", "fantine", "javert", "jean", "marius"]
    .map((preset) => ({ id: "preset:" + preset, name: preset[0].toUpperCase() + preset.slice(1), reference: { preset } })) : [];
  const databaseName = "hexin-custom-voices";
  const selectionKey = "hexin-custom-voice-selection:";
  const errorMessages = {
    INVALID_AUDIO: "speech.invalidAudio",
    AUDIO_TOO_SHORT: "speech.audioTooShort",
    AUDIO_CLIPPED: "speech.audioClipped",
    AUDIO_TOO_LARGE: "speech.audioTooLarge",
    VOICE_DOWNLOAD_FAILED: "speech.voiceDownloadFailed",
    PLAYBACK_BLOCKED: "speech.playbackBlocked"
  };

  let databasePromise;
  let enginePromise;
  let engine;
  let context;

  // Mobile browsers require resume() inside the original click, before imports.
  async function unlockPlayback() {
    if (!supported) throw new Error("CLONE_UNAVAILABLE");
    if (!context || context.state === "closed") context = new audioContextClass();
    if (context.state === "running") return;
    let timer;
    try {
      await Promise.race([context.resume(), new Promise((_, reject) => { timer = setTimeout(reject, 3000); })]);
      if (context.state !== "running") throw new Error();
    } catch {
      throw new Error("PLAYBACK_BLOCKED");
    } finally {
      clearTimeout(timer);
    }
  }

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

  function init({ onChange, onStatus, getRate }) {
    const addButton = document.getElementById("add-custom-voice");
    const renameButton = document.getElementById("rename-custom-voice");
    const originalButton = document.getElementById("original-custom-voice");
    const dialog = document.getElementById("custom-voice-dialog");
    if (!addButton || !renameButton || !dialog) return null;

    const title = document.getElementById("custom-voice-title");
    const form = document.getElementById("custom-voice-form");
    const nameInput = document.getElementById("custom-voice-name");
    const recordButton = document.getElementById("record-custom-voice");
    const capture = document.getElementById("custom-voice-capture");
    const record = document.getElementById("custom-voice-record");
    const recordLabel = document.getElementById("custom-voice-record-label");
    const recordHint = document.getElementById("custom-voice-record-hint");
    const meter = document.getElementById("custom-voice-meter");
    const progress = document.getElementById("custom-voice-progress");
    const time = document.getElementById("custom-voice-time");
    const sample = document.getElementById("custom-voice-sample");
    const reading = document.getElementById("custom-voice-reading");
    const dropArea = document.getElementById("custom-voice-drop");
    const fileInput = document.getElementById("custom-voice-file");
    const fileName = document.getElementById("custom-voice-file-name");
    const status = document.getElementById("custom-voice-status");
    const submit = document.getElementById("custom-voice-submit");
    const cancel = document.getElementById("custom-voice-cancel");
    const options = document.getElementById("custom-voice-options");
    const preview = document.getElementById("custom-voice-preview");
    const sentence = document.getElementById("custom-voice-text");
    const consent = document.getElementById("custom-voice-consent");

    let owner;
    let voices = [];
    let restoring;
    let originalSource;
    let selectedId = "";
    let editingId = "";
    let file;
    let prepared;
    let recording;
    let sampleUrl;
    let suggestedName;
    let nameEdited = false;
    let formVersion = 0;
    let playbackVersion = 0;

    const t = (key, variables) => window.SiteI18n.t(key, variables);
    const list = () => [...voices, ...presets];
    const selected = () => list().find((voice) => voice.id === selectedId);
    const needsCustomVoice = () => selectedId.startsWith("custom:");

    function render() {
      originalButton.hidden = renameButton.hidden = !selected() || Boolean(selected().reference.preset);
      onChange();
    }

    function select(id) {
      selectedId = list().some((voice) => voice.id === id) ? id : "";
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
      try { selectedId = window.localStorage.getItem(selectionKey + current) || ""; } catch (_error) { /* optional */ }
      render();

      restoring = accessVoices("readonly", (store) => store.index("owner").getAll(current)).then(savedVoices => {
        if (owner !== current) return;
        voices = savedVoices.sort((left, right) => left.createdAt - right.createdAt);
        if (selected()) loadEngine().catch(() => {});
        render();
      }).catch(() => {
        if (owner === current && needsCustomVoice()) onStatus("speech.voiceStorageFailed");
      });
      await restoring;
    }

    function setFormText(element, key) {
      element.dataset.i18n = key;
      element.textContent = t(key);
    }

    function setBusy(busy) {
      submit.disabled = preview.disabled = consent.disabled = sentence.disabled = busy;
      if (!busy) nameInput.disabled = false;
      fileInput.disabled = Boolean(editingId) || busy;
      record.disabled = busy && !recording;
      sample.hidden = Boolean(recording) || !sampleUrl;
      sample.inert = busy;
      if (busy && sampleUrl) sample.pause();
    }

    function clearSample() {
      if (!sampleUrl) return;
      sample.pause();
      sample.removeAttribute("src");
      sample.load();
      window.URL.revokeObjectURL(sampleUrl);
      sampleUrl = undefined;
      sample.hidden = true;
    }

    function resetCapture(hint = sampleUrl ? "speech.recordedSample" : "speech.recordHint") {
      recording?.cancel();
      recording = undefined;
      meter.hidden = reading.hidden = true;
      dropArea.hidden = Boolean(editingId);
      record.dataset.recording = "false";
      setFormText(recordLabel, sampleUrl ? "speech.recordAgain" : "speech.startRecording");
      setFormText(recordHint, hint);
      setBusy(false);
    }

    function openForm(voice, useMic = false) {
      stop();
      window.speechSynthesis?.cancel();
      formVersion += 1;
      editingId = voice?.id || "";
      file = undefined;
      prepared = undefined;
      suggestedName = "";
      nameEdited = false;
      clearSample();
      resetCapture();
      form.reset();
      fileName.textContent = "";
      nameInput.value = voice?.name || "";
      capture.hidden = options.hidden = Boolean(voice);
      status.textContent = "";
      setFormText(title, voice ? "speech.renameTitle" : "speech.cloneTitle");
      setFormText(submit, voice ? "speech.saveVoiceName" : "speech.cloneSave");
      dialog.showModal();
      (voice ? nameInput : useMic ? record : fileInput).focus();
      if (voice) nameInput.select();
      dialog.scrollTop = 0;
      if (useMic) startRecording();
    }

    function suggestName(base) {
      const names = new Set(list().map(voice => voice.name.trim().toLowerCase()));
      let candidate = base.slice(0, 60);
      for (let i = 2; names.has(candidate.toLowerCase()); i++) {
        const suffix = " " + i;
        candidate = base.slice(0, 60 - suffix.length) + suffix;
      }
      return candidate;
    }

    function setFile(nextFile, recorded = false) {
      if (!nextFile || fileInput.disabled) return;
      clearSample();
      prepared = undefined;
      file = nextFile;
      consent.checked = false;
      fileName.textContent = recorded ? "" : file.name;
      const autoName = !nameEdited && (!nameInput.value.trim() || nameInput.value === suggestedName);
      suggestedName = suggestName(recorded ? t("speech.recordingName") : file.name.replace(/\.[^.]+$/, "").trim());
      if (autoName) nameInput.value = suggestedName;
      if (recorded) {
        fileInput.value = "";
        sampleUrl = window.URL.createObjectURL(file);
        sample.src = sampleUrl;
      }
      resetCapture();
      status.textContent = "";
    }

    function startRecording() {
      if (record.disabled || editingId || !dialog.open || recording) return;
      if (!window.VoiceRecorder || !supported) return resetCapture("speech.micUnavailable");
      window.AssessmentController?.stopRecognition?.();
      window.speechSynthesis?.cancel();
      stop();
      status.textContent = "";
      setFormText(recordLabel, "speech.cancel");
      setFormText(recordHint, "speech.micWaiting");
      const active = () => recording === session && dialog.open && owner === ownerId();
      const session = window.VoiceRecorder.start({
        onStart() {
          if (!active()) return;
          meter.hidden = reading.hidden = false;
          dropArea.hidden = true;
          record.dataset.recording = "true";
          setFormText(recordLabel, "speech.stopRecording");
          setFormText(recordHint, "speech.recordHint");
        },
        onTick(seconds) {
          if (recording !== session) return;
          progress.value = seconds;
          const elapsed = "0:" + String(Math.floor(seconds)).padStart(2, "0") + " / 0:10";
          if (time.textContent !== elapsed) time.textContent = elapsed;
        },
        onFinish(clip) {
          if (!active()) return;
          recording = undefined;
          setBusy(false);
          setFile(clip, true);
        },
        onError(key) {
          if (active()) resetCapture(key);
        }
      });
      recording = session;
      setBusy(true);
    }

    function messageFor(error) {
      return error?.message === "VOICE_STORAGE_FAILED" || error?.name === "QuotaExceededError"
        ? "speech.voiceStorageFailed"
        : errorMessages[error?.message] || "speech.cloneUnavailable";
    }

    function validName(name) {
      const taken = list().some(voice => voice.id !== editingId && voice.name.toLowerCase() === name.toLowerCase());
      if (name && !taken) return true;
      status.textContent = t(taken ? "speech.voiceNameTaken" : "speech.voiceNameRequired");
      nameInput.focus();
      nameInput.select();
      return false;
    }

    async function submitForm(event, audition = false) {
      event.preventDefault();
      if (submit.disabled) return;
      const editing = editingId && voices.find((voice) => voice.id === editingId);
      if (!editing && !file) {
        status.textContent = t("speech.audioRequired");
        fileInput.focus();
        return;
      }
      if (!editing && !consent.checked) {
        status.textContent = t("speech.voiceConsent");
        consent.focus();
        return;
      }
      if (!audition && !validName(nameInput.value.trim())) return;

      const current = owner;
      const version = formVersion;
      const stillOpen = () => version === formVersion && dialog.open && current === ownerId();
      const onProgress = (key, variables) => {
        if (stillOpen()) status.textContent = t(key, variables);
      };
      const sampleFile = file;
      setBusy(true);
      try {
        if (!editing) {
          if (audition) await unlockPlayback();
          if (!stillOpen()) return;
          onProgress("speech.clonePreparing");
          if (!audition) await openDatabase();
          const runtime = await loadEngine();
          if (!stillOpen()) return;
          const reference = prepared || await runtime.createVoice(sampleFile, { onStatus: onProgress });
          if (!stillOpen()) return;
          prepared = reference;
          if (audition) {
            await runtime.speakVoice(reference, sentence.value.trim() || sentence.defaultValue,
              { context, rate: getRate?.(), onStatus: onProgress });
            onProgress("speech.previewReady");
            return;
          }
        }
        await restoring;
        if (!stillOpen()) return;
        // The user may type a name while a model downloads or a preview plays.
        const name = nameInput.value.trim();
        if (!validName(name)) return;
        nameInput.disabled = true;
        const voice = editing ? { ...editing, name } : {
          id: `custom:${window.crypto.randomUUID()}`, owner: current, name, createdAt: Date.now(), reference: prepared
        };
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
        if (stillOpen()) setBusy(false);
      }
    }

    function stop() {
      playbackVersion += 1;
      if (originalSource) {
        originalSource.stop();
        originalSource = undefined;
      }
      engine?.stopVoice();
    }

    async function playOriginal() {
      const voice = selected();
      if (!voice || voice.reference.preset) return;
      window.speechSynthesis?.cancel();
      stop();
      const version = playbackVersion;
      try {
        await unlockPlayback();
        if (version !== playbackVersion || selected() !== voice) return;
        const { samples, sampleRate } = voice.reference;
        const source = context.createBufferSource();
        source.buffer = context.createBuffer(1, samples.length, sampleRate);
        source.buffer.copyToChannel(samples, 0);
        source.connect(context.destination);
        source.onended = () => {
          source.disconnect();
          if (originalSource !== source) return;
          originalSource = undefined;
          onStatus("speech.customSelected", { name: voice.name });
        };
        originalSource = source;
        source.start();
        onStatus("speech.playOriginal", { name: voice.name });
      } catch (error) {
        if (version === playbackVersion) onStatus(messageFor(error));
      }
    }

    async function speak(voice, text, rate) {
      const version = ++playbackVersion;
      const onProgress = (key, variables) => {
        if (version === playbackVersion) onStatus(key, variables);
      };
      try {
        await unlockPlayback();
        if (!voice) {
          await restoring;
          voice = selected();
          if (!voice && playbackVersion === version) return onProgress("speech.voiceMissing");
        }
        if (version !== playbackVersion) return;
        const runtime = engine || await loadEngine();
        if (version !== playbackVersion) return;
        onProgress("speech.cloneGenerating");
        await runtime.speakVoice(voice.reference, text, { rate, onStatus: onProgress, context });
        onProgress("speech.cloneDone");
      } catch (error) {
        onProgress(messageFor(error));
      }
    }

    addButton.addEventListener("click", () => openForm());
    nameInput.addEventListener("input", () => { nameEdited = true; });
    nameInput.addEventListener("focus", () => {
      if (!nameEdited && nameInput.value && nameInput.value === suggestedName) nameInput.select();
    });
    originalButton.addEventListener("click", playOriginal);
    recordButton.addEventListener("click", () => openForm(null, true));
    record.addEventListener("click", () => {
      if (!recording) startRecording();
      else if (meter.hidden) resetCapture();
      else recording.stop();
    });
    function interruptCapture() {
      if (recording) resetCapture("speech.micFailed");
      if (sampleUrl) sample.pause();
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) interruptCapture();
    });
    window.addEventListener("pagehide", interruptCapture);
    renameButton.addEventListener("click", () => {
      const voice = selected();
      if (voice && !voice.reference.preset) openForm(voice);
    });
    preview.addEventListener("click", (event) => submitForm(event, true));
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      if (dialog.open) return;
      stop();
      clearSample();
      resetCapture();
      formVersion += 1;
      file = undefined;
      prepared = undefined;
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

    return { list, selected, needsCustomVoice, select, speak, stop };
  }

  window.CustomVoices = { init };
})();
