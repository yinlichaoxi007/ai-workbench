import fs from 'node:fs';
import path from 'node:path';
import { lintContent } from './content-checks.mjs';
import { normalizeContentStatus, readContentStatus, withContentStatus } from './content-status.mjs';
import { buildWorkbench } from './entry-builder.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { atomicWriteFile } from './fs-safe.mjs';
import { sha256 } from './hash.mjs';
import { acquireLock } from './lock.mjs';
import { recordOperations } from './operation-log.mjs';
import { toPosixPath } from './paths.mjs';
import { insertRuleInIndex, removeRuleFromIndex } from './scaffold.mjs';
import { ruleSourceDirs } from './rule-sources.mjs';
import { skillSourceDirs } from './skill-sources.mjs';

const KIND_LABELS = { rule: '规则', skill: '技能', template: '入口模板' };
const RULE_NAME_PATTERN = /^\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LOCAL_RULE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** 可编辑的入口模板白名单；路径由白名单拼接，不接受任意文件名。 */
const TEMPLATE_NAMES = new Set([
  'entry-header',
  'entry-essentials',
  'entry-index',
  'codebuddy-frontmatter',
  'project-block'
]);

/**
 * 列出可编辑的规则、技能与入口模板。
 * @param {string} repoRoot 仓库根目录
 * @returns {{rules: Array<object>, skills: Array<object>, templates: Array<object>}} 内容清单
 */
export function listContent(repoRoot) {
  const rulesDir = path.join(repoRoot, 'content', 'rules');
  const skillsDir = path.join(repoRoot, 'content', 'skills');
  const templatesDir = path.join(repoRoot, 'content', 'templates');
  const indexPath = path.join(rulesDir, '00-index.md');
  const indexText = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : '';
  const rules = [];
  const skills = [];
  const templates = [];

  if (fs.existsSync(rulesDir)) {
    for (const fileName of listNames(rulesDir, 'file')) {
      const name = fileName.replace(/\.md$/, '');
      if (!fileName.endsWith('.md') || !RULE_NAME_PATTERN.test(name)) continue;
      const filePath = path.join(rulesDir, fileName);
      const buffer = fs.readFileSync(filePath);
      const text = decodeUtf8(buffer, filePath);
      let status = 'active';
      try {
        status = readContentStatus(text);
      } catch {
        status = 'deprecated';
      }
      rules.push({
        kind: 'rule',
        name,
        scope: 'repo',
        tracked: true,
        builtin: true,
        file: toPosixPath(path.relative(repoRoot, filePath)),
        title: firstHeading(text) || name,
        status,
        active: status !== 'deprecated',
        fileHash: sha256(buffer),
        isIndex: name === '00-index',
        indexed: name === '00-index' ? true : indexText.includes(fileName)
      });
    }
  }

  const localRulesSource = ruleSourceDirs(repoRoot).find((source) => source.scope === 'local');
  if (localRulesSource) {
    for (const fileName of listNames(localRulesSource.dir, 'file')) {
      const name = fileName.replace(/\.md$/, '');
      if (!fileName.endsWith('.md') || !LOCAL_RULE_NAME_PATTERN.test(name)) continue;
      const filePath = path.join(localRulesSource.dir, fileName);
      const buffer = fs.readFileSync(filePath);
      const text = decodeUtf8(buffer, filePath);
      let status = 'active';
      try {
        status = readContentStatus(text);
      } catch {
        status = 'deprecated';
      }
      rules.push({
        kind: 'rule',
        name,
        scope: 'local',
        tracked: false,
        builtin: false,
        file: toPosixPath(path.relative(repoRoot, filePath)),
        title: firstHeading(text) || name,
        status,
        active: status !== 'deprecated',
        fileHash: sha256(buffer),
        isIndex: false,
        indexed: true
      });
    }
  }
  rules.sort((a, b) => {
    if (a.scope !== b.scope) return a.scope === 'repo' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  for (const source of skillSourceDirs(repoRoot)) {
    for (const name of listNames(source.dir, 'directory')) {
      if (!SKILL_NAME_PATTERN.test(name)) continue;
      const skillDir = path.join(source.dir, name);
      const filePath = path.join(skillDir, 'SKILL.md');
      if (!fs.existsSync(filePath)) continue;
      const buffer = fs.readFileSync(filePath);
      const text = decodeUtf8(buffer, filePath);
      const { meta } = parseFrontmatter(text);
      let status = 'active';
      try {
        status = readContentStatus(text);
      } catch {
        status = 'deprecated';
      }
      skills.push({
        kind: 'skill',
        name,
        scope: source.scope,
        tracked: source.tracked,
        file: toPosixPath(path.relative(repoRoot, filePath)),
        title: firstHeading(text) || name,
        description: String(meta.description ?? '').trim(),
        status,
        active: status !== 'deprecated',
        builtin: source.scope === 'repo',
        fileHash: sha256(buffer)
      });
    }
  }
  const localSkillNames = new Set(
    skills.filter((skill) => skill.scope === 'local').map((skill) => skill.name)
  );
  const repoNames = new Set(
    skills.filter((skill) => skill.scope === 'repo').map((skill) => skill.name)
  );
  for (const skill of skills) {
    if (skill.scope === 'repo' && localSkillNames.has(skill.name)) {
      skill.shadowedByLocal = true;
    }
    if (skill.scope === 'local' && repoNames.has(skill.name)) {
      skill.overridesBuiltin = true;
    }
  }
  skills.sort((a, b) => {
    const byName = a.name.localeCompare(b.name, 'zh-CN');
    if (byName !== 0) return byName;
    return a.scope === 'local' ? -1 : 1;
  });

  if (fs.existsSync(templatesDir)) {
    for (const name of TEMPLATE_NAMES) {
      const filePath = path.join(templatesDir, `${name}.md`);
      if (!fs.existsSync(filePath)) continue;
      const buffer = fs.readFileSync(filePath);
      const text = decodeUtf8(buffer, filePath);
      templates.push({
        kind: 'template',
        name,
        scope: 'repo',
        builtin: true,
        file: toPosixPath(path.relative(repoRoot, filePath)),
        title: firstHeading(text) || TEMPLATE_TITLES[name] || name,
        fileHash: sha256(buffer)
      });
    }
  }

  return { rules, skills, templates };
}

const TEMPLATE_TITLES = {
  'entry-header': '入口头部',
  'entry-essentials': '必须遵守',
  'entry-index': '工作台索引',
  'codebuddy-frontmatter': 'CodeBuddy 头部',
  'project-block': '项目挂载块'
};

/**
 * 读取单个规则或技能正文。
 * @param {string} repoRoot 仓库根目录
 * @param {{kind?: string, name?: string}} params 内容标识
 * @returns {object} 文件路径、正文与哈希
 */
export function readContent(repoRoot, params = {}) {
  const target = resolveContentFile(repoRoot, params.kind, params.name, params.scope);
  const buffer = fs.readFileSync(target.filePath);
  const content = decodeUtf8(buffer, target.filePath);
  let status = 'active';
  if (target.kind !== 'template') {
    try {
      status = readContentStatus(content);
    } catch {
      status = 'deprecated';
    }
  }

  return {
    kind: target.kind,
    name: target.name,
    scope: target.scope ?? 'repo',
    tracked: target.tracked ?? (target.kind !== 'local'),
    title: firstHeading(content) || target.name,
    file: toPosixPath(path.relative(repoRoot, target.filePath)),
    content,
    status,
    active: status !== 'deprecated',
    fileHash: sha256(buffer),
    isIndex: target.kind === 'rule' && target.name === '00-index',
    builtin: target.kind === 'template' || target.scope === 'repo'
  };
}

/**
 * 校验并保存规则或技能正文；默认只预演。
 * @param {{repoRoot: string, hostname?: string, now?: Date}} ctx 运行上下文
 * @param {{kind?: string, name?: string, content?: string, apply?: boolean, expectedFileHash?: string}} params 保存参数
 * @returns {object} 预演或写入结果
 */
export function saveContent(ctx, params = {}) {
  const target = resolveContentFile(ctx.repoRoot, params.kind, params.name, params.scope);
  if (typeof params.content !== 'string' || params.content.trim() === '') {
    throw new Error('保存内容不能为空');
  }

  const originalBuffer = fs.readFileSync(target.filePath);
  const originalContent = decodeUtf8(originalBuffer, target.filePath);
  const fileHash = sha256(originalBuffer);
  const expected = normalizeHash(params.expectedFileHash);
  if (params.expectedFileHash && !expected) {
    throw new Error('expectedFileHash 必须是完整的 SHA-256 哈希');
  }
  if (params.apply === true && !expected) {
    throw new Error('保存前需要提供读取时的文件哈希（--expected-hash）');
  }
  if (expected && expected !== fileHash) {
    return blockedResult(target, fileHash, '文件在读取后已变化，未保存；请重新加载内容后再编辑');
  }

  const changed = params.content !== originalContent;
  if (!changed) {
    const lint = lintContent(ctx.repoRoot);
    return {
      ...baseResult(target, fileHash),
      status: 'unchanged',
      ok: lint.ok,
      changed: false,
      canApply: false,
      lint: publicLint(lint),
      reason: '内容与当前文件一致，没有需要保存的修改'
    };
  }

  const apply = params.apply === true;
  if (!apply) {
    const lint = lintProposed(ctx.repoRoot, target, params.content);
    return {
      ...baseResult(target, fileHash),
      status: lint.ok ? 'preview' : 'blocked',
      ok: lint.ok,
      changed: true,
      canApply: lint.ok,
      nextHash: sha256(Buffer.from(params.content, 'utf8')),
      lint: publicLint(lint),
      reason: lint.ok ? '预演完成，确认后写入并重建构建' : '内容校验未通过，修复后才能保存'
    };
  }

  const now = ctx.now instanceof Date ? ctx.now : new Date();
  const lock = acquireLock(ctx.repoRoot, { now });

  try {
    const currentBuffer = fs.readFileSync(target.filePath);
    const currentHash = sha256(currentBuffer);
    if (currentHash !== fileHash || (expected && expected !== currentHash)) {
      return blockedResult(
        target,
        currentHash,
        '文件在预演后已变化，未保存；请重新加载内容后再编辑'
      );
    }

    const proposed = Buffer.from(params.content, 'utf8');
    const nextHash = sha256(proposed);
    const lint = lintProposed(ctx.repoRoot, target, params.content);
    if (!lint.ok) {
      return {
        ...baseResult(target, currentHash),
        status: 'blocked',
        ok: false,
        changed: true,
        canApply: false,
        nextHash,
        lint: publicLint(lint),
        reason: '内容校验未通过，未写入；修复后再保存'
      };
    }

    let build;
    try {
      atomicWriteFile(target.filePath, proposed);
      const written = fs.readFileSync(target.filePath);
      if (sha256(written) !== nextHash) {
        throw new Error('写后哈希与提交内容不一致');
      }
      const diskLint = lintContent(ctx.repoRoot);
      if (!diskLint.ok) {
        throw new Error(`写后校验未通过：${diskLint.errors.map(formatIssue).join('；')}`);
      }
      build = summarizeBuild(
        buildWorkbench(ctx.repoRoot, { now, hostname: ctx.hostname }),
        ctx.repoRoot
      );
    } catch (error) {
      restoreFile(target.filePath, originalBuffer);
      restoreBuild(ctx.repoRoot, { now, hostname: ctx.hostname });
      throw new Error(`保存内容失败，已恢复原文件：${error.message}`);
    }

    const appliedResult = {
      ...baseResult(target, nextHash),
      status: 'applied',
      ok: true,
      changed: true,
      canApply: false,
      previousHash: fileHash,
      lint: publicLint(lint),
      build,
      reason: '已保存内容并重建构建'
    };
    appliedResult.log = recordOperations(ctx, [
      {
        action: 'content-save',
        target: toPosixPath(path.relative(ctx.repoRoot, target.filePath)),
        result: 'applied',
        detail: {
          kind: target.kind,
          name: target.name,
          contentHash: build.contentHash
        }
      }
    ]);
    return appliedResult;
  } finally {
    lock.release();
  }
}

/**
 * 预演或设置规则、技能的启用/停用状态；默认只预演。
 * 规则停用时从 00-index.md 移除阅读顺序与文件职责；重新启用时补回。
 * @param {{repoRoot: string, hostname?: string, now?: Date}} ctx 运行上下文
 * @param {{kind?: string, name?: string, status?: string, apply?: boolean, expectedFileHash?: string}} params 参数
 * @returns {object} 预演或写入结果
 */
export function setContentStatus(ctx, params = {}) {
  const target = resolveContentFile(ctx.repoRoot, params.kind, params.name, params.scope);
  if (target.kind === 'template') {
    throw new Error('入口模板没有启用/停用状态');
  }
  if (target.kind === 'rule' && target.name === '00-index') {
    throw new Error('规则索引 00-index.md 不能停用');
  }

  const nextStatus = normalizeContentStatus(params.status);
  if (nextStatus === 'deprecated' && target.scope === 'repo') {
    throw new Error(
      `内置${KIND_LABELS[target.kind]}不能停用；content/ 下内容均为内置，个人${KIND_LABELS[target.kind]}请放到 local 目录`
    );
  }
  const originalBuffer = fs.readFileSync(target.filePath);
  const originalContent = decodeUtf8(originalBuffer, target.filePath);
  const fileHash = sha256(originalBuffer);
  const currentStatus = readContentStatus(originalContent);
  const expected = normalizeHash(params.expectedFileHash);
  if (params.expectedFileHash && !expected) {
    throw new Error('expectedFileHash 必须是完整的 SHA-256 哈希');
  }
  if (params.apply === true && !expected) {
    throw new Error('设置状态前需要提供读取时的文件哈希（--expected-hash）');
  }
  if (expected && expected !== fileHash) {
    return statusBlockedResult(target, {
      fileHash,
      contentStatus: currentStatus,
      reason: '文件在读取后已变化，未修改；请重新加载内容后再操作'
    });
  }

  const ruleIndex =
    target.kind === 'rule' && target.scope === 'repo' ? ruleIndexPaths(ctx.repoRoot) : null;
  const indexOriginal = ruleIndex ? decodeUtf8(fs.readFileSync(ruleIndex.path), ruleIndex.path) : null;
  let indexNext = indexOriginal;
  if (ruleIndex) {
    const fileName = `${target.name}.md`;
    const referenced = indexOriginal.includes(fileName);
    if (nextStatus === 'deprecated' && referenced) {
      indexNext = removeRuleFromIndex(indexOriginal, fileName).text;
    }
    if (nextStatus === 'active' && !referenced) {
      indexNext = insertRuleInIndex(
        indexOriginal,
        fileName,
        firstHeading(originalContent) || target.name
      ).text;
    }
  }
  const indexChanged = ruleIndex ? indexNext !== indexOriginal : false;

  const base = baseResult(target, fileHash);
  if (currentStatus === nextStatus && !indexChanged) {
    const lint = lintContent(ctx.repoRoot);
    return {
      ...base,
      status: 'unchanged',
      ok: lint.ok,
      changed: false,
      canApply: false,
      previousStatus: currentStatus,
      contentStatus: currentStatus,
      indexFile: ruleIndex?.relativeFile ?? null,
      indexChanged: false,
      lint: publicLint(lint),
      reason: '状态与当前文件一致，索引也无需调整'
    };
  }

  const proposed = withContentStatus(originalContent, nextStatus);
  const overrides = { [base.file]: proposed };
  if (indexChanged) overrides[ruleIndex.relativeFile] = indexNext;
  const lint = lintContent(ctx.repoRoot, { overrides });
  const nextHash = sha256(Buffer.from(proposed, 'utf8'));

  if (params.apply !== true) {
    return {
      ...base,
      status: lint.ok ? 'preview' : 'blocked',
      ok: lint.ok,
      changed: true,
      canApply: lint.ok,
      previousStatus: currentStatus,
      contentStatus: nextStatus,
      nextHash,
      indexFile: ruleIndex?.relativeFile ?? null,
      indexChanged,
      lint: publicLint(lint),
      reason: lint.ok
        ? `预演完成：${KIND_LABELS[target.kind]}将改为“${statusLabel(nextStatus)}”，确认后写入并重建构建`
        : '内容校验未通过，修复后才能修改状态'
    };
  }

  const now = ctx.now instanceof Date ? ctx.now : new Date();
  const lock = acquireLock(ctx.repoRoot, { now });

  try {
    const currentBuffer = fs.readFileSync(target.filePath);
    if (sha256(currentBuffer) !== fileHash) {
      return statusBlockedResult(target, {
        fileHash: sha256(currentBuffer),
        contentStatus: currentStatus,
        reason: '文件在预演后已变化，未修改；请重新加载内容后再操作'
      });
    }
    if (!lint.ok) {
      return {
        ...base,
        status: 'blocked',
        ok: false,
        changed: true,
        canApply: false,
        previousStatus: currentStatus,
        contentStatus: nextStatus,
        nextHash,
        indexFile: ruleIndex?.relativeFile ?? null,
        indexChanged,
        lint: publicLint(lint),
        reason: '内容校验未通过，未写入；修复后再修改状态'
      };
    }

    let build;
    try {
      atomicWriteFile(target.filePath, Buffer.from(proposed, 'utf8'));
      if (indexChanged) {
        atomicWriteFile(ruleIndex.path, Buffer.from(indexNext, 'utf8'));
      }
      if (sha256(fs.readFileSync(target.filePath)) !== nextHash) {
        throw new Error('写后哈希与提交内容不一致');
      }
      const diskLint = lintContent(ctx.repoRoot);
      if (!diskLint.ok) {
        throw new Error(`写后校验未通过：${diskLint.errors.map(formatIssue).join('；')}`);
      }
      build = summarizeBuild(
        buildWorkbench(ctx.repoRoot, { now, hostname: ctx.hostname }),
        ctx.repoRoot
      );
    } catch (error) {
      restoreFile(target.filePath, originalBuffer);
      if (indexChanged) {
        restoreFile(ruleIndex.path, Buffer.from(indexOriginal, 'utf8'));
      }
      restoreBuild(ctx.repoRoot, { now, hostname: ctx.hostname });
      throw new Error(`修改状态失败，已恢复原文件：${error.message}`);
    }

    const applied = {
      ...baseResult(target, nextHash),
      status: 'applied',
      ok: true,
      changed: true,
      canApply: false,
      previousStatus: currentStatus,
      contentStatus: nextStatus,
      previousHash: fileHash,
      indexFile: ruleIndex?.relativeFile ?? null,
      indexChanged,
      lint: publicLint(lint),
      build,
      reason: `已把${KIND_LABELS[target.kind]}改为“${statusLabel(nextStatus)}”并重建构建`
    };
    applied.log = recordOperations(ctx, [
      {
        action: 'content-status',
        target: toPosixPath(path.relative(ctx.repoRoot, target.filePath)),
        result: 'applied',
        detail: {
          kind: target.kind,
          name: target.name,
          status: nextStatus,
          contentHash: build.contentHash
        }
      }
    ]);
    return applied;
  } finally {
    lock.release();
  }
}

/**
 * 预演或删除本机规则、技能；内置内容受保护，只能编辑或重置。
 * 删除前把原文件或目录移动到 state/content-trash 备份，再重建构建；默认只预演。
 * @param {{repoRoot: string, hostname?: string, now?: Date}} ctx 运行上下文
 * @param {{kind?: string, name?: string, scope?: string, apply?: boolean, expectedFileHash?: string}} params 参数
 * @returns {object} 预演或删除结果
 */
export function deleteContent(ctx, params = {}) {
  const target = resolveContentFile(ctx.repoRoot, params.kind, params.name, params.scope);
  if (target.kind === 'template') {
    throw new Error('入口模板属于内置内容，不能删除');
  }
  if (target.scope === 'repo') {
    throw new Error(
      `内置${KIND_LABELS[target.kind]}受保护，不能删除；content/ 下内容只能编辑或重置，个人${KIND_LABELS[target.kind]}请放到 local 目录`
    );
  }

  const label = KIND_LABELS[target.kind];
  const originalBuffer = fs.readFileSync(target.filePath);
  const fileHash = sha256(originalBuffer);
  const expected = normalizeHash(params.expectedFileHash);
  if (params.expectedFileHash && !expected) {
    throw new Error('expectedFileHash 必须是完整的 SHA-256 哈希');
  }
  if (params.apply === true && !expected) {
    throw new Error('删除前需要提供读取时的文件哈希（--expected-hash）');
  }

  const base = (hash) => ({
    ...baseResult(target, hash),
    subcommand: 'delete',
    builtin: false
  });

  if (expected && expected !== fileHash) {
    return {
      ...base(fileHash),
      status: 'blocked',
      ok: false,
      changed: false,
      canApply: false,
      reason: '文件在读取后已变化，未删除；请重新加载内容后再操作'
    };
  }

  const now = ctx.now instanceof Date ? ctx.now : new Date();
  const stamp = backupStamp(now);
  const backupRelative = toPosixPath(
    path.join('state', 'content-trash', `${stamp}-${target.kind}-${target.name}`)
  );
  const backupDir = path.join(ctx.repoRoot, backupRelative);
  const sourcePath = target.kind === 'skill' ? path.dirname(target.filePath) : target.filePath;
  const backupPath = target.kind === 'skill' ? path.join(backupDir, target.name) : path.join(backupDir, path.basename(target.filePath));

  if (params.apply !== true) {
    return {
      ...base(fileHash),
      status: 'preview',
      ok: true,
      changed: true,
      canApply: true,
      backupPath: backupRelative,
      reason: `预演完成：将删除本机${label}“${target.name}”，原文件先备份到 ${backupRelative}，确认后重建构建`
    };
  }

  const lock = acquireLock(ctx.repoRoot, { now });
  try {
    const currentBuffer = fs.readFileSync(target.filePath);
    if (sha256(currentBuffer) !== fileHash) {
      return {
        ...base(sha256(currentBuffer)),
        status: 'blocked',
        ok: false,
        changed: false,
        canApply: false,
        reason: '文件在预演后已变化，未删除；请重新加载内容后再操作'
      };
    }

    let build;
    try {
      fs.mkdirSync(backupDir, { recursive: true });
      fs.renameSync(sourcePath, backupPath);
      try {
        const diskLint = lintContent(ctx.repoRoot);
        if (!diskLint.ok) {
          throw new Error(`删除后校验未通过：${diskLint.errors.map(formatIssue).join('；')}`);
        }
        build = summarizeBuild(
          buildWorkbench(ctx.repoRoot, { now, hostname: ctx.hostname }),
          ctx.repoRoot
        );
      } catch (error) {
        try {
          fs.renameSync(backupPath, sourcePath);
        } catch {
          // 回滚移动失败时保留原始错误。
        }
        restoreBuild(ctx.repoRoot, { now, hostname: ctx.hostname });
        throw new Error(`删除${label}失败，已恢复原文件：${error.message}`);
      }
    } catch (error) {
      throw error;
    }

    const applied = {
      ...base(null),
      status: 'applied',
      ok: true,
      changed: true,
      canApply: false,
      backupPath: backupRelative,
      build,
      reason: `已删除本机${label}“${target.name}”并重建构建；原文件备份在 ${backupRelative}`
    };
    applied.log = recordOperations(ctx, [
      {
        action: 'content-delete',
        target: toPosixPath(path.relative(ctx.repoRoot, target.filePath)),
        result: 'applied',
        detail: {
          kind: target.kind,
          name: target.name,
          scope: 'local',
          backupPath: backupRelative,
          contentHash: build.contentHash
        }
      }
    ]);
    return applied;
  } finally {
    lock.release();
  }
}

/**
 * 预演或把内置规则、技能、入口模板重置为 content-defaults 中的默认基准；默认只预演。
 * @param {{repoRoot: string, hostname?: string, now?: Date}} ctx 运行上下文
 * @param {{kind?: string, name?: string, scope?: string, apply?: boolean, expectedFileHash?: string}} params 参数
 * @returns {object} 预演或重置结果
 */
export function resetContent(ctx, params = {}) {
  const target = resolveContentFile(ctx.repoRoot, params.kind, params.name, params.scope);
  if (target.kind !== 'template' && target.scope !== 'repo') {
    throw new Error(`本机${KIND_LABELS[target.kind]}没有出厂基准，不能重置；内置内容指 content/ 下的${KIND_LABELS[target.kind]}`);
  }

  const baselineRelative = baselineFileFor(target.kind, target.name);
  const baselinePath = path.join(ctx.repoRoot, baselineRelative);
  if (!fs.existsSync(baselinePath)) {
    throw new Error(`缺少默认基准文件：${baselineRelative}，请先在仓库维护 content-defaults`);
  }

  const label = KIND_LABELS[target.kind];
  const currentBuffer = fs.readFileSync(target.filePath);
  const currentHash = sha256(currentBuffer);
  const currentContent = decodeUtf8(currentBuffer, target.filePath);
  const baselineBuffer = fs.readFileSync(baselinePath);
  const baselineHash = sha256(baselineBuffer);
  const baselineContent = decodeUtf8(baselineBuffer, baselinePath);
  const expected = normalizeHash(params.expectedFileHash);
  if (params.expectedFileHash && !expected) {
    throw new Error('expectedFileHash 必须是完整的 SHA-256 哈希');
  }
  if (params.apply === true && !expected) {
    throw new Error('重置前需要提供读取时的文件哈希（--expected-hash）');
  }

  const base = (hash) => ({
    ...baseResult(target, hash),
    subcommand: 'reset',
    builtin: true,
    baselineFile: baselineRelative,
    baselineHash
  });

  if (currentContent === baselineContent) {
    const lint = lintContent(ctx.repoRoot);
    return {
      ...base(currentHash),
      status: 'unchanged',
      ok: lint.ok,
      changed: false,
      canApply: false,
      lint: publicLint(lint),
      reason: '当前内容与默认基准一致，无需重置'
    };
  }
  if (expected && expected !== currentHash) {
    return {
      ...base(currentHash),
      status: 'blocked',
      ok: false,
      changed: true,
      canApply: false,
      reason: '文件在读取后已变化，未重置；请重新加载内容后再操作'
    };
  }

  const lint = lintProposed(ctx.repoRoot, target, baselineContent);
  const now = ctx.now instanceof Date ? ctx.now : new Date();
  const stamp = backupStamp(now);
  const backupRelative = toPosixPath(
    path.join('state', 'content-backups', `${stamp}-${target.kind}-${target.name}`, path.basename(target.filePath))
  );

  if (params.apply !== true) {
    return {
      ...base(currentHash),
      status: lint.ok ? 'preview' : 'blocked',
      ok: lint.ok,
      changed: true,
      canApply: lint.ok,
      nextHash: baselineHash,
      backupPath: backupRelative,
      lint: publicLint(lint),
      baselineContent,
      reason: lint.ok
        ? `预演完成：将用默认基准覆盖${label}“${target.name}”，当前文件先备份到 ${backupRelative}，确认后重建构建`
        : '默认基准内容未通过校验，不能重置'
    };
  }

  const lock = acquireLock(ctx.repoRoot, { now });
  try {
    const latestBuffer = fs.readFileSync(target.filePath);
    if (sha256(latestBuffer) !== currentHash) {
      return {
        ...base(sha256(latestBuffer)),
        status: 'blocked',
        ok: false,
        changed: true,
        canApply: false,
        reason: '文件在预演后已变化，未重置；请重新加载内容后再操作'
      };
    }
    if (!lint.ok) {
      return {
        ...base(currentHash),
        status: 'blocked',
        ok: false,
        changed: true,
        canApply: false,
        lint: publicLint(lint),
        reason: '默认基准内容未通过校验，未重置'
      };
    }

    let build;
    try {
      const backupPath = path.join(ctx.repoRoot, backupRelative);
      fs.mkdirSync(path.dirname(backupPath), { recursive: true });
      fs.writeFileSync(backupPath, latestBuffer);
      atomicWriteFile(target.filePath, baselineBuffer);
      if (sha256(fs.readFileSync(target.filePath)) !== baselineHash) {
        throw new Error('写后哈希与默认基准不一致');
      }
      const diskLint = lintContent(ctx.repoRoot);
      if (!diskLint.ok) {
        throw new Error(`重置后校验未通过：${diskLint.errors.map(formatIssue).join('；')}`);
      }
      build = summarizeBuild(
        buildWorkbench(ctx.repoRoot, { now, hostname: ctx.hostname }),
        ctx.repoRoot
      );
    } catch (error) {
      restoreFile(target.filePath, latestBuffer);
      restoreBuild(ctx.repoRoot, { now, hostname: ctx.hostname });
      throw new Error(`重置${label}失败，已恢复原文件：${error.message}`);
    }

    const applied = {
      ...base(baselineHash),
      status: 'applied',
      ok: true,
      changed: true,
      canApply: false,
      previousHash: currentHash,
      backupPath: backupRelative,
      lint: publicLint(lint),
      build,
      reason: `已把${label}“${target.name}”重置为默认基准并重建构建；原文件备份在 ${backupRelative}`
    };
    applied.log = recordOperations(ctx, [
      {
        action: 'content-reset',
        target: toPosixPath(path.relative(ctx.repoRoot, target.filePath)),
        result: 'applied',
        detail: {
          kind: target.kind,
          name: target.name,
          baselineFile: baselineRelative,
          backupPath: backupRelative,
          contentHash: build.contentHash
        }
      }
    ]);
    return applied;
  } finally {
    lock.release();
  }
}

function backupStamp(now) {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function baselineFileFor(kind, name) {
  if (kind === 'rule') return path.posix.join('content-defaults', 'rules', `${name}.md`);
  if (kind === 'skill') return path.posix.join('content-defaults', 'skills', name, 'SKILL.md');
  return path.posix.join('content-defaults', 'templates', `${name}.md`);
}

function statusBlockedResult(target, { fileHash, contentStatus, reason }) {
  return {
    ...baseResult(target, fileHash),
    status: 'blocked',
    ok: false,
    changed: false,
    canApply: false,
    previousStatus: contentStatus,
    contentStatus,
    reason
  };
}

function statusLabel(value) {
  return value === 'deprecated' ? '已停用' : '启用';
}

function ruleIndexPaths(repoRoot) {
  const filePath = path.join(repoRoot, 'content', 'rules', '00-index.md');
  if (!fs.existsSync(filePath)) {
    throw new Error('缺少 content/rules/00-index.md，无法同步规则索引');
  }
  return { path: filePath, relativeFile: toPosixPath(path.relative(repoRoot, filePath)) };
}

function resolveContentFile(repoRoot, kind, name, scope) {
  if (!Object.hasOwn(KIND_LABELS, kind)) {
    throw new Error(`内容类型必须是 rule、skill 或 template，收到：${kind ?? '（未指定）'}`);
  }

  const requestedScope = typeof scope === 'string' && scope.trim() !== '' ? scope.trim() : null;
  if (requestedScope && !['repo', 'local'].includes(requestedScope)) {
    throw new Error(`scope 只能是 repo 或 local，收到：${scope}`);
  }

  const value = String(name ?? '').trim();
  if (kind === 'rule') {
    if (RULE_NAME_PATTERN.test(value)) {
      if (requestedScope === 'local') {
        throw new Error(`仓库规则 ${value} 不属于 local/rules`);
      }
      const filePath = path.join(repoRoot, 'content', 'rules', `${value}.md`);
      if (!fs.existsSync(filePath)) {
        throw new Error(
          `找不到规则文件：content/rules/${value}.md；本机规则不带两位编号，名称形如 local-notes`
        );
      }
      return { repoRoot, kind, name: value, scope: 'repo', tracked: true, filePath };
    }

    if (!LOCAL_RULE_NAME_PATTERN.test(value)) {
      throw new Error(
        '规则名称应为“两位编号-小写短横线”（仓库规则）或“小写短横线”（本机规则），例如 04-storage 或 local-notes'
      );
    }
    if (requestedScope === 'repo') {
      throw new Error(`本机规则 ${value} 不属于 content/rules`);
    }
    const filePath = path.join(repoRoot, 'local', 'rules', `${value}.md`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`找不到规则文件：content/rules/${value}.md 或 local/rules/${value}.md`);
    }
    return { repoRoot, kind, name: value, scope: 'local', tracked: false, filePath };
  }

  if (kind === 'template') {
    if (!TEMPLATE_NAMES.has(value)) {
      throw new Error(`入口模板名称必须是以下之一：${[...TEMPLATE_NAMES].join('、')}`);
    }
    const filePath = path.join(repoRoot, 'content', 'templates', `${value}.md`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`找不到入口模板文件：content/templates/${value}.md`);
    }
    return { repoRoot, kind, name: value, scope: 'repo', tracked: true, filePath };
  }

  if (!SKILL_NAME_PATTERN.test(value)) {
    throw new Error('技能名称只能使用小写字母、数字和短横线');
  }
  const candidates = skillSourceDirs(repoRoot, { includeMissing: true }).map((source) => ({
    scope: source.scope,
    tracked: source.tracked,
    filePath: path.join(source.dir, value, 'SKILL.md')
  }));
  const ordered = [...candidates].sort((a, b) => (a.scope === 'local' ? -1 : 1) - (b.scope === 'local' ? -1 : 1));
  const scoped = requestedScope ? ordered.filter((candidate) => candidate.scope === requestedScope) : ordered;
  const hit = scoped.find((candidate) => fs.existsSync(candidate.filePath));
  if (!hit) {
    throw new Error(`找不到技能文件：content/skills/${value}/SKILL.md 或 local/skills/${value}/SKILL.md`);
  }
  return {
    repoRoot,
    kind,
    name: value,
    scope: hit.scope,
    tracked: hit.tracked,
    filePath: hit.filePath
  };
}

function lintProposed(repoRoot, target, content) {
  const file = toPosixPath(path.relative(repoRoot, target.filePath));
  return lintContent(repoRoot, { overrides: { [file]: content } });
}

function baseResult(target, fileHash) {
  return {
    subcommand: 'save',
    kind: target.kind,
    name: target.name,
    scope: target.scope ?? null,
    tracked: target.tracked ?? null,
    label: KIND_LABELS[target.kind],
    file: toPosixPath(path.relative(target.repoRoot, target.filePath)),
    fileHash
  };
}

function blockedResult(target, fileHash, reason) {
  return {
    ...baseResult(target, fileHash),
    status: 'blocked',
    ok: false,
    changed: false,
    canApply: false,
    reason
  };
}

function publicLint(lint) {
  return { ok: lint.ok, errors: lint.errors, warnings: lint.warnings };
}

function summarizeBuild(built, repoRoot) {
  return {
    contentHash: built.contentHash,
    blockHash: built.blockHash,
    generatedAt: built.generatedAt,
    rebuilt: built.rebuilt === true,
    entry: toPosixPath(path.relative(repoRoot, built.entryPath))
  };
}

function restoreFile(filePath, buffer) {
  try {
    atomicWriteFile(filePath, buffer);
  } catch {
    // 恢复失败时保留原始错误，原文件内容仍在内存中。
  }
}

function restoreBuild(repoRoot, options) {
  try {
    buildWorkbench(repoRoot, options);
  } catch {
    // 构建产物恢复失败不覆盖保存失败的原始错误。
  }
}

function decodeUtf8(buffer, filePath) {
  const text = buffer.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(buffer)) {
    throw new Error(`文件不是有效的 UTF-8 文本：${filePath}`);
  }
  return text;
}

function normalizeHash(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const normalized = value.trim().toLowerCase().replace(/^sha256:/, '');
  return /^[0-9a-f]{64}$/.test(normalized) ? `sha256:${normalized}` : null;
}

function firstHeading(text) {
  const match = /^#\s+(.+)$/m.exec(text);
  return match ? match[1].trim() : '';
}

function listNames(directory, type) {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => (type === 'file' ? entry.isFile() : entry.isDirectory()))
    .map((entry) => entry.name)
    .sort();
}

function formatIssue(issue) {
  return `${issue.file}：${issue.message}`;
}
