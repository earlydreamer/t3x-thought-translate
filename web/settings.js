// Settings UI component for t3x-thought-translate.
// Loaded as part of `entries.web` inside `new Function("host", ...)`. Do NOT use import/export.

const { React, h } = host;

function Settings({ ui }) {
  host.useLang();
  const mountedRef = React.useRef(true);
  const pullAbortRef = React.useRef(null);
  const installingRef = React.useRef(false);
  const scanSeqRef = React.useRef(0);
  const slotProbeSeqRef = React.useRef(0);
  const slotDebounceFirstRef = React.useRef(true);
  const userPickedRecRef = React.useRef(false);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      try {
        pullAbortRef.current?.abort();
      } catch {
        // Ignore abort cleanup errors
      }
    };
  }, []);
  const stored = host.storage.use("settings", DEFAULT_SETTINGS);
  const settings = normalizeSettings(stored);
  const [cacheMessage, setCacheMessage] = React.useState("");
  const [clearing, setClearing] = React.useState(false);
  const [selectedRecId, setSelectedRecId] = React.useState(
    () =>
      getDefaultRecommendedModelForTarget(settings.targetLang)?.id ||
      RECOMMENDED_OLLAMA_MODELS[0]?.id ||
      "plamo-3-translate-0.8b-q4",
  );
  const [ollamaPullState, setOllamaPullState] = React.useState({
    busy: false,
    modelId: "",
    percent: null,
    completed: 0,
    total: 0,
    status: "",
    viaBackend: false,
    error: "",
  });
  const [installCopyNotice, setInstallCopyNotice] = React.useState("");
  const [recCopyNotice, setRecCopyNotice] = React.useState("");
  const [bergamotStatus, setBergamotStatus] = React.useState({
    pairKey: resolveBergamotDefaultPair(settings.targetLang).pairKey,
    supported: true,
    installed: false,
    downloading: false,
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    version: "",
    error: "",
  });
  const [bergamotBusy, setBergamotBusy] = React.useState(false);
  const [bergamotPivotModels, setBergamotPivotModels] = React.useState([]);
  const [localScan, setLocalScan] = React.useState({
    loading: false,
    models: [],
    detectedEngines: [],
    diagnostics: [],
    via: "",
    backendUnavailable: false,
    capabilities: { lmStudioDownload: false },
    scanned: false,
  });
  const [slotInfo, setSlotInfo] = React.useState({
    loading: false,
    slots: null,
    source: "none",
    engine: "",
    loadedModel: "",
    reason: "none",
  });
  const [glossaryEditLang, setGlossaryEditLang] = React.useState(
    () => settings.targetLang || "ko",
  );
  const glossaryLangUserPickedRef = React.useRef(false);
  const [glossarySrcInput, setGlossarySrcInput] = React.useState("");
  const [glossaryTgtInput, setGlossaryTgtInput] = React.useState("");
  const [showBuiltinGlossary, setShowBuiltinGlossary] = React.useState(false);
  const [builtinGlossaryFilter, setBuiltinGlossaryFilter] = React.useState("");
  const [glossaryEditorMode, setGlossaryEditorMode] = React.useState("table"); // "table" | "text"
  const [glossarySearch, setGlossarySearch] = React.useState("");
  const [editingGlossaryKey, setEditingGlossaryKey] = React.useState("");
  const [editingGlossarySrc, setEditingGlossarySrc] = React.useState("");
  const [editingGlossaryTgt, setEditingGlossaryTgt] = React.useState("");
  const [glossaryFileState, setGlossaryFileState] = React.useState({
    available: false,
    exists: false,
    filePath: "",
    targetLang: "",
    busy: false,
  });
  const [glossaryNotice, setGlossaryNotice] = React.useState("");
  const glossaryFileInputRef = React.useRef(null);

  React.useEffect(() => {
    if (!glossaryLangUserPickedRef.current && settings.targetLang && settings.targetLang !== glossaryEditLang) {
      setGlossaryEditLang(settings.targetLang);
    }
  }, [settings.targetLang]);

  React.useEffect(() => {
    if (typeof readCustomGlossaryFileClient !== "function") return;
    let active = true;
    const lang = glossaryEditLang || settings.targetLang || "ko";
    readCustomGlossaryFileClient(host, { targetLang: lang, ensureFile: false })
      .then((res) => {
        if (!active || !mountedRef.current || !res) return;
        setGlossaryFileState({
          available: Boolean(res.available),
          exists: Boolean(res.exists),
          filePath: typeof res.filePath === "string" ? res.filePath : "",
          targetLang: lang,
          busy: false,
        });
        if (res.ok && res.exists && typeof res.text === "string" && res.text.trim()) {
          const latest = normalizeSettings(
            host.storage.get("settings", DEFAULT_SETTINGS),
          );
          const currentLangText = getCustomGlossaryTextForLang(latest, lang);
          if (!currentLangText.trim()) {
            const nextMap = { ...latest.glossaryCustomByLang, [lang]: res.text.slice(0, MAX_GLOSSARY_TEXT_CHARS) };
            host.storage.set("settings", {
              ...latest,
              glossaryCustomByLang: nextMap,
              ...(lang === latest.targetLang
                ? { glossaryCustomText: nextMap[lang] }
                : {}),
            });
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [glossaryEditLang]);

  const updateSettings = (patch) => {
    const latest = normalizeSettings(
      host.storage.get("settings", DEFAULT_SETTINGS),
    );
    host.storage.set("settings", { ...latest, ...patch });
  };

  React.useEffect(() => {
    if (userPickedRecRef.current || ollamaPullState.busy) return;
    const def = getDefaultRecommendedModelForTarget(settings.targetLang);
    if (def?.id && def.id !== selectedRecId) {
      setSelectedRecId(def.id);
    }
  }, [settings.targetLang]);

  const runLocalSlotProbe = React.useCallback(async (endpointUrl, model) => {
    const seq = ++slotProbeSeqRef.current;
    const trimmedUrl =
      typeof endpointUrl === "string" ? endpointUrl.trim() : "";
    const trimmedModel = typeof model === "string" ? model.trim() : "";
    if (!trimmedUrl) {
      setSlotInfo({
        loading: false,
        slots: null,
        source: "none",
        engine: "",
        loadedModel: "",
        reason: "none",
      });
      return null;
    }
    setSlotInfo((prev) => ({ ...prev, loading: true }));
    try {
      const res =
        typeof translationClient?.probeLocalServerSlots === "function"
          ? await translationClient.probeLocalServerSlots(
              trimmedUrl,
              trimmedModel,
              { forceRefresh: true },
            )
          : await detectLocalServerSlots(host, trimmedUrl, trimmedModel);
      if (!mountedRef.current || seq !== slotProbeSeqRef.current) return null;
      const nextInfo = {
        loading: false,
        slots: parsePositiveSlotCount(res?.slots),
        source: res?.source || "unsupported",
        engine: res?.engine || "",
        loadedModel: res?.loadedModel || "",
        reason: res?.reason || "server-not-reported",
      };
      setSlotInfo(nextInfo);
      translationClient.primeLocalSlotInfo?.(trimmedUrl, trimmedModel, res);
      return nextInfo;
    } catch {
      if (!mountedRef.current || seq !== slotProbeSeqRef.current) return null;
      setSlotInfo({
        loading: false,
        slots: null,
        source: "unsupported",
        engine: "",
        loadedModel: "",
        reason: "server-not-reported",
      });
      return null;
    }
  }, []);

  const runLocalModelScan = async (customEndpoint = settings.endpointUrl) => {
    translationClient.clearDirectStreamBlock?.();
    const seq = ++scanSeqRef.current;
    setLocalScan((prev) => ({ ...prev, loading: true }));
    try {
      const res = await detectLocalModels(host, customEndpoint);
      if (!mountedRef.current || seq !== scanSeqRef.current) return null;
      setLocalScan({
        loading: false,
        models: res.models || [],
        detectedEngines: res.detectedEngines || [],
        diagnostics: res.diagnostics || [],
        via: res.via || "",
        backendUnavailable: Boolean(res.backendUnavailable),
        capabilities:
          res.capabilities && typeof res.capabilities === "object"
            ? { lmStudioDownload: Boolean(res.capabilities.lmStudioDownload) }
            : { lmStudioDownload: false },
        scanned: true,
      });
      const latest = normalizeSettings(
        host.storage.get("settings", DEFAULT_SETTINGS),
      );
      if (latest.endpointUrl) {
        runLocalSlotProbe(latest.endpointUrl, latest.model);
      }
      return res;
    } catch {
      if (!mountedRef.current || seq !== scanSeqRef.current) return null;
      setLocalScan({
        loading: false,
        models: [],
        detectedEngines: [],
        diagnostics: [],
        via: "",
        backendUnavailable: false,
        capabilities: { lmStudioDownload: false },
        scanned: true,
      });
      return null;
    }
  };

  const usesLocalLlm =
    settings.engine === "openai-compatible" ||
    settings.fallbackEngine === "openai-compatible";

  const usesBergamot =
    settings.engine === "bergamot" || settings.fallbackEngine === "bergamot";

  const refreshBergamotStatus = React.useCallback(async () => {
    const mgr = translationClient.getBergamotManager?.();
    if (!mgr) return;
    try {
      const [st, pivots] = await Promise.all([
        mgr.getModelStatus(settings.targetLang),
        typeof mgr.getInstalledPivotModels === "function"
          ? mgr.getInstalledPivotModels()
          : Promise.resolve([]),
      ]);
      if (!mountedRef.current) return;
      setBergamotStatus(st);
      setBergamotPivotModels(pivots || []);
    } catch {
      // Ignore cache probe failure
    }
  }, [settings.targetLang]);

  React.useEffect(() => {
    if (!usesBergamot) return;
    const mgr = translationClient.getBergamotManager?.();
    if (!mgr) return;
    let active = true;
    Promise.all([
      mgr.getModelStatus(settings.targetLang),
      typeof mgr.getInstalledPivotModels === "function"
        ? mgr.getInstalledPivotModels()
        : Promise.resolve([]),
    ])
      .then(([st, pivots]) => {
        if (active) {
          setBergamotStatus(st);
          setBergamotPivotModels(pivots || []);
        }
      })
      .catch(() => {});
    const targetPairKey = resolveBergamotDefaultPair(settings.targetLang).pairKey;
    const unsub = mgr.subscribe((pairKey, st) => {
      if (!active) return;
      if (pairKey === targetPairKey) {
        setBergamotStatus((prev) => ({
          pairKey,
          supported: prev.supported,
          installed: st.phase === "ready",
          downloading: st.phase === "downloading",
          percent: st.percent || 0,
          downloadedBytes: st.downloadedBytes || 0,
          totalBytes: st.totalBytes || 0,
          version: st.version || "",
          error: st.error || "",
        }));
      }
      if (pairKey.endsWith("->en") && (st.phase === "ready" || st.phase === "idle")) {
        mgr.getInstalledPivotModels?.().then((pivots) => {
          if (active) setBergamotPivotModels(pivots || []);
        }).catch(() => {});
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, [usesBergamot, settings.targetLang]);

  const handleDownloadBergamot = async () => {
    const mgr = translationClient.getBergamotManager?.();
    if (!mgr) return;
    setBergamotBusy(true);
    try {
      await mgr.downloadModelForTarget(settings.targetLang);
      if (mountedRef.current) await refreshBergamotStatus();
    } catch (error) {
      if (!mountedRef.current) return;
      setBergamotStatus((prev) => ({
        ...prev,
        downloading: false,
        error: String(error?.message ?? error),
      }));
    } finally {
      if (mountedRef.current) setBergamotBusy(false);
    }
  };

  const handleRemoveBergamot = async () => {
    const mgr = translationClient.getBergamotManager?.();
    if (!mgr) return;
    setBergamotBusy(true);
    try {
      await mgr.removeModelForTarget(settings.targetLang);
      if (mountedRef.current) await refreshBergamotStatus();
    } finally {
      if (mountedRef.current) setBergamotBusy(false);
    }
  };

  const handleRemovePivotModels = async () => {
    const mgr = translationClient.getBergamotManager?.();
    if (!mgr || typeof mgr.removeModelPair !== "function") return;
    setBergamotBusy(true);
    try {
      const targetPairKey = resolveBergamotDefaultPair(settings.targetLang).pairKey;
      for (const item of bergamotPivotModels) {
        if (item?.pairKey && item.pairKey !== targetPairKey) {
          await mgr.removeModelPair(item.pairKey);
        }
      }
      if (mountedRef.current) await refreshBergamotStatus();
    } finally {
      if (mountedRef.current) setBergamotBusy(false);
    }
  };

  React.useEffect(() => {
    if (!usesLocalLlm) return;
    let active = true;
    const seq = ++scanSeqRef.current;
    setLocalScan((prev) => ({ ...prev, loading: true }));
    detectLocalModels(host, settings.endpointUrl)
      .then((res) => {
        if (!active || seq !== scanSeqRef.current) return;
        setLocalScan({
          loading: false,
          models: res.models || [],
          detectedEngines: res.detectedEngines || [],
          diagnostics: res.diagnostics || [],
          via: res.via || "",
          backendUnavailable: Boolean(res.backendUnavailable),
          capabilities:
            res.capabilities && typeof res.capabilities === "object"
              ? { lmStudioDownload: Boolean(res.capabilities.lmStudioDownload) }
              : { lmStudioDownload: false },
          scanned: true,
        });
      })
      .catch(() => {
        if (!active || seq !== scanSeqRef.current) return;
        setLocalScan({
          loading: false,
          models: [],
          detectedEngines: [],
          diagnostics: [],
          via: "",
          backendUnavailable: false,
          capabilities: { lmStudioDownload: false },
          scanned: true,
        });
      });
    return () => {
      active = false;
    };
  }, [usesLocalLlm]);

  React.useEffect(() => {
    if (!usesLocalLlm) {
      slotDebounceFirstRef.current = true;
      return;
    }
    if (slotDebounceFirstRef.current) {
      slotDebounceFirstRef.current = false;
      runLocalSlotProbe(settings.endpointUrl, settings.model);
      return;
    }
    const timer = setTimeout(() => {
      runLocalSlotProbe(settings.endpointUrl, settings.model);
    }, 300);
    return () => clearTimeout(timer);
  }, [usesLocalLlm, settings.endpointUrl, settings.model]);

  const handleClearCache = async () => {
    setClearing(true);
    setCacheMessage("");
    try {
      translationClient.clearMemoryCache();
      let serverCleared = 0;
      let serverSkipped = false;
      if (host.server?.call) {
        try {
          const res = await host.server.call("clearCache");
          serverCleared = res?.cleared ?? 0;
        } catch (err) {
          if (isServerUnavailableError(err)) {
            serverSkipped = true;
          } else {
            throw err;
          }
        }
      }
      if (!mountedRef.current) return;
      setCacheMessage(
        serverSkipped
          ? uiLabel(
              "메모리 번역 캐시를 비웠습니다.",
              "Cleared in-memory translation cache.",
              settings,
            )
          : uiLabel(
              `캐시를 비웠습니다 (서버 ${serverCleared}건 정리).`,
              `Cleared translation cache (${serverCleared} server entries).`,
              settings,
            ),
      );
    } catch (error) {
      if (!mountedRef.current) return;
      setCacheMessage(String(error?.message ?? error));
    } finally {
      if (mountedRef.current) setClearing(false);
    }
  };

  const currentLangItem =
    TARGET_LANGS.find((l) => l.id === settings.targetLang) || TARGET_LANGS[0];
  const engineLabel =
    ENGINE_LABELS[settings.engine] || ENGINE_LABELS.mymemory;
  const fallbackLabel =
    FALLBACK_ENGINE_LABELS[settings.fallbackEngine] ||
    FALLBACK_ENGINE_LABELS.none;
  const fallbackOptions = Object.entries(FALLBACK_ENGINE_LABELS).filter(
    ([id]) => id === "none" || id !== settings.engine,
  );
  let normalizedEndpoint = settings.endpointUrl;
  if (normalizedEndpoint) {
    try {
      normalizedEndpoint = resolveOpenAiChatUrl(normalizedEndpoint);
    } catch {
      // Keep raw value if incomplete while user is typing
    }
  }
  const selectedLocalKey =
    normalizedEndpoint && settings.model
      ? `${normalizedEndpoint}::${settings.model}`
      : "";
  const matchedLocalModel = localScan.models.find(
    (m) => `${m.endpointUrl}::${m.model}` === selectedLocalKey,
  );
  const ollamaInstallInfo = getOllamaInstallInfo();
  const selectedRecSpec =
    getRecommendedOllamaModel(selectedRecId) || RECOMMENDED_OLLAMA_MODELS[0];
  const selectedRecLabel = RECOMMENDED_OLLAMA_LABELS[selectedRecSpec.id] || {
    ko: selectedRecSpec.name,
    en: selectedRecSpec.name,
  };
  const ollamaDetected = localScan.detectedEngines.includes("Ollama");
  const lmStudioDetected = localScan.detectedEngines.includes("LM Studio");
  const ollamaCorsBlocked = localScan.diagnostics.some(
    (d) => d && d.engine === "Ollama" && d.code === "http-403",
  );
  const lmStudioCorsBlocked = localScan.diagnostics.some(
    (d) => d && d.engine === "LM Studio" && d.code === "http-403",
  );
  const lmStudioDownloadSupported = Boolean(
    localScan.capabilities?.lmStudioDownload,
  );
  const canAutoDownloadLmStudio =
    lmStudioDownloadSupported &&
    !(lmStudioCorsBlocked && localScan.backendUnavailable);
  const isLmStudioConfigured =
    lmStudioDetected &&
    normalizedEndpoint.toLowerCase() === LOCAL_LM_STUDIO_CHAT_URL.toLowerCase();
  const recommendedMode = isLmStudioConfigured
    ? "lmstudio"
    : ollamaDetected
      ? "ollama"
      : lmStudioDetected
        ? "lmstudio"
        : ollamaCorsBlocked
          ? "ollama"
          : "preview";
  const showOllamaInstallGuide =
    usesLocalLlm &&
    localScan.scanned &&
    !localScan.loading &&
    localScan.detectedEngines.length === 0 &&
    !ollamaCorsBlocked;
  const showRecommendedLocal =
    usesLocalLlm &&
    ((localScan.scanned && !localScan.loading) ||
      ollamaDetected ||
      lmStudioDetected ||
      ollamaCorsBlocked);
  const recOllamaEntry = localScan.models.find(
    (m) =>
      (m.engine === "Ollama" || m.endpointUrl === LOCAL_OLLAMA_CHAT_URL) &&
      m.model.toLowerCase() === selectedRecSpec.ollamaModel.toLowerCase(),
  );
  const recLmStudioEntry = localScan.models.find(
    (m) =>
      (m.engine === "LM Studio" || m.endpointUrl === LOCAL_LM_STUDIO_CHAT_URL) &&
      matchesRecommendedLmStudioModel(
        selectedRecSpec,
        m.model,
        m.quantization || "",
      ),
  );
  const recInstalledEntry =
    recommendedMode === "lmstudio"
      ? recLmStudioEntry || null
      : recommendedMode === "ollama"
        ? recOllamaEntry || null
        : recOllamaEntry || recLmStudioEntry || null;
  const recCurrentlyActive =
    Boolean(recInstalledEntry) &&
    normalizedEndpoint.toLowerCase() ===
      String(recInstalledEntry.endpointUrl || "").toLowerCase() &&
    settings.model.trim().toLowerCase() ===
      String(recInstalledEntry.model || "").trim().toLowerCase();
  const slotOptionSet = new Set([1, 2, 3, 4, 6, 8]);
  slotOptionSet.add(settings.localLlmConcurrency);
  if (slotInfo.slots >= 1) slotOptionSet.add(slotInfo.slots);
  const slotOptionValues = [...slotOptionSet]
    .filter(
      (n) => n >= MIN_LOCAL_LLM_CONCURRENCY && n <= MAX_LOCAL_LLM_CONCURRENCY,
    )
    .sort((a, b) => a - b);

  const copyCommandWithNotice = async (cmd, setNotice) => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(cmd);
        if (mountedRef.current) {
          setNotice(uiLabel("복사됨", "Copied", settings));
        }
        return;
      }
    } catch {
      // Fall through to manual copy notice
    }
    if (mountedRef.current) {
      setNotice(
        uiLabel(
          "클립보드를 사용할 수 없어 위 명령을 직접 복사해 주세요.",
          "Clipboard unavailable; copy the command shown above.",
          settings,
        ),
      );
    }
  };

  const handleOpenOllamaDownload = () => {
    try {
      if (typeof window !== "undefined" && typeof window.open === "function") {
        window.open(ollamaInstallInfo.downloadUrl, "_blank", "noopener,noreferrer");
      }
    } catch {
      // Ignore popup errors
    }
  };

  const runRecommendedInstall = async ({
    spec,
    invoke,
    abortCode,
    onCompleted,
  }) => {
    if (installingRef.current || ollamaPullState.busy) return;
    installingRef.current = true;
    const controller =
      typeof AbortController === "function" ? new AbortController() : null;
    pullAbortRef.current = controller;
    setRecCopyNotice("");
    setOllamaPullState({
      busy: true,
      modelId: spec.id,
      percent: 0,
      completed: 0,
      total: spec.sizeBytes,
      status: "starting",
      viaBackend: false,
      error: "",
    });
    try {
      const res = await invoke({
        spec,
        signal: controller?.signal || null,
        onProgress: (p) => {
          if (!mountedRef.current) return;
          setOllamaPullState((prev) => ({
            ...prev,
            busy: true,
            percent: p.percent,
            completed: p.completed || 0,
            total: p.total || spec.sizeBytes,
            status: p.status || "",
            viaBackend: p.via === "server" || p.status === "backend-pulling",
          }));
        },
      });
      if (!mountedRef.current) return;
      setOllamaPullState({
        busy: true,
        modelId: spec.id,
        percent: 100,
        completed: spec.sizeBytes,
        total: spec.sizeBytes,
        status: "verifying",
        viaBackend: false,
        error: "",
      });
      await onCompleted(res, spec);
      if (!mountedRef.current) return;
      setOllamaPullState({
        busy: false,
        modelId: "",
        percent: 100,
        completed: spec.sizeBytes,
        total: spec.sizeBytes,
        status: "success",
        viaBackend: false,
        error: "",
      });
    } catch (error) {
      if (!mountedRef.current) return;
      if (error?.code === abortCode) {
        setOllamaPullState({
          busy: false,
          modelId: "",
          percent: null,
          completed: 0,
          total: 0,
          status: "",
          viaBackend: false,
          error: "",
        });
      } else {
        setOllamaPullState({
          busy: false,
          modelId: spec.id,
          percent: null,
          completed: 0,
          total: 0,
          status: "",
          viaBackend: false,
          error: formatTranslationError(error, settings),
        });
      }
    } finally {
      installingRef.current = false;
      if (pullAbortRef.current === controller) {
        pullAbortRef.current = null;
      }
    }
  };

  const handlePullRecommendedOllama = () =>
    runRecommendedInstall({
      spec: selectedRecSpec,
      abortCode: "ERR_OLLAMA_ABORTED",
      invoke: ({ spec, signal, onProgress }) =>
        pullRecommendedOllamaModel(host, spec.id, { signal, onProgress }),
      onCompleted: async (res, spec) => {
        updateSettings({
          endpointUrl: res.endpointUrl || LOCAL_OLLAMA_CHAT_URL,
          model: res.model || spec.ollamaModel,
        });
        await runLocalModelScan(res.endpointUrl || settings.endpointUrl);
      },
    });

  const handleDownloadRecommendedLmStudio = () =>
    runRecommendedInstall({
      spec: selectedRecSpec,
      abortCode: "ERR_LMSTUDIO_ABORTED",
      invoke: ({ spec, signal, onProgress }) =>
        downloadRecommendedLmStudioModel(host, spec.id, { signal, onProgress }),
      onCompleted: async (res, spec) => {
        const findHit = (scanRes) =>
          (scanRes?.models || []).find(
            (m) =>
              (m.engine === "LM Studio" ||
                m.endpointUrl === LOCAL_LM_STUDIO_CHAT_URL) &&
              matchesRecommendedLmStudioModel(
                spec,
                m.model,
                m.quantization || "",
              ),
          );
        let scanRes = await runLocalModelScan(LOCAL_LM_STUDIO_CHAT_URL);
        if (!mountedRef.current) return;
        let hit = findHit(scanRes);
        if (!hit) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          if (!mountedRef.current) return;
          scanRes = await runLocalModelScan(LOCAL_LM_STUDIO_CHAT_URL);
          if (!mountedRef.current) return;
          hit = findHit(scanRes);
        }
        if (hit?.model) {
          updateSettings({
            endpointUrl:
              hit.endpointUrl || res?.endpointUrl || LOCAL_LM_STUDIO_CHAT_URL,
            model: hit.model,
          });
        } else {
          updateSettings({
            endpointUrl: res?.endpointUrl || LOCAL_LM_STUDIO_CHAT_URL,
          });
          setRecCopyNotice(
            uiLabel(
              "다운로드 완료 — '다시 감지' 후 모델을 선택해 주세요.",
              "Downloaded — click Refresh to select the model.",
              settings,
            ),
          );
        }
      },
    });

  const handleCancelOllamaPull = () => {
    try {
      pullAbortRef.current?.abort();
    } catch {
      // Ignore abort errors
    }
  };

  const handleDeleteRecommendedOllama = async () => {
    if (installingRef.current || ollamaPullState.busy) return;
    installingRef.current = true;
    const spec = selectedRecSpec;
    setRecCopyNotice("");
    setOllamaPullState({
      busy: true,
      modelId: spec.id,
      percent: null,
      completed: 0,
      total: 0,
      status: "deleting",
      viaBackend: true,
      error: "",
    });
    try {
      await deleteRecommendedOllamaModel(host, spec.id);
      if (!mountedRef.current) return;
      if (
        settings.model.trim().toLowerCase() === spec.ollamaModel.toLowerCase()
      ) {
        updateSettings({ model: "" });
      }
      setOllamaPullState({
        busy: false,
        modelId: "",
        percent: null,
        completed: 0,
        total: 0,
        status: "",
        viaBackend: false,
        error: "",
      });
      await runLocalModelScan(settings.endpointUrl);
    } catch (error) {
      if (!mountedRef.current) return;
      setOllamaPullState({
        busy: false,
        modelId: spec.id,
        percent: null,
        completed: 0,
        total: 0,
        status: "",
        viaBackend: false,
        error: formatTranslationError(error, settings),
      });
    } finally {
      installingRef.current = false;
    }
  };
  const displayLabel =
    DISPLAY_MODES[settings.displayMode] || DISPLAY_MODES.replace;
  const uiLangLabel = UI_LANGS[settings.uiLang] || UI_LANGS.auto;

  const recommendedTitle =
    recommendedMode === "ollama"
      ? uiLabel(
          "추천 경량 번역 모델 (Ollama)",
          "Recommended Lightweight Models (Ollama)",
          settings,
        )
      : recommendedMode === "lmstudio"
        ? uiLabel(
            "추천 경량 번역 모델 (LM Studio)",
            "Recommended Lightweight Models (LM Studio)",
            settings,
          )
        : uiLabel(
            "추천 경량 번역 모델",
            "Recommended Lightweight Models",
            settings,
          );

  const renderRecommendedActionButtons = () => {
    if (recInstalledEntry) {
      return [
        h(
          ui.Button,
          {
            key: "use",
            size: "xs",
            variant: "outline",
            disabled: recCurrentlyActive || ollamaPullState.busy,
            onClick: () =>
              updateSettings({
                endpointUrl: recInstalledEntry.endpointUrl,
                model: recInstalledEntry.model,
              }),
          },
          recCurrentlyActive
            ? uiLabel("사용 중", "Active", settings)
            : uiLabel("이 모델 사용", "Use model", settings),
        ),
        recInstalledEntry.engine === "Ollama"
          ? h(
              ui.Button,
              {
                key: "delete",
                size: "xs",
                variant: "outline",
                disabled: ollamaPullState.busy,
                onClick: handleDeleteRecommendedOllama,
              },
              uiLabel("모델 삭제", "Remove model", settings),
            )
          : null,
      ];
    }

    const isBusyHere =
      ollamaPullState.busy && ollamaPullState.modelId === selectedRecSpec.id;
    if (isBusyHere) {
      return [
        h(
          ui.Button,
          {
            key: "cancel",
            size: "xs",
            variant: "outline",
            disabled:
              recommendedMode === "ollama" && ollamaPullState.viaBackend,
            onClick: handleCancelOllamaPull,
          },
          uiLabel("취소", "Cancel", settings),
        ),
      ];
    }

    if (recommendedMode === "ollama") {
      return [
        !(ollamaCorsBlocked && localScan.backendUnavailable)
          ? h(
              ui.Button,
              {
                key: "pull-ollama",
                size: "xs",
                variant: "outline",
                disabled: ollamaPullState.busy,
                onClick: handlePullRecommendedOllama,
              },
              uiLabel("내려받고 사용", "Pull & use", settings),
            )
          : null,
        h(
          ui.Button,
          {
            key: "copy-ollama",
            size: "xs",
            variant: "outline",
            onClick: () =>
              copyCommandWithNotice(
                `ollama pull ${selectedRecSpec.ollamaModel}`,
                setRecCopyNotice,
              ),
          },
          uiLabel("명령 복사", "Copy cmd", settings),
        ),
      ];
    }

    if (recommendedMode === "lmstudio") {
      return [
        canAutoDownloadLmStudio
          ? h(
              ui.Button,
              {
                key: "dl-lms",
                size: "xs",
                variant: "outline",
                disabled: ollamaPullState.busy,
                onClick: handleDownloadRecommendedLmStudio,
              },
              uiLabel("내려받고 사용", "Download & use", settings),
            )
          : null,
        h(
          ui.Button,
          {
            key: "copy-lms",
            size: "xs",
            variant: "outline",
            onClick: () =>
              copyCommandWithNotice(
                `lms get ${selectedRecSpec.lmStudioCliModel}`,
                setRecCopyNotice,
              ),
          },
          uiLabel("명령 복사", "Copy cmd", settings),
        ),
      ];
    }

    return [
      h(
        ui.Button,
        {
          key: "copy-ollama-preview",
          size: "xs",
          variant: "outline",
          onClick: () =>
            copyCommandWithNotice(
              `ollama pull ${selectedRecSpec.ollamaModel}`,
              setRecCopyNotice,
            ),
        },
        uiLabel("Ollama 명령 복사", "Copy Ollama cmd", settings),
      ),
      h(
        ui.Button,
        {
          key: "copy-lms-preview",
          size: "xs",
          variant: "outline",
          onClick: () =>
            copyCommandWithNotice(
              `lms get ${selectedRecSpec.lmStudioCliModel}`,
              setRecCopyNotice,
            ),
        },
        uiLabel("LM Studio 명령 복사", "Copy LM Studio cmd", settings),
      ),
    ];
  };

  return h(
    React.Fragment,
    null,
    h(
      ui.Section,
      { title: uiLabel("기본 동작", "Behavior", settings) },
      h(ui.Row, {
        title: uiLabel("플러그인 UI 언어", "Plugin UI language", settings),
        description: uiLabel(
          "버블 버튼과 이 설정 화면의 표시 언어를 선택합니다.",
          "Display language for the bubble button and this settings panel.",
          settings,
        ),
        control: h(
          ui.Select,
          {
            value: settings.uiLang,
            onValueChange: (v) => {
              if (v && VALID_UI_LANGS.has(v)) {
                updateSettings({ uiLang: v });
              }
            },
          },
          h(
            ui.SelectTrigger,
            { size: "sm", className: "w-full sm:w-60" },
            h(
              ui.SelectValue,
              null,
              uiLabel(uiLangLabel.ko, uiLangLabel.en, settings),
            ),
          ),
          h(
            ui.SelectPopup,
            { align: "end", alignItemWithTrigger: false },
            Object.entries(UI_LANGS).map(([id, text]) =>
              h(
                ui.SelectItem,
                { key: id, value: id },
                uiLabel(text.ko, text.en, settings),
              ),
            ),
          ),
        ),
      }),
      h(ui.Row, {
        title: uiLabel("자동 번역", "Auto translate", settings),
        description: uiLabel(
          "끄면 Thought 버블 끝의 버튼을 눌렀을 때만 번역합니다. 켜면 펼쳐진 버블이 끝날 때 자동으로 번역합니다.",
          "When off, translates only when clicking the button on a Thought bubble. When on, translates settled expanded bubbles automatically.",
          settings,
        ),
        control: h(ui.Switch, {
          checked: settings.autoTranslate,
          onCheckedChange: (checked) =>
            updateSettings({ autoTranslate: Boolean(checked) }),
          "aria-label": uiLabel("자동 번역", "Auto translate", settings),
        }),
      }),
      h(ui.Row, {
        title: uiLabel(
          "실시간 스트리밍 번역 (실험적)",
          "Streaming translation (Experimental)",
          settings,
        ),
        description: uiLabel(
          "추론(Thinking)이 진행되는 동안 완성된 문장·문단 단위로 증분 번역합니다. 수동 모드에서는 진행 중 버블의 번역 버튼을 누르면 추적하며, 자동 번역과 함께 켜면 진행 중 버블을 자동 추적합니다. (API 호출량이 늘어날 수 있습니다.)",
          "Incrementally translates completed sentences and paragraphs while Thinking is in progress. Click Translate on a streaming bubble in manual mode, or combine with Auto translate to follow active bubbles automatically. (May use more API calls.)",
          settings,
        ),
        control: h(ui.Switch, {
          checked: settings.streamTranslate,
          onCheckedChange: (checked) =>
            updateSettings({ streamTranslate: Boolean(checked) }),
          "aria-label": uiLabel(
            "실시간 스트리밍 번역 (실험적)",
            "Streaming translation (Experimental)",
            settings,
          ),
        }),
      }),
      h(ui.Row, {
        title: uiLabel(
          "접힌 버블 1줄 요약 번역",
          "Translate collapsed bubble summaries",
          settings,
        ),
        description: uiLabel(
          "접혀 있는 Thought 버블을 펼치지 않아도 헤더의 1줄 요약을 화면에 보이는 항목부터 번역합니다.",
          "Translates the 1-line summary shown on collapsed Thought bubble headers (visible viewport first) without expanding them.",
          settings,
        ),
        control: h(ui.Switch, {
          checked: settings.translateCollapsedSummary,
          onCheckedChange: (checked) =>
            updateSettings({ translateCollapsedSummary: Boolean(checked) }),
          "aria-label": uiLabel(
            "접힌 버블 1줄 요약 번역",
            "Translate collapsed bubble summaries",
            settings,
          ),
        }),
      }),
      h(ui.Row, {
        title: uiLabel(
          "새 추론 버블 자동 펼치기 (실험적)",
          "Auto-expand new reasoning bubbles (Experimental)",
          settings,
        ),
        description: uiLabel(
          "새로 생성되는 Thinking / Thought 버블을 기본으로 펼칩니다. 과거 대화 버블은 건드리지 않아 스크롤 폭주를 방지하며, 직접 접은 버블은 다시 펼치지 않습니다.",
          "Automatically expands newly created Thinking / Thought bubbles. Existing history rows are left collapsed to avoid scroll jumps, and manually collapsed bubbles stay collapsed.",
          settings,
        ),
        control: h(ui.Switch, {
          checked: settings.autoExpandReasoning,
          onCheckedChange: (checked) =>
            updateSettings({ autoExpandReasoning: Boolean(checked) }),
          "aria-label": uiLabel(
            "새 추론 버블 자동 펼치기 (실험적)",
            "Auto-expand new reasoning bubbles (Experimental)",
            settings,
          ),
        }),
      }),
      h(ui.Row, {
        title: uiLabel("표시 방식", "Display mode", settings),
        description: uiLabel(
          "번역 결과를 원문 대신 보여줄지, 원문 아래에 함께 붙일지 선택합니다.",
          "Choose whether translations replace the original block or appear below it.",
          settings,
        ),
        control: h(
          ui.Select,
          {
            value: settings.displayMode,
            onValueChange: (v) => {
              if (v && VALID_DISPLAY_MODES.has(v)) {
                updateSettings({ displayMode: v });
              }
            },
          },
          h(
            ui.SelectTrigger,
            { size: "sm", className: "w-full sm:w-60" },
            h(
              ui.SelectValue,
              null,
              uiLabel(displayLabel.ko, displayLabel.en, settings),
            ),
          ),
          h(
            ui.SelectPopup,
            { align: "end", alignItemWithTrigger: false },
            Object.entries(DISPLAY_MODES).map(([id, text]) =>
              h(
                ui.SelectItem,
                { key: id, value: id },
                uiLabel(text.ko, text.en, settings),
              ),
            ),
          ),
        ),
      }),
      h(ui.Row, {
        title: uiLabel("목표 언어", "Target language", settings),
        description: uiLabel(
          "Thought 버블을 번역할 대상 언어입니다.",
          "Target language for translated Thought bubbles.",
          settings,
        ),
        control: h(
          ui.Select,
          {
            value: settings.targetLang,
            onValueChange: (v) => {
              if (v) updateSettings({ targetLang: v });
            },
          },
          h(
            ui.SelectTrigger,
            { size: "sm", className: "w-full sm:w-60" },
            h(
              ui.SelectValue,
              null,
              currentLangItem.label,
            ),
          ),
          h(
            ui.SelectPopup,
            { align: "end", alignItemWithTrigger: false },
            TARGET_LANGS.map((item) =>
              h(
                ui.SelectItem,
                { key: item.id, value: item.id },
                item.label,
              ),
            ),
          ),
        ),
      }),
      h(ui.Row, {
        title: uiLabel(
          "이미 목표 언어면 자동 번역 건너뛰기",
          "Skip auto-translation when already in target language",
          settings,
        ),
        description: uiLabel(
          "한국어 등 목표 언어로 작성된 추론은 불필요하게 재번역하지 않습니다.",
          "Avoids redundant translation requests if reasoning is already in the target language.",
          settings,
        ),
        control: h(ui.Switch, {
          checked: settings.skipAlreadyTarget,
          onCheckedChange: (checked) =>
            updateSettings({ skipAlreadyTarget: Boolean(checked) }),
          "aria-label": uiLabel(
            "이미 목표 언어면 자동 번역 건너뛰기",
            "Skip auto-translation when already in target language",
            settings,
          ),
        }),
      }),
    ),

    h(
      ui.Section,
      { title: uiLabel("번역 엔진", "Translation engine", settings) },
      h(ui.Row, {
        title: uiLabel("기본 엔진", "Engine", settings),
        description: uiLabel(
          "MyMemory는 설정 없이 바로 동작합니다(원문이 외부 API로 전송). 오프라인 로컬 번역기(Firefox Bergamot)나 로컬 LLM을 선택하면 원문을 외부로 보내지 않고 번역합니다.",
          "MyMemory works out of the box (sends thought text externally). Choose Offline Local NMT (Firefox Bergamot) or Local LLM to keep translations fully local.",
          settings,
        ),
        control: h(
          ui.Select,
          {
            value: settings.engine,
            onValueChange: (v) => {
              if (v && VALID_ENGINES.has(v)) updateSettings({ engine: v });
            },
          },
          h(
            ui.SelectTrigger,
            { size: "sm", className: "w-full sm:w-72" },
            h(
              ui.SelectValue,
              null,
              uiLabel(engineLabel.ko, engineLabel.en, settings),
            ),
          ),
          h(
            ui.SelectPopup,
            { align: "end", alignItemWithTrigger: false },
            Object.entries(ENGINE_LABELS).map(([id, text]) =>
              h(
                ui.SelectItem,
                { key: id, value: id },
                uiLabel(text.ko, text.en, settings),
              ),
            ),
          ),
        ),
      }),
      h(ui.Row, {
        title: uiLabel("폴백 엔진", "Fallback engine", settings),
        description: uiLabel(
          "기본 엔진이 연결 실패·CORS 차단·한도 초과 등으로 실패했을 때만 시도할 예비 엔진을 선택합니다. 기본값(사용 안 함)에서는 로컬 원문이 외부로 자동 전송되지 않습니다.",
          "Optional backup engine tried only when the primary engine fails (offline, CORS, quota, etc.). Disabled by default so local thought text is never sent externally without consent.",
          settings,
        ),
        control: h(
          ui.Select,
          {
            value: settings.fallbackEngine,
            onValueChange: (v) => {
              if (v && VALID_FALLBACK_ENGINES.has(v)) {
                updateSettings({
                  fallbackEngine: v === settings.engine ? "none" : v,
                });
              }
            },
          },
          h(
            ui.SelectTrigger,
            { size: "sm", className: "w-full sm:w-72" },
            h(
              ui.SelectValue,
              null,
              uiLabel(fallbackLabel.ko, fallbackLabel.en, settings),
            ),
          ),
          h(
            ui.SelectPopup,
            { align: "end", alignItemWithTrigger: false },
            fallbackOptions.map(([id, text]) =>
              h(
                ui.SelectItem,
                { key: id, value: id },
                uiLabel(text.ko, text.en, settings),
              ),
            ),
          ),
        ),
      }),
      usesBergamot
        ? h(ui.Row, {
            title: uiLabel(
              "오프라인 모델 (Firefox Bergamot)",
              "Offline model (Firefox Bergamot)",
              settings,
            ),
            description: formatBergamotDescription(
              bergamotStatus,
              settings,
              bergamotPivotModels,
            ),
            control: h(
              "div",
              { className: "flex items-center gap-2" },
              bergamotPivotModels.some(
                (m) => m?.pairKey && m.pairKey !== bergamotStatus.pairKey,
              )
                ? h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      disabled: bergamotBusy || bergamotStatus.downloading,
                      onClick: handleRemovePivotModels,
                    },
                    uiLabel("중역 캐시 삭제", "Clear pivot models", settings),
                  )
                : null,
              bergamotStatus.installed
                ? h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      disabled: bergamotBusy || bergamotStatus.downloading,
                      onClick: handleRemoveBergamot,
                    },
                    uiLabel("모델 삭제", "Remove model", settings),
                  )
                : h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      disabled:
                        bergamotBusy ||
                        bergamotStatus.downloading ||
                        bergamotStatus.supported === false,
                      onClick: handleDownloadBergamot,
                    },
                    bergamotStatus.supported === false
                      ? uiLabel("미지원 언어", "Unsupported", settings)
                      : bergamotStatus.downloading
                        ? uiLabel(
                            `받는 중 ${bergamotStatus.percent ?? 0}%…`,
                            `Downloading ${bergamotStatus.percent ?? 0}%…`,
                            settings,
                          )
                        : uiLabel("모델 내려받기", "Download model", settings),
                  ),
            ),
          })
        : null,
      usesLocalLlm
        ? h(ui.Row, {
            title: uiLabel("감지된 로컬 모델", "Detected local models", settings),
            description: formatLocalScanDescription(localScan, settings),
            control: h(
              "div",
              { className: "flex items-center gap-2" },
              h(
                ui.Select,
                {
                  value: matchedLocalModel
                    ? `${matchedLocalModel.endpointUrl}::${matchedLocalModel.model}`
                    : "__none__",
                  disabled: localScan.loading || localScan.models.length === 0,
                  onValueChange: (v) => {
                    const hit = localScan.models.find(
                      (m) => `${m.endpointUrl}::${m.model}` === v,
                    );
                    if (hit) {
                      updateSettings({
                        endpointUrl: hit.endpointUrl,
                        model: hit.model,
                      });
                    }
                  },
                },
                h(
                  ui.SelectTrigger,
                  { size: "sm", className: "w-56" },
                  h(
                    ui.SelectValue,
                    null,
                    localScan.loading
                      ? uiLabel("감지 중…", "Scanning…", settings)
                      : localScan.models.length === 0
                        ? uiLabel("감지된 모델이 없습니다.", "No models detected.", settings)
                        : matchedLocalModel
                          ? matchedLocalModel.label
                          : uiLabel("로컬 모델 선택…", "Select local model…", settings),
                  ),
                ),
                h(
                  ui.SelectPopup,
                  { align: "end", alignItemWithTrigger: false },
                  localScan.models.length === 0
                    ? h(
                        ui.SelectItem,
                        { value: "__none__", disabled: true },
                        uiLabel("감지된 모델이 없습니다.", "No models detected.", settings),
                      )
                    : localScan.models.map((m) => {
                        const val = `${m.endpointUrl}::${m.model}`;
                        return h(ui.SelectItem, { key: val, value: val }, m.label);
                      }),
                ),
              ),
              h(
                ui.Button,
                {
                  size: "xs",
                  variant: "outline",
                  disabled: localScan.loading,
                  onClick: () => runLocalModelScan(settings.endpointUrl),
                },
                localScan.loading
                  ? uiLabel("검색 중…", "Scanning…", settings)
                  : uiLabel("다시 감지", "Refresh", settings),
              ),
            ),
          })
        : null,
      showOllamaInstallGuide
        ? h(ui.Row, {
            title: uiLabel(
              "로컬 LLM 엔진 설치 (Ollama)",
              "Install Local LLM Engine (Ollama)",
              settings,
            ),
            description: uiLabel(
              `실행 중인 로컬 LLM 엔진이 감지되지 않았습니다. Ollama를 설치해 실행하면 경량 번역 모델(GPU/CPU 고속 추론)을 바로 쓸 수 있습니다. 명령어: \`${ollamaInstallInfo.command}\`${installCopyNotice ? ` · ${installCopyNotice}` : ""}`,
              `No running local LLM engine was detected. Install and start Ollama to use fast local lightweight translation models. Command: \`${ollamaInstallInfo.command}\`${installCopyNotice ? ` · ${installCopyNotice}` : ""}`,
              settings,
            ),
            control: h(
              "div",
              { className: "flex items-center gap-2" },
              h(
                ui.Button,
                {
                  size: "xs",
                  variant: "outline",
                  onClick: () =>
                    copyCommandWithNotice(
                      ollamaInstallInfo.command,
                      setInstallCopyNotice,
                    ),
                },
                uiLabel("설치 명령 복사", "Copy install cmd", settings),
              ),
              h(
                ui.Button,
                {
                  size: "xs",
                  variant: "outline",
                  onClick: handleOpenOllamaDownload,
                },
                uiLabel("다운로드 페이지", "Download page", settings),
              ),
            ),
          })
        : null,
      showRecommendedLocal
        ? h(ui.Row, {
            title: recommendedTitle,
            description: `${formatRecommendedLocalDescription(
              selectedRecSpec,
              ollamaPullState,
              Boolean(recInstalledEntry),
              settings,
              {
                mode: recommendedMode,
                ollamaCorsBlocked,
                backendUnavailable: localScan.backendUnavailable,
                lmStudioDownloadSupported,
                canAutoDownload: canAutoDownloadLmStudio,
              },
            )}${recCopyNotice ? ` · ${recCopyNotice}` : ""}`,
            control: h(
              "div",
              { className: "flex flex-wrap items-center gap-2" },
              h(
                ui.Select,
                {
                  value: selectedRecSpec.id,
                  disabled: ollamaPullState.busy,
                  onValueChange: (v) => {
                    if (v && getRecommendedOllamaModel(v)) {
                      userPickedRecRef.current = true;
                      setSelectedRecId(v);
                      setRecCopyNotice("");
                    }
                  },
                },
                h(
                  ui.SelectTrigger,
                  { size: "sm", className: "w-56" },
                  h(
                    ui.SelectValue,
                    null,
                    uiLabel(selectedRecLabel.ko, selectedRecLabel.en, settings),
                  ),
                ),
                h(
                  ui.SelectPopup,
                  { align: "end", alignItemWithTrigger: false },
                  RECOMMENDED_OLLAMA_MODELS.map((item) => {
                    const lbl = RECOMMENDED_OLLAMA_LABELS[item.id] || {
                      ko: item.name,
                      en: item.name,
                    };
                    return h(
                      ui.SelectItem,
                      { key: item.id, value: item.id },
                      uiLabel(lbl.ko, lbl.en, settings),
                    );
                  }),
                ),
              ),
              ...renderRecommendedActionButtons(),
            ),
          })
        : null,
      usesLocalLlm
        ? h(ui.Row, {
            title: uiLabel("엔드포인트 URL", "Endpoint URL", settings),
            description: uiLabel(
              "로컬/테일넷 서버 주소(베이스 URL만 입력해도 자동 인식). 입력 후 위 '다시 감지'를 누르면 해당 서버의 모델 목록을 불러옵니다.",
              "Local or private/Tailnet server URL (base URL is auto-resolved). Enter a URL and click Refresh above to list its models.",
              settings,
            ),
            control: h(ui.Input, {
              size: "sm",
              className: "w-full sm:w-72",
              value: settings.endpointUrl,
              placeholder: "http://127.0.0.1:11434 또는 https://your-host.ts.net:8443",
              onChange: (e) => updateSettings({ endpointUrl: e.target.value }),
              onKeyDown: (e) => {
                if (e.key === "Enter") {
                  runLocalModelScan(e.currentTarget.value);
                }
              },
            }),
          })
        : null,
      usesLocalLlm
        ? h(ui.Row, {
            title: uiLabel("모델 이름", "Model", settings),
            description: uiLabel(
              "로컬 서버에 로드된 모델 이름",
              "Model ID installed on your local server",
              settings,
            ),
            control: h(ui.Input, {
              size: "sm",
              className: "w-full sm:w-60",
              value: settings.model,
              placeholder: "qwen2.5:7b",
              onChange: (e) => updateSettings({ model: e.target.value }),
            }),
          })
        : null,
      usesLocalLlm
        ? h(ui.Row, {
            title: uiLabel("동시 번역 슬롯", "Concurrent translation slots", settings),
            description: formatLocalSlotDescription(slotInfo, settings),
            control: h(
              "div",
              { className: "flex flex-wrap items-center gap-2" },
              h(ui.Switch, {
                checked: settings.localLlmConcurrencyMode === "auto",
                onCheckedChange: (checked) =>
                  updateSettings({
                    localLlmConcurrencyMode: checked ? "auto" : "manual",
                  }),
                "aria-label": uiLabel(
                  "서버 슬롯 자동 연동",
                  "Auto-sync server slots",
                  settings,
                ),
              }),
              h(
                "span",
                { className: "text-xs text-muted-foreground" },
                settings.localLlmConcurrencyMode === "auto"
                  ? uiLabel("자동 (서버 연동)", "Auto (server sync)", settings)
                  : uiLabel("수동", "Manual", settings),
              ),
              settings.localLlmConcurrencyMode === "manual"
                ? h(
                    ui.Select,
                    {
                      value: String(settings.localLlmConcurrency),
                      onValueChange: (v) => {
                        if (v) {
                          updateSettings({
                            localLlmConcurrency: clampLocalLlmConcurrency(
                              Number(v),
                            ),
                          });
                        }
                      },
                    },
                    h(
                      ui.SelectTrigger,
                      { size: "sm", className: "w-28" },
                      h(
                        ui.SelectValue,
                        null,
                        settings.localLlmConcurrency === 1
                          ? uiLabel("1 (직렬)", "1 (Serial)", settings)
                          : uiLabel(
                              `${settings.localLlmConcurrency}개`,
                              `${settings.localLlmConcurrency} slots`,
                              settings,
                            ),
                      ),
                    ),
                    h(
                      ui.SelectPopup,
                      { align: "end", alignItemWithTrigger: false },
                      slotOptionValues.map((n) =>
                        h(
                          ui.SelectItem,
                          { key: String(n), value: String(n) },
                          n === 1
                            ? uiLabel("1 (직렬)", "1 (Serial)", settings)
                            : uiLabel(`${n}개`, `${n} slots`, settings),
                        ),
                      ),
                    ),
                  )
                : null,
            ),
          })
        : null,
    ),

    h(
      ui.Section,
      { title: uiLabel("용어 사전 (Glossary)", "Terminology glossary", settings) },
      ...(() => {
        const editLang = VALID_TARGET_LANGS.has(glossaryEditLang)
          ? glossaryEditLang
          : settings.targetLang || "ko";
        const editLangInfo =
          TARGET_LANGS.find((l) => l.id === editLang) || { id: editLang, label: editLang };
        const editCustomText =
          typeof getCustomGlossaryTextForLang === "function"
            ? getCustomGlossaryTextForLang(settings, editLang)
            : settings.glossaryCustomText || "";
        const includeLlmPreset = usesLocalLlm;
        const builtinEntries =
          typeof getBuiltinGlossaryEntries === "function"
            ? getBuiltinGlossaryEntries(editLang, {
                includeLlmExtended: includeLlmPreset,
              })
            : [];
        const builtinCoreEntries = builtinEntries.filter((e) => e.tier !== "llm");
        const builtinLlmEntries = builtinEntries.filter((e) => e.tier === "llm");
        const hasTranslatedPreset =
          typeof hasBuiltinTranslatedGlossary === "function"
            ? hasBuiltinTranslatedGlossary(editLang)
            : editLang === "ko";
        const llmPresetAvailableCount =
          hasTranslatedPreset && Array.isArray(BUILTIN_TECH_GLOSSARY_LLM_TABLE)
            ? BUILTIN_TECH_GLOSSARY_LLM_TABLE.length
            : 0;
        const parsedCustom =
          typeof parseGlossaryText === "function"
            ? parseGlossaryText(editCustomText)
            : { entries: [], excluded: new Set(), skippedCount: 0 };
        const activeEntries =
          typeof resolveActiveGlossaryEntries === "function"
            ? resolveActiveGlossaryEntries(settings, {
                targetLang: editLang,
                includeLlmExtended: includeLlmPreset,
              })
            : [];
        const builtinCount = settings.glossaryBuiltinPreset ? builtinEntries.length : 0;
        const builtinCoreCount = settings.glossaryBuiltinPreset
          ? builtinCoreEntries.length
          : 0;
        const builtinLlmCount = settings.glossaryBuiltinPreset
          ? builtinLlmEntries.length
          : 0;
        const customCount = parsedCustom.entries.length;
        const excludedCount = parsedCustom.excluded.size;

        // Top overview switch reports counts for the active translation targetLang, not the inspected editLang
        const activeTargetLang = settings.targetLang || "ko";
        const isEditingActiveTarget = editLang === activeTargetLang;
        const targetBuiltinEntries = isEditingActiveTarget
          ? builtinEntries
          : typeof getBuiltinGlossaryEntries === "function"
            ? getBuiltinGlossaryEntries(activeTargetLang, {
                includeLlmExtended: includeLlmPreset,
              })
            : [];
        const targetCustomText = isEditingActiveTarget
          ? editCustomText
          : typeof getCustomGlossaryTextForLang === "function"
            ? getCustomGlossaryTextForLang(settings, activeTargetLang)
            : "";
        const targetParsedCustom = isEditingActiveTarget
          ? parsedCustom
          : typeof parseGlossaryText === "function"
            ? parseGlossaryText(targetCustomText)
            : { entries: [], excluded: new Set(), skippedCount: 0 };
        const targetActiveEntries = isEditingActiveTarget
          ? activeEntries
          : typeof resolveActiveGlossaryEntries === "function"
            ? resolveActiveGlossaryEntries(settings, {
                targetLang: activeTargetLang,
                includeLlmExtended: includeLlmPreset,
              })
            : [];

        const formatLangGlossaryOptionLabel = (langItem) => {
          const langCustomText =
            typeof getCustomGlossaryTextForLang === "function"
              ? getCustomGlossaryTextForLang(settings, langItem.id)
              : "";
          const langCustomCount = langCustomText.trim()
            ? parseGlossaryText(langCustomText).entries.length
            : 0;
          const has2Tier =
            typeof hasBuiltinTranslatedGlossary === "function"
              ? hasBuiltinTranslatedGlossary(langItem.id)
              : langItem.id === "ko";
          const presetTag = has2Tier
            ? uiLabel("내장 2계층", "2-tier built-in", settings)
            : uiLabel("DNT 기본", "DNT base", settings);
          const customTag =
            langCustomCount > 0
              ? uiLabel(` · 사용자 ${langCustomCount}`, `, ${langCustomCount} custom`, settings)
              : "";
          return `${langItem.label} · ${presetTag}${customTag}`;
        };

        const saveCustomGlossaryText = (nextText, noticeText = "") => {
          const clamped = String(nextText ?? "").slice(0, MAX_GLOSSARY_TEXT_CHARS);
          const latest = normalizeSettings(
            host.storage.get("settings", DEFAULT_SETTINGS),
          );
          const nextMap = { ...latest.glossaryCustomByLang };
          if (clamped.length > 0) {
            nextMap[editLang] = clamped;
          } else {
            delete nextMap[editLang];
          }
          updateSettings({
            glossaryCustomByLang: nextMap,
            ...(editLang === latest.targetLang
              ? { glossaryCustomText: clamped }
              : {}),
          });
          if (noticeText) setGlossaryNotice(noticeText);
          if (
            glossaryFileState.available &&
            typeof writeCustomGlossaryFileClient === "function"
          ) {
            writeCustomGlossaryFileClient(host, clamped, { targetLang: editLang })
              .then((res) => {
                if (!mountedRef.current || !res?.ok) return;
                setGlossaryFileState((prev) => ({
                  ...prev,
                  available: true,
                  exists: true,
                  targetLang: editLang,
                  filePath: res.filePath || prev.filePath,
                }));
              })
              .catch(() => {});
          }
        };

        const handleAddGlossaryEntry = () => {
          const src = sanitizeGlossaryTerm(glossarySrcInput);
          const tgt = sanitizeGlossaryTerm(glossaryTgtInput);
          if (!src) {
            setGlossaryNotice(
              uiLabel("추가할 원문 용어를 입력하세요.", "Enter a source term to add.", settings),
            );
            return;
          }
          const srcLower = src.toLowerCase();
          const nextEntries = parsedCustom.entries.map((e) => ({ ...e }));
          const nextExcluded = new Set(parsedCustom.excluded);
          nextExcluded.delete(srcLower);
          const existingIdx = nextEntries.findIndex(
            (e) => e.source.toLowerCase() === srcLower,
          );
          const nextItem = { source: src, target: tgt || src };
          let replaced = false;
          if (existingIdx >= 0) {
            nextEntries[existingIdx] = nextItem;
            replaced = true;
          } else {
            nextEntries.push(nextItem);
          }
          const nextText = formatCustomGlossaryEntriesToText(nextEntries, nextExcluded);
          saveCustomGlossaryText(
            nextText,
            replaced
              ? uiLabel(`'${src}' 항목을 갱신했습니다.`, `Updated '${src}'.`, settings)
              : uiLabel(`'${src}' 항목을 추가했습니다.`, `Added '${src}'.`, settings),
          );
          setGlossarySrcInput("");
          setGlossaryTgtInput("");
        };

        const handleDeleteGlossaryEntry = (sourceKey) => {
          const lower = String(sourceKey || "").toLowerCase();
          const nextEntries = parsedCustom.entries.filter(
            (e) => e.source.toLowerCase() !== lower,
          );
          const nextText = formatCustomGlossaryEntriesToText(
            nextEntries,
            parsedCustom.excluded,
          );
          if (editingGlossaryKey === lower) {
            setEditingGlossaryKey("");
          }
          saveCustomGlossaryText(
            nextText,
            uiLabel(`'${sourceKey}' 항목을 삭제했습니다.`, `Removed '${sourceKey}'.`, settings),
          );
        };

        const handleStartEditGlossaryEntry = (entry) => {
          setEditingGlossaryKey(entry.source.toLowerCase());
          setEditingGlossarySrc(entry.source);
          setEditingGlossaryTgt(entry.target === entry.source ? "" : entry.target);
        };

        const handleSaveEditGlossaryEntry = () => {
          const src = sanitizeGlossaryTerm(editingGlossarySrc);
          const tgt = sanitizeGlossaryTerm(editingGlossaryTgt);
          if (!src) {
            setGlossaryNotice(
              uiLabel("원문 용어를 입력하세요.", "Source term cannot be empty.", settings),
            );
            return;
          }
          const newLower = src.toLowerCase();
          const nextEntries = [];
          let updated = false;
          for (const e of parsedCustom.entries) {
            const curLower = e.source.toLowerCase();
            if (curLower === editingGlossaryKey) {
              nextEntries.push({ source: src, target: tgt || src });
              updated = true;
            } else if (curLower !== newLower) {
              nextEntries.push({ ...e });
            }
          }
          if (!updated) {
            nextEntries.push({ source: src, target: tgt || src });
          }
          const nextExcluded = new Set(parsedCustom.excluded);
          nextExcluded.delete(newLower);
          const nextText = formatCustomGlossaryEntriesToText(nextEntries, nextExcluded);
          setEditingGlossaryKey("");
          saveCustomGlossaryText(
            nextText,
            uiLabel(`'${src}' 항목을 저장했습니다.`, `Saved '${src}'.`, settings),
          );
        };

        const handleToggleExcludeBuiltin = (sourceTerm) => {
          const lower = String(sourceTerm || "").toLowerCase();
          const nextEntries = parsedCustom.entries.map((e) => ({ ...e }));
          const nextExcluded = new Set(parsedCustom.excluded);
          let notice;
          if (nextExcluded.has(lower)) {
            nextExcluded.delete(lower);
            notice = uiLabel(
              `내장 용어 '${sourceTerm}'를 다시 활성화했습니다.`,
              `Restored built-in term '${sourceTerm}'.`,
              settings,
            );
          } else {
            nextExcluded.add(lower);
            notice = uiLabel(
              `내장 용어 '${sourceTerm}'를 제외했습니다.`,
              `Excluded built-in term '${sourceTerm}'.`,
              settings,
            );
          }
          const nextText = formatCustomGlossaryEntriesToText(nextEntries, nextExcluded);
          saveCustomGlossaryText(nextText, notice);
        };

        const handleOpenLocalGlossaryFile = async (reveal = false) => {
          if (typeof openCustomGlossaryFileClient !== "function") return;
          setGlossaryFileState((prev) => ({ ...prev, busy: true }));
          try {
            const res = await openCustomGlossaryFileClient(host, {
              targetLang: editLang,
              reveal,
              initialText: editCustomText,
            });
            if (!mountedRef.current) return;
            setGlossaryFileState((prev) => ({
              ...prev,
              busy: false,
              available: Boolean(res?.available),
              exists: Boolean(res?.ok || prev.exists),
              targetLang: editLang,
              filePath: res?.filePath || prev.filePath,
            }));
            if (res?.ok) {
              setGlossaryNotice(
                reveal
                  ? uiLabel(
                      `glossary-${editLang}.tsv 폴더를 열었습니다. 수정 후 '다시 읽기'를 누르세요.`,
                      `Opened glossary-${editLang}.tsv folder. Click 'Reload' after editing.`,
                      settings,
                    )
                  : uiLabel(
                      `로컬 glossary-${editLang}.tsv 파일을 열었습니다. 저장 후 '다시 읽기'를 누르세요.`,
                      `Opened local glossary-${editLang}.tsv. Click 'Reload' after saving.`,
                      settings,
                    ),
              );
            } else {
              setGlossaryNotice(
                uiLabel(
                  "백엔드 서버가 없어 로컬 파일을 열 수 없습니다. 가져오기/내보내기를 이용하세요.",
                  "Local file open requires the background server. Use Import/Export instead.",
                  settings,
                ),
              );
            }
          } catch (err) {
            if (!mountedRef.current) return;
            setGlossaryFileState((prev) => ({ ...prev, busy: false }));
            setGlossaryNotice(formatTranslationError(err, settings));
          }
        };

        const handleReloadLocalGlossaryFile = async () => {
          if (typeof readCustomGlossaryFileClient !== "function") return;
          setGlossaryFileState((prev) => ({ ...prev, busy: true }));
          try {
            const res = await readCustomGlossaryFileClient(host, {
              targetLang: editLang,
              ensureFile: false,
            });
            if (!mountedRef.current) return;
            setGlossaryFileState((prev) => ({
              ...prev,
              busy: false,
              available: Boolean(res?.available),
              exists: Boolean(res?.exists),
              targetLang: editLang,
              filePath: res?.filePath || prev.filePath,
            }));
            if (!res?.ok) {
              setGlossaryNotice(
                uiLabel(
                  "로컬 사전 파일을 읽을 수 없습니다.",
                  "Could not read local glossary file.",
                  settings,
                ),
              );
              return;
            }
            if (!res.exists) {
              setGlossaryNotice(
                uiLabel(
                  `아직 로컬 glossary-${editLang}.tsv 파일이 없습니다. '파일 열기'로 먼저 생성할 수 있습니다.`,
                  `No local glossary-${editLang}.tsv file yet. Click 'Open file' to create it.`,
                  settings,
                ),
              );
              return;
            }
            const loadedText = String(res.text ?? "").slice(0, MAX_GLOSSARY_TEXT_CHARS);
            const loadedParsed = parseGlossaryText(loadedText);
            const latest = normalizeSettings(
              host.storage.get("settings", DEFAULT_SETTINGS),
            );
            const nextMap = { ...latest.glossaryCustomByLang };
            if (loadedText.length > 0) nextMap[editLang] = loadedText;
            else delete nextMap[editLang];
            updateSettings({
              glossaryCustomByLang: nextMap,
              ...(editLang === latest.targetLang
                ? { glossaryCustomText: loadedText }
                : {}),
            });
            setGlossaryNotice(
              uiLabel(
                `glossary-${editLang}.tsv에서 ${loadedParsed.entries.length}개 용어를 다시 불러왔습니다.`,
                `Reloaded ${loadedParsed.entries.length} terms from glossary-${editLang}.tsv.`,
                settings,
              ),
            );
          } catch (err) {
            if (!mountedRef.current) return;
            setGlossaryFileState((prev) => ({ ...prev, busy: false }));
            setGlossaryNotice(formatTranslationError(err, settings));
          }
        };

        const handleImportGlossaryFile = async (event) => {
          const file = event?.target?.files?.[0];
          if (event?.target) event.target.value = "";
          if (!file) return;
          if (file.size > 256 * 1024) {
            setGlossaryNotice(
              uiLabel(
                "사전 파일은 256 KB 이하만 가져올 수 있습니다.",
                "Glossary file must be 256 KB or smaller.",
                settings,
              ),
            );
            return;
          }
          try {
            const content = await file.text();
            const imported = parseGlossaryText(content);
            if (imported.entries.length === 0 && imported.excluded.size === 0) {
              setGlossaryNotice(
                uiLabel(
                  "가져올 수 있는 유효한 용어가 없습니다.",
                  "No valid glossary entries found in file.",
                  settings,
                ),
              );
              return;
            }
            const mergedEntries = new Map();
            for (const e of parsedCustom.entries) {
              mergedEntries.set(e.source.toLowerCase(), e);
            }
            for (const e of imported.entries) {
              mergedEntries.set(e.source.toLowerCase(), e);
            }
            const mergedExcluded = new Set([
              ...parsedCustom.excluded,
              ...imported.excluded,
            ]);
            for (const k of mergedEntries.keys()) {
              mergedExcluded.delete(k);
            }
            const nextText = formatCustomGlossaryEntriesToText(
              [...mergedEntries.values()],
              mergedExcluded,
            );
            saveCustomGlossaryText(
              nextText,
              uiLabel(
                `${imported.entries.length}개 용어를 가져왔습니다.`,
                `Imported ${imported.entries.length} terms.`,
                settings,
              ),
            );
          } catch (err) {
            setGlossaryNotice(
              uiLabel(
                `파일을 읽지 못했습니다: ${String(err?.message ?? err)}`,
                `Failed to read file: ${String(err?.message ?? err)}`,
                settings,
              ),
            );
          }
        };

        const handleExportGlossary = () => {
          const exportList =
            parsedCustom.entries.length > 0 ? parsedCustom.entries : activeEntries;
          if (exportList.length === 0) {
            setGlossaryNotice(
              uiLabel("내보낼 용어가 없습니다.", "No glossary terms to export.", settings),
            );
            return;
          }
          const tsv = [
            "source\ttarget",
            ...exportList.map((e) => `${e.source}\t${e.target}`),
          ].join("\n");
          try {
            if (
              typeof Blob === "function" &&
              typeof URL !== "undefined" &&
              typeof URL.createObjectURL === "function" &&
              typeof document !== "undefined"
            ) {
              const blob = new Blob([tsv], { type: "text/tab-separated-values;charset=utf-8" });
              const href = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = href;
              a.download = `thought-translate-glossary-${editLang}.tsv`;
              document.body?.appendChild(a);
              a.click();
              a.remove();
              setTimeout(() => {
                try {
                  URL.revokeObjectURL(href);
                } catch {
                  // Ignore revoke errors
                }
              }, 1000);
              setGlossaryNotice(
                uiLabel(
                  `${exportList.length}개 용어를 TSV로 내보냈습니다.`,
                  `Exported ${exportList.length} terms as TSV.`,
                  settings,
                ),
              );
              return;
            }
          } catch {
            // Fall through to clipboard copy
          }
          if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(tsv).then(
              () =>
                setGlossaryNotice(
                  uiLabel(
                    `${exportList.length}개 용어를 클립보드(TSV)에 복사했습니다.`,
                    `Copied ${exportList.length} terms (TSV) to clipboard.`,
                    settings,
                  ),
                ),
              () => {},
            );
          }
        };

        return [
          h(ui.Row, {
            key: "glossary-enabled",
            title: uiLabel("용어 사전 사용", "Use terminology glossary", settings),
            description: formatGlossaryOverviewDescription(settings, {
              activeCount: targetActiveEntries.length,
              builtinCount: settings.glossaryBuiltinPreset
                ? targetBuiltinEntries.length
                : 0,
              builtinCoreCount: settings.glossaryBuiltinPreset
                ? targetBuiltinEntries.filter((e) => e.tier !== "llm").length
                : 0,
              builtinLlmCount: settings.glossaryBuiltinPreset
                ? targetBuiltinEntries.filter((e) => e.tier === "llm").length
                : 0,
              customCount: targetParsedCustom.entries.length,
              excludedCount: targetParsedCustom.excluded.size,
            }),
            control: h(ui.Switch, {
              checked: settings.glossaryEnabled,
              onCheckedChange: (checked) =>
                updateSettings({ glossaryEnabled: Boolean(checked) }),
              "aria-label": uiLabel("용어 사전 사용", "Use terminology glossary", settings),
            }),
          }),
          settings.glossaryEnabled
            ? h(ui.Row, {
                key: "glossary-edit-lang",
                title: uiLabel("편집할 사전 언어", "Glossary language", settings),
                description:
                  editLang !== settings.targetLang
                    ? uiLabel(
                        `현재 번역 목표 언어는 '${settings.targetLang}'이지만 지금은 '${editLang}' 사전을 편집 중입니다. 목표 언어별로 사전과 glossary-<lang>.tsv 파일이 독립 관리됩니다.`,
                        `Active translation target is '${settings.targetLang}'; currently editing '${editLang}' glossary. Each target language keeps its own glossary and glossary-<lang>.tsv file.`,
                        settings,
                      )
                    : uiLabel(
                        "25개 목표 언어마다 사전을 따로 관리합니다. 한국어·일본어·중국어(간체·번체)는 2계층 내장 프리셋을 기본 제공하고, 나머지 21개 언어는 공통 고유명사(DNT) + 사용자 사전으로 편집할 수 있습니다.",
                        "Each of the 25 target languages keeps its own glossary. Korean, Japanese, and Chinese (Simplified/Traditional) include 2-tier built-in presets; all other languages start with common DNT terms plus your custom entries.",
                        settings,
                      ),
                control: h(
                  "div",
                  { className: "flex flex-wrap items-center gap-2" },
                  h(
                    ui.Select,
                    {
                      value: editLang,
                      onValueChange: (v) => {
                        if (v && VALID_TARGET_LANGS.has(v)) {
                          glossaryLangUserPickedRef.current = v !== settings.targetLang;
                          setGlossaryEditLang(v);
                          setEditingGlossaryKey("");
                          setGlossarySearch("");
                          setGlossaryNotice("");
                        }
                      },
                    },
                    h(
                      ui.SelectTrigger,
                      { size: "sm", className: "w-64" },
                      h(
                        ui.SelectValue,
                        null,
                        formatLangGlossaryOptionLabel(editLangInfo),
                      ),
                    ),
                    h(
                      ui.SelectPopup,
                      { align: "end", alignItemWithTrigger: false },
                      ...TARGET_LANGS.map((langItem) =>
                        h(
                          ui.SelectItem,
                          { key: langItem.id, value: langItem.id },
                          formatLangGlossaryOptionLabel(langItem),
                        ),
                      ),
                    ),
                  ),
                  editLang !== settings.targetLang
                    ? h(
                        ui.Button,
                        {
                          size: "xs",
                          variant: "outline",
                          onClick: () => {
                            glossaryLangUserPickedRef.current = false;
                            setGlossaryEditLang(settings.targetLang);
                            setEditingGlossaryKey("");
                            setGlossaryNotice("");
                          },
                        },
                        uiLabel(
                          `목표 언어(${settings.targetLang})로`,
                          `Back to ${settings.targetLang}`,
                          settings,
                        ),
                      )
                    : null,
                ),
              })
            : null,
          settings.glossaryEnabled
            ? h(ui.Row, {
                key: "glossary-builtin",
                title: uiLabel("기본 개발·기술 용어 프리셋", "Built-in tech terminology preset", settings),
                description:
                  hasTranslatedPreset
                    ? includeLlmPreset
                      ? uiLabel(
                          `2계층 프리셋 (${editLang}) · 공통 안전 용어 ${builtinCoreEntries.length}개(Bergamot·LLM 공용) + 문맥 확장 용어 ${builtinLlmEntries.length}개(로컬 LLM 전용, 총 ${builtinEntries.length}개)를 기본 적용합니다. 사용자 사전에서 덮어쓰거나 칩 클릭으로 개별 제외할 수 있습니다.`,
                          `2-tier preset (${editLang}) · Applies ${builtinCoreEntries.length} core safe terms (Bergamot & LLM) + ${builtinLlmEntries.length} context-aware terms (Local LLM only, ${builtinEntries.length} total). Override or click chips to exclude.`,
                          settings,
                        )
                      : uiLabel(
                          `오프라인 Bergamot에서 오탐이 없는 다단어 기술 구문·전용 용어·고유명사 ${builtinCoreEntries.length}개(${editLang})를 기본 적용합니다(로컬 LLM 선택 시 문맥 확장 용어 ${llmPresetAvailableCount}개 추가 활성). 칩 클릭으로 개별 제외할 수 있습니다.`,
                          `Applies ${builtinCoreEntries.length} NMT-safe technical phrases, domain nouns, and DNT proper nouns for ${editLang} (${llmPresetAvailableCount} extra context-aware terms activate for Local LLM). Click chips to exclude.`,
                          settings,
                        )
                    : uiLabel(
                        `코드·기술 고유명사 ${builtinEntries.length}개(${editLang} · TypeScript, WebAssembly 등)를 원문 그대로 유지합니다. 아래 사용자 사전에서 ${editLang} 번역 용어를 자유롭게 추가하세요.`,
                        `Preserves ${builtinEntries.length} technical proper nouns (${editLang} · TypeScript, WebAssembly, etc.) verbatim. Add ${editLang} translations in the custom glossary below.`,
                        settings,
                      ),
                control: h(
                  "div",
                  { className: "flex items-center gap-2" },
                  h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      onClick: () => setShowBuiltinGlossary((prev) => !prev),
                    },
                    showBuiltinGlossary
                      ? uiLabel("접기", "Hide", settings)
                      : uiLabel("목록 보기", "Preview", settings),
                  ),
                  h(ui.Switch, {
                    checked: settings.glossaryBuiltinPreset,
                    onCheckedChange: (checked) =>
                      updateSettings({ glossaryBuiltinPreset: Boolean(checked) }),
                    "aria-label": uiLabel(
                      "기본 개발·기술 용어 프리셋",
                      "Built-in tech terminology preset",
                      settings,
                    ),
                  }),
                ),
              })
            : null,
          settings.glossaryEnabled && showBuiltinGlossary
            ? (() => {
                const q = builtinGlossaryFilter.trim().toLowerCase();
                const visibleBuiltin = q
                  ? builtinEntries.filter(
                      (e) =>
                        e.source.toLowerCase().includes(q) ||
                        e.target.toLowerCase().includes(q),
                    )
                  : builtinEntries;
                return h(
                  "div",
                  {
                    key: "glossary-builtin-preview-wrap",
                    className: "t3x-tt-glossary-block",
                  },
                  h(
                    "div",
                    { className: "flex flex-wrap items-center justify-between gap-2" },
                    h(
                      "span",
                      { className: "text-xs text-muted-foreground" },
                      uiLabel(
                        "칩을 클릭하면 해당 내장 용어를 즉시 제외하거나 복원할 수 있습니다.",
                        "Click any chip to exclude or restore that built-in term.",
                        settings,
                      ),
                    ),
                    h(ui.Input, {
                      size: "sm",
                      className: "w-44",
                      value: builtinGlossaryFilter,
                      placeholder: uiLabel("내장 용어 검색…", "Filter built-in…", settings),
                      onChange: (e) => setBuiltinGlossaryFilter(e.target.value),
                    }),
                  ),
                  h(
                    "div",
                    { className: "t3x-tt-glossary-preview" },
                    ...visibleBuiltin.map((entry) => {
                      const isExcluded = parsedCustom.excluded.has(
                        entry.source.toLowerCase(),
                      );
                      const cls = [
                        "t3x-tt-glossary-chip",
                        entry.tier === "llm" ? "t3x-tt-glossary-chip-llm" : "",
                        isExcluded ? "t3x-tt-glossary-chip-excluded" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");
                      return h(
                        "button",
                        {
                          key: entry.source,
                          type: "button",
                          className: cls,
                          title: isExcluded
                            ? uiLabel("클릭하여 복원", "Click to restore", settings)
                            : uiLabel("클릭하여 제외", "Click to exclude", settings),
                          onClick: () => handleToggleExcludeBuiltin(entry.source),
                        },
                        `${entry.tier === "llm" ? "[LLM] " : ""}${
                          entry.target === entry.source
                            ? entry.source
                            : `${entry.source} → ${entry.target}`
                        }`,
                      );
                    }),
                  ),
                );
              })()
            : null,
          settings.glossaryEnabled && glossaryFileState.available
            ? h(ui.Row, {
                key: "glossary-local-file",
                title: uiLabel(
                  `로컬 사전 파일 (glossary-${editLang}.tsv)`,
                  `Local glossary file (glossary-${editLang}.tsv)`,
                  settings,
                ),
                description: uiLabel(
                  `경로: ${glossaryFileState.filePath} · 메모장·VS Code·엑셀에서 직접 편집한 뒤 '다시 읽기'를 누르면 ${editLang} 사전에 즉시 반영됩니다.`,
                  `Path: ${glossaryFileState.filePath} · Edit in VS Code, Notepad, or Excel, then click 'Reload' to apply to '${editLang}'.`,
                  settings,
                ),
                control: h(
                  "div",
                  { className: "flex flex-wrap items-center gap-2" },
                  h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      disabled: glossaryFileState.busy,
                      onClick: () => handleOpenLocalGlossaryFile(false),
                    },
                    uiLabel("파일 열기", "Open file", settings),
                  ),
                  h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      disabled: glossaryFileState.busy,
                      onClick: () => handleOpenLocalGlossaryFile(true),
                    },
                    uiLabel("폴더 열기", "Reveal folder", settings),
                  ),
                  h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      disabled: glossaryFileState.busy,
                      onClick: handleReloadLocalGlossaryFile,
                    },
                    uiLabel("다시 읽기", "Reload", settings),
                  ),
                ),
              })
            : null,
          settings.glossaryEnabled
            ? h(ui.Row, {
                key: "glossary-quick-add",
                title: uiLabel("용어 빠르게 추가", "Quick add term", settings),
                description: uiLabel(
                  "원문과 번역어를 입력해 추가합니다. 번역어를 비우면 원문 그대로 유지(번역 제외)로 등록됩니다.",
                  "Add a source-target pair. Leave target empty to keep the source term verbatim (Do-Not-Translate).",
                  settings,
                ),
                control: h(
                  "div",
                  { className: "flex flex-wrap items-center gap-2" },
                  h(ui.Input, {
                    size: "sm",
                    className: "w-36",
                    value: glossarySrcInput,
                    placeholder: uiLabel("원문 (예: worktree)", "Source (e.g. worktree)", settings),
                    onChange: (e) => {
                      setGlossarySrcInput(e.target.value);
                      if (glossaryNotice) setGlossaryNotice("");
                    },
                    onKeyDown: (e) => {
                      if (e.key === "Enter") handleAddGlossaryEntry();
                    },
                  }),
                  h(ui.Input, {
                    size: "sm",
                    className: "w-36",
                    value: glossaryTgtInput,
                    placeholder: uiLabel("번역어 (비우면 유지)", "Target (empty = keep)", settings),
                    onChange: (e) => {
                      setGlossaryTgtInput(e.target.value);
                      if (glossaryNotice) setGlossaryNotice("");
                    },
                    onKeyDown: (e) => {
                      if (e.key === "Enter") handleAddGlossaryEntry();
                    },
                  }),
                  h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      onClick: handleAddGlossaryEntry,
                    },
                    uiLabel("추가", "Add", settings),
                  ),
                ),
              })
            : null,
          settings.glossaryEnabled
            ? (() => {
                const q = glossarySearch.trim().toLowerCase();
                const filteredCustom = q
                  ? parsedCustom.entries.filter(
                      (e) =>
                        e.source.toLowerCase().includes(q) ||
                        e.target.toLowerCase().includes(q),
                    )
                  : parsedCustom.entries;
                const excludedList = [...parsedCustom.excluded];

                return h(
                  "div",
                  {
                    key: "glossary-editor-wrap",
                    className: "t3x-tt-glossary-block",
                  },
                  h(
                    "div",
                    { className: "flex flex-wrap items-center justify-between gap-2" },
                    h(
                      "span",
                      { className: "text-xs text-muted-foreground" },
                      glossaryNotice ||
                        uiLabel(
                          `사용자 정의 사전 (${editLang} · ${customCount}/${MAX_GLOSSARY_ENTRIES})${excludedCount > 0 ? ` · 제외 ${excludedCount}` : ""}`,
                          `Custom glossary (${editLang} · ${customCount}/${MAX_GLOSSARY_ENTRIES})${excludedCount > 0 ? `, ${excludedCount} excluded` : ""}`,
                          settings,
                        ),
                    ),
                    h(
                      "div",
                      { className: "flex flex-wrap items-center gap-2" },
                      glossaryEditorMode === "table" && customCount > 0
                        ? h(ui.Input, {
                            size: "sm",
                            className: "w-36",
                            value: glossarySearch,
                            placeholder: uiLabel("용어 검색…", "Search…", settings),
                            onChange: (e) => setGlossarySearch(e.target.value),
                          })
                        : null,
                      h(
                        ui.Button,
                        {
                          size: "xs",
                          variant: "outline",
                          onClick: () =>
                            setGlossaryEditorMode((prev) =>
                              prev === "table" ? "text" : "table",
                            ),
                        },
                        glossaryEditorMode === "table"
                          ? uiLabel("텍스트 일괄 편집", "Raw text", settings)
                          : uiLabel("표로 편집", "Table view", settings),
                      ),
                      h("input", {
                        ref: glossaryFileInputRef,
                        type: "file",
                        accept: ".txt,.csv,.tsv,text/plain,text/csv,text/tab-separated-values",
                        style: { display: "none" },
                        onChange: handleImportGlossaryFile,
                      }),
                      h(
                        ui.Button,
                        {
                          size: "xs",
                          variant: "outline",
                          onClick: () => glossaryFileInputRef.current?.click(),
                        },
                        uiLabel("가져오기", "Import", settings),
                      ),
                      h(
                        ui.Button,
                        {
                          size: "xs",
                          variant: "outline",
                          onClick: handleExportGlossary,
                        },
                        uiLabel("TSV 내보내기", "Export TSV", settings),
                      ),
                      editCustomText
                        ? h(
                            ui.Button,
                            {
                              size: "xs",
                              variant: "outline",
                              onClick: () => {
                                setEditingGlossaryKey("");
                                saveCustomGlossaryText(
                                  "",
                                  uiLabel(
                                    `${editLang} 사용자 정의 사전을 비웠습니다.`,
                                    `Cleared '${editLang}' custom glossary.`,
                                    settings,
                                  ),
                                );
                              },
                            },
                            uiLabel("비우기", "Clear", settings),
                          )
                        : null,
                    ),
                  ),
                  glossaryEditorMode === "table"
                    ? h(
                        "div",
                        { className: "t3x-tt-glossary-table" },
                        filteredCustom.length === 0
                          ? h(
                              "div",
                              { className: "t3x-tt-glossary-empty" },
                              customCount === 0
                                ? uiLabel(
                                    `등록된 사용자 용어가 없습니다. 위 '용어 빠르게 추가'나 로컬 glossary-${editLang}.tsv 파일, '가져오기'로 추가하세요.`,
                                    `No custom terms yet. Use Quick add, local glossary-${editLang}.tsv, or Import above.`,
                                    settings,
                                  )
                                : uiLabel(
                                    "검색 조건과 일치하는 용어가 없습니다.",
                                    "No terms match your search.",
                                    settings,
                                  ),
                            )
                          : null,
                        ...filteredCustom.map((entry) => {
                          const keyLower = entry.source.toLowerCase();
                          const isEditing = editingGlossaryKey === keyLower;
                          if (isEditing) {
                            return h(
                              "div",
                              { key: keyLower, className: "t3x-tt-glossary-row" },
                              h(
                                "div",
                                { className: "t3x-tt-glossary-row-terms" },
                                h(ui.Input, {
                                  size: "sm",
                                  className: "w-36",
                                  value: editingGlossarySrc,
                                  placeholder: uiLabel("원문", "Source", settings),
                                  onChange: (e) => setEditingGlossarySrc(e.target.value),
                                  onKeyDown: (e) => {
                                    if (e.key === "Enter") handleSaveEditGlossaryEntry();
                                    if (e.key === "Escape") setEditingGlossaryKey("");
                                  },
                                }),
                                h(ui.Input, {
                                  size: "sm",
                                  className: "w-36",
                                  value: editingGlossaryTgt,
                                  placeholder: uiLabel("번역어 (비우면 유지)", "Target (empty = keep)", settings),
                                  onChange: (e) => setEditingGlossaryTgt(e.target.value),
                                  onKeyDown: (e) => {
                                    if (e.key === "Enter") handleSaveEditGlossaryEntry();
                                    if (e.key === "Escape") setEditingGlossaryKey("");
                                  },
                                }),
                              ),
                              h(
                                "div",
                                { className: "flex items-center gap-1" },
                                h(
                                  ui.Button,
                                  {
                                    size: "xs",
                                    variant: "outline",
                                    onClick: handleSaveEditGlossaryEntry,
                                  },
                                  uiLabel("저장", "Save", settings),
                                ),
                                h(
                                  ui.Button,
                                  {
                                    size: "xs",
                                    variant: "outline",
                                    onClick: () => setEditingGlossaryKey(""),
                                  },
                                  uiLabel("취소", "Cancel", settings),
                                ),
                              ),
                            );
                          }
                          const isDnt = entry.target === entry.source;
                          return h(
                            "div",
                            { key: keyLower, className: "t3x-tt-glossary-row" },
                            h(
                              "div",
                              { className: "t3x-tt-glossary-row-terms" },
                              h("span", { className: "t3x-tt-glossary-src" }, entry.source),
                              isDnt
                                ? h(
                                    "span",
                                    { className: "t3x-tt-glossary-dnt" },
                                    uiLabel("원문 유지", "Keep verbatim", settings),
                                  )
                                : h(
                                    React.Fragment,
                                    null,
                                    h("span", { className: "t3x-tt-glossary-arrow" }, "→"),
                                    h("span", { className: "t3x-tt-glossary-tgt" }, entry.target),
                                  ),
                            ),
                            h(
                              "div",
                              { className: "flex items-center gap-1" },
                              h(
                                ui.Button,
                                {
                                  size: "xs",
                                  variant: "outline",
                                  onClick: () => handleStartEditGlossaryEntry(entry),
                                },
                                uiLabel("수정", "Edit", settings),
                              ),
                              h(
                                ui.Button,
                                {
                                  size: "xs",
                                  variant: "outline",
                                  onClick: () => handleDeleteGlossaryEntry(entry.source),
                                },
                                uiLabel("삭제", "Delete", settings),
                              ),
                            ),
                          );
                        }),
                        excludedList.length > 0
                          ? h(
                              "div",
                              { className: "flex flex-wrap items-center gap-1 pt-1" },
                              h(
                                "span",
                                { className: "text-xs text-muted-foreground" },
                                uiLabel("제외된 내장 용어:", "Excluded built-ins:", settings),
                              ),
                              ...excludedList.map((ex) =>
                                h(
                                  "button",
                                  {
                                    key: `excl-${ex}`,
                                    type: "button",
                                    className:
                                      "t3x-tt-glossary-chip t3x-tt-glossary-chip-excluded",
                                    title: uiLabel("클릭하여 복원", "Click to restore", settings),
                                    onClick: () => handleToggleExcludeBuiltin(ex),
                                  },
                                  `${ex} ↺`,
                                ),
                              ),
                            )
                          : null,
                      )
                    : h("textarea", {
                        className: "t3x-tt-glossary-textarea",
                        rows: 5,
                        value: editCustomText,
                        "aria-label": uiLabel("사용자 정의 사전 편집", "Custom glossary editor", settings),
                        placeholder: uiLabel(
                          "# 예시 (탭 또는 => 구분):\nworktree\t워크트리\nrace condition => 경쟁 상태\nT3 Code\n!deadlock",
                          "# Examples (TAB or => separated):\nworktree\t워크트리\nrace condition => 경쟁 상태\nT3 Code\n!deadlock",
                          settings,
                        ),
                        onChange: (e) => {
                          saveCustomGlossaryText(e.target.value);
                          if (glossaryNotice) setGlossaryNotice("");
                        },
                      }),
                );
              })()
            : null,
        ];
      })(),
    ),

    h(
      ui.Section,
      { title: uiLabel("캐시 및 관리", "Cache & maintenance", settings) },
      h(ui.Row, {
        title: uiLabel("번역 캐시 비우기", "Clear translation cache", settings),
        description:
          cacheMessage ||
          uiLabel(
            "메모리와 로컬 디스크 캐시에 저장된 번역 결과를 모두 삭제합니다.",
            "Removes cached translations from memory and local disk.",
            settings,
          ),
        control: h(
          ui.Button,
          {
            size: "xs",
            variant: "outline",
            disabled: clearing,
            onClick: handleClearCache,
          },
          clearing
            ? uiLabel("비우는 중…", "Clearing…", settings)
            : uiLabel("캐시 비우기", "Clear cache", settings),
        ),
      }),
    ),
  );
}
