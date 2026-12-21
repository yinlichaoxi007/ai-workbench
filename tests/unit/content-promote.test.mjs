import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lintContent } from '../../src/core/lib/content-checks.mjs';
import {
  MANUAL_REVIEW_ITEMS,
  promoteContent,
  STATIC_AUDIT_RULES
} from '../../src/core/lib/content-promote.mjs';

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

  const result = promoteContent(ctx, {
    kind: 'rule',
    name: 'local-notes',
    apply: true,
    confirmManual: true
  });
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

  const result = promoteContent(ctx, {
    kind: 'skill',
    name: 'local-skill',
    apply: true,
    confirmManual: true
  });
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
    () =>
      promoteContent(ctx, {
        kind: 'skill',
        name: 'local-skill',
        apply: true,
        confirmManual: true
      }),
    /迁移失败，已回滚/
  );
  assert.equal(fs.existsSync(path.join(repo, 'local', 'skills', 'local-skill', 'SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(repo, 'content', 'skills', 'local-skill')), false);
});

test('人工确认清单固定为七类盲区', () => {
  assert.deepEqual(
    MANUAL_REVIEW_ITEMS.map((item) => item.id),
    [
      'customer-project',
      'internal-system',
      'personal-info',
      'media',
      'binary',
      'credentials',
      'business-data'
    ]
  );
  for (const item of MANUAL_REVIEW_ITEMS) {
    assert.ok(item.title && item.detail, `${item.id} 缺少标题或说明`);
  }
});

test('预演逐项列出盲区，未确认时 apply 不写文件', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalRule(repo, 'local-notes', '# 本机备注\n\n- 路径见机器档案。\n');

  const plan = promoteContent(ctx, { kind: 'rule', name: 'local-notes' });
  assert.equal(plan.manualReview.required, true);
  assert.equal(plan.manualReview.confirmed, false);
  assert.equal(plan.manualReview.items.length, 7);
  assert.deepEqual(plan.manualReview.skippedBinaryFiles, []);
  assert.match(plan.reason, /人工确认 7 类盲区/);

  const unconfirmed = promoteContent(ctx, {
    kind: 'rule',
    name: 'local-notes',
    apply: true
  });
  assert.equal(unconfirmed.status, 'manual-review');
  assert.equal(unconfirmed.applied, false);
  assert.match(unconfirmed.reason, /--confirm-manual/);
  assert.equal(fs.existsSync(path.join(repo, plan.target.file)), false);
  assert.equal(fs.existsSync(path.join(repo, 'local', 'rules', 'local-notes.md')), true);

  const confirmed = promoteContent(ctx, {
    kind: 'rule',
    name: 'local-notes',
    apply: true,
    confirmManual: true
  });
  assert.equal(confirmed.status, 'applied');
  assert.equal(confirmed.manualReview.confirmed, true);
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

test('静态脱敏规则类型清单固定，新增或删除必须同步用例', () => {
  assert.deepEqual(
    STATIC_AUDIT_RULES.map((rule) => `${rule.severity}:${rule.type}`),
    [
      'block:盘符绝对路径',
      'block:UNC 网络路径',
      'block:邮箱地址',
      'block:手机号',
      'block:令牌或密钥',
      'block:已知令牌格式',
      'block:私钥块',
      'warn:IP 地址',
      'warn:疑似账号或实例 ID'
    ]
  );
});

test('每一种静态脱敏规则都能命中，阻断与提醒分级正确', (t) => {
  const { repo, ctx } = makeRepo(t);
  const cases = [
    { text: 'C:\\project\\demo', type: '盘符绝对路径', severity: 'block' },
    { text: String.raw`\\fileserver\share\dir`, type: 'UNC 网络路径', severity: 'block' },
    { text: 'user@example.com', type: '邮箱地址', severity: 'block' },
    { text: '13800138000', type: '手机号', severity: 'block' },
    { text: 'api_key=abcdef123456', type: '令牌或密钥', severity: 'block' },
    { text: 'sk-abcdefghijkl', type: '已知令牌格式', severity: 'block' },
    { text: '-----BEGIN RSA PRIVATE KEY-----', type: '私钥块', severity: 'block' },
    { text: '192.168.10.20', type: 'IP 地址', severity: 'warn' },
    { text: '9ae9129b-c0e9-4158-b4cd-983fac049c6d', type: '疑似账号或实例 ID', severity: 'warn' }
  ];

  cases.forEach((item, index) => {
    const name = `audit-case-${index}`;
    writeLocalRule(repo, name, `# 用例 ${index}\n\n- 值：${item.text}\n`);
    const plan = promoteContent(ctx, { kind: 'rule', name });
    const hit = plan.audit.findings.find((finding) => finding.type === item.type);
    assert.ok(hit, `未命中 ${item.type}`);
    assert.equal(hit.severity, item.severity, `${item.type} 分级错误`);
    assert.equal(hit.file, `local/rules/${name}.md`);
    assert.ok(hit.line >= 1 && hit.column >= 1);
  });
});

test('IP 与 UUID 只提醒，不阻止迁移', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalRule(
    repo,
    'warn-only',
    '# 仅提醒\n\n- 地址：10.20.30.40\n- 实例：9ae9129b-c0e9-4158-b4cd-983fac049c6d\n'
  );

  const plan = promoteContent(ctx, { kind: 'rule', name: 'warn-only' });
  assert.equal(plan.audit.blocking, 0);
  assert.equal(plan.audit.warnings, 2);
  assert.equal(plan.canApply, true);
});

test('本机用户名会被阻断，非本机用户名不误报', (t) => {
  const { repo, ctx } = makeRepo(t);
  const username = os.userInfo().username;
  if (username.length < 3) return;

  writeLocalRule(repo, 'username-hit', `# 用户名\n\n- 账号：${username}\n`);
  const hit = promoteContent(ctx, { kind: 'rule', name: 'username-hit' });
  assert.equal(
    hit.audit.findings.some((finding) => finding.type === '本机用户名'),
    true
  );

  writeLocalRule(repo, 'username-miss', '# 用户名\n\n- 账号：other-user\n');
  const miss = promoteContent(ctx, { kind: 'rule', name: 'username-miss' });
  assert.equal(
    miss.audit.findings.some((finding) => finding.type === '本机用户名'),
    false
  );
});

test('输出中的邮箱、手机号与令牌会打码', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalRule(
    repo,
    'masked',
    '# 打码\n\n- 邮箱：user@example.com\n- 手机：13800138000\n- 令牌：api_key=abcdef123456\n'
  );

  const plan = promoteContent(ctx, { kind: 'rule', name: 'masked' });
  const email = plan.audit.findings.find((finding) => finding.type === '邮箱地址');
  const phone = plan.audit.findings.find((finding) => finding.type === '手机号');
  const token = plan.audit.findings.find((finding) => finding.type === '令牌或密钥');

  assert.match(email.sample, /^u\*\*\*@example\.com$/);
  assert.match(phone.sample, /^138\*\*\*\*8000$/);
  assert.match(token.sample, /^api_\*\*\*$/);
  assert.equal(token.sample.includes('abcdef123456'), false);
});

test('脱敏命中给出准确的行号与列号', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalRule(repo, 'position', '# 位置\n\n- 邮箱：user@example.com\n');

  const plan = promoteContent(ctx, { kind: 'rule', name: 'position' });
  const hit = plan.audit.findings.find((finding) => finding.type === '邮箱地址');
  assert.equal(hit.line, 3);
  assert.equal(hit.column, 6);
});

test('二进制附件跳过扫描，不产生误报', (t) => {
  const { repo, ctx } = makeRepo(t);
  writeLocalSkill(repo, 'local-skill', {
    content: CLEAN_SKILL,
    files: { 'assets/blob.bin': Buffer.from([0, ...Buffer.from('D:\\project\\demo')]) }
  });

  const plan = promoteContent(ctx, { kind: 'skill', name: 'local-skill' });
  assert.equal(
    plan.audit.findings.some((finding) => finding.file.endsWith('blob.bin')),
    false
  );
  assert.deepEqual(plan.manualReview.skippedBinaryFiles, ['local/skills/local-skill/assets/blob.bin']);
  assert.equal(plan.canApply, true);
});

