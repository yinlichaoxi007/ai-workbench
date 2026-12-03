import { parseFrontmatter } from './frontmatter.mjs';

/** 规则与技能的状态：active 正常生效，deprecated 停用（保留文件，不再进入入口与部署）。 */
export const CONTENT_STATUSES = ['active', 'deprecated'];

const STATUS_LINE_PATTERN = /^status\s*:/;

/**
 * 规范并校验状态值；缺省视为 active。
 * @param {unknown} value 原始值
 * @returns {'active'|'deprecated'} 状态
 */
export function normalizeContentStatus(value) {
  const text = String(value ?? '').trim().toLowerCase();
  if (text === '') return 'active';
  if (CONTENT_STATUSES.includes(text)) return text;
  throw new Error(`未知状态：${value}。可选：${CONTENT_STATUSES.join('、')}`);
}

/**
 * 从正文 frontmatter 读取状态；没有 frontmatter 或没有 status 时视为 active。
 * @param {string} text 文件正文
 * @returns {'active'|'deprecated'} 状态
 */
export function readContentStatus(text) {
  const { meta } = parseFrontmatter(text);
  return normalizeContentStatus(meta.status);
}

/**
 * 返回状态为 active 的正文：有 frontmatter 时改写 status 行，没有时不动。
 * @param {string} text 文件正文
 * @param {'active'|'deprecated'} status 目标状态
 * @returns {string} 新正文
 */
export function withContentStatus(text, status) {
  const target = normalizeContentStatus(status);
  const normalized = text.replace(/^\uFEFF/, '');
  const newline = normalized.includes('\r\n') ? '\r\n' : '\n';
  const match = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);

  if (!match) {
    if (target === 'active') return text;
    return [
      '---',
      `status: ${target}`,
      '---',
      '',
      normalized
    ].join(newline);
  }

  const body = normalized.slice(match[0].length);
  const kept = match[1]
    .split(/\r?\n/)
    .filter((line) => !STATUS_LINE_PATTERN.test(line.trim()))
    .filter((line) => line.trim() !== '');

  if (target === 'active' && kept.length === 0) {
    return body.replace(/^\r?\n/, '');
  }
  if (target !== 'active') kept.push(`status: ${target}`);

  return ['---', ...kept, '---', body].join(newline);
}
