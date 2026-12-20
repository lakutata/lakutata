# lakutata 技能

[English](README.md) | 中文

Lakutata 官方的 Agent Skill（智能体技能），供 AI 编程助手使用。安装该技能后，助手在 Lakutata 项目中工作时，会先检查项目所用的版本，遵守框架的规则，避开常见陷阱，并在编写代码之前阅读对应的指南。该技能也会指导将 2.x 或 1.x 的项目升级到 3.x，每个版本分别参阅各自的升级指南。

该技能采用 [Agent Skills](https://agentskills.io) 格式，即一个名为 `lakutata` 的文件夹，其中包含一个 `SKILL.md`。下文为每个编程助手各设一节，按名称的字母顺序排列，各节结构相同：如何安装技能、助手读取哪些文件夹、如何确认技能已加载、如何更新，以及该助手需要注意的事项。这些小节之后是 Claude 应用，最后一节适用于其他任何助手。

## 工作方式

技能本身很小，也很少需要改动。技能只包含助手必须始终遵守的内容：版本检查（1.x、2.x 和 3.x 的代码互不兼容）、框架的模型、规则和常见陷阱，以及一张“什么任务看哪篇指南”的对照表。具体知识按以下顺序从文档中读取：

1. **已安装的包中自带的指南**，即 `node_modules/lakutata/doc/en/`：这些指南描述的正是项目所用的版本，无需联网，项目升级 `lakutata` 时也随之更新。
2. **已安装的包的类型声明**，用于确认确切的函数签名和选项。
3. **本网站上的 Markdown 格式指南**，例如 <https://lakutata.com/doc/en/Overview.md>，全部列在 <https://lakutata.com/llms.txt> 中，在项目尚未安装 `lakutata`（新项目）或助手无法读取 `node_modules` 时使用。这些指南跟随最新的源码，因此两者都可用时，以已安装的包为准。

因此框架更新时，技能本身很少需要更新。有些助手的文件工具会避开 `node_modules`（例如 Devin Desktop、Gemini CLI 和 Grok Build，见各自的小节），此时技能会通过终端命令读取指南，或读取本网站上的版本。

安装之后，任务涉及 Lakutata 时，助手会按照技能的描述自动使用该技能。每一节也写明了如何主动要求助手使用该技能。

## Antigravity

本节适用于 Antigravity 桌面应用、Antigravity IDE 和 Antigravity 命令行（`agy`）。对于大多数个人用户，Antigravity 命令行已取代 Gemini CLI。

- **安装：** `npx skills add lakutata/lakutata -a antigravity-cli` 将技能写入项目中的 `.agents/skills/lakutata`（加 `-g` 则写入 `~/.gemini/config/skills`，桌面应用、IDE 和命令行都会读取该文件夹）；也可以手动复制文件夹。
- **文件夹：** 项目中的 `.agents/skills`；桌面应用和命令行还会逐级读取上级文件夹中的 `.agents/skills`，直到仓库根目录。用户目录中为 `~/.gemini/config/skills`；桌面应用和命令行也会读取 `~/.agents/skills`。只有命令行还会读取 `~/.gemini/skills`（`gemini skills install` 写入的文件夹）和 `~/.gemini/antigravity-cli/skills`；同名时，这两处的技能优先于其他所有位置。Antigravity 不读取项目中的 `.gemini/skills`，因此为 Gemini CLI 安装在该处的技能需要移到 `.agents/skills`。
- **确认：** 在桌面应用中，Settings > Projects 中所选项目的 Customizations 部分列出项目中的技能，Plugins 的 Installed 标签页列出用户目录中的技能；在命令行中使用 `/skills`；在 IDE 中，查看智能体侧边面板的 Customizations 菜单。在桌面应用和命令行中，输入 `/lakutata` 可以主动使用该技能。
- **更新：** `npx skills update lakutata`；对于手动复制的文件夹，重新复制一次即可。改动从下一条消息开始生效；在正在运行的命令行会话中，`/skills reload` 还会刷新技能列表和命令。
- **注意：** 在 IDE 的严格模式（strict mode）下，智能体无法打开被 git 忽略的文件，例如 `node_modules`。此时技能会读取本网站上的指南（需要将 `lakutata.com` 加入浏览器允许列表，或由用户批准请求），或使用需要用户批准的终端命令读取。在桌面应用中，远程会话只加载提交到仓库 `.agents/skills` 中的技能，以及在 Customizations > Skills 中上传的技能。
- **官方文档：** [Agent skills](https://antigravity.google/docs/skills/)、[从 Gemini CLI 迁移](https://antigravity.google/docs/cli/gcli-migration/)。

## Claude Code

- **安装：** 在 Claude Code 会话中，使用一条命令添加本仓库的插件市场并安装插件（Claude Code 2.1.275 或更高版本）：

  ```text
  /plugin install lakutata --marketplace lakutata/lakutata
  ```

  更早的版本需要两条命令：先运行 `/plugin marketplace add lakutata/lakutata`，再运行 `/plugin install lakutata@lakutata`。在终端中（Claude Code 2.1.292 或更高版本）运行 `claude plugin install lakutata --marketplace lakutata/lakutata`。在会话中，Claude Code 随后会询问适用范围：用户（当前用户的所有项目）、项目（在该仓库中工作的所有人；该选择记录在 `.claude/settings.json` 中并提交到仓库，每个协作者各自运行一次安装）或本地（仅对当前用户、仅在该仓库中）。在终端中，插件默认安装在用户范围，加 `--scope project` 或 `--scope local` 可改为其他范围。
- **文件夹：** Claude Code 从项目中的 `.claude/skills` 和用户目录中的 `~/.claude/skills` 读取技能。不使用插件市场时，请将 `lakutata` 文件夹复制到其中一个文件夹，或运行 `npx skills add lakutata/lakutata -a claude-code`。
- **确认：** 打开 `/plugin` 的 Installed 标签页，或在终端中运行 `claude plugin list`。在会话中安装的插件在运行 `/reload-plugins` 后加载；在终端中安装的插件在下一个会话中加载，或在已打开的会话中运行 `/reload-plugins` 后加载。复制到文件夹中的技能在当前会话中即会被发现（如果 `.claude/skills` 文件夹是在会话开始之后才创建的，则需要运行 `/reload-skills`）。以插件方式安装时，技能的命令为 `/lakutata:lakutata`；复制到文件夹中时为 `/lakutata`。
- **更新：** 插件随本仓库的提交更新：`claude plugin update lakutata@lakutata` 安装最新的提交，在下一个会话中或运行 `/reload-plugins` 后生效。如需自动更新，请在 `/plugin` 的 Marketplaces 标签页中选择该市场，再选择 Enable auto-update（非官方的市场默认关闭自动更新）。通过 `npx skills` 安装的技能使用 `npx skills update lakutata` 更新。
- **注意：** Claude Code 会跟随指向技能文件夹的符号链接，因此 `npx skills` 创建的链接可以正常使用。云端会话不加载插件，也不读取 `~/.claude/skills`，因此请将 `lakutata` 文件夹提交到仓库的 `.claude/skills` 中，或将技能添加到 claude.ai 账号。
- **官方文档：** [安装和管理插件](https://code.claude.com/docs/zh-CN/plugins/install)、[使用 skills 扩展 Claude](https://code.claude.com/docs/zh-CN/skills)。

## Cline

- **安装：** 使用 Cline 命令行：`cline skill add lakutata/lakutata`。该命令会为 Cline 运行 `npx skills`（见最后一节），将技能写入项目中的 `.agents/skills/lakutata`；在任何终端中运行 `npx skills add lakutata/lakutata -a cline` 效果相同，加 `-g` 则对当前用户的所有项目生效（`~/.agents/skills`）。
- **文件夹：** 项目中的 `.cline/skills`（Cline 推荐的文件夹）、`.clinerules/skills`、`.claude/skills` 或 `.agents/skills`；用户目录中的 `~/.cline/skills` 或 `~/.agents/skills`。同名时，用户目录中的技能优先于项目中的技能。
- **确认：** 点击 Cline 面板底部、模型选择器左侧的天平图标，打开 Skills 标签页（每个技能在那里都有一个开关）；在命令行中使用 `cline skill list` 或 `/skills`。在对话中输入 `/lakutata` 可以主动使用该技能。
- **更新：** `npx skills update lakutata`；对于手动复制的文件夹，重新复制一次即可。
- **注意：** Cline 的云端代理不加载任何技能；在包含多个文件夹的工作区中，Cline 只读取第一个文件夹中的技能。
- **官方文档：** [Skills](https://docs.cline.bot/customization/skills)。

## Codex

- **安装：** Codex 可以从本仓库的插件市场安装插件：

  ```bash
  codex plugin marketplace add lakutata/lakutata
  codex plugin add lakutata@lakutata
  ```

  在 Codex 命令行中，也可以在 `/plugins` 的插件浏览器中安装；技能从下一个会话开始可用。也可以运行 `npx skills add lakutata/lakutata -a codex`，将技能写入项目中的 `.agents/skills/lakutata`（加 `-g` 则写入 `~/.agents/skills`）。Codex 也能在会话中单独安装该技能，并将其放到 `~/.codex/skills`：

  ```text
  $skill-installer install https://github.com/lakutata/lakutata/tree/main/plugins/lakutata/skills/lakutata
  ```

- **文件夹：** 从当前文件夹到仓库根目录之间每一层的 `.agents/skills`，以及用户目录中的 `~/.agents/skills`。Codex 会跟随指向技能文件夹的符号链接。
- **确认：** `codex plugin list` 列出已安装的插件。在 Codex 命令行或 IDE 扩展中，`/skills` 列出技能；输入 `$` 并选择 lakutata，可以主动使用该技能。在 ChatGPT 桌面应用中，打开侧边栏的 Skills。Codex 会自动发现新增和改动的技能文件夹；如果技能没有出现，请重启 Codex。
- **更新：** `codex plugin marketplace upgrade lakutata` 刷新该插件市场（插件带有版本号，技能每次改动都会随之更新）。通过 `npx skills` 安装的技能使用 `npx skills update lakutata` 更新。`$skill-installer` 不会覆盖已有的技能，因此重新安装之前，请先删除 `~/.codex/skills/lakutata`。
- **注意：** 主动使用插件中的该技能时（`$lakutata:lakutata`），Codex 只将其 `SKILL.md` 的前 8,000 字节加入提示，并提示该技能已被截断；通过 `npx skills` 或 `$skill-installer` 安装的副本会完整加入，因此在 Codex 中建议使用这两种方式之一。插件可以在 Codex 命令行和 ChatGPT 桌面应用中使用；IDE 扩展不支持插件，改为读取技能文件夹。如需关闭该技能而不删除，请在 `~/.codex/config.toml` 中添加一个 `[[skills.config]]` 条目，写明技能的路径和 `enabled = false`。
- **官方文档：** [Build skills](https://learn.chatgpt.com/docs/build-skills)、[Plugins](https://learn.chatgpt.com/docs/plugins)。

## DeepSeek Harness

DeepSeek Harness（`dsh`）是 DeepSeek 的开源智能体框架，目前处于开发者预览阶段，不同版本的行为可能有变化。

- **安装：** `npx skills add lakutata/lakutata -a universal` 将技能写入项目中的 `.agents/skills/lakutata`（加 `-g` 则写入 `~/.agents/skills`）；也可以将 `lakutata` 文件夹（来自[该 zip 文件](https://lakutata.com/lakutata-skill.zip)）复制到下列任一文件夹中。
- **文件夹：** 项目根目录（最近的、包含 `.git` 的上级文件夹；没有时为当前文件夹）中的 `.dsh/skills` 或 `.agents/skills`，其次是用户目录中的 `~/.dsh/skills` 或 `~/.agents/skills`。多个文件夹中有同名技能时，按此顺序采用第一个。
- **确认：** 在 Web 界面中新建一个会话，在输入框中输入 `/`，候选项中会出现 `lakutata`。在 Web 界面和终端界面中，输入 `/lakutata` 都可以主动使用该技能。智能体无需重启即可发现新增或修改的技能，但已经打开的会话不会刷新候选项，此时请完整输入 `/lakutata`。
- **更新：** `npx skills update lakutata`；对于手动复制的文件夹，重新复制一次即可。
- **注意：** 默认情况下，模型只能看到技能描述的前 500 个字符，而该技能的描述更长，其中关于新建项目、从 1.x 或 2.x 升级的部分会被截断。执行这两类任务时，请输入 `/lakutata`。
- **官方文档：** [本地技能](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.zh.md)、[在消息中使用技能](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-skill/README.zh.md)。

## Devin Desktop

Windsurf 已于 2026 年 6 月 2 日更名为 Devin Desktop。其智能体 Devin Local 读取技能的方式与 Devin 命令行相同。

- **安装：** Devin 可以安装本仓库的插件（Devin 能读取插件的 Claude 清单文件）。在 Devin 命令行中先登录（`devin auth login`），然后运行：

  ```bash
  devin plugins install lakutata/lakutata#plugins/lakutata
  ```

  插件安装在用户级别，登录后 Devin Desktop 也会获得同样的插件。也可以运行 `npx skills add lakutata/lakutata -a devin`，将技能写入项目中的 `.devin/skills/lakutata`（加 `-g` 则写入 `~/.config/devin/skills`）。
- **文件夹：** 项目中的 `.agents/skills`、`.devin/skills` 或 `.windsurf/skills`；用户目录中的 `~/.agents/skills` 或 `~/.config/devin/skills`（Windows 上为 `%APPDATA%\devin\skills`）。
- **确认：** 在 Devin Desktop 中，点击智能体侧边栏中的 Customize，其 Skills 和 Plugins 标签页列出智能体加载的内容；在命令行中使用 `devin skills list` 和 `devin plugins list`。以插件方式安装时，技能的命令为 `/lakutata:lakutata`；复制到文件夹中时为 `/lakutata`。新安装的插件在下一个会话中加载。
- **更新：** `devin plugins update lakutata` 安装最新的提交，在下一个会话中生效。通过 `npx skills` 安装的技能使用 `npx skills update lakutata` 更新。
- **注意：** Devin Local 默认无法读取被 git 忽略的文件，例如 `node_modules`。可以开启 Devin Local > Configuration > Gitignore access；否则技能会用终端命令读取指南，或读取本网站上的版本。企业可以为成员关闭插件功能。
- **官方文档：** [Skills](https://docs.devin.ai/cli/extensibility/skills/overview)、[Plugins](https://docs.devin.ai/cli/extensibility/plugins/overview)。

## Gemini CLI

自 2026 年 6 月 18 日起，Gemini CLI 不再支持免费用户以及 Google AI Pro 和 Ultra 订阅，仅支持付费的 API 密钥，以及 Gemini Code Assist 的 Standard 和 Enterprise 许可；其他用户请改用 Antigravity 命令行（见 Antigravity 一节）。

- **安装：**

  ```bash
  gemini skills install https://github.com/lakutata/lakutata --path plugins/lakutata/skills/lakutata
  ```

  该命令将技能安装到用户目录（`~/.gemini/skills`），对当前用户的所有项目生效；加 `--scope workspace` 则安装到项目中（`.gemini/skills`）。也可以运行 `npx skills add lakutata/lakutata -a gemini-cli`，将技能写入项目中的 `.agents/skills/lakutata`（加 `-g` 则写入 `~/.agents/skills`）。
- **文件夹：** 项目中的 `.gemini/skills` 或 `.agents/skills`，用户目录中的 `~/.gemini/skills` 或 `~/.agents/skills`；同名时，项目中的技能优先。
- **确认：** 在会话中输入 `/skills list`，或在终端中运行 `gemini skills list`。Gemini CLI 在会话开始时查找技能；`/skills reload` 无需重启即可发现新的技能。要求 Gemini CLI“使用 lakutata 技能”即可主动使用该技能；激活技能之前，Gemini CLI 会请求用户确认。
- **更新：** 没有更新命令，请先运行 `gemini skills uninstall lakutata`（项目中的安装需要加上 `--scope workspace`），再重新安装。
- **注意：** 项目中的技能只在受信任的文件夹中加载，因此请在信任对话框中选择信任，或运行 `/permissions trust`，Gemini CLI 随后会重启。Gemini CLI 遵循 `.gitignore`，不会读取 `node_modules`，因此技能会用终端命令读取指南，或读取本网站上的版本；设置项 `context.fileFiltering.respectGitIgnore` 可以改变这一行为。
- **官方文档：** [Agent Skills](https://geminicli.com/docs/cli/skills/)。

## GitHub Copilot

- **安装：**
  - Copilot 命令行从本仓库的插件市场安装插件（Copilot 命令行能读取 Claude 的插件市场）：

    ```bash
    copilot plugin marketplace add lakutata/lakutata
    copilot plugin install lakutata@lakutata
    ```

    在会话中，先运行 `/plugin marketplace add lakutata/lakutata`，再运行 `/plugin install lakutata@lakutata`。不经过插件市场时，运行 `copilot plugin install lakutata/lakutata:plugins/lakutata`。
  - VS Code：在命令面板中运行“聊天: 管理插件市场”（Chat: Manage Plugin Marketplaces），选择 Add Marketplace…，输入 `lakutata/lakutata`；然后打开聊天视图中的 Customize（“聊天: 打开自定义”），在 Browse（或 Plugins > Browse Marketplace）中找到 lakutata，选择 Install。实验性的设置项 `chat.plugins.marketplaces` 也可以添加该市场，但请保留其中的默认市场：`"chat.plugins.marketplaces": ["github/awesome-copilot#marketplace", "lakutata/lakutata"]`。VS Code 也会显示通过 Copilot 命令行安装的插件。
  - 云端代理使用仓库中的内容，因此请将技能提交到下面的某个文件夹中，或在 `.github/copilot/settings.json` 中启用插件：

    ```json
    {
        "extraKnownMarketplaces": {"lakutata": {"source": {"source": "github", "repo": "lakutata/lakutata"}}},
        "enabledPlugins": {"lakutata@lakutata": true}
    }
    ```

  - 也可以运行 `npx skills add lakutata/lakutata -a github-copilot`，将技能写入项目中的 `.agents/skills/lakutata`（加 `-g` 则写入 `~/.agents/skills`）。
  - 也可以用 GitHub 命令行运行 `gh skill install lakutata/lakutata lakutata --agent github-copilot --scope project`（见最后一节），将技能写入项目中的 `.agents/skills/lakutata`（加 `--scope user` 则写入 `~/.copilot/skills`）。
- **文件夹：** 仓库中的 `.github/skills`、`.claude/skills` 或 `.agents/skills`；用户目录中的 `~/.copilot/skills` 或 `~/.agents/skills`（VS Code 还读取 `~/.claude/skills`）。
- **确认：** 在 Copilot 命令行中使用 `/skills list` 或 `/skills info lakutata`；在提示中输入 `/lakutata` 可以主动使用该技能，`/skills reload` 无需重启即可加载新的技能。在 VS Code 中，在对话框中输入 `/` 查看技能；从插件安装的技能为 `/lakutata:lakutata`。云端代理根据技能的描述决定是否使用该技能。
- **更新：** 在 Copilot 命令行中运行 `copilot plugin update lakutata`。VS Code 通过 Extensions: Check for Extension Updates 检查插件更新，或在开启 `extensions.autoUpdate` 时每 24 小时检查一次。Copilot 读取插件的 Agent Plugins 清单文件（`plugin.json`），技能每次改动，其中的版本号都会随之更新。通过 `npx skills` 安装的技能使用 `npx skills update lakutata` 更新，通过 `gh skill` 安装的技能使用 `gh skill update lakutata` 更新。
- **注意：** 在 GitHub Actions 上运行的云端代理会话中，`.github/workflows/copilot-setup-steps.yml` 可以在代理开始工作前运行 `npm ci`；云端沙盒会话（可选择时的默认环境）不运行该文件。否则代理可能自行安装依赖，或者技能读取本网站上的指南。Copilot 代码审查、GitHub Copilot 应用和 JetBrains IDE 中也能使用技能。
- **官方文档：** [代理技能](https://docs.github.com/zh/copilot/concepts/customizations/agent-skills)、[VS Code 中的 Agent plugins](https://code.visualstudio.com/docs/agent-customization/agent-plugins)。

## Grok Build

Cursor 现已更名为 Grok Build。该名称涵盖桌面应用（Agents Window 和编辑器）和终端界面（Terminal UI，命令为 `grok`），两者读取的文件夹不同；桌面应用的文件夹仍以 `.cursor` 命名。

- **安装：** 对于桌面应用，打开 Customize，选择 From GitHub Repository，填入本仓库的地址 `https://github.com/lakutata/lakutata`，然后安装 `lakutata` 插件；也可以运行 `npx skills add lakutata/lakutata -a cursor`，将技能写入项目中的 `.agents/skills/lakutata`（加 `-g` 则写入 `~/.agents/skills`）。对于终端界面，`npx skills add lakutata/lakutata -a grok` 将技能写入 `.grok/skills/lakutata`（加 `-g` 则写入 `~/.grok/skills`）。使用 Teams 或 Enterprise 方案时，管理员可以为整个团队导入本仓库：在 Dashboard > Plugins & MCPs > Team marketplaces 中点击 New marketplace，选择 Import from a repository，然后粘贴同一地址；团队成员随后即可在 Customize 中找到该插件。
- **文件夹：** 桌面应用读取项目中的 `.agents/skills` 或 `.cursor/skills`，以及用户目录中的 `~/.agents/skills` 或 `~/.cursor/skills`；在这两处，桌面应用也会加载 `.claude/skills` 和 `.codex/skills`。终端界面读取项目中的 `.grok/skills`，以及用户目录中的 `~/.grok/skills` 或 `~/.agents/skills`；默认情况下，终端界面还会扫描 `.cursor` 和 Claude 的技能文件夹。如果两者都要使用某个技能，官方文档建议放在 `~/.agents/skills` 中。
- **确认：** 在桌面应用中，打开侧边栏的 Customize，再打开 Skills；在对话中输入 `/` 并搜索 lakutata，可以主动使用该技能。在终端界面中，`/skills` 列出所有技能，`/lakutata` 使用该技能；在终端中运行 `grok inspect`，会显示在当前文件夹中发现的内容。桌面应用在启动时查找技能。
- **更新：** `npx skills update lakutata`；对于手动复制的文件夹，重新复制一次即可；然后重启 Grok Build。团队插件市场使用 Refresh 更新。对于单个用户导入的插件，官方文档未说明如何更新。
- **注意：** 桌面应用不允许其智能体访问被忽略的文件，而 `node_modules` 默认被忽略，因此智能体无法用文件工具打开已安装的包中的指南。此时技能会用终端命令读取这些指南（终端命令不受此限制），或读取本网站上的版本。云端代理（Cloud Agents）无法获取 `~/.agents/skills` 中的技能；如需使用，请将文件夹复制到 `~/.cursor/skills`，并开启 Sync Skills for Cloud Agents。
- **官方文档：** [Agent skills](https://docs.grok.com/build/agents-window/skills)、[Plugins](https://docs.grok.com/build/agents-window/plugins)、[终端界面中的技能](https://docs.grok.com/build/features/skills-plugins-marketplaces)。

## Kiro

- **安装：** 在 Kiro IDE 中，打开 Kiro 面板的 Agent Steering & Skills，点击 +，选择 Import a skill，再选择 Import skill from a repository URL（较早的版本中为 Import skill from GitHub），粘贴技能文件夹的地址：

  ```text
  https://github.com/lakutata/lakutata/tree/main/plugins/lakutata/skills/lakutata
  ```

  Kiro 会将技能复制到技能文件夹中，并立即生效。本仓库的插件文件夹也是一个 Kiro Power，导入路径为 Powers panel > Add Custom Power > Import power from GitHub；Kiro 的文档没有说明 Power 位于仓库的子文件夹中时应填写什么地址。Kiro 命令行可以使用 `npx skills add lakutata/lakutata -a kiro-cli`，将技能写入项目中的 `.kiro/skills/lakutata`（加 `-g` 则写入 `~/.kiro/skills`）。
- **文件夹：** 项目中的 `.kiro/skills` 和用户目录中的 `~/.kiro/skills`；同名时，项目中的技能优先。Kiro 命令行从 3.7.1 版本开始，也会读取项目中的 `.agents/skills` 和用户目录中的 `~/.agents/skills`；同名时，同一位置的 `.kiro/skills` 中的技能优先。
- **确认：** 在 IDE 中查看 Agent Steering & Skills 部分；在命令行中，`/context show` 列出会话中的技能。输入 `/lakutata` 可以主动使用该技能。命令行在新的对话会话开始时查找技能。
- **更新：** Kiro 的文档没有说明技能如何更新，在 IDE 中重新导入技能即可。Power 可以在 Powers panel 中通过 Check for updates 更新。通过 `npx skills` 安装的技能使用 `npx skills update lakutata` 更新。
- **注意：** Kiro 命令行只在用户信任工作区之后才加载其中的技能。自定义智能体默认不加载技能，除非在 `resources` 中列出，例如 `skill://.kiro/skills/*/SKILL.md`。网页版和手机版的 Kiro 没有用户目录中的技能（`~/.kiro/skills`）。
- **官方文档：** [Skills](https://kiro.dev/docs/skills)、[Install powers](https://kiro.dev/docs/powers/installation)。

## OpenCode

- **安装：** OpenCode 没有安装技能的工具。`npx skills add lakutata/lakutata -a opencode` 将技能写入项目中的 `.agents/skills/lakutata`（加 `-g` 则写入 `~/.agents/skills`）；也可以直接复制文件夹。
- **文件夹：** 从当前文件夹到 git 工作树根目录之间每一层的 `.opencode/skills`、`.agents/skills` 或 `.claude/skills`；用户目录中的 `~/.config/opencode/skills`、`~/.agents/skills` 或 `~/.claude/skills`。
- **确认：** 在 OpenCode 1 中，`opencode debug skill` 列出所有技能；OpenCode 2 的文档没有提供列出技能的方法。在 OpenCode 2 中，在提示中写入 `@lakutata` 即可加载该技能；在 OpenCode 1 中，任务符合时，模型会用其 `skill` 工具加载技能，你也可以直接说出技能的名称。
- **更新：** OpenCode 的文档未说明。通过 `npx skills` 安装的技能使用 `npx skills update lakutata` 更新；对于手动复制的文件夹，重新复制一次即可。
- **注意：** OpenCode 2 是当前版本，部分安装方式仍会安装 OpenCode 1。两者的命令都是 `opencode`（`opencode --version` 可以看出所用的版本），OpenCode 1 的技能在 OpenCode 2 中可以继续使用。
- **官方文档：** [Agent Skills（OpenCode 1）](https://opencode.ai/v1/docs/skills/)、[Skills（OpenCode 2）](https://opencode.ai/docs/skills/)。

## Qoder

- **安装：** 按照 Qoder 文档的建议，在 Qoder IDE 的终端中运行 `npx skills add lakutata/lakutata -a qoder`，将技能写入项目中的 `.qoder/skills/lakutata`（加 `-g` 则写入 `~/.qoder/skills`）。在 Qoder 桌面应用中，打开“扩展 > 技能 > 添加技能 > 上传技能”，上传技能的 `SKILL.md`（位于[该 zip 文件](https://lakutata.com/lakutata-skill.zip)中）。
- **文件夹：** IDE 和命令行都读取项目中的 `.qoder/skills` 和用户目录中的 `~/.qoder/skills`。
- **确认：** 在 IDE 中，重启后在对话框中输入 `/` 查看已加载的技能；`/lakutata` 可以主动使用该技能。在命令行中使用 `/skills`，在运行中的会话中使用 `/skills reload`。在桌面应用中，技能会出现在“已安装”中；在新任务中输入 `/` 即可使用。
- **更新：** 在命令行中，新的会话会加载改动后的技能，或使用 `/skills reload`。在 IDE 中，重新复制文件夹（或运行 `npx skills update lakutata`），然后重启。
- **注意：** 在 Qoder 命令行中，只有开启了 Skills 功能和管理员权限，`/skills` 才会出现。
- **官方文档：** [Skills](https://docs.qoder.com/zh/extensions/skills)、[Qoder 应用中的技能](https://docs.qoder.com/zh/qoder/skills)。

## Qoder CN

通义灵码已于 2026 年 5 月 20 日更名为 Qoder CN。

- **安装：** Qoder CN IDE 和 Qoder CN 命令行（`qodercn`）：`npx skills add lakutata/lakutata -a qoder-cn` 将技能写入项目中的 `.qoder/skills/lakutata`（加 `-g` 则写入 `~/.qoder-cn/skills`）；也可以将 `lakutata` 文件夹复制到这两个文件夹，或在 IDE 的“设置 → 技能与指令”的“技能”区点击“导入”。Qoder CN 桌面应用：打开“扩展 > 技能 > 添加技能 > 上传技能”，上传技能的 `SKILL.md`（位于[该 zip 文件](https://lakutata.com/lakutata-skill.zip)中）。
- **文件夹：** IDE 和命令行都读取项目中的 `.qoder/skills` 和用户目录中的 `~/.qoder-cn/skills`；IDE 还会读取 `.agents/skills`。
- **确认：** 在 IDE 中，在对话框中输入 `/` 查看已加载的技能；`/lakutata` 可以主动使用该技能。在命令行中使用 `/skills`，在运行中的会话中使用 `/skills reload`。
- **更新：** 在 IDE 中，重新复制文件夹（或运行 `npx skills update lakutata`），然后重启。在命令行中，新的会话会加载改动后的技能，或使用 `/skills reload`。
- **注意：** 在 Qoder CN 命令行中，只有开启了 Skills 功能和管理员权限，`/skills` 才会出现。
- **官方文档：** [技能（Skills）](https://docs.qoder.cn/user-guide/skills)、[Qoder CN 应用中的技能](https://docs.qoder.cn/qoder/skills)。

## Trae

- **安装：** 在 Trae 中打开“设置 > 技能与命令”。在“技能”部分点击“创建”，选择“全局”或“项目”，然后上传技能的 `SKILL.md`（位于[该 zip 文件](https://lakutata.com/lakutata-skill.zip)中），Trae 会据此填写技能名称、描述和指令；最后点击“确认”。也可以运行 `npx skills add lakutata/lakutata -a trae`（Trae 中国版使用 `-a trae-cn`），将技能写入项目中的 `.trae/skills/lakutata`（加 `-g` 则写入 `~/.trae/skills`，Trae 中国版为 `~/.trae-cn/skills`）。
- **文件夹：** 项目中的 `.trae/skills`；用户目录中的 `~/.trae/skills`（Trae 中国版：`~/.trae-cn/skills`）。在“导入设置”中打开“启用 .agents 技能目录”之后，Trae 也会读取项目中的 `.agents/skills`；同名时，`.trae/skills` 中的技能优先。
- **确认：** “设置 > 技能与命令”中分“全局”和“项目”两个标签页列出技能，每个技能都有开关。Trae 没有调用技能的命令，直接提出要求即可，例如“使用 lakutata 技能添加一个 HTTP 路由”。
- **更新：** Trae 的文档未说明。请替换技能文件夹中的 `SKILL.md`；通过 `npx skills` 安装的技能使用 `npx skills update lakutata` 更新。
- **注意：** 上传的技能只保留 `SKILL.md`，其他文件需要手动添加；该技能只有这一个文件。Trae 中国版只加载可信目录中的项目技能。打开项目时如果出现“是否信任此文件夹中的文件的作者？”，请选择“是，我信任此作者”。
- **官方文档：** [技能（国际版）](https://docs.trae.ai/ide/skills)、[技能（中国版）](https://docs.trae.cn/ide_skills)。

## WorkBuddy

WorkBuddy 是腾讯的桌面端 AI 工作台，用于日常办公，也可以进行代码开发。WorkBuddy Code（原名 CodeBuddy）是另一款编程产品，见下一节。

- **安装：** 在左侧边栏打开“专家·技能·连接器”，选择“技能”页签，点击“添加技能 > 上传技能”，选择[该 zip 文件](https://lakutata.com/lakutata-skill.zip)。安装后，该技能对当前用户的所有项目生效。如需随项目共享该技能，可以运行 `npx skills add lakutata/lakutata -a codebuddy`，将技能写入项目中的 `.codebuddy/skills/lakutata`，WorkBuddy 在进行代码开发时会读取该文件夹。
- **文件夹：** 上传的技能保存在 `~/.workbuddy/skills` 中。进行代码开发时，WorkBuddy 还会读取项目中的 `.codebuddy/skills` 和用户目录中的 `~/.codebuddy/skills`；同名时，项目中的技能优先。
- **确认：** “技能”页签的“已安装”中列出已安装的技能，每个技能都有开关。直接说出 lakutata 技能的名称，即可主动使用该技能。
- **更新：** WorkBuddy 的文档未说明。请卸载已上传的技能，再上传新的 zip 文件；通过 `npx skills` 安装的技能使用 `npx skills update lakutata` 更新。
- **注意：** 关闭技能后，新的会话不再使用该技能，但已经加载该技能的会话仍可继续使用。
- **官方文档：** [技能](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Skills-Market)、[项目](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Project)。

## WorkBuddy Code

CodeBuddy 现已更名为 WorkBuddy Code。其命令仍为 `codebuddy`，文件夹仍以 `.codebuddy` 命名。

- **安装：** `npx skills add lakutata/lakutata -a codebuddy` 将技能写入项目中的 `.codebuddy/skills/lakutata`（加 `-g` 则写入 `~/.codebuddy/skills`）。WorkBuddy Code IDE 也能导入该技能，方法是使用技能设置页右上角的“导入 Skill”按钮。
- **文件夹：** 命令行读取项目中的 `.codebuddy/skills` 和用户目录中的 `~/.codebuddy/skills`；同名时，项目中的技能优先。IDE 读取工作区中的 `.codebuddy/skills`；其文档未给出用户目录中的文件夹。
- **确认：** 在命令行中，`/skills` 列出已加载的技能，输入 `/lakutata` 可以主动使用该技能。IDE 在设置中分 Project Skills 和 User Skills 列出这些技能；直接说出 lakutata 技能的名称，即可主动使用该技能。
- **更新：** WorkBuddy Code 的文档未说明。通过 `npx skills` 安装的技能使用 `npx skills update lakutata` 更新；对于手动复制的文件夹，重新复制一次即可。
- **注意：** 在 `/skills` 中关闭某个技能后，输入 `/lakutata` 也无法使用该技能。在 IDE 中，请在“设置 > 技能”中开启或关闭技能。
- **官方文档：** [命令行的 Skills](https://www.workbuddy.cn/docs/cli/skills)、[IDE 的 Skills](https://www.workbuddy.cn/docs/ide/Features/Skills)。

## Claude 应用

下载 [lakutata-skill.zip](https://lakutata.com/lakutata-skill.zip)（其中包含 `lakutata` 文件夹），在“自定义 > 技能”中上传（“+” > “+ 创建技能” > “上传技能”），然后启用该技能；需要在“设置 > 功能”中开启“代码执行和文件创建”。详见 [Claude 帮助中心：在 Claude 中使用技能](https://support.claude.com/zh-CN/articles/12512180)。在 Claude 应用中，助手没有项目文件。技能提供规则和模型，只有在能访问本网站时才能读取指南。

## 其他任何助手

该技能即一个名为 `lakutata` 的文件夹，其中只有一个文件 `SKILL.md`；文件夹的名称必须保持为 `lakutata`。

- **npx skills：** Vercel 的工具 [skills](https://skills.sh) 可以为其支持的助手安装技能（支持的助手列在[其 README](https://github.com/vercel-labs/skills) 中）：

  ```bash
  npx skills add lakutata/lakutata
  ```

  - 该工具会在本仓库中找到该技能，然后询问要为哪些助手安装（`-a <助手>` 可直接指定一个）。
  - 默认安装到当前项目中（将其创建的文件夹提交到仓库后，团队成员均可使用）；加 `-g` 则对当前用户的所有项目生效。
  - 该工具在 `.agents/skills` 中保存一份副本，其他助手的文件夹以链接指向该副本。并非每个助手的文档都说明会跟随这种链接，加上 `--copy` 可以写入真正的副本。
  - `npx skills update lakutata` 安装最新的提交，`npx skills remove lakutata` 删除该技能。
  - 除非设置了 `DISABLE_TELEMETRY=1`，该工具会匿名地将安装记录报告给 skills.sh 的排行榜。
- **gh skill：** [GitHub 命令行](https://cli.github.com/manual/gh_skill_install)（GitHub CLI）2.92 及以上版本可以为其支持的助手安装技能（`gh skill install --help` 会列出这些助手）。其 `gh skill` 命令仍处于预览阶段，使用前需要先登录（`gh auth login`）：

  ```bash
  gh skill install lakutata/lakutata lakutata
  ```

  - 该命令会询问要为哪些助手安装，以及安装在当前项目中还是对当前用户的所有项目生效；用 `--agent <助手>` 和 `--scope project` 或 `--scope user` 直接指定后，就不会再询问。无法询问时（例如在脚本中运行），该命令会为 GitHub Copilot 将技能安装在当前项目中。
  - 该命令将技能显示为 `lakutata/lakutata`（前面是插件名，后面是技能名），但写入的文件夹名为 `lakutata`。
  - 该命令复制整个文件夹，并在 `SKILL.md` 的头部信息（frontmatter）中记录技能的来源，之后即可使用 `gh skill update lakutata` 更新。
  - 该命令从本仓库最新的 GitHub Release 安装技能；仓库没有 Release 时，从默认分支安装。
- **手动复制：** 将 `lakutata` 文件夹（来自[该 zip 文件](https://lakutata.com/lakutata-skill.zip)，或本仓库中的 [skills/lakutata](skills/lakutata)）复制到所用助手的文档指定的技能文件夹中。大多数支持 Agent Skills 的助手都读取项目中的 `.agents/skills` 和用户目录中的 `~/.agents/skills`。
- **不支持技能的助手：** 仍然将文件夹复制到项目中的 `.agents/skills/lakutata`，然后在助手读取的指令文件中（许多助手读取 `AGENTS.md`，见 [agents.md](https://agents.md)）添加一行：

  ```text
  在修改使用 lakutata 的代码之前，先阅读 .agents/skills/lakutata/SKILL.md 并按其中的要求去做。
  ```

## 内容

[skills/lakutata/SKILL.md](skills/lakutata/SKILL.md)：使用时机、版本检查、具体知识的位置（指南对照表）、项目、子路径、一个应用、对象与注入、控制器、DTO 与错误，以及常见陷阱。技能本身以英文编写，因为它是写给 AI 助手阅读的；助手仍会使用用户的语言回答。
