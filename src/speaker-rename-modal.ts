import { Modal, Notice, type App } from "obsidian";
import { t } from "./i18n";

export class SpeakerRenameModal extends Modal {
  constructor(
    app: App,
    private readonly speakers: readonly number[],
    private readonly applyNames: (names: Record<number, string>) => Promise<void>,
  ) { super(app); }

  onOpen(): void {
    this.titleEl.textContent = t("重命名说话人", "Rename speakers");
    const inputs = new Map<number, HTMLInputElement>();
    for (const speaker of this.speakers) {
      const row = this.contentEl.createDiv({ cls: "crisp-asr-speaker-rename__row" });
      row.createEl("label", { text: t(`说话人 ${speaker}`, `Speaker ${speaker}`) });
      const input = row.createEl("input", { type: "text", placeholder: t("输入姓名或角色", "Enter a name or role") });
      inputs.set(speaker, input);
    }
    const actions = this.contentEl.createDiv({ cls: "crisp-asr-smart-modal__actions" });
    const cancel = actions.createEl("button", { text: t("取消", "Cancel") });
    cancel.addEventListener("click", () => this.close());
    const save = actions.createEl("button", { text: t("保存", "Save"), cls: "mod-cta" });
    save.addEventListener("click", () => {
      const names: Record<number, string> = {};
      for (const [speaker, input] of inputs) if (input.value.trim()) names[speaker] = input.value.trim();
      save.disabled = true;
      void this.applyNames(names).then(() => {
        new Notice(t("Crisp ASR：说话人名称已更新", "Crisp ASR: Speaker names updated"));
        this.close();
      }).catch((error) => {
        save.disabled = false;
        new Notice(t(`Crisp ASR：重命名失败：${error instanceof Error ? error.message : String(error)}`, `Crisp ASR: Rename failed: ${error instanceof Error ? error.message : String(error)}`), 8_000);
      });
    });
  }

  onClose(): void { this.contentEl.empty(); }
}
