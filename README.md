# Crisp ASR

Crisp ASR is an Obsidian plugin by **letschips** for desktop and mobile that
connects directly to Doubao Speech Recognition, Alibaba Qwen ASR 4 or Google
Gemini Transcribe 1, can transcribe audio files with Xiaomi MiMo, and reads notes
aloud with Google Gemini 3.8 TTS or Qwen TTS 4.

## Version 0.19.3

- 修复：实时听写开了多人说话人分离，写进笔记时没有说话人标签。
- 修复：听写中途断网、一个字都没识别到时，录音被当成已转写；现在可以直接点「重新转写」。
- 修复：Gemini 服务临时出错时，文件转写直接失败，不会自动重试。
- 修复：Gemini 实时听写重连时再断一次就会直接结束。
- 修复：断线重连时点结束，末尾可能缺字却没有提示。
- 修复：术语用中文逗号分隔时，豆包和千问识别不到。
- 修复：校对时加入术语库，没保存成功也显示已加入。
- 修复：千问文件转写有时丢掉逐句时间。
- 修复：部分 iPhone 录音的文件扩展名不对。
- 优化：手机长录音转写时少占内存；停止朗读后不再多发一次请求。

## Version 0.19.2

- 修复：千问的手机听写和文件转写会把前面的话重复写很多遍。

## Version 0.19.1

- 听写条左侧的动效换成「丝环」，随声音起伏，颜色跟随当前外观。

## Version 0.19.0

- 手机文件列表右下角有「录音」按钮：点一下开始，再点一下结束，转写成新笔记并保存录音。填写语音识别 API Key 后显示，可在设置里关闭。
- 手机听写时屏幕保持常亮。锁屏或切到其他 App 可能中断录音。
- 保存了录音但转写失败时，可以直接点「重新转写」。

## Version 0.18.0

- 电脑端可以边听录音边校对转写：在有录音和时间轴的转写笔记右上角，或面板「最近转写」里点耳机图标。点一句从那里播放，直接改字，时间轴和正文一起更新。
- 改了一个词，可以把其余相同的词一起改掉，或加入术语库。
- 实时听写写入「新建笔记」并打开「同时保存录音」时，笔记自带时间轴，可以直接校对。

## Version 0.17.0

- 电脑端豆包实时听写支持 2.5。新安装默认使用；已经在用的保持原来的选择，在面板的「模型」里选「豆包 2.5」即可切换。
- 语音识别和朗读新增阿里千问，填写千问 API Key 后可用于实时听写、文件转写和朗读。
- 面板可以直接选择模型；少用的选项收进「更多选项」，转写内容可以收起。

## Version 0.16.3

- 优化使用体验。

## Version 0.16.2

- 卡片的边线和阴影可以跟随外观，与其他 Crisp 插件一致。

## Version 0.16.1

- 豆包实时听写：误填文件转写资源或缺少 `volc.` 前缀时，设置页会提示。清空自定义资源 ID 或点击「恢复默认」，即可回到 2.0 小时版。
- 自定义资源遇到 403 时，插件会提示你改选项目已开通的预设。

## Version 0.16.0

- 桌面端用豆包听写时，可以开启「单人听写二遍识别」。文字会先实时显示，停顿后再校正，定稿可能稍慢。默认关闭，多人说话人分离仍会自动启用二遍识别。
- 遇到 401 时，插件会提示你核对新版控制台的豆包语音 API Key。火山方舟 Key 和旧版 App ID + Access Token 都不能用于这里。

## Version 0.15.2

- 豆包能转写文件却无法开始听写？在桌面端的「豆包连接」里点「测试实时听写」。遇到 401，先核对豆包语音 API Key；遇到 403，检查 Key 所属项目的权限和已开通的资源。
- 可以从设置页查看或开通服务，按实际开通情况选择 2.0 或 1.0 的小时版、并发版，也可以继续使用自定义资源。

## Version 0.15.1

- 右侧面板撑满整栏，听写时能看到更多文字；空闲时列出最近的转写笔记，点一下打开。
- 笔记名太长时只截短名字，始终显示写到末尾还是光标处。

## Version 0.15.0

- 听写可以写到光标处、当前笔记末尾或新建笔记，在面板的「写入」里选择。
- 在面板里导入音频，或把音频拖到面板上；文件列表多选音频可以一起转写。
- 点转写笔记时间轴里的时间，从那一刻播放录音；编辑状态下按住 ⌘（Windows 为 Ctrl）点。
- 自动转写和批量转写在后台完成，完成后点提示打开笔记。

## Version 0.14.0

- 文件转写使用 `gemini-transcribe-1`，文件与词级时间戳最长 8 小时；开启说话人分离（最多 8 人）最长 15 分钟。
- 实时听写使用 `gemini-transcribe-live-1`，支持实时预览、确定稿、自定义词汇与 Smart 模式（整段累积更新）；音频按官方建议拆分为不超过 100ms 的 PCM 块，单次服务会话最长 10 分钟，插件会在意外断开后自动重连。

## Version 0.10.0

- 新增小米 MiMo 文件转写：在设置的「文件转写」里选「小米 MiMo」，填写按量付费 API Key（以 `sk-` 开头）。实时听写仍用豆包或 Gemini。
- MiMo 不返回时间戳和说话人，转写笔记的时间轴约每分钟一段。

## Version 0.9.11

- 优化使用体验

## Version 0.9.10

- 电脑端文件转写：豆包账号没有录音文件识别极速版时（火山 2026-11 起不再给新账号开通），自动改用流式识别 2.0，按约 6 倍速上传并开启二遍识别。比极速版慢，1 小时录音约 10 分钟。手机端仍需极速版或 Gemini。
- 「测试豆包连接」在极速版不可用时会改测流式识别 2.0。
- 豆包极速版被拒绝时，报错会说明原因和替代办法。
- Gemini 文件转写：开启区分说话人或词级时间戳时不再发送自定义词汇，避免请求被 Google 拒绝。
- 热词和上下文按火山文档的上限裁剪：实时听写合计约 100 token，文件转写上下文约 500 token。

## Version 0.9.0

新增：在 Crisp Pulse 的速记输入框里长按麦克风实时听写。

- 需要 Pulse 1.16.0 或更高版本。按住麦克风说话，文字边说边出现在输入框的光标处，松开结束；轻点麦克风仍是录音。
- 使用 ASR 当前的识别引擎和密钥。听写的文字只进速记输入框，不写入当前笔记，也不打开 ASR 面板。
- 这种模式下不保存实时录音，文字发送前可以在输入框里修改。
- 正在给笔记听写时，速记的长按听写会提示先结束那一边。连接还没建立就松开会直接取消；中途断线时已识别的文字保留在输入框里。
- 手机上用豆包时，和笔记听写一样是录完后再极速转写，文字在松开后出现。

## Version 0.8.0

新增：给 Crisp Pulse 的录音速记转文字。

- 在 Pulse（1.15.0 或更高版本）的录音速记卡片上点「转文字」，录音进入 ASR 的转写队列，识别结果写回那条速记，录音和原文都保留。使用 ASR 当前的识别引擎（豆包或 Gemini）和密钥，需要已激活。
- 这是手动操作：不打开 ASR 面板，不改输出位置设置，不开启自动转写，也不调用 AI 整理。
- 识别出文字后先存进队列。写回速记失败时（比如 Pulse 被关闭、速记被删）任务标为失败并保留文字，修好后重试不会再上传录音。
- 录音里没有说话声时（豆包返回 `20000003`、Gemini 返回空结果），提示检查麦克风权限，不自动重试。
- 转写队列保存失败时会报错，不再当作已加入队列。
- 状态只在转写队列变化时通知 Pulse；麦克风电平和实时听写的刷新不会让 Pulse 面板跟着重画。

## Version 0.7.0

新增朗读：用 Gemini 3.8 TTS 把笔记读出来。

- 编辑器右键：选中文字时显示"朗读选中文字"；没有选中时显示"朗读全文"和"从光标处朗读"。
- 文件列表和标签页右键菜单里有"朗读此笔记"。
- 右侧面板新增"朗读"卡片：空闲时可以朗读最近打开的笔记；朗读时显示进度，可以暂停、继续或停止。
- 命令面板新增"朗读选中文本或当前笔记""暂停/继续朗读""停止朗读"，可以绑定快捷键。桌面端状态栏显示进度，点一下暂停或继续。
- 设置里新增"朗读"分组：模型（默认 Flash-Lite，更快更省；Flash 音质更好）、30 个预置音色、可选的朗读风格和试听。
- 与 Gemini 转写共用同一个 Gemini API Key，转写引擎选豆包时也可以单独配置。朗读会消耗 Gemini 额度。
- 朗读前会去掉 frontmatter、代码块、公式块、注释、链接地址和图片嵌入，链接只读显示文字。尖括号内容一律去掉，因为 Gemini 3.8 会把 `<...>` 当成语气标签。
- 长文按句子分段合成，边播边预取下一段；第一段更短，缩短按下到出声的等待。遇到限流或服务端错误会自动重试一次。
- 光标在代码块或 frontmatter 里时，"从光标处朗读"从这个块结束后开始。

手机端的朗读还没有做实机测试，锁屏或切到后台后能否继续播放暂未确认。

## Version 0.6.5

- 实时听写中标记"重点 / 待确认"后，callout 只包住被标记的那一句，后面的转写不再被一起吞进 callout。
- 实时转写标题、恢复笔记标题和恢复卡片的时间改用本机时区，不再显示 UTC（此前东八区会差 8 小时）。
- 恢复出来的"恢复的实时转写"现在可以直接润色、提炼和分阶段创作。
- 听写过程中识别结果只增量刷新转写区，"结束并写入"和标记按钮不再因为面板重建而偶尔点不动。
- 连接中可以直接在面板或悬浮条上取消，不必等连接超时。
- 开启自动转写且监听目录与实时录音目录相同时，实时听写保存的录音不再被重复转写，也不会出现在"扫描未转写录音"里。
- `data.json` 无法读取时，先把原文件备份为 `data.json.unreadable-<时间戳>` 再使用默认设置，授权码和处理记录可以手动找回。
- 设置写入后会读回核对。磁盘满、没有权限或同步中断导致没写进去时，会弹出提示，不再显示成保存成功。
- 排队中、还没开始的转写任务可以在"录音文件"里取消。
- 开始听写前的准备步骤出错时，面板会显示"启动失败"并可以直接重试，不会一直提示"实时听写已经开始"。

## Version 0.6.4

- 支持移动端（iPhone / iPad / Android）。移动端豆包实时听写先录音，结束后整段极速转写。
- WebSocket 连接和随机 ID 生成改为同时兼容桌面端与移动端的实现。

## Version 0.6.3

- 新增 macOS 半透明窗口下的毛玻璃视图样式，调整边框、文字对比度和暗色主题下的可读性。

## Version 0.6.2

- 授权联网校验只在服务端明确拒绝时判定无效；首次激活需要联网，之后授权服务不可用时，本机可离线使用最长 45 天。

## Version 0.6.1

- 授权校验改用 `license.letschips.xyz`，联网校验 2.5 秒超时后按离线处理。

## Version 0.6.0

- 新增 Google Gemini 3.5 Transcribe，文件转写与实时听写共用独立的 Gemini Secret；豆包配置与 Key 保持不变。
- Gemini 文件转写支持 Smart / Verbatim、自定义词汇，以及 Verbatim 下的说话人分离和词级时间戳；Smart 与后两项按官方限制互斥。
- Gemini 实时听写使用 `gemini-3.5-transcribe-live`，支持实时预览、确定稿、自定义词汇与 Smart 模式；音频按官方建议拆分为不超过 100ms 的 PCM 块，单次服务会话最长 10 分钟，插件会在意外断开后自动重连。
- Gemini 文件通常最长 1 小时；开启说话人分离或词级时间戳时最长 30 分钟。
- API Key 保存在 Obsidian SecretStorage；HTTP 请求通过请求头发送 Key，音频直接上传至所选语音服务，插件不经过自建中转服务器。

Gemini 限制与参数以 Google 的 [文件转写文档](https://ai.google.dev/gemini-api/docs/transcribe) 和 [实时转写文档](https://ai.google.dev/gemini-api/docs/live-api/live-transcribe) 为准。

## Version 0.5.0

- 新增自由口述、灵感速记、长文创作、视频口播、小红书、会议/访谈和自定义七种口述场景；面板可在每次开始前切换。
- 新增本地术语库、火山热词 ID 和可选当前笔记上下文，实时听写与文件转写共用识别增强配置。
- 实时听写中可标记重点、新段落和待确认，标记随异常恢复草稿保存并写入 Markdown。
- 新增用户手动触发的四阶段内容创作：净化原文、提取观点、生成场景化初稿、生成标题与钩子；写入前完整预览，原始转写不被覆盖。
- 文件转写可选说话人分离，以稳定标记写入笔记，并可从命令面板重命名说话人。

## Version 0.4.16

- 外接麦克风热插拔后自动刷新设备列表，保留暂时断开的首选设备；实时听写回退系统默认麦克风时会明确提示实际使用设备。
- 面板新增最长 10 秒的麦克风测试，只驱动音量条，不连接豆包、不上传或保存音频。
- 静音保护改为可配置：默认连续静音 60 秒仅提醒，也可选择自动结束并写入、关闭保护，时长支持 30/60/120 秒。
- 实时听写新增异常恢复草稿：确定分句会节流保存，异常退出或写入失败后可写回原笔记、创建恢复笔记或手动丢弃。
- 扫描未转写录音时识别笔记中的 `source_audio`，处理历史扩大到 5000 条，减少旧录音重复入队。
- `data.json` 写入改为不可变快照串行保存，避免设置、队列和恢复草稿并发更新时互相覆盖。

## Version 0.4.15

- 修复实时听写断线后的自动重连：意外断开不再被误判为用户主动结束，重连期间的麦克风音频会完整缓冲并在恢复后续传。
- 连接建立期间现在可以立即停止，不再出现“连接中”按钮无效；扫描录音弹窗也改为使用所属窗口的 DOM，兼容 Obsidian 独立窗口。
- Crisp 系列授权产品名单补齐 Crisp Organize 与 Crisp Base，并更新开发依赖与版本信息。

## Version 0.4.14

- 设置 → 转写工作流 新增「获取 iPhone 快捷指令」二维码入口：扫码即可把「Crisp 录音」快捷指令添加到 iPhone，替代原来的 obsidian:// 深链接复制按钮。
- 新增买家适配文档 [docs/iphone-shortcut-setup.md](docs/iphone-shortcut-setup.md)，说明如何把快捷指令的保存位置改成自己的 Obsidian 库。

## Version 0.4.13

- 「扫描未转写录音」：面板任务区新增扫描按钮，命令面板可搜「扫描未转写录音」；扫描全库音频，排除已转写与队列中的文件，弹出多选弹窗勾选批量入队。历史漏转/失败文件可一键捞回。
- 自动转写范围三档：仅 Obsidian 录音机命名（默认）/ 指定文件夹 / 任意音频文件。配合 iPhone 快捷指令或语音备忘录同步，可实现一键录音自动转写。
- 文件读取失败自动重试：iCloud 大文件同步未完成时队列会短退避重试，不再一次失败就卡死。

## iPhone 一键录音（快捷指令）

仓库 `shortcuts/` 目录提供已签名的 `Crisp 录音` 快捷指令：iPhone 上点一下开始录音，再点一下停止，文件自动进入 Obsidian 库，桌面端插件自动转写。

买家三步设置：

1. **导入快捷指令**：打开签名文件 → 添加。若系统提示不受信任，先在 系统设置 → 快捷指令 → 打开「允许不受信任的快捷指令」。
2. **设置保存位置（必须）**：快捷指令 → 「存储文件」→ 位置选 `iCloud Drive > Obsidian > 你的库 > 录音`。文件夹引用绑定账号，每个用户都需要选一次；库根没有 `录音` 文件夹就先建一个。
3. **插件设置**：设置 → 转写工作流 → 打开「自动转写新录音」→ 范围选「指定文件夹」→ 监听文件夹填 `录音`。

详细适配步骤（改保存位置、常见报错处理）见
[docs/iphone-shortcut-setup.md](docs/iphone-shortcut-setup.md)。

要求与说明：

- 手机与电脑需能同步同一个库（推荐 iCloud 同步；Obsidian Sync、Dropbox 等也可，前提是 iPhone 快捷指令的文件夹选择器能直接选到库文件夹，且 Mac 能看到同步结果）。纯 Mac 使用则不需要任何同步。
- 文件名不限（「指定文件夹」范围下任意文件名都会自动转写）。
- Mac 上录制输出为 `.wav`，iPhone 为 `.m4a`，插件均支持并会自动转码。

## Version 0.4.12

- 右侧面板布局打磨：声音来源移除后，麦克风选择改为全宽单列，统一卡片内边距与按钮对齐，电平条略增高更易读。

## Version 0.4.11

- 声音来源简化为仅麦克风：移除「电脑声音」与「电脑声音 + 麦克风」两个选项。Obsidian（Electron）不支持 `getDisplayMedia`，这两个模式在此环境中无法工作。老配置中的该字段会被忽略；如需转写系统声音（如浏览器视频），可用虚拟声卡（BlackHole 等）把系统输出路由到麦克风后选择对应设备。

## Version 0.4.10

- 电脑声音模式错误提示：Obsidian（Electron）不支持 `getDisplayMedia`，此前会直接报 `Not supported`。现在会给出明确提示，并建议改用麦克风模式或通过虚拟声卡（BlackHole 等）把系统声音路由到麦克风。

## Version 0.4.9

- 修复电脑声音模式回归：0.4.7 的 display media video track 优化在 Chrome/Electron 中会导致系统音频随 video track 一起停止，已回滚。

## Version 0.4.8

- 麦克风静音检测：实时听写期间连续 30 秒输入静音（RMS < 0.01）时自动停止会话并保存已有转写，提示用户麦克风可能已被系统静音或权限被撤销，不再持续计费无产出。

## Version 0.4.7

- WebSocket 自动重连：网络抖动导致连接断开时，自动尝试重连（最多 3 次，1s/2s/4s 退避），重连期间缓冲音频，成功后恢复听写，不再因瞬时断网丢失整场会话。
- 转写累积器排序缓存：`utterances()` 仅在有新增 finalized utterance 时排序，服务器推送但无新增时直接返回缓存数组，长录音（1 小时+）性能显著改善。
- 系统声音采集优化：获取 display media 后立即停止 video track，不再浪费 CPU/GPU 编码屏幕画面。

## Version 0.4.6

- 网络断开保护：WebSocket 意外关闭时通知用户（不再静默失败），已累积的转写文本仍能写入笔记。
- `sendAudio` 在连接断开后静默返回而非抛出异常，防止 `onaudioprocess` 回调中的静默错误和内存增长。
- `finishLiveResources` 中 `stopPcm()` 移入 try/catch，收尾失败不再阻止已累积转写的保存。
- 录音器 `onerror` 自动停止录音，避免错误后继续浪费资源。
- `finish()` 5 秒超时改为通知用户「末尾内容可能不完整」。

## Version 0.4.5

- WebSocket 连接超时保护：实时听写启动时如果豆包 ASR 服务器在 15 秒内未响应，自动断开并提示用户检查网络，不再永久卡在「连接中」状态。

## Version 0.4.4

Crisp ASR keeps Doubao Speech Recognition as the dedicated transcription
engine and adds an optional, separate AI text-processing layer.

### Manual smart processing

- Finish a file or live transcription first, then explicitly choose
  `润色整理`, `重点提炼`, or `自定义`.
- Nothing is sent to a text model until the user clicks one of those actions.
- `润色整理` corrects punctuation, paragraphs, obvious ASR errors, filler
  words, and mechanical repetition without removing meaningful information.
- `重点提炼` removes rambling and repetition, then organizes key facts,
  conclusions, decisions, action items, owners, dates, and open questions.
- `自定义` runs the saved Prompt with support for `{{transcript}}`,
  `{{title}}`, `{{date}}`, `{{audio_file}}`, and `{{duration}}`.

### Provider choice

- Choose 火山方舟, OpenAI, Claude, DeepSeek, or a custom OpenAI-compatible
  endpoint.
- Ark, OpenAI, DeepSeek, and custom endpoints use the Chat Completions
  contract. Claude uses the native Anthropic Messages contract.
- DeepSeek offers its current models in a dropdown: `deepseek-flash`
  (V4.1 Flash, default) and `deepseek-v4-pro`. Retired names
  (`deepseek-chat`, `deepseek-reasoner`, `deepseek-v4-flash`) are moved to
  `deepseek-flash` automatically; `deepseek-reasoner` keeps thinking on.
- DeepSeek thinking mode is off by default for faster, cheaper polishing and
  can be set to low, high, or max.
- The text-model Secret and model name are independent from the Doubao Speech
  Recognition Secret.
- Provider presets keep their official Base URL. The custom provider accepts a
  user-supplied Base URL.
- A short connection test validates the selected Secret, model, and endpoint.

### Preview and raw-transcript protection

- Processing opens a side-by-side preview with the untouched transcript and
  generated result.
- Users can regenerate, copy, discard, or explicitly write the result.
- The default write mode inserts a marked `## 智能整理` section immediately
  before the raw ASR section.
- Re-running smart processing replaces only the previous generated section.
- If the raw transcript changes while generation is running, Crisp ASR refuses
  the write and asks the user to regenerate.
- An optional output mode creates a separate linked smart-result note instead.
- Long transcripts are split at readable boundaries and processed in order;
  multi-part key extraction receives a final consolidation pass.
- Cancelling stops the workflow between provider calls and never writes a
  partial result.

### Data boundary

- Audio files, microphone input, and explicitly authorized computer audio are
  sent only to Volcengine for speech recognition.
- Transcript text is sent only to the AI provider selected by the user and
  only after a manual smart-processing action.
- Both Speech and AI API keys are stored through Obsidian SecretStorage rather
  than plugin `data.json`.
- Crisp ASR does not operate a proxy server.

## Version 0.3.2

- Add `About Crisp ASR` to the bottom of the settings page with the plugin's
  core purpose and the linked author attribution.

- Update the input meter and elapsed time without rebuilding the full sidebar,
  and preserve transcript scroll position when new text arrives.
- Keep every persistent job reachable through an expandable task list.
- Retry Volcengine `55xxxxxx` temporary service failures even when the HTTP
  response itself is successful.
- Cancel an in-progress live startup cleanly when the plugin unloads.
- Clarify no-note output behavior and use the full control width for
  computer-only capture.
- Move a legacy Crisp ASR plaintext `accessToken` into Obsidian
  SecretStorage and preserve its live resource ID during the first upgraded
  load.

- Choose microphone, computer audio, or computer audio plus microphone for
  live transcription.
- Use the macOS sharing picker for every computer-audio session. Crisp ASR
  never starts system capture silently and never reads or stores shared video.
- Select a preferred microphone and monitor the mixed input level in the
  sidebar.
- Optionally preserve the exact mixed ASR input as WebM/Opus under
  `Crisp ASR/Audio`; this remains disabled by default.
- Embed a saved live recording in the resulting Markdown transcript.
- Persist file-transcription jobs across restarts and run them serially.
- Retry temporary network, timeout, rate-limit, and service failures twice.
  Permanent authentication, missing-file, decode, and size failures remain in
  the panel for manual retry or removal.
- Resume interrupted queued or running jobs after Obsidian reloads.

- Use neutral real-time dictation wording for meetings, interviews, voice
  notes, classes, and other recording contexts.
- Avoid nested backdrop-blur compositor layers in Obsidian's translucent
  macOS window, which caused expanding shadows and screen trails during live
  updates.
- Show a compact floating live strip with elapsed time, transcript preview,
  panel access, and a safe stop-and-write action.
- Test the configured API key from settings or the command palette with a
  100 ms silent probe.
- Transcribe an audio attachment within two lines of the editor cursor.
- Control the panel and live session through
  `obsidian://crisp-asr?mode=open|start|stop|toggle`.
- Stop microphone capture and close the stream automatically after a live
  connection error.
- Start V1 streaming audio at sequence 2 because the full client request
  already consumes sequence 1.
- Bundle the Node WebSocket client required to attach Doubao authentication
  headers from Obsidian Desktop.
- Right-click supported audio files in the file explorer to transcribe them.
- Detect new Obsidian `Recording …` attachments when automatic transcription
  is enabled.
- Convert M4A, WebM, FLAC, AAC, and other browser-decodable audio to 16 kHz
  mono PCM WAV before calling the Doubao flash endpoint.
- Show live microphone transcription in a Crisp-styled right sidebar and
  append the final result to the note that was active when recording started.
- Store the API key through Obsidian SecretStorage rather than plugin data.

The plugin sends selected files and microphone audio directly to the speech
provider selected in settings (Volcengine, Alibaba Qwen or Google Gemini). It does not run a
proxy service.

## 多设备与授权名额 / Vault seats and devices

同一授权下，同一个库在多台设备上共用一个名额。请同步库标识后在新设备上联网验证。过去 30 天内，同一个库有 6 台或更多设备联网验证时只显示提醒，不会因此锁定授权。

库标识保存在库配置目录的 `crisp-vault-id.json`（默认目录为 `.obsidian`）。如果没有同步这个文件，不同设备可能被当作不同的库。无法读取或创建库标识时，兼容验证可能按旧的设备方式计数。请勿把授权码粘贴到公开反馈里。

Devices that share the same vault ID use one seat on the same license. Sync the vault ID before verifying on a new device. Six or more devices using that vault in the last 30 days trigger a warning, not a lock.

The vault ID lives in the vault configuration folder in `crisp-vault-id.json` (under `.obsidian` by default). If this file does not sync, devices may count as separate vaults. When a vault ID cannot be read or created, compatibility checks can still count by device. Never paste your license key into a public issue.
