# 内置内容默认基准

本目录保存内置规则、内置技能与内置入口模板的默认快照，供 `aiwb content reset` 和 GUI“重置为默认”使用（方案 B：基准随仓库保存，避免误提交改动后无基准可回退）。

- `rules/<名称>.md`：`content/rules/<名称>.md` 的默认正文
- `skills/<名称>/SKILL.md`：`content/skills/<名称>/SKILL.md` 的默认正文
- `templates/<名称>.md`：`content/templates/<名称>.md` 的默认正文

本目录不参与构建、内容校验与内容列表；同名的本机内容（`local/`）不属于内置，不能重置。

内置内容允许日常编辑；确认改动已成为新的默认版本后，手动把 `content/` 中对应文件同步到本目录即可更新基准。