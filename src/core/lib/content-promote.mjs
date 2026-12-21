import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lintContent } from './content-checks.mjs';
import { readContentStatus } from './content-status.mjs';
import { buildWorkbench } from './entry-builder.mjs';
import { atomicWriteFile } from './fs-safe.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { loadMachine } from './machine.mjs';
import { toPosixPath } from './paths.mjs';
import { createRule } from './scaffold.mjs';

const LOCAL_RULE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RULE_FILE_PATTERN = /^(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 静态脱敏规则；block 命中会阻止迁移，warn 只提示。测试会钉死类型清单，新增规则必须同步用例。 */
export const STATIC_AUDIT_RULES = [
  {
    type: '盘符绝对路径',
    severity: 'block',
    pattern: /(?<![A-Za-z0-9_])[A-Za-z]:[\\/]/g
  },
  {
    type: 'UNC 网络路径',
    severity: 'block',
    pattern: /(?<![A-Za-z0-9_])\\\\[A-Za-z0-9._-]+\\/g
  },
  {
    type: '邮箱地址',
    severity: 'block',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g
  },
  {
    type: '手机号',
    severity: 'block',
    pattern: /(?<!\d)1[3-9]\d{9}(?!\d)/g
  },
  {
    type: '令牌或密钥',
    severity: 'block',
    pattern:
      /(?:api[_-]?key|access[_-]?key|secret|token|password|passwd)\s*[:=：]\s*[^\s"'`]{4,}/gi
  },
  {
    type: '已知令牌格式',
    severity: 'block',
    pattern: /\b(?:sk-[A-Za-z0-9]{10,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g
  },
  {
    type: '私钥块',
    severity: 'block',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g
  },
  {
    type: 'IP 地址',
    severity: 'warn',
    pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
    accept: (match) => match.split('.').every((part) => Number(part) <= 255)
  },
  {
    type: '疑似账号或实例 ID',
    severity: 'warn',
    pattern: /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g
  }
];

/**
 * 自动审计覆盖不到的盲区；每次迁移都必须逐项人工确认。
 * 测试会钉死清单，新增盲区类型必须同步用例。
 */
export const MANUAL_REVIEW_ITEMS = [
  {
    id: 'customer-project',
    title: '客户与项目',
    detail: '客户名称、项目代号、合同/投标/报价、未公开的进度或数据。'
  },
  {
    id: 'internal-system',
    title: '内部系统与网络',
    detail: '内部系统名、内网域名、非本机主机名、拓扑、端口用途。'
  },
  {
    id: 'personal-info',
    title: '他人个人信息',
    detail: '同事姓名、工号、手机号、邮箱、聊天记录、照片。'
  },
  {
    id: 'media',
    title: '图片与截图',
    detail: '图片、截图、录屏中的文字、界面、水印和人员信息。'
  },
  {
    id: 'binary',
    title: '二进制附件',
    detail: 'docx/pdf/xlsx/zip/图片等已跳过扫描，需逐个打开确认。'
  },
  {
    id: 'credentials',
    title: '未识别凭据',
    detail: '未匹配规则的口令、Cookie、会话、二维码、配置片段。'
  },
  {
    id: 'business-data',
    title: '业务数据与代码',
    detail: '真实业务数据、数据库连接、内部接口、硬编码 AppID/租户 ID。'
  }
];

/**
 * 把本机规则或技能迁移到仓库来源。
 * 默认只预演：给出目标位置、编号/索引变更、脱敏扫描结果、人工确认清单和将删除的本地副本；
 * `apply` 仅在脱敏零阻断、目标不存在、内容启用且显式确认盲区后写入，失败会回滚。
 * @param {{repoRoot: string, hostname?: string, now?: Date}} ctx 运行上下文
 * @param {{kind?: string, name?: string, apply?: boolean, confirmManual?: boolean}} params 参数
 * @returns {object} 迁移计划或执行结果
 */
export function promoteContent(ctx, params = {}) {
  const kind = String(params.kind ?? '').trim();
  const name = String(params.name ?? '').trim();
  if (kind !== 'rule' && kind !== 'skill') {
    throw new Error('迁移类型只能是 rule 或 skill');
  }

  const plan = buildPlan(ctx.repoRoot, { kind, name, hostname: ctx.hostname });
  plan.manualReview.confirmed = params.confirmManual === true;
  if (params.apply !== true) return plan;
  if (!plan.canApply) {
    return { ...plan, dryRun: false, applied: false, status: 'blocked', reason: plan.reason };
  }
  if (params.confirmManual !== true) {
    return {
      ...plan,
      dryRun: false,
      applied: false,
      status: 'manual-review',
      reason: `自动检查通过，但还需人工逐项确认 ${MANUAL_REVIEW_ITEMS.length} 类盲区；确认后加 --confirm-manual 再执行`
    };
  }

  const result =
    kind === 'rule' ? applyRule(ctx, plan) : applySkill(ctx, plan);
  return result;
}

function buildPlan(repoRoot, { kind, name, hostname }) {
  if (kind === 'rule') {
    if (!LOCAL_RULE_NAME_PATTERN.test(name)) {
      throw new Error('本机规则名称应为小写短横线格式，例如 local-notes');
    }
    if (/^\d{2}-/.test(name)) {
      throw new Error('本机规则名称不带两位编号，编号由迁移时分配');
    }
  } else if (!SKILL_NAME_PATTERN.test(name)) {
    throw new Error('技能名称应为小写短横线格式，例如 local-skill');
  }

  const source =
    kind === 'rule'
      ? path.join(repoRoot, 'local', 'rules', `${name}.md`)
      : path.join(repoRoot, 'local', 'skills', name);
  if (!fs.existsSync(source) || (kind === 'skill' && !fs.existsSync(path.join(source, 'SKILL.md')))) {
    throw new Error(
      kind === 'rule'
        ? `找不到本机规则：local/rules/${name}.md`
        : `找不到本机技能：local/skills/${name}/SKILL.md`
    );
  }

  const audit = auditLocalContent(repoRoot, { kind, name, source, hostname });
  const status = readLocalStatus(kind, source);
  let target;
  let conflict = false;
  let numbering = null;
  let files = [];

  if (kind === 'rule') {
    const repoRules = path.join(repoRoot, 'content', 'rules');
    if (!fs.existsSync(repoRules)) throw new Error('缺少 content/rules 目录，请先修复仓库结构');
    const existing = fs
      .readdirSync(repoRules, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name);
    conflict = existing.some((fileName) => RULE_FILE_PATTERN.exec(fileName)?.[2] === name);
    const numbers = existing
      .map((fileName) => Number(RULE_FILE_PATTERN.exec(fileName)?.[1] ?? 0))
      .filter((number) => number > 0);
    const nextNumber = Math.max(0, ...numbers) + 1;
    if (nextNumber > 99) throw new Error('规则编号已用尽（最多 99 个）');
    numbering = String(nextNumber).padStart(2, '0');
    target = path.join(repoRules, `${numbering}-${name}.md`);
  } else {
    target = path.join(repoRoot, 'content', 'skills', name);
    conflict = fs.existsSync(target);
    files = collectFiles(source).map((file) => toPosixPath(path.relative(source, file)));
  }

  const reasons = [];
  if (status === 'deprecated') reasons.push('内容已停用，先在 local 来源启用再迁移');
  if (conflict) {
    reasons.push(
      kind === 'rule'
        ? `仓库已存在同 slug 规则：content/rules/${numbering}-${name}.md`
        : `仓库已存在同名技能：content/skills/${name}`
    );
  }
  if (audit.blocking > 0) {
    reasons.push(`脱敏检查命中 ${audit.blocking} 处阻断项，先修改本机内容再迁移`);
  }

  return {
    subcommand: 'promote',
    dryRun: true,
    applied: false,
    kind,
    name,
    status: 'preview',
    source: {
      scope: 'local',
      file:
        kind === 'rule'
          ? `local/rules/${name}.md`
          : `local/skills/${name}/`
    },
    target: {
      scope: 'repo',
      file: toPosixPath(path.relative(repoRoot, target)),
      exists: conflict
    },
    title: kind === 'rule' ? readRuleTitle(source) || name : name,
    numbering,
    files,
    contentStatus: status,
    audit,
    manualReview: {
      required: true,
      confirmed: false,
      items: MANUAL_REVIEW_ITEMS,
      skippedBinaryFiles: audit.skipped
    },
    canApply: reasons.length === 0,
    reason:
      reasons.length === 0
        ? `自动检查通过，仍需人工确认 ${MANUAL_REVIEW_ITEMS.length} 类盲区`
        : reasons.join('；')
  };
}

function applyRule(ctx, plan) {
  const repoRoot = ctx.repoRoot;
  const localPath = path.join(repoRoot, 'local', 'rules', `${plan.name}.md`);
  const targetPath = path.join(repoRoot, plan.target.file);
  const indexPath = path.join(repoRoot, 'content', 'rules', '00-index.md');
  const text = fs.readFileSync(localPath, 'utf8');
  const indexBefore = fs.existsSync(indexPath) ? fs.readFileSync(indexPath) : null;

  let created = null;
  let removed = false;
  try {
    created = createRule(repoRoot, {
      slug: plan.name,
      title: plan.title,
      scope: 'repo',
      dryRun: false
    });
    if (created.file !== plan.target.file) {
      throw new Error(
        `迁移目标已变化：预演为 ${plan.target.file}，实际为 ${created.file}；请重新预演`
      );
    }
    atomicWriteFile(targetPath, text, 'utf8');
    fs.rmSync(localPath, { force: true });
    removed = true;

    const lint = lintContent(repoRoot);
    if (!lint.ok) {
      throw new Error(`迁移后内容校验未通过：${lint.errors[0]?.message ?? '未知错误'}`);
    }
    const built = buildWorkbench(repoRoot, buildOptions(ctx));
    return {
      ...plan,
      dryRun: false,
      applied: true,
      status: 'applied',
      canApply: true,
      reason: '已迁移到仓库，本地副本已删除',
      removedLocal: true,
      build: summarizeBuild(repoRoot, built)
    };
  } catch (error) {
    rollbackRule({ repoRoot, targetPath, localPath, text, indexBefore, created, removed });
    throw new Error(`迁移失败，已回滚：${error.message}`);
  }
}

function rollbackRule({ repoRoot, targetPath, localPath, text, indexBefore, created, removed }) {
  if (created?.path) fs.rmSync(created.path, { force: true });
  fs.rmSync(targetPath, { force: true });
  if (indexBefore) atomicWriteFile(path.join(repoRoot, 'content', 'rules', '00-index.md'), indexBefore);
  if (removed || !fs.existsSync(localPath)) {
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    atomicWriteFile(localPath, text, 'utf8');
  }
  try {
    buildWorkbench(repoRoot, { now: new Date() });
  } catch {
    // 回滚构建失败不覆盖迁移失败的原始错误。
  }
}

function applySkill(ctx, plan) {
  const repoRoot = ctx.repoRoot;
  const sourceDir = path.join(repoRoot, 'local', 'skills', plan.name);
  const targetDir = path.join(repoRoot, plan.target.file);
  const backupRoot = path.join(repoRoot, 'state', 'promote-backups');
  const backupDir = path.join(backupRoot, `${plan.name}-${Date.now()}`);

  fs.mkdirSync(backupRoot, { recursive: true });
  fs.cpSync(sourceDir, backupDir, { recursive: true });
  let removed = false;

  try {
    fs.mkdirSync(path.dirname(targetDir), { recursive: true });
    fs.cpSync(sourceDir, targetDir, { recursive: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    removed = true;

    const lint = lintContent(repoRoot);
    if (!lint.ok) {
      throw new Error(`迁移后内容校验未通过：${lint.errors[0]?.message ?? '未知错误'}`);
    }
    const built = buildWorkbench(repoRoot, buildOptions(ctx));
    try {
      fs.rmSync(backupDir, { recursive: true, force: true });
    } catch {
      // 备份清理失败不影响已经完成的迁移。
    }
    return {
      ...plan,
      dryRun: false,
      applied: true,
      status: 'applied',
      canApply: true,
      reason: '已迁移到仓库，本地副本已删除',
      removedLocal: true,
      build: summarizeBuild(repoRoot, built)
    };
  } catch (error) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    if (removed) {
      try {
        fs.mkdirSync(path.dirname(sourceDir), { recursive: true });
        fs.cpSync(backupDir, sourceDir, { recursive: true });
      } catch (restoreError) {
        throw new Error(
          `迁移失败，且本机副本恢复失败：${restoreError.message}；备份在 ${toPosixPath(
            path.relative(repoRoot, backupDir)
          )}`
        );
      }
    }
    fs.rmSync(backupDir, { recursive: true, force: true });
    try {
      buildWorkbench(repoRoot, { now: new Date() });
    } catch {
      // 回滚构建失败不覆盖迁移失败的原始错误。
    }
    throw new Error(`迁移失败，已回滚：${error.message}`);
  }
}

function auditLocalContent(repoRoot, { kind, name, source, hostname }) {
  const files =
    kind === 'rule' ? [source] : collectFiles(source);
  const dynamicRules = buildDynamicRules({ repoRoot, hostname });
  const findings = [];
  const skipped = [];

  for (const file of files) {
    const buffer = fs.readFileSync(file);
    if (buffer.includes(0)) {
      skipped.push(toPosixPath(path.relative(repoRoot, file)));
      continue;
    }
    const text = buffer.toString('utf8');
    for (const rule of [...STATIC_AUDIT_RULES, ...dynamicRules]) {
      rule.pattern.lastIndex = 0;
      for (const match of text.matchAll(rule.pattern)) {
        if (rule.accept && !rule.accept(match[0])) continue;
        const index = match.index ?? 0;
        const before = text.slice(0, index);
        const line = before.split('\n').length;
        const column = index - before.lastIndexOf('\n');
        findings.push({
          file: toPosixPath(path.relative(repoRoot, file)),
          line,
          column,
          type: rule.type,
          severity: rule.severity,
          sample: redactSample(rule.type, match[0])
        });
      }
    }
  }

  const unique = [];
  const seen = new Set();
  for (const finding of findings) {
    const key = `${finding.file}:${finding.line}:${finding.column}:${finding.type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(finding);
  }
  unique.sort((a, b) =>
    a.file === b.file ? a.line - b.line || a.column - b.column : a.file.localeCompare(b.file, 'zh-CN')
  );

  return {
    findings: unique,
    blocking: unique.filter((finding) => finding.severity === 'block').length,
    warnings: unique.filter((finding) => finding.severity === 'warn').length,
    passed: unique.every((finding) => finding.severity !== 'block'),
    skipped
  };
}

function buildDynamicRules({ repoRoot, hostname }) {
  const rules = [];
  const host = resolveHost(repoRoot, hostname);
  if (host && host.length >= 4) {
    rules.push({ type: '本机主机名', severity: 'block', pattern: new RegExp(escapeRegExp(host), 'gi') });
  }
  const username = os.userInfo().username;
  if (username && username.length >= 3) {
    rules.push({
      type: '本机用户名',
      severity: 'block',
      pattern: new RegExp(escapeRegExp(username), 'gi')
    });
  }
  return rules;
}

function resolveHost(repoRoot, hostname) {
  try {
    return String(loadMachine(repoRoot, hostname).host ?? '').trim();
  } catch {
    return String(hostname ?? os.hostname()).trim();
  }
}

function collectFiles(dir) {
  const files = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile()) files.push(absolute);
    }
  };
  walk(dir);
  return files;
}

function readLocalStatus(kind, source) {
  const file = kind === 'rule' ? source : path.join(source, 'SKILL.md');
  try {
    return readContentStatus(fs.readFileSync(file, 'utf8'));
  } catch {
    return 'deprecated';
  }
}

function readRuleTitle(file) {
  const text = fs.readFileSync(file, 'utf8');
  const { meta } = parseFrontmatter(text);
  const frontmatterTitle = String(meta.title ?? '').trim();
  if (frontmatterTitle) return frontmatterTitle;
  const match = /^#\s+(.+)$/m.exec(text);
  return match ? match[1].trim() : '';
}

function redactSample(type, match) {
  if (type.includes('令牌') || type.includes('密钥')) return `${match.slice(0, 4)}***`;
  if (type === '邮箱地址') {
    const [local, domain] = match.split('@');
    return `${local.slice(0, 1)}***@${domain}`;
  }
  if (type === '手机号') return `${match.slice(0, 3)}****${match.slice(-4)}`;
  return match.length > 80 ? `${match.slice(0, 77)}...` : match;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildOptions(ctx) {
  return {
    now: ctx.now instanceof Date ? ctx.now : new Date(),
    hostname: ctx.hostname
  };
}

function summarizeBuild(repoRoot, built) {
  return {
    contentHash: built.contentHash,
    blockHash: built.blockHash,
    generatedAt: built.generatedAt,
    rebuilt: built.rebuilt === true,
    entry: toPosixPath(path.relative(repoRoot, built.entryPath))
  };
}
