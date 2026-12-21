## 工作台索引

- 真源仓库：{{repoPath}}
- 通用规则：{{rulesIndexPath}}
- 机器档案：{{machinePath}}
- 技能目录：{{skillsDir}}
- 项目父级：{{projectRoot}}
- 全局工作台：{{globalWorkbench}}
- 资料目录：
{{referenceDirs}}

{{localRulesSection}}## 技能

{{skillsList}}

## 约定

- 项目自身的 `AGENTS.md` 或其他项目规则优先于本入口。
- 需要细节时按索引读取真源文件，不要凭记忆补写。
- 修改工作台请改真源仓库，然后运行 `aiwb build && aiwb deploy --apply`。
