import { safeRandomUUID } from "./platform-crypto";
import {
  MarkdownView,
  Notice,
  Platform,
  Plugin,
  TFile,
  addIcon,
  normalizePath,
  requestUrl,
  type Editor,
  type MarkdownFileInfo,
  type ObsidianProtocolData,
  type TAbstractFile,
} from "obsidian";
import { CRISP_ASR_ICON_ID, ICON_BARS_SCALE_MIDDLE_SVG } from "./icon";
import { synthesizeGeminiSpeech, type GeminiTtsOptions } from "./gemini-tts";
import {
  HtmlAudioSink,
  ReadAloudSession,
  type ReadAloudStatus,
} from "./read-aloud";
import {
  markdownFromLine,
  markdownToSpeechText,
  splitSpeechChunks,
} from "./tts-text";
import {
  providerDisplayName,
  requestAiText,
  type AiHttpRequest,
  type AiHttpResponse,
} from "./ai-provider";
import {
  runAiProcessing,
  type AiProcessMode,
  type ProcessingMetadata,
} from "./ai-processing";
import { requireAsrLicense } from "./license-gate";
import { inheritSiblingLicense, verifyLicenseCode } from "./license";
import {
  decodeAudioToPcmWav,
  geminiUploadMimeType,
  isAudioPath,
  needsTranscoding,
} from "./audio";
import { LivePcmCapture } from "./audio-capture";
import {
  listMicrophoneDevices,
  microphoneAvailability,
  preservePreferredMicrophone,
  subscribeToMicrophoneChanges,
  type MicrophoneDevice,
} from "./audio-input";
import {
  CRISP_ASR_VIEW_TYPE,
  CrispAsrView,
} from "./asr-view";
import { transcribeFlash } from "./doubao-service";
import {
  transcribeGeminiFile,
  runGeminiConnectionProbe,
} from "./gemini-file-service";
import {
  transcribeMimoFile,
  runMimoConnectionProbe,
} from "./mimo-file-service";
import type { FlashResponse } from "./flash-client";
import {
  buildSidecarPath,
  findAudioLinkNearCursor,
  matchesAutoTranscribeScope,
  resolveProtocolAction,
} from "./file-routing";
import { FlashAccessError, runConnectionProbe } from "./flash-client";
import { transcribePcmViaStreaming } from "./streaming-file-client";
import {
  LiveAudioRecorder,
  assertLiveRecordingSupported,
} from "./live-recorder";
import {
  closeLiveResources,
  finishLiveResources,
  startLiveResources,
} from "./live-session";
import { CrispAsrLiveStrip } from "./live-strip";
import {
  SerializedPersistence,
  renderRecoveredTranscript,
  shouldCheckpointDraft,
  type PersistedLiveDraft,
} from "./live-draft";
import { MicrophoneTestSession } from "./microphone-test";
import { AsrServiceError, toAsrServiceError } from "./service-error";
import { CrispAsrSettingTab } from "./settings-tab";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  type CrispAsrSettings,
  type PersistedFileJob,
} from "./settings";
import { DoubaoStreamingClient } from "./streaming-client";
import { DoubaoMobileRecorderClient } from "./doubao-mobile-client";
import { GeminiStreamingClient } from "./gemini-streaming-client";
import { SmartProcessingModal } from "./smart-modal";
import { runCreationWorkflow } from "./creation-workflow";
import { resolveDictationProfile, type DictationProfileId } from "./dictation-profile";
import { buildRecognitionEnhancement, type RecognitionEnhancement } from "./recognition-context";
import { renderMarkedTranscript, type LiveMarker, type LiveMarkerType } from "./live-markers";
import {
  extractLatestTranscript,
  renderSmartResultNote,
  upsertSmartResult,
} from "./smart-note";
import { TranscriptionQueue } from "./transcription-queue";
import { UntranscribedAudioModal } from "./untranscribed-modal";
import {
  extractTranscriptResult,
  formatLocalDate,
  formatLocalMinute,
  renderAsrFrontmatter,
  renderLiveTranscriptBlock,
  renderTranscriptNote,
  TranscriptAccumulator,
  type TranscriptUtterance,
  extractSpeakerNumbers,
  renameSpeakerLabels,
  renderSpeakerTranscript,
} from "./transcript";
import { SpeakerRenameModal } from "./speaker-rename-modal";
import { t } from "./i18n";

const MAX_AUDIO_BYTES = 100 * 1024 * 1024;

export function isMobileEnvironment(): boolean {
  try {
    if (typeof Platform !== "undefined" && typeof Platform.isMobile === "boolean") {
      return Platform.isMobile;
    }
  } catch {}
  if (typeof window !== "undefined" && Boolean((window as any).app?.isMobile)) {
    return true;
  }
  return typeof process === "undefined" || !process.versions?.node;
}

type UiMode =
  | "idle"
  | "connecting"
  | "listening"
  | "finishing"
  | "error";

export interface CrispAsrUiState {
  mode: UiMode;
  status: string;
  preview: string;
  finalized: TranscriptUtterance[];
  targetPath: string | null;
  jobs: PersistedFileJob[];
  microphones: MicrophoneDevice[];
  microphoneWarning: string;
  activeMicrophoneLabel: string;
  microphoneTestMode: "idle" | "testing";
  recoveryDraft: PersistedLiveDraft | null;
  inputLevel: number;
  smartTargetPath: string | null;
  smartMode: "idle" | "processing";
  smartProgress: string;
  markers: LiveMarker[];
  /** 最近一次激活的 Markdown 笔记；焦点移到侧边栏时保留。 */
  readAloudTargetPath: string | null;
  /** 正在朗读时的进度；空闲为 null。 */
  readAloudStatus: ReadAloudStatus | null;
}

/** Where Pulse receives hold-to-dictate text; the session then writes no note. */
export interface MemoDictationSink {
  onState?(state: "connecting" | "listening" | "finishing"): void;
  /** Settled text so far and the not-yet-settled tail. */
  onText?(text: string, preview: string): void;
  /** Called exactly once per started session; text is "" when cancelled before connecting. */
  onDone(result: { text: string; error?: string }): void;
}

interface LiveSession {
  /** Set for Pulse memo dictation: text goes to this sink instead of a note. */
  memo?: MemoDictationSink;
  client: DoubaoStreamingClient | GeminiStreamingClient | DoubaoMobileRecorderClient;
  capture: LivePcmCapture;
  recorder?: LiveAudioRecorder;
  accumulator: TranscriptAccumulator;
  target: TFile | null;
  startedAt: string;
  startedAtMs: number;
  logId?: string;
  draftId: string;
  markers: LiveMarker[];
  provider: "Doubao" | "Gemini";
}

export function findUntranscribedAudio(
  files: readonly { path: string }[],
  processedPaths: readonly string[],
  activeJobPaths: readonly string[],
): string[] {
  const processed = new Set(processedPaths);
  const active = new Set(activeJobPaths);
  return files
    .filter((file) => isAudioPath(file.path))
    .filter((file) => !processed.has(file.path))
    .filter((file) => !active.has(file.path))
    .map((file) => file.path)
    .sort((left, right) => left.localeCompare(right));
}

function sourceAudioPath(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  const wikiLink = trimmed.match(/^!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]$/);
  const path = (wikiLink?.[1] ?? trimmed).trim();
  return isAudioPath(path) ? path : null;
}

export function collectTranscribedAudioPaths<TFileLike extends { path: string }>(
  metadataCache: {
    getFileCache: (file: TFileLike) => {
      frontmatter?: Record<string, unknown>;
    } | null;
  },
  markdownFiles: readonly TFileLike[],
): Set<string> {
  const paths = new Set<string>();
  for (const file of markdownFiles) {
    const path = sourceAudioPath(
      metadataCache.getFileCache(file)?.frontmatter?.source_audio,
    );
    if (path) {
      paths.add(path);
    }
  }
  return paths;
}

const UNRESOLVED_DRAFT_MESSAGE = t("上次的实时转写还没写入，请先在 Crisp ASR 面板中恢复或丢弃", "The last live transcription has not been written yet. Restore or discard it in the Crisp ASR panel first");
const MEMO_SILENCE_MESSAGE =t("录音里没有识别到说话声，录音已保留。如果录的时候说了话，请检查麦克风权限（macOS：系统设置 → 隐私与安全性 → 麦克风）", "No speech was detected in the recording; the recording was kept. If you did speak, check microphone permission (macOS: System Settings → Privacy & Security → Microphone)");

export default class CrispAsrPlugin extends Plugin {
  settings: CrispAsrSettings = { ...DEFAULT_SETTINGS };
  uiState: CrispAsrUiState = {
    mode: "idle",
    status: t("就绪", "Ready"),
    preview: "",
    finalized: [],
    targetPath: null,
    jobs: [],
    microphones: [
      { deviceId: "default", label: t("系统默认", "System default") },
    ],
    microphoneWarning: "",
    activeMicrophoneLabel: "",
    microphoneTestMode: "idle",
    recoveryDraft: null,
    inputLevel: 0,
    smartTargetPath: null,
    smartMode: "idle",
    smartProgress: "",
    markers: [],
    readAloudTargetPath: null,
    readAloudStatus: null,
  };

  private readonly listeners = new Set<() => void>();
  private readonly autoTimers = new Set<number>();
  private readonly jobStatuses = new Map<string, PersistedFileJob["status"]>();
  private fileQueue: TranscriptionQueue | null = null;
  /** Key whose flash (极速版) access was refused this session; desktop files then use streaming 2.0. */
  private flashDeniedKey: string | null = null;
  private liveSession: LiveSession | null = null;
  private liveStarting = false;
  private liveStartAbort: AbortController | null = null;
  private liveStopPromise: Promise<void> | null = null;
  private elapsedTimer: number | null = null;
  private statusBar: HTMLElement | null = null;
  private readAloud: ReadAloudSession | null = null;
  private readAloudStatusBar: HTMLElement | null = null;
  private liveStrip: CrispAsrLiveStrip | null = null;
  private smartModal: SmartProcessingModal | null = null;
  private unloaded = false;
  private unsubscribeMicrophoneChanges: (() => void) | null = null;
  private microphoneTest: MicrophoneTestSession | null = null;
  private readonly persistence = new SerializedPersistence<CrispAsrSettings>(
    (settings) => this.writeSettings(settings),
  );
  private lastSaveFailureNoticeAt = 0;
  private draftCheckpointTimer: number | null = null;
  private lastDraftPersistedAt = 0;
  private draftPersistenceWarned = false;
  private restoringDraftId: string | null = null;

  async onload(): Promise<void> {
    this.unloaded = false;
    const persistedSettings = await this.loadData();
    if (persistedSettings === undefined) {
      // loadData() yields null for a missing file and undefined for one it
      // could not parse. Keep the damaged bytes before any save overwrites
      // them with defaults (license code, processed paths, queue).
      await this.preserveUnreadableSettings();
    }
    const legacy = persistedSettings
      && typeof persistedSettings === "object"
      && !Array.isArray(persistedSettings)
      ? persistedSettings as Record<string, unknown>
      : {};
    const legacyResourceId = typeof legacy.resourceId === "string"
      ? legacy.resourceId.trim()
      : "";
    const hasCurrentResourceId = typeof legacy.liveResourceId === "string"
      && legacy.liveResourceId.trim().length > 0;
    const settingsInput = legacyResourceId && !hasCurrentResourceId
      ? { ...legacy, liveResourceId: legacyResourceId }
      : persistedSettings;
    this.settings = normalizeSettings(settingsInput);
    this.uiState.recoveryDraft = this.settings.liveDraft;
    const mediaDevices = window.navigator.mediaDevices;
    if (mediaDevices) {
      this.unsubscribeMicrophoneChanges = subscribeToMicrophoneChanges(
        mediaDevices,
        () => {
          void this.stopMicrophoneTest();
          void this.refreshMicrophones(false);
        },
      );
      void this.refreshMicrophones(false);
    }
    let migratedLegacySettings = Boolean(
      legacyResourceId && !hasCurrentResourceId,
    );
    const legacyApiKey = typeof legacy.accessToken === "string"
      ? legacy.accessToken.trim()
      : "";
    if (!this.settings.apiKeySecretName && legacyApiKey) {
      const secretName = "crisp-asr-api-key";
      if (!this.app.secretStorage.getSecret(secretName)?.trim()) {
        this.app.secretStorage.setSecret(secretName, legacyApiKey);
      }
      this.settings.apiKeySecretName = secretName;
      migratedLegacySettings = true;
    }
    if (migratedLegacySettings) {
      await this.persistSettings();
    }
    this.uiState.jobs = this.settings.fileJobs;
    for (const job of this.settings.fileJobs) {
      this.jobStatuses.set(job.id, job.status);
    }
    this.fileQueue = new TranscriptionQueue(this.settings.fileJobs, {
      run: (job) => this.runFileJob(job),
      persist: async (jobs) => {
        const previous = this.settings.fileJobs;
        this.settings.fileJobs = jobs;
        if (!(await this.persistSettings())) {
          // Otherwise a later settings save would write the rolled-back jobs to disk.
          this.settings.fileJobs = previous;
          throw new Error(t("转写队列保存失败，请重试", "Saving the transcription queue failed. Try again"));
        }
      },
      createId: () => safeRandomUUID(),
      onChange: (jobs) => this.handleQueueChange(jobs),
    });
    this.liveStrip = new CrispAsrLiveStrip(
      this.app.workspace.containerEl.ownerDocument,
      {
        onOpen: () => void this.openView(),
        onStop: () => void this.stopLiveTranscription(),
      },
    );
    try {
      if (typeof addIcon === "function") {
        addIcon(CRISP_ASR_ICON_ID, ICON_BARS_SCALE_MIDDLE_SVG);
      }
    } catch {}
    this.registerView(
      CRISP_ASR_VIEW_TYPE,
      (leaf) => new CrispAsrView(leaf, this),
    );
    this.addRibbonIcon(CRISP_ASR_ICON_ID, t("打开 Crisp ASR", "Open Crisp ASR"), () => {
      void this.openView();
    });
    this.addCommand({
      id: "open",
      name: t("打开转写面板", "Open transcription panel"),
      callback: () => void this.openView(),
    });
    this.addCommand({
      id: "start-live-transcription",
      name: t("开始实时听写", "Start live dictation"),
      callback: () => void this.startLiveTranscription(),
    });
    this.addCommand({
      id: "stop-live-transcription",
      name: t("结束实时听写并写入笔记", "Stop live dictation and write to note"),
      checkCallback: (checking) => {
        const available = this.liveSession !== null;
        if (available && !checking) {
          void this.stopLiveTranscription();
        }
        return available;
      },
    });
    this.addCommand({
      id: "transcribe-active-audio",
      name: t("转写当前音频文件", "Transcribe current audio file"),
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const available = file instanceof TFile && isAudioPath(file.path);
        if (available && !checking) {
          void this.transcribeFile(file);
        }
        return available;
      },
    });
    this.addCommand({
      id: "scan-untranscribed-recordings",
      name: t("扫描未转写录音并转写", "Scan and transcribe untranscribed recordings"),
      callback: () => void this.scanUntranscribedRecordings(),
    });
    this.addCommand({
      id: "transcribe-audio-near-cursor",
      name: t("转写光标附近的音频附件", "Transcribe audio attachment near cursor"),
      editorCallback: (editor, view) => {
        void this.transcribeAudioNearCursor(editor, view);
      },
    });
    this.addCommand({
      id: "test-connection",
      name: t("测试语音识别连接", "Test speech recognition connection"),
      callback: () => void this.testConnection(),
    });
    this.addCommand({
      id: "test-ai-connection",
      name: t("测试 AI 文本处理连接", "Test AI text processing connection"),
      callback: () => void this.testAiConnection(),
    });
    this.addCommand({
      id: "polish-current-transcript",
      name: t("润色整理当前转写", "Polish current transcript"),
      callback: () => void this.startSmartProcessing("polish"),
    });
    this.addCommand({
      id: "extract-current-transcript",
      name: t("提炼当前转写重点", "Extract highlights from current transcript"),
      callback: () => void this.startSmartProcessing("extract"),
    });
    this.addCommand({
      id: "custom-process-current-transcript",
      name: t("使用自定义 Prompt 处理当前转写", "Process current transcript with custom prompt"),
      callback: () => void this.startSmartProcessing("custom"),
    });
    this.addCommand({
      id: "create-from-current-transcript",
      name: t("从当前转写分阶段创作", "Draft in stages from current transcript"),
      callback: () => void this.startCreationWorkflow(),
    });
    this.addCommand({
      id: "read-aloud",
      name: t("朗读选中文本或当前笔记", "Read selection or current note aloud"),
      callback: () => void this.readAloudActiveNote(),
    });
    this.addCommand({
      id: "read-aloud-toggle-pause",
      name: t("暂停/继续朗读", "Pause/resume reading aloud"),
      checkCallback: (checking) => {
        const available = this.readAloud?.isActive === true;
        if (available && !checking) this.toggleReadAloudPause();
        return available;
      },
    });
    this.addCommand({
      id: "read-aloud-stop",
      name: t("停止朗读", "Stop reading aloud"),
      checkCallback: (checking) => {
        const available = this.readAloud?.isActive === true;
        if (available && !checking) this.readAloud?.stop();
        return available;
      },
    });
    this.addCommand({
      id: "rename-speakers",
      name: t("重命名当前转写的说话人", "Rename speakers in current transcript"),
      callback: () => void this.renameSpeakersInActiveNote(),
    });
    for (const marker of [
      ["important", t("标记重点", "Mark highlight")],
      ["paragraph", t("标记新段落", "Mark new paragraph")],
      ["question", t("标记待确认", "Mark to confirm")],
    ] as const) {
      this.addCommand({
        id: `mark-${marker[0]}`,
        name: marker[1],
        checkCallback: (checking) => {
          const available = this.liveSession !== null;
          if (available && !checking) void this.addLiveMarker(marker[0]);
          return available;
        },
      });
    }
    const protocolHandler = (params: ObsidianProtocolData): void => {
      void this.handleProtocolAction(params);
    };
    this.registerObsidianProtocolHandler("crisp-asr", protocolHandler);
    this.registerObsidianProtocolHandler("crisp-asr-record", protocolHandler);
    this.addSettingTab(new CrispAsrSettingTab(this.app, this));
    this.statusBar = this.addStatusBarItem();
    this.statusBar.addClass("crisp-asr-statusbar");
    this.readAloudStatusBar = this.addStatusBarItem();
    this.readAloudStatusBar.addClass("crisp-asr-statusbar", "mod-clickable");
    this.readAloudStatusBar.setAttr("aria-label", t("点击暂停或继续朗读", "Click to pause or resume reading"));
    // 状态栏贴着窗口底边，提示框默认朝下放不下，会被挤回来盖住状态栏
    this.readAloudStatusBar.setAttr("data-tooltip-position", "top");
    this.readAloudStatusBar.hide();
    this.registerDomEvent(
      this.readAloudStatusBar,
      "click",
      () => this.toggleReadAloudPause(),
    );

    this.registerEvent(this.app.workspace.on(
      "file-menu",
      (menu, file) => {
        if (file instanceof TFile && file.extension === "md") {
          menu.addItem((item) => item
            .setTitle(t("朗读此笔记", "Read this note aloud"))
            .setIcon("volume-2")
            .onClick(() => void this.readAloudFile(file)));
          return;
        }
        if (!(file instanceof TFile) || !isAudioPath(file.path)) {
          return;
        }
        menu.addItem((item) => item
          .setTitle(t("使用 Crisp ASR 转写", "Transcribe with Crisp ASR"))
          .setIcon(CRISP_ASR_ICON_ID)
          .onClick(() => {
            const target = this.app.workspace.getActiveFile();
            void this.transcribeFile(
              file,
              target?.extension === "md" ? target : undefined,
            );
          }));
      },
    ));
    this.registerEvent(this.app.workspace.on(
      "editor-menu",
      (menu, editor) => {
        if (editor.getSelection().trim()) {
          menu.addItem((item) => item
            .setTitle(t("朗读选中文字", "Read selection aloud"))
            .setIcon("volume-2")
            .onClick(() => void this.startReadAloud(editor.getSelection())));
          return;
        }
        menu.addItem((item) => item
          .setTitle(t("朗读全文", "Read whole note aloud"))
          .setIcon("volume-2")
          .onClick(() => void this.startReadAloud(editor.getValue())));
        menu.addItem((item) => item
          .setTitle(t("从光标处朗读", "Read aloud from cursor"))
          .setIcon("text-cursor-input")
          .onClick(() => void this.startReadAloud(
            markdownFromLine(editor.getValue(), editor.getCursor("from").line),
          )));
      },
    ));
    this.registerEvent(this.app.workspace.on(
      "active-leaf-change",
      () => {
        this.refreshReadAloudTarget();
        void this.refreshSmartTarget();
      },
    ));

    this.app.workspace.onLayoutReady(() => {
      if (this.unloaded) {
        return;
      }
      this.registerEvent(this.app.vault.on("create", (file) => {
        this.handleCreatedFile(file);
      }));
      if (this.getFileApiKey()) {
        void this.fileQueue?.start();
      }
      this.refreshReadAloudTarget();
      void this.refreshSmartTarget();
      void this.inheritSiblingLicenseOnce();
    });
    this.updateStatusBar();
    this.notifyMemoViews();
  }

  async onunload(): Promise<void> {
    this.unloaded = true;
    this.notifyMemoViews();
    this.readAloud?.stop();
    this.readAloud = null;
    this.unsubscribeMicrophoneChanges?.();
    this.unsubscribeMicrophoneChanges = null;
    await this.stopMicrophoneTest();
    this.liveStartAbort?.abort();
    this.liveStartAbort = null;
    this.fileQueue?.stop();
    for (const timer of this.autoTimers) {
      window.clearTimeout(timer);
    }
    this.autoTimers.clear();
    const session = this.liveSession;
    if (session) {
      await this.flushLiveDraft(session).catch(() => undefined);
      this.liveSession = null;
      session.recorder?.abort();
      await closeLiveResources(session);
    }
    if (this.elapsedTimer !== null) {
      window.clearInterval(this.elapsedTimer);
      this.elapsedTimer = null;
    }
    this.liveStrip?.destroy();
    this.liveStrip = null;
    this.smartModal?.close();
    this.smartModal = null;
  }

  private async preserveUnreadableSettings(): Promise<void> {
    const dir = this.manifest?.dir;
    if (!dir) {
      return;
    }
    const adapter = this.app.vault.adapter;
    const path = normalizePath(`${dir}/data.json`);
    try {
      if (!(await adapter.exists(path))) {
        return;
      }
      const backup = normalizePath(`${dir}/data.json.unreadable-${Date.now()}`);
      await adapter.copy(path, backup);
      new Notice(
        t(`Crisp ASR：设置文件无法读取，已备份为 ${backup}，当前使用默认设置`, `Crisp ASR: The settings file could not be read. It was backed up as ${backup}, and default settings are in use`),
        12_000,
      );
    } catch (error) {
      console.error("Crisp ASR: failed to back up unreadable settings", error);
    }
  }

  private async readAloudActiveNote(): Promise<void> {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.file) {
      new Notice(t("请先打开一篇 Markdown 笔记。", "Open a Markdown note first."));
      return;
    }
    const selection = view.getMode() === "source"
      ? view.editor.getSelection()
      : activeWindow.getSelection()?.toString() ?? "";
    await this.startReadAloud(selection.trim() ? selection : view.getViewData());
  }

  async startReadAloud(markdown: string): Promise<void> {
    if (!(await requireAsrLicense(this))) return;
    const secretName = this.settings.geminiApiKeySecretName.trim();
    const apiKey = secretName
      ? this.app.secretStorage.getSecret(secretName)?.trim()
      : "";
    if (!apiKey) {
      new Notice(t("请先在 Crisp ASR 设置的【朗读】里选择 Gemini API Key。", "Select a Gemini API key under Read aloud in Crisp ASR settings first."));
      return;
    }
    const chunks = splitSpeechChunks(markdownToSpeechText(markdown), {
      firstMaxChars: 80,
      maxChars: 300,
    });
    if (chunks.length === 0) {
      new Notice(t("没有可朗读的文字。", "There is no text to read aloud."));
      return;
    }
    this.readAloud?.stop();
    const options: GeminiTtsOptions = {
      model: this.settings.ttsModel,
      voice: this.settings.ttsVoice,
      style: this.settings.ttsStyle,
    };
    const session: ReadAloudSession = new ReadAloudSession(chunks, {
      synthesize: (text) => this.synthesizeWithRetry(apiKey, text, options),
      sink: new HtmlAudioSink(),
      onStatus: (status) => this.renderReadAloudStatus(session, status),
      prefetch: 1,
    });
    this.readAloud = session;
    new Notice(t(`正在生成朗读音频（共 ${chunks.length} 段）…`, `Generating read-aloud audio (${chunks.length} segment(s))…`));
    await session.run();
  }

  private async synthesizeWithRetry(
    apiKey: string,
    text: string,
    options: GeminiTtsOptions,
  ): Promise<ArrayBuffer> {
    try {
      return (await synthesizeGeminiSpeech(apiKey, text, options)).audio;
    } catch (error) {
      if (!(error instanceof AsrServiceError) || !error.retryable) throw error;
      await new Promise((resolve) => window.setTimeout(resolve, 1_500));
      return (await synthesizeGeminiSpeech(apiKey, text, options)).audio;
    }
  }

  async readAloudFile(file: TFile): Promise<void> {
    await this.startReadAloud(await this.app.vault.cachedRead(file));
  }

  async readAloudTarget(): Promise<void> {
    const path = this.uiState.readAloudTargetPath;
    const file = path ? this.app.vault.getAbstractFileByPath(path) : null;
    if (!(file instanceof TFile)) {
      new Notice(t("找不到要朗读的笔记，请先打开一篇笔记。", "Could not find a note to read aloud. Open a note first."));
      return;
    }
    await this.readAloudFile(file);
  }

  stopReadAloud(): void {
    this.readAloud?.stop();
  }

  private refreshReadAloudTarget(): void {
    const active = this.app.workspace.getActiveFile();
    if (
      active instanceof TFile
      && active.extension === "md"
      && this.uiState.readAloudTargetPath !== active.path
    ) {
      this.uiState.readAloudTargetPath = active.path;
      this.emit();
    }
  }

  toggleReadAloudPause(): void {
    const session = this.readAloud;
    if (!session) return;
    if (session.status.state === "paused") session.resume();
    else session.pause();
  }

  private renderReadAloudStatus(
    session: ReadAloudSession,
    status: ReadAloudStatus,
  ): void {
    if (this.readAloud !== session) return;
    this.uiState.readAloudStatus = session.isActive ? status : null;
    this.emit();
    const bar = this.readAloudStatusBar;
    const progress = `${status.index + 1}/${status.total}`;
    switch (status.state) {
      case "loading":
        bar?.setText(t(`朗读 ${progress} · 生成中`, `Reading ${progress} · generating`));
        bar?.show();
        return;
      case "playing":
        bar?.setText(t(`朗读 ${progress}`, `Reading ${progress}`));
        bar?.show();
        return;
      case "paused":
        bar?.setText(t(`朗读已暂停 ${progress}`, `Reading paused ${progress}`));
        bar?.show();
        return;
      case "failed":
        new Notice(t(`朗读中断（第 ${progress} 段）：${status.error ?? "未知错误"}`, `Reading stopped (segment ${progress}): ${status.error ?? "Unknown error"}`));
        break;
      case "finished":
      case "stopped":
        break;
    }
    bar?.hide();
    this.readAloud = null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Once after layout: when the saved code is empty or no longer verifies, take the first code a
   * sibling Crisp plugin holds that passes the online check. Access is still decided by
   * requireAsrLicense, which verifies the saved code on every use.
   */
  private async inheritSiblingLicenseOnce(): Promise<void> {
    const own = this.settings.licenseCode;
    if (own && (await verifyLicenseCode(own)).valid) return;
    await inheritSiblingLicense(this.app, {
      currentCode: () => this.settings.licenseCode,
      aborted: () => this.unloaded,
      accept: async (code) => {
        this.settings.licenseCode = code;
        await this.saveSettings();
      },
    });
  }

  async saveSettings(): Promise<void> {
    this.settings = normalizeSettings(this.settings);
    await this.persistSettings();
    if (this.getFileApiKey()) {
      void this.fileQueue?.start();
    }
    this.emit();
  }

  /**
   * Never rejects: returns false when the settings could not be written.
   * `quiet` lets a caller show its own, more specific message.
   */
  private async persistSettings(options: { quiet?: boolean } = {}): Promise<boolean> {
    try {
      await this.persistence.enqueue(this.settings);
      return true;
    } catch (error) {
      console.error("Crisp ASR: failed to save settings", error);
      const now = Date.now();
      if (!options.quiet && now - this.lastSaveFailureNoticeAt > 30_000) {
        this.lastSaveFailureNoticeAt = now;
        const message = error instanceof Error ? error.message : String(error);
        new Notice(t(`Crisp ASR 设置保存失败：${message}`, `Crisp ASR: Saving settings failed: ${message}`), 10_000);
      }
      return false;
    }
  }

  /**
   * Obsidian's saveData() swallows write errors, so read the file back and
   * compare; otherwise a failed write (disk full, permissions, iCloud) looks
   * exactly like success.
   */
  private async writeSettings(settings: CrispAsrSettings): Promise<void> {
    await this.saveData(settings);
    const dir = this.manifest?.dir;
    const adapter = this.app.vault?.adapter;
    if (!dir || typeof adapter?.read !== "function") {
      return;
    }
    const path = normalizePath(`${dir}/data.json`);
    let stored: string;
    try {
      stored = await adapter.read(path);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(t(`写入后无法读回设置文件：${message}`, `Could not read the settings file back after writing: ${message}`));
    }
    let matches = false;
    try {
      matches = JSON.stringify(JSON.parse(stored)) === JSON.stringify(settings);
    } catch {
      matches = false;
    }
    if (!matches) {
      throw new Error(t("设置文件没有完整写入，请检查磁盘空间、权限或同步状态", "The settings file was not fully written. Check disk space, permissions or sync status"));
    }
  }

  formatElapsed(): string {
    if (!this.liveSession) {
      return "00:00";
    }
    const seconds = Math.floor(
      (Date.now() - this.liveSession.startedAtMs) / 1_000,
    );
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${
      String(seconds % 60).padStart(2, "0")
    }`;
  }

  async openView(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(CRISP_ASR_VIEW_TYPE)[0];
    const leaf = existing ?? this.app.workspace.getRightLeaf(false)
      ?? this.app.workspace.getLeaf("tab");
    if (!existing) {
      await leaf.setViewState({
        type: CRISP_ASR_VIEW_TYPE,
        active: true,
      });
    }
    this.app.workspace.revealLeaf(leaf);
  }

  async testConnection(): Promise<void> {
    if (!(await requireAsrLicense(this))) return;
    const apiKey = this.getApiKey();
    if (!apiKey) {
      this.showMissingKey();
      return;
    }
    if (this.settings.sttEngine === "gemini") {
      new Notice(t("Crisp ASR：正在测试 Gemini 3.5 Transcribe 连接…", "Crisp ASR: Testing the Gemini 3.5 Transcribe connection…"));
      try {
        await runGeminiConnectionProbe(apiKey);
        new Notice(t("Crisp ASR：Gemini 连接正常", "Crisp ASR: Gemini connection OK"));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        new Notice(t(`Crisp ASR Gemini 连接测试失败：${message}`, `Crisp ASR: Gemini connection test failed: ${message}`), 8_000);
      }
    } else {
      new Notice(t("Crisp ASR：正在测试豆包连接…", "Crisp ASR: Testing the Doubao connection…"));
      try {
        await runConnectionProbe(apiKey, transcribeFlash);
        new Notice(t("Crisp ASR：豆包连接正常", "Crisp ASR: Doubao connection OK"));
      } catch (error) {
        if (error instanceof FlashAccessError && !isMobileEnvironment()) {
          try {
            // 100 ms of silence through streaming 2.0, the desktop fallback for files.
            await transcribePcmViaStreaming({
              apiKey,
              resourceId: this.settings.liveResourceId,
              pcm: new Uint8Array(3_200),
            });
            this.flashDeniedKey = apiKey;
            new Notice(t("Crisp ASR：豆包连接正常。极速版不可用，文件转写会改用流式识别 2.0", "Crisp ASR: Doubao connection OK. The flash tier is unavailable, so file transcription will use streaming recognition 2.0"), 8_000);
            return;
          } catch (streamError) {
            const message = streamError instanceof Error ? streamError.message : String(streamError);
            new Notice(t(`Crisp ASR 连接测试失败：${message}`, `Crisp ASR: Connection test failed: ${message}`), 8_000);
            return;
          }
        }
        const message = error instanceof Error ? error.message : String(error);
        new Notice(t(`Crisp ASR 连接测试失败：${message}`, `Crisp ASR: Connection test failed: ${message}`), 8_000);
      }
    }
  }

  async testAiConnection(): Promise<void> {
    if (!(await requireAsrLicense(this))) return;
    const apiKey = this.getAiApiKey();
    if (!apiKey) {
      this.showMissingAiKey();
      return;
    }
    new Notice(t("Crisp ASR：正在测试 AI 文本处理连接…", "Crisp ASR: Testing the AI text processing connection…"));
    try {
      const result = await requestAiText({
        provider: this.settings.aiProvider,
        apiKey,
        model: this.settings.aiModel,
        baseUrl: this.settings.aiBaseUrl,
        thinking: this.settings.aiThinking,
        systemPrompt: "这是连接测试。只回复 OK，不要输出其他内容。",
        userPrompt: "OK",
      }, (request) => this.sendAiHttpRequest(request));
      if (!result.trim()) {
        throw new Error(t("模型返回了空结果", "The model returned an empty result"));
      }
      new Notice(
        t(`Crisp ASR：${providerDisplayName(this.settings.aiProvider)} 连接正常`, `Crisp ASR: ${providerDisplayName(this.settings.aiProvider)} connection OK`),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(t(`Crisp ASR AI 连接测试失败：${message}`, `Crisp ASR: AI connection test failed: ${message}`), 8_000);
    }
  }

  async startSmartProcessing(mode: AiProcessMode): Promise<void> {
    if (!(await requireAsrLicense(this))) return;
    if (this.uiState.smartMode === "processing") {
      new Notice(t("Crisp ASR：已有智能处理任务正在运行", "Crisp ASR: A smart processing task is already running"));
      return;
    }
    const apiKey = this.getAiApiKey();
    if (!apiKey) {
      this.showMissingAiKey();
      return;
    }
    const target = await this.findSmartTarget();
    if (!target) {
      new Notice(t("请先打开一篇包含 Crisp ASR 转写内容的笔记", "Open a note that contains a Crisp ASR transcript first"), 6_000);
      return;
    }
    const modeLabel = this.smartModeLabel(mode);
    const metadata: ProcessingMetadata = {
      title: target.file.basename,
      date: formatLocalDate(),
    };
    this.smartModal?.close();
    const modal = new SmartProcessingModal(this.app, {
      title: this.smartModeTitle(mode),
      original: target.transcript,
      run: async ({ signal, onProgress }) => {
        this.uiState.smartMode = "processing";
        this.uiState.smartProgress = t("准备处理", "Preparing");
        this.emit();
        try {
          return await runAiProcessing({
            mode,
            transcript: target.transcript,
            customPrompt: this.settings.customPrompt,
            metadata,
            signal,
            onProgress: (current, total, label) => {
              this.uiState.smartProgress = total > 1
                ? `${label} · ${Math.min(current, total)}/${total}`
                : label;
              this.emit();
              onProgress(current, total, label);
            },
            generate: (prompts) => requestAiText({
              provider: this.settings.aiProvider,
              apiKey,
              model: this.settings.aiModel,
              baseUrl: this.settings.aiBaseUrl,
              thinking: this.settings.aiThinking,
              systemPrompt: prompts.systemPrompt,
              userPrompt: prompts.userPrompt,
            }, (request) => this.sendAiHttpRequest(request)),
          });
        } finally {
          this.uiState.smartMode = "idle";
          this.uiState.smartProgress = "";
          this.emit();
        }
      },
      apply: async (result) => {
        await this.writeSmartResult(
          target.file,
          target.transcript,
          result,
          modeLabel,
        );
      },
    });
    this.smartModal = modal;
    modal.open();
  }

  async startCreationWorkflow(): Promise<void> {
    if (!(await requireAsrLicense(this))) return;
    if (this.uiState.smartMode === "processing") {
      new Notice(t("Crisp ASR：已有智能处理任务正在运行", "Crisp ASR: A smart processing task is already running"));
      return;
    }
    const apiKey = this.getAiApiKey();
    if (!apiKey) return this.showMissingAiKey();
    const target = await this.findSmartTarget();
    if (!target) {
      new Notice(t("请先打开一篇包含 Crisp ASR 转写内容的笔记", "Open a note that contains a Crisp ASR transcript first"), 6_000);
      return;
    }
    const profile = this.currentDictationProfile();
    this.smartModal?.close();
    const modal = new SmartProcessingModal(this.app, {
      title: t(`${profile.name} · 分阶段创作`, `${profile.name} · Staged drafting`),
      original: target.transcript,
      run: async ({ signal, onProgress }) => {
        this.uiState.smartMode = "processing";
        this.emit();
        try {
          return await runCreationWorkflow({
            transcript: target.transcript,
            profile,
            customInstruction: this.settings.customCreationPrompt,
            signal,
            onProgress: (current, total, label) => {
              this.uiState.smartProgress = `${label} · ${Math.min(current, total)}/${total}`;
              this.emit();
              onProgress(current, total, label);
            },
            generate: (prompts) => requestAiText({
              provider: this.settings.aiProvider,
              apiKey,
              model: this.settings.aiModel,
              baseUrl: this.settings.aiBaseUrl,
              thinking: this.settings.aiThinking,
              systemPrompt: prompts.systemPrompt,
              userPrompt: prompts.userPrompt,
            }, (request) => this.sendAiHttpRequest(request)),
          });
        } finally {
          this.uiState.smartMode = "idle";
          this.uiState.smartProgress = "";
          this.emit();
        }
      },
      apply: (result) => this.writeSmartResult(
        target.file,
        target.transcript,
        result,
        `${profile.name} · 分阶段创作`,
      ),
    });
    this.smartModal = modal;
    modal.open();
  }

  async renameSpeakersInActiveNote(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    if (!(file instanceof TFile) || file.extension !== "md") {
      new Notice(t("请先打开包含说话人分离结果的转写笔记", "Open a transcript note with speaker separation first"));
      return;
    }
    const markdown = await this.app.vault.cachedRead(file);
    const speakers = extractSpeakerNumbers(markdown);
    if (speakers.length === 0) {
      new Notice(t("当前笔记没有可重命名的说话人标记", "This note has no speaker markers to rename"));
      return;
    }
    new SpeakerRenameModal(this.app, speakers, async (names) => {
      await this.app.vault.process(file, (content) => renameSpeakerLabels(content, names));
    }).open();
  }

  async refreshMicrophones(requestPermission = true): Promise<void> {
    const mediaDevices = window.navigator.mediaDevices;
    if (!mediaDevices?.enumerateDevices) {
      new Notice(t("当前环境无法读取麦克风设备", "Microphone devices cannot be read in this environment"));
      return;
    }
    try {
      if (requestPermission && mediaDevices.getUserMedia) {
        const permissionStream = await mediaDevices.getUserMedia({
          audio: true,
        });
        for (const track of permissionStream.getTracks()) {
          track.stop();
        }
      }
      const listed = await listMicrophoneDevices(mediaDevices);
      const availability = microphoneAvailability(
        this.settings.microphoneDeviceId,
        listed,
      );
      const microphones = preservePreferredMicrophone(
        listed,
        this.settings.microphoneDeviceId,
      );
      this.uiState.microphones = microphones;
      this.uiState.microphoneWarning = availability === "missing"
        ? t("已选麦克风当前不可用，开始时将使用系统默认", "The selected microphone is unavailable; the system default will be used when you start")
        : "";
      this.emit();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(t(`Crisp ASR 无法读取麦克风：${message}`, `Crisp ASR: Cannot read microphones: ${message}`), 8_000);
    }
  }

  async setMicrophoneDevice(deviceId: string): Promise<void> {
    await this.stopMicrophoneTest();
    this.settings.microphoneDeviceId = deviceId || "default";
    await this.saveSettings();
  }

  async toggleMicrophoneTest(): Promise<void> {
    if (this.microphoneTest?.active) {
      await this.stopMicrophoneTest();
      return;
    }
    if (this.liveSession || this.liveStarting) {
      new Notice(t("请先结束实时听写再测试麦克风", "Stop live dictation before testing the microphone"));
      return;
    }
    const session = new MicrophoneTestSession(window);
    this.microphoneTest = session;
    this.uiState.microphoneTestMode = "testing";
    this.uiState.activeMicrophoneLabel = t("正在连接所选麦克风…", "Connecting to the selected microphone…");
    this.emit();
    try {
      await session.start(
        this.settings.microphoneDeviceId,
        (level) => {
          this.uiState.inputLevel = level;
          this.emit();
        },
        (input) => {
          this.uiState.activeMicrophoneLabel = input.label;
          if (input.usedDefaultFallback) {
            new Notice(
              t(`Crisp ASR：已选麦克风不可用，测试的是 ${input.label}`, `Crisp ASR: The selected microphone is unavailable; testing ${input.label}`),
              8_000,
            );
          }
          this.emit();
        },
        () => {
          if (this.microphoneTest === session) {
            this.microphoneTest = null;
            this.uiState.microphoneTestMode = "idle";
            this.uiState.inputLevel = 0;
            this.emit();
          }
        },
      );
    } catch (error) {
      if (this.microphoneTest === session) {
        this.microphoneTest = null;
      }
      this.uiState.microphoneTestMode = "idle";
      this.uiState.inputLevel = 0;
      const message = error instanceof Error ? error.message : String(error);
      new Notice(t(`Crisp ASR 麦克风测试失败：${message}`, `Crisp ASR: Microphone test failed: ${message}`), 8_000);
      this.emit();
    }
  }

  private async stopMicrophoneTest(): Promise<void> {
    const session = this.microphoneTest;
    this.microphoneTest = null;
    await session?.stop();
    this.uiState.microphoneTestMode = "idle";
    this.uiState.inputLevel = 0;
    this.emit();
  }

  async setSaveLiveAudio(value: boolean): Promise<void> {
    this.settings.saveLiveAudio = value;
    await this.saveSettings();
  }

  async transcribeAudioNearCursor(
    editor: Editor,
    view: MarkdownView | MarkdownFileInfo,
  ): Promise<void> {
    const link = findAudioLinkNearCursor(editor, editor.getCursor().line);
    if (!link) {
      new Notice(t("光标附近两行内没有找到音频附件", "No audio attachment found within two lines of the cursor"));
      return;
    }
    const target = view.file;
    const source = this.app.metadataCache.getFirstLinkpathDest(
      link,
      target?.path ?? "",
    );
    if (!(source instanceof TFile) || !isAudioPath(source.path)) {
      new Notice(t(`找不到音频附件：${link}`, `Audio attachment not found: ${link}`));
      return;
    }
    await this.transcribeFile(source, target ?? undefined);
  }

  private async handleProtocolAction(
    params: ObsidianProtocolData,
  ): Promise<void> {
    const action = resolveProtocolAction(params);
    if (!action) {
      new Notice(t("Crisp ASR：不支持这个快捷指令模式", "Crisp ASR: This shortcut mode is not supported"));
      return;
    }
    if (action === "open") {
      await this.openView();
      return;
    }
    if (action === "start") {
      await this.startLiveTranscription();
      return;
    }
    if (action === "stop") {
      await this.stopLiveTranscription();
      return;
    }
    if (this.liveSession) {
      await this.stopLiveTranscription();
    } else {
      await this.startLiveTranscription();
    }
  }

  async transcribeFile(file: TFile, target?: TFile): Promise<void> {
    if (!(await requireAsrLicense(this))) return;
    if (!this.getFileApiKey()) {
      this.showMissingFileKey();
      return;
    }
    await this.openView();
    const queued = await this.fileQueue?.enqueue(file.path, target?.path);
    if (!queued) {
      new Notice(t("这个音频已经在转写队列中", "This audio is already in the transcription queue"));
      return;
    }
    await this.fileQueue?.start();
    new Notice(t(`Crisp ASR：${file.name} 已加入转写队列`, `Crisp ASR: ${file.name} added to the transcription queue`));
  }

  /** Manual Pulse entry: never changes the ASR output preference or opens another note. */
  async transcribeMemoAudio(file: TFile, target: { memoId: string; path: string }): Promise<PersistedFileJob> {
    if (this.unloaded || !this.fileQueue) throw new Error(t("Crisp ASR 尚未就绪，请重试", "Crisp ASR is not ready yet. Try again"));
    if (!(await requireAsrLicense(this))) throw new Error(t("请先在 Crisp ASR 设置中完成激活", "Activate Crisp ASR in settings first"));
    if (!isAudioPath(file.path) || !/^[a-zA-Z0-9-]+$/.test(target.memoId)) throw new Error(t("速记音频或标识无效", "Invalid memo audio or identifier"));
    // A completed job is reused only by Pulse's receipt check; once the user removes that transcript, transcribe again.
    const previous = [...this.fileQueue.jobs()].reverse().find((job) => job.memoId === target.memoId && job.sourcePath === file.path && job.status !== "completed");
    if (!previous?.transcriptText && !this.getFileApiKey()) throw new Error(t("请先在 Crisp ASR 设置中配置语音识别 API Key", "Configure a speech recognition API key in Crisp ASR settings first"));
    if (previous) {
      if (previous.status === "failed") await this.fileQueue.retry(previous.id);
      await this.fileQueue.start();
      return this.fileQueue.jobs().find((job) => job.id === previous.id)!;
    }
    const job = await this.fileQueue.enqueue(file.path, target.path, target.memoId);
    if (!job) throw new Error(t("这段录音已经在转写队列中", "This recording is already in the transcription queue"));
    await this.fileQueue.start();
    return job;
  }

  getMemoTranscriptionJobs(): PersistedFileJob[] {
    return this.unloaded ? [] : (this.fileQueue?.jobs().filter((job) => job.memoId) ?? []);
  }

  private memoDestination() {
    const plugins = (this.app as unknown as { plugins: { plugins: Record<string, unknown> } }).plugins.plugins;
    const pulse = plugins["crisp-pulse"] as {
      validateMemoTranscriptionTarget?: (job: { memoId: string; path: string; sourcePath: string }) => Promise<{ path: string }>;
      applyMemoTranscript?: (job: { memoId: string; path: string; sourcePath: string; jobId: string; text: string }) => Promise<{ path: string }>;
    } | undefined;
    if (!pulse?.applyMemoTranscript || !pulse.validateMemoTranscriptionTarget) throw new AsrServiceError(t("请启用 Crisp Pulse 1.15.0 或更高版本后重试", "Enable Crisp Pulse 1.15.0 or later and try again"), false);
    return pulse as Required<typeof pulse>;
  }

  async scanUntranscribedRecordings(): Promise<void> {
    if (!(await requireAsrLicense(this))) return;
    if (!this.getFileApiKey()) {
      this.showMissingFileKey();
      return;
    }
    await this.openView();
    const activeJobPaths = (this.fileQueue?.jobs() ?? [])
      .filter((job) => job.status !== "failed")
      .map((job) => job.sourcePath);
    const metadataCompleted = collectTranscribedAudioPaths(
      this.app.metadataCache,
      this.app.vault.getMarkdownFiles(),
    );
    const candidates = findUntranscribedAudio(
      this.app.vault.getFiles(),
      [...this.settings.processedAudioPaths, ...metadataCompleted],
      activeJobPaths,
    );
    if (candidates.length === 0) {
      new Notice(t("Crisp ASR：没有找到未转写的录音文件", "Crisp ASR: No untranscribed recordings found"));
      return;
    }
    new UntranscribedAudioModal(
      this.app,
      candidates,
      (paths) => void this.enqueueUntranscribed(paths),
    ).open();
  }

  private async enqueueUntranscribed(paths: readonly string[]): Promise<void> {
    let added = 0;
    let skipped = 0;
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) {
        continue;
      }
      const job = await this.fileQueue?.enqueue(file.path);
      if (job) {
        added += 1;
      } else {
        skipped += 1;
      }
    }
    await this.fileQueue?.start();
    new Notice(
      skipped > 0
        ? t(`Crisp ASR：已加入 ${added} 个录音（${skipped} 个已在队列中）`, `Crisp ASR: Added ${added} recording(s) (${skipped} already in the queue)`)
        : t(`Crisp ASR：已加入 ${added} 个录音转写队列`, `Crisp ASR: Added ${added} recording(s) to the transcription queue`),
    );
  }

  async retryFileJob(id: string): Promise<void> {
    if (!this.getFileApiKey()) {
      this.showMissingFileKey();
      return;
    }
    const queue = this.fileQueue;
    if (queue && await queue.retry(id)) {
      await queue.start();
    }
  }

  async removeFileJob(id: string): Promise<void> {
    await this.fileQueue?.remove(id);
  }

  async openFileJobResult(id: string): Promise<void> {
    const job = this.uiState.jobs.find((entry) => entry.id === id);
    if (!job?.outputPath) {
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(job.outputPath);
    if (file instanceof TFile) {
      await this.app.workspace.getLeaf(false).openFile(file);
      this.uiState.smartTargetPath = file.path;
      this.emit();
    }
  }

  private async runFileJob(
    job: PersistedFileJob,
  ): Promise<{ outputPath: string }> {
    if (job.memoId && job.transcriptText) {
      const written = await this.memoDestination().applyMemoTranscript({ memoId: job.memoId, path: job.targetPath || "", sourcePath: job.sourcePath, jobId: job.id, text: job.transcriptText });
      this.rememberProcessed(job.sourcePath);
      return { outputPath: written.path };
    }
    if (job.memoId) await this.memoDestination().validateMemoTranscriptionTarget({ memoId: job.memoId, path: job.targetPath || "", sourcePath: job.sourcePath });
    const apiKey = this.getFileApiKey();
    if (!apiKey) {
      throw new AsrServiceError(t(`${this.fileEngineLabel()} API Key 未配置或已失效`, `${this.fileEngineLabel()} API key is not configured or no longer valid`), false);
    }
    const source = this.app.vault.getAbstractFileByPath(job.sourcePath);
    if (!(source instanceof TFile) || !isAudioPath(source.path)) {
      throw new AsrServiceError(t(`找不到音频文件：${job.sourcePath}`, `Audio file not found: ${job.sourcePath}`), true);
    }
    const targetValue = job.targetPath
      ? this.app.vault.getAbstractFileByPath(job.targetPath)
      : null;
    const target = targetValue instanceof TFile ? targetValue : undefined;
    let audio: ArrayBuffer;
    let binary: ArrayBuffer;
    const mimo = this.settings.fileSttEngine === "mimo";
    // MiMo is cut into segments from 16 kHz PCM, so every source is decoded first.
    const transcodedToWav = mimo || needsTranscoding(
      source.path,
      this.settings.sttEngine,
    );
    try {
      binary = await this.app.vault.readBinary(source);
      audio = transcodedToWav
        ? await decodeAudioToPcmWav(binary, window)
        : binary;
    } catch (error) {
      throw toAsrServiceError(error, true);
    }
    if (audio.byteLength > MAX_AUDIO_BYTES) {
      throw new AsrServiceError(
        t("处理后的音频超过插件单次处理 100MB 安全限制", "The processed audio exceeds the plugin's 100 MB per-run safety limit"),
        false,
      );
    }
    let result: FlashResponse;
    try {
      if (mimo) {
        result = await transcribeMimoFile(apiKey, audio);
      } else if (this.settings.sttEngine === "gemini") {
        const mimeType = geminiUploadMimeType(source.path, transcodedToWav);
        const customVocab = this.getCustomVocabularyList();
        result = await transcribeGeminiFile(apiKey, audio, mimeType, {
          mode: this.settings.geminiMode,
          identifySpeakers: this.settings.geminiIdentifySpeakers,
          wordTimestamps: this.settings.geminiWordTimestamps,
          customVocabulary: customVocab.length > 0 ? customVocab : undefined,
        });
      } else {
        result = await this.transcribeDoubaoFile(
          apiKey,
          binary,
          transcodedToWav ? audio : null,
          audio,
          target,
        );
      }
    } catch (error) {
      // Doubao reports silent audio as 20000003 and Gemini as an empty result; for a memo that almost always means the microphone captured nothing.
      if (job.memoId && /20000003|no valid speech|no speech|服务返回了空结果|service returned an empty result|MiMo returned an empty result/i.test(error instanceof Error ? error.message : String(error))) {
        throw new AsrServiceError(MEMO_SILENCE_MESSAGE, false, { cause: error });
      }
      throw error;
    }
    if (job.memoId) {
      const text = result.text.trim();
      if (!text) throw new AsrServiceError(MEMO_SILENCE_MESSAGE, false);
      await this.fileQueue!.cacheMemoTranscript(job.id, text);
      const written = await this.memoDestination().applyMemoTranscript({ memoId: job.memoId, path: job.targetPath || "", sourcePath: source.path, jobId: job.id, text });
      this.rememberProcessed(source.path);
      return { outputPath: written.path };
    }
    const output = await this.writeFileTranscript(source, target, result);
    this.uiState.smartTargetPath = output.path;
    this.emit();
    this.rememberProcessed(source.path);
    return { outputPath: output.path };
  }

  /**
   * Flash (极速版) first; on desktop, an account without flash access falls back to
   * streaming ASR 2.0, which handles whole files when pushed at a few times real speed.
   */
  private async transcribeDoubaoFile(
    apiKey: string,
    original: ArrayBuffer,
    decodedWav: ArrayBuffer | null,
    flashAudio: ArrayBuffer,
    target: TFile | undefined,
  ): Promise<FlashResponse> {
    const desktop = !isMobileEnvironment();
    if (!desktop || this.flashDeniedKey !== apiKey) {
      try {
        return await transcribeFlash(
          apiKey,
          flashAudio,
          await this.buildRecognition(target, false),
        );
      } catch (error) {
        if (!desktop || !(error instanceof FlashAccessError)) throw error;
        this.flashDeniedKey = apiKey;
        new Notice(t("Crisp ASR：极速版不可用，文件转写改用流式识别 2.0，速度会慢一些", "Crisp ASR: The flash tier is unavailable; file transcription will use streaming recognition 2.0, which is slower"), 8_000);
      }
    }
    let pcm: Uint8Array;
    try {
      const wav = decodedWav ?? await decodeAudioToPcmWav(original, window);
      pcm = new Uint8Array(wav, 44);
    } catch (error) {
      throw toAsrServiceError(error, false);
    }
    try {
      return await transcribePcmViaStreaming({
        apiKey,
        resourceId: this.settings.liveResourceId,
        pcm,
        recognition: await this.buildRecognition(target, true),
      });
    } catch (error) {
      const failure = toAsrServiceError(error, true);
      if (failure.code === "401" || failure.code === "403") {
        throw new AsrServiceError(
          t(`豆包 API Key 无效，或这个账号没有开通语音识别：极速版和流式识别 2.0 都拒绝了请求（HTTP ${failure.code}）`, `Doubao API key is invalid, or this account has no speech recognition enabled: both the flash tier and streaming recognition 2.0 rejected the request (HTTP ${failure.code})`),
          false,
          { code: failure.code, cause: error },
        );
      }
      throw new AsrServiceError(
        t(`极速版不可用，改用流式识别 2.0 也失败：${failure.message}`, `The flash tier is unavailable, and streaming recognition 2.0 also failed: ${failure.message}`),
        failure.retryable,
        { code: failure.code, cause: error },
      );
    }
  }

  async startLiveTranscription(): Promise<void> {
    await this.stopMicrophoneTest();
    if (!(await requireAsrLicense(this))) return;
    if (this.liveSession || this.liveStarting) {
      new Notice(t("实时听写已经开始", "Live dictation has already started"));
      return;
    }
    if (this.settings.liveDraft) {
      new Notice(`Crisp ASR：${UNRESOLVED_DRAFT_MESSAGE}`, 8_000);
      void this.openView();
      return;
    }
    const apiKey = this.getApiKey();
    if (!apiKey) {
      this.showMissingKey();
      return;
    }
    if (this.settings.saveLiveAudio) {
      try {
        assertLiveRecordingSupported(window.MediaRecorder);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        new Notice(t(`Crisp ASR 无法保存实时录音：${message}`, `Crisp ASR: Cannot save the live recording: ${message}`), 8_000);
        return;
      }
    }
    this.liveStarting = true;
    const startAbort = new AbortController();
    this.liveStartAbort = startAbort;
    try {
      await this.runLiveStart(startAbort);
    } catch (error) {
      // Setup before the connection (note context, clients, recorder) can
      // throw too; without this the plugin stayed in "starting" for good.
      if (!startAbort.signal.aborted && !this.unloaded) {
        const message = error instanceof Error ? error.message : String(error);
        this.uiState.mode = "error";
        this.uiState.status = t("启动失败", "Failed to start");
        this.uiState.inputLevel = 0;
        this.emit();
        new Notice(t(`Crisp ASR 无法开始听写：${message}`, `Crisp ASR: Cannot start dictation: ${message}`), 8_000);
      }
    } finally {
      if (this.liveStartAbort === startAbort) {
        this.liveStartAbort = null;
      }
      this.liveStarting = false;
    }
  }

  private async runLiveStart(startAbort: AbortController, memo?: MemoDictationSink): Promise<void> {
    if (this.settings.liveDraft) throw new Error(UNRESOLVED_DRAFT_MESSAGE);
    const apiKey = this.getApiKey();
    if (!apiKey) {
      this.showMissingKey();
      return;
    }
    const accumulator = new TranscriptAccumulator();
    // Memo dictation belongs to the Pulse composer, never to whichever note happens to be active.
    const target = memo ? null : this.app.workspace.getActiveViewOfType(MarkdownView)?.file
      ?? null;
    const settledText = () => accumulator.utterances().map((utterance) => utterance.text).join("\n").trim();
    const startedAt = new Date().toISOString();
    const recognition = await this.buildRecognition(target, true);
    let sessionLogId: string | undefined;
    let startupError: Error | null = null;
    let inputEndedDuringStartup = false;
    const isMobileDoubao = this.settings.sttEngine !== "gemini" && isMobileEnvironment();
    let client: DoubaoStreamingClient | GeminiStreamingClient | DoubaoMobileRecorderClient;
    if (this.settings.sttEngine === "gemini") {
      const customVocab = this.getCustomVocabularyList();
      client = new GeminiStreamingClient({
        apiKey,
        mode: this.settings.geminiMode,
        customVocabulary: customVocab.length > 0 ? customVocab : undefined,
        onPayload: (payload) => {
          const result = extractTranscriptResult(payload);
          const update = accumulator.consume(result);
          this.uiState.preview = update.preview;
          this.uiState.finalized = accumulator.utterances();
          memo?.onText?.(settledText(), update.preview);
          const activeSession = this.liveSession;
          if (update.added.length > 0 && activeSession?.accumulator === accumulator) {
            this.scheduleLiveDraftCheckpoint(activeSession);
          }
          this.emit();
        },
        onError: (error) => {
          if (this.liveSession) {
            void this.stopLiveTranscription(error);
          } else {
            startupError = error;
          }
        },
        onLogId: (logId) => {
          sessionLogId = logId;
          if (this.liveSession) {
            this.liveSession.logId = logId;
          }
        },
        onReconnecting: () => {
          this.uiState.status = t("正在重连…", "Reconnecting…");
          this.emit();
        },
        onReconnected: () => {
          this.uiState.status = t("正在听写", "Dictating");
          this.emit();
        },
      });
    } else if (isMobileDoubao) {
      client = new DoubaoMobileRecorderClient({
        apiKey,
        recognition,
        onPayload: (payload) => {
          const result = extractTranscriptResult(payload);
          const update = accumulator.consume(result);
          this.uiState.preview = update.preview;
          this.uiState.finalized = accumulator.utterances();
          memo?.onText?.(settledText(), update.preview);
          const activeSession = this.liveSession;
          if (update.added.length > 0 && activeSession?.accumulator === accumulator) {
            this.scheduleLiveDraftCheckpoint(activeSession);
          }
          this.emit();
        },
        onError: (error) => {
          if (this.liveSession) {
            void this.stopLiveTranscription(error);
          } else {
            startupError = error;
          }
        },
        onLogId: (logId) => {
          sessionLogId = logId;
          if (this.liveSession) {
            this.liveSession.logId = logId;
          }
        },
      });
    } else {
      client = new DoubaoStreamingClient({
        apiKey,
        resourceId: this.settings.liveResourceId,
        recognition,
        onPayload: (payload) => {
          const result = extractTranscriptResult(payload);
          const update = accumulator.consume(result);
          this.uiState.preview = update.preview;
          this.uiState.finalized = accumulator.utterances();
          memo?.onText?.(settledText(), update.preview);
          const activeSession = this.liveSession;
          if (update.added.length > 0 && activeSession?.accumulator === accumulator) {
            this.scheduleLiveDraftCheckpoint(activeSession);
          }
          this.emit();
        },
        onError: (error) => {
          if (this.liveSession) {
            void this.stopLiveTranscription(error);
          } else {
            startupError = error;
          }
        },
        onLogId: (logId) => {
          sessionLogId = logId;
          if (this.liveSession) {
            this.liveSession.logId = logId;
          }
        },
        onReconnecting: () => {
          this.uiState.status = t("正在重连…", "Reconnecting…");
          this.emit();
        },
        onReconnected: () => {
          this.uiState.status = t("正在听写", "Dictating");
          this.emit();
        },
      });
    }
    const capture = new LivePcmCapture(
      window,
      (packet) => client.sendAudio(packet),
      {
        microphoneDeviceId: this.settings.microphoneDeviceId,
        onLevel: (level) => {
          this.uiState.inputLevel = level;
          this.emit();
        },
        onInputEnded: () => {
          if (this.liveSession) {
            void this.stopLiveTranscription(
              new Error(t("音频输入已经结束，已保存当前转写", "Audio input ended; the current transcript was saved")),
            );
          } else {
            inputEndedDuringStartup = true;
          }
        },
        onInputResolved: (input) => {
          this.uiState.activeMicrophoneLabel = input.label;
          if (input.usedDefaultFallback) {
            new Notice(
              t(`Crisp ASR：已选麦克风不可用，正在使用 ${input.label}`, `Crisp ASR: The selected microphone is unavailable; using ${input.label}`),
              8_000,
            );
          }
          this.emit();
        },
        ...(this.settings.silenceAction === "off"
          ? {}
          : {
            silenceDurationMs: this.settings.silenceDurationSeconds * 1_000,
            onSilence: () => {
              if (!this.liveSession) {
                return;
              }
              const message = t(`已持续静音 ${
                this.settings.silenceDurationSeconds
              } 秒，请检查麦克风或继续说话`, `Silent for ${
                this.settings.silenceDurationSeconds
              } s. Check the microphone or keep speaking`);
              if (this.settings.silenceAction === "stop") {
                void this.stopLiveTranscription(new Error(message));
              } else {
                new Notice(`Crisp ASR：${message}`, 8_000);
              }
            },
          }),
      },
    );
    const recorder = this.settings.saveLiveAudio && !memo
      ? new LiveAudioRecorder({
        Recorder: window.MediaRecorder,
        adapter: this.app.vault.adapter,
        folder: this.settings.liveAudioFolder,
      })
      : undefined;
    const resources = {
      client,
      capture,
      ...(recorder ? { recorder } : {}),
    };
    this.uiState = {
      ...this.uiState,
      mode: "connecting",
      status: t("连接中", "Connecting"),
      preview: "",
      finalized: [],
      markers: [],
      targetPath: target?.path ?? null,
      inputLevel: 0,
    };
    this.emit();
    // Memo dictation keeps focus in the Pulse composer; the ASR panel is not opened.
    const openingView = memo ? Promise.resolve() : this.openView();
    try {
      await startLiveResources(resources, startAbort.signal);
      await openingView;
      if (startupError) {
        throw startupError;
      }
      if (startAbort.signal.aborted) {
        throw new Error(t("实时听写启动已取消", "Live dictation start cancelled"));
      }
      this.liveSession = {
        ...(memo ? { memo } : {}),
        client,
        capture,
        ...(recorder ? { recorder } : {}),
        accumulator,
        target,
        startedAt,
        startedAtMs: Date.now(),
        draftId: safeRandomUUID(),
        markers: [],
        provider: this.settings.sttEngine === "gemini" ? "Gemini" : "Doubao",
        ...(sessionLogId ? { logId: sessionLogId } : {}),
      };
      this.settings.liveDraft = {
        id: this.liveSession.draftId,
        startedAt,
        targetPath: target?.path ?? null,
        utterances: accumulator.utterances(),
        preview: this.uiState.preview,
        markers: [],
        provider: this.liveSession.provider,
        updatedAt: Date.now(),
      };
      this.uiState.recoveryDraft = null;
      this.lastDraftPersistedAt = 0;
      this.draftPersistenceWarned = false;
      await this.persistLiveDraft();
      this.uiState.mode = "listening";
      this.uiState.status = isMobileDoubao ? t("正在录音…", "Recording…") : t("正在听写", "Dictating");
      this.elapsedTimer = window.setInterval(() => this.emit(), 1_000);
      this.emit();
      memo?.onState?.("listening");
      if (inputEndedDuringStartup) {
        await this.stopLiveTranscription(
          new Error(t("音频输入已经结束，已保存当前转写", "Audio input ended; the current transcript was saved")),
        );
      }
    } catch (error) {
      await openingView.catch(() => undefined);
      recorder?.abort();
      await closeLiveResources(resources);
      if (startAbort.signal.aborted || this.unloaded) {
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.uiState.mode = "error";
      this.uiState.status = t("启动失败", "Failed to start");
      this.uiState.inputLevel = 0;
      this.emit();
      if (memo) throw error;
      new Notice(t(`Crisp ASR 无法开始听写：${message}`, `Crisp ASR: Cannot start dictation: ${message}`), 8_000);
    }
  }

  /**
   * Pulse hold-to-dictate: streams recognised text to the memo composer. Resolves once listening;
   * rejects (before any connection where possible) when it cannot start. The sink's onDone is
   * called exactly once after a successful start, or with "" when cancelled during startup.
   */
  async startMemoDictation(sink: MemoDictationSink): Promise<void> {
    if (this.unloaded) throw new Error(t("Crisp ASR 已停用", "Crisp ASR is disabled"));
    if (this.liveSession || this.liveStarting) throw new Error(t("实时听写正在进行，请先结束", "Live dictation is in progress. Stop it first"));
    // A new session overwrites liveDraft, so an unresolved one must be restored or discarded first.
    if (this.settings.liveDraft) throw new Error(UNRESOLVED_DRAFT_MESSAGE);
    if (!(await requireAsrLicense(this))) throw new Error(t("请先在 Crisp ASR 设置中完成激活", "Activate Crisp ASR in settings first"));
    if (!this.getApiKey()) throw new Error(t("请先在 Crisp ASR 设置中配置语音识别 API Key", "Configure a speech recognition API key in Crisp ASR settings first"));
    await this.stopMicrophoneTest();
    if (this.liveSession || this.liveStarting) throw new Error(t("实时听写正在进行，请先结束", "Live dictation is in progress. Stop it first"));
    this.liveStarting = true;
    const startAbort = new AbortController();
    this.liveStartAbort = startAbort;
    sink.onState?.("connecting");
    try {
      await this.runLiveStart(startAbort, sink);
    } catch (error) {
      if (!startAbort.signal.aborted) throw error;
    } finally {
      if (this.liveStartAbort === startAbort) this.liveStartAbort = null;
      this.liveStarting = false;
    }
    if (startAbort.signal.aborted) {
      sink.onDone({ text: "" });
      return;
    }
    // runLiveStart sets the session across awaits; TypeScript still narrows it from the check above.
    if ((this.liveSession as LiveSession | null)?.memo !== sink) throw new Error(t("实时听写没有开始", "Live dictation has not started"));
  }

  /** Ends the Pulse dictation (or cancels it while connecting); note dictation is left alone. */
  async stopMemoDictation(): Promise<void> {
    if (this.liveSession?.memo) return this.stopLiveTranscription();
    if (!this.liveSession && this.liveStarting && this.liveStartAbort) {
      this.liveStartAbort.abort();
      this.uiState.mode = "idle";
      this.uiState.status = t("就绪", "Ready");
      this.uiState.inputLevel = 0;
      this.emit();
    }
  }

  async stopLiveTranscription(reason?: Error): Promise<void> {
    if (this.liveStopPromise) {
      return this.liveStopPromise;
    }
    const session = this.liveSession;
    if (!session) {
      if (this.liveStarting && this.liveStartAbort) {
        this.liveStartAbort.abort();
        this.uiState.mode = "idle";
        this.uiState.status = t("就绪", "Ready");
        this.uiState.inputLevel = 0;
        this.emit();
      }
      return;
    }
    const stopping = this.finishLiveSession(session, reason);
    this.liveStopPromise = stopping.finally(() => {
      this.liveStopPromise = null;
    });
    return this.liveStopPromise;
  }

  private async finishLiveSession(
    session: LiveSession,
    reason?: Error,
  ): Promise<void> {
    this.uiState.mode = "finishing";
    session.memo?.onState?.("finishing");
    let memoDelivered = false;
    const isMobileDoubao = session.provider === "Doubao" && isMobileEnvironment();
    this.uiState.status = isMobileDoubao ? t("正在极速转写…", "Transcribing (flash)…") : t("正在收尾", "Finishing");
    this.emit();
    if (this.elapsedTimer !== null) {
      window.clearInterval(this.elapsedTimer);
      this.elapsedTimer = null;
    }
    try {
      await this.flushLiveDraft(session);
      const result = await finishLiveResources(session);
      if (result.audioPath) {
        // The recording belongs to this transcript; keep it out of the
        // untranscribed scan and auto-transcription.
        this.rememberProcessed(result.audioPath);
      }
      await this.flushLiveDraft(session);
      const text = session.accumulator.finalText().trim();
      const terminalError = reason ?? result.finishError;
      if (session.memo) {
        memoDelivered = true;
        session.memo.onDone({ text, ...(terminalError ? { error: terminalError.message } : {}) });
      } else if (text.length > 0) {
        const output = await this.writeLiveTranscript(
          session,
          text,
          result.audioPath,
        );
        this.uiState.smartTargetPath = output.path;
        new Notice(t("Crisp ASR：实时转写已写入笔记", "Crisp ASR: Live transcript written to the note"));
      } else if (result.audioPath) {
        new Notice(t(`Crisp ASR：录音已保存到 ${result.audioPath}`, `Crisp ASR: Recording saved to ${result.audioPath}`));
      } else if (!result.finishError) {
        new Notice(t("Crisp ASR：这次没有识别到文字", "Crisp ASR: No text was recognized this time"));
      }
      if (result.recordingError) {
        new Notice(
          t(`Crisp ASR：文字已保留，但录音保存失败：${result.recordingError.message}`, `Crisp ASR: Text kept, but saving the recording failed: ${result.recordingError.message}`),
          8_000,
        );
      }
      if (this.settings.liveDraft?.id === session.draftId) {
        this.settings.liveDraft = null;
        this.uiState.recoveryDraft = null;
        await this.persistSettings();
      }
      if (terminalError && !session.memo) {
        new Notice(`Crisp ASR：${terminalError.message}`, 8_000);
      }
      this.uiState.mode = "idle";
      this.uiState.status = t("就绪", "Ready");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.uiState.mode = "error";
      this.uiState.status = t("写入失败", "Write failed");
      this.uiState.recoveryDraft = this.settings.liveDraft;
      if (session.memo && !memoDelivered) {
        session.memo.onDone({ text: session.accumulator.finalText().trim(), error: message });
      } else {
        new Notice(t(`Crisp ASR 收尾失败：${message}`, `Crisp ASR: Finishing failed: ${message}`), 8_000);
      }
    } finally {
      await closeLiveResources(session);
      if (this.liveSession === session) {
        this.liveSession = null;
      }
      this.uiState.targetPath = null;
      this.uiState.inputLevel = 0;
      this.emit();
    }
  }

  private updateLiveDraft(session: LiveSession): void {
    if (this.settings.liveDraft?.id !== session.draftId) {
      return;
    }
    this.settings.liveDraft = {
      ...this.settings.liveDraft,
      utterances: session.accumulator.utterances(),
      preview: this.uiState.preview,
      markers: session.markers,
      updatedAt: Date.now(),
    };
  }

  async addLiveMarker(type: LiveMarkerType): Promise<void> {
    const session = this.liveSession;
    if (!session || this.uiState.mode !== "listening") return;
    const marker: LiveMarker = {
      id: safeRandomUUID(),
      type,
      utteranceIndex: session.accumulator.utterances().length,
      atMs: Date.now() - session.startedAtMs,
    };
    session.markers.push(marker);
    this.uiState.markers = [...session.markers];
    this.updateLiveDraft(session);
    await this.persistLiveDraft();
    this.emit();
    const label = type === "important" ? t("重点", "highlight") : type === "paragraph" ? t("新段落", "new paragraph") : t("待确认", "to confirm");
    new Notice(t(`Crisp ASR：已标记${label}`, `Crisp ASR: Marked ${label}`));
  }

  private scheduleLiveDraftCheckpoint(session: LiveSession): void {
    this.updateLiveDraft(session);
    const now = Date.now();
    if (shouldCheckpointDraft(this.lastDraftPersistedAt, now)) {
      void this.persistLiveDraft();
      return;
    }
    if (this.draftCheckpointTimer !== null) {
      return;
    }
    const remaining = Math.max(
      0,
      10_000 - (now - this.lastDraftPersistedAt),
    );
    this.draftCheckpointTimer = window.setTimeout(() => {
      this.draftCheckpointTimer = null;
      if (this.liveSession === session) {
        this.updateLiveDraft(session);
        void this.persistLiveDraft();
      }
    }, remaining);
  }

  private async persistLiveDraft(): Promise<void> {
    this.lastDraftPersistedAt = Date.now();
    if (await this.persistSettings({ quiet: true })) {
      this.draftPersistenceWarned = false;
      return;
    }
    this.lastDraftPersistedAt = 0;
    if (!this.draftPersistenceWarned) {
      this.draftPersistenceWarned = true;
      new Notice(
        t("Crisp ASR 恢复草稿保存失败：听写仍在继续，但意外退出时可能无法恢复", "Crisp ASR: Saving the recovery draft failed. Dictation continues, but an unexpected exit may not be recoverable"),
        8_000,
      );
    }
  }

  private async flushLiveDraft(session: LiveSession): Promise<void> {
    if (this.draftCheckpointTimer !== null) {
      window.clearTimeout(this.draftCheckpointTimer);
      this.draftCheckpointTimer = null;
    }
    this.updateLiveDraft(session);
    await this.persistLiveDraft();
  }

  async restoreLiveDraft(mode: "target" | "new-note"): Promise<void> {
    const draft = this.settings.liveDraft;
    if (!draft || this.restoringDraftId) {
      return;
    }
    this.restoringDraftId = draft.id;
    try {
      const content = renderRecoveredTranscript(draft);
      let output: TFile;
      const target = mode === "target" && draft.targetPath
        ? this.app.vault.getAbstractFileByPath(draft.targetPath)
        : null;
      if (target instanceof TFile) {
        await this.app.vault.process(target, (existing) => existing + content);
        output = target;
      } else {
        await this.ensureFolder(this.settings.outputFolder);
        const title = `恢复转写 ${formatLocalMinute(draft.startedAt)}`;
        const preferred = normalizePath(
          `${this.settings.outputFolder}/${title.replace(/:/g, "-")}.md`,
        );
        output = await this.app.vault.create(
          this.nextAvailablePath(preferred),
          `${renderAsrFrontmatter({
            createdAt: draft.startedAt,
            provider: draft.provider ?? "Doubao",
            status: "Recovered",
          })}\n# ${title}${content}`,
        );
      }
      if (this.settings.liveDraft?.id === draft.id) {
        this.settings.liveDraft = null;
        this.uiState.recoveryDraft = null;
        await this.persistSettings();
      }
      await this.app.workspace.getLeaf(false).openFile(output);
      new Notice(t("Crisp ASR：已恢复实时转写", "Crisp ASR: Live transcript restored"));
      this.emit();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(t(`Crisp ASR 恢复失败：${message}`, `Crisp ASR: Restore failed: ${message}`), 8_000);
    } finally {
      this.restoringDraftId = null;
    }
  }

  async discardLiveDraft(): Promise<void> {
    if (!this.settings.liveDraft || this.restoringDraftId) {
      return;
    }
    this.settings.liveDraft = null;
    this.uiState.recoveryDraft = null;
    await this.persistSettings();
    this.emit();
  }

  getCustomVocabularyList(): string[] {
    const sourceText = this.settings.geminiCustomVocabulary.trim()
      || this.settings.hotwordsText.trim();
    if (!sourceText) return [];
    return sourceText
      .split(/[\n,，]+/)
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }

  private getApiKey(): string | null {
    const secretName = this.settings.sttEngine === "gemini"
      ? this.settings.geminiApiKeySecretName.trim()
      : this.settings.apiKeySecretName.trim();
    if (!secretName) {
      return null;
    }
    return this.app.secretStorage.getSecret(secretName)?.trim() || null;
  }

  /** File jobs may use MiMo while live dictation keeps the main engine. */
  private getFileApiKey(): string | null {
    if (this.settings.fileSttEngine !== "mimo") return this.getApiKey();
    const secretName = this.settings.mimoApiKeySecretName.trim();
    if (!secretName) return null;
    return this.app.secretStorage.getSecret(secretName)?.trim() || null;
  }

  private fileEngineLabel(): string {
    if (this.settings.fileSttEngine === "mimo") return "MiMo";
    return this.settings.sttEngine === "gemini" ? "Gemini" : t("豆包", "Doubao");
  }

  private showMissingFileKey(): void {
    new Notice(t(`请先在 Crisp ASR 设置中选择或创建 ${this.fileEngineLabel()} API Key`, `Select or create a ${this.fileEngineLabel()} API key in Crisp ASR settings first`), 6_000);
  }

  async testMimoConnection(): Promise<void> {
    if (!(await requireAsrLicense(this))) return;
    const apiKey = this.getFileApiKey();
    if (this.settings.fileSttEngine !== "mimo" || !apiKey) {
      this.showMissingFileKey();
      return;
    }
    try {
      await runMimoConnectionProbe(apiKey);
      new Notice(t("Crisp ASR：MiMo 连接正常", "Crisp ASR: MiMo connection OK"));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(t(`Crisp ASR MiMo 连接测试失败：${message}`, `Crisp ASR: MiMo connection test failed: ${message}`), 8_000);
    }
  }

  private getAiApiKey(): string | null {
    const secretName = this.settings.aiApiKeySecretName.trim();
    if (!secretName) {
      return null;
    }
    return this.app.secretStorage.getSecret(secretName)?.trim() || null;
  }

  async setDictationProfile(id: DictationProfileId): Promise<void> {
    this.settings.dictationProfileId = id;
    await this.persistSettings();
    this.emit();
  }

  private currentDictationProfile() {
    return resolveDictationProfile({
      id: this.settings.dictationProfileId,
      customName: this.settings.customProfileName,
      customContext: this.settings.customProfileContext,
      customInstruction: this.settings.customCreationPrompt,
    });
  }

  private async buildRecognition(
    target: TFile | null | undefined,
    live: boolean,
  ): Promise<RecognitionEnhancement> {
    let noteContext = "";
    if (this.settings.useActiveNoteContext && target?.extension === "md") {
      try {
        const content = await this.app.vault.cachedRead(target);
        noteContext = `${target.basename}\n${content.slice(0, 3_000)}`;
      } catch {
        noteContext = target.basename;
      }
    }
    return buildRecognitionEnhancement({
      hotwordsText: this.settings.hotwordsText,
      boostingTableId: this.settings.boostingTableId,
      profileContext: this.currentDictationProfile().context,
      noteContext,
      live,
      identifySpeakers: this.settings.identifySpeakers,
    });
  }

  private showMissingKey(): void {
    const engine = this.settings.sttEngine === "gemini" ? "Gemini" : t("豆包", "Doubao");
    new Notice(t(`请先在 Crisp ASR 设置中选择或创建 ${engine} API Key`, `Select or create a ${engine} API key in Crisp ASR settings first`), 6_000);
  }

  private showMissingAiKey(): void {
    new Notice(
      t("请先在 Crisp ASR 设置中选择或创建 AI 文本处理 API Key", "Select or create an AI text processing API key in Crisp ASR settings first"),
      6_000,
    );
  }

  private smartModeTitle(mode: AiProcessMode): string {
    if (mode === "polish") return t("润色整理", "Polish");
    if (mode === "extract") return t("重点提炼", "Extract highlights");
    return t("自定义处理", "Custom processing");
  }

  private smartModeLabel(mode: AiProcessMode): string {
    if (mode === "polish") {
      return "润色整理";
    }
    if (mode === "extract") {
      return "重点提炼";
    }
    return "自定义处理";
  }

  private async sendAiHttpRequest(
    request: AiHttpRequest,
  ): Promise<AiHttpResponse> {
    const response = await requestUrl({
      url: request.url,
      method: request.method,
      headers: request.headers,
      body: request.body,
      contentType: "application/json",
      throw: false,
    });
    let json: unknown = {};
    try {
      json = JSON.parse(response.text);
    } catch {
      json = response.json;
    }
    return {
      status: response.status,
      json,
      text: response.text,
    };
  }

  private async refreshSmartTarget(): Promise<void> {
    const target = await this.findSmartTarget();
    const path = target?.file.path ?? null;
    if (this.uiState.smartTargetPath !== path) {
      this.uiState.smartTargetPath = path;
      this.emit();
    }
  }

  private async findSmartTarget(): Promise<{
    file: TFile;
    transcript: string;
  } | null> {
    const candidates: TFile[] = [];
    const active = this.app.workspace.getActiveFile();
    if (active instanceof TFile && active.extension === "md") {
      candidates.push(active);
    }
    const persistedPath = this.uiState.smartTargetPath;
    if (persistedPath) {
      const persisted = this.app.vault.getAbstractFileByPath(persistedPath);
      if (
        persisted instanceof TFile
        && !candidates.some((file) => file.path === persisted.path)
      ) {
        candidates.push(persisted);
      }
    }
    const latestJob = [...this.uiState.jobs]
      .filter((job) => job.status === "completed" && job.outputPath)
      .sort((left, right) => right.updatedAt - left.updatedAt)[0];
    if (latestJob?.outputPath) {
      const latest = this.app.vault.getAbstractFileByPath(latestJob.outputPath);
      if (
        latest instanceof TFile
        && !candidates.some((file) => file.path === latest.path)
      ) {
        candidates.push(latest);
      }
    }
    for (const file of candidates) {
      try {
        const markdown = await this.app.vault.cachedRead(file);
        const transcript = extractLatestTranscript(markdown)?.text ?? "";
        if (transcript) {
          return { file, transcript };
        }
      } catch {
        // The file may have moved between workspace and vault reads.
      }
    }
    return null;
  }

  private async writeSmartResult(
    source: TFile,
    expectedTranscript: string,
    result: string,
    modeLabel: string,
  ): Promise<void> {
    if (this.settings.aiOutputMode === "same-note") {
      await this.app.vault.process(
        source,
        (content) => upsertSmartResult(
          content,
          expectedTranscript,
          result,
          modeLabel,
        ),
      );
      await this.app.workspace.getLeaf(false).openFile(source);
      this.uiState.smartTargetPath = source.path;
      this.emit();
      new Notice(t("Crisp ASR：智能整理已写入，原始转写保持不变", "Crisp ASR: Smart cleanup written; the original transcript is unchanged"));
      return;
    }
    await this.ensureFolder(this.settings.outputFolder);
    const title = `${source.basename} · 智能整理`;
    const preferred = normalizePath(
      `${this.settings.outputFolder}/${title}.md`,
    );
    const path = this.nextAvailablePath(preferred);
    const note = renderSmartResultNote({
      title,
      sourcePath: source.path,
      modeLabel,
      result,
      createdAt: new Date().toISOString(),
      provider: providerDisplayName(this.settings.aiProvider),
      model: this.settings.aiModel,
    });
    const created = await this.app.vault.create(path, note);
    await this.app.workspace.getLeaf(false).openFile(created);
    new Notice(t("Crisp ASR：已创建独立智能整理笔记", "Crisp ASR: Created a separate smart cleanup note"));
  }

  private handleCreatedFile(file: TAbstractFile): void {
    if (
      !this.settings.autoTranscribeRecordings
      || !(file instanceof TFile)
      || !isAudioPath(file.path)
      || !matchesAutoTranscribeScope(
        file.path,
        this.settings.autoTranscribeScope,
        this.settings.autoTranscribeFolder,
      )
      || this.settings.processedAudioPaths.includes(file.path)
      || this.isOwnLiveRecording(file.path)
    ) {
      return;
    }
    const target = this.app.workspace.getActiveFile();
    const timer = window.setTimeout(() => {
      this.autoTimers.delete(timer);
      if (this.settings.processedAudioPaths.includes(file.path)) {
        return;
      }
      void this.transcribeFile(
        file,
        target?.extension === "md" ? target : undefined,
      );
    }, 800);
    this.autoTimers.add(timer);
  }

  /** A recording Crisp ASR itself is saving for the running live session. */
  private isOwnLiveRecording(path: string): boolean {
    if (!this.liveSession || !this.settings.saveLiveAudio) {
      return false;
    }
    const folder = normalizePath(this.settings.liveAudioFolder);
    return path.startsWith(`${folder}/`);
  }

  private async writeFileTranscript(
    source: TFile,
    target: TFile | undefined,
    result: {
      text: string;
      utterances: TranscriptUtterance[];
      logId?: string;
    },
  ): Promise<TFile> {
    if (this.settings.outputMode === "current-note" && target) {
      const transcriptBody = renderSpeakerTranscript(result.utterances)
        || result.text.trim();
      const block = `\n\n## 音频转写 · ${source.basename}\n\n![[${source.path}]]\n\n${
        transcriptBody
      }\n`;
      await this.app.vault.process(target, (content) => content + block);
      return target;
    }
    await this.ensureFolder(this.settings.outputFolder);
    const preferred = buildSidecarPath(
      this.settings.outputFolder,
      source.path,
    );
    const path = this.nextAvailablePath(preferred);
    const note = renderTranscriptNote({
      title: `${source.basename} 转写`,
      sourcePath: source.path,
      createdAt: new Date().toISOString(),
      text: result.text,
      utterances: result.utterances,
      logId: result.logId,
      provider: this.settings.fileSttEngine === "mimo"
        ? "MiMo"
        : this.settings.sttEngine === "gemini" ? "Gemini" : "Doubao",
    });
    const created = await this.app.vault.create(path, note);
    // The transcript is saved at this point; failing to show it must not fail (and re-run) the job.
    try {
      await this.app.workspace.getLeaf(false).openFile(created);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      new Notice(t(`Crisp ASR：转写已保存到 ${created.path}，但打开失败：${message}`, `Crisp ASR: Transcript saved to ${created.path}, but opening it failed: ${message}`), 8_000);
    }
    return created;
  }

  private async writeLiveTranscript(
    session: LiveSession,
    text: string,
    audioPath?: string,
  ): Promise<TFile> {
    const block = renderLiveTranscriptBlock({
      startedAt: session.startedAt,
      text,
      utterances: session.accumulator.utterances(),
      body: renderMarkedTranscript(
        session.accumulator.utterances().map((utterance) => utterance.text),
        session.markers,
      ),
      ...(audioPath ? { audioPath } : {}),
    });
    if (session.target) {
      const current = this.app.vault.getAbstractFileByPath(session.target.path);
      if (current instanceof TFile) {
        await this.app.vault.process(current, (content) => content + block);
        return current;
      }
    }
    await this.ensureFolder(this.settings.outputFolder);
    const title = `实时转写 ${formatLocalMinute(session.startedAt)}`;
    const preferred = normalizePath(
      `${this.settings.outputFolder}/${title.replace(/:/g, "-")}.md`,
    );
    const path = this.nextAvailablePath(preferred);
    const created = await this.app.vault.create(
      path,
      `${renderAsrFrontmatter({
        createdAt: session.startedAt,
        provider: session.provider,
      })}\n# ${title}${block}`,
    );
    await this.app.workspace.getLeaf(false).openFile(created);
    return created;
  }

  private async ensureFolder(path: string): Promise<void> {
    const normalized = normalizePath(path);
    if (this.app.vault.getAbstractFileByPath(normalized)) {
      return;
    }
    const parts = normalized.split("/");
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current);
      }
    }
  }

  private nextAvailablePath(preferred: string): string {
    if (!this.app.vault.getAbstractFileByPath(preferred)) {
      return preferred;
    }
    const stem = preferred.replace(/\.md$/i, "");
    for (let index = 2; index < 1_000; index += 1) {
      const candidate = `${stem} ${index}.md`;
      if (!this.app.vault.getAbstractFileByPath(candidate)) {
        return candidate;
      }
    }
    throw new Error(t("无法为转写笔记分配唯一文件名", "Could not allocate a unique file name for the transcript note"));
  }

  private rememberProcessed(path: string): void {
    this.settings.processedAudioPaths = [
      ...this.settings.processedAudioPaths.filter((item) => item !== path),
      path,
    ].slice(-5_000);
  }

  private handleQueueChange(jobs: PersistedFileJob[]): void {
    this.settings.fileJobs = jobs;
    this.uiState.jobs = jobs;
    // Pulse only needs queue snapshots; level meters and live text would otherwise re-render its cards many times a second.
    this.notifyMemoViews();
    for (const job of jobs) {
      const previous = this.jobStatuses.get(job.id);
      if (previous !== job.status) {
        const name = job.sourcePath.split("/").pop() ?? job.sourcePath;
        if (job.status === "completed") {
          new Notice(t(`Crisp ASR：${name} 转写完成`, `Crisp ASR: ${name} transcription finished`));
        } else if (job.status === "failed") {
          new Notice(
            t(`Crisp ASR 转写失败：${job.lastError ?? "未知错误"}`, `Crisp ASR: Transcription failed: ${job.lastError ?? "Unknown error"}`),
            8_000,
          );
        }
      }
      this.jobStatuses.set(job.id, job.status);
    }
    const currentIds = new Set(jobs.map((job) => job.id));
    for (const id of this.jobStatuses.keys()) {
      if (!currentIds.has(id)) {
        this.jobStatuses.delete(id);
      }
    }
    this.emit();
  }

  private updateStatusBar(): void {
    if (!this.statusBar) {
      return;
    }
    if (this.uiState.mode === "listening") {
      this.statusBar.setText(`Crisp ASR · ${this.formatElapsed()}`);
      this.statusBar.show();
    } else {
      this.statusBar.hide();
    }
  }

  private notifyMemoViews(): void {
    this.app.workspace.trigger?.("crisp-asr:state");
  }

  private emit(): void {
    this.updateStatusBar();
    const latest = this.uiState.finalized[
      this.uiState.finalized.length - 1
    ]?.text ?? "";
    this.liveStrip?.update({
      mode: this.uiState.mode,
      elapsed: this.formatElapsed(),
      preview: this.uiState.preview || latest,
      level: this.uiState.inputLevel,
    });
    for (const listener of this.listeners) {
      listener();
    }
  }
}
