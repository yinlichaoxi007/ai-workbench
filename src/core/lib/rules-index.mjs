import fs from 'node:fs';
import path from 'node:path';
import { readContentStatus } from './content-status.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { toPosixPath } from './paths.mjs';
import { ruleSourceDirs } from './rule-sources.mjs';

const LOCAL_RULE_FILE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;

/**
 * 扫描本机补充规则：只读 local/rules，跳过已停用与不符合命名的文件。
 * 本机规则不编号、不登记 00-index.md，构建时自动进入入口。
 * @param {string} repoRoot 仓库根目录
 * @param {{includeDeprecated?: boolean}} [options] 是否包含已停用的规则
 * @returns {Array<{name: string, title: string, status: string, active: boolean, scope: string, tracked: boolean, file: string, relativeFile: string}>} 本机规则列表
 */
export function listLocalRules(repoRoot, options = {}) {
  const source = ruleSourceDirs(repoRoot).find((item) => item.scope === 'local');
  if (!source) return [];

  let entries;
  try {
    entries = fs.readdirSync(source.dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const rules = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    if (!LOCAL_RULE_FILE_PATTERN.test(entry.name)) continue;

    const file = path.join(source.dir, entry.name);
    const text = fs.readFileSync(file, 'utf8');
    const { meta } = parseFrontmatter(text);

    let status = 'active';
    try {
      status = readContentStatus(text);
    } catch {
      status = 'deprecated';
    }
    const active = status !== 'deprecated';
    if (!active && options.includeDeprecated !== true) continue;

    const name = entry.name.replace(/\.md$/, '');
    rules.push({
      name,
      title: String(meta.title ?? '').trim() || firstHeading(text) || name,
      status,
      active,
      scope: source.scope,
      tracked: source.tracked,
      file,
      relativeFile: toPosixPath(path.relative(repoRoot, file))
    });
  }

  return rules.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

/**
 * 生成入口中的本机规则小节；没有启用规则时返回空串，避免给其他用户增加空段落。
 * @param {ReturnType<typeof listLocalRules>} rules 本机规则列表
 * @returns {string} Markdown 小节
 */
export function renderLocalRulesSection(rules) {
  if (rules.length === 0) return '';

  const lines = [
    '## 本机规则',
    '',
    '本机规则不进仓库，只在本机生效；与仓库规则冲突时以本机规则为准。',
    '',
    ...rules.map((rule) => `- \`${rule.relativeFile}\`：${rule.title}`),
    ''
  ];
  return `${lines.join('\n')}\n`;
}

function firstHeading(text) {
  const match = /^#\s+(.+)$/m.exec(text);
  return match ? match[1].trim() : '';
}
