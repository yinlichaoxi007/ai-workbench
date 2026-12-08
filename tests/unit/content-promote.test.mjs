import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lintContent } from '../../src/core/lib/content-checks.mjs';
import { promoteContent } from '../../src/core/lib/content-promote.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function makeRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-promote-'));
  const repo = path.join(root, 'repo');
  const globalRoot = path.join(root, 'global');
  const projectsRoot = path.join(root, 'projects');

  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(globalRoot, { recursive: true });
  fs.mkdirSync(projectsRoot, { recursive: true });
  fs.cpSync(path.join(repoRoot, 'content'), path.join(repo, 'content'), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'VERSION'), path.join(repo, 'VERSION'));
  fs.mkdirSync(path.join(repo, 'machines'), { recursive: true });
  fs.writeFileSync(
    path.join(repo, 'machines', 'test-host.md'),
    [
      '---',
      'host: test-host',
      '---',
      '',
      '## 路径',
      '',
      `- 项目父级：${projectsRoot}`,
      `- 全局工作台：${globalRoot}`,
      '',
      '## 项目清单',
      '',
      '| 名称 | 路径 | 技术栈 | 构建/测试 | 备注 |',
      '|---|---|---|---|---|',
      ''
    ].join('\n'),
    'utf8'
  );

  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    repo,
    ctx: { repoRoot: repo, hostname: 'test-host', now: new Date('2026-12-08T00:00:00Z') }
  };
}

function writeLocalRule(repo, name, content) {
  const dir = path.join(repo, 'local', 'rules');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.md`), content, 'utf8');
}

function writeLocalSkill(repo, name, { content, files = {} }) {
  const dir = path.join(repo, 'local', 'skills', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), content, 'utf8');
  for (const [fileName, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, fileName)), { recursive: true });
    fs.writeFileSync(path.join(dir, fileName), text, 'utf8');
  }
}

const CLEAN_SKILL = [
  '---',
  'name: local-skill',
  'description: 当需要验证本机技能迁移到仓库的完整流程时使用',
  '---',
  '',
  '# 本机技能',
  '',
  '- 仅在迁移测试中使用。',
  ''
].join('\n');

test('规则迁移预演给出编号与目标，不写文件', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalRule(repo, 'local-notes', '# 本机备注\n\n- 路径见机器档案。\n');

  const plan = promoteContent(ctx, { kind: 'rule', name: 'local-notes' });
  assert.equal(plan.status, 'preview');
  assert.equal(plan.applied, false);
  assert.equal(plan.source.file, 'local/rules/local-notes.md');
  assert.equal(plan.target.file, 'content/rules/05-local-notes.md');
  assert.equal(plan.numbering, '05');
  assert.equal(plan.audit.blocking, 0);
  assert.equal(plan.canApply, true);
  assert.equal(fs.existsSync(path.join(repo, plan.target.file)), false);
  assert.equal(fs.existsSync(path.join(repo, 'local', 'rules', 'local-notes.md')), true);
});

test('规则迁移执行后删除本地副本、登记索引并重建入口', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalRule(repo, 'local-notes', '# 本机备注\n\n- 路径见机器档案。\n');

  const result = promoteContent(ctx, { kind: 'rule', name: 'local-notes', apply: true });
  assert.equal(result.status, 'applied');
  assert.equal(result.applied, true);
  assert.equal(result.removedLocal, true);
  assert.equal(fs.existsSync(path.join(repo, 'content', 'rules', '05-local-notes.md')), true);
  assert.equal(fs.existsSync(path.join(repo, 'local', 'rules', 'local-notes.md')), false);

  const index = fs.readFileSync(path.join(repo, 'content', 'rules', '00-index.md'), 'utf8');
  assert.match(index, /05-local-notes\.md/);
  const entry = fs.readFileSync(path.join(repo, 'dist', 'ENTRY.md'), 'utf8');
  assert.match(entry, /00-index\.md/);
  assert.equal(entry.includes('## 本机规则'), false);
  assert.equal(lintContent(repo).ok, true);
  assert.equal(result.build.rebuilt, true);
});

test('脱敏命中时阻止迁移并保留本地副本', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalRule(
    repo,
    'local-notes',
    '# 本机备注\n\n- 路径：D:\\project\\demo\n- 登录：password=abc12345\n- 主机：test-host\n'
  );

  const plan = promoteContent(ctx, { kind: 'rule', name: 'local-notes' });
  assert.equal(plan.canApply, false);
  assert.equal(plan.audit.findings.some((item) => item.type === '盘符绝对路径'), true);
  assert.equal(plan.audit.findings.some((item) => item.type === '令牌或密钥'), true);
  assert.equal(plan.audit.findings.some((item) => item.type === '本机主机名'), true);
  assert.equal(plan.audit.findings.some((item) => item.severity === 'block'), true);

  const blocked = promoteContent(ctx, { kind: 'rule', name: 'local-notes', apply: true });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.applied, false);
  assert.match(blocked.reason, /脱敏检查命中/);
  assert.equal(fs.existsSync(path.join(repo, 'local', 'rules', 'local-notes.md')), true);
  assert.equal(fs.existsSync(path.join(repo, 'content', 'rules', '05-local-notes.md')), false);
});

test('已停用内容不能迁移', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalRule(repo, 'local-notes', '---\nstatus: deprecated\n---\n\n# 本机备注\n');

  const plan = promoteContent(ctx, { kind: 'rule', name: 'local-notes' });
  assert.equal(plan.canApply, false);
  assert.match(plan.reason, /已停用/);
});

test('技能迁移整目录复制并删除本地目录', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalSkill(repo, 'local-skill', {
    content: CLEAN_SKILL,
    files: { 'scripts/run.ps1': 'Write-Output "ok"\n' }
  });

  const plan = promoteContent(ctx, { kind: 'skill', name: 'local-skill' });
  assert.equal(plan.target.file, 'content/skills/local-skill');
  assert.deepEqual(plan.files.sort(), ['SKILL.md', 'scripts/run.ps1']);
  assert.equal(plan.audit.blocking, 0);
  assert.equal(plan.canApply, true);

  const result = promoteContent(ctx, { kind: 'skill', name: 'local-skill', apply: true });
  assert.equal(result.status, 'applied');
  assert.equal(fs.existsSync(path.join(repo, 'content', 'skills', 'local-skill', 'SKILL.md')), true);
  assert.equal(
    fs.existsSync(path.join(repo, 'content', 'skills', 'local-skill', 'scripts', 'run.ps1')),
    true
  );
  assert.equal(fs.existsSync(path.join(repo, 'local', 'skills', 'local-skill')), false);
  assert.equal(lintContent(repo).ok, true);
});

test('技能迁移后校验失败会回滚本地目录', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalSkill(repo, 'local-skill', {
    content: '---\nname: local-skill\n---\n\n# 缺少描述\n'
  });

  assert.throws(
    () => promoteContent(ctx, { kind: 'skill', name: 'local-skill', apply: true }),
    /迁移失败，已回滚/
  );
  assert.equal(fs.existsSync(path.join(repo, 'local', 'skills', 'local-skill', 'SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(repo, 'content', 'skills', 'local-skill')), false);
});

test('目标已存在或来源不存在时明确报错', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalRule(repo, 'communication', '# 同名规则\n');
  assert.equal(
    promoteContent(ctx, { kind: 'rule', name: 'communication' }).canApply,
    false
  );

  assert.throws(
    () => promoteContent(ctx, { kind: 'rule', name: 'missing-rule' }),
    /找不到本机规则/
  );
});
