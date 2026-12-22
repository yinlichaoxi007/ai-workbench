import fs from 'node:fs';
import path from 'node:path';
import { lintContent } from '../lib/content-checks.mjs';
import { deleteContent, listContent, readContent, resetContent, saveContent, setContentStatus } from '../lib/content-editor.mjs';
import { promoteContent } from '../lib/content-promote.mjs';
import { buildWorkbench } from '../lib/entry-builder.mjs';
import { atomicWriteFile } from '../lib/fs-safe.mjs';
import { recordOperations } from '../lib/operation-log.mjs';
import { createRule, createSkill } from '../lib/scaffold.mjs';
import { toPosixPath } from '../lib/paths.mjs';

/**
 * 执行 content 子命令：lint、list、read、save、status、promote、new-rule、new-skill。
 * @param {{repoRoot: string, hostname?: string, now?: Date}} ctx 运行上下文
 * @param {{positionals?: string[], title?: string, description?: string, content?: string, apply?: boolean, confirmManual?: boolean, build?: boolean, expectedFileHash?: string, dryRun?: boolean}} params 参数
 * @returns {Promise<object>} 子命令结果
 */
export async function run(ctx, params = {}) {
  const positionals = params.positionals ?? [];
  const [subcommand, target, name] = positionals;

  switch (subcommand) {
    case 'lint':
      return { subcommand: 'lint', ...lintContent(ctx.repoRoot) };
    case 'list':
      return { subcommand: 'list', ...listContent(ctx.repoRoot) };
    case 'read':
      if (!target || !name) {
        throw new Error('用法：aiwb content read <rule|skill|template> <名称> [--scope repo|local]');
      }
      return {
        subcommand: 'read',
        ...readContent(ctx.repoRoot, { kind: target, name, scope: params.scope })
      };
    case 'save':
      if (!target || !name) {
        throw new Error(
          '用法：aiwb content save <rule|skill|template> <名称> --content-file <路径> [--scope repo|local] [--apply] [--expected-hash <哈希>]'
        );
      }
      return saveContent(ctx, {
        kind: target,
        name,
        scope: params.scope,
        content: readSubmittedContent(params),
        apply: params.apply === true,
        expectedFileHash: params.expectedFileHash
      });
    case 'status':
      if (!target || !name) {
        throw new Error(
          '用法：aiwb content status <rule|skill> <名称> --status active|deprecated [--scope repo|local] [--apply] [--expected-hash <哈希>]'
        );
      }
      return setContentStatus(ctx, {
        kind: target,
        name,
        scope: params.scope,
        status: params.status,
        apply: params.apply === true,
        expectedFileHash: params.expectedFileHash
      });
    case 'delete':
      if (!target || !name) {
        throw new Error(
          '用法：aiwb content delete <rule|skill> <名称> [--scope local] [--apply --expected-hash <哈希>]'
        );
      }
      return deleteContent(ctx, {
        kind: target,
        name,
        scope: params.scope,
        apply: params.apply === true,
        expectedFileHash: params.expectedFileHash
      });
    case 'reset':
      if (!target || !name) {
        throw new Error(
          '用法：aiwb content reset <rule|skill|template> <名称> [--scope repo] [--apply --expected-hash <哈希>]'
        );
      }
      return resetContent(ctx, {
        kind: target,
        name,
        scope: params.scope,
        apply: params.apply === true,
        expectedFileHash: params.expectedFileHash
      });
    case 'promote': {
      if (!target || !name) {
        throw new Error(
          '用法：aiwb content promote <rule|skill> <名称> [--apply --confirm-manual]'
        );
      }
      const result = promoteContent(ctx, {
        kind: target,
        name,
        apply: params.apply === true,
        confirmManual: params.confirmManual === true
      });
      if (!result.applied) return result;
      return {
        ...result,
        log: recordOperations(ctx, [
          {
            action: 'content-promote',
            target: result.target.file,
            result: 'promoted',
            detail: {
              kind: result.kind,
              name: result.name,
              from: result.source.file,
              to: result.target.file,
              blocking: result.audit.blocking,
              warnings: result.audit.warnings,
              skippedBinaryFiles: result.manualReview.skippedBinaryFiles.length,
              build: Boolean(result.build)
            }
          }
        ])
      };
    }
    case 'new-rule':
      if (!target) {
        throw new Error(
          '用法：aiwb content new-rule <slug> [--local] [--title "标题"] [--dry-run] [--build]'
        );
      }
      return createRuleAction(ctx, params, target);
    case 'new-skill':
      if (!target) {
        throw new Error(
          '用法：aiwb content new-skill <name> --description "触发场景" [--local] [--title "标题"] [--dry-run] [--build]'
        );
      }
      return createSkillAction(ctx, params, target);
    default:
      throw new Error(
        '用法：aiwb content <lint|list|read|save|status|delete|reset|promote|new-rule|new-skill> ...'
      );
  }
}

function readSubmittedContent(params) {
  if (typeof params.content === 'string') return params.content;
  if (typeof params.contentFile === 'string') {
    return fs.readFileSync(params.contentFile, 'utf8');
  }
  throw new Error('保存内容需要 --content-file 指向完整正文，或在 GUI 编辑器中提交正文');
}

function createRuleAction(ctx, params, slug) {
  const rulesDir = path.join(ctx.repoRoot, 'content', 'rules');
  const indexPath = path.join(rulesDir, '00-index.md');
  const indexBefore = fs.existsSync(indexPath) ? fs.readFileSync(indexPath) : null;
  const result = createRule(ctx.repoRoot, {
    slug,
    title: params.title,
    scope: params.local === true ? 'local' : 'repo',
    dryRun: params.dryRun === true
  });
  return buildAfterCreate(ctx, params, result, () => {
    fs.rmSync(result.path, { force: true });
    if (result.scope === 'repo' && indexBefore) atomicWriteFile(indexPath, indexBefore);
  });
}

function createSkillAction(ctx, params, name) {
  const result = createSkill(ctx.repoRoot, {
    name,
    title: params.title,
    description: params.description,
    scope: params.local === true ? 'local' : 'repo',
    dryRun: params.dryRun === true
  });
  return buildAfterCreate(ctx, params, result, () => {
    fs.rmSync(path.dirname(result.path), { recursive: true, force: true });
  });
}

function buildAfterCreate(ctx, params, result, rollback) {
  if (result.dryRun) return result;
  if (params.build !== true) {
    return { ...result, log: recordOperations(ctx, [createLogEntry(result, false)]) };
  }

  try {
    const built = {
      ...result,
      build: summarizeBuild(ctx, buildWorkbench(ctx.repoRoot, buildOptions(ctx)))
    };
    return { ...built, log: recordOperations(ctx, [createLogEntry(result, true)]) };
  } catch (error) {
    rollback();
    try {
      buildWorkbench(ctx.repoRoot, buildOptions(ctx));
    } catch {
      // 回滚构建失败不覆盖创建失败的原始错误。
    }
    throw new Error(`创建内容失败，已回滚：${error.message}`);
  }
}

function createLogEntry(result, build) {
  return {
    action: 'content-create',
    target: result.file,
    result: 'created',
    detail: {
      kind: result.subcommand === 'new-rule' ? 'rule' : 'skill',
      name: result.name ?? path.basename(result.file, '.md'),
      build
    }
  };
}

function buildOptions(ctx) {
  return {
    now: ctx.now instanceof Date ? ctx.now : new Date(),
    hostname: ctx.hostname
  };
}

function summarizeBuild(ctx, built) {
  return {
    contentHash: built.contentHash,
    blockHash: built.blockHash,
    generatedAt: built.generatedAt,
    rebuilt: built.rebuilt === true,
    entry: toPosixPath(path.relative(ctx.repoRoot, built.entryPath))
  };
}
