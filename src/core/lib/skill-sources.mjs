import fs from 'node:fs';
import path from 'node:path';

/**
 * 技能来源定义。
 * - repo：随仓库分发、进入版本管理的技能。
 * - local：只存在本机的技能，`local/` 整目录被 .gitignore 忽略，不进仓库、不分发。
 */
export const SKILL_SOURCES = [
  { scope: 'repo', relativeDir: 'content/skills', tracked: true },
  { scope: 'local', relativeDir: 'local/skills', tracked: false }
];

/**
 * 列出技能来源目录；默认只返回实际存在的目录。
 * @param {string} repoRoot 仓库根目录
 * @param {{includeMissing?: boolean}} [options] 选项
 * @returns {Array<{scope: string, relativeDir: string, tracked: boolean, dir: string}>} 来源目录
 */
export function skillSourceDirs(repoRoot, options = {}) {
  return SKILL_SOURCES.map((source) => ({
    ...source,
    dir: path.join(repoRoot, source.relativeDir)
  })).filter((source) => options.includeMissing === true || fs.existsSync(source.dir));
}

/**
 * 技能来源的中文标签，用于命令行与 GUI 展示。
 * @param {string} scope 来源标识
 * @returns {string} 标签
 */
export function skillScopeLabel(scope) {
  return scope === 'local' ? '本机' : '仓库';
}

/**
 * 校验并归一化来源标识。
 * @param {string|undefined} value 原始值
 * @returns {'repo'|'local'} 归一化后的来源
 */
export function normalizeSkillScope(value) {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (normalized === 'local') return 'local';
  if (normalized === 'repo' || normalized === '') return 'repo';
  throw new Error(`技能来源只能是 repo 或 local：${value}`);
}
