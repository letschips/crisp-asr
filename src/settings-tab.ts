import {
  Notice,
  PluginSettingTab,
  SecretComponent,
  Setting,
  setIcon,
  type App,
} from "obsidian";
import type CrispAsrPlugin from "./main";
import { CRISP_ASR_ICON_ID } from "./icon";
import { renderAboutCard } from "./settings-about";
import type { AiProvider } from "./settings";
import type { SilenceAction, SilenceDurationSeconds } from "./settings";
import { normalizeLicenseCode, verifyLicenseCode } from "./license";
import { DEEPSEEK_MODELS, DEFAULT_DEEPSEEK_MODEL } from "./ai-provider";
import shortcutQrCode from "./assets/shortcut-qr.png";
import { DICTATION_PROFILES, type DictationProfileId } from "./dictation-profile";
import {
  GEMINI_TTS_MODELS,
  GEMINI_TTS_VOICES,
  type GeminiTtsModel,
} from "./gemini-tts";
import { t } from "./i18n";

const CRISP_SHORTCUT_URL =
  "https://www.icloud.com/shortcuts/b5c18553917b4f96bb302f88ccb2f0d4";

function createSettingGroup(
  container: HTMLElement,
  title: string,
  description: string,
  open: boolean,
): HTMLElement {
  const document = container.ownerDocument;
  const card = document.createElement("details");
  card.className = "crisp-asr-setting-card";
  card.open = open;
  const summary = document.createElement("summary");
  const info = document.createElement("span");
  const heading = document.createElement("strong");
  heading.textContent = title;
  info.append(heading);
  if (description) {
    const copy = document.createElement("span");
    copy.textContent = description;
    info.append(copy);
  }
  const chevron = document.createElement("i");
  summary.append(info, chevron);
  const content = document.createElement("div");
  content.className = "crisp-asr-setting-card__content";
  card.append(summary, content);
  container.append(card);
  return content;
}

export class CrispAsrSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: CrispAsrPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("crisp-asr-settings");
    const header = containerEl.createDiv({ cls: "crisp-brand-header" });
    setIcon(header.createDiv({ cls: "crisp-brand-logo" }), CRISP_ASR_ICON_ID);
    header.createEl("h2", { text: "Crisp ASR" });
    containerEl.createEl("p", { text: t("开口说，落成笔记", "Speak it, save it as a note"), cls: "crisp-brand-slogan" });

    // -----------------------------------------------------------------
    // 1. 软件授权组 (提升至最顶部)
    // -----------------------------------------------------------------
    const licenseGroup = createSettingGroup(
      containerEl,
      t("软件授权", "License"),
      "",
      true,
    );

    const statusSetting = new Setting(licenseGroup)
      .setName(t("当前激活状态", "License status"))
      .setDesc(t("正在验证授权状态...", "Checking license status..."));

    let isActivated = false;
    // 授权是异步验证的：先按未激活渲染，验证通过后再把这些说明改成激活后的文案。
    const lockedSettings: Array<[Setting, string]> = [];
    const lockable = (setting: Setting, activatedDesc: string): Setting => {
      lockedSettings.push([setting, activatedDesc]);
      return setting.setDesc(isActivated ? activatedDesc : t("🔒 先激活 Crisp ASR", "🔒 Activate Crisp ASR first"));
    };

    new Setting(licenseGroup)
      .setName(t("输入授权码", "Enter license key"))
      .addText((text) => text
        .setPlaceholder(t("粘贴授权码字符串...", "Paste your license key..."))
        .setValue(this.plugin.settings.licenseCode)
        .onChange(async (value) => {
          this.plugin.settings.licenseCode = normalizeLicenseCode(value);
          await this.plugin.saveSettings();
        }))
      .addButton((button) => button
        .setButtonText(t("激活 / 重新验证", "Activate / Recheck"))
        .setCta()
        .onClick(async () => {
          const code = normalizeLicenseCode(this.plugin.settings.licenseCode);
          if (code !== this.plugin.settings.licenseCode) {
            this.plugin.settings.licenseCode = code;
            await this.plugin.saveSettings();
          }
          const result = await verifyLicenseCode(code);
          if (result.valid && result.payload) {
            new Notice(t(`🎉 激活成功！欢迎使用，${result.payload.userName}`, `🎉 Activated. Welcome, ${result.payload.userName}`));
            this.display();
          } else {
            new Notice(t(`❌ 激活失败: ${result.reason}`, `❌ Activation failed: ${result.reason}`));
          }
        }));

    // 检查初始激活状态
    if (this.plugin.settings.licenseCode) {
      void verifyLicenseCode(this.plugin.settings.licenseCode).then((verifyRes) => {
        if (verifyRes.valid && verifyRes.payload) {
          isActivated = true;
          for (const [setting, desc] of lockedSettings) setting.setDesc(desc);
          statusSetting.setDesc(
            t(`✅ 已激活（授权给: ${verifyRes.payload.userName}，到期时间: ${verifyRes.payload.expiresAt.split("T")[0]}）`, `✅ Activated (licensed to ${verifyRes.payload.userName}, expires ${verifyRes.payload.expiresAt.split("T")[0]})`),
          );
        } else {
          statusSetting.setDesc(
            t(`❌ 未激活（${verifyRes.reason || "授权码无效"}）`, `❌ Not activated (${verifyRes.reason || "Invalid license key"})`),
          );
        }
      });
    } else {
      statusSetting.setDesc(t("❌ 未激活", "❌ Not activated"));
    }

    // -----------------------------------------------------------------
    // 2. 语音识别引擎选择
    // -----------------------------------------------------------------
    const engineGroup = createSettingGroup(
      containerEl,
      t("语音识别引擎", "Speech recognition engine"),
      "",
      true,
    );

    new Setting(engineGroup)
      .setName(t("当前引擎", "Engine"))
      .addDropdown((dropdown) => dropdown
        .addOption("doubao", t("火山引擎 · 豆包 ASR", "Volcengine · Doubao ASR"))
        .addOption("gemini", "Google · Gemini 3.5 Transcribe")
        .setValue(this.plugin.settings.sttEngine)
        .onChange(async (value) => {
          this.plugin.settings.sttEngine = value as "doubao" | "gemini";
          await this.plugin.saveSettings();
          this.display();
        }));

    new Setting(engineGroup)
      .setName(t("文件转写", "File transcription"))
      .addDropdown((dropdown) => dropdown
        .addOption("same", t("跟随当前引擎", "Same as engine"))
        .addOption("mimo", t("小米 MiMo（仅文件）", "Xiaomi MiMo (files only)"))
        .setValue(this.plugin.settings.fileSttEngine)
        .onChange(async (value) => {
          this.plugin.settings.fileSttEngine = value === "mimo" ? "mimo" : "same";
          await this.plugin.saveSettings();
          this.display();
        }));

    if (this.plugin.settings.fileSttEngine === "mimo") {
      lockable(new Setting(engineGroup).setName("MiMo API Key"), "")
        .addComponent((container) =>
          new SecretComponent(this.app, container)
            .setValue(this.plugin.settings.mimoApiKeySecretName)
            .onChange(async (value) => {
              if (!isActivated) {
                const check = await verifyLicenseCode(this.plugin.settings.licenseCode);
                if (!check.valid) {
                  new Notice(t("🔒 请先在上方【软件授权】中激活 Crisp ASR 软件！", "🔒 Activate Crisp ASR in the License section above first."));
                  return;
                }
              }
              this.plugin.settings.mimoApiKeySecretName = value;
              await this.plugin.saveSettings();
            })
        )
        .addButton((button) => button
          .setButtonText(t("测试", "Test"))
          .onClick(async () => {
            await this.plugin.testMimoConnection();
          }));
    }

    if (this.plugin.settings.sttEngine === "gemini") {
      // -----------------------------------------------------------------
      // 3. Gemini 3.5 Transcribe 连接与配置
      // -----------------------------------------------------------------
      const geminiGroup = createSettingGroup(
        containerEl,
        t("Gemini 3.5 Transcribe 连接与配置", "Gemini 3.5 Transcribe connection and setup"),
        t("文件最长 1 小时，带说话人或时间戳 30 分钟；实时单次最多 10 分钟", "Files up to 1 hour (30 minutes with speakers or timestamps); up to 10 minutes per live session"),
        true,
      );

      lockable(new Setting(geminiGroup).setName("Gemini API Key"), "")
        .addComponent((container) =>
          new SecretComponent(this.app, container)
            .setValue(this.plugin.settings.geminiApiKeySecretName)
            .onChange(async (value) => {
              if (!isActivated) {
                const check = await verifyLicenseCode(this.plugin.settings.licenseCode);
                if (!check.valid) {
                  new Notice(t("🔒 请先在上方【软件授权】中激活 Crisp ASR 软件！", "🔒 Activate Crisp ASR in the License section above first."));
                  return;
                }
              }
              this.plugin.settings.geminiApiKeySecretName = value;
              await this.plugin.saveSettings();
            })
        );

      new Setting(geminiGroup)
        .setName(t("转写模式", "Transcription mode"))
        .setDesc(t("Smart 去口头语并排版；Verbatim 保留原字词", "Smart removes filler words and formats text; Verbatim keeps the exact words"))
        .addDropdown((dropdown) => dropdown
          .addOption("smart", t("智能转写 (Smart · 自动修剪与排版)", "Smart (trims and formats automatically)"))
          .addOption("verbatim", t("原始逐字 (Verbatim · 逐字稿与时间戳)", "Verbatim (exact words and timestamps)"))
          .setValue(this.plugin.settings.geminiMode)
          .onChange(async (value) => {
            this.plugin.settings.geminiMode = value as "smart" | "verbatim";
            await this.plugin.saveSettings();
            this.display();
          }));

      const isSmart = this.plugin.settings.geminiMode !== "verbatim";

      const diarizationSetting = new Setting(geminiGroup)
        .setName(t("区分说话人 (Diarization)", "Identify speakers (diarization)"))
        .setDesc(
          isSmart
            ? t("⚠️ Smart 模式下已自动禁用（Google 官方规则：Smart 模式与说话人分离互斥）", "⚠️ Disabled automatically in Smart mode (Google: Smart mode and speaker separation are mutually exclusive)")
            : ""
        )
        .addToggle((toggle) => toggle
          .setValue(!isSmart && this.plugin.settings.geminiIdentifySpeakers)
          .setDisabled(isSmart)
          .onChange(async (value) => {
            this.plugin.settings.geminiIdentifySpeakers = value;
            await this.plugin.saveSettings();
            this.display();
          }));
      if (isSmart) {
        diarizationSetting.settingEl.addClass("is-disabled");
      }

      const timestampSetting = new Setting(geminiGroup)
        .setName(t("词级时间戳 (Word Timestamps)", "Word timestamps"))
        .setDesc(
          isSmart
            ? t("⚠️ Smart 模式下已自动禁用（Google 官方规则：Smart 模式与词级时间戳互斥）", "⚠️ Disabled automatically in Smart mode (Google: Smart mode and word timestamps are mutually exclusive)")
            : ""
        )
        .addToggle((toggle) => toggle
          .setValue(!isSmart && this.plugin.settings.geminiWordTimestamps)
          .setDisabled(isSmart)
          .onChange(async (value) => {
            this.plugin.settings.geminiWordTimestamps = value;
            await this.plugin.saveSettings();
            this.display();
          }));
      if (isSmart) {
        timestampSetting.settingEl.addClass("is-disabled");
      }

      new Setting(geminiGroup)
        .setName(t("Gemini 专属自定义词汇", "Gemini custom vocabulary"))
        .setDesc(
          !isSmart && (
            this.plugin.settings.geminiIdentifySpeakers
            || this.plugin.settings.geminiWordTimestamps
          )
            ? t("⚠️ 已开启区分说话人或词级时间戳，转写文件时不使用自定义词汇（Google 官方规则：两者互斥）；实时听写仍会使用", "⚠️ Speaker identification or word timestamps is on, so file transcription ignores custom vocabulary (Google: mutually exclusive); live dictation still uses it")
            : t("每行或逗号分隔，建议不超过 100 条；留空复用本地术语库", "One per line or comma-separated, up to about 100; leave empty to reuse the local glossary")
        )
        .addTextArea((text) => text
          .setPlaceholder(t("Obsidian\nClaude\n产品名称\n人名", "Obsidian\nClaude\nProduct name\nPerson name"))
          .setValue(this.plugin.settings.geminiCustomVocabulary)
          .onChange(async (value) => {
            this.plugin.settings.geminiCustomVocabulary = value.trim();
            await this.plugin.saveSettings();
          }));

      new Setting(geminiGroup)
        .setName(t("测试 Gemini 连接", "Test Gemini connection"))
        .setDesc(t("不消耗转写额度", "Does not use transcription quota"))
        .addButton((button) => button
          .setButtonText(t("开始测试", "Start test"))
          .onClick(async () => {
            const check = await verifyLicenseCode(this.plugin.settings.licenseCode);
            if (!check.valid) {
              new Notice(t("🔒 请先在上方【软件授权】中激活 Crisp ASR 软件！", "🔒 Activate Crisp ASR in the License section above first."));
              return;
            }
            await this.plugin.testConnection();
          }));
    } else {
      // -----------------------------------------------------------------
      // 2. 豆包连接组 (必须激活才能配置 Key)
      // -----------------------------------------------------------------
      const connection = createSettingGroup(
        containerEl,
        t("豆包连接", "Doubao connection"),
        "",
        true,
      );

      lockable(new Setting(connection).setName("API Key"), "")
        .addComponent((container) =>
          new SecretComponent(this.app, container)
            .setValue(this.plugin.settings.apiKeySecretName)
            .onChange(async (value) => {
              if (!isActivated) {
                const check = await verifyLicenseCode(this.plugin.settings.licenseCode);
                if (!check.valid) {
                  new Notice(t("🔒 请先在上方【软件授权】中激活 Crisp ASR 软件！", "🔒 Activate Crisp ASR in the License section above first."));
                  return;
                }
              }
              this.plugin.settings.apiKeySecretName = value;
              await this.plugin.saveSettings();
            })
        );

      new Setting(connection)
        .setName(t("实时识别资源", "Live recognition resource"))
        .addText((text) => text
          .setPlaceholder("volc.seedasr.sauc.duration")
          .setValue(this.plugin.settings.liveResourceId)
          .onChange(async (value) => {
            this.plugin.settings.liveResourceId = value.trim()
              || "volc.seedasr.sauc.duration";
            await this.plugin.saveSettings();
          }));

      new Setting(connection)
        .setName(t("测试连接", "Test connection"))
        .addButton((button) => button
          .setButtonText(t("开始测试", "Start test"))
          .onClick(async () => {
            const check = await verifyLicenseCode(this.plugin.settings.licenseCode);
            if (!check.valid) {
              new Notice(t("🔒 请先在上方【软件授权】中激活 Crisp ASR 软件！", "🔒 Activate Crisp ASR in the License section above first."));
              return;
            }
            await this.plugin.testConnection();
          }));
    }

    const recognition = createSettingGroup(
      containerEl,
      t("口述场景与识别增强", "Dictation scenario and recognition"),
      this.plugin.settings.sttEngine === "gemini"
        ? t("术语用于 Gemini 识别，场景用于后续创作", "The glossary is used for Gemini recognition; the scenario is used for later drafting")
        : "",
      true,
    );

    new Setting(recognition)
      .setName(t("默认口述场景", "Default dictation scenario"))
      .addDropdown((dropdown) => {
        for (const profile of DICTATION_PROFILES) dropdown.addOption(profile.id, `${profile.name} · ${profile.description}`);
        dropdown.setValue(this.plugin.settings.dictationProfileId);
        dropdown.onChange(async (value) => {
          await this.plugin.setDictationProfile(value as DictationProfileId);
          this.display();
        });
      });

    if (this.plugin.settings.dictationProfileId === "custom") {
      new Setting(recognition).setName(t("自定义场景名称", "Custom scenario name")).addText((text) => text
        .setValue(this.plugin.settings.customProfileName)
        .onChange(async (value) => { this.plugin.settings.customProfileName = value.trim(); await this.plugin.saveSettings(); }));
      new Setting(recognition).setName(t("场景上下文", "Scenario context")).setDesc(
        this.plugin.settings.sttEngine === "gemini"
          ? t("用于分阶段创作；Gemini 识别只读取术语库。", "Used for staged drafting; Gemini recognition only reads the glossary.")
          : "",
      )
        .addTextArea((text) => text.setValue(this.plugin.settings.customProfileContext).onChange(async (value) => {
          this.plugin.settings.customProfileContext = value.trim(); await this.plugin.saveSettings();
        }));
      new Setting(recognition).setName(t("创作要求", "Drafting instructions")).setDesc(t("用于分阶段创作的初稿阶段。", "Used in the drafting step of staged drafting."))
        .addTextArea((text) => text.setValue(this.plugin.settings.customCreationPrompt).onChange(async (value) => {
          this.plugin.settings.customCreationPrompt = value.trim(); await this.plugin.saveSettings();
        }));
    }

    new Setting(recognition).setName(t("本地术语库", "Local glossary")).setDesc(t("每行或逗号分隔", "One per line or comma-separated"))
      .addTextArea((text) => text.setPlaceholder("Crisp ASR\nWireless Mic RX").setValue(this.plugin.settings.hotwordsText).onChange(async (value) => {
        this.plugin.settings.hotwordsText = value.trim(); await this.plugin.saveSettings();
      }));
    if (this.plugin.settings.sttEngine !== "gemini") {
      new Setting(recognition).setName(t("火山热词 ID", "Volcengine hotword ID")).setDesc(t("控制台里的 boosting table ID", "The boosting table ID from the console"))
        .addText((text) => text.setValue(this.plugin.settings.boostingTableId).onChange(async (value) => {
          this.plugin.settings.boostingTableId = value.trim(); await this.plugin.saveSettings();
        }));
      new Setting(recognition).setName(t("使用当前笔记上下文", "Use current note context")).setDesc(t("读取笔记标题和开头内容", "Reads the note title and opening text"))
        .addToggle((toggle) => toggle.setValue(this.plugin.settings.useActiveNoteContext).onChange(async (value) => {
          this.plugin.settings.useActiveNoteContext = value; await this.plugin.saveSettings();
        }));
      new Setting(recognition).setName(t("多人说话人分离", "Multi-speaker separation")).setDesc(t("实时识别要看豆包资源是否支持", "Live recognition depends on whether the Doubao resource supports it"))
        .addToggle((toggle) => toggle.setValue(this.plugin.settings.identifySpeakers).onChange(async (value) => {
          this.plugin.settings.identifySpeakers = value; await this.plugin.saveSettings();
        }));
    }

    // -----------------------------------------------------------------
    // 3. AI 文本处理组
    // -----------------------------------------------------------------
    const ai = createSettingGroup(
      containerEl,
      t("AI 文本处理", "AI text processing"),
      "",
      true,
    );
    new Setting(ai)
      .setName(t("AI 服务商", "AI provider"))
      .setDesc(t("只用于转写后的文字处理", "Only used to process text after transcription"))
      .addDropdown((dropdown) => dropdown
        .addOption("ark", t("火山方舟", "Volcengine Ark"))
        .addOption("openai", "OpenAI")
        .addOption("anthropic", "Claude")
        .addOption("deepseek", "DeepSeek")
        .addOption("custom", t("自定义兼容接口", "Custom compatible API"))
        .setValue(this.plugin.settings.aiProvider)
        .onChange(async (value) => {
          const providers: AiProvider[] = [
            "ark",
            "openai",
            "anthropic",
            "deepseek",
            "custom",
          ];
          this.plugin.settings.aiProvider = providers.includes(
              value as AiProvider,
            )
            ? value as AiProvider
            : "ark";
          if (
            this.plugin.settings.aiProvider === "deepseek"
            && !this.plugin.settings.aiModel.startsWith("deepseek")
          ) {
            this.plugin.settings.aiModel = DEFAULT_DEEPSEEK_MODEL;
          }
          await this.plugin.saveSettings();
          this.display();
        }));

    lockable(new Setting(ai).setName("AI API Key"), t("与语音识别 Key 分开", "Separate from the speech recognition key"))
      .addComponent((container) =>
        new SecretComponent(this.app, container)
          .setValue(this.plugin.settings.aiApiKeySecretName)
          .onChange(async (value) => {
            if (!isActivated) {
              const check = await verifyLicenseCode(this.plugin.settings.licenseCode);
              if (!check.valid) {
                new Notice(t("🔒 请先在上方【软件授权】中激活 Crisp ASR 软件！", "🔒 Activate Crisp ASR in the License section above first."));
                return;
              }
            }
            this.plugin.settings.aiApiKeySecretName = value;
            await this.plugin.saveSettings();
          })
      );

    const deepseekPreset = DEEPSEEK_MODELS.some(
      ([id]) => id === this.plugin.settings.aiModel,
    );
    if (this.plugin.settings.aiProvider === "deepseek") {
      const modelSetting = new Setting(ai)
        .setName(t("AI 模型", "AI model"))
        .addDropdown((dropdown) => {
          for (const [id, label] of DEEPSEEK_MODELS) {
            dropdown.addOption(id, label);
          }
          dropdown
            .addOption("__custom__", t("其他（手动填写）", "Other (enter manually)"))
            .setValue(deepseekPreset ? this.plugin.settings.aiModel : "__custom__")
            .onChange(async (value) => {
              this.plugin.settings.aiModel = value === "__custom__" ? "" : value;
              await this.plugin.saveSettings();
              this.display();
            });
        });
      if (!deepseekPreset) {
        modelSetting.addText((text) => text
          .setPlaceholder(DEFAULT_DEEPSEEK_MODEL)
          .setValue(this.plugin.settings.aiModel)
          .onChange(async (value) => {
            this.plugin.settings.aiModel = value.trim();
            await this.plugin.saveSettings();
          }));
      }
      new Setting(ai)
        .setName(t("思考模式", "Thinking mode"))
        .setDesc(t("开启后更慢、费用更高", "Slower and costs more when on"))
        .addDropdown((dropdown) => dropdown
          .addOption("off", t("关闭（推荐）", "Off (recommended)"))
          .addOption("low", t("开启 · 低", "On · low"))
          .addOption("high", t("开启 · 高", "On · high"))
          .addOption("max", t("开启 · 最高", "On · max"))
          .setValue(this.plugin.settings.aiThinking)
          .onChange(async (value) => {
            this.plugin.settings.aiThinking = value === "low"
              || value === "high"
              || value === "max"
              ? value
              : "off";
            await this.plugin.saveSettings();
          }));
    } else {
      new Setting(ai)
        .setName(t("AI 模型", "AI model"))
        .setDesc(t("模型名称或接入点 ID", "Model name or endpoint ID"))
        .addText((text) => text
          .setPlaceholder(
            this.plugin.settings.aiProvider === "anthropic"
              ? t("例如：Claude 模型名称", "For example: a Claude model name")
              : t("例如：服务商提供的模型 ID", "For example: a model ID from your provider"),
          )
          .setValue(this.plugin.settings.aiModel)
          .onChange(async (value) => {
            this.plugin.settings.aiModel = value.trim();
            await this.plugin.saveSettings();
          }));
    }

    if (this.plugin.settings.aiProvider === "custom") {
      new Setting(ai)
        .setName("Base URL")
        .setDesc(t("OpenAI Chat Completions 兼容的根地址", "Root URL compatible with OpenAI Chat Completions"))
        .addText((text) => text
          .setPlaceholder("https://llm.example.com/v1")
          .setValue(this.plugin.settings.aiBaseUrl)
          .onChange(async (value) => {
            this.plugin.settings.aiBaseUrl = value.trim().replace(
              /\/+$/g,
              "",
            );
            await this.plugin.saveSettings();
          }));
    }

    new Setting(ai)
      .setName(t("结果写入方式", "Where results go"))
      .setDesc(t("原始转写始终保留", "The original transcript is always kept"))
      .addDropdown((dropdown) => dropdown
        .addOption("same-note", t("写入当前转写笔记", "Write to the current transcript note"))
        .addOption("new-note", t("创建独立智能整理笔记", "Create a separate smart cleanup note"))
        .setValue(this.plugin.settings.aiOutputMode)
        .onChange(async (value) => {
          this.plugin.settings.aiOutputMode = value === "new-note"
            ? "new-note"
            : "same-note";
          await this.plugin.saveSettings();
        }));

    new Setting(ai)
      .setName(t("自定义 Prompt", "Custom prompt"))
      .setDesc(
        t("支持 {{transcript}}、{{title}}、{{date}}、{{audio_file}}、{{duration}}；未写 transcript 变量时会自动附加原文。", "Supports {{transcript}}, {{title}}, {{date}}, {{audio_file}} and {{duration}}. If the transcript variable is missing, the original text is appended automatically."),
      )
      .addTextArea((text) => {
        text.inputEl.rows = 7;
        text.inputEl.classList.add("crisp-asr-custom-prompt");
        text.setPlaceholder(
          t("例如：请整理为会议纪要，包含摘要、决定、行动项和待确认问题。\n\n{{transcript}}", "For example: Turn this into meeting minutes with a summary, decisions, action items and open questions.\n\n{{transcript}}"),
        );
        text.setValue(this.plugin.settings.customPrompt);
        text.onChange(async (value) => {
          this.plugin.settings.customPrompt = value.trim();
          await this.plugin.saveSettings();
        });
      });

    new Setting(ai)
      .setName(t("测试 AI 连接", "Test AI connection"))
      .addButton((button) => button
        .setButtonText(t("开始测试", "Start test"))
        .onClick(async () => {
          const check = await verifyLicenseCode(this.plugin.settings.licenseCode);
          if (!check.valid) {
            new Notice(t("🔒 请先在上方【软件授权】中激活 Crisp ASR 软件！", "🔒 Activate Crisp ASR in the License section above first."));
            return;
          }
          await this.plugin.testAiConnection();
        }));

    // -----------------------------------------------------------------
    // 朗读（Gemini 3.8 TTS）
    // -----------------------------------------------------------------
    const tts = createSettingGroup(
      containerEl,
      t("朗读", "Read aloud"),
      "",
      false,
    );

    new Setting(tts)
      .setName("Gemini API Key")
      .setDesc(t("与 Gemini 转写共用", "Shared with Gemini transcription"))
      .addComponent((container) =>
        new SecretComponent(this.app, container)
          .setValue(this.plugin.settings.geminiApiKeySecretName)
          .onChange(async (value) => {
            if (!isActivated) {
              const check = await verifyLicenseCode(this.plugin.settings.licenseCode);
              if (!check.valid) {
                new Notice(t("🔒 请先在上方【软件授权】中激活 Crisp ASR 软件！", "🔒 Activate Crisp ASR in the License section above first."));
                return;
              }
            }
            this.plugin.settings.geminiApiKeySecretName = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(tts)
      .setName(t("朗读模型", "Read-aloud model"))
      .setDesc(t("Flash-Lite 更快更省，Flash 音质更好", "Flash-Lite is faster and cheaper; Flash sounds better"))
      .addDropdown((dropdown) => {
        for (const [id, label] of GEMINI_TTS_MODELS) dropdown.addOption(id, label);
        dropdown
          .setValue(this.plugin.settings.ttsModel)
          .onChange(async (value) => {
            this.plugin.settings.ttsModel = value as GeminiTtsModel;
            await this.plugin.saveSettings();
          });
      });

    new Setting(tts)
      .setName(t("音色", "Voice"))
      .addDropdown((dropdown) => {
        for (const [id, tone] of GEMINI_TTS_VOICES) dropdown.addOption(id, `${id} · ${tone}`);
        dropdown
          .setValue(this.plugin.settings.ttsVoice)
          .onChange(async (value) => {
            this.plugin.settings.ttsVoice = value;
            await this.plugin.saveSettings();
          });
      });

    new Setting(tts)
      .setName(t("朗读风格", "Reading style"))
      .setDesc(t("留空最稳定", "Leave empty for the most stable result"))
      .addText((text) => text
        .setPlaceholder(t("例如：语速稍慢，平静", "For example: slightly slower, calm"))
        .setValue(this.plugin.settings.ttsStyle)
        .onChange(async (value) => {
          this.plugin.settings.ttsStyle = value.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(tts)
      .setName(t("试听", "Preview"))
      .setDesc(t("会消耗少量额度", "Uses a small amount of quota"))
      .addButton((button) => button
        .setButtonText(t("试听", "Preview"))
        .onClick(async () => {
          await this.plugin.startReadAloud(t("你好，这是 Crisp ASR 的朗读试听。", "Hello, this is a Crisp ASR read-aloud preview."));
        }));

    // -----------------------------------------------------------------
    // 4. 实时输入组
    // -----------------------------------------------------------------
    const live = createSettingGroup(
      containerEl,
      t("实时输入", "Live input"),
      "",
      true,
    );

    new Setting(live)
      .setName(t("默认声音来源", "Default sound source"))
      .setDesc(
        t("仅支持麦克风；系统声音可用虚拟声卡（如 BlackHole）转成麦克风", "Microphone only; route system audio through a virtual sound card (such as BlackHole) to use it as a microphone"),
      );

    new Setting(live)
      .setName(t("首选麦克风", "Preferred microphone"))
      .setDesc(t("不可用时退回系统默认", "Falls back to the system default when unavailable"))
      .addDropdown((dropdown) => {
        for (const mic of this.plugin.uiState.microphones) {
          dropdown.addOption(mic.deviceId, mic.label);
        }
        dropdown.setValue(this.plugin.settings.microphoneDeviceId);
        dropdown.onChange(async (value) => {
          await this.plugin.setMicrophoneDevice(value);
        });
      })
      .addButton((button) => button
        .setIcon("refresh-cw")
        .setTooltip(t("刷新麦克风设备", "Refresh microphone devices"))
        .onClick(async () => {
          await this.plugin.refreshMicrophones(true);
          this.display();
        }));

    new Setting(live)
      .setName(t("保存实时原始音频", "Save raw live audio"))
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.saveLiveAudio)
        .onChange(async (value) => {
          await this.plugin.setSaveLiveAudio(value);
        }));

    const silenceDuration = new Setting(live)
      .setName(t("静音持续时间", "Silence duration"))
      .addDropdown((dropdown) => dropdown
        .addOption("30", t("30 秒", "30 seconds"))
        .addOption("60", t("60 秒", "60 seconds"))
        .addOption("120", t("120 秒", "120 seconds"))
        .setValue(String(this.plugin.settings.silenceDurationSeconds))
        .onChange(async (value) => {
          const duration = Number(value);
          this.plugin.settings.silenceDurationSeconds = (
            duration === 30 || duration === 120 ? duration : 60
          ) as SilenceDurationSeconds;
          await this.plugin.saveSettings();
        }));

    const updateSilenceDuration = (): void => {
      silenceDuration.settingEl.classList.toggle(
        "is-hidden",
        this.plugin.settings.silenceAction === "off",
      );
    };

    new Setting(live)
      .setName(t("静音保护", "Silence guard"))
      .addDropdown((dropdown) => dropdown
        .addOption("warn", t("仅提醒", "Warn only"))
        .addOption("stop", t("自动结束并写入", "Stop and write automatically"))
        .addOption("off", t("关闭", "Off"))
        .setValue(this.plugin.settings.silenceAction)
        .onChange(async (value) => {
          this.plugin.settings.silenceAction = (
            value === "stop" || value === "off" ? value : "warn"
          ) as SilenceAction;
          await this.plugin.saveSettings();
          updateSilenceDuration();
        }));
    updateSilenceDuration();

    new Setting(live)
      .setName(t("实时录音目录", "Live recording folder"))
      .addText((text) => text
        .setPlaceholder("Crisp ASR/Audio")
        .setValue(this.plugin.settings.liveAudioFolder)
        .onChange(async (value) => {
          this.plugin.settings.liveAudioFolder = value.trim()
            || "Crisp ASR/Audio";
          await this.plugin.saveSettings();
        }));

    // -----------------------------------------------------------------
    // 5. 转写工作流组
    // -----------------------------------------------------------------
    const workflow = createSettingGroup(
      containerEl,
      t("转写工作流", "Transcription workflow"),
      "",
      true,
    );

    new Setting(workflow)
      .setName(t("自动转写新录音", "Transcribe new recordings automatically"))
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.autoTranscribeRecordings)
        .onChange(async (value) => {
          this.plugin.settings.autoTranscribeRecordings = value;
          await this.plugin.saveSettings();
        }));

    new Setting(workflow)
      .setName(t("自动转写范围", "Auto-transcribe scope"))
      .addDropdown((dropdown) => dropdown
        .addOption("recording", t("仅 Obsidian 录音机命名", "Obsidian recorder names only"))
        .addOption("folder", t("指定文件夹", "Specific folder"))
        .addOption("any", t("任意音频文件", "Any audio file"))
        .setValue(this.plugin.settings.autoTranscribeScope)
        .onChange(async (value) => {
          this.plugin.settings.autoTranscribeScope =
            value === "folder" || value === "any" ? value : "recording";
          await this.plugin.saveSettings();
          updateFolderVisibility();
        }));

    const folderSetting = new Setting(workflow)
      .setName(t("监听文件夹", "Watched folder"))
      .setDesc(t("留空则不自动转写", "Leave empty to skip auto-transcription"))
      .addText((text) => text
        .setPlaceholder("录音")
        .setValue(this.plugin.settings.autoTranscribeFolder)
        .onChange(async (value) => {
          this.plugin.settings.autoTranscribeFolder = value
            .replace(/^\/+|\/+$/g, "")
            .trim();
          await this.plugin.saveSettings();
        }));

    const updateFolderVisibility = (): void => {
      folderSetting.settingEl.classList.toggle(
        "is-hidden",
        this.plugin.settings.autoTranscribeScope !== "folder",
      );
    };
    updateFolderVisibility();

    new Setting(workflow)
      .setName(t("输出方式", "Output mode"))
      .setDesc(t("追加模式写入开始时的活动笔记", "Append mode writes to the note that was active when you started"))
      .addDropdown((dropdown) => dropdown
        .addOption("sidecar", t("创建独立转写笔记", "Create a separate transcript note"))
        .addOption("current-note", t("追加到当前笔记", "Append to the current note"))
        .setValue(this.plugin.settings.outputMode)
        .onChange(async (value) => {
          this.plugin.settings.outputMode = value === "current-note"
            ? "current-note"
            : "sidecar";
          await this.plugin.saveSettings();
        }));

    new Setting(workflow)
      .setName(t("转写笔记目录", "Transcript note folder"))
      .addText((text) => text
        .setPlaceholder("Crisp ASR")
        .setValue(this.plugin.settings.outputFolder)
        .onChange(async (value) => {
          this.plugin.settings.outputFolder = value.trim() || "Crisp ASR";
          await this.plugin.saveSettings();
        }));

    const shortcutSetting = new Setting(workflow)
      .setName(t("获取 iPhone 快捷指令", "Get the iPhone shortcut"))
      .setDesc(
        t("扫码添加后，把「存储文件」位置改成你的库 > 录音", "After scanning, set the Save File location to your vault > 录音"),
      );
    const shortcutLink = shortcutSetting.controlEl.createEl("a", {
      href: CRISP_SHORTCUT_URL,
      attr: { target: "_blank", rel: "noopener" },
    });
    shortcutLink.createEl("img", {
      attr: {
        src: shortcutQrCode,
        alt: t("Crisp 录音快捷指令二维码", "Crisp recording shortcut QR code"),
        width: "112",
        height: "112",
      },
    });

    const notice = containerEl.createDiv({ cls: "crisp-asr-privacy" });
    notice.createEl("strong", { text: t("数据边界", "Data boundary") });
    notice.createEl("p", {
      text: t(`启用转写后，所选文件或麦克风的声音会直接发送至${
        this.plugin.settings.sttEngine === "gemini" ? " Google Gemini API" : "火山引擎"
      }。只有手动点击智能处理时，原始转写文字才会发送至所选 AI 服务商。插件不自建中转服务器，也不会把 API Key 写入 data.json。`,
      `Once transcription is on, audio from the selected file or microphone is sent directly to ${
        this.plugin.settings.sttEngine === "gemini" ? "Google Gemini API" : "Volcengine"
      }. Transcript text is sent to the selected AI provider only when you start smart processing. The plugin runs no relay server and never writes API keys to data.json.`),
    });

    renderAboutCard(
      containerEl,
      "Crisp ASR",
      t("把录音和麦克风安静地转写成 Obsidian 笔记。", "Quietly turn recordings and microphone audio into Obsidian notes."),
    );
  }
}
