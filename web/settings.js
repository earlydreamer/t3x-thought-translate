// Settings UI component for t3x-thought-translate.
// Loaded as part of `entries.web` inside `new Function("host", ...)`. Do NOT use import/export.

const { React, h } = host;

function Settings({ ui }) {
  host.useLang();
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const stored = host.storage.use("settings", DEFAULT_SETTINGS);
  const settings = normalizeSettings(stored);
  const [cacheMessage, setCacheMessage] = React.useState("");
  const [clearing, setClearing] = React.useState(false);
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
  const [wllamaStatus, setWllamaStatus] = React.useState(() => {
    const spec =
      typeof getWllamaModelSpec === "function"
        ? getWllamaModelSpec(settings.wllamaModel)
        : null;
    return {
      modelId: settings.wllamaModel,
      name: spec?.name || "Offline GGUF",
      license: spec?.license || "",
      supported:
        typeof isWllamaTargetSupported === "function"
          ? isWllamaTargetSupported(settings.wllamaModel, settings.targetLang)
          : true,
      installed: false,
      downloading: false,
      percent: 0,
      downloadedBytes: 0,
      totalBytes: spec?.size || 0,
      loaded: false,
      runtimeBackend: "",
      lastTokPerSec: 0,
      error: "",
    };
  });
  const [wllamaBusy, setWllamaBusy] = React.useState(false);
  const [localScan, setLocalScan] = React.useState({
    loading: false,
    models: [],
    detectedEngines: [],
    diagnostics: [],
    via: "",
    backendUnavailable: false,
    scanned: false,
  });

  const updateSettings = (patch) => {
    host.storage.set("settings", { ...settings, ...patch });
  };

  const runLocalModelScan = async (customEndpoint = settings.endpointUrl) => {
    setLocalScan((prev) => ({ ...prev, loading: true }));
    try {
      const res = await detectLocalModels(host, customEndpoint);
      if (!mountedRef.current) return;
      setLocalScan({
        loading: false,
        models: res.models || [],
        detectedEngines: res.detectedEngines || [],
        diagnostics: res.diagnostics || [],
        via: res.via || "",
        backendUnavailable: Boolean(res.backendUnavailable),
        scanned: true,
      });
    } catch {
      if (!mountedRef.current) return;
      setLocalScan({
        loading: false,
        models: [],
        detectedEngines: [],
        diagnostics: [],
        via: "",
        backendUnavailable: false,
        scanned: true,
      });
    }
  };

  const usesLocalLlm =
    settings.engine === "openai-compatible" ||
    settings.fallbackEngine === "openai-compatible";

  const usesBergamot =
    settings.engine === "bergamot" || settings.fallbackEngine === "bergamot";

  const usesWllama =
    settings.engine === "wllama" || settings.fallbackEngine === "wllama";

  const refreshWllamaStatus = React.useCallback(async () => {
    const mgr = translationClient.getWllamaManager?.();
    if (!mgr) return;
    try {
      const st = await mgr.getModelStatus(settings.wllamaModel, settings.targetLang);
      if (!mountedRef.current) return;
      setWllamaStatus(st);
    } catch {
      // Ignore cache probe failure
    }
  }, [settings.wllamaModel, settings.targetLang]);

  React.useEffect(() => {
    if (!usesWllama) return;
    const mgr = translationClient.getWllamaManager?.();
    if (!mgr) return;
    let active = true;
    mgr
      .getModelStatus(settings.wllamaModel, settings.targetLang)
      .then((st) => {
        if (active) setWllamaStatus(st);
      })
      .catch(() => {});
    const unsub = mgr.subscribe((modelId, st) => {
      if (!active || modelId !== settings.wllamaModel) return;
      const spec =
        typeof getWllamaModelSpec === "function"
          ? getWllamaModelSpec(modelId)
          : null;
      setWllamaStatus((prev) => ({
        modelId,
        name: spec?.name || prev.name,
        license: spec?.license || prev.license,
        supported:
          typeof isWllamaTargetSupported === "function"
            ? isWllamaTargetSupported(modelId, settings.targetLang)
            : prev.supported,
        installed: st.phase === "ready",
        downloading: st.phase === "downloading",
        percent: st.percent || 0,
        downloadedBytes: st.downloadedBytes || 0,
        totalBytes: st.totalBytes || spec?.size || prev.totalBytes,
        loaded: mgr.getActiveModelId?.() === modelId,
        runtimeBackend: st.runtimeBackend ?? prev.runtimeBackend ?? "",
        lastTokPerSec: st.lastTokPerSec ?? prev.lastTokPerSec ?? 0,
        error: st.error || "",
      }));
    });
    return () => {
      active = false;
      unsub();
    };
  }, [usesWllama, settings.wllamaModel, settings.targetLang]);

  const handleDownloadWllama = async () => {
    const mgr = translationClient.getWllamaManager?.();
    if (!mgr) return;
    setWllamaBusy(true);
    try {
      await mgr.downloadModel(settings.wllamaModel);
      if (mountedRef.current) await refreshWllamaStatus();
    } catch (error) {
      if (!mountedRef.current) return;
      if (error?.code === "ERR_WLLAMA_ABORTED") {
        await refreshWllamaStatus();
      } else {
        setWllamaStatus((prev) => ({
          ...prev,
          downloading: false,
          error: String(error?.message ?? error),
        }));
      }
    } finally {
      if (mountedRef.current) setWllamaBusy(false);
    }
  };

  const handleCancelWllamaDownload = () => {
    const mgr = translationClient.getWllamaManager?.();
    mgr?.cancelDownload?.(settings.wllamaModel);
  };

  const handleRemoveWllama = async () => {
    const mgr = translationClient.getWllamaManager?.();
    if (!mgr) return;
    setWllamaBusy(true);
    try {
      await mgr.removeModel(settings.wllamaModel);
      if (mountedRef.current) await refreshWllamaStatus();
    } finally {
      if (mountedRef.current) setWllamaBusy(false);
    }
  };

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
    setLocalScan((prev) => ({ ...prev, loading: true }));
    detectLocalModels(host, settings.endpointUrl)
      .then((res) => {
        if (!active) return;
        setLocalScan({
          loading: false,
          models: res.models || [],
          detectedEngines: res.detectedEngines || [],
          diagnostics: res.diagnostics || [],
          via: res.via || "",
          backendUnavailable: Boolean(res.backendUnavailable),
          scanned: true,
        });
      })
      .catch(() => {
        if (!active) return;
        setLocalScan({
          loading: false,
          models: [],
          detectedEngines: [],
          diagnostics: [],
          via: "",
          backendUnavailable: false,
          scanned: true,
        });
      });
    return () => {
      active = false;
    };
  }, [usesLocalLlm]);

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
  const displayLabel =
    DISPLAY_MODES[settings.displayMode] || DISPLAY_MODES.replace;
  const uiLangLabel = UI_LANGS[settings.uiLang] || UI_LANGS.auto;
  const wllamaModelLabel =
    WLLAMA_MODEL_LABELS[settings.wllamaModel] ||
    WLLAMA_MODEL_LABELS["plamo-3-translate-0.8b-q3"];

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
          "MyMemory는 설정 없이 바로 동작합니다(원문이 외부 API로 전송). 오프라인 로컬 번역기(Firefox Bergamot), 오프라인 경량 LLM(wllama · PLaMo 3 / Hy-MT3), 또는 로컬 LLM을 선택하면 원문을 외부로 보내지 않고 번역합니다.",
          "MyMemory works out of the box (sends thought text externally). Choose Offline Local NMT (Firefox Bergamot), Offline Lightweight LLM (wllama · PLaMo 3 / Hy-MT3), or Local LLM to keep translations fully local.",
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
      usesWllama
        ? h(ui.Row, {
            title: uiLabel(
              "오프라인 GGUF 모델 선택 (wllama)",
              "Offline GGUF model (wllama)",
              settings,
            ),
            description: uiLabel(
              "용량과 속도에 맞춰 온디바이스 번역 모델을 선택하세요. Q3 (464 MB · 추천)와 Q2 (391 MB · 초경량)는 연속 배치로 빠르게 동작하며, Hy-MT3 1.8B는 102개 언어와 Apache-2.0 라이선스를 지원합니다.",
              "Pick an on-device translation model. Q3 (464 MB · Recommended) and Q2 (391 MB · Fastest) run fast with continuous batching; Hy-MT3 1.8B supports 102 languages under Apache-2.0.",
              settings,
            ),
            control: h(
              ui.Select,
              {
                value: settings.wllamaModel,
                onValueChange: (v) => {
                  if (v && VALID_WLLAMA_MODELS.has(v)) {
                    updateSettings({ wllamaModel: v });
                  }
                },
              },
              h(
                ui.SelectTrigger,
                { size: "sm", className: "w-full sm:w-80" },
                h(
                  ui.SelectValue,
                  null,
                  uiLabel(wllamaModelLabel.ko, wllamaModelLabel.en, settings),
                ),
              ),
              h(
                ui.SelectPopup,
                { align: "end", alignItemWithTrigger: false },
                Object.entries(WLLAMA_MODEL_LABELS).map(([id, text]) =>
                  h(
                    ui.SelectItem,
                    { key: id, value: id },
                    uiLabel(text.ko, text.en, settings),
                  ),
                ),
              ),
            ),
          })
        : null,
      usesWllama
        ? h(ui.Row, {
            title: uiLabel(
              "오프라인 GGUF 모델 관리",
              "Offline GGUF model cache",
              settings,
            ),
            description: formatWllamaDescription(wllamaStatus, settings),
            control: h(
              "div",
              { className: "flex items-center gap-2" },
              wllamaStatus.downloading
                ? h(
                    ui.Button,
                    {
                      size: "xs",
                      variant: "outline",
                      onClick: handleCancelWllamaDownload,
                    },
                    uiLabel(
                      `취소 (${wllamaStatus.percent ?? 0}%)`,
                      `Cancel (${wllamaStatus.percent ?? 0}%)`,
                      settings,
                    ),
                  )
                : wllamaStatus.installed
                  ? h(
                      ui.Button,
                      {
                        size: "xs",
                        variant: "outline",
                        disabled: wllamaBusy,
                        onClick: handleRemoveWllama,
                      },
                      uiLabel("모델 삭제", "Remove model", settings),
                    )
                  : h(
                      ui.Button,
                      {
                        size: "xs",
                        variant: "outline",
                        disabled: wllamaBusy || wllamaStatus.supported === false,
                        onClick: handleDownloadWllama,
                      },
                      wllamaStatus.supported === false
                        ? uiLabel("미지원 언어", "Unsupported", settings)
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
