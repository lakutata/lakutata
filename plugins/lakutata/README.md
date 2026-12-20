# The lakutata skill

English | [中文](README.zh-CN.md)

Lakutata's official Agent Skill, for AI coding assistants. With it, an assistant that works on a Lakutata project checks
which version the project runs, follows the framework's rules, avoids its pitfalls, and reads the right guide before
writing code. It also guides the upgrade of a 2.x or 1.x project to 3.x, with a separate page for each version.

It follows the [Agent Skills](https://agentskills.io) format: a folder named `lakutata` that holds a `SKILL.md`. The
coding assistants below each have a section, in alphabetical order, and each section has the same parts: how to install
the skill, the folders the assistant reads, how to check that the skill is loaded, how to update it, and what to know
about that assistant. The Claude apps come after them, and the last section works for any other assistant.

## How it works

The skill is small and rarely changes. It holds what an assistant must always apply: the version check (1.x, 2.x and 3.x
are not source compatible), the framework's model, its rules and pitfalls, and a table of which guide covers which task.
The details come from the documentation, in this order:

1. **The guides inside the installed package**, `node_modules/lakutata/doc/en/`: they describe the very version the
   project runs, require no network, and change when the project upgrades `lakutata`.
2. **The type declarations** of the installed packages, for the exact signatures and options.
3. **The guides on this website as plain Markdown**, such as <https://lakutata.com/doc/en/Overview.md>, listed by
   <https://lakutata.com/llms.txt>: when the package is not installed yet (a new project), or when the assistant cannot
   read `node_modules`. They follow the latest sources, so the installed package takes precedence when both exist.

The skill therefore seldom has to be updated when the framework changes. Some assistants keep `node_modules` away from
their file tools (Devin Desktop, Gemini CLI and Grok Build, for example; see their sections); the skill then reads the
guides through a shell command, or from this website.

Once installed, an assistant uses the skill automatically when a task involves Lakutata, as the skill's description
says. Each section also says how to ask for it explicitly.

## Antigravity

This section covers the Antigravity app, the Antigravity IDE and Antigravity CLI (`agy`), which replaces Gemini CLI for
most individual users.

- **Install:** `npx skills add lakutata/lakutata -a antigravity-cli` writes the skill to `.agents/skills/lakutata` in
  the project (with `-g`, to `~/.gemini/config/skills`, which the app, the IDE and the CLI all read); or copy the
  folder.
- **Folders:** `.agents/skills` in the project; the app and the CLI also read it in each parent folder up to the
  repository root. In your home folder, `~/.gemini/config/skills`; the app and the CLI also read `~/.agents/skills`. The
  CLI alone also reads `~/.gemini/skills`, where `gemini skills install` writes, and `~/.gemini/antigravity-cli/skills`:
  a skill there takes precedence over one with the same name anywhere else. Antigravity does not read `.gemini/skills`
  in the project: move a skill installed there for Gemini CLI to `.agents/skills`.
- **Check:** in the app, Settings > Projects > your project lists a project's skills under Customizations, and the
  Installed tab of Plugins lists those in your home folder; in the CLI, `/skills`; in the IDE, the Customizations menu
  of the agent side panel. In the app and the CLI, type `/lakutata` to use the skill explicitly.
- **Update:** `npx skills update lakutata`; a manually copied folder is updated by copying it again. The change applies
  from your next message; in a running CLI session, `/skills reload` also updates the list of skills and the commands.
- **Note:** in the IDE's strict mode, the agent cannot open the files that git ignores, such as `node_modules`. The
  skill then reads the guides from this website, once `lakutata.com` is on the browser allowlist or you approve the
  request, or with a terminal command that you are asked to approve. In the app, remote conversations load only the
  skills committed to `.agents/skills` in the repository and those uploaded in Customizations > Skills.
- **Its documentation:** [Agent skills](https://antigravity.google/docs/skills/),
  [Migrating from Gemini CLI](https://antigravity.google/docs/cli/gcli-migration/).

## Claude Code

- **Install:** in a Claude Code session, add this repository's plugin marketplace and install the plugin with one
  command (Claude Code 2.1.275 or later):

  ```text
  /plugin install lakutata --marketplace lakutata/lakutata
  ```

  Earlier versions require two commands: `/plugin marketplace add lakutata/lakutata`, then
  `/plugin install lakutata@lakutata`. In a shell (Claude Code 2.1.292 or later):
  `claude plugin install lakutata --marketplace lakutata/lakutata`. In a session, Claude Code then asks for the scope:
  user (all your projects), project (everyone who works in the repository; the choice is committed in
  `.claude/settings.json`, and each collaborator runs the install once) or local (you, in this repository only). In a
  shell, the plugin is installed for the user; add `--scope project` or `--scope local` for the others.
- **Folders:** Claude Code reads the skills in `.claude/skills` in the project and `~/.claude/skills` in your home
  folder. Without the marketplace, copy the `lakutata` folder into one of them, or run
  `npx skills add lakutata/lakutata -a claude-code`.
- **Check:** the Installed tab of `/plugin`, or `claude plugin list` in a shell. A plugin installed in a session loads
  after `/reload-plugins`; one installed in a shell loads in the next session, or after `/reload-plugins` in an open
  one. A skill copied into a folder is found during the session (a `.claude/skills` folder created after the session
  started requires `/reload-skills`). Installed as a plugin, the skill is the command `/lakutata:lakutata`; copied into
  a folder, `/lakutata`.
- **Update:** the plugin follows this repository's commits: `claude plugin update lakutata@lakutata` installs the latest
  one, for the next session or after `/reload-plugins`. To have it update automatically, select the marketplace in the
  Marketplaces tab of `/plugin`, then Enable auto-update (it is off for marketplaces that are not official). A skill
  installed with `npx skills` is updated by `npx skills update lakutata`.
- **Note:** Claude Code follows symbolic links to skill folders, so the links that `npx skills` creates work. Cloud
  sessions load neither the plugin nor `~/.claude/skills`: commit the `lakutata` folder to the repository's
  `.claude/skills`, or add the skill to your claude.ai account.
- **Its documentation:** [Install and manage plugins](https://code.claude.com/docs/en/plugins/install),
  [Skills](https://code.claude.com/docs/en/skills).

## Cline

- **Install:** with the Cline CLI, `cline skill add lakutata/lakutata`. It runs `npx skills` (see the last section)
  for Cline, which writes the skill to `.agents/skills/lakutata` in the project;
  `npx skills add lakutata/lakutata -a cline` does the same from any shell, and with `-g` installs it for all your
  projects (`~/.agents/skills`).
- **Folders:** in the project, `.cline/skills` (the folder Cline recommends), `.clinerules/skills`, `.claude/skills` or
  `.agents/skills`; in your home folder, `~/.cline/skills` or `~/.agents/skills`. A skill in your home folder takes
  precedence over one with the same name in the project.
- **Check:** click the scale icon at the bottom of the Cline panel, left of the model selector, and open the Skills tab
  (each skill has a switch there); in the CLI, `cline skill list` or `/skills`. Type `/lakutata` in the chat to use the
  skill explicitly.
- **Update:** `npx skills update lakutata`; a manually copied folder is updated by copying it again.
- **Note:** Cline's cloud agents load no skills, and in a multi-folder workspace, Cline reads only the first folder's
  skills.
- **Its documentation:** [Skills](https://docs.cline.bot/customization/skills).

## Codex

- **Install:** Codex installs this repository's plugin from its marketplace:

  ```bash
  codex plugin marketplace add lakutata/lakutata
  codex plugin add lakutata@lakutata
  ```

  In Codex CLI, the plugin browser at `/plugins` installs it too; the skill is available from the next session. Or
  `npx skills add lakutata/lakutata -a codex`, which writes the skill to `.agents/skills/lakutata` in the project (with
  `-g`, to `~/.agents/skills`). Codex can also install the skill alone, in a session, into `~/.codex/skills`:

  ```text
  $skill-installer install https://github.com/lakutata/lakutata/tree/main/plugins/lakutata/skills/lakutata
  ```

- **Folders:** `.agents/skills` in each folder from the current one up to the repository root, and
  `~/.agents/skills` in your home folder. Codex follows symbolic links to skill folders.
- **Check:** `codex plugin list` lists the installed plugins. In Codex CLI or the IDE extension, `/skills` lists the
  skills; type `$` and choose `lakutata` to use the skill explicitly. In the ChatGPT desktop app, open Skills in the
  sidebar. Codex notices new and changed skill folders automatically; restart it if one does not appear.
- **Update:** `codex plugin marketplace upgrade lakutata` refreshes the marketplace (the plugin carries a version that
  changes whenever the skill does). A skill installed with `npx skills` is updated by `npx skills update lakutata`.
  `$skill-installer` does not overwrite a skill: delete `~/.codex/skills/lakutata` before installing it again.
- **Note:** when the skill of the plugin is mentioned explicitly (`$lakutata:lakutata`), Codex adds only the first 8,000
  bytes of its `SKILL.md` to the prompt and warns that it was truncated; a copy installed with `npx skills` or
  `$skill-installer` is added whole, so prefer one of these for Codex. Plugins work in Codex CLI and the ChatGPT desktop
  app; the IDE extension does not support plugins and reads the skill folders instead. To turn the skill off without
  deleting it, add a `[[skills.config]]` entry with its path and `enabled = false` to `~/.codex/config.toml`.
- **Its documentation:** [Build skills](https://learn.chatgpt.com/docs/build-skills),
  [Plugins](https://learn.chatgpt.com/docs/plugins).

## DeepSeek Harness

DeepSeek Harness (`dsh`) is DeepSeek's open-source agent harness. It is a developer preview, so its behavior can change
from one version to the next.

- **Install:** `npx skills add lakutata/lakutata -a universal` writes the skill to `.agents/skills/lakutata` in the
  project (with `-g`, to `~/.agents/skills`); or copy the `lakutata` folder (from
  [the zip](https://lakutata.com/lakutata-skill.zip)) to one of the folders below.
- **Folders:** `.dsh/skills` or `.agents/skills` at the project root (the nearest parent folder that contains `.git`, or
  the current folder when there is none), then `~/.dsh/skills` or `~/.agents/skills` in your home folder. When several
  hold a skill with the same name, the first one in this order is used.
- **Check:** start a new session in the web UI and type `/` in the message box: `lakutata` is among the suggestions.
  `/lakutata` uses the skill explicitly, in the web UI and in the terminal UI. The agent finds new and changed skills
  without a restart, but the suggestions of a session that is already open are not refreshed: type `/lakutata` in full
  there.
- **Update:** `npx skills update lakutata`; a manually copied folder is updated by copying it again.
- **Note:** by default, the model sees only the first 500 characters of a skill's description, and this skill's is
  longer: the part about creating a project and upgrading one from 1.x or 2.x is cut off. Type `/lakutata` for these
  tasks.
- **Its documentation:**
  [Local skills](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/skill/skill-filesystem/README.md),
  [Using a skill in a message](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-skill/README.md).

## Devin Desktop

Windsurf was renamed Devin Desktop on June 2, 2026. Devin Local, its agent, reads skills as the Devin CLI does.

- **Install:** Devin installs this repository's plugin (it reads a plugin's Claude manifest). With the Devin
  CLI, sign in (`devin auth login`), then:

  ```bash
  devin plugins install lakutata/lakutata#plugins/lakutata
  ```

  Plugins are installed at the user level, and Devin Desktop receives the same plugins when you are signed in. Or
  `npx skills add lakutata/lakutata -a devin`, which writes the skill to `.devin/skills/lakutata` in the project (with
  `-g`, to `~/.config/devin/skills`).
- **Folders:** `.agents/skills`, `.devin/skills` or `.windsurf/skills` in the project; `~/.agents/skills` or
  `~/.config/devin/skills` in your home folder (on Windows, `%APPDATA%\devin\skills`).
- **Check:** in Devin Desktop, click Customize in the agent sidebar: its Skills and Plugins tabs list what the agent has
  loaded; in the CLI, `devin skills list` and `devin plugins list`. Installed as a plugin, the skill is the command
  `/lakutata:lakutata`; copied into a folder, `/lakutata`. A newly installed plugin is loaded by the next session.
- **Update:** `devin plugins update lakutata` installs the latest commit, for the next session. A skill installed with
  `npx skills` is updated by `npx skills update lakutata`.
- **Note:** by default, Devin Local cannot read the files that git ignores, such as `node_modules`. Turn on
  Devin Local > Configuration > Gitignore access; otherwise the skill reads the guides with a terminal command or from
  this website.
  An enterprise can turn plugins off for its members.
- **Its documentation:** [Skills](https://docs.devin.ai/cli/extensibility/skills/overview),
  [Plugins](https://docs.devin.ai/cli/extensibility/plugins/overview).

## Gemini CLI

Since June 18, 2026, Gemini CLI no longer serves the free tier or the Google AI Pro and Ultra subscriptions; it still
works with a paid API key or a Gemini Code Assist Standard or Enterprise license. Other users continue with Antigravity
CLI (see Antigravity).

- **Install:**

  ```bash
  gemini skills install https://github.com/lakutata/lakutata --path plugins/lakutata/skills/lakutata
  ```

  This installs it for you, in `~/.gemini/skills`; add `--scope workspace` to install it in the project
  (`.gemini/skills`). Or `npx skills add lakutata/lakutata -a gemini-cli`, which writes the skill to
  `.agents/skills/lakutata` in the project (with `-g`, to `~/.agents/skills`).
- **Folders:** `.gemini/skills` or `.agents/skills` in the project, `~/.gemini/skills` or `~/.agents/skills` in your
  home folder; a project skill takes precedence over one with the same name in your home folder.
- **Check:** `/skills list` in a session, or `gemini skills list` in a shell. Gemini CLI looks for skills when a session
  starts; `/skills reload` finds new ones without a restart. Ask it to use the lakutata skill to use it explicitly; it
  asks you to confirm before it activates a skill.
- **Update:** there is no update command: `gemini skills uninstall lakutata` (with `--scope workspace` for a project
  install), then install it again.
- **Note:** a project's skills load only in a trusted folder: accept the trust dialog, or run `/permissions trust`;
  Gemini CLI then restarts. Gemini CLI
  follows `.gitignore` and does not read `node_modules`, so the skill reads the guides with a shell command or from
  this website; the setting `context.fileFiltering.respectGitIgnore` changes that.
- **Its documentation:** [Agent Skills](https://geminicli.com/docs/cli/skills/).

## GitHub Copilot

- **Install:**
  - Copilot CLI installs this repository's plugin from its marketplace (it reads Claude marketplaces):

    ```bash
    copilot plugin marketplace add lakutata/lakutata
    copilot plugin install lakutata@lakutata
    ```

    In a session: `/plugin marketplace add lakutata/lakutata`, then `/plugin install lakutata@lakutata`. Without the
    marketplace: `copilot plugin install lakutata/lakutata:plugins/lakutata`.
  - VS Code: run Chat: Manage Plugin Marketplaces, select Add Marketplace… and enter `lakutata/lakutata`; then open
    Customize in the Chat view (Chat: Open Customizations), find `lakutata` under Browse (or Plugins > Browse
    Marketplace) and select Install. The experimental setting `chat.plugins.marketplaces` adds it too; keep the default
    marketplace in it: `"chat.plugins.marketplaces": ["github/awesome-copilot#marketplace", "lakutata/lakutata"]`.
    VS Code also shows the plugins installed with Copilot CLI.
  - The cloud agent uses what the repository holds: commit the skill to one of the folders below, or enable the plugin
    in `.github/copilot/settings.json`:

    ```json
    {
        "extraKnownMarketplaces": {"lakutata": {"source": {"source": "github", "repo": "lakutata/lakutata"}}},
        "enabledPlugins": {"lakutata@lakutata": true}
    }
    ```

  - Or `npx skills add lakutata/lakutata -a github-copilot`, which writes the skill to `.agents/skills/lakutata` in the
    project (with `-g`, to `~/.agents/skills`).
  - Or, with the GitHub CLI, `gh skill install lakutata/lakutata lakutata --agent github-copilot --scope project` (see
    the last section), which writes the skill to `.agents/skills/lakutata` in the project (with `--scope user`, to
    `~/.copilot/skills`).
- **Folders:** `.github/skills`, `.claude/skills` or `.agents/skills` in the repository; `~/.copilot/skills` or
  `~/.agents/skills` in your home folder (VS Code also reads `~/.claude/skills`).
- **Check:** in Copilot CLI, `/skills list` or `/skills info lakutata`; type `/lakutata` in a prompt to use the skill
  explicitly, and `/skills reload` loads a new skill without a restart. In VS Code, type `/` in the chat to see the
  skills; from the plugin, the skill is `/lakutata:lakutata`. The cloud agent chooses a skill by its description.
- **Update:** in Copilot CLI, `copilot plugin update lakutata`. VS Code checks for plugin updates with Extensions: Check
  for Extension Updates, or every 24 hours when `extensions.autoUpdate` is on. Copilot reads the plugin's Agent Plugins
  manifest (`plugin.json`), whose version changes whenever the skill does. A skill installed with `npx skills` is
  updated by `npx skills update lakutata`, and one installed with `gh skill` by `gh skill update lakutata`.
- **Note:** in cloud agent sessions that run on GitHub Actions, `.github/workflows/copilot-setup-steps.yml` can run
  `npm ci` before the agent starts; it does not run in cloud-sandbox sessions (the default where you can choose).
  Otherwise the agent may install the dependencies itself, or the skill reads the guides from this website. Skills also
  work in Copilot code review, the GitHub Copilot app and the JetBrains IDEs.
- **Its documentation:** [Agent skills](https://docs.github.com/en/copilot/concepts/customizations/agent-skills),
  [Agent plugins in VS Code](https://code.visualstudio.com/docs/agent-customization/agent-plugins).

## Grok Build

Cursor is now Grok Build. The name covers the desktop app (the Agents Window and the editor) and the Terminal UI
(`grok`), which read different folders; the app's folders are still named `.cursor`.

- **Install:** for the desktop app, open Customize, choose From GitHub Repository and enter this repository's address,
  `https://github.com/lakutata/lakutata`, then install the `lakutata` plugin; or
  `npx skills add lakutata/lakutata -a cursor`, which writes the skill to `.agents/skills/lakutata` in the project (with
  `-g`, to `~/.agents/skills`). For the Terminal UI, `npx skills add lakutata/lakutata -a grok` writes it to
  `.grok/skills/lakutata` (with `-g`, to `~/.grok/skills`). On the Teams and Enterprise plans, an admin can import this
  repository for the whole team: in Dashboard > Plugins & MCPs > Team marketplaces, click New marketplace, choose Import
  from a repository and paste the same address; the members then find the plugin in Customize.
- **Folders:** the desktop app reads `.agents/skills` or `.cursor/skills` in the project and `~/.agents/skills` or
  `~/.cursor/skills` in your home folder; it also loads `.claude/skills` and `.codex/skills`, in both places. The
  Terminal UI reads `.grok/skills` in the project, and `~/.grok/skills` or `~/.agents/skills` in your home folder; by
  default, it also scans the `.cursor` and Claude skills folders. For a skill used in both, the documentation recommends
  `~/.agents/skills`.
- **Check:** in the desktop app, open Customize in the sidebar, then Skills; in the chat, type `/` and search for
  `lakutata` to use the skill explicitly. In the Terminal UI, `/skills` lists the skills and `/lakutata` uses this one;
  in a shell, `grok inspect` shows what it finds in the current folder. The desktop app looks for skills when it starts.
- **Update:** `npx skills update lakutata`; a manually copied folder is updated by copying it again; then restart Grok
  Build. A team marketplace is updated with Refresh. The documentation does not say how a plugin imported by one user is
  updated.
- **Note:** the desktop app blocks the files it ignores from its agent, and it ignores `node_modules` by default: the
  agent cannot open the installed package's guides with its file tools. The skill then reads them with a terminal
  command, which is not blocked, or from this website. Cloud Agents never receive the skills in `~/.agents/skills`: copy
  the folder to `~/.cursor/skills` and turn on Sync Skills for Cloud Agents.
- **Its documentation:** [Agent skills](https://docs.grok.com/build/agents-window/skills),
  [Plugins](https://docs.grok.com/build/agents-window/plugins),
  [Skills in the Terminal UI](https://docs.grok.com/build/features/skills-plugins-marketplaces).

## Kiro

- **Install:** in the Kiro IDE, open Agent Steering & Skills in the Kiro panel, click +, choose Import a skill, then
  Import skill from a repository URL (Import skill from GitHub in earlier versions), and paste the skill folder's
  address:

  ```text
  https://github.com/lakutata/lakutata/tree/main/plugins/lakutata/skills/lakutata
  ```

  Kiro copies the skill to your skills folder, and it works immediately. This repository's plugin folder is also a Kiro
  power: Powers panel > Add Custom Power > Import power from GitHub; Kiro's documentation does not say which address to
  enter for a power in a repository subfolder. For the Kiro CLI, `npx skills add lakutata/lakutata -a kiro-cli` writes
  the skill to `.kiro/skills/lakutata` in the project (with `-g`, to `~/.kiro/skills`).
- **Folders:** `.kiro/skills` in the project and `~/.kiro/skills` in your home folder; a project skill takes precedence
  over one with the same name in your home folder. The Kiro CLI, from version 3.7.1, also reads `.agents/skills` in the
  project and `~/.agents/skills` in your home folder; in each of the two places, a skill in `.kiro/skills` takes
  precedence over one with the same name in `.agents/skills`.
- **Check:** in the IDE, the Agent Steering & Skills section; in the CLI, `/context show` lists the session's skills.
  Type `/lakutata` to use the skill explicitly. The CLI looks for skills when a new chat session starts.
- **Update:** its documentation does not say for skills: import the skill again in the IDE. A power has Check for
  updates in the Powers panel. A skill installed with `npx skills` is updated by `npx skills update lakutata`.
- **Note:** the Kiro CLI loads a workspace's skills only once you trust it. Custom agents load no skills unless their
  `resources` list them, for example `skill://.kiro/skills/*/SKILL.md`. Kiro on the web and on mobile does not have the
  skills in your home folder (`~/.kiro/skills`).
- **Its documentation:** [Skills](https://kiro.dev/docs/skills),
  [Install powers](https://kiro.dev/docs/powers/installation).

## OpenCode

- **Install:** OpenCode has no installer for skills. `npx skills add lakutata/lakutata -a opencode` writes the skill to
  `.agents/skills/lakutata` in the project (with `-g`, to `~/.agents/skills`); or copy the folder.
- **Folders:** `.opencode/skills`, `.agents/skills` or `.claude/skills`, in each folder from the current one up to the
  git worktree root; `~/.config/opencode/skills`, `~/.agents/skills` or `~/.claude/skills` in your home folder.
- **Check:** in OpenCode 1, `opencode debug skill` lists the skills; OpenCode 2's documentation gives no list. In
  OpenCode 2, mention `@lakutata` in a prompt to load the
  skill; in OpenCode 1, the model loads it with its `skill` tool when a task matches it, and you can ask for it by
  name.
- **Update:** its documentation does not say. A skill installed with `npx skills` is updated by
  `npx skills update lakutata`; a manually copied folder, by copying it again.
- **Note:** OpenCode 2 is the current version; some installation methods still install OpenCode 1. Both use the
  `opencode` command (`opencode --version` tells which one runs), and OpenCode 1 skills continue to work in OpenCode 2.
- **Its documentation:** [Agent Skills (OpenCode 1)](https://opencode.ai/v1/docs/skills/),
  [Skills (OpenCode 2)](https://opencode.ai/docs/skills/).

## Qoder

- **Install:** in the Qoder IDE's terminal, as Qoder's documentation suggests,
  `npx skills add lakutata/lakutata -a qoder` writes the skill to `.qoder/skills/lakutata` in the project (with `-g`, to
  `~/.qoder/skills`). In the Qoder desktop app: Extensions > Skills > Add Skills > Upload Skill, and upload the skill's
  `SKILL.md` (from [the zip](https://lakutata.com/lakutata-skill.zip)).
- **Folders:** `.qoder/skills` in the project and `~/.qoder/skills` in your home folder, for the IDE and the CLI.
- **Check:** in the IDE, restart it, then type `/` in the chat to see the loaded skills; `/lakutata` uses the skill
  explicitly. In the CLI, `/skills`, and `/skills reload` in a running session. In the desktop app, the skill appears
  under Installed; type `/` in a new task.
- **Update:** in the CLI, a new session loads the changed skill, or `/skills reload`. In the IDE, copy the folder
  again (or run `npx skills update lakutata`), then restart it.
- **Note:** in the Qoder CLI, `/skills` appears only when skill support and the administrator permission are turned
  on.
- **Its documentation:** [Skills](https://docs.qoder.com/extensions/skills),
  [Skills in the Qoder app](https://docs.qoder.com/qoder/skills).

## Qoder CN

Tongyi Lingma (通义灵码) was renamed Qoder CN on May 20, 2026.

- **Install:** for the Qoder CN IDE and the Qoder CN CLI (`qodercn`), `npx skills add lakutata/lakutata -a qoder-cn`
  writes the skill to `.qoder/skills/lakutata` in the project (with `-g`, to `~/.qoder-cn/skills`); or copy the
  `lakutata` folder there; or, in the IDE, Settings > 技能与指令, Skills section, 导入 (Import). In the Qoder CN desktop app:
  扩展 > 技能 > 添加技能 > 上传技能 (Extensions > Skills > Add Skills > Upload Skill), and upload the skill's `SKILL.md` (from [the
  zip](https://lakutata.com/lakutata-skill.zip)).
- **Folders:** the IDE and the CLI read `.qoder/skills` in the project and `~/.qoder-cn/skills` in your home folder;
  the IDE also reads `.agents/skills`.
- **Check:** in the IDE, type `/` in the chat to see the loaded skills; `/lakutata` uses the skill explicitly. In the
  CLI, `/skills`, and `/skills reload` in a running session.
- **Update:** in the IDE, copy the folder again (or run `npx skills update lakutata`), then restart it. In the CLI, a
  new session loads the changed skill, or `/skills reload`.
- **Note:** in the Qoder CN CLI, `/skills` appears only when skill support and the administrator permission are
  turned on.
- **Its documentation:** [Skills](https://docs.qoder.cn/user-guide/skills),
  [Skills in the Qoder CN app](https://docs.qoder.cn/qoder/skills).

## Trae

- **Install:** in Trae, open Settings > Skills & Commands. In the Skills section, click Create, choose Global or
  Project, and upload the skill's `SKILL.md` (from [the zip](https://lakutata.com/lakutata-skill.zip)): Trae fills in
  the name, the description and the instructions from it; then click Confirm. Or
  `npx skills add lakutata/lakutata -a trae` (`-a trae-cn` for Trae CN), which writes the skill to
  `.trae/skills/lakutata` in the project (with `-g`, to `~/.trae/skills`, or `~/.trae-cn/skills` for Trae CN).
- **Folders:** `.trae/skills` in the project; `~/.trae/skills` in your home folder (Trae CN: `~/.trae-cn/skills`).
  Trae also reads `.agents/skills` in the project once Enable .agents Skills Directory is turned on in Import Settings;
  a skill in `.trae/skills` takes precedence over one with the same name there.
- **Check:** Settings > Skills & Commands lists the skills, on a Global tab and a Project tab, with a switch for each.
  Trae has no command for a skill: ask for it, for example "Use the lakutata skill to add an HTTP route".
- **Update:** its documentation does not say. Replace the `SKILL.md` in the skill's folder; a skill installed
  with `npx skills` is updated by `npx skills update lakutata`.
- **Note:** an uploaded skill keeps only its `SKILL.md`, and any other file is added manually; this skill is that one
  file. Trae CN loads project skills only from a trusted folder: when it asks whether you trust the authors of the
  files, choose yes.
- **Its documentation:** [Skills](https://docs.trae.ai/ide/skills),
  [Skills of Trae CN](https://docs.trae.cn/ide_skills).

## WorkBuddy

WorkBuddy is Tencent's desktop AI assistant for everyday work, which can also be used for software development.
WorkBuddy Code, the coding assistant formerly named CodeBuddy, is a separate product: see the next section.

- **Install:** open Skills, click Add Skill > Upload Skill, and select
  [the zip](https://lakutata.com/lakutata-skill.zip); WorkBuddy runs a security check, then installs the skill for all
  your projects.
- **Folders:** the documentation of the international version says that a skill can also be placed in the project's
  skills folder, but does not name the folders. The Chinese version keeps uploaded skills in `~/.workbuddy/skills`; in
  coding tasks, it also reads `.codebuddy/skills` in the project, where `npx skills add lakutata/lakutata -a codebuddy`
  writes the skill, and `~/.codebuddy/skills` in your home folder.
- **Check:** the Skills page lists the installed skills, with a switch for each. Ask for the lakutata skill by name to
  use it explicitly.
- **Update:** its documentation does not say. Uninstall the uploaded skill and upload the new zip; a skill installed
  with `npx skills` is updated by `npx skills update lakutata`.
- **Note:** a skill that you turn off is no longer used in new conversations, but a conversation that has already loaded
  it keeps it.
- **Its documentation:**
  [Skills](https://www.workbuddy.ai/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Skills), and in
  Chinese,
  [Projects](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Project).

## WorkBuddy Code

CodeBuddy is now WorkBuddy Code. Its command is still `codebuddy`, and its folders are still named `.codebuddy`.

- **Install:** `npx skills add lakutata/lakutata -a codebuddy` writes the skill to `.codebuddy/skills/lakutata` in the
  project (with `-g`, to `~/.codebuddy/skills`). The WorkBuddy Code IDE can also import it, with the Import Skill button
  at the top right of its Skills settings.
- **Folders:** the CLI reads `.codebuddy/skills` in the project and `~/.codebuddy/skills` in your home folder; a project
  skill takes precedence over one with the same name in your home folder. The IDE reads `.codebuddy/skills` in the
  workspace; its documentation does not name the folder in your home folder.
- **Check:** in the CLI, `/skills` lists the loaded skills, and `/lakutata` uses this one explicitly. The IDE lists them
  in its settings, as Project Skills and User Skills; ask for the lakutata skill by name to use it explicitly.
- **Update:** its documentation does not say. A skill installed with `npx skills` is updated by
  `npx skills update lakutata`; a manually copied folder, by copying it again.
- **Note:** a skill turned off in `/skills` cannot be used with `/lakutata` either. In the IDE, turn it on or off in
  Settings > Skills.
- **Its documentation:** [Skills of the CLI](https://www.workbuddy.ai/docs/cli/skills),
  [Skills of the IDE](https://www.workbuddy.ai/docs/ide/Features/Skills).

## Claude apps

Download [lakutata-skill.zip](https://lakutata.com/lakutata-skill.zip) (the `lakutata` folder) and upload it in
Customize > Skills (+ > Create skill > Upload a skill), then turn it on; Code execution and file creation must be on
under Settings > Capabilities. See
[Claude's help on using skills](https://support.claude.com/en/articles/12512180). There, the assistant has no project
files: the skill provides it with the rules and the model, and the guides only when it can reach this website.

## Any other assistant

The skill is one folder named `lakutata` that holds one file, `SKILL.md`; the folder must keep the name `lakutata`.

- **npx skills:** [skills](https://skills.sh), a Vercel tool, installs the skill for the assistants it knows (they
  are listed in [its README](https://github.com/vercel-labs/skills)):

  ```bash
  npx skills add lakutata/lakutata
  ```

  - It finds the skill in this repository, then asks which assistants to install it for (`-a <assistant>` names one).
  - It installs it in the current project (commit the folders it creates to share the skill with your team), or for
    all your projects with `-g`.
  - It keeps one copy in `.agents/skills` and links the folders of the other assistants to it. Not every assistant
    documents that it follows such links: add `--copy` to write real copies.
  - `npx skills update lakutata` installs the latest commit, and `npx skills remove lakutata` removes the skill.
  - It reports installs anonymously to the skills.sh leaderboard unless `DISABLE_TELEMETRY=1` is set.
- **gh skill:** the [GitHub CLI](https://cli.github.com/manual/gh_skill_install), version 2.92 or later, installs the
  skill for the assistants it knows (`gh skill install --help` lists them). Its `gh skill` commands are in preview, and
  you must be signed in to GitHub in the CLI (`gh auth login`):

  ```bash
  gh skill install lakutata/lakutata lakutata
  ```

  - It asks which assistants to install the skill for, and whether to install it in the current project or for all
    your projects; `--agent <assistant>` and `--scope project` or `--scope user` skip the questions. When it cannot
    ask (in a script, for example), it installs the skill for GitHub Copilot in the current project.
  - It shows the skill as `lakutata/lakutata` (the plugin's name, then the skill's name), but the folder it
    writes is named `lakutata`.
  - It copies the folder and records where the skill came from in the frontmatter of `SKILL.md`, so
    `gh skill update lakutata` can update it later.
  - It installs the skill from the latest GitHub release of this repository, or from the default branch when the
    repository has no release.
- **Manually:** copy the `lakutata` folder (from [the zip](https://lakutata.com/lakutata-skill.zip), or
  [skills/lakutata](skills/lakutata) in this repository) into the skills folder that your assistant's documentation
  names. Most assistants that load Agent Skills read `.agents/skills` in the project and `~/.agents/skills` in your home
  folder.
- **An assistant without skills:** copy the folder to `.agents/skills/lakutata` in the project anyway, and add a line
  to the instructions file your assistant reads (`AGENTS.md` for many of them, see [agents.md](https://agents.md)):

  ```text
  Before working on code that uses lakutata, read .agents/skills/lakutata/SKILL.md and follow it.
  ```

## Its content

[skills/lakutata/SKILL.md](skills/lakutata/SKILL.md): when to use it, the version check, where the details are (the
guide table), a project, the subpaths, an application, objects and injection, controllers, DTOs and errors, and the
pitfalls. The skill is in English, because it is written for the assistants; they still respond in your language.
