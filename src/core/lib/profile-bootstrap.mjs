import path from 'node:path';

/**
 * skills-only 目标的本机引导文件路径：配置根下 `.aiwb/profile.md`。
 * 该文件只存路径指针，不是用户级规则入口。
 * @param {string} configRoot 工具配置根目录
 * @returns {string} 引导文件绝对路径
 */
export function profilePathFor(configRoot) {
  return path.join(configRoot, '.aiwb', 'profile.md');
}

/**
 * 生成本机引导文件正文：仓库、机器档案、全局工作台三个路径指针。
 * 不含规则正文、账号或令牌；换行固定 LF，UTF-8 无 BOM。
 * @param {{repoRoot: string, machineFilePath: string, globalWorkbenchPath?: string|null}} options 路径
 * @returns {string} Markdown 正文
 */
export function buildProfileText({ repoRoot, machineFilePath, globalWorkbenchPath }) {
  const lines = [
    '# 本机工作台引导文件',
    '',
    '本文件由 aiwb 工作台部署生成，只存路径指针，不是用户级规则入口；不含规则正文、账号或令牌。',
    '',
    `- 仓库：${repoRoot}`,
    `- 机器档案：${machineFilePath}`,
    `- 全局工作台：${globalWorkbenchPath ?? ''}`,
    '',
    '工作台规则通过项目根 AGENTS.md（attach）进入具体项目；本文件不注入用户级规则。',
    ''
  ];
  return lines.join('\n');
}
