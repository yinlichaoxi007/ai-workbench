import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBuild } from '../../src/core/lib/entry-builder.mjs';
import {
  deleteContent,
  listContent,
  readContent,
  resetContent,
  saveContent,
  setContentStatus
} from '../../src/core/lib/content-editor.mjs';
import { sha256 } from '../../src/core/lib/hash.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function makeRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-content-editor-'));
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
    machinePath: path.join(repo, 'machines', 'test-host.md'),
    ctx: { repoRoot: repo, hostname: 'test-host', now: new Date('2026-11-01T00:00:00Z') }
  };
}

test('内容清单列出入口模板、规则、索引与内置技能', (t) => {
  const { repo } = makeRepo(t);
  const { rules, skills, templates } = listContent(repo);

  const essentials = templates.find((item) => item.name === 'entry-essentials');
  assert.equal(essentials.file, 'content/templates/entry-essentials.md');
  assert.match(essentials.title, /必须遵守/);
  assert.equal(essentials.fileHash, sha256(fs.readFileSync(path.join(repo, essentials.file))));
  assert.equal(templates.length, 5);

  const index = rules.find((rule) => rule.name === '00-index');
  assert.equal(index.isIndex, true);
  assert.equal(index.indexed, true);
  assert.match(index.title, /规则/);

  const rule = rules.find((item) => item.name === '01-communication');
  assert.equal(rule.indexed, true);
  assert.match(rule.fileHash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(rule.fileHash, sha256(fs.readFileSync(path.join(repo, rule.file))));

  const skill = skills.find((item) => item.name === 'aiwb');
  assert.equal(skill.builtin, true);
  assert.equal(skill.file, 'content/skills/aiwb/SKILL.md');
});

test('读取内容返回完整正文与哈希', (t) => {
  const { repo } = makeRepo(t);
  const result = readContent(repo, { kind: 'rule', name: '01-communication' });

  assert.equal(result.file, 'content/rules/01-communication.md');
  assert.match(result.content, /^# /);
  assert.equal(result.fileHash, sha256(Buffer.from(result.content, 'utf8')));
  assert.equal(result.isIndex, false);
});

test('保存预演只校验不写文件，校验失败时阻止', (t) => {
  const { repo, ctx } = makeRepo(t);
  const filePath = path.join(repo, 'content', 'rules', '01-communication.md');
  const current = readContent(repo, { kind: 'rule', name: '01-communication' });
  const before = fs.readFileSync(filePath);

  const preview = saveContent(ctx, {
    kind: 'rule',
    name: '01-communication',
    content: `${current.content.trimEnd()}\n\n- 预演新增行。\n`
  });
  assert.equal(preview.status, 'preview');
  assert.equal(preview.canApply, true);
  assert.equal(preview.changed, true);
  assert.deepEqual(fs.readFileSync(filePath), before);

  const blocked = saveContent(ctx, {
    kind: 'rule',
    name: '01-communication',
    content: `${current.content.trimEnd()}\n\n- 本机路径 C:\\temp\\file.txt\n`
  });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.canApply, false);
  assert.equal(blocked.lint.ok, false);
  assert.deepEqual(fs.readFileSync(filePath), before);
});

test('写入必须提供读取时的哈希', (t) => {
  const { repo, ctx } = makeRepo(t);
  const filePath = path.join(repo, 'content', 'rules', '01-communication.md');
  const current = readContent(repo, { kind: 'rule', name: '01-communication' });
  const before = fs.readFileSync(filePath);

  assert.throws(
    () =>
      saveContent(ctx, {
        kind: 'rule',
        name: '01-communication',
        content: `${current.content.trimEnd()}\n\n- 缺少哈希。\n`,
        apply: true
      }),
    /--expected-hash/
  );
  assert.deepEqual(fs.readFileSync(filePath), before);
});

test('保存写入后重建构建，并记录文件与构建哈希', (t) => {
  const { repo, ctx } = makeRepo(t);
  const filePath = path.join(repo, 'content', 'rules', '01-communication.md');
  const current = readContent(repo, { kind: 'rule', name: '01-communication' });
  const next = `${current.content.trimEnd()}\n\n- 正式写入的行。\n`;

  const result = saveContent(ctx, {
    kind: 'rule',
    name: '01-communication',
    content: next,
    apply: true,
    expectedFileHash: current.fileHash
  });

  assert.equal(result.status, 'applied');
  assert.equal(result.ok, true);
  assert.equal(result.fileHash, sha256(Buffer.from(next, 'utf8')));
  assert.equal(result.build.rebuilt, true);
  assert.equal(result.build.entry, 'dist/ENTRY.md');
  assert.equal(fs.readFileSync(filePath, 'utf8'), next);

  const check = checkBuild(repo, { hostname: 'test-host' });
  assert.equal(check.current, true);
  assert.equal(check.contentHash, result.build.contentHash);
});

test('期望哈希过期时拒绝写入', (t) => {
  const { repo, ctx } = makeRepo(t);
  const filePath = path.join(repo, 'content', 'rules', '01-communication.md');
  const current = readContent(repo, { kind: 'rule', name: '01-communication' });
  const before = fs.readFileSync(filePath);

  const result = saveContent(ctx, {
    kind: 'rule',
    name: '01-communication',
    content: `${current.content.trimEnd()}\n\n- 不应写入。\n`,
    apply: true,
    expectedFileHash: `sha256:${'0'.repeat(64)}`
  });

  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /已变化/);
  assert.deepEqual(fs.readFileSync(filePath), before);
});

test('内置技能去掉 builtin 后被校验阻止', (t) => {
  const { repo, ctx } = makeRepo(t);
  const current = readContent(repo, { kind: 'skill', name: 'aiwb' });
  const next = current.content.replace(/^builtin: true\r?\n/m, '');

  const result = saveContent(ctx, {
    kind: 'skill',
    name: 'aiwb',
    content: next
  });

  assert.equal(result.status, 'blocked');
  assert.equal(result.canApply, false);
  assert.ok(result.lint.errors.some((issue) => /builtin/.test(issue.message)));
});

test('内容未变化时返回 unchanged，不写文件', (t) => {
  const { repo, ctx } = makeRepo(t);
  const current = readContent(repo, { kind: 'rule', name: '01-communication' });
  const before = fs.readFileSync(path.join(repo, current.file));

  const result = saveContent(ctx, {
    kind: 'rule',
    name: '01-communication',
    content: current.content,
    apply: true,
    expectedFileHash: current.fileHash
  });

  assert.equal(result.status, 'unchanged');
  assert.equal(result.changed, false);
  assert.deepEqual(fs.readFileSync(path.join(repo, current.file)), before);
});

test('非法类型、名称与空内容被拒绝', (t) => {
  const { repo, ctx } = makeRepo(t);

  assert.throws(() => readContent(repo, { kind: 'other', name: 'x' }), /rule、skill 或 template/);
  assert.throws(
    () => readContent(repo, { kind: 'template', name: '../entry-essentials' }),
    /入口模板名称/
  );
  assert.throws(
    () => readContent(repo, { kind: 'rule', name: '../01-communication' }),
    /规则名称/
  );
  assert.throws(() => readContent(repo, { kind: 'skill', name: '../aiwb' }), /技能名称/);
  assert.throws(
    () => saveContent(ctx, { kind: 'rule', name: '01-communication', content: '  ' }),
    /不能为空/
  );
});

test('入口模板可读、可预演、可写入并重建构建', (t) => {
  const { repo, ctx } = makeRepo(t);
  const filePath = path.join(repo, 'content', 'templates', 'entry-essentials.md');
  const current = readContent(repo, { kind: 'template', name: 'entry-essentials' });

  assert.equal(current.file, 'content/templates/entry-essentials.md');
  assert.match(current.content, /## 必须遵守/);
  assert.equal(current.fileHash, sha256(fs.readFileSync(filePath)));

  const next = `${current.content.trimEnd()}\n- 新增强制条款。\n`;
  const preview = saveContent(ctx, { kind: 'template', name: 'entry-essentials', content: next });
  assert.equal(preview.status, 'preview');
  assert.equal(preview.canApply, true);
  assert.deepEqual(fs.readFileSync(filePath), fs.readFileSync(filePath));

  const applied = saveContent(ctx, {
    kind: 'template',
    name: 'entry-essentials',
    content: next,
    apply: true,
    expectedFileHash: current.fileHash
  });
  assert.equal(applied.status, 'applied');
  assert.equal(applied.build.rebuilt, true);
  assert.equal(fs.readFileSync(filePath, 'utf8'), next);
  assert.equal(checkBuild(repo, { hostname: 'test-host' }).current, true);

  const built = fs.readFileSync(path.join(repo, 'dist', 'ENTRY.md'), 'utf8');
  assert.match(built, /新增强制条款/);
});

test('入口模板占位符非法或必须遵守为空时拒绝保存', (t) => {
  const { repo, ctx } = makeRepo(t);
  const current = readContent(repo, { kind: 'template', name: 'entry-essentials' });

  const badPlaceholder = saveContent(ctx, {
    kind: 'template',
    name: 'entry-essentials',
    content: `${current.content}\n\n{{notAKey}}\n`
  });
  assert.equal(badPlaceholder.status, 'blocked');
  assert.equal(badPlaceholder.canApply, false);
  assert.ok(badPlaceholder.lint.errors.some((issue) => /占位符/.test(issue.message)));

  const emptySection = saveContent(ctx, {
    kind: 'template',
    name: 'entry-essentials',
    content: '## 必须遵守\n\n（暂无条款）\n'
  });
  assert.equal(emptySection.status, 'blocked');
  assert.ok(emptySection.lint.errors.some((issue) => /列表项/.test(issue.message)));
});

test('构建失败时恢复原文件', (t) => {
  const { repo, ctx, machinePath } = makeRepo(t);
  const filePath = path.join(repo, 'content', 'rules', '01-communication.md');
  const current = readContent(repo, { kind: 'rule', name: '01-communication' });
  const before = fs.readFileSync(filePath);
  fs.renameSync(machinePath, `${machinePath}.bak`);

  assert.throws(
    () =>
      saveContent(ctx, {
        kind: 'rule',
        name: '01-communication',
        content: `${current.content.trimEnd()}\n\n- 构建会失败。\n`,
        apply: true,
        expectedFileHash: current.fileHash
      }),
    /已恢复原文件/
  );
  assert.deepEqual(fs.readFileSync(filePath), before);
});

test('本机技能可停用并从入口移除，重新启用后恢复', (t) => {
  const { repo, ctx } = makeRepo(t);
  const skillDir = path.join(repo, 'local', 'skills', 'local-demo');
  fs.mkdirSync(skillDir, { recursive: true });
  const skillFile = path.join(skillDir, 'SKILL.md');
  fs.writeFileSync(
    skillFile,
    ['---', 'name: local-demo', 'description: 只在本机使用的演示技能。', '---', '', '# 本机演示', ''].join('\n'),
    'utf8'
  );

  const preview = setContentStatus(ctx, {
    kind: 'skill',
    name: 'local-demo',
    scope: 'local',
    status: 'deprecated'
  });
  assert.equal(preview.status, 'preview');
  assert.equal(preview.canApply, true);
  assert.equal(preview.contentStatus, 'deprecated');
  assert.equal(preview.scope, 'local');
  assert.equal(fs.readFileSync(skillFile, 'utf8').includes('status: deprecated'), false);

  assert.throws(
    () =>
      setContentStatus(ctx, {
        kind: 'skill',
        name: 'local-demo',
        scope: 'local',
        status: 'deprecated',
        apply: true
      }),
    /文件哈希/
  );

  const applied = setContentStatus(ctx, {
    kind: 'skill',
    name: 'local-demo',
    scope: 'local',
    status: 'deprecated',
    apply: true,
    expectedFileHash: preview.fileHash
  });
  assert.equal(applied.status, 'applied');
  assert.equal(applied.contentStatus, 'deprecated');
  assert.match(fs.readFileSync(skillFile, 'utf8'), /^status: deprecated/m);
  assert.equal(
    fs.readFileSync(path.join(repo, 'dist', 'ENTRY.md'), 'utf8').includes('local-demo'),
    false
  );

  const listed = listContent(repo).skills.find((skill) => skill.name === 'local-demo');
  assert.equal(listed.status, 'deprecated');
  assert.equal(listed.active, false);
  assert.equal(listed.scope, 'local');

  const current = readContent(repo, { kind: 'skill', name: 'local-demo', scope: 'local' });
  const enabled = setContentStatus(ctx, {
    kind: 'skill',
    name: 'local-demo',
    scope: 'local',
    status: 'active',
    apply: true,
    expectedFileHash: current.fileHash
  });
  assert.equal(enabled.status, 'applied');
  assert.equal(fs.readFileSync(skillFile, 'utf8').includes('status:'), false);
  assert.match(fs.readFileSync(path.join(repo, 'dist', 'ENTRY.md'), 'utf8'), /local-demo/);
});

test('内置规则、内置技能与规则索引不能停用', (t) => {
  const { repo, ctx } = makeRepo(t);

  assert.throws(
    () => setContentStatus(ctx, { kind: 'rule', name: '00-index', status: 'deprecated' }),
    /不能停用/
  );
  assert.throws(
    () => setContentStatus(ctx, { kind: 'rule', name: '02-workflow', status: 'deprecated' }),
    /内置规则不能停用/
  );
  assert.throws(
    () => setContentStatus(ctx, { kind: 'skill', name: 'aiwb', status: 'deprecated' }),
    /内置技能不能停用/
  );
  assert.throws(
    () => setContentStatus(ctx, { kind: 'skill', name: 'work-summary', status: 'deprecated' }),
    /内置技能不能停用/
  );
  assert.equal(
    fs.readFileSync(path.join(repo, 'content', 'skills', 'aiwb', 'SKILL.md'), 'utf8').includes(
      'status: deprecated'
    ),
    false
  );
});

test('内置内容可重置为默认基准，本机内容不能重置', (t) => {
  const { repo, ctx } = makeRepo(t);
  const baseline = path.join(repo, 'content-defaults', 'rules', '01-communication.md');
  const ruleFile = path.join(repo, 'content', 'rules', '01-communication.md');
  fs.mkdirSync(path.dirname(baseline), { recursive: true });
  fs.copyFileSync(ruleFile, baseline);
  fs.appendFileSync(ruleFile, '\n- 编辑器新增的内容。\n', 'utf8');

  const current = readContent(repo, { kind: 'rule', name: '01-communication' });
  const preview = resetContent(ctx, {
    kind: 'rule',
    name: '01-communication',
    scope: 'repo',
    expectedFileHash: current.fileHash
  });
  assert.equal(preview.status, 'preview');
  assert.equal(preview.canApply, true);
  assert.equal(preview.baselineFile, 'content-defaults/rules/01-communication.md');
  assert.equal(preview.baselineContent, fs.readFileSync(baseline, 'utf8'));

  const applied = resetContent(ctx, {
    kind: 'rule',
    name: '01-communication',
    scope: 'repo',
    expectedFileHash: current.fileHash,
    apply: true
  });
  assert.equal(applied.status, 'applied');
  assert.equal(fs.readFileSync(ruleFile, 'utf8'), fs.readFileSync(baseline, 'utf8'));
  assert.equal(fs.existsSync(path.join(repo, applied.backupPath)), true);

  const unchanged = resetContent(ctx, { kind: 'rule', name: '01-communication', scope: 'repo' });
  assert.equal(unchanged.status, 'unchanged');

  const localDir = path.join(repo, 'local', 'rules');
  fs.mkdirSync(localDir, { recursive: true });
  fs.writeFileSync(path.join(localDir, 'local-notes.md'), '# 本机备注\n\n- 初始内容。\n', 'utf8');
  assert.throws(
    () => resetContent(ctx, { kind: 'rule', name: 'local-notes', scope: 'local' }),
    /没有出厂基准/
  );
});

test('本机规则与技能可删除并备份，内置内容不能删除', (t) => {
  const { repo, ctx } = makeRepo(t);
  const localRuleDir = path.join(repo, 'local', 'rules');
  fs.mkdirSync(localRuleDir, { recursive: true });
  const localRule = path.join(localRuleDir, 'local-temp.md');
  fs.writeFileSync(localRule, '# 本机临时\n\n- 待删除。\n', 'utf8');

  const ruleCurrent = readContent(repo, { kind: 'rule', name: 'local-temp', scope: 'local' });
  const preview = deleteContent(ctx, {
    kind: 'rule',
    name: 'local-temp',
    scope: 'local',
    expectedFileHash: ruleCurrent.fileHash
  });
  assert.equal(preview.status, 'preview');
  assert.equal(preview.canApply, true);
  assert.equal(preview.backupPath.startsWith('state/content-trash/'), true);
  assert.equal(fs.existsSync(localRule), true);

  const applied = deleteContent(ctx, {
    kind: 'rule',
    name: 'local-temp',
    scope: 'local',
    expectedFileHash: ruleCurrent.fileHash,
    apply: true
  });
  assert.equal(applied.status, 'applied');
  assert.equal(fs.existsSync(localRule), false);
  assert.equal(fs.existsSync(path.join(repo, applied.backupPath)), true);

  const skillDir = path.join(repo, 'local', 'skills', 'local-temp-skill');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(
    path.join(skillDir, 'SKILL.md'),
    ['---', 'name: local-temp-skill', 'description: 本机待删除的演示技能。', '---', '', '# 临时技能', ''].join('\n'),
    'utf8'
  );
  const skillCurrent = readContent(repo, { kind: 'skill', name: 'local-temp-skill', scope: 'local' });
  const skillApplied = deleteContent(ctx, {
    kind: 'skill',
    name: 'local-temp-skill',
    scope: 'local',
    expectedFileHash: skillCurrent.fileHash,
    apply: true
  });
  assert.equal(skillApplied.status, 'applied');
  assert.equal(fs.existsSync(skillDir), false);
  assert.equal(fs.existsSync(path.join(repo, skillApplied.backupPath, 'local-temp-skill', 'SKILL.md')), true);

  assert.throws(
    () => deleteContent(ctx, { kind: 'rule', name: '01-communication', scope: 'repo' }),
    /内置规则受保护/
  );
  assert.throws(
    () => deleteContent(ctx, { kind: 'skill', name: 'work-summary', scope: 'repo' }),
    /内置技能受保护/
  );
  assert.throws(
    () => deleteContent(ctx, { kind: 'template', name: 'entry-essentials', scope: 'repo' }),
    /入口模板属于内置内容/
  );
});

test('本机规则可列出、读取、保存与停用，不触碰规则索引', (t) => {
  const { repo, ctx } = makeRepo(t);
  const localDir = path.join(repo, 'local', 'rules');
  fs.mkdirSync(localDir, { recursive: true });
  fs.writeFileSync(path.join(localDir, 'local-notes.md'), '# 本机备注\n\n- 初始内容。\n', 'utf8');

  const listed = listContent(repo).rules.find((rule) => rule.name === 'local-notes');
  assert.equal(listed.scope, 'local');
  assert.equal(listed.tracked, false);
  assert.equal(listed.file, 'local/rules/local-notes.md');
  assert.equal(listed.indexed, true);

  const current = readContent(repo, { kind: 'rule', name: 'local-notes' });
  assert.equal(current.scope, 'local');
  assert.equal(current.fileHash, sha256(fs.readFileSync(path.join(repo, current.file))));

  const next = `${current.content.trimEnd()}\n- 本机路径：D:\\project\\demo。\n`;
  const preview = saveContent(ctx, { kind: 'rule', name: 'local-notes', content: next });
  assert.equal(preview.status, 'preview');
  assert.equal(preview.ok, true);

  const applied = saveContent(ctx, {
    kind: 'rule',
    name: 'local-notes',
    content: next,
    apply: true,
    expectedFileHash: current.fileHash
  });
  assert.equal(applied.status, 'applied');
  assert.equal(applied.scope, 'local');
  assert.match(
    fs.readFileSync(path.join(repo, 'dist', 'ENTRY.md'), 'utf8'),
    /`local\/rules\/local-notes\.md`：本机备注/
  );

  const indexBefore = fs.readFileSync(path.join(repo, 'content', 'rules', '00-index.md'), 'utf8');
  const statusPreview = setContentStatus(ctx, {
    kind: 'rule',
    name: 'local-notes',
    status: 'deprecated'
  });
  assert.equal(statusPreview.canApply, true);
  assert.equal(statusPreview.indexFile, null);
  assert.equal(statusPreview.indexChanged, false);

  const statusApplied = setContentStatus(ctx, {
    kind: 'rule',
    name: 'local-notes',
    status: 'deprecated',
    apply: true,
    expectedFileHash: statusPreview.fileHash
  });
  assert.equal(statusApplied.status, 'applied');
  assert.equal(
    fs.readFileSync(path.join(repo, 'dist', 'ENTRY.md'), 'utf8').includes('本机备注'),
    false
  );
  assert.equal(
    fs.readFileSync(path.join(repo, 'content', 'rules', '00-index.md'), 'utf8'),
    indexBefore
  );
});
