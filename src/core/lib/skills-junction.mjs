import fs from 'node:fs';
import path from 'node:path';
import { scanSkills } from './skills-index.mjs';
import { skillSourceDirs } from './skill-sources.mjs';

/**
 * 规划各工具技能目录与 content/skills 的 junction，不写入磁盘。
 * @param {string} repoRoot 仓库根目录
 * @param {Array<object>} tools 已解析的目标列表
 * @returns {{
 *   sourceDir: string,
 *   skills: Array<{name: string, dir: string}>,
 *   tools: Array<object>,
 *   summary: {create: number, unchanged: number, conflict: number, skipped: number, failed: number},
 *   ok: boolean,
 *   applied: boolean
 * }} 技能 junction 预演
 */
export function planSkillJunctions(repoRoot, tools) {
  const sourceDirs = skillSourceDirs(repoRoot).map((source) => ({
    scope: source.scope,
    relativeDir: source.relativeDir,
    dir: source.dir
  }));
  const sourceDir = path.join(repoRoot, 'content', 'skills');
  const { skills: allSkills, shadowed } = scanSkills(repoRoot, { includeDeprecated: true });
  const skills = allSkills
    .filter((skill) => skill.active)
    .map((skill) => ({
      name: skill.name,
      dir: skill.dir,
      scope: skill.scope,
      overridesBuiltin: skill.overridesBuiltin === true
    }));
  const deprecated = allSkills
    .filter((skill) => !skill.active)
    .map((skill) => ({ name: skill.name, dir: skill.dir }));
  const toolPlans = tools.map((tool) => planTool(tool, skills, deprecated, repoRoot));
  const summary = summarize(toolPlans, skills.length);

  return {
    sourceDir,
    sourceDirs,
    skills,
    deprecated,
    shadowed,
    tools: toolPlans,
    summary,
    ok: summary.failed === 0,
    applied: false
  };
}

/**
 * 按预演结果创建技能目录与 junction；已存在的目录、用户技能和异向链接保持不动。
 * @param {ReturnType<typeof planSkillJunctions>} plan 预演结果
 * @returns {ReturnType<typeof planSkillJunctions>} 带写入结果的结果
 */
export function applySkillJunctions(plan) {
  const result = {
    ...plan,
    tools: plan.tools.map((tool) => ({
      ...tool,
      links: tool.links.map((link) => ({ ...link }))
    })),
    applied: true
  };

  let created = 0;
  let removed = 0;
  let unchanged = 0;
  let conflict = plan.summary.conflict;
  let failed = 0;
  let skipped = 0;

  for (const tool of result.tools) {
    if (tool.action === 'no-skills' || tool.action.startsWith('skip-')) {
      tool.applyStatus = 'skipped';
      skipped += 1;
      continue;
    }
    if (tool.action === 'conflict') {
      tool.applyStatus = 'skipped';
      continue;
    }

    if (tool.action === 'create-directory') {
      try {
        fs.mkdirSync(tool.skillsDir, { recursive: true });
      } catch (error) {
        tool.applyStatus = 'failed';
        tool.error = `创建技能目录失败：${error.message}`;
        for (const link of tool.links) {
          link.applyStatus = 'failed';
          link.error = tool.error;
          failed += 1;
        }
        continue;
      }
    }

    let toolCreated = 0;
    let toolRemoved = 0;
    let toolFailed = 0;
    let toolConflict = 0;
    for (const link of tool.links) {
      if (link.action === 'unchanged') {
        link.applyStatus = 'unchanged';
        unchanged += 1;
        continue;
      }
      if (link.action === 'conflict') {
        link.applyStatus = 'skipped';
        toolConflict += 1;
        continue;
      }

      if (link.action === 'remove-junction') {
        try {
          fs.rmSync(link.path, { recursive: false, force: false });
          link.applyStatus = 'removed';
          removed += 1;
          toolRemoved += 1;
        } catch (error) {
          link.applyStatus = 'failed';
          link.error = `移除已停用技能的 junction 失败：${error.message}`;
          toolFailed += 1;
          failed += 1;
        }
        continue;
      }

      if (link.action === 'replace-junction') {
        try {
          fs.rmSync(link.path, { recursive: false, force: false });
        } catch (error) {
          link.applyStatus = 'failed';
          link.error = `移除失效链接失败：${error.message}`;
          toolFailed += 1;
          failed += 1;
          continue;
        }
      }

      try {
        fs.symlinkSync(link.target, link.path, 'junction');
        link.applyStatus = 'created';
        toolCreated += 1;
        created += 1;
      } catch (error) {
        link.applyStatus = 'failed';
        link.error = error.message;
        toolFailed += 1;
        failed += 1;
      }
    }

    if (toolFailed > 0) tool.applyStatus = 'failed';
    else if (toolCreated > 0) tool.applyStatus = 'created';
    else if (toolRemoved > 0) tool.applyStatus = 'removed';
    else if (toolConflict > 0) tool.applyStatus = 'skipped';
    else tool.applyStatus = 'unchanged';
  }

  result.summary = {
    create: created,
    remove: removed,
    unchanged,
    conflict,
    skipped,
    failed,
    skills: plan.skills.length
  };
  result.ok = failed === 0;

  return result;
}

function planTool(tool, skills, deprecated, repoRoot) {
  const base = {
    id: tool.id,
    name: tool.name,
    custom: tool.custom === true,
    version: tool.version ?? null,
    detectedVersion: tool.detectedVersion ?? null,
    versionCheck: tool.versionCheck ?? null,
    skillsDir: tool.skillsDir,
    skillsDirExists: tool.skillsDirExists,
    skillsStatus: tool.skillsStatus ?? null,
    dirAction: null,
    links: [],
    applyStatus: null
  };

  if (!tool.enabled) {
    return {
      ...base,
      action: 'skip-disabled',
      reason: tool.custom ? '自定义工具已停用' : '预留目标，尚未启用'
    };
  }
  if (!tool.installed && !tool.custom) {
    return {
      ...base,
      action: 'skip-not-installed',
      reason: `配置目录不存在：${tool.configRoot}`
    };
  }
  if (tool.versionCheck && !tool.versionCheck.ok) {
    return { ...base, action: 'skip-version-blocked', reason: tool.versionCheck.reason };
  }
  if (!tool.skillsDir) {
    return { ...base, action: 'skip-unsupported', reason: '未登记技能目录' };
  }

  let stat;
  try {
    stat = fs.statSync(tool.skillsDir);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      return {
        ...base,
        action: 'conflict',
        dirAction: 'conflict',
        reason: `技能目录无法访问：${error.message}`
      };
    }
  }

  if (stat && !stat.isDirectory()) {
    return {
      ...base,
      action: 'conflict',
      dirAction: 'conflict',
      reason: '技能目录路径已存在但不是目录'
    };
  }

  const removals = stat
    ? [
        ...planDeprecatedLinks(tool.skillsDir, deprecated, repoRoot),
        ...planStaleLinks(tool.skillsDir, skills, deprecated, repoRoot)
      ]
    : [];
  if (skills.length === 0 && removals.length === 0) {
    return { ...base, action: 'no-skills', reason: '暂无启用的自建技能' };
  }

  const links = [...skills.map((skill) => planLink(tool.skillsDir, skill, repoRoot)), ...removals];
  return {
    ...base,
    action: stat ? 'ready' : 'create-directory',
    dirAction: stat ? 'unchanged' : 'create-directory',
    reason: stat ? '技能目录已存在' : '技能目录不存在，将创建',
    links
  };
}

/**
 * 为已停用但仍残留的工作台技能 junction 规划移除；用户自建目录与指向别处的链接不动。
 * @param {string} skillsDir 目标技能目录
 * @param {Array<{name: string, dir: string}>} deprecated 已停用技能
 * @param {string} repoRoot 仓库根目录
 * @returns {Array<object>} 移除计划
 */
function planDeprecatedLinks(skillsDir, deprecated, repoRoot) {
  if (deprecated.length === 0) return [];
  return deprecated
    .map((skill) => {
      const linkPath = path.join(skillsDir, skill.name);
      let stat;
      try {
        stat = fs.lstatSync(linkPath);
      } catch {
        return null;
      }
      if (!stat.isSymbolicLink()) return null;

      let target;
      try {
        target = fs.realpathSync(linkPath);
      } catch {
        try {
          target = fs.readlinkSync(linkPath, { encoding: 'utf8' });
        } catch {
          return null;
        }
      }
      if (!isSkillSourceTarget(target, repoRoot)) return null;
      return {
        skill: skill.name,
        path: linkPath,
        target,
        currentTarget: target,
        applyStatus: null,
        action: 'remove-junction',
        reason: '技能已停用，将移除工作台 junction'
      };
    })
    .filter(Boolean);
}

/**
 * 清理技能目录里指向工作台技能源、但对应技能已删除或不再生效的 junction。
 * @param {string} skillsDir 目标技能目录
 * @param {Array<{name: string}>} active 当前启用的技能
 * @param {Array<{name: string}>} deprecated 已停用技能
 * @param {string} repoRoot 仓库根目录
 * @returns {Array<object>} 移除计划
 */
function planStaleLinks(skillsDir, active, deprecated, repoRoot) {
  const known = new Set([...active, ...deprecated].map((skill) => skill.name));
  let entries;
  try {
    entries = fs.readdirSync(skillsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const removals = [];
  for (const entry of entries) {
    if (known.has(entry.name)) continue;
    const linkPath = path.join(skillsDir, entry.name);
    let stat;
    try {
      stat = fs.lstatSync(linkPath);
    } catch {
      continue;
    }
    if (!stat.isSymbolicLink()) continue;
    let target;
    try {
      target = fs.realpathSync(linkPath);
    } catch {
      try {
        target = fs.readlinkSync(linkPath, { encoding: 'utf8' });
      } catch {
        continue;
      }
    }
    if (!isSkillSourceTarget(target, repoRoot)) continue;
    removals.push({
      skill: entry.name,
      path: linkPath,
      target,
      currentTarget: target,
      applyStatus: null,
      action: 'remove-junction',
      reason: '技能已删除或不再启用，将移除工作台 junction'
    });
  }
  return removals;
}

function planLink(skillsDir, skill, repoRoot) {
  const linkPath = path.join(skillsDir, skill.name);
  const base = {
    skill: skill.name,
    path: linkPath,
    target: skill.dir,
    currentTarget: null,
    applyStatus: null
  };

  let stat;
  try {
    stat = fs.lstatSync(linkPath);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { ...base, action: 'create-junction', reason: '链接不存在' };
    }
    return { ...base, action: 'conflict', reason: `链接无法访问：${error.message}` };
  }

  if (!stat.isSymbolicLink()) {
    return {
      ...base,
      action: 'conflict',
      reason: '同名路径已存在且不是 junction，可能是用户自建技能'
    };
  }

  let currentTarget;
  try {
    currentTarget = fs.realpathSync(linkPath);
  } catch (error) {
    const staleTarget = fs.readlinkSync(linkPath, { encoding: 'utf8' });
    if (isSkillSourceTarget(staleTarget, repoRoot)) {
      return {
        ...base,
        currentTarget: staleTarget,
        action: 'replace-junction',
        reason: '链接指向工作台已不存在的技能路径，将重建'
      };
    }
    return { ...base, action: 'conflict', reason: `链接无法解析：${error.message}` };
  }

  if (samePath(currentTarget, skill.dir)) {
    return { ...base, currentTarget, action: 'unchanged', reason: '已指向技能源' };
  }
  if (isSkillSourceTarget(currentTarget, repoRoot)) {
    return {
      ...base,
      currentTarget,
      action: 'replace-junction',
      reason: skill.scope === 'local'
        ? '本机版优先于同名内置技能，链接将改指本机技能'
        : '技能来源已变更，链接将重建'
    };
  }
  return {
    ...base,
    currentTarget,
    action: 'conflict',
    reason: `已指向其他位置：${currentTarget}`
  };
}

/** 判断链接目标是否落在工作台的技能源目录内，只有这种情况允许重建。 */
function isSkillSourceTarget(target, repoRoot) {
  if (!repoRoot) return false;
  const value = normalizeForCompare(target);
  return ['content', 'local'].some((scopeDir) => {
    const base = normalizeForCompare(path.join(repoRoot, scopeDir, 'skills'));
    return value === base || value.startsWith(`${base}/`);
  });
}

function normalizeForCompare(value) {
  let text = String(value ?? '');
  if (text.startsWith('\\\\?\\')) text = text.slice(4);
  return path.resolve(text).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function summarize(tools, skillCount) {
  const links = tools.flatMap((tool) => tool.links);
  return {
    create: links.filter((link) => ['create-junction', 'replace-junction'].includes(link.action)).length,
    remove: links.filter((link) => link.action === 'remove-junction').length,
    unchanged: links.filter((link) => link.action === 'unchanged').length,
    conflict:
      links.filter((link) => link.action === 'conflict').length +
      tools.filter((tool) => tool.action === 'conflict').length,
    skipped: tools.filter((tool) => tool.action.startsWith('skip-')).length,
    failed: 0,
    skills: skillCount
  };
}

function samePath(left, right) {
  const normalize = (value) =>
    path.resolve(value).replace(/[\\/]+$/, '').toLowerCase();
  return normalize(left) === normalize(right);
}
