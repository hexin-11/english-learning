(function () {
  "use strict";

  const engineUrl = new URL("voice-engine.mjs?v=20261227smooth", document.currentScript.src);
  // Names in the pinned english_2026-04 bundle. No model download on page load.
  const audioContextClass = window.AudioContext || window.webkitAudioContext;
  const supported = Boolean(audioContextClass && window.Worker && window.WebAssembly);
  const presets = supported ? ["alba", "azelma", "cosette", "eponine", "fantine", "javert", "jean", "marius"]
    .map((preset) => ({ id: "preset:" + preset, name: preset[0].toUpperCase() + preset.slice(1), reference: { preset } })) : [];
  const databaseName = "hexin-custom-voices";
  const selectionKey = "hexin-custom-voice-selection:";
  const desktopKey = "hexin-custom-voice-desktop:";
  const errorMessages = {
    INVALID_AUDIO: "speech.invalidAudio",
    AUDIO_TOO_SHORT: "speech.audioTooShort",
    AUDIO_CLIPPED: "speech.audioClipped",
    AUDIO_TOO_LARGE: "speech.audioTooLarge",
    VOICE_AUTH: "speech.qwenAuth",
    TASK_OWNER_CHANGED: "speech.qwenAuth",
    VOICE_UNAVAILABLE: "speech.qwenUnavailable",
    VOICE_TIMEOUT: "speech.qwenTimeout",
    VOICE_BUSY: "speech.qwenBusy",
    VOICE_TEXT: "speech.qwenText",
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

  // Both renaming and desktop preparation can finish in another tab. Read
  // and patch the latest row in one transaction, never replace a stale copy.
  async function updateVoice(voice, update) {
    let changed = false;
    await accessVoices("readwrite", store => {
      const request = store.get(voice.id);
      request.onsuccess = () => {
        const row = request.result;
        if (!row || row.owner !== voice.owner || row.owner !== ownerId() || row.createdAt !== voice.createdAt) return;
        update(row);
        store.put(row);
        changed = true;
      };
      return request;
    });
    return changed;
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
    const originalButton = document.getElementById("original-custom-voice");
    const dialog = document.getElementById("custom-voice-dialog");
    if (!addButton || !dialog) return null;

    const form = document.getElementById("custom-voice-form");
    const nameInput = document.getElementById("custom-voice-name");
    const recordButton = document.getElementById("record-custom-voice");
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
    const preview = document.getElementById("custom-voice-preview");
    const matchControls = document.getElementById("voice-match-controls");
    const matchToggle = document.getElementById("voice-match-toggle");
    const formMatch = document.getElementById("custom-voice-match");
    const lastPreview = document.getElementById("voice-last-preview");
    const previewModels = new WeakMap();
    const sentence = document.getElementById("custom-voice-text");
    const consent = document.getElementById("custom-voice-consent");
    const desktopSetting = document.getElementById("voice-desktop");
    const desktopToggle = document.getElementById("voice-desktop-toggle");
    const tryDesktop = document.getElementById("voice-desktop-try");
    const formSetting = document.getElementById("custom-voice-desktop");
    const formToggle = document.getElementById("custom-voice-desktop-toggle");
    const formProvider = document.getElementById("custom-voice-provider");
    const audioHint = document.getElementById("custom-voice-audio-hint");
    const transcript = document.getElementById("custom-voice-transcript");
    const transcriptText = document.getElementById("custom-voice-transcript-text");

    let owner;
    let voices = [];
    let restoring;
    let originalSource;
    let selectedId = "";
    let file;
    let prepared;
    let recording;
    let sampleUrl;
    let suggestedName;
    let nameEdited = false;
    let formVersion = 0;
    let playbackVersion = 0;
    let desktopJob;
    let formDesktop = false;

    const t = (key, variables) => window.SiteI18n.t(key, variables);
    const list = () => [...voices, ...presets];
    const selected = () => list().find((voice) => voice.id === selectedId);
    const needsCustomVoice = () => selectedId.startsWith("custom:");

    function canUseDesktop() {
      const auth = window.CloudAuth?.getState?.();
      return Boolean(supported && window.CloudAuth?.postTutorVoice && auth?.signedIn
        && (auth.canUseDesktopVoice ?? (auth.ownsPrivateLessons && auth.roleStatus === "ready"))
        && owner !== "guest"
        && auth.userId === owner && owner === ownerId());
    }

    const desktopEnabled = () => desktopToggle.checked && canUseDesktop();

    function savedDesktopPreference() {
      if (!owner || owner === "guest") return false;
      try { return window.localStorage.getItem(desktopKey + owner) === "1"; }
      catch { return false; }
    }

    function localHint() {
      if (canUseDesktop()) return "speech.localHint";
      const auth = window.CloudAuth?.getState?.();
      if (!auth?.signedIn) return "speech.qwenLogin";
      return auth.roleStatus === "checking" ? "speech.qwenChecking" : "speech.qwenNoAccess";
    }

    function syncFormMode() {
      formSetting.hidden = !canUseDesktop();
      formToggle.checked = formDesktop;
      setFormText(formProvider, formDesktop ? "speech.qwenPreview" : localHint());
      setFormText(audioHint, formDesktop ? "speech.qwenAudioHint" : "speech.audioHint");
    }

    function syncDesktop() {
      const enabled = desktopToggle.checked;
      desktopSetting.hidden = !canUseDesktop();
      const saved = !desktopSetting.hidden && savedDesktopPreference();
      desktopToggle.checked = saved;
      if (enabled !== saved && desktopJob) stop();
      // Never convert an open, browser-only recording to an upload on an
      // auth refresh, or because another tab opted in.
      if (dialog.open) {
        if (formDesktop && !saved) {
          formDesktop = false;
          prepared = undefined;
          transcript.hidden = true;
          status.textContent = "";
        }
        syncFormMode();
      }
      render();
    }

    function startDesktop(active, onPrepared) {
      if (!desktopEnabled()) return;
      const current = owner;
      const controller = new AbortController();
      const check = () => {
        if (!active() || current !== owner || !desktopEnabled()) throw new Error("TASK_OWNER_CHANGED");
      };
      desktopJob = {
        signal: controller.signal,
        abort: () => controller.abort(),
        async post(body, signal) {
          check();
          const response = await window.CloudAuth.postTutorVoice(current, body, signal);
          check();
          return response;
        },
        onPrepared
      };
      return desktopJob;
    }

    function report(desktop, key, variables) {
      if (desktop?.fallback) onStatus(desktop.fallback, { message: t(key, variables) });
      else onStatus(key, variables);
    }

    function render() {
      const voice = selected();
      originalButton.hidden = !voice || Boolean(voice.reference.preset);
      matchControls.hidden = originalButton.hidden;
      if (!matchControls.hidden) {
        matchToggle.checked = voice.reference.matchOriginal !== false;
        const model = previewModels.get(voice.reference);
        lastPreview.hidden = !model;
        lastPreview.textContent = model ? t("speech.lastPreview", { model }) : "";
      }
      tryDesktop.hidden = originalButton.hidden || !canUseDesktop() || desktopToggle.checked;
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
      if (owner === current) return syncDesktop();
      stop();
      engine?.clearVoiceCache?.();
      if (dialog.open) dialog.close();
      owner = current;
      voices = [];
      selectedId = "";
      syncDesktop();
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
      formMatch.disabled = busy;
      submit.disabled = preview.disabled = consent.disabled = sentence.disabled = formToggle.disabled = busy;
      if (!busy) nameInput.disabled = false;
      fileInput.disabled = busy;
      record.disabled = busy && !recording;
      sample.hidden = Boolean(recording) || !sampleUrl;
      sample.inert = busy;
      if (busy && sampleUrl) sample.pause();
    }

    function clearSample() {
      transcript.hidden = true;
      transcriptText.textContent = "";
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
      dropArea.hidden = false;
      record.dataset.recording = "false";
      setFormText(recordLabel, sampleUrl ? "speech.recordAgain" : "speech.startRecording");
      setFormText(recordHint, hint);
      setBusy(false);
    }

    function openForm(useMic = false) {
      stop();
      window.speechSynthesis?.cancel();
      formVersion += 1;
      file = undefined;
      prepared = undefined;
      suggestedName = "";
      nameEdited = false;
      clearSample();
      resetCapture();
      form.reset();
      formMatch.checked = true;
      formDesktop = desktopEnabled();
      syncFormMode();
      fileName.textContent = "";
      nameInput.value = "";
      status.textContent = "";
      dialog.showModal();
      (useMic ? record : fileInput).focus();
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
      if (record.disabled || !dialog.open || recording) return;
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

    function nameError(name, exceptId) {
      if (!name) return "speech.voiceNameRequired";
      return list().some(voice => voice.id !== exceptId && voice.name.toLowerCase() === name.toLowerCase())
        ? "speech.voiceNameTaken" : "";
    }

    async function rename(id, value) {
      const voice = voices.find(item => item.id === id);
      if (!voice || voice.owner !== ownerId()) return "speech.voiceMissing";
      const name = value.trim();
      if (voice.name === name) return "";
      const error = nameError(name, id);
      if (error) return error;
      const updated = { ...voice, name };
      try {
        const changed = await updateVoice(voice, row => { row.name = name; });
        if (!changed) return "speech.voiceMissing";
      } catch {
        return "speech.voiceStorageFailed";
      }
      if (owner !== voice.owner || ownerId() !== voice.owner) return "speech.voiceMissing";
      voices = voices.map(item => item.id === id ? updated : item);
      render();
      onStatus("speech.customRenamed", { name });
      return "";
    }

    function validName(name) {
      const error = nameError(name);
      if (!error) return true;
      status.textContent = t(error);
      nameInput.focus();
      nameInput.select();
      return false;
    }

    async function submitForm(event, audition = false) {
      event.preventDefault();
      if (submit.disabled) return;
      if (!file) {
        status.textContent = t("speech.audioRequired");
        fileInput.focus();
        return;
      }
      if (!consent.checked) {
        status.textContent = t("speech.voiceConsent");
        consent.focus();
        return;
      }
      if (!audition && !validName(nameInput.value.trim())) return;

      const current = owner;
      const version = formVersion;
      const stillOpen = () => version === formVersion && dialog.open && current === ownerId();
      const desktop = formDesktop ? startDesktop(stillOpen, data => {
        if (!stillOpen()) return;
        transcriptText.textContent = data.transcript;
        transcript.hidden = false;
      }) : undefined;
      if (formDesktop && !desktop) {
        status.textContent = t("speech.qwenAuth");
        return;
      }
      if (desktop) desktop.requireDesktop = true;
      const onProgress = (key, variables) => {
        if (!stillOpen()) return;
        const message = t(key, variables);
        status.textContent = desktop?.fallback ? t(desktop.fallback, { message }) : message;
      };
      const sampleFile = file;
      setBusy(true);
      try {
        if (audition) await unlockPlayback();
        if (!stillOpen()) return;
        onProgress("speech.clonePreparing");
        if (!audition) await openDatabase();
        const runtime = await loadEngine();
        if (!stillOpen()) return;
        const reference = prepared || await runtime.createVoice(sampleFile, { desktop, onStatus: onProgress });
        if (!stillOpen()) return;
        prepared = reference;
        reference.matchOriginal = formMatch.checked;
        if (audition) {
          await runtime.speakVoice(reference, sentence.value.trim() || sentence.defaultValue,
            { context, desktop, rate: 1, onStatus: onProgress });
          const model = desktop ? "Qwen3-TTS" : "Pocket TTS";
          if (stillOpen()) previewModels.set(reference, model);
          onProgress("speech.previewReady", { model });
          if (desktop && stillOpen() && document.activeElement !== nameInput) {
            submit.scrollIntoView?.({ block: "nearest" });
          }
          return;
        }
        await restoring;
        if (!stillOpen()) return;
        // The user may type a name while a model downloads or a preview plays.
        const name = nameInput.value.trim();
        if (!validName(name)) return;
        nameInput.disabled = true;
        const voice = {
          id: `custom:${window.crypto.randomUUID()}`, owner: current, name, createdAt: Date.now(), reference: prepared
        };
        await accessVoices("readwrite", (store) => store.put(voice));
        if (owner !== current) return;
        voices = [...voices, voice];
        if (!stillOpen()) { render(); return; }
        select(voice.id);
        dialog.close();
        report(desktop, "speech.customSaved", { name });
      } catch (error) {
        onProgress(messageFor(error));
      } finally {
        if (stillOpen()) setBusy(false);
      }
    }

    function stop() {
      playbackVersion += 1;
      desktopJob?.abort();
      desktopJob = undefined;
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

    async function speak(voice, text, rate, audition = false) {
      const version = ++playbackVersion;
      const current = owner;
      // Snapshot the opt-in at the click, before audio unlock or IndexedDB.
      const requestedDesktop = desktopEnabled();
      const active = () => version === playbackVersion && current === ownerId();
      // The recording may be available before login verification on a reload.
      // Don't replace a saved Qwen preview with Pocket or queue a later upload.
      if (audition && !requestedDesktop && active() && !canUseDesktop() && savedDesktopPreference()
        && (voice ? voice.owner === current && !voice.reference.preset : needsCustomVoice())) {
        return onStatus("speech.qwenPreviewPending");
      }
      let desktop;
      const onProgress = (key, variables) => {
        if (active()) report(desktop, key, variables);
      };
      try {
        await unlockPlayback();
        if (!voice) {
          await restoring;
          voice = selected();
          if (!voice && playbackVersion === version) return onProgress("speech.voiceMissing");
        }
        if (!active()) return;
        const runtime = engine || await loadEngine();
        if (!active()) return;
        if (!voice.reference.preset && voice.owner !== current) return;
        if (!voice.reference.preset && requestedDesktop) {
          desktop = startDesktop(active, async ({ voiceId }) => {
            // Keep the in-memory ID if the browser is out of storage.
            try {
              await updateVoice(voice, row => { row.reference.qwenVoiceId = voiceId; });
            } catch { /* Playback can continue without the persistent cache. */ }
          });
          if (!desktop) return onProgress("speech.qwenAuth");
          desktop.requireDesktop = audition;
        }
        onProgress("speech.cloneGenerating");
        const comparing = audition && !voice.reference.preset;
        await runtime.speakVoice(voice.reference, text,
          { desktop, rate: comparing ? 1 : rate, onStatus: onProgress, context });
        if (comparing) {
          if (!active()) return;
          const model = desktop ? "Qwen3-TTS" : "Pocket TTS";
          previewModels.set(voice.reference, model);
          lastPreview.hidden = false;
          lastPreview.textContent = t("speech.lastPreview", { model });
          onProgress("speech.voiceCompared", { model });
        } else {
          onProgress(desktop && !desktop.fallback ? "speech.qwenDone" : "speech.cloneDone");
        }
      } catch (error) {
        onProgress(messageFor(error));
      }
    }

    function setDesktop(enabled) {
      if (!canUseDesktop()) return syncDesktop();
      stop();
      desktopToggle.checked = enabled;
      try {
        if (desktopToggle.checked) window.localStorage.setItem(desktopKey + owner, "1");
        else window.localStorage.removeItem(desktopKey + owner);
      } catch { /* The preference still works until the page closes. */ }
      render();
    }
    desktopToggle.addEventListener("change", () => setDesktop(desktopToggle.checked));
    matchToggle.addEventListener("change", async () => {
      const voice = selected();
      if (!voice || voice.owner !== ownerId() || voice.reference.preset) return;
      stop();
      const enabled = matchToggle.checked;
      voice.reference.matchOriginal = enabled;
      onStatus("speech.compareAgain");
      try {
        const saved = await updateVoice(voice, row => { row.reference.matchOriginal = enabled; });
        if (!saved && selected() === voice) onStatus("speech.voiceStorageFailed");
      } catch {
        if (selected() === voice) onStatus("speech.voiceStorageFailed");
      }
    });
    formMatch.addEventListener("change", () => {
      if (prepared) status.textContent = t("speech.compareAgain");
    });
    formToggle.addEventListener("change", () => {
      if (!dialog.open || formToggle.disabled || !canUseDesktop()) return syncDesktop();
      formDesktop = formToggle.checked;
      setDesktop(formDesktop);
      prepared = undefined;
      status.textContent = "";
      transcript.hidden = true;
      syncFormMode();
    });
    tryDesktop.addEventListener("click", () => {
      if (!canUseDesktop() || !selected() || selected().reference.preset) return;
      setDesktop(true);
      document.getElementById("preview-voice").click();
    });
    addButton.addEventListener("click", () => openForm());
    nameInput.addEventListener("input", () => { nameEdited = true; });
    nameInput.addEventListener("focus", () => {
      if (!nameEdited && nameInput.value && nameInput.value === suggestedName) nameInput.select();
    });
    originalButton.addEventListener("click", playOriginal);
    recordButton.addEventListener("click", () => openForm(true));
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
    window.addEventListener("pagehide", () => {
      interruptCapture();
      stop();
      engine?.clearVoiceCache?.();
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

    return { list, selected, needsCustomVoice, desktopEnabled, localHint, rename, select, speak, stop };
  }

  window.CustomVoices = { init };
})();
