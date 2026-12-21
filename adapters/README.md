# 工具适配与支持矩阵

`targets.json` 只登记路径、格式和验证状态；工具特有行为放在 `src/core/targets/`，通用逻辑不硬编码工具路径。

## 支持矩阵

| 工具 | 用户级入口 | 写入方式 | 入口证据 | 技能目录证据 |
|---|---|---|---|---|
| Qoder CN | `~/.qoder-cn/AGENTS.md` | 追加工作台块 | 文档支持；配置根已实测；加载待实测 | 文档支持；2026-10-26 复查目录不存在 |
| Trae CN | `~/.trae-cn/user_rules/00-ai-workbench.md` | 新增独立文件 | 全局规则目录已实测；已真实部署，加载待抽检；设置中的“导入 AGENTS.md”仅工作区级 | 2026-10-26 复查目录不存在 |
| CodeBuddy CN | `~/.codebuddy/rules/00-ai-workbench.mdc` | 新增独立文件 | 规则目录已实测 | 2026-10-26 复查目录不存在 |
| QwenWork CN | `~/.qwenworkcn/awareness/main/AGENTS.md` | 追加工作台块 | 应用启动加载路径与初始化模板已实测；加载待抽检；配置根下 AGENTS.md/rules.md 不自动加载 | 技能目录已实测 |
| WorkBuddy | `~/.workbuddy/user-<uid>-<企业或个人>/MEMORY.md`（未绑定回落 `~/.workbuddy/MEMORY.md`；拆分 `memory/ai-workbench-global-rules.md`） | 记忆注入区块；超预算只保留钩子 | 用户级只加载记忆/人设文件；账号目录按 `storage/skeleton/account-snapshot.json` 动态解析，应用包与日志均已确认；规则复述与项目级加载待抽检 | 技能目录已实测 |
| DeepSeek Harness | `~/.dsh/AGENTS.md` | 追加工作台块 | `dsh-agent-instructions` 文档确认首次请求先加载用户全局 `$DSH_HOME/AGENTS.md`；2026-12-17 本机已部署工作台块；新会话加载待抽检 | `dsh-skill-filesystem` 文档确认用户 DSH 技能根 `<dshHome>/skills`；本机 `~/.dsh/skills` 与技能 junction 已部署，DSH 是否识别待实测 |
| 豆包工作 | 无用户级文件入口；项目根 `AGENTS.md`（走 `attach`）；账号级「个性化 / 工作任务偏好指令」由客户端管理，工作台不写 | 仅技能 junction + 配置根 `.aiwb/profile.md` 本机引导；规则随项目挂载 | 客户端文案与代码确认只从“主要工作目录”读取 `AGENTS.md`、`config.toml` 与技能文件；另有账号级个性化偏好指令（账号级 `AGENTS.md`，`flowMoaMemoryApiService.AgwGetAgentsMd` / `AgwSetAgentsMd`，服务端 `/alice/generaltask/memory/get_agentsmd` / `/set_agentsmd`，上限 1 万字符，保存做安全审核）；它是服务端账号记忆，不是本地文件，不能按 WorkBuddy 的 `MEMORY.md` 注入（2026-11-28 复核） | `.user_skills` 已被客户端扫描为本地技能目录；部署写本机引导文件；junction 加载待实测 |
| Claude Code | `~/.claude/CLAUDE.md`（备选 `AGENTS.md`） | 追加工作台块 | 官方文档；配置根存在但 CLI 未安装 | 官方文档；目录不存在 |
| Codex CLI | `~/.codex/AGENTS.md` | 追加工作台块 | 官方文档；本机未安装 | 官方文档 |

## 本机路径覆盖

- 机器差异不写进 `targets.json`：在 `machines/<主机名>.md` 的 `## 设置` 中按工具 id 覆盖 `enabled`、`version`、`configRoot`、`entryPath`、`skillsDir`。
- `enabled: false` 让该工具跳过部署与探测；显式 `entryPath` 关闭备选入口回退，不再自动改选备选文件。
- 未纳入本注册表的工具可用 `customTools.<id>` 登记到同一份机器档案，必填 `name`、`configRoot`、`entryPath`，可设写入方式、格式、技能目录、frontmatter、版本要求与启用状态。自定义工具与内置工具一起进入部署链路，但只在本机生效，不改变下方支持矩阵；要成为仓库级支持再补 `targets.json` 与适配代码。
- 用 `aiwb settings show` 查看解析后的实际路径与版本核对结果；路径变量未定义、版本要求非法或工具 id 未知时设置会被标记问题并阻止写入。

## 版本要求与探测

- 内置与自定义工具都可选填版本要求，留空表示不核对；支持精确版本、比较条件、`||` 多候选与英文括号，逗号表示同时满足且优先于 `||`，忽略大小写与 `v` 前缀。
- 内置工具的探测来源登记在 `targets.json` 的 `versionProbe`，读取应用状态或安装清单；自定义工具在配置目录内通用探测。探测只读，失败只报告原因。安装目录不在标准位置时，在机器档案 `## 设置` 的 `env` 中定义 `AIWB_TRAE_CN_HOME`、`AIWB_CODEBUDDY_HOME`、`AIWB_WORKBUDDY_HOME`、`AIWB_DOUBAO_WORK_HOME` 指向安装根目录。
- 填写后，`deploy` 预演与执行、`merge`、`backup restore` 和技能 junction 会先核对；不符或无法检测时部署跳过该目标并继续其他目标（CLI 退出码 2），合并与恢复阻止，恢复可 `--force`。`uninstall` 不拦截。
- 支持版本会随工具升级变化，仓库不写死具体值；按本机实际版本和外部备份资料填写，具体版本只存在机器档案。

## 技能 junction 部署

- `deploy` 为已启用、已安装且登记了 `skillsDir` 的工具创建 `skills/<name>` junction，源为 `content/skills/<name>`。
- 技能目录不存在时按计划创建；同名真实目录或指向别处的链接视为冲突，保持原样并在结果中报告。
- `doctor` 会检查技能 junction；目录存在不等于工具能加载，首次部署后仍需新开工具会话实测。

## 无用户级文件入口（skills-only）

- 部分工具只在项目/工作目录读取规则，没有用户级规则文件；即使客户端另有账号级“自定义指令 / 个性化”编辑框，只要没有稳定文件路径，也不计入可部署入口。`entry.strategy: "skills-only"` 表示这类目标：不解析、不写入用户级入口，只参与技能 junction 与项目挂载。
- 工作台给 skills-only 目标在配置根 `.aiwb/profile.md` 写本机引导文件，只含仓库、机器档案、全局工作台三个路径指针；技能先读它，再读全局入口。它不是用户级规则或账号记忆，不进入仓库，卸载时随目标清理。`skillsDir` 支持 `{configRoot}` 占位符，配置根覆盖后技能路径同步。
- 该类目标在部署预演中记为“仅技能”，状态中单列；`merge`、`backup restore` 明确拒绝，`backup create` 记为“无需备份”，`uninstall` 移除技能 junction、本机引导文件与部署记录。引导文件已存在但无部署记录、或与部署记录不一致时，部署按“需人工确认”处理，不覆盖。
- 注意区分“本地记忆文件”和“账号级记忆接口”：WorkBuddy 的 `MEMORY.md` 是本地文件，可用 `memory-block` 注入；豆包工作的账号级 `AGENTS.md` 走 `/alice/generaltask/memory/*` 服务端接口，没有本地文件，不能照搬 WorkBuddy 的注入方式，也默认不纳入工作台的读取、写入、备份与诊断范围。
- 规则通过 `attach` 写入项目根 `AGENTS.md`（或工具认可的同类文件），前提是该工具会加载项目级指令。豆包工作属于这一类：用户级只接技能，规则必须在打开的项目里生效。

## 记忆注入部署

- `memory-block` 目标把构建正文包进 `USER-GLOBAL-RULES` 首尾标记，写入用户记忆文件；标记必须全文件各出现一次且顺序正确，否则阻止写入。
- 区块与文件现有内容共享注入额度。默认上限 4000 字符、目标线 3400 字符、区块预算 600 字符；区块能内联且不超目标线时直接写规则，否则只写指向拆分文件的钩子。
- 超过注入上限时只允许 `placement: "top"` 的钩子继续并提示；改为 `bottom` 会被阻止，避免注入截断时丢失钩子。
- 拆分文件固定 UTF-8 无 BOM 与 LF；入口保留原编码、BOM 与换行。部署先写拆分文件再写入口，失败会同时回滚。
- 记忆目标不支持 `merge` 手工合并；`status` 与 `doctor` 会检查区块、拆分文件的存在与哈希漂移；卸载会移除区块和本工作台生成的拆分文件。
- 真实写入后在新会话问“当前生效的自定义指令有哪些”，能复述规则才算注入成功。

## 证据强度

- `verified`：本机已实测加载或写入成功。
- `documented`：官方文档明确支持，尚未在本机验证加载。
- `unverified`：社区资料或目录存在，但入口文件名/加载行为未确认。
- `unsupported`：明确不接入。

## 实测待办

1. Qoder CN：部署后新开一个会话，确认入口被读取。
2. Trae CN：确认 `user_rules` 新文件被加载；确认用户级 skills 目录是否存在并生效。
3. CodeBuddy：确认 `.mdc` frontmatter 被识别；确认 skills 目录。
4. QwenWork：部署后确认 `awareness/main/AGENTS.md` 被新会话加载。
5. WorkBuddy：先确认部署预演解析到账号目录（或快照失效时的设备根），部署后新会话复述规则，确认 `MEMORY.md` 区块注入生效；再确认项目级 AGENTS.md 在挂载项目中被加载。
6. Claude Code / Codex：安装后按预留路径实测。
7. 技能 junction：首次 `deploy --apply` 后确认各工具能识别 `skills/<name>`；不能识别时记录并依赖入口索引读取。
8. 豆包工作：首次部署后确认 `.user_skills` 下的 `aiwb` junction 被技能列表识别，并确认配置根 `.aiwb/profile.md` 已被技能读取；项目挂载后确认新会话读取项目根 `AGENTS.md`。
9. 版本探测：为已安装工具填写版本要求，分别验证匹配时放行、不符与无法检测时阻止；工具升级后重新核对。

## 实测记录写法

在对应工具行后补充：

```text
日期 | 工具版本 | 测试动作 | 结果 | 证据（截图/日志/文件路径）
```

未实测的项不要改成 `verified`；推断和文档结论分别标注。工具升级后重新跑 `aiwb detect` 与 `doctor`。

## 当前目录观察

2026-10-26 复查：Qoder CN、Trae CN、CodeBuddy CN 的用户级 skills 目录当前不存在；QwenWork CN、WorkBuddy 的 skills 目录存在。目录不存在不等于工具不支持技能，首次接入技能时由部署流程创建并实测。

2026-11-02 复查：Trae CN 已真实部署到 `user_rules`；QwenWork 用户级入口已确认为 `awareness/main/AGENTS.md`；WorkBuddy 用户级不加载 AGENTS.md；Qoder CN 与 CodeBuddy CN 仍未真实部署。

2026-11-03 复查：WorkBuddy 用户级入口改为 `MEMORY.md` 记忆注入，规则超预算时写拆分文件；记忆文件位于账号目录 `user-<uid>-<企业或个人>/MEMORY.md`，按账号快照动态解析，快照缺失、非法或超过 30 天时应用回落设备根；工作台不写设备根，快照无效时部署按需人工阻止并提示先登录。沙箱已验证账号路径的写入、幂等、漂移与卸载，以及快照无效阻止；账号目录真实写入与新会话复述待验证。

2026-11-28 复查：豆包工作（2.38.17）没有用户级**文件**入口，只在“主要工作目录”读取 `AGENTS.md`、`config.toml` 与技能文件；应用内另有账号级「个性化 / 工作任务偏好指令」，即账号级 `AGENTS.md`（`flowMoaMemoryApiService.AgwGetAgentsMd` / `AgwSetAgentsMd`，对应 `POST /alice/generaltask/memory/get_agentsmd` / `/set_agentsmd`，上限 1 万字符，保存做安全审核），作用于该账号下所有工作模式任务。它是服务端账号记忆，不是本地 `MEMORY.md`，工作台不写入，也不能按 WorkBuddy 的本地记忆文件做注入。工作台登记为 `skills-only`，规则走项目挂载，用户级接入 `.user_skills` 技能 junction，并在配置根 `.aiwb/profile.md` 写本机引导文件，供技能定位仓库、机器档案与全局工作台。配置根位于 `%LOCALAPPDATA%\DoubaoWork\User Data\Default\.doubaowork\agent_mode\workspace`，按默认用户目录推导；安装目录不在默认位置时，由机器档案 `env.AIWB_DOUBAO_WORK_HOME` 指向安装根。
