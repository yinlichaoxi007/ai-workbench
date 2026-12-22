# 日常维护

## 常用命令

```powershell
node src/cli/main.mjs build
node src/cli/main.mjs build --check
node src/cli/main.mjs detect
node src/cli/main.mjs deploy --dry-run
node src/cli/main.mjs deploy --apply
node src/cli/main.mjs uninstall --tool <工具 id>
node src/cli/main.mjs uninstall --tool <工具 id> --apply
node src/cli/main.mjs uninstall
node src/cli/main.mjs backup create
node src/cli/main.mjs backup create --tool <工具 id>
node src/cli/main.mjs backup list
node src/cli/main.mjs backup prune
node src/cli/main.mjs backup prune --keep 5 --apply
node src/cli/main.mjs backup restore <工具 id> <时间戳>
node src/cli/main.mjs settings show
node src/cli/main.mjs settings set backupRetention=10 guiPort=0
node src/cli/main.mjs settings unset env.<变量名>
node src/cli/main.mjs status
node src/cli/main.mjs log --limit 20
node src/cli/main.mjs diagnose --zip
node src/cli/main.mjs doctor
node src/cli/main.mjs doctor --parity
node src/cli/main.mjs content lint
node src/cli/main.mjs content list
node src/cli/main.mjs content read rule <规则名称>
node src/cli/main.mjs content save rule <规则名称> --content-file <正文文件路径>
node src/cli/main.mjs content save rule <规则名称> --content-file <正文文件路径> --expected-hash <读取时的哈希> --apply
# 停用/启用本机内容（默认预演，--apply 需带读取时的哈希；内置内容不能停用）
node src/cli/main.mjs content status skill <本机技能名称> --scope local --status deprecated
node src/cli/main.mjs content status skill <本机技能名称> --scope local --status deprecated --expected-hash <读取时的哈希> --apply
# 删除本机内容（默认预演，--apply 需带读取时的哈希；先备份到 state/content-trash/ 并重建构建）
node src/cli/main.mjs content delete rule <本机规则名称> --scope local --expected-hash <读取时的哈希> --apply
# 把内置内容重置为 content-defaults/ 默认基准（默认预演；当前内容先备份到 state/content-backups/）
node src/cli/main.mjs content reset rule <内置规则名称> --scope repo --expected-hash <读取时的哈希> --apply
node src/cli/main.mjs content new-rule <slug> --title "标题" --build
node src/cli/main.mjs content new-skill <name> --description "触发场景" --build
node src/cli/main.mjs gui --open
node src/cli/main.mjs gui --port 4599 --json
node scripts/install-global.mjs
node scripts/install-global.mjs --apply
```

也可以使用 `launchers\aiwb.cmd <命令>`。

## 首次初始化（新机器）

1. 优先让支持项目指令的 AI 工具打开仓库并说明“初始化本机档案”，按 `AGENTS.md` 的“首次初始化（新机器）”和 `docs/onboarding.md` 执行：AI 先讲解本机档案、写入范围与部署方式，展示初始化/部署待办清单，再只读盘点 → 生成候选档案 → 逐项确认 → 写入 → 校验 → 选择部署方式（CLI/GUI） → 复核部署预演 → 首次部署 → 验收与后续指导。首次初始化时 `aiwb` 技能尚未部署，不要等它自动触发。
2. AI 能探测的项（主机名、已安装工具、版本、入口存在性）自动填候选并注明依据；版本值按注册表直接读取，写入后再用 `detect` 复核。生成时替换模板中的 `REPLACE_ME`、删除示例项目行；项目父级、全局工作台、资料目录和工具启用取舍由用户确认。版本要求默认留空，不照抄其他机器。
3. 确认后创建 `machines/<主机名>.md`（不入库），运行 `settings show --json` 检查 `available`、`writable` 与 `issues`，再运行 `build`、`detect --json`。
4. 部署前先让用户选择 CLI 或 GUI，不默认直接走 CLI：CLI 由 AI 运行 `node src/cli/main.mjs deploy --dry-run`（也可用 `launchers\aiwb.cmd deploy --dry-run`），用户看过预演并明确确认后才执行 `deploy --apply`；GUI 由用户运行 `node src/cli/main.mjs gui --open`（或 `launchers\aiwb-gui.cmd`），在“部署”页选择目标、预演、核对后勾选确认并点“执行部署”，AI 不代替点击。随后运行 `status`、`doctor`，并用各工具新会话抽检入口加载，再按 `docs/onboarding.md` 给出维护、回滚、设置和项目挂载指导。CLI 与 GUI 都可直接用 Node 命令或对应启动器，按用户习惯选择。
5. 手工方式：复制 `machines/_template.md` 为 `machines/<主机名>.md`，至少填写“项目父级”和“全局工作台”，再按上面的校验与部署步骤执行。
6. 完整的开场讲解、待办清单、分组确认、失败处理和部署后指导见 `docs/onboarding.md`；`AGENTS.md` 只保留硬约束和阅读入口。

## 新增或修改规则

规则分两类来源，判定标准是**是否所有机器都适用**：

| 来源 | 位置 | 是否进仓库 | 适用 |
|---|---|---|---|
| 仓库规则 | `content/rules/<编号>-<名称>.md` | 是，随仓库分发 | 跨机器通用的约定 |
| 本机规则 | `local/rules/<名称>.md` | 否，`local/` 整目录被 `.gitignore` 忽略 | 只在本机生效的补充约定（本机环境、特定项目、临时口径） |

1. 新增仓库规则运行 `content new-rule <slug> --title "标题"`：自动取下一个两位编号，并在 `00-index.md` 的阅读顺序和文件职责表登记。
2. 新增本机规则运行 `content new-rule <slug> --title "标题" --local`：写到 `local/rules/`，不编号、不登记索引，构建时自动列入入口的「本机规则」小节；与仓库规则冲突时以本机规则为准。GUI 内容页新建时默认勾选“建到本机目录”，取消勾选才建仓库规则或技能。
3. 也可以手工新建 `content/rules/<编号>-<短横线名称>.md`，但要同时补 `00-index.md`，否则 `content lint` 会报错；本机规则手工放 `local/rules/<小写短横线名称>.md` 即可，文件名不要带两位编号，也不要叫 `00-index.md`。
4. 修改规则只改对应来源目录下的正文，不要改各 AI 工具目录中的入口副本；本机规则允许写盘符路径，仓库规则不允许。
5. 只有“每次都必须遵守”的条目才同步到 `content/templates/entry-essentials.md`；入口不放规则全文。
6. 运行 `content lint`，确认命名、编号、索引和路径合规。
7. 运行 `build`，检查 `dist/ENTRY.md` 的索引、最小铁律与本机规则小节。
8. 运行 `deploy --dry-run`，确认将影响的工具和动作；有 `manual` 时先处理原因。
9. 运行 `deploy --apply`；写入前自动备份，失败会回滚当前文件并停止后续目标。
10. 部署完运行 `status` 与 `doctor`，再用各工具新会话抽检。

## 新增或修改技能

技能分两类来源，判定标准是**业务场景是否通用**，不是技能正文里有没有本机路径：

| 来源 | 位置 | 是否进仓库 | 适用 |
|---|---|---|---|
| 仓库技能 | `content/skills/<name>/` | 是，随仓库分发 | 其他用户也用得上的通用技能（内置） |
| 本机技能 | `local/skills/<name>/` | 否，`local/` 整目录被 `.gitignore` 忽略 | 只对本机有意义（院内系统、本机环境），非内置 |

进仓库要慎重：不确定其他用户是否也用得上时，先放本机，用顺了再用 `content promote` 迁移。

1. 新增运行 `content new-skill <name> --description "触发场景"`；本机技能加 `--local`。GUI 新建技能默认勾选“建到本机目录”，取消勾选才写 `content/skills/`。名称只能用小写字母、数字和短横线。
2. 每个技能一个目录加 `SKILL.md`，可带 `scripts/`、`references/` 等资源；两类来源目录结构完全一致。
3. `SKILL.md` 的 frontmatter 必须有 `name` 和 `description`，且 `name` 与目录名一致；`description` 写清什么时候使用。
4. 两类技能都不要写本机盘符绝对路径；需要本机地址、路径时从机器档案取。仓库技能违反会被 `content lint` 拒绝，本机技能只提醒。
5. 运行 `content lint`；`build` 会自动扫描两类目录，入口技能索引里会标注「本机专用，不进仓库」，不需要手工登记。
6. `deploy --apply` 会把两类技能都以 junction 接入各已安装工具的技能目录；目录不存在时创建，已接入时无变化。同名真实目录或指向别处的链接只报告冲突，不覆盖；先处理冲突再继续。技能在两类来源之间迁移后，指向旧位置的链接会被识别为失效并自动重建，指向工作台之外的失效链接仍然报冲突。
7. `content/` 下的规则、技能与入口模板整体为内置内容，受保护：不能停用、不能删除，可编辑，可用 `content reset` 恢复为 `content-defaults/` 中的默认基准。`aiwb` 与 `work-summary` 是必需的内置技能，不能删除，也不能取消 `builtin: true`；需要调整时修改文件，再重新 lint、build、deploy。
8. 同名技能以本机版为优先：构建、入口与部署都使用 `local/skills/<name>/`，内置版跳过，并在 `content lint`、`deploy` 预演/执行与 `doctor` 中提醒。需要消除提醒时重命名或删除本机版即可。

## 本机内容迁移到仓库

本机规则或技能确认“其他机器也用得上”后，用 `content promote` 迁移，不要手工复制后两处各留一份。

1. 预演：`aiwb content promote <rule|skill> <名称>` 只读。输出目标位置、规则将占用的编号与 `00-index.md` 登记动作、技能整目录文件数、脱敏命中（类型 + 行号 + 列号）、人工确认清单、将删除的本地副本。
2. 看脱敏结果。阻断项必须先改 `local/rules` 或 `local/skills` 里的正文，改完重新预演；只提醒项（IP、疑似 UUID）确认无风险后可继续。
3. 逐项完成“人工确认盲区”，确认全部无涉密后执行：`aiwb content promote <rule|skill> <名称> --apply --confirm-manual`。缺少 `--confirm-manual` 时只返回待确认状态、不写文件，并以退出码 2 提醒。写入还要求脱敏零阻断、目标不存在、内容处于启用状态；写入后自动校验并重建构建，任何一步失败会回滚仓库文件、索引和本地副本。
4. 迁移成功会删除本地副本：规则删除 `local/rules/<名称>.md`，技能删除 `local/skills/<名称>/`。技能还有部署链接指向旧位置，随后运行 `deploy --dry-run` → `deploy --apply`，失效链接会被识别并重建。迁移进 `content/` 后内容成为内置内容（不能停用/删除）；如需支持重置，同步更新 `content-defaults/` 基准。
5. 再运行 `content lint`、`build --check`、`doctor` 确认状态；同名技能以本机版优先，`doctor` 与部署预演会提醒被覆盖的内置技能。`content-defaults/` 保存内置内容的默认基准，供重置回到初始版本，不参与构建与内容列表；确认某次内置改动成为新默认后，手动把对应文件同步进去。

命令目前只提供 CLI；GUI 内容页不开放迁移入口，避免在页面上绕过脱敏审计。

### 人工确认盲区

自动审计只能识别固定格式，以下七类必须逐项人工确认，预演会以 `[ ]` 清单列出；有二进制附件时额外列出实际文件路径。全部确认无涉密后才加 `--confirm-manual`：

1. **客户与项目**：客户名称、项目代号、合同/投标/报价、未公开的进度或数据。
2. **内部系统与网络**：内部系统名、内网域名、非本机主机名、拓扑、端口用途。
3. **他人个人信息**：同事姓名、工号、手机号、邮箱、聊天记录、照片。
4. **图片与截图**：图片、截图、录屏中的文字、界面、水印和人员信息。
5. **二进制附件**：docx/pdf/xlsx/zip/图片等已跳过扫描，需逐个打开确认。
6. **未识别凭据**：未匹配规则的口令、Cookie、会话、二维码、配置片段。
7. **业务数据与代码**：真实业务数据、数据库连接、内部接口、硬编码 AppID/租户 ID。

### 脱敏检查范围

`promote` 会扫描规则文件或技能目录内的文本文件（含二进制文件时跳过并列入人工确认清单），以下为阻断项，命中即不能 `--apply`：

- 盘符绝对路径、UNC 网络路径
- 邮箱地址、中国大陆手机号
- 主机名（取当前机器档案的 `host`）、当前系统用户名
- `api_key`、`token`、`password` 等赋值，常见令牌格式和私钥块

IP 地址、疑似 UUID/账号 ID 只提醒，不阻断。邮件、手机号、令牌只显示脱敏后的片段。工具**不会自动改写正文**：路径改成机器档案引用、内部系统名和账号泛化、凭据删除，都需要人工判断，避免自动替换把语义改坏。

`content-defaults/` 保存内置规则、技能与入口模板的默认快照，供 `content reset` 和 GUI“重置为默认”使用。迁移进 `content/` 的内容即成为内置内容；如需支持重置，手动把对应文件同步到 `content-defaults/rules/`、`content-defaults/skills/<名称>/SKILL.md` 或 `content-defaults/templates/`。`content-promote` 不会自动写入默认基准。

## 编辑现有内容

1. 列出可编辑项：`content list` 显示规则与技能的名称、标题、文件、来源（内置/本机）、索引、覆盖关系与内置标记；`content read <rule|skill> <名称> [--scope repo|local]` 读取正文与文件哈希。规则名称带两位编号时命中 `content/rules`，不带编号时命中 `local/rules`；技能默认本机优先，可用 `--scope` 指定。
2. 修改后用 `content save <rule|skill> <名称> --content-file <路径>` 预演：只按提交正文运行内容校验，不写文件。
3. 预演通过后，带 `--expected-hash <读取时的哈希>` 与 `--apply` 写入。服务端会复核文件未被其他程序改动，写后再次校验并重建 `dist/`；任一步失败恢复原文件与构建。
4. 内置内容（`content/` 下的规则、技能与入口模板）可编辑但不可停用、不可删除；修改后如需回退，用 `content reset <rule|skill|template> <名称> --scope repo` 恢复为 `content-defaults/` 中的默认基准，原内容会先备份到 `state/content-backups/`。本机内容（`local/rules`、`local/skills`）可用 `content delete <rule|skill> <名称> --scope local` 删除，先备份到 `state/content-trash/` 并重建构建。不支持改名或编辑机器档案；来源迁移用 `content promote`。
5. GUI 内容页提供同一流程：选择文件 → 编辑 → “校验并预演保存” → 勾选确认 → “保存内容”。保存成功后自动重建构建并刷新列表，无需再手工运行 `build`。内置项提供“重置为默认”，本机项提供“删除”，均先预演、勾选确认后写入；内置项的停用与删除按钮置灰，悬停提示原因。

## 启用与停用内容

- 状态写在文件 frontmatter 的 `status` 字段：`active` 正常生效，`deprecated` 停用；没有该字段视为 `active`。只有 `content status <rule|skill> <名称> [--scope repo|local] --status active|deprecated` 修改状态，`content save` 不负责状态；内置内容不能停用。
- 默认只预演，`--apply` 需带 `content read` 返回的完整哈希；文件在读取后变化会拒绝写入。状态与当前一致且索引无需调整时直接返回 `unchanged`。
- 只有本机（`local/`）规则与技能可以停用。技能停用后不再进入入口的技能索引，也不再创建 junction；上次部署留下的工作台 junction 会在 `deploy` 预演中列为“将移除”，确认后删除。用户自建目录与指向别处的链接不动。
- `00-index.md` 自身不能停用，内置规则与内置技能（含 `aiwb`、`work-summary`）不能停用；停用状态写入本机文件后，`content lint` 会阻止。
- 停用不会删除文件，正文与历史保留，随时可以重新启用；`content list`、`content read` 与 GUI 列表会标出“已停用”。
- GUI 内容页选中本机规则或技能后有“停用/启用”按钮：先预演状态变更，勾选确认后写入并重建构建；有未保存的正文修改时先保存或放弃。

## 资料与脚本存放

1. 按 `content/rules/04-storage.md` 判断资料层级和是否入库。
2. 本仓库自身的维护、部署、校验、打包脚本放 `scripts/`，不部署；一次性脚本和产物放 `_tmp/`，不放仓库根目录。
3. 要部署到全局工作台的通用脚本放 `content/scripts/`，由 `deploy --apply` 或 `node scripts/install-global.mjs --apply` 安装为 `<全局工作台>/scripts/ai-workbench` junction；junction 实时链接仓库，不要在里面新建本机专用脚本。
4. 技能自带脚本放 `content/skills/<技能名>/scripts/`，随技能目录部署。
5. 全局工作台与项目 `local/`、`_tmp/` 不在仓库内；`_tmp/` 清理前确认，放入回收站。

## 修改机器路径或项目清单

1. 只改 `machines/<主机名>.md`；该文件含本机隐私信息，已被 gitignore，不要提交。
2. 重新 `build` 与 `deploy --dry-run`；改“全局工作台”后再运行 `deploy --apply` 重建目录与脚本 junction。
3. 如果项目清单新增了仓库，补全技术栈和构建/测试命令，避免写“待补”后忘记。

## 新增或修改工具入口

1. 改 `adapters/targets.json`：路径、格式、写入策略、启用状态、证据状态。工具没有用户级文件入口时用 `entry.strategy: "skills-only"`，不写 `entry.path`，但必须登记 `skillsDir`；部署会在配置根 `.aiwb/profile.md` 写本机引导文件，规则走项目挂载，不要往工具配置根伪造 `AGENTS.md`。
2. 只有出现该工具特有的读写行为时，才在 `src/core/targets/<tool>.mjs` 增加适配代码；通用逻辑不硬编码工具路径。
3. 更新 `adapters/README.md` 与 `docs/adapters.md`。
4. 先 `detect`，再 `deploy --dry-run`；写入能力和实测记录完成前，状态不要标成 `verified`。
5. 运行 `node --test --test-concurrency=1 "tests/**/*.test.mjs" "tests/*.test.mjs"` 和 `doctor --parity`。

## 冲突与漂移

- `manual`：入口文件不是 UTF-8、块标记损坏、块被手工修改、已有同名非工作台文件，或缺少状态记录且内容不一致。不要强行覆盖，先看 `deploy --dry-run` 的原因列。
- `drift`：入口块哈希与状态记录不一致。优先确认是谁改的；确认要覆盖后，用 `backup list` 找到部署前备份，`backup restore <工具 id> <时间戳>` 预演，确认后加 `--apply` 恢复，再重新部署。`deploy --apply` 不会直接覆盖手改块。
- `stale`：源内容已更新但入口还是旧版本。重新部署即可。
- `missing`：状态记录存在但入口文件不在；确认是否被工具升级或用户删除。
- `missing-split` / `drift-split`：记忆注入目标的拆分文件不存在或哈希与部署记录不一致。先确认是否手工移动或改写了拆分文件；恢复入口备份不会补回拆分文件，需要重新 `deploy --apply`。
- `unmanaged`：工具目录已有文件但没有工作台块；部署只会追加，不会改写原内容。
- 技能 junction 冲突：同名路径是真实目录（可能是用户自建技能）或链接指向别处。部署保持原样，先确认归属；不要手工删除或替换用户技能。

## 部署执行与回滚

1. 先 `deploy --dry-run`，重点看 `manual`、全局工作台冲突与技能 junction 冲突；全局工作台冲突时 `--apply` 整体不写，技能冲突只保留原样并跳过该项。
2. `deploy --apply` 会先校验全局工作台，再逐目标写入；每个入口写入前备份到 `state/backups/<工具>/<时间戳>/`，并写 `manifest.json`。
3. 写入使用临时文件加原子替换，写后校验文件字节与块哈希；校验失败立即恢复备份并停止后续目标，已成功的写入和状态记录保留。WorkBuddy 记忆注入先写拆分文件、再写入口，任一步失败同时回滚两边；入口保持原 BOM 与换行，拆分文件固定 UTF-8 无 BOM + LF。WorkBuddy 的入口按账号快照动态解析到 `user-<uid>-<企业或个人>/MEMORY.md`；预演会显示解析结果，快照缺失、非法或超过 30 天时解析回落到设备根 `MEMORY.md` 并提示原因，但工作台不会写入设备根，该目标按需人工阻止（配置根下已有账号目录视为疑似已登出，否则视为未检测到已登录账号），先启动 WorkBuddy 登录后再部署。
4. 入口写入完成后，按计划创建技能目录与 junction；同名路径是真实目录或指向别处时不覆盖，按输出清单人工处理。技能写入失败时命令返回非零，但已完成的入口写入保留。
5. 写入期间持有 `state/locks/deploy.lock`；异常退出留下的锁超过 30 分钟可按陈旧锁处理。确认没有部署进程时，也可手工删除该锁文件。
6. 全局工作台存在冲突、入口编码不可读、块被手改、同名非工作台文件时，不写入，按输出清单人工处理。
7. 需要回滚时用 `backup list [--tool <id>]` 找到备份时间戳；`backup restore <工具 id> <时间戳>` 默认预演，确认后加 `--apply`。恢复前会先把当前入口备份一份；入口在部署后被修改、缺少部署记录或版本核对未通过时阻止，确认覆盖才加 `--force`。
8. 恢复后若原入口没有工作台块，状态记录会被清除；若仍有块，则记为待更新，可再次 `deploy --apply` 回到当前版本。
9. WorkBuddy 切换账号或账号快照过期后，入口路径会随快照变化。先启动 WorkBuddy 刷新账号，再运行预演确认新路径；快照无效时部署被阻止（疑似已登出或未检测到登录），登录后即放行。旧版本留在设备根 `MEMORY.md` 的区块不会自动迁移，先运行 `uninstall --tool workbuddy` 清理旧区块，再部署到账号目录。

## 本地 GUI

1. 运行 `node src/cli/main.mjs gui --open` 打开页面；需要固定端口时加 `--port <端口>`，`--json` 只输出地址与端口。
2. 页面只监听 `127.0.0.1`，地址中的 `token` 不能去掉；换端口或重启后用新地址，旧地址失效。
3. 总览与体检只读；部署、卸载、内容保存、清理和恢复先预演，执行按钮要在页面勾选确认后才可用。备份页的“立即备份”会把当前存在的入口写入本地 `state/backups/`，不改工具目录。没有可执行内容时对应按钮保持禁用：设置页未修改、合并页未选目标、内容页未选择文件、备份列表为空时，预演、重置、保存与清理按钮不会响应点击；禁用按钮也不显示悬停高亮。失败、待处理与冲突项旁提供“定位”按钮：体检、部署预演/执行、合并阻止、设置问题、内容校验、历史漂移和诊断异常项会跳到对应页面，需要时自动预演并滚动高亮目标；入口路径或版本问题进入设置页对应字段，需人工合并的入口进入合并页，缺失或待更新项进入部署页。GUI 无法安全删除或打开外部路径，技能 junction 冲突、全局工作台冲突与卸载冲突项提供“复制路径”。GUI 不提供任意 shell，也不允许任意路径读写。
4. 部署页的“卸载预演”按上方目标工具选择范围；“全部”与 CLI 的全量卸载一致，会同时移除全局脚本 junction。存在手改块时，预演会显示 `--force` 选项，勾选后才允许移除。
5. 项目页只扫描机器档案“项目父级”下的 git 仓库和项目清单，不接受自定义根目录；点每行“操作”打开弹层，选择挂载方式后预演挂载或取消挂载，勾选确认后才执行。列表支持手动输入或下拉选择每页数量和分页，表格区域单独滚动。列标题与挂载方式选项的悬停说明写明入口被 git 跟踪时的处理：auto 阻止写入，append 写入并进入 git 变更，local 改写 AGENTS.local.md；弹层内随所选方式显示对应说明。GUI 只允许机器档案范围内的项目绝对路径。
6. 设置页加载当前设置，可改备份保留份数、GUI 端口、环境变量、工具覆盖、版本要求与自定义工具；内置工具和自定义工具都有“版本要求（可选）”输入，留空表示不核对，卡片底部显示当前检测版本与核对结果。页面加载后未修改时“预演修改”与“放弃修改”保持禁用，改动任一字段或卡片后才启用。“预演”显示逐项变更，勾选确认后才写回机器档案；“放弃修改”从机器档案重新加载，丢弃页面改动。页面只提交已知设置键，路径变量未定义、版本要求非法或值越界时预演会标出问题并拒绝写入。
7. 设置页顶部“添加自定义工具”按钮打开弹层，填写 id、显示名称、配置目录、入口、写入方式、格式、技能目录、frontmatter、版本要求与启用状态后点“加入列表”，会成为未保存卡片；已有工具可继续编辑或标记删除。标记删除后卡片刻线并禁用输入，可点“撤销删除”恢复。新增和修改都要经“预演修改”并确认写入；保存成功后会刷新部署与合并的目标下拉。
8. 内容页左侧列出规则与技能，选择后加载正文；未选择文件时编辑框、“放弃修改”“校验并预演保存”以及停用/删除/重置按钮禁用。修改后显示“未保存”，点“校验并预演保存”只预演、不写文件；通过后勾选确认才能“保存内容”，保存成功会重建构建并刷新列表。继续编辑或离开页面会清空预演结果与确认状态；“放弃修改”从已加载内容恢复。内置内容（含入口模板）的停用、删除按钮置灰并悬停提示原因，可编辑并点“重置为默认”（先预演并展示默认基准正文，确认后备份当前内容、写入并重建）；本机内容可点“删除”（先预演并展示备份位置，确认后移动到 `state/content-trash/` 并重建）。新建规则/技能弹层先预演文件名、模板和索引登记，勾选确认后创建并重建构建，随后自动打开新文件。
9. 历史页并行读取 `log` 与 `status`：上方显示日志目录、文件数、条数与最近部署时间，下面分操作记录、部署与项目记录、待处理漂移三块；可切换每页 20/50/100/200 条。历史页只读，不提供写入、删除或清理日志的按钮；日志损坏行会单独列出，不影响其余记录阅读。
10. 诊断页读取 `status`、`log` 与 `doctor`，先展示构建哈希、部署状态、入口哈希、路径和日志概况；刷新只读，“生成诊断包”默认禁用，勾选确认后生成 `state/diagnostics/` 下的目录与 zip，并在页面列出包内文件、大小和打包问题。服务端只接受 `zip: true`，拒绝 `apply`/`dryRun`。
11. GUI 的 `build` 只允许 `--check`；CLI 的 `aiwb gui` 在启动前会自动重建过期或缺失的构建产物，构建失败时保留错误并继续启动 GUI。写入构建产物、改名或编辑任意其他文件仍回到 CLI/文件系统。内容接口只允许现有规则与技能的 `SKILL.md`、本机内容删除与内置内容重置，拒绝 `contentFile`，保存/停用/删除/重置必须带读取时的哈希；删除与重置会先备份再重建。历史接口只接受 `limit`，拒绝 `apply`/`dryRun`。诊断接口只写 `state/diagnostics/`，不读取任意路径。
12. 服务空闲 30 分钟自动退出；也可以回到启动它的终端按 `Ctrl+C`。关闭后重新启动会产生新 token。
13. 备份页在没有备份时显示空态，“清理旧备份”同时保持禁用；“立即备份”随时可生成新备份；“清理旧备份”在有备份时先显示将删除项与保留份数，勾选确认后才删除；恢复前会再备份当前入口，规则与 `backup restore` 相同。

## 操作历史

- `log [--limit <n>] [--json]` 读取 `state/logs/deploy-YYYYMM.jsonl`，默认最近 50 条，上限 1000 条；`--json` 返回操作记录、部署记录、项目记录与损坏行信息。
- 记录字段：时间、动作、来源（`cli` 或 `gui`）、工具、目标、结果、备份路径与受限明细。日志只写白名单字段，`content`、`text`、`body`、`token`、`secret` 等键会被丢弃，明细字符串有长度上限；不保存文件正文或令牌。
- 会记录的动作：部署、卸载、合并、备份创建/清理/恢复、项目挂载/取消挂载、内容保存/新建、本机设置写入。预演、无变化以及被阻止但未写入的动作不记录。
- 日志只追加、按月分文件，不随仓库迁移，也不会被 `git` 提交。追加失败只在结果中返回错误，不影响已经完成的写入；排查磁盘或权限问题后，下次操作会继续追加。
- 日志不提供自动清理；需要归档时先复制 `state/logs/` 下的目标月份文件，再按本机留存策略处理。日志缺失或被手工改写不会改变部署状态，状态以 `state/deploy-state.json` 为准。
- GUI 历史页走同一读取接口，只读；条数切换只影响显示，不会修改日志。

## 诊断包

- `diagnose` 生成诊断目录到 `state/diagnostics/diagnose-<时间>/`，包含 `README.md`、`summary.json`、`status.json`、`doctor.json`、`log.json` 与 `paths.json`；加 `--zip` 另生成同名 zip，条目以诊断目录名开头。目录或 zip 重名时追加序号，不覆盖旧包。
- 包内记录构建与入口哈希、部署与项目记录、体检结果、最近 1000 条操作日志、工具/技能/全局工作台/项目路径及存在状态。`status`、`doctor`、`log` 或部署记录某一段读取失败时，错误写入该段与 `issues`，其余文件照常生成；目录或 zip 写入失败才整体报错。
- 不读取机器档案正文、环境变量值、规则/技能/入口正文或访问令牌；但包含主机名、本机绝对路径、哈希和日志元数据。发给他人前打开 `README.md` 复核，不要直接公开。
- `diagnose` 只写本机 `state/diagnostics/`，不改部署状态、备份或外部工具目录，也不写操作日志。GUI 诊断页走同一核心：刷新只读，勾选确认后生成 zip。

## 主动备份

- `backup create [--tool <id>]` 读取当前已存在的入口文件，写入 `state/backups/<工具>/<时间戳>/`，manifest 动作记为 `manual`。记忆注入目标同时备份入口与拆分文件，拆分文件动作记为 `manual-split`。
- 入口不存在时记为“无入口”，不生成空备份。
- 不改动工具目录，也不更新部署状态；生成的备份可直接用 `backup restore` 恢复。拆分文件备份不能单独恢复入口，恢复入口请选入口备份。
- GUI 备份页的“立即备份”调用同一逻辑，备份范围为全部已存在的入口。

## 清理旧备份

- `backup prune [--tool <id>] [--keep <n>]` 按工具保留最近 N 份备份，超出的旧备份列为“将删除”；默认只预演，加 `--apply` 才删除。
- N 优先取 `--keep`，其次取机器档案 frontmatter 的 `backupRetention`，都没有时为 10。
- 每工具最近一份始终保留；无效清单和未注册工具目录只报告，不删除。
- GUI 备份页的“清理旧备份”走同一逻辑，预演后需要在页面勾选确认才能执行。

## 卸载工作台

- `uninstall [--tool <id>]` 默认只预演，`--apply` 才写入；不带 `--tool` 时处理全部注册工具。
- 入口处理：有工作台块时移除块并保留块外内容；入口是工作台创建且部署后未改动的文件时删除整个文件。WorkBuddy 记忆注入只移除带标记区块，并删除本工作台生成且未改动的拆分文件。每次改动前都把当前入口备份为 `uninstall-safety`。
- 技能 junction：只移除指向本仓库 `content/skills/<name>` 的链接；同名真实目录和指向别处的链接保持原样。内置技能 `aiwb` 的链接可移除，但技能正文不删除。
- 全量卸载会移除 `<全局工作台>/scripts/ai-workbench` 脚本 junction（仅当它指向本仓库），保留全局工作台目录、`todo/`、`notes/`、`_tmp/` 和其他脚本。
- 状态清理：成功卸载的入口会从 `state/deploy-state.json` 删除记录；备份保留，可用 `backup list` 查看。
- 阻止条件：块标记损坏、入口不是可写文本、块哈希与部署记录不一致或缺少部署记录。确认内容后可加 `--force`；它只移除块并保留文件，不会删除改动过的文件。
- 写入期间持有部署锁；入口在预演后被改动时拒绝执行，需要重新预演。GUI 部署页提供同一流程，执行前需勾选确认。

## 项目挂载

- `scan [--root <项目父级>]` 列出机器档案“项目父级”下的 git 仓库和“项目清单”中的项目，报告挂载状态；只读，不写项目或状态文件。
- 扫描列表的“Git 仓库”表示项目自身是否为 git 工作区，“入口跟踪”表示入口文件是否在 git 索引中，“本地忽略”表示 `.git/info/exclude` 是否含入口行；非 git 项目不做入口跟踪判断。该忽略只在本机生效，不会提交，也不改 `.gitignore`。
- `attach <项目路径> [--mode auto|local|append|none]` 默认只预演，`--apply` 才写入；不带 `--mode` 时按 `auto`。
- 四种方式：`auto` 写 `AGENTS.md`，`local` 写 `AGENTS.local.md`，`append` 也写 `AGENTS.md` 但允许已跟踪文件，`none` 不写任何入口文件、只在记录里标记“有意不约束”。`auto` 与 `local` 遇到已跟踪入口会阻止，避免改动版本库内容；`local` 只有明确读取 `AGENTS.local.md` 的工具会生效，`append` 的改动会进入 git 变更，由用户决定是否提交。`none` 适合创作型、探索型项目：扫描时显示“有意不约束”，避免被当成漏挂；已挂载项目要改为 `none` 先 `detach`。
- 已挂载项目改用写另一个文件的模式时，先 `detach` 再 `attach`；`attach` 不会自动迁移或清理旧入口。`auto` 与 `append` 都写 `AGENTS.md`，可直接切换。
- `none` 记录不写入口、不备份、不改 exclude；若入口里意外存在工作台块，`attach --mode none` 会阻止并要求先 `detach`。
- 入口写入带标记的工作台块，块内指向当前 `dist/ENTRY.md`；文件不存在时新建，已有工作台块时替换，块标记异常时只报告。
- 未跟踪入口且项目是 git 仓库时，把入口相对路径加入 `.git/info/exclude`；`.git` 为文件（工作树或子模块）时需人工处理，不自动改 exclude。
- 写入前备份到 `state/project-backups/project-<哈希>/<时间戳>/`，与工具入口备份分开；写入使用部署锁并做写后校验，失败回滚。
- `detach <项目路径>` 默认只预演，`--apply` 才移除工作台块；工作台创建且块外无内容时删除整个文件。缺记录或块哈希不一致时阻止，确认后加 `--force`；`--force` 只移除块，不删除文件。
- 状态记录在 `state/deploy-state.json` 的 `projects` 下，含方式、文件、动作、块哈希与 exclude 标记（`none` 记录没有文件与块哈希）；`doctor` 检查缺失、漂移、块异常和 exclude 缺失，`none` 记录只检查目录是否存在与入口里是否意外出现工作台块。
- GUI 项目页只扫描机器档案范围内的候选，点每行“操作”打开弹层，选择方式、预演并勾选确认后才能挂载或取消挂载；不接受自定义扫描根目录。

## 冲突合并

- 适用场景：部署提示工作台块被手改、需要保留块内人工调整，或入口里还没有工作台块但想先看清将要写入的内容。
- `merge <工具 id>` 默认只预演，输出完整建议结果 `suggested`、块状态、当前块哈希、部署记录块哈希、工作台内容哈希和冲突原因；`--json` 中的 `suggested` 就是可编辑的合并结果。
- 写入：把完整的合并结果保存为文件，运行 `merge <工具 id> --apply --content-file <路径>`，确认预演后执行。GUI 合并页展示现有入口、工作台内容与可编辑结果；未选择目标工具时“加载预演”保持禁用，编辑后先“校验结果”，通过后勾选确认再写入；结果与建议一致时“按建议重置结果”保持禁用。
- 只能改工作台块内的正文。块已存在时，块前原文必须逐字一致，块后只允许保留原后缀或增加一个分隔换行；块标记损坏、块内为空、编码不可读或块外被改动都会阻止写入。
- 写入前重新构建并校验；通过后备份当前入口、原子写入、校验写后字节与块哈希，失败用备份回滚。状态记录为 `manual-merge`，后续内容未变时重复部署不会覆盖手工结果。
- 想撤销合并结果：用 `backup list` 找到写前的 `manual-merge` 备份，再用 `backup restore <工具 id> <时间戳>` 预演并恢复。
- 记忆注入目标（WorkBuddy）不支持 `merge`：它没有独立的工作台块可编辑，正文可能被注入额度截断。需要调整时改 `content/rules/`，重新 `build` 与 `deploy`。入口是账号目录还是设备根以部署预演解析结果为准，不要手工改写账号快照。

## 本机设置

- `settings show` 读取 `machines/<主机名>.md`：frontmatter 的 `backupRetention`（默认 10）和 `guiPort`（默认 0，随机端口），`## 设置` JSON 块中的 `env` 与 `tools`，以及各工具解析后的实际路径。
- `settings set backupRetention=10 guiPort=5088 env.<变量名>=<值> tools.<工具 id>.entryPath=<路径> tools.<工具 id>.version=<版本表达式>` 修改设置；`settings unset env.<变量名>`、`settings unset tools.<工具 id>.entryPath` 或 `settings unset tools.<工具 id>.version` 删除覆盖。默认只预演，确认后加 `--apply`。
- 路径值支持 `${NAME}` 和 `%NAME%`，设置里的 `env` 优先于进程环境变量；引用未定义变量、未知工具 id、未知字段或非法值会列入 `issues` 并阻止写入，确认无误时才加 `--force`。
- 版本要求可选，留空表示不核对；无运算符为精确匹配（忽略大小写与 `v` 前缀），比较条件支持 `<`、`>`、`<=`、`>=`、`<>`。逗号表示同时满足且优先级高于 `||`，`||` 表示任一满足，英文括号可改变优先级并支持嵌套；单次最多 20 个条件、括号最多 20 层。比较条件按数字分段比较，缺段补 0，可带 `-预发布` 与 `+构建信息`；检测值无法按数字解析时按无法核对处理。
- 填好版本要求后，部署预演与执行、合并、备份恢复和技能 junction 会先核对实际版本；不符或无法检测时部署跳过该目标并继续其他目标（CLI 退出码 2），合并与恢复阻止，恢复可加 `--force`，卸载不受影响。
- 写入前校验预演哈希，备份到 `state/settings-backups/<时间戳>/`，原子写入并做写后校验，失败回滚；只改目标设置键和 `## 设置` 节，保留其余正文、未知 JSON 字段、BOM 与 CRLF。
- 设置影响：`backup prune` 未指定 `--keep` 时取 `backupRetention`；`gui` 未指定 `--port` 时取 `guiPort`；`detect`、`deploy`、`merge`、`backup restore`、`doctor` 读取同一份设置。工具 `enabled: false` 会跳过该目标，路径覆盖直接作用于目标注册表，版本要求用于写入前的版本核对。
- GUI 设置页走同一流程：修改后先预演，确认后写回；页面只提交已知设置键，不读取任意文件。

### 自定义工具

- 适用场景：工具尚未纳入 `adapters/targets.json`，或只在本机临时接入，不想改动仓库级支持矩阵。定义只写本机机器档案，不入库。
- 字段：`name`、`configRoot`、`entryPath` 必填；`strategy` 取 `block-append`（默认）或 `separate-file`，`format` 取 `markdown`（默认）或 `mdc`，`skillsDir`、`frontmatter`、`version`、`enabled`（默认 true）可选。id 只能用小写字母、数字和短横线，不能与内置目标重复。
- 注册示例：`settings set customTools.<工具 id>.name=<显示名称> customTools.<工具 id>.configRoot=<配置目录> customTools.<工具 id>.entryPath=<入口文件>`，默认只预演，确认后加 `--apply`。之后 `settings set customTools.<工具 id>.skillsDir=<技能目录>` 可补技能 junction，`customTools.<工具 id>.version=<版本>` 可加版本要求。
- 版本要求语法同内置工具，留空表示不核对；自定义工具会在配置目录内探测 `.status.json`、`.app-status.json`、`product.json`、`resources/...` 等文件。填写后若探测不到版本或版本不符，部署会跳过该工具、合并与恢复会阻止。
- 删除：`settings unset customTools.<工具 id>` 预演并确认；若该工具仍有部署记录，预演会阻止并提示先 `uninstall --tool <工具 id>`。内置 id 冲突的错误定义仍可删除以修复档案。
- 部署：`deploy --tool <工具 id>` 可单独预演和执行。配置目录、入口父目录或技能目录不存在时会按填写路径创建；入口格式、frontmatter 与内置工具走同一套校验和备份链路。
- 检查：`settings show --json` 查看归一化后的定义，`detect` 与 `status` 会列出自定义工具，`doctor` 的本机设置检查会在定义非法时失败。
- 常见问题：路径必须是绝对路径或以 `~` 开头；引用未定义环境变量会阻止写入；删除工具后部署页仍显示旧选项时，重新进入部署页或刷新设置。

## 当前未实现的能力

- Git 私库与自动提交（本工具不会自动提交）。

`deploy --dry-run` 只检查动作清单，不产生外部写入；`deploy --apply` 才写入。`scripts/install-global.mjs` 保留为只安装全局工作台的独立入口。

## 工具升级后

1. 运行 `detect`，确认配置根、入口路径、技能目录与检测到的版本。
2. 运行 `status` 与 `doctor`，检查入口是否失效、漂移或版本阻止。
3. 新开一个会话抽检入口是否被加载；未加载时先查工具设置和路径，不要直接假定规则生效。WorkBuddy 问“当前生效的自定义指令有哪些”，能复述才算注入成功。
4. 版本升级后更新机器档案中的版本要求；探测不到新版本时先确认安装根目录，必要时在 `## 设置` 的 `env` 中定义对应的 `AIWB_*_HOME`，再调整或清空版本要求。
5. 工具升级若改变记忆注入上限，重新运行 `deploy --dry-run` 核对模式（内联/钩子）与字符数；上限调整后可在 `adapters/targets.json` 的 `entry.budget` 修改并从仓库重新构建。`doctor` 的“记忆注入”检查会报告入口文件超过 `injectLimit` 的目标，只提示不阻止部署；按提示精简区块外旧记忆即可。部署预演与体检会同时列出不含空白字符、文件字节与估算字数，供和编辑器或工具的字数/字符数显示对照，预算判断仍按含空白字符。

## 发布与备份

- 版本号写 `VERSION` 与 `package.json`，变更写 `CHANGELOG.md`。
- `dist/`、`state/`、备份和日志不入库。
- 不把本机绝对路径、密钥、令牌写进 `content/`。
- 备份与回滚：`deploy --apply` 自动写前备份，`backup create` 可主动生成快照，`backup prune` 可按机器档案份数清理旧备份；清理前先确认最近一份和可能需要恢复的备份仍在。
