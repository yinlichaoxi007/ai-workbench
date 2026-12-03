import fs from 'node:fs';
import path from 'node:path';
import { readContentStatus } from './content-status.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { toPosixPath } from './paths.mjs';
import { skillScopeLabel, skillSourceDirs } from './skill-sources.mjs';

/**
 * 扫描仓库技能与本机技能：先扫 content/skills，再扫 local/skills，同名以仓库技能为准。
 * @param {string} repoRoot 仓库根目录
 * @param {{includeDeprecated?: boolean}} [options] 是否包含已停用的技能
 * @returns {Array<{name: string, description: string, status: string, active: boolean, builtin: boolean, scope: string, tracked: boolean, dir: string, file: string, relativeFile: string}>} 技能列表
 */
export function listSkills(repoRoot, options = {}) {
  const skills = [];
  const seen = new Set();

  for (const source of skillSourceDirs(repoRoot)) {
    let entries;
    try {
      entries = fs.readdirSync(source.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(source.dir, entry.name);
      const file = path.join(dir, 'SKILL.md');
      if (!fs.existsSync(file)) continue;

      const text = fs.readFileSync(file, 'utf8');
      const { meta } = parseFrontmatter(text);
      const name = String(meta.name || entry.name);
      if (seen.has(name)) continue;
      seen.add(name);

      let status = 'active';
      try {
        status = readContentStatus(text);
      } catch {
        status = 'deprecated';
      }
      const active = status !== 'deprecated';
      if (!active && options.includeDeprecated !== true) continue;

      const builtin = meta.builtin === true || String(meta.builtin).toLowerCase() === 'true';
      skills.push({
        name,
        description: String(meta.description || '').trim(),
        status,
        active,
        builtin,
        scope: source.scope,
        tracked: source.tracked,
        dir,
        file,
        relativeFile: toPosixPath(path.relative(repoRoot, file))
      });
    }
  }

  return skills.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

/**
 * 生成入口中的技能索引。
 * @param {ReturnType<typeof listSkills>} skills 技能列表
 * @returns {string} Markdown 列表
 */
export function renderSkillsIndex(skills) {
  if (skills.length === 0) {
    return '（暂无启用的自研技能；已停用的技能不会出现在入口，也不会部署。以后由 `content/skills/` 下的 `SKILL.md` 自动生成索引。）';
  }

  return skills
    .map((skill) => {
      const description = skill.description || '（无描述）';
      const badges = [];
      if (skill.builtin) badges.push('内置');
      if (skill.scope === 'local') badges.push('本机专用，不进仓库');
      const badge = badges.length > 0 ? `（${badges.join('，')}）` : '';
      return `- ${skill.name}${badge}：${description}（\`${skill.relativeFile}\`）`;
    })
    .join('\n');
}

/**
 * 生成技能来源说明，用于构建产物与状态输出。
 * @param {ReturnType<typeof listSkills>} skills 技能列表
 * @returns {string} 说明文本
 */
export function renderSkillScopes(skills) {
  const groups = new Map();
  for (const skill of skills) {
    const key = skillScopeLabel(skill.scope);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(skill.name);
  }
  return [...groups.entries()]
    .map(([label, names]) => `${label} ${names.length} 个：${names.join('、')}`)
    .join('；');
}
