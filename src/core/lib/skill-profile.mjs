import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFile } from './fs-safe.mjs';
import { sha256 } from './hash.mjs';

export const SKILL_PROFILE_MARKER = '<!-- aiwb:skill-profile -->';

/**
 * skills-only 工具配置根下的本机引导文件路径。
 * 放在技能目录的上一级，避免 `.aiwb` 被客户端的本地技能扫描当成技能目录。
 * @param {{skillsDir?: string|null}} tool 目标
 * @returns {string|null} 引导文件路径
 */
export function skillProfilePath(tool) {
  if (!tool.skillsDir) return null;
  return path.join(path.dirname(tool.skillsDir), '.aiwb', 'profile.md');
}

/**
 * 生成本机引导正文。只写路径指针，不复制机器档案正文、账号令牌或规则内容。
 * @param {{repoRoot: string, machine: {filePath: string, paths?: Record<string, string>}}} input 输入
 * @returns {string} Markdown 正文
 */
export function renderSkillProfile({ repoRoot, machine }) {
  const globalWorkbench = machine.paths?.['全局工作台'] ?? '';
  return [
    '# AI 工作台本机引导',
    '',
    SKILL_PROFILE_MARKER,
    '',
    `- 仓库：${repoRoot}`,
    `- 机器档案：${machine.filePath}`,
    `- 全局工作台：${globalWorkbench}`,
    ''
  ].join('\n');
}

/**
 * 预演引导文件写入。已有非工作台文件时不覆盖，返回 conflict。
 * @param {{skillsDir?: string|null}} tool 目标
 * @param {{repoRoot: string, machine: object}} context 上下文
 * @returns {object|null} 引导文件计划
 */
export function planSkillProfile(tool, { repoRoot, machine }) {
  const profilePath = skillProfilePath(tool);
  if (!profilePath) return null;

  const text = renderSkillProfile({ repoRoot, machine });
  const nextHash = sha256(text);
  let exists = false;
  let currentText = null;
  let currentHash = null;

  try {
    if (fs.existsSync(profilePath)) {
      exists = true;
      currentText = fs.readFileSync(profilePath, 'utf8');
      currentHash = sha256(currentText);
    }
  } catch (error) {
    return {
      path: profilePath,
      action: 'blocked',
      exists,
      currentHash,
      nextHash,
      reason: `引导文件无法读取：${error.message}`
    };
  }

  if (exists && !currentText.includes(SKILL_PROFILE_MARKER)) {
    return {
      path: profilePath,
      action: 'conflict',
      exists,
      currentHash,
      nextHash,
      reason: '同名引导文件已存在且不是工作台生成，将保留原文件'
    };
  }

  return {
    path: profilePath,
    action: !exists ? 'create' : currentText === text ? 'unchanged' : 'update',
    exists,
    currentHash,
    nextHash,
    text,
    reason: !exists ? '将创建本机引导文件' : currentText === text ? '本机引导文件已是最新' : '将更新本机引导文件'
  };
}

/**
 * 写入引导文件。调用方应先处理 conflict/blocked，避免覆盖用户文件。
 * @param {object} plan 引导文件计划
 * @returns {object} 带 applyStatus 的计划
 */
export function applySkillProfile(plan) {
  if (!plan) return null;
  if (plan.action === 'conflict' || plan.action === 'blocked') {
    throw new Error(plan.reason);
  }
  if (plan.action === 'unchanged') {
    return { ...plan, applyStatus: 'unchanged' };
  }

  fs.mkdirSync(path.dirname(plan.path), { recursive: true });
  atomicWriteFile(plan.path, plan.text);
  const written = fs.readFileSync(plan.path, 'utf8');
  if (sha256(written) !== plan.nextHash) {
    throw new Error('本机引导文件写后校验不一致');
  }
  return { ...plan, applyStatus: plan.action === 'create' ? 'created' : 'updated' };
}

/**
 * 读取并判断引导文件是否由工作台生成，供卸载与体检使用。
 * @param {{skillsDir?: string|null}} tool 目标
 * @returns {{path: string, exists: boolean, managed: boolean, hash: string|null}|null} 状态
 */
export function inspectSkillProfile(tool) {
  const profilePath = skillProfilePath(tool);
  if (!profilePath) return null;

  try {
    if (!fs.existsSync(profilePath)) {
      return { path: profilePath, exists: false, managed: false, hash: null };
    }
    const text = fs.readFileSync(profilePath, 'utf8');
    return {
      path: profilePath,
      exists: true,
      managed: text.includes(SKILL_PROFILE_MARKER),
      hash: sha256(text)
    };
  } catch {
    return { path: profilePath, exists: true, managed: false, hash: null };
  }
}

/**
 * 卸载时移除工作台生成的引导文件；用户自建的同名文件保留。
 * @param {{skillsDir?: string|null}} tool 目标
 * @returns {{path: string, action: 'remove'|'absent'|'conflict', reason: string}|null} 计划
 */
export function planSkillProfileRemoval(tool) {
  const profilePath = skillProfilePath(tool);
  if (!profilePath) return null;

  const status = inspectSkillProfile(tool);
  if (!status?.exists) {
    return { path: profilePath, action: 'absent', reason: '本机引导文件不存在' };
  }
  if (!status.managed) {
    return { path: profilePath, action: 'conflict', reason: '本机引导文件不是工作台生成，将保留' };
  }
  return { path: profilePath, action: 'remove', reason: '将删除工作台生成的本机引导文件' };
}

/**
 * 执行引导文件移除；目录为空时一并清理。
 * @param {{path: string, action: string}} plan 计划
 * @returns {object} 带 applyStatus 的计划
 */
export function applySkillProfileRemoval(plan) {
  if (!plan) return null;
  if (plan.action !== 'remove') {
    return { ...plan, applyStatus: plan.action === 'conflict' ? 'skipped' : 'absent' };
  }

  fs.unlinkSync(plan.path);
  const dir = path.dirname(plan.path);
  try {
    fs.rmdirSync(dir);
  } catch {
    // 目录非空或已被其他内容使用，保留。
  }
  return { ...plan, applyStatus: 'removed' };
}
