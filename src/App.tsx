import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DuplicatesPanel } from "./components/DuplicatesPanel.tsx";
import { FrequencyCanvas } from "./components/FrequencyCanvas.tsx";
import { ImpulseCanvas } from "./components/ImpulseCanvas.tsx";
import { InspectorPane } from "./components/InspectorPane.tsx";
import { LibraryPane, type SortKey } from "./components/LibraryPane.tsx";
import {
  ToneMapCanvas,
  type ToneMapAxis,
  type ToneMapColorBy,
} from "./components/ToneMapCanvas.tsx";
import { generateDemoLibrary } from "./lib/demoIrs.ts";
import { TRACE_COLORS } from "./lib/dsp.ts";
import {
  analyzeBrowserFiles,
  exportShortlistZip,
  isTauriRuntime,
  pickAndAnalyzeTauriFiles,
  pickAndScanTauriFolder,
} from "./lib/fileSource.ts";
import {
  resolveMobileTabSwipe,
  shouldIgnoreSwipeTarget,
  type MobileTab,
} from "./lib/mobileSwipe.ts";
import {
  createLibrarySnapshot,
  DEFAULT_USER_META,
  loadLibraryCache,
  loadUserMetaMap,
  mergeLibraryItems,
  parseLibrarySnapshot,
  saveLibraryCache,
  saveUserMetaMap,
} from "./lib/storage.ts";
import type {
  IrAnalysis,
  IrUserMeta,
  SmoothingMode,
  StompFilterSettings,
} from "./lib/types.ts";

type AnalyzerTab = "frequency" | "impulse" | "tonemap" | "duplicates";

const INITIAL_DEMO_IRS = generateDemoLibrary();

export function App() {
  const [items, setItems] = useState<IrAnalysis[]>(INITIAL_DEMO_IRS);
  const [rootFolder, setRootFolder] = useState<string | null>(null);
  const rawBuffersRef = useRef<Map<string, Uint8Array>>(new Map());

  const [pinnedIds, setPinnedIds] = useState<string[]>(() =>
    INITIAL_DEMO_IRS.slice(0, 2).map((d) => d.id)
  );
  const [focusedId, setFocusedId] = useState<string | null>(
    () => INITIAL_DEMO_IRS[0]?.id ?? null
  );
  const [referenceId, setReferenceId] = useState<string | null>(
    () => INITIAL_DEMO_IRS[0]?.id ?? null
  );

  const [userMeta, setUserMeta] = useState<Record<string, IrUserMeta>>(() =>
    loadUserMetaMap()
  );

  // Filters & sorting
  const [search, setSearch] = useState("");
  const [packFilter, setPackFilter] = useState("");
  const [speakerFilter, setSpeakerFilter] = useState("");
  const [micFilter, setMicFilter] = useState("");
  const [badgeFilter, setBadgeFilter] = useState("");
  const [onlyShortlist, setOnlyShortlist] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("name");

  // Visualizer state
  const [analyzerTab, setAnalyzerTab] = useState<AnalyzerTab>("frequency");
  const [smoothing, setSmoothing] = useState<SmoothingMode>("oct6");
  const [deltaMode, setDeltaMode] = useState(false);
  const [levelMatched, setLevelMatched] = useState(true);
  const [stompFilter, setStompFilter] = useState<StompFilterSettings>({
    enabled: false,
    loCutHz: 20,
    hiCutHz: 20000,
  });

  // Stage 2: Tone Map & Duplicates state
  const [mapXAxis, setMapXAxis] = useState<ToneMapAxis>("brightness");
  const [mapYAxis, setMapYAxis] = useState<ToneMapAxis>("mids");
  const [mapColorBy, setMapColorBy] = useState<ToneMapColorBy>("speaker");
  const [mapShowGhosts, setMapShowGhosts] = useState(true);
  const [dupThresholdDb, setDupThresholdDb] = useState(1.4);

  // Mobile / responsive state
  const [mobileTab, setMobileTab] = useState<MobileTab>("analyzer");
  const [tabletInspectorOpen, setTabletInspectorOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(
    "Loaded 13 demo IRs — drop a .wav folder or click Open Folder to explore your library."
  );
  const [isDragging, setIsDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const snapshotInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(
    null
  );

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  // Restore last scanned library from IndexedDB on startup if present
  useEffect(() => {
    let cancelled = false;
    void loadLibraryCache().then((cached) => {
      if (cancelled || !cached || cached.items.length === 0) return;
      setItems(cached.items);
      setRootFolder(cached.rootFolder);
      setPinnedIds(cached.items.slice(0, Math.min(2, cached.items.length)).map((i) => i.id));
      setFocusedId(cached.items[0].id);
      setReferenceId(cached.items[0].id);
      setStatusMsg(
        `Restored ${cached.items.length} cached IRs from your last session.`
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    saveUserMetaMap(userMeta);
  }, [userMeta]);

  const byId = useMemo(() => {
    const map = new Map<string, IrAnalysis>();
    for (const item of items) map.set(item.id, item);
    return map;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      const meta = userMeta[item.id];
      if (onlyShortlist && !meta?.shortlisted) return false;
      if (packFilter && item.metadata.pack !== packFilter) return false;
      if (speakerFilter && item.metadata.speaker !== speakerFilter) return false;
      if (micFilter && item.metadata.mic !== micFilter) return false;
      if (badgeFilter && !item.badges.includes(badgeFilter)) return false;
      if (q) {
        const hay = [
          item.name,
          item.metadata.pack,
          item.metadata.cab ?? "",
          item.metadata.speaker ?? "",
          item.metadata.mic ?? "",
          ...item.badges,
          ...(meta?.tags ?? []),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortKey) {
        case "brightness":
          return b.brightnessIndex - a.brightnessIndex;
        case "mids":
          return b.midContourIndex - a.midContourIndex;
        case "centroid":
          return b.spectralCentroidHz - a.spectralCentroidHz;
        case "predelay":
          return b.timeDomain.preDelayMs - a.timeDomain.preDelayMs;
        case "duration":
          return b.durationMs - a.durationMs;
        default:
          return a.name.localeCompare(b.name);
      }
    });
    return sorted;
  }, [
    items,
    userMeta,
    search,
    packFilter,
    speakerFilter,
    micFilter,
    badgeFilter,
    onlyShortlist,
    sortKey,
  ]);

  const filteredIdSet = useMemo(
    () => new Set(filteredItems.map((i) => i.id)),
    [filteredItems]
  );

  const shortlistedIrs = useMemo(
    () => items.filter((i) => userMeta[i.id]?.shortlisted),
    [items, userMeta]
  );

  const pinnedIrs = useMemo(
    () =>
      pinnedIds
        .map((id) => byId.get(id))
        .filter((x): x is IrAnalysis => Boolean(x)),
    [pinnedIds, byId]
  );

  const focusedIr = focusedId ? byId.get(focusedId) ?? null : null;

  const ingestNewItems = useCallback(
    (
      incoming: IrAnalysis[],
      label: string,
      newRootFolder: string | null,
      buffers?: Map<string, Uint8Array>,
      persistCache = true
    ) => {
      if (incoming.length === 0) {
        setStatusMsg(`No valid .wav IR files found in ${label}.`);
        return;
      }
      setItems(incoming);
      setRootFolder(newRootFolder);
      rawBuffersRef.current = buffers ?? new Map();
      setPinnedIds(
        incoming.slice(0, Math.min(2, incoming.length)).map((i) => i.id)
      );
      setFocusedId(incoming[0].id);
      setReferenceId(incoming[0].id);
      setPackFilter("");
      setSpeakerFilter("");
      setMicFilter("");
      setBadgeFilter("");
      setStatusMsg(`Analyzed ${incoming.length} IRs from ${label}.`);
      if (persistCache) {
        void saveLibraryCache(incoming, newRootFolder);
      }
    },
    []
  );

  const appendNewItems = useCallback(
    (
      incoming: IrAnalysis[],
      label: string,
      buffers?: Map<string, Uint8Array>
    ) => {
      if (incoming.length === 0) {
        setStatusMsg(`No valid .wav IR files found in ${label}.`);
        return;
      }

      const { merged, addedCount, replacedDemo } = mergeLibraryItems(
        items,
        incoming
      );
      if (replacedDemo) {
        setRootFolder(null);
        rawBuffersRef.current = new Map(buffers ?? []);
      } else if (buffers) {
        for (const [k, v] of buffers.entries()) {
          rawBuffersRef.current.set(k, v);
        }
      }

      setItems(merged);
      setFocusedId(incoming[0].id);

      if (replacedDemo) {
        setPinnedIds(
          incoming.slice(0, Math.min(2, incoming.length)).map((i) => i.id)
        );
        setReferenceId(incoming[0].id);
        setPackFilter("");
        setSpeakerFilter("");
        setMicFilter("");
        setBadgeFilter("");
      } else {
        setPinnedIds((prev) => {
          const next = [...prev];
          for (const item of incoming) {
            if (next.length >= 6) break;
            if (!next.includes(item.id)) next.push(item.id);
          }
          return next;
        });
      }

      const total = merged.length;
      setStatusMsg(
        replacedDemo
          ? `Loaded ${incoming.length} IR(s) from ${label}.`
          : `Added ${addedCount} IR(s) from ${label} (${total} total in library).`
      );
      void saveLibraryCache(merged, replacedDemo ? null : rootFolder);
    },
    [items, rootFolder]
  );

  const handleOpenFolder = async () => {
    if (isTauriRuntime()) {
      try {
        setStatusMsg("Opening folder picker...");
        const res = await pickAndScanTauriFolder((msg) => setStatusMsg(msg));
        if (!res) {
          setStatusMsg(null);
          return;
        }
        ingestNewItems(res.report.items, "selected folder", res.rootFolder);
      } catch (err) {
        setStatusMsg(`Folder scan error: ${String(err)}`);
      }
      return;
    }
    folderInputRef.current?.click();
  };

  const handleOpenFiles = async () => {
    if (isTauriRuntime()) {
      try {
        setStatusMsg("Opening file browser...");
        const res = await pickAndAnalyzeTauriFiles((msg) => setStatusMsg(msg));
        if (!res) {
          setStatusMsg(null);
          return;
        }
        appendNewItems(res.report.items, "selected files", res.rawBuffers);
      } catch (err) {
        setStatusMsg(`File load error: ${String(err)}`);
      }
      return;
    }
    filesInputRef.current?.click();
  };

  const handleBrowserFileList = async (
    files: FileList | null,
    label: string,
    mode: "replace" | "append" = "replace"
  ) => {
    if (!files || files.length === 0) return;
    setStatusMsg(`Analyzing ${files.length} files...`);
    const res = await analyzeBrowserFiles(files, (done, total) => {
      setStatusMsg(`Analyzing ${done} / ${total} WAV files...`);
    });
    if (mode === "append") {
      appendNewItems(res.report.items, label, res.rawBuffers);
    } else {
      ingestNewItems(res.report.items, label, null, res.rawBuffers);
    }
  };

  const handleTogglePin = (id: string) => {
    setPinnedIds((prev) => {
      if (prev.includes(id)) {
        const next = prev.filter((x) => x !== id);
        if (referenceId === id) setReferenceId(next[0] ?? null);
        return next;
      }
      if (prev.length >= 6) {
        return [...prev.slice(1), id];
      }
      if (!referenceId) setReferenceId(id);
      return [...prev, id];
    });
  };

  const handleComparePair = (targetId: string, matchId: string) => {
    setPinnedIds([targetId, matchId]);
    setReferenceId(targetId);
    setFocusedId(matchId);
    setAnalyzerTab("frequency");
    setDeltaMode(true);
    if (window.innerWidth < 760) setMobileTab("analyzer");
  };

  const handleOverlayCluster = (memberIds: string[]) => {
    const slice = memberIds.slice(0, 6);
    setPinnedIds(slice);
    setReferenceId(slice[0] ?? null);
    setFocusedId(slice[0] ?? null);
    setDeltaMode(true);
    setAnalyzerTab("frequency");
  };

  const handleUpdateUserMeta = (id: string, patch: Partial<IrUserMeta>) => {
    setUserMeta((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? DEFAULT_USER_META), ...patch },
    }));
  };

  const handleExportShortlistZip = async () => {
    try {
      setStatusMsg("Packaging shortlisted IRs into ZIP...");
      const res = await exportShortlistZip({
        shortlisted: shortlistedIrs,
        rootFolder,
        rawBuffers: rawBuffersRef.current,
      });
      if (res.exportedCount === 0) {
        setStatusMsg("Shortlist export cancelled.");
      } else {
        setStatusMsg(
          `Exported ${res.exportedCount} shortlisted IRs to ${res.destination} (ready for VoidX-Control).`
        );
      }
    } catch (err) {
      setStatusMsg(`Export failed: ${String(err)}`);
    }
  };

  const handleExportSnapshot = () => {
    const json = createLibrarySnapshot(userMeta);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "cabscope-library-snapshot.json";
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg(
      "Exported tags & shortlist snapshot (transfer between Desktop & Android)."
    );
  };

  const handleImportSnapshot = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseLibrarySnapshot(text);
      setUserMeta((prev) => ({ ...prev, ...imported }));
      setStatusMsg(`Imported ${Object.keys(imported).length} IR annotations.`);
    } catch (err) {
      setStatusMsg(`Snapshot import failed: ${String(err)}`);
    }
  };

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        void handleBrowserFileList(e.dataTransfer.files, "dropped files");
      }}
    >
      {/* Hidden browser inputs */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // @ts-expect-error webkitdirectory is standard in Chromium/WebKit/Gecko
        webkitdirectory=""
        style={{ display: "none" }}
        onChange={(e) => {
          void handleBrowserFileList(e.target.files, "folder");
          e.target.value = "";
        }}
      />
      <input
        ref={filesInputRef}
        type="file"
        accept=".wav,audio/wav"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          void handleBrowserFileList(e.target.files, "WAV selection", "append");
          e.target.value = "";
        }}
      />
      <input
        ref={snapshotInputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: "none" }}
        onChange={(e) => {
          void handleImportSnapshot(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />

      {/* Top Studio Bar */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path
                d="M1.5 11.5C3.2 11.5 4 4.5 6.2 4.5C8.4 4.5 9.2 9.2 11.4 7.8C13 6.8 13.8 10.5 14.5 11.5"
                stroke="#e59a3c"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <h1 className="brand-title">CabScope</h1>
          <span className="brand-status" title={statusMsg ?? undefined}>
            {statusMsg || "IR Library Analyzer"}
          </span>
        </div>

        <div className="topbar-actions" ref={menuRef}>
          <button
            id="btn-topbar-menu"
            type="button"
            className={`menu-trigger ${menuOpen ? "active" : ""}`}
            aria-label="Library actions menu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <circle cx="8" cy="3" r="1.4" />
              <circle cx="8" cy="8" r="1.4" />
              <circle cx="8" cy="13" r="1.4" />
            </svg>
          </button>

          {menuOpen && (
            <div className="menu-dropdown" role="menu">
              <button
                id="btn-open-folder"
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  void handleOpenFolder();
                }}
              >
                <span className="menu-item-main">Open Folder</span>
                <span className="menu-item-sub">Scan folder &amp; subfolders</span>
              </button>
              <button
                id="btn-open-files"
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  void handleOpenFiles();
                }}
              >
                <span className="menu-item-main">+ WAVs</span>
                <span className="menu-item-sub">Add files to current library</span>
              </button>

              <div className="menu-divider" />

              <button
                id="btn-export-zip"
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  void handleExportShortlistZip();
                }}
              >
                <span className="menu-item-row">
                  <span className="menu-item-main">Export ZIP</span>
                  <span className="menu-badge mono">{shortlistedIrs.length}</span>
                </span>
                <span className="menu-item-sub">Bundle shortlisted IRs</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  handleExportSnapshot();
                }}
              >
                <span className="menu-item-main">Sync Out</span>
                <span className="menu-item-sub">Export tags &amp; shortlist JSON</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  snapshotInputRef.current?.click();
                }}
              >
                <span className="menu-item-main">Sync In</span>
                <span className="menu-item-sub">Import tags &amp; shortlist JSON</span>
              </button>

              <div className="menu-divider" />

              <button
                id="btn-demo-pack"
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  ingestNewItems(generateDemoLibrary(), "Demo Pack", null, undefined, false);
                }}
              >
                <span className="menu-item-main">Load Demo Pack</span>
                <span className="menu-item-sub">13 synthetic test IRs</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Responsive Workbench */}
      <main
        className={`workbench tab-${mobileTab} ${
          tabletInspectorOpen ? "show-inspector" : ""
        }`}
        onTouchStart={(e) => {
          if (window.innerWidth >= 760) return;
          if (e.touches.length !== 1 || shouldIgnoreSwipeTarget(e.target)) {
            swipeStartRef.current = null;
            return;
          }
          const t = e.touches[0];
          swipeStartRef.current = {
            x: t.clientX,
            y: t.clientY,
            time: Date.now(),
          };
        }}
        onTouchMove={(e) => {
          if (e.touches.length !== 1) {
            swipeStartRef.current = null;
          }
        }}
        onTouchCancel={() => {
          swipeStartRef.current = null;
        }}
        onTouchEnd={(e) => {
          const start = swipeStartRef.current;
          swipeStartRef.current = null;
          if (!start || window.innerWidth >= 760) return;
          const t = e.changedTouches[0];
          if (!t) return;
          const nextTab = resolveMobileTabSwipe(mobileTab, {
            dx: t.clientX - start.x,
            dy: t.clientY - start.y,
            durationMs: Date.now() - start.time,
          });
          if (nextTab !== mobileTab) {
            setMobileTab(nextTab);
          }
        }}
      >
        <LibraryPane
          items={items}
          filteredItems={filteredItems}
          pinnedIds={pinnedIds}
          focusedId={focusedId}
          userMeta={userMeta}
          search={search}
          onSearchChange={setSearch}
          packFilter={packFilter}
          onPackFilterChange={setPackFilter}
          speakerFilter={speakerFilter}
          onSpeakerFilterChange={setSpeakerFilter}
          micFilter={micFilter}
          onMicFilterChange={setMicFilter}
          badgeFilter={badgeFilter}
          onBadgeFilterChange={setBadgeFilter}
          onlyShortlist={onlyShortlist}
          shortlistCount={shortlistedIrs.length}
          onToggleOnlyShortlist={() => setOnlyShortlist((v) => !v)}
          sortKey={sortKey}
          onSortKeyChange={setSortKey}
          onSelectIr={(id) => {
            setFocusedId(id);
            if (window.innerWidth < 760) setMobileTab("inspector");
          }}
          onTogglePin={handleTogglePin}
          onToggleStar={(id) => {
            const next = !(userMeta[id]?.shortlisted ?? false);
            handleUpdateUserMeta(id, { shortlisted: next, starred: next });
          }}
        />

        {/* Center Analyzer Stage */}
        <section className="pane pane-analyzer" aria-label="Acoustic Visualizer">
          <div className="analyzer-toolbar">
            <div className="toolbar-cluster">
              <div className="seg-group" role="tablist" aria-label="Visualizer view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={analyzerTab === "frequency"}
                  className={`seg-btn ${analyzerTab === "frequency" ? "active" : ""}`}
                  onClick={() => setAnalyzerTab("frequency")}
                >
                  Frequency
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={analyzerTab === "impulse"}
                  className={`seg-btn ${analyzerTab === "impulse" ? "active" : ""}`}
                  onClick={() => setAnalyzerTab("impulse")}
                >
                  Impulse
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={analyzerTab === "tonemap"}
                  className={`seg-btn ${analyzerTab === "tonemap" ? "active" : ""}`}
                  onClick={() => setAnalyzerTab("tonemap")}
                >
                  Tone Map
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={analyzerTab === "duplicates"}
                  className={`seg-btn ${analyzerTab === "duplicates" ? "active" : ""}`}
                  onClick={() => setAnalyzerTab("duplicates")}
                >
                  Duplicates
                </button>
              </div>

              {analyzerTab === "frequency" && (
                <div className="seg-group" aria-label="Octave smoothing">
                  {(
                    [
                      ["raw", "Raw"],
                      ["oct12", "1/12"],
                      ["oct6", "1/6"],
                      ["oct3", "1/3"],
                    ] as Array<[SmoothingMode, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`seg-btn ${smoothing === val ? "active" : ""}`}
                      onClick={() => setSmoothing(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {analyzerTab === "tonemap" && (
                <>
                  <select
                    className="select"
                    value={mapXAxis}
                    onChange={(e) => setMapXAxis(e.target.value as ToneMapAxis)}
                    aria-label="Tone Map X axis"
                  >
                    <option value="brightness">X: Brightness</option>
                    <option value="centroid">X: Centroid Hz</option>
                    <option value="tightness">X: Low Tightness</option>
                  </select>
                  <select
                    className="select"
                    value={mapYAxis}
                    onChange={(e) => setMapYAxis(e.target.value as ToneMapAxis)}
                    aria-label="Tone Map Y axis"
                  >
                    <option value="mids">Y: Mid Contour</option>
                    <option value="tightness">Y: Low Tightness</option>
                    <option value="tail">Y: Decay Tail</option>
                  </select>
                  <select
                    className="select"
                    value={mapColorBy}
                    onChange={(e) => setMapColorBy(e.target.value as ToneMapColorBy)}
                    aria-label="Tone Map color by"
                  >
                    <option value="speaker">Color: Speaker</option>
                    <option value="mic">Color: Mic</option>
                    <option value="pack">Color: Pack</option>
                    <option value="phase">Color: MPT / Raw</option>
                    <option value="shortlist">Color: Shortlist</option>
                  </select>
                  <button
                    type="button"
                    className={`btn btn-sm ${mapShowGhosts ? "btn-active" : ""}`}
                    onClick={() => setMapShowGhosts((v) => !v)}
                    title="Show filtered-out IRs faintly for context"
                  >
                    Show Context
                  </button>
                </>
              )}
            </div>

            <div className="toolbar-cluster">
              {analyzerTab === "frequency" && (
                <>
                  <button
                    type="button"
                    className={`btn btn-sm ${deltaMode ? "btn-active" : ""}`}
                    onClick={() => setDeltaMode((v) => !v)}
                    title="Plot curves relative to the Reference IR (0 dB baseline)"
                  >
                    Delta Ref
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${levelMatched ? "btn-active" : ""}`}
                    onClick={() => setLevelMatched((v) => !v)}
                    title="Normalize curve display to 100 Hz – 6 kHz mean for fair tonal comparison"
                  >
                    Level Match
                  </button>
                </>
              )}
              <button
                type="button"
                className={`btn btn-sm tablet-only-btn ${
                  tabletInspectorOpen ? "btn-active" : ""
                }`}
                onClick={() => setTabletInspectorOpen((v) => !v)}
              >
                Inspector
              </button>
            </div>
          </div>

          {/* Pinned Comparison Strip */}
          {analyzerTab !== "duplicates" && (
            <div className="pinned-strip">
              {pinnedIrs.length === 0 ? (
                <span style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                  Click numbered checkboxes in the Library (or Shift+Click dots on the Tone Map) to pin up to 6 IRs.
                </span>
              ) : (
                pinnedIrs.map((ir, idx) => {
                  const isRef =
                    deltaMode &&
                    (referenceId === ir.id || (!referenceId && idx === 0));
                  return (
                    <div
                      key={ir.id}
                      className={`pinned-pill ${isRef ? "ref" : ""}`}
                    >
                      <span
                        className="pinned-swatch"
                        style={{
                          background: TRACE_COLORS[idx % TRACE_COLORS.length],
                        }}
                      />
                      <span
                        className="pinned-label"
                        style={{ cursor: "pointer" }}
                        onClick={() => setFocusedId(ir.id)}
                        title={ir.name}
                      >
                        {ir.name}
                      </span>
                      {deltaMode && (
                        <button
                          type="button"
                          className="pinned-action mono"
                          style={isRef ? { color: "var(--accent)" } : undefined}
                          onClick={() => setReferenceId(ir.id)}
                          title="Use as 0 dB Delta Reference"
                        >
                          {isRef ? "REF" : "ref"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="pinned-action"
                        onClick={() => handleTogglePin(ir.id)}
                        title="Unpin"
                      >
                        ×
                      </button>
                    </div>
                  );
                })
              )}
              {pinnedIrs.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setPinnedIds([])}
                >
                  Clear
                </button>
              )}
            </div>
          )}

          {/* Main Visualizer Stage */}
          <div
            className={`canvas-stage ${
              analyzerTab === "tonemap"
                ? "canvas-stage-tonemap"
                : analyzerTab === "duplicates"
                  ? "canvas-stage-duplicates"
                  : ""
            }`}
          >
            {analyzerTab === "frequency" && (
              <FrequencyCanvas
                pinnedIrs={pinnedIrs}
                focusedIr={focusedIr}
                referenceId={referenceId}
                deltaMode={deltaMode}
                levelMatched={levelMatched}
                smoothing={smoothing}
                stompFilter={stompFilter}
              />
            )}
            {analyzerTab === "impulse" && (
              <ImpulseCanvas pinnedIrs={pinnedIrs} focusedIr={focusedIr} />
            )}
            {analyzerTab === "tonemap" && (
              <ToneMapCanvas
                allItems={items}
                filteredIds={filteredIdSet}
                pinnedIds={pinnedIds}
                focusedId={focusedId}
                userMeta={userMeta}
                xAxis={mapXAxis}
                yAxis={mapYAxis}
                colorBy={mapColorBy}
                showGhosts={mapShowGhosts}
                onFocusIr={(id) => setFocusedId(id)}
                onTogglePin={handleTogglePin}
              />
            )}
            {analyzerTab === "duplicates" && (
              <DuplicatesPanel
                items={items}
                thresholdDb={dupThresholdDb}
                onThresholdChange={setDupThresholdDb}
                userMeta={userMeta}
                onOverlayCluster={handleOverlayCluster}
                onFocusIr={(id) => setFocusedId(id)}
                onToggleShortlist={(id) => {
                  const next = !(userMeta[id]?.shortlisted ?? false);
                  handleUpdateUserMeta(id, { shortlisted: next, starred: next });
                }}
              />
            )}
          </div>

          {/* Hi/Lo Cut Interactive Filter Preview */}
          {analyzerTab === "frequency" && (
            <div className="stomp-bar">
              <div className="stomp-label">
                <button
                  type="button"
                  className={`btn btn-sm ${stompFilter.enabled ? "btn-active" : ""}`}
                  onClick={() =>
                    setStompFilter((f) => ({ ...f, enabled: !f.enabled }))
                  }
                >
                  {stompFilter.enabled ? "ON" : "OFF"}
                </button>
                <span>Preview Hi/Lo Cut filter</span>
              </div>

              <div className="slider-control">
                <label htmlFor="lo-cut-slider">Lo Cut</label>
                <input
                  id="lo-cut-slider"
                  type="range"
                  min={20}
                  max={1000}
                  step={5}
                  value={stompFilter.loCutHz}
                  onChange={(e) =>
                    setStompFilter((f) => ({
                      ...f,
                      enabled: true,
                      loCutHz: Number(e.target.value),
                    }))
                  }
                />
                <span className="slider-val mono">{stompFilter.loCutHz} Hz</span>
              </div>

              <div className="slider-control">
                <label htmlFor="hi-cut-slider">Hi Cut</label>
                <input
                  id="hi-cut-slider"
                  type="range"
                  min={2000}
                  max={20000}
                  step={100}
                  value={stompFilter.hiCutHz}
                  onChange={(e) =>
                    setStompFilter((f) => ({
                      ...f,
                      enabled: true,
                      hiCutHz: Number(e.target.value),
                    }))
                  }
                />
                <span className="slider-val mono">
                  {(stompFilter.hiCutHz / 1000).toFixed(1)} kHz
                </span>
              </div>
            </div>
          )}
        </section>

        <InspectorPane
          ir={focusedIr}
          allItems={items}
          userMeta={focusedIr ? userMeta[focusedIr.id] : undefined}
          onUpdateUserMeta={handleUpdateUserMeta}
          onFocusIr={(id) => setFocusedId(id)}
          onComparePair={handleComparePair}
        />
      </main>

      {/* Android / Mobile Bottom Tab Navigation */}
      <nav className="mobile-nav" aria-label="Mobile Navigation">
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === "library" ? "active" : ""}`}
          onClick={() => setMobileTab("library")}
        >
          Library ({items.length})
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === "inspector" ? "active" : ""}`}
          onClick={() => setMobileTab("inspector")}
        >
          Inspector
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${mobileTab === "analyzer" ? "active" : ""}`}
          onClick={() => setMobileTab("analyzer")}
        >
          Analyzer ({pinnedIds.length})
        </button>
      </nav>

      {isDragging && (
        <div className="drop-overlay">
          <div className="drop-box">
            <div style={{ fontSize: 16, fontWeight: 600, color: "var(--accent)" }}>
              Drop .wav Impulse Responses to Analyze
            </div>
            <div style={{ marginTop: 6, color: "var(--ink-secondary)" }}>
              Supports 16 / 24 / 32-bit PCM &amp; Float · 44.1 / 48 / 96 kHz · Mono &amp; Stereo
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
