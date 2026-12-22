import fs from 'node:fs';
import path from 'node:path';
import { readContentStatus } from './content-status.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { toPosixPath } from './paths.mjs';
import { skillScopeLabel, skillSourceDirs } from './skill-sources.mjs';

/**
 * 读取单个技能来源目录下的全部技能。
 * @param {string} repoRoot 仓库根目录
 * @param {{scope: string, tracked: boolean, dir: string}} source 来源目录
 * @returns {Array<object>} 技能条目
 */
function readSkillsFromSource(repoRoot, source) {
  let entries;
  try {
    entries = fs.readdirSync(source.dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const skills = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(source.dir, entry.name);
    const file = path.join(dir, 'SKILL.md');
    if (!fs.existsSync(file)) continue;

    const text = fs.readFileSync(file, 'utf8');
    const { meta } = parseFrontmatter(text);
    const name = String(meta.name || entry.name);
    let status = 'active';
    try {
      status = readContentStatus(text);
    } catch {
      status = 'deprecated';
    }
    skills.push({
      name,
      description: String(meta.description || '').trim(),
      status,
      active: status !== 'deprecated',
      builtin: source.scope === 'repo',
      scope: source.scope,
      tracked: source.tracked,
      dir,
      file,
      relativeFile: toPosixPath(path.relative(repoRoot, file))
    });
  }
  return skills;
}

/**
 * 扫描仓库技能与本机技能。同名技能以本机版为优先，内置版被跳过并记录在 shadowed 中。
 * @param {string} repoRoot 仓库根目录
 * @param {{includeDeprecated?: boolean}} [options] 是否包含已停用的技能
 * @returns {{skills: Array<object>, shadowed: Array<{name: string, local: object, builtin: object}>}}
 */
export function scanSkills(repoRoot, options = {}) {
  const sources = skillSourceDirs(repoRoot);
  const localSource = sources.find((source) => source.scope === 'local');
  const repoSource = sources.find((source) => source.scope === 'repo');

  const localSkills = localSource ? readSkillsFromSource(repoRoot, localSource) : [];
  const repoSkills = repoSource ? readSkillsFromSource(repoRoot, repoSource) : [];
  const localByName = new Map();
  for (const skill of localSkills) {
    if (!localByName.has(skill.name)) localByName.set(skill.name, skill);
  }
  const repoByName = new Map();
  for (const skill of repoSkills) {
    if (!repoByName.has(skill.name)) repoByName.set(skill.name, skill);
  }

  const shadowed = [];
  for (const [name, local] of localByName) {
    const builtin = repoByName.get(name);
    if (builtin) {
      local.overridesBuiltin = true;
      shadowed.push({ name, local, builtin });
    }
  }

  const skills = [...localByName.values()];
  for (const [name, builtin] of repoByName) {
    if (!localByName.has(name)) skills.push(builtin);
  }

  const visible = skills.filter((skill) => options.includeDeprecated === true || skill.active);
  visible.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  shadowed.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  return { skills: visible, shadowed };
}

/**
 * 列出当前生效的解析技能：本机版优先，同名内置版跳过。
 * @param {string} repoRoot 仓库根目录
 * @param {{includeDeprecated?: boolean}} [options] 是否包含已停用的技能
 * @returns {Array<{name: string, description: string, status: string, active: boolean, builtin: boolean, scope: string, tracked: boolean, dir: string, file: string, relativeFile: string, overridesBuiltin?: boolean}>} 技能列表
 */
export function listSkills(repoRoot, options = {}) {
  return scanSkills(repoRoot, options).skills;
}

/**
 * 列出被本机同名技能覆盖的内置技能。
 * @param {string} repoRoot 仓库根目录
 * @returns {Array<{name: string, local: object, builtin: object}>} 被覆盖的内置技能
 */
export function listShadowedSkills(repoRoot) {
  return scanSkills(repoRoot).shadowed;
}

/**
 * 生成入口中的技能索引。
 * @param {ReturnType<typeof listSkills>} skills 技能列表
 * @returns {string} Markdown 列表
 */
export function renderSkillsIndex(skills) {
  if (skills.length === 0) {
    return '（暂无启用的自研技能；已停用的技能不会进入入口，也不会部署。以后由 `content/skills/` 下的 `SKILL.md` 自动生成索引。）';
  }

  return skills
    .map((skill) => {
      const description = skill.description || '（无描述）';
      const badges = [];
      if (skill.builtin) badges.push('内置');
      if (skill.scope === 'local') {
        badges.push(skill.overridesBuiltin ? '本机版，覆盖同名内置' : '本机专用，不进仓库');
      }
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