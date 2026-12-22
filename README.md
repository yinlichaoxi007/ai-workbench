# AI 工作台

把跨 AI 工具通用的规则、技能和机器信息维护在一处，再按各工具认可的入口一键分发。

## 功能

工作台提供以下能力：

- 仓库包含真源规则、技能、机器档案模板、目标注册表和入口模板；本机档案只在本地保存，不入库。
- 命令包括 `build`、`detect`、`deploy`、`status`、`doctor`、`merge`、`uninstall`、`log`、`diagnose`，内容维护 `content lint` / `list` / `read` / `save` / `status` / `new-rule` / `new-skill`，备份查看、主动备份、保留清理与恢复 `backup list` / `backup create` / `backup prune` / `backup restore`，以及本机设置 `settings show` / `settings set` / `settings unset`。
- `content save` 默认只预演：按提交正文校验，`--apply` 要求读取时的完整 SHA-256，写前复核、写后校验并重建 `dist/`，失败恢复原文件与构建。编辑范围仅限现有规则和技能的 `SKILL.md`；`new-rule` / `new-skill` 加 `--build` 会在创建后立即重建，失败回滚新文件与索引。
- `content status <rule|skill> <名称> [--scope repo|local] --status active|deprecated` 切换本机内容启用/停用：`content/` 下的内置规则、技能与入口模板受保护，不能停用（`00-index.md` 也不能停用）；`local/` 下的本机规则与技能可停用。停用的技能不再进入入口、不再部署，残留的工作台 junction 会在下次 `deploy --apply` 时移除；停用的本机规则从入口的「本机规则」小节消失。默认预演，`--apply` 需带读取时的哈希。
- `content delete <rule|skill> <名称> --scope local` 删除本机内容：默认预演，`--apply` 需带哈希；原文件或技能目录先移动到 `state/content-trash/` 备份，再校验并重建构建，失败回滚。`content reset <rule|skill|template> <名称> --scope repo` 把内置内容恢复为仓库 `content-defaults/` 中的默认基准（当前内容先备份到 `state/content-backups/`），同样默认预演并重建构建。内置内容不能删除，本机内容不能重置。
- 规则分两类来源：`content/rules/` 是内置规则，随仓库分发并登记 `00-index.md`；`local/rules/` 是本机规则，只在本机生效（`local/` 整目录被 `.gitignore` 忽略），不编号、不登记索引，构建时自动列入入口的「本机规则」小节，与仓库规则冲突时以本机规则为准。`content new-rule <slug> --local` 建本机规则；`content list/read/save/status/delete` 同时支持两类来源，`read/save/status/delete/reset` 可用 `--scope repo|local` 明确来源。同名技能以本机版优先，构建、入口与部署跳过内置版，并在 `content lint`、`deploy` 与 `doctor` 中提醒。
- `deploy` 默认只预演；`--apply` 才写外部入口和全局工作台，写入前备份、临时文件加原子替换、写后校验、失败回滚，并记录到 `state/`。设置了版本要求且核对未通过的工具会被跳过并标记为“版本阻止”，其他目标继续处理。
- `deploy` 同时把 `content/skills/<name>` 与 `local/skills/<name>` 以 junction 接入各已安装工具的技能目录：目录缺失时创建，已指向本仓库技能源时无变化，同名真实目录或指向别处的链接只报告冲突，不覆盖；同名技能以本机版优先，内置版跳过并提醒。已停用或已删除的技能不再创建 junction，上次部署留下的工作台 junction 会在预演中列为“将移除”，确认后删除。
- WorkBuddy 使用 `memory-block`：把规则包进 `USER-GLOBAL-RULES` 首尾标记，写入当前账号的记忆文件 `<配置根>/user-<uid>-<企业或个人>/MEMORY.md`；账号目录从 `<配置根>/storage/skeleton/account-snapshot.json` 动态解析；快照缺失、非法、超过 4096 字节或保存超过 30 天时不再写设备根——解析回落到设备根 `<配置根>/MEMORY.md` 并在预演提示原因（配置根下已有账号目录视为疑似已登出，否则视为未检测到已登录账号），部署按需人工阻止，先登录 WorkBuddy 再部署；确认要固定入口时用 `tools.workbuddy.entryPath` 显式覆盖。区块与现有记忆共享每会话约 4000 字符注入额度；超出目标线时只保留指向 `<配置根>/memory/ai-workbench-global-rules.md` 的钩子，完整规则写入拆分文件。写入保留原文件编码、BOM 与换行（当前目标要求无 BOM、LF），先写拆分文件再写入口，失败同时回滚；超出注入上限时只有置顶钩子继续并给出提醒。部署预演与体检同时列出不含空白字符、文件字节和字数估算，便于和编辑器或工具显示对照；预算判断仍按含空白字符。该目标不支持手工合并，卸载会移除区块与本工作台生成的拆分文件。
- 豆包工作没有用户级文件入口，只在主要工作目录读取 `AGENTS.md`；应用内另有账号级「个性化 / 工作任务偏好指令」（账号级 `AGENTS.md`，走客户端服务端接口，非本地 `MEMORY.md`），属于账号级数据，工作台默认不读不写，也不纳入备份与诊断。工作台按 `skills-only` 接入：技能 junction 装到 `.user_skills`，并在配置根 `.aiwb/profile.md` 写本机引导文件；规则通过项目挂载生效。账号级 `AGENTS.md` 是服务端账号记忆，不是本地 `MEMORY.md`，不能按 WorkBuddy 的本地记忆文件做注入。部署预演按“新建/更新引导文件”列出动作，引导文件已存在但无部署记录或与记录不一致时需人工确认；合并与备份恢复对该目标明确拒绝，卸载移除技能 junction、本机引导文件与部署记录。
- `backup create [--tool <id>]` 主动把当前存在的入口文件备份到 `state/backups/`，只读取入口，不改动工具目录；GUI 备份页提供“立即备份”。
- `backup prune [--tool <id>] [--keep <n>]` 按每工具保留份数清理旧备份，默认只预演，`--apply` 才删除；份数默认取机器档案 `backupRetention`，最近一份始终保留。
- `backup restore` 默认只预演；`--apply` 才恢复，恢复前会再备份当前入口；入口在部署后被修改或版本核对未通过时拒绝，需 `--force` 才覆盖。
- `merge <工具 id>` 为入口生成合并结果：有工作台块时替换块内内容，没有块时追加或新建；默认只预演，`--apply --content-file <路径>` 才写入。只接受块内正文的修改，块外原文改动会被校验拒绝；填写了版本要求且核对未通过时阻止合并。记忆注入目标（`memory-block`）由构建与部署生成区块和拆分文件，不支持手工合并。写入前备份，写后校验块哈希，失败回滚，并在状态中记为手工合并。
- `uninstall [--tool <id>]` 移除入口中的工作台块或工作台创建的文件，并清理指向本仓库的技能 junction；不带 `--tool` 时同时移除全局脚本 junction。默认只预演，`--apply` 才写入，保留用户内容、全局工作台目录与备份。
- `scan` 只读扫描“项目父级”下的 git 仓库与项目清单，区分项目是否为 git 仓库、入口文件是否在 git 索引中、入口是否已写入本机 `.git/info/exclude`；`attach <项目路径>` 向项目入口写入工作台指针块并按需加入 `.git/info/exclude`，默认预演，`--apply` 才写入；`detach` 只移除工作台块，工作台创建且已空的文件才删除。已跟踪文件默认不改：`--mode local` 改为写未跟踪的 `AGENTS.local.md`，或显式 `--mode append` 写入已跟踪的 `AGENTS.md`。已挂载项目改用另一个入口文件需先 `detach` 再 `attach`；`auto` 与 `append` 共用 `AGENTS.md`，可直接切换。`--mode none` 不写任何入口，只在挂载记录里标记“有意不约束”，扫描时显示为有意不约束而不是未挂载；已挂载项目要改为 none 需先 `detach`。
- `settings show` 查看机器档案中的备份保留份数、GUI 端口、环境变量、工具覆盖与自定义工具；`settings set <键>=<值>` / `settings unset <键>` 修改这些设置，默认只预演，`--apply` 才写回。设置中的 `env` 优先于进程环境变量，路径值支持 `${NAME}` 与 `%NAME%` 展开；工具覆盖可停用目标、填写版本要求，或改写配置根、入口路径与技能目录。
- 内置工具覆盖与自定义工具都支持可选的版本要求（`tools.<id>.version`、`customTools.<id>.version`），可写精确版本、比较条件（`<`、`>`、`<=`、`>=`、`<>`）、用 `||` 分隔的多个候选与英文括号；逗号表示同时满足且优先级高于 `||`，留空表示不核对。填写后，部署预演与执行、合并、备份恢复及技能 junction 会先核对检测到的工具版本；不符或无法检测时跳过该工具并说明原因，部署仍继续其他目标，CLI 以退出码 2 提示。
- `customTools.<id>` 登记工作台尚未内置支持的工具，可设显示名称、配置根、入口、写入方式（追加块/独立文件）、格式、技能目录、frontmatter、版本要求与启用状态。自定义工具并入部署、合并、备份、卸载、状态与体检，在部署页可单独选择；即使配置目录不存在，部署也会按填写的入口与技能路径创建父目录后写入。仍有部署记录的自定义工具不能直接删除，需先卸载。
- `log [--limit <n>]` 读取按月保存的操作日志，并附带部署记录与项目挂载记录；默认最近 50 条，可按条数截取。日志只记录动作、目标、结果与备份路径等白名单字段，不保存文件正文、令牌或密钥；预演与无变化不记录。
- `diagnose [--zip]` 把部署状态、构建与入口哈希、体检结果、操作日志和路径清单写入 `state/diagnostics/diagnose-<时间>/`；加 `--zip` 另生成同名压缩包。状态、体检或日志某一段读取失败会记入包内 `issues`，不阻止其余文件生成；目录或压缩包重名时追加序号，不覆盖旧包。诊断包包含本机绝对路径与主机名，但不读取机器档案正文、环境变量值、规则/技能/入口正文或令牌；发送前先打开 `README.md` 复核。
- `gui` 启动只监听 `127.0.0.1` 的本地页面，提供总览、体检、部署与卸载预演/执行、三栏冲突合并、规则与技能的内容编辑、项目扫描与挂载/取消挂载、备份创建/清理/查看/恢复、操作历史、诊断包生成，以及本机设置查看、预演与写回；内容页先校验并预演保存，勾选确认后写入并重建构建，新建规则/技能弹层先预演模板再创建且默认勾选“建到本机目录”，取消勾选才写仓库；内置内容（`content/` 下的规则、技能与入口模板）的停用与删除按钮置灰并悬停说明原因，可编辑并点“重置为默认”，本机内容可停用、可删除，选中项可点“停用/启用”或“删除”（同样先预演、勾选确认后写入）。设置页顶部可用“添加自定义工具”打开弹层登记新工具，部署与合并的目标下拉会同步列出新增工具。各页顶部说明该页作用与执行结果。合并页展示现有入口、工作台内容与可编辑结果，未选择目标工具时“加载预演”禁用，校验通过并勾选确认后才能写入。设置页未修改时“预演修改”和“放弃修改”禁用；内容页未选择文件时编辑与保存按钮禁用；备份列表为空时“清理旧备份”禁用；禁用按钮不显示悬停高亮。项目页按每行“操作”打开弹层，选择方式、预演并确认执行，列表支持手动输入或下拉选择每页数量和分页、表格区域单独滚动。历史页并行读取日志与状态，展示操作记录、部署与项目记录及待处理漂移，只读、无需确认。诊断页刷新只读，勾选确认后才生成诊断目录与 zip，并列出包内文件、大小与打包问题。写操作必须由页面显式发起，部署、合并、内容保存、内容新建、内容停用、内容删除、内容重置、卸载、项目写入、清理、恢复、诊断生成与设置写入还需勾选确认，服务空闲 30 分钟自动退出。体检、部署预演与执行、合并阻止、设置问题、内容校验、历史漂移和诊断异常项在能处理时提供“定位”按钮，跳到对应页面并自动预演、滚动高亮目标；GUI 无法安全处理的冲突路径提供“复制路径”，便于到文件管理器手动确认。启动 `aiwb gui` 或 `launchers\aiwb-gui.cmd` 时会先检查构建产物，过期或缺失时自动重建，构建失败不阻止 GUI 启动并会打印原因。

设计细节见 [docs/design.md](docs/design.md)。

## 快速开始

首次使用可让支持项目指令的 AI 工具打开仓库，说“初始化本机档案”（若工具不会自动读取项目指令，先让它读 `AGENTS.md`）。AI 会按 [docs/onboarding.md](docs/onboarding.md) 先讲解本机档案、写入范围和部署方式，展示初始化与部署待办清单，再做只读盘点、生成候选档案，并按路径、工具启用和版本要求逐项向你确认；你确认后才写入；部署前 AI 会让你选择 CLI 或 GUI，CLI 由 AI 预演并经你确认后执行，GUI 会给出启动与页面确认指导。完整的交互脚本、失败处理和部署后指导见 [docs/onboarding.md](docs/onboarding.md)。也可以直接复制 `machines/_template.md` 为 `machines/<主机名>.md`（该文件不入库）手工填写，然后执行：

```powershell
# 生成入口内容与清单
node src/cli/main.mjs build

# 查看本机各工具入口状态
node src/cli/main.mjs detect

# 只预演，不写任何外部文件
node src/cli/main.mjs deploy --dry-run

# 确认预演结果后执行：写各工具入口、创建全局工作台与技能 junction
node src/cli/main.mjs deploy --apply

# 只安装全局工作台目录与脚本 junction（不碰工具入口）
node scripts/install-global.mjs --apply

# 查看部署状态
node src/cli/main.mjs status

# 查看最近操作历史；只读，--limit 可改条数
node src/cli/main.mjs log --limit 20

# 生成诊断目录与 zip；只写本机 state/diagnostics
node src/cli/main.mjs diagnose
node src/cli/main.mjs diagnose --zip

# 主动备份当前入口（只写本地 state/backups，不改工具目录）
node src/cli/main.mjs backup create

# 查看备份；清理与恢复默认只预演，确认后加 --apply
node src/cli/main.mjs backup list
node src/cli/main.mjs backup prune --keep 10
node src/cli/main.mjs backup restore <工具 id> <时间戳>

# 冲突合并预演；按 --json 输出中的 suggested 编辑块内正文
node src/cli/main.mjs merge <工具 id>

# 合并写入：--content-file 指向完整的合并结果，确认后再加 --apply
node src/cli/main.mjs merge <工具 id> --apply --content-file <合并结果路径>

# 卸载预演；--tool 只处理一个工具，确认后加 --apply
node src/cli/main.mjs uninstall --tool <工具 id>

# 扫描项目仓库；挂载/取消挂载默认只预演，确认后加 --apply
node src/cli/main.mjs scan
node src/cli/main.mjs attach <项目路径> --mode auto
node src/cli/main.mjs detach <项目路径>

# 查看本机设置；修改默认只预演，确认后加 --apply
node src/cli/main.mjs settings show
node src/cli/main.mjs settings set backupRetention=10 guiPort=0

# 登记尚未内置的工具；必填 name、configRoot、entryPath，其余字段可省略
node src/cli/main.mjs settings set customTools.<工具 id>.name=<显示名称> customTools.<工具 id>.configRoot=<配置目录> customTools.<工具 id>.entryPath=<入口文件>

# 检查动作注册表与基础环境
node src/cli/main.mjs doctor --parity

# 打开本地 GUI（总览、部署、合并、项目、内容、设置、备份、历史、诊断）
node src/cli/main.mjs gui --open

# 校验、读取和保存内容；保存默认只预演，--apply 才写入并重建构建
node src/cli/main.mjs content lint
node src/cli/main.mjs content list
node src/cli/main.mjs content read rule <规则名称>
node src/cli/main.mjs content save rule <规则名称> --content-file <正文文件路径>
node src/cli/main.mjs content save rule <规则名称> --content-file <正文文件路径> --expected-hash <读取时的哈希> --apply

# 新建内容并立即重建构建
node src/cli/main.mjs content new-rule <slug> --title "标题" --build
node src/cli/main.mjs content new-skill <name> --description "触发场景" --build
```

也可以使用启动器：

```powershell
launchers\aiwb.cmd build
launchers\aiwb.cmd deploy --dry-run

# 启动 GUI；构建产物过期或缺失时会先自动重建
launchers\aiwb-gui.cmd
```

## 目录

| 目录 | 用途 | 是否入库 |
|---|---|---|
| `content/` | 通用规则、技能、入口模板、可部署脚本 | 是 |
| `machines/` | 机器档案模板；本机档案 `machines/<主机名>.md` 不入库 | 模板是，本机档案否 |
| `adapters/` | 各工具入口路径与支持状态 | 是 |
| `src/core/` | CLI 与 GUI 共用的业务核心 | 是 |
| `src/cli/` | 命令行入口 | 是 |
| `src/gui/` | 本地 Web GUI：服务端与静态页面 | 是 |
| `launchers/` | Windows 启动器 | 是 |
| `scripts/` | 本仓库自身的维护、部署、校验、打包脚本，不部署 | 是 |
| `tests/` | 单元、集成、对等性测试 | 是 |
| `docs/` | 设计、支持矩阵、维护、迁移、首次初始化引导 | 是 |
| `content-defaults/` | 内置规则、技能与入口模板的默认基准（供重置使用，不参与构建与校验） | 是 |
| `local/` | 本地开发维护产生的文档、脚本与草稿；`local/rules`、`local/skills` 为本机非内置内容 | 否 |
| `dist/` | 构建产物 | 否 |
| `state/` | 部署状态、写前备份、日志、诊断包、并发锁 | 否 |

## 资料分层

资料和脚本按“可复用 vs 一次性、随代码走 vs 只给当事人”分层存放，完整规则见 [content/rules/04-storage.md](content/rules/04-storage.md)。

- 本仓库：可部署内容放 `content/`，自身维护脚本放 `scripts/`；本机草稿放 `local`，一次性产物放 `_tmp`，两者均忽略。
- 全局工作台：`todo`（跨会话待办）、`scripts`（跨项目脚本）、`notes`（长期问题库）、`_tmp`（临时区）；具体路径见机器档案的“全局工作台”。
- 代码项目：共享文档与脚本进 `docs`、`scripts`、`tools`；当事人资料进 `local`；临时内容进 `_tmp`。项目不建 TODO 文档。
- 部署：各 AI 工具根只写入口和技能 junction；`content/scripts/` 以 junction 安装到 `<全局工作台>/scripts/ai-workbench`；规则、技能和脚本都不复制到工具根。

## 安全边界

- 只改 `content/`、`machines/`、`adapters/` 和工具代码；不接管各 AI 工具独有规则、技能、插件和人设。WorkBuddy 用户记忆只写入带 `USER-GLOBAL-RULES` 标记的区块，区块外记忆保持原样。
- 部署只追加带标记的块、写独立文件或写记忆标记区块；写前备份到 `state/backups/`，原子替换并做写后校验，失败用备份恢复；块被手改、标记重复或已有非工作台文件时只报告，不覆盖。记忆注入会先写拆分文件再写入口，失败同时回滚，并按原始编码、BOM、换行与字符数复核。
- `backup create` 只读取当前入口并写本地 `state/backups/`，不改外部文件，也不写部署记录。
- `backup prune` 默认只预演；`--apply` 只删除 `state/backups/` 中超出保留份数的旧备份，保留份数取 `--keep` 或机器档案 `backupRetention`，每工具最近一份始终保留。
- `backup restore` 恢复前再备份当前入口；入口在部署后被修改或缺少部署记录时阻止，`--force` 才覆盖。
- `uninstall` 只删除带工作台标记的块、工作台创建且未改动的入口文件、本工作台生成的拆分文件和指向本仓库的 junction；入口或拆分文件改动后，或缺少部署记录时阻止，`--force` 才移除块并保留文件。卸载前备份入口与拆分文件，保留全局工作台目录、用户技能与 `state/backups/`。
- `merge` 只允许改工作台块内的正文，校验工作台块标记、前缀与后缀；块外改动、标记损坏或编码不可读时阻止写入。写前备份，写后校验字节与块哈希，失败回滚；状态记为 `manual-merge`，后续部署不会覆盖手工结果。GUI 不读取任意文件，合并内容由页面编辑器提交。
- `attach` / `detach` 只改选中的项目根入口：默认写 `AGENTS.md`，未跟踪时加入 `.git/info/exclude`；已跟踪文件默认阻止：`--mode local` 改为写 `AGENTS.local.md`（该文件也须未跟踪），`--mode append` 才向已跟踪文件写入，`--mode none` 不写入口、只登记“有意不约束”。已挂载项目改用另一个入口文件（`AGENTS.md` 与 `AGENTS.local.md` 之间）时阻止，需先 `detach` 再 `attach`；`auto` 与 `append` 共用 `AGENTS.md`，可直接切换。修改前备份到 `state/project-backups/`，与工具入口备份分开；没有记录或块被手改时 `detach` 阻止，`--force` 只移除块、不删除文件。
- `deploy --apply` 同时负责全局工作台目录、脚本 junction 与各工具技能 junction；全局工作台冲突时整体不写，技能同名路径冲突时保留原内容。写入期间用 `state/locks/deploy.lock` 阻止并发部署。
- `settings` 只写本机机器档案，不改各工具目录、部署状态或备份；修改前备份到 `state/settings-backups/`，校验预演文件哈希、写后字节与解析结果，失败回滚。路径覆盖引用未定义环境变量时只报告并阻止写入。自定义工具定义同样只存在本机档案；仍有部署记录时阻止删除，避免入口失去管理。版本要求留空表示不核对；填写后若检测不到版本或版本不符，部署会跳过该目标、合并与恢复会阻止（恢复可用 `--force` 覆盖），卸载不受影响。
- 版本要求格式：无运算符为精确匹配（忽略大小写与 `v` 前缀）；比较条件支持 `<`、`>`、`<=`、`>=`、`<>`。逗号表示同时满足，优先级高于 `||`；`||` 表示任一满足；英文括号可改变优先级并支持嵌套。示例：`>=3.3,<4`、`3.4.13||3.5.0`、`>=3.3,(<4||3.4.13)`。比较条件按数字分段比较，缺段补 0，可带 `-预发布` 与 `+构建信息`；检测值无法按数字解析时按无法核对处理。单次最多 20 个条件、括号最多 20 层；非法版本要求会列入设置问题并阻止写入。内置工具按 `adapters/targets.json` 的 `versionProbe` 读取安装清单或应用状态，自定义工具在配置目录内通用探测；检测结果只用于核对，不写回工具目录。安装目录不在标准位置时，在机器档案 `## 设置` 的 `env` 中定义 `AIWB_TRAE_CN_HOME`、`AIWB_CODEBUDDY_HOME`、`AIWB_WORKBUDDY_HOME` 指向安装根目录。
- GUI 只监听 `127.0.0.1` 并带启动令牌；页面不加载外部资源，不提供任意 shell；`build` 仅允许 `--check`；内容页只读写现有 `content/rules`、`local/rules` 下的规则文件与两类来源技能的 `SKILL.md`，保存必须提交读取时的哈希并在页面勾选确认，服务端拒绝 `contentFile`；项目挂载只接受机器档案允许范围内的绝对路径，设置页只接受已知设置项，写入动作必须带界面确认。历史页只读，服务端拒绝 `apply`/`dryRun` 并校验 `limit`；操作日志只写白名单字段，不保存文件正文、令牌或密钥。诊断包只写 `state/diagnostics/`，服务端只接受 `zip: true` 且要求页面确认；包内不含机器档案正文、环境变量值、内容正文或令牌，但包含本机路径与主机名，发送前需自行复核。
- 脚本不进各 AI 工具根；全局调用走 `<全局工作台>/scripts/ai-workbench`，本机专用脚本放其同级目录。
- `content/` 不写本机绝对路径；机器差异一律放 `machines/<主机名>.md`，该文件只在本地保存，禁止提交。
- 仓库不保存密钥、令牌、账号凭据。
- 不自动提交 git。提交说明使用中文，并按变更单元合并提交。

## 维护入口

- 修改通用规则：`content new-rule <slug>` 或直接改 `content/rules/` → `content lint` → `build` → `deploy --dry-run` → `deploy --apply` → `doctor`。
- 修改本机规则：`content new-rule <slug> --local` 或直接改 `local/rules/` → `content lint` → `build` → `deploy --dry-run` → `deploy --apply`；本机规则不进仓库、不登记索引，入口的「本机规则」小节会自动更新，与仓库规则冲突时以本机规则为准。
- 本机内容转仓库：`content promote <rule|skill> <名称>` 先预演，检查目标编号/索引、脱敏命中、七类人工确认盲区和将删除的本地副本；逐项确认后加 `--apply --confirm-manual`，只在零阻断时执行，失败回滚。脱敏只报告、不自动改写，命中后先改本机内容。迁移进 `content/` 后即成为内置内容（不能停用/删除）；需要支持重置时同步更新 `content-defaults/` 基准。
- 编辑与重置内容：GUI 内容页选择文件后修改，先“校验并预演保存”，勾选确认后写入并自动重建构建；内置内容可点“重置为默认”，本机内容可“删除”，两者都会先预演、备份并确认后执行。CLI 走 `content read` → `content save` 预演 → 带 `--expected-hash` 的 `--apply`；删除用 `content delete <rule|skill> <名称> --scope local`，重置用 `content reset <rule|skill|template> <名称> --scope repo`。不支持改名；入口模板只编辑或重置。
- 回滚入口：`backup list` 找到时间戳 → `backup restore <工具 id> <时间戳>` 预演 → 确认后加 `--apply`。
- 手改入口冲突：`merge <工具 id>` 预演 → 在结果中只编辑工作台块正文 → 用 `--apply --content-file` 或 GUI 合并页写入；块外内容改不了，需要保留的规则不要删。
- 卸载工作台：`uninstall [--tool <id>]` 预演 → 确认后加 `--apply`；入口有手改或无部署记录时先核对，再加 `--force`。
- 项目挂载：`scan` 查看状态 → `attach <项目路径>` 预演 → 确认后加 `--apply`；取消时 `detach <项目路径>` 预演 → 确认后加 `--apply`，无记录或手改块需先核对再加 `--force`。
- 修改本机路径或项目清单：改 `machines/<主机名>.md`（不入库）→ 同上。
- 修改本机设置：`settings show` 查看 → `settings set <键>=<值>` 预演 → 确认后加 `--apply`；`settings unset <键>` 删除覆盖。GUI 设置页走同一流程，内容越界或路径变量未定义时阻止写入。工具版本要求用 `tools.<工具 id>.version=<版本表达式>` 填写，支持精确值、比较范围、`||` 多候选和英文括号；留空或 `unset` 表示不核对。
- 接入未内置的工具：在 GUI 设置页顶部点“添加自定义工具”，在弹层中填写并加入列表，再预演、确认写入；或 `settings set customTools.<id>.<字段>=<值>` 预演 → 确认写入。之后在部署页单独预演并部署。字段与校验见 [docs/maintenance.md](docs/maintenance.md#本机设置)；版本要求可留空，填写后部署、合并与恢复会先核对。
- 新增工具：要成为仓库级默认支持时改 `adapters/targets.json`，并在 `src/core/targets/` 补该工具的特有行为；只在本机使用则登记为自定义工具。
- 新增技能：`content new-skill <name> --description "触发场景"`，再补正文；也可在 GUI 内容页点“新建技能”先预演再创建。`content/skills/` 为内置技能，`local/skills/` 为本机技能；`build` 会自动生成技能索引，`deploy --apply` 会创建或复用各工具的技能 junction。
- 新增可部署脚本：放 `content/scripts/`（零依赖 Node 脚本）→ `node scripts/install-global.mjs` 预演 → 需要时 `--apply`。本仓库自身脚本仍放 `scripts/`，不部署。
- 排障取现场：先 `status`、`doctor`、`log`，需要把结果发给他人时用 `diagnose --zip` 或在 GUI 诊断页勾选确认生成；诊断包包含本机路径与主机名，发送前先打开 `README.md` 复核。
- 日常操作也可用 `node src/cli/main.mjs gui --open`：总览与体检只读，历史页只读，诊断页刷新只读，部署、合并、内容保存、诊断生成、恢复和设置默认先预演，执行前需在界面勾选确认。
- 基础内容：`content/` 下全部为内置内容（`content/rules`、`content/skills`、`content/templates`）；`local/rules` 与 `local/skills` 为本机非内置内容。内置内容受保护、不能停用或删除，可编辑，可通过 `content reset` 恢复为 `content-defaults/` 中的默认基准；本机内容可停用、可删除。同名技能以本机版优先、内置版跳过，相关命令与体检会提醒。`aiwb` 与 `work-summary` 是必需的内置技能，`content lint` 要求它们存在且标记 `builtin: true`。
