import {
  ItemView,
  setIcon,
  type WorkspaceLeaf,
} from "obsidian";
import type CrispAsrPlugin from "./main";
import type { PersistedFileJob } from "./settings";
import type { PersistedLiveDraft } from "./live-draft";
import { DICTATION_PROFILES } from "./dictation-profile";
import { CRISP_ASR_ICON_ID, ICON_BARS_SCALE_MIDDLE_SVG } from "./icon";
import { formatLocalMinute } from "./transcript";
import type { ReadAloudStatus } from "./read-aloud";
import { t } from "./i18n";

export const CRISP_ASR_VIEW_TYPE = "crisp-asr";

interface ViewSnapshot {
  mode: string;
  status: string;
  preview: string;
  targetPath: string | null;
  finalized: readonly unknown[];
  jobs: readonly unknown[];
  microphones: readonly unknown[];
  microphoneWarning: string;
  activeMicrophoneLabel: string;
  microphoneTestMode: string;
  microphoneDeviceId: string;
  saveLiveAudio: boolean;
  smartTargetPath: string | null;
  smartMode: string;
  smartProgress: string;
  elapsed: string;
  recoveryDraft: PersistedLiveDraft | null;
  dictationProfileId: string;
  markers: readonly unknown[];
  readAloudTargetPath: string | null;
  readAloudStatus: ReadAloudStatus | null;
}

function formatReadAloudStatus(status: ReadAloudStatus): string {
  const progress = `${status.index + 1}/${status.total}`;
  switch (status.state) {
    case "loading":
      return t(`${progress} · 生成中`, `${progress} · generating`);
    case "paused":
      return t(`${progress} · 已暂停`, `${progress} · paused`);
    default:
      return t(`${progress} · 朗读中`, `${progress} · reading`);
  }
}

function formatJobMessage(job: PersistedFileJob): string {
  const attempt = job.attempt > 0 ? t(` · 第 ${job.attempt} 次`, ` · attempt ${job.attempt}`) : "";
  switch (job.status) {
    case "queued":
      return t("等待转写", "Waiting to transcribe");
    case "preparing":
      return t(`正在准备音频${attempt}`, `Preparing audio${attempt}`);
    case "transcribing":
      return t(`语音识别中${attempt}`, `Recognizing speech${attempt}`);
    case "retry-wait":
      return t(`等待自动重试${attempt} · ${job.lastError ?? "临时错误"}`, `Waiting to retry${attempt} · ${job.lastError ?? "Temporary error"}`);
    case "completed":
      return job.outputPath ? t(`已写入 ${job.outputPath}`, `Written to ${job.outputPath}`) : t("转写完成", "Transcription finished");
    case "failed":
      return t(`失败${attempt} · ${job.lastError ?? "未知错误"}`, `Failed${attempt} · ${job.lastError ?? "Unknown error"}`);
  }
}

function transcriptCountLabel(count: number): string {
  return count > 0 ? t(`${count} 个确定分句`, `${count} confirmed segment(s)`) : t("等待声音", "Waiting for sound");
}

function basename(path: string): string {
  return path.split("/").pop() ?? path;
}

function createButton(
  container: HTMLElement,
  label: string,
  icon: string,
  className: string,
  onClick: () => void,
  disabled = false,
): HTMLButtonElement {
  const button = container.ownerDocument.createElement("button");
  button.className = `crisp-asr-button ${className}`;
  button.type = "button";
  button.disabled = disabled;
  const iconElement = container.ownerDocument.createElement("span");
  iconElement.className = "crisp-asr-button__icon";
  setIcon(iconElement, icon);
  const labelElement = container.ownerDocument.createElement("span");
  labelElement.textContent = label;
  button.append(iconElement, labelElement);
  button.addEventListener("click", onClick);
  container.append(button);
  return button;
}

export class CrispAsrView extends ItemView {
  private unsubscribe: (() => void) | null = null;
  private snapshot: ViewSnapshot | null = null;
  private levelMeter: HTMLElement | null = null;
  private levelFill: HTMLElement | null = null;
  private liveHeading: HTMLElement | null = null;
  private transcriptBody: HTMLElement | null = null;
  private transcriptCount: HTMLElement | null = null;
  private showAllJobs = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: CrispAsrPlugin,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return CRISP_ASR_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Crisp ASR";
  }

  getIcon(): string {
    return CRISP_ASR_ICON_ID;
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("crisp-asr-view");
    this.unsubscribe = this.plugin.subscribe(() => this.update());
    this.update();
    void this.plugin.refreshMicrophones(false);
  }

  async onClose(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.snapshot = null;
    this.levelMeter = null;
    this.levelFill = null;
    this.liveHeading = null;
    this.transcriptBody = null;
    this.transcriptCount = null;
  }

  private captureSnapshot(): ViewSnapshot {
    const state = this.plugin.uiState;
    return {
      mode: state.mode,
      status: state.status,
      preview: state.preview,
      targetPath: state.targetPath,
      finalized: state.finalized,
      jobs: state.jobs,
      microphones: state.microphones,
      microphoneWarning: state.microphoneWarning,
      activeMicrophoneLabel: state.activeMicrophoneLabel,
      microphoneTestMode: state.microphoneTestMode,
      microphoneDeviceId: this.plugin.settings.microphoneDeviceId,
      saveLiveAudio: this.plugin.settings.saveLiveAudio,
      smartTargetPath: state.smartTargetPath,
      smartMode: state.smartMode,
      smartProgress: state.smartProgress,
      elapsed: state.mode === "listening"
        ? this.plugin.formatElapsed()
        : "",
      recoveryDraft: state.recoveryDraft,
      dictationProfileId: this.plugin.settings.dictationProfileId,
      markers: state.markers,
      readAloudTargetPath: state.readAloudTargetPath ?? null,
      readAloudStatus: state.readAloudStatus ?? null,
    };
  }

  private snapshotsMatch(left: ViewSnapshot, right: ViewSnapshot): boolean {
    return left.preview === right.preview
      && left.finalized === right.finalized
      && this.controlsMatch(left, right);
  }

  /** Everything except the live transcript text. */
  private controlsMatch(left: ViewSnapshot, right: ViewSnapshot): boolean {
    return left.mode === right.mode
      && left.status === right.status
      && left.targetPath === right.targetPath
      && left.jobs === right.jobs
      && left.microphones === right.microphones
      && left.microphoneWarning === right.microphoneWarning
      && left.activeMicrophoneLabel === right.activeMicrophoneLabel
      && left.microphoneTestMode === right.microphoneTestMode
      && left.microphoneDeviceId === right.microphoneDeviceId
      && left.saveLiveAudio === right.saveLiveAudio
      && left.smartTargetPath === right.smartTargetPath
      && left.smartMode === right.smartMode
      && left.smartProgress === right.smartProgress
      && left.recoveryDraft === right.recoveryDraft
      && left.dictationProfileId === right.dictationProfileId
      && left.markers === right.markers
      && left.readAloudTargetPath === right.readAloudTargetPath
      && left.readAloudStatus === right.readAloudStatus;
  }

  private update(): void {
    const next = this.captureSnapshot();
    if (this.snapshot && this.snapshotsMatch(this.snapshot, next)) {
      this.updateLevelMeter();
      this.updateElapsed(next.elapsed);
      this.snapshot = next;
      return;
    }
    // Recognition updates arrive several times per second while dictating.
    // Rebuilding the whole panel for each one replaces the buttons between
    // mousedown and mouseup, so clicks on 结束并写入 / 重点 get lost.
    if (
      this.snapshot
      && this.controlsMatch(this.snapshot, next)
      && this.patchTranscript()
    ) {
      this.updateLevelMeter();
      this.updateElapsed(next.elapsed);
      this.snapshot = next;
      return;
    }
    this.render(next);
    this.snapshot = next;
  }

  private patchTranscript(): boolean {
    const body = this.transcriptBody;
    const count = this.transcriptCount;
    const state = this.plugin.uiState;
    if (
      !body
      || !count
      || !this.contentEl.contains(body)
      || (state.finalized.length === 0 && !state.preview)
      || body.querySelector(".crisp-asr-empty")
    ) {
      return false;
    }
    const previousScrollTop = body.scrollTop;
    const followedLatest = body.scrollHeight
      - previousScrollTop
      - body.clientHeight <= 24;
    const desired = state.finalized.map((utterance) => ({
      text: utterance.text,
      className: "crisp-asr-utterance",
    }));
    if (state.preview) {
      desired.push({
        text: state.preview,
        className: "crisp-asr-utterance is-preview",
      });
    }
    const existing = Array.from(body.children) as HTMLElement[];
    desired.forEach((item, index) => {
      let paragraph = existing[index];
      if (!paragraph) {
        paragraph = body.ownerDocument.createElement("p");
        body.append(paragraph);
      }
      if (paragraph.className !== item.className) {
        paragraph.className = item.className;
      }
      if (paragraph.textContent !== item.text) {
        paragraph.textContent = item.text;
      }
    });
    for (const extra of existing.slice(desired.length)) {
      extra.remove();
    }
    count.textContent = transcriptCountLabel(state.finalized.length);
    body.scrollTop = followedLatest ? body.scrollHeight : previousScrollTop;
    return true;
  }

  private updateLevelMeter(): void {
    const level = Math.max(0, Math.min(1, this.plugin.uiState.inputLevel));
    const percentage = Math.round(level * 100);
    if (this.levelMeter) {
      this.levelMeter.ariaLabel = t(`输入音量 ${percentage}%`, `Input level ${percentage}%`);
    }
    if (this.levelFill) {
      this.levelFill.style.width = `${percentage}%`;
    }
  }

  private updateElapsed(elapsed: string): void {
    if (this.liveHeading && this.plugin.uiState.mode === "listening") {
      this.liveHeading.textContent = t(`实时听写 · ${elapsed}`, `Live dictation · ${elapsed}`);
    }
  }

  private render(snapshot: ViewSnapshot): void {
    const state = this.plugin.uiState;
    const document = this.contentEl.ownerDocument;
    const previousTranscript = this.contentEl.querySelector<HTMLElement>(
      ".crisp-asr-transcript__body",
    );
    const previousScrollTop = previousTranscript?.scrollTop ?? 0;
    const followedLatest = !previousTranscript
      || previousTranscript.scrollHeight
        - previousScrollTop
        - previousTranscript.clientHeight <= 24;
    this.contentEl.empty();
    this.levelMeter = null;
    this.levelFill = null;
    this.liveHeading = null;
    this.transcriptBody = null;
    this.transcriptCount = null;

    const shell = document.createElement("div");
    shell.className = "crisp-asr-shell";

    const header = document.createElement("header");
    header.className = "crisp-asr-header";
    const identity = document.createElement("div");
    identity.className = "crisp-asr-identity";
    const mark = document.createElement("span");
    mark.className = `crisp-asr-mark is-${state.mode}`;
    mark.classList.toggle("is-transcribing", state.jobs.some(job => job.status === "transcribing"));
    mark.innerHTML = ICON_BARS_SCALE_MIDDLE_SVG;
    const heading = document.createElement("div");
    const title = document.createElement("h2");
    title.textContent = "Crisp ASR";
    heading.append(title);
    identity.append(mark, heading);
    const badge = document.createElement("span");
    badge.className = `crisp-asr-status is-${state.mode}`;
    badge.textContent = state.status;
    header.append(identity, badge);

    const recovery = state.recoveryDraft
      ? document.createElement("section")
      : null;
    if (recovery && state.recoveryDraft) {
      recovery.className = "crisp-asr-card crisp-asr-recovery";
      const recoveryTitle = document.createElement("div");
      recoveryTitle.className = "crisp-asr-card__title";
      const recoveryHeading = document.createElement("strong");
      recoveryHeading.textContent = t("发现未写入的实时转写", "Unwritten live transcript found");
      const recoveryTime = document.createElement("span");
      recoveryTime.textContent = formatLocalMinute(
        state.recoveryDraft.startedAt,
      );
      recoveryTitle.append(recoveryHeading, recoveryTime);
      const recoveryDescription = document.createElement("p");
      recoveryDescription.className = "crisp-asr-recovery__description";
      recoveryDescription.textContent = state.recoveryDraft.targetPath
        ? t(`原目标：${state.recoveryDraft.targetPath}`, `Original target: ${state.recoveryDraft.targetPath}`)
        : t("原听写没有指定目标笔记", "The original dictation had no target note");
      const recoveryActions = document.createElement("div");
      recoveryActions.className = "crisp-asr-recovery__actions";
      createButton(
        recoveryActions,
        t("写回原笔记", "Write to original note"),
        "undo-2",
        "is-primary",
        () => void this.plugin.restoreLiveDraft("target"),
        state.mode !== "idle" && state.mode !== "error",
      );
      createButton(
        recoveryActions,
        t("创建恢复笔记", "Create recovery note"),
        "file-plus-2",
        "is-secondary",
        () => void this.plugin.restoreLiveDraft("new-note"),
        state.mode !== "idle" && state.mode !== "error",
      );
      const discard = document.createElement("button");
      discard.type = "button";
      discard.className = "crisp-asr-recovery__discard";
      discard.textContent = t("丢弃", "Discard");
      discard.disabled = state.mode !== "idle" && state.mode !== "error";
      discard.addEventListener("click", () => {
        void this.plugin.discardLiveDraft();
      });
      recoveryActions.append(discard);
      recovery.append(recoveryTitle, recoveryDescription, recoveryActions);
    }

    const controls = document.createElement("section");
    controls.className = "crisp-asr-card crisp-asr-controls";
    const controlTitle = document.createElement("div");
    controlTitle.className = "crisp-asr-card__title";
    const controlHeading = document.createElement("strong");
    controlHeading.textContent = state.mode === "listening"
      ? t(`实时听写 · ${snapshot.elapsed}`, `Live dictation · ${snapshot.elapsed}`)
      : t("实时听写", "Live dictation");
    this.liveHeading = controlHeading;
    const controlDescription = document.createElement("span");
    controlDescription.textContent = state.targetPath
      ? t(`将写入 ${state.targetPath}`, `Will write to ${state.targetPath}`)
      : state.mode === "connecting"
          || state.mode === "listening"
          || state.mode === "finishing"
        ? t("结束后将创建一篇转写笔记", "A transcript note will be created when you stop")
        : t("可直接开始；未打开笔记时会新建转写笔记", "Ready to start; a new transcript note is created if no note is open");
    controlTitle.append(controlHeading, controlDescription);
    const actionRow = document.createElement("div");
    actionRow.className = "crisp-asr-actions";
    const sourceControls = document.createElement("div");
    sourceControls.className = "crisp-asr-source-controls";
    const locked = state.mode !== "idle" && state.mode !== "error";
    const testingMicrophone = state.microphoneTestMode === "testing";

    const profileField = document.createElement("label");
    profileField.className = "crisp-asr-field crisp-asr-profile-field";
    const profileLabel = document.createElement("span");
    profileLabel.className = "crisp-asr-field__header";
    profileLabel.textContent = t("口述场景", "Dictation scenario");
    const profileSelect = document.createElement("select");
    profileSelect.className = "crisp-asr-profile dropdown";
    profileSelect.disabled = locked;
    for (const profile of DICTATION_PROFILES) {
      const option = document.createElement("option");
      option.value = profile.id;
      option.textContent = profile.name;
      profileSelect.append(option);
    }
    profileSelect.value = this.plugin.settings.dictationProfileId;
    profileSelect.addEventListener("change", () => {
      void this.plugin.setDictationProfile(profileSelect.value as typeof this.plugin.settings.dictationProfileId);
    });
    profileField.append(profileLabel, profileSelect);
    sourceControls.append(profileField);

    const microphoneField = document.createElement("label");
    microphoneField.className = "crisp-asr-field crisp-asr-microphone-field";
    const microphoneHeader = document.createElement("span");
    microphoneHeader.className = "crisp-asr-field__header";
    const microphoneLabel = document.createElement("span");
    microphoneLabel.textContent = t("麦克风", "Microphone");
    const refresh = document.createElement("button");
    refresh.type = "button";
    refresh.className = "crisp-asr-device-refresh clickable-icon";
    refresh.ariaLabel = t("刷新麦克风设备", "Refresh microphone devices");
    refresh.disabled = locked || testingMicrophone;
    setIcon(refresh, "refresh-cw");
    refresh.addEventListener("click", () => {
      void this.plugin.refreshMicrophones(true);
    });
    const microphoneHeaderActions = document.createElement("span");
    microphoneHeaderActions.className = "crisp-asr-device-actions";
    const testMicrophone = document.createElement("button");
    testMicrophone.type = "button";
    testMicrophone.className = "crisp-asr-microphone-test";
    testMicrophone.textContent = testingMicrophone ? t("停止测试", "Stop test") : t("测试麦克风", "Test microphone");
    testMicrophone.disabled = locked;
    testMicrophone.addEventListener("click", () => {
      void this.plugin.toggleMicrophoneTest();
    });
    microphoneHeaderActions.append(testMicrophone, refresh);
    microphoneHeader.append(microphoneLabel, microphoneHeaderActions);
    const microphoneSelect = document.createElement("select");
    microphoneSelect.className = "crisp-asr-microphone dropdown";
    microphoneSelect.disabled = locked || testingMicrophone;
    for (const microphone of state.microphones) {
      const option = document.createElement("option");
      option.value = microphone.deviceId;
      option.textContent = microphone.label;
      microphoneSelect.append(option);
    }
    microphoneSelect.value = this.plugin.settings.microphoneDeviceId;
    microphoneSelect.addEventListener("change", () => {
      void this.plugin.setMicrophoneDevice(microphoneSelect.value);
    });
    microphoneField.append(microphoneHeader, microphoneSelect);
    if (state.microphoneWarning) {
      const warning = document.createElement("span");
      warning.className = "crisp-asr-device-warning";
      warning.textContent = state.microphoneWarning;
      microphoneField.append(warning);
    }
    if (testingMicrophone && state.activeMicrophoneLabel) {
      const active = document.createElement("span");
      active.className = "crisp-asr-active-microphone";
      active.textContent = t(`正在测试：${state.activeMicrophoneLabel}`, `Testing: ${state.activeMicrophoneLabel}`);
      microphoneField.append(active);
    }
    sourceControls.append(microphoneField);

    const recordingRow = document.createElement("div");
    recordingRow.className = "crisp-asr-recording-row";
    const saveAudio = document.createElement("label");
    saveAudio.className = "crisp-asr-save-audio";
    const saveCheckbox = document.createElement("input");
    saveCheckbox.type = "checkbox";
    saveCheckbox.checked = this.plugin.settings.saveLiveAudio;
    saveCheckbox.disabled = locked;
    saveCheckbox.addEventListener("change", () => {
      void this.plugin.setSaveLiveAudio(saveCheckbox.checked);
    });
    const saveLabel = document.createElement("span");
    saveLabel.textContent = t("保存本次原始音频", "Save the raw audio of this session");
    saveAudio.append(saveCheckbox, saveLabel);
    const level = document.createElement("div");
    level.className = "crisp-asr-level";
    level.ariaLabel = t(`输入音量 ${Math.round(state.inputLevel * 100)}%`, `Input level ${Math.round(state.inputLevel * 100)}%`);
    const levelFill = document.createElement("i");
    levelFill.className = "crisp-asr-level__fill";
    level.append(levelFill);
    this.levelMeter = level;
    this.levelFill = levelFill;
    this.updateLevelMeter();
    recordingRow.append(saveAudio, level);
    sourceControls.append(recordingRow);

    createButton(
      actionRow,
      t("开始", "Start"),
      "mic",
      "is-primary",
      () => void this.plugin.startLiveTranscription(),
      state.mode !== "idle" && state.mode !== "error",
    );
    const connecting = state.mode === "connecting";
    createButton(
      actionRow,
      connecting ? t("取消", "Cancel") : t("结束并写入", "Stop and write"),
      connecting ? "x" : "square",
      "is-secondary",
      () => void this.plugin.stopLiveTranscription(),
      state.mode !== "listening" && !connecting,
    );
    controls.append(controlTitle, sourceControls, actionRow);

    if (state.mode === "listening") {
      const markers = document.createElement("div");
      markers.className = "crisp-asr-marker-actions";
      createButton(markers, t("重点", "Highlight"), "star", "is-secondary", () => void this.plugin.addLiveMarker("important"));
      createButton(markers, t("新段落", "New paragraph"), "pilcrow", "is-secondary", () => void this.plugin.addLiveMarker("paragraph"));
      createButton(markers, t("待确认", "To confirm"), "circle-help", "is-secondary", () => void this.plugin.addLiveMarker("question"));
      controls.append(markers);
    }

    const transcript = document.createElement("section");
    transcript.className = "crisp-asr-card crisp-asr-transcript";
    const transcriptHeading = document.createElement("div");
    transcriptHeading.className = "crisp-asr-card__title";
    const transcriptTitle = document.createElement("strong");
    transcriptTitle.textContent = t("转写流", "Transcript");
    const count = document.createElement("span");
    count.textContent = transcriptCountLabel(state.finalized.length);
    this.transcriptCount = count;
    transcriptHeading.append(transcriptTitle, count);
    const transcriptBody = document.createElement("div");
    transcriptBody.className = "crisp-asr-transcript__body";
    this.transcriptBody = transcriptBody;
    if (state.finalized.length === 0 && !state.preview) {
      const empty = document.createElement("div");
      empty.className = "crisp-asr-empty";
      const emptyIcon = document.createElement("span");
      setIcon(emptyIcon, "audio-waveform");
      const emptyText = document.createElement("p");
      emptyText.textContent = t("开始实时听写，或在文件列表右键音频进行转写。", "Start live dictation, or right-click an audio file in the file list to transcribe it.");
      empty.append(emptyIcon, emptyText);
      transcriptBody.append(empty);
    } else {
      for (const utterance of state.finalized) {
        const paragraph = document.createElement("p");
        paragraph.className = "crisp-asr-utterance";
        paragraph.textContent = utterance.text;
        transcriptBody.append(paragraph);
      }
      if (state.preview) {
        const preview = document.createElement("p");
        preview.className = "crisp-asr-utterance is-preview";
        preview.textContent = state.preview;
        transcriptBody.append(preview);
      }
    }
    transcript.append(transcriptHeading, transcriptBody);

    const smart = document.createElement("section");
    smart.className = "crisp-asr-card crisp-asr-smart";
    const smartHeading = document.createElement("div");
    smartHeading.className = "crisp-asr-card__title";
    const smartTitle = document.createElement("strong");
    smartTitle.textContent = t("智能处理", "Smart processing");
    const smartTarget = document.createElement("span");
    smartTarget.textContent = state.smartMode === "processing"
      ? state.smartProgress || t("正在处理", "Processing")
      : state.smartTargetPath
        ? basename(state.smartTargetPath)
        : t("打开一篇转写笔记", "Open a transcript note");
    smartHeading.append(smartTitle, smartTarget);
    const smartActions = document.createElement("div");
    smartActions.className = "crisp-asr-smart-actions";
    const smartDisabled = !state.smartTargetPath
      || state.smartMode === "processing";
    createButton(
      smartActions,
      t("分阶段创作", "Staged drafting"),
      "workflow",
      "is-primary",
      () => void this.plugin.startCreationWorkflow(),
      smartDisabled,
    );
    createButton(
      smartActions,
      t("润色整理", "Polish"),
      "wand-sparkles",
      "is-secondary",
      () => void this.plugin.startSmartProcessing("polish"),
      smartDisabled,
    );
    createButton(
      smartActions,
      t("重点提炼", "Extract highlights"),
      "list-checks",
      "is-secondary",
      () => void this.plugin.startSmartProcessing("extract"),
      smartDisabled,
    );
    createButton(
      smartActions,
      t("自定义", "Custom"),
      "sliders-horizontal",
      "is-secondary",
      () => void this.plugin.startSmartProcessing("custom"),
      smartDisabled,
    );
    smart.append(smartHeading, smartActions);

    const readAloud = document.createElement("section");
    readAloud.className = "crisp-asr-card crisp-asr-read-aloud";
    const readAloudHeading = document.createElement("div");
    readAloudHeading.className = "crisp-asr-card__title";
    const readAloudTitle = document.createElement("strong");
    readAloudTitle.textContent = t("朗读", "Read aloud");
    const readAloudTarget = document.createElement("span");
    readAloudTarget.textContent = snapshot.readAloudStatus
      ? formatReadAloudStatus(snapshot.readAloudStatus)
      : snapshot.readAloudTargetPath
        ? basename(snapshot.readAloudTargetPath)
        : t("打开一篇笔记", "Open a note");
    readAloudHeading.append(readAloudTitle, readAloudTarget);
    const readAloudActions = document.createElement("div");
    readAloudActions.className = "crisp-asr-read-aloud-actions";
    if (snapshot.readAloudStatus) {
      const paused = snapshot.readAloudStatus.state === "paused";
      createButton(
        readAloudActions,
        paused ? t("继续", "Resume") : t("暂停", "Pause"),
        paused ? "play" : "pause",
        "is-primary",
        () => this.plugin.toggleReadAloudPause(),
      );
      createButton(
        readAloudActions,
        t("停止", "Stop"),
        "square",
        "is-secondary",
        () => this.plugin.stopReadAloud(),
      );
    } else {
      createButton(
        readAloudActions,
        t("朗读当前笔记", "Read current note aloud"),
        "volume-2",
        "is-primary",
        () => void this.plugin.readAloudTarget(),
        !snapshot.readAloudTargetPath,
      );
    }
    readAloud.append(readAloudHeading, readAloudActions);

    const jobs = document.createElement("section");
    jobs.className = "crisp-asr-card crisp-asr-jobs";
    const jobsHeading = document.createElement("div");
    jobsHeading.className = "crisp-asr-card__title";
    const jobsTitle = document.createElement("strong");
    jobsTitle.textContent = t("最近任务", "Recent tasks");
    const jobsMeta = document.createElement("div");
    jobsMeta.className = "crisp-asr-jobs__meta";
    const jobsCount = document.createElement("span");
    jobsCount.textContent = state.jobs.length > 0
      ? t(`${state.jobs.length} 项`, `${state.jobs.length} item(s)`)
      : t("暂无", "None");
    jobsMeta.append(jobsCount);
    const scanButton = document.createElement("button");
    scanButton.type = "button";
    scanButton.className = "crisp-asr-jobs__scan clickable-icon";
    scanButton.textContent = t("扫描录音", "Scan recordings");
    scanButton.ariaLabel = t("扫描未转写录音", "Scan untranscribed recordings");
    scanButton.addEventListener("click", () => {
      void this.plugin.scanUntranscribedRecordings();
    });
    jobsMeta.append(scanButton);
    if (state.jobs.length > 5) {
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "crisp-asr-jobs__toggle";
      toggle.textContent = this.showAllJobs ? t("收起", "Collapse") : t("查看全部", "Show all");
      toggle.setAttribute("aria-expanded", String(this.showAllJobs));
      toggle.addEventListener("click", () => {
        this.showAllJobs = !this.showAllJobs;
        this.snapshot = null;
        this.update();
      });
      jobsMeta.append(toggle);
    }
    jobsHeading.append(jobsTitle, jobsMeta);
    jobs.append(jobsHeading);
    const orderedJobs = [...state.jobs]
      .sort((left, right) => right.updatedAt - left.updatedAt);
    const recentJobs = this.showAllJobs ? orderedJobs : orderedJobs.slice(0, 5);
    for (const job of recentJobs) {
      const row = document.createElement("div");
      row.className = `crisp-asr-job is-${job.status}`;
      const jobIcon = document.createElement("span");
      setIcon(
        jobIcon,
        job.status === "completed"
          ? "check"
          : job.status === "failed"
            ? "triangle-alert"
            : "loader-circle",
      );
      const jobInfo = document.createElement("div");
      const jobName = document.createElement("strong");
      jobName.textContent = basename(job.sourcePath);
      const jobMessage = document.createElement("span");
      jobMessage.textContent = formatJobMessage(job);
      jobInfo.append(jobName, jobMessage);
      const jobActions = document.createElement("div");
      jobActions.className = "crisp-asr-job__actions";
      if (job.status === "failed") {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = t("重试", "Retry");
        retry.addEventListener("click", () => {
          void this.plugin.retryFileJob(job.id);
        });
        jobActions.append(retry);
      }
      if (job.status === "completed" && job.outputPath) {
        const open = document.createElement("button");
        open.type = "button";
        open.textContent = t("打开", "Open");
        open.addEventListener("click", () => {
          void this.plugin.openFileJobResult(job.id);
        });
        jobActions.append(open);
      }
      if (
        job.status === "completed"
        || job.status === "failed"
        || job.status === "queued"
      ) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = job.status === "queued" ? t("取消", "Cancel") : t("移除", "Remove");
        remove.addEventListener("click", () => {
          void this.plugin.removeFileJob(job.id);
        });
        jobActions.append(remove);
      }
      row.append(jobIcon, jobInfo, jobActions);
      jobs.append(row);
    }

    shell.append(header);
    if (recovery) {
      shell.append(recovery);
    }
    shell.append(controls, transcript, smart, readAloud, jobs);
    this.contentEl.append(shell);
    transcriptBody.scrollTop = followedLatest
      ? transcriptBody.scrollHeight
      : previousScrollTop;
  }
}
