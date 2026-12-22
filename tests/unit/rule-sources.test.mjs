import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lintContent } from '../../src/core/lib/content-checks.mjs';
import { listLocalRules, renderLocalRulesSection } from '../../src/core/lib/rules-index.mjs';
import { createRule } from '../../src/core/lib/scaffold.mjs';

const INDEX = [
  '# 规则',
  '',
  '## 阅读顺序',
  '',
  '1. `01-test.md`：测试规则。',
  '',
  '## 文件职责',
  '',
  '| 文件 | 职责 |',
  '|---|---|',
  '| `01-test.md` | 测试。 |',
  ''
].join('\n');

const BUILTIN_SKILL = [
  '---',
  'name: aiwb',
  'description: 维护工作台时使用，覆盖规则、技能和部署入口。',
  'builtin: true',
  '---',
  '',
  '# AI 工作台',
  ''
].join('\n');

const LOCAL_RULE = [
  '# 本机补充规则',
  '',
  '- 本机路径：D:\\project\\demo，允许写盘符路径。',
  ''
].join('\n');

function makeRepo(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-local-rule-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const rulesDir = path.join(root, 'content', 'rules');
  fs.mkdirSync(rulesDir, { recursive: true });
  fs.writeFileSync(path.join(rulesDir, '00-index.md'), INDEX, 'utf8');
  fs.writeFileSync(path.join(rulesDir, '01-test.md'), '# 测试规则\n\n- 规则内容。\n', 'utf8');

  const templatesDir = path.join(root, 'content', 'templates');
  fs.mkdirSync(templatesDir, { recursive: true });
  fs.writeFileSync(
    path.join(templatesDir, 'entry-essentials.md'),
    '## 必须遵守\n\n- 中文交流。\n',
    'utf8'
  );

  fs.mkdirSync(path.join(root, 'content', 'skills', 'aiwb'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'content', 'skills', 'aiwb', 'SKILL.md'),
    BUILTIN_SKILL,
    'utf8'
  );
  fs.mkdirSync(path.join(root, 'content', 'skills', 'work-summary'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'content', 'skills', 'work-summary', 'SKILL.md'),
    ['---', 'name: work-summary', 'description: 梳理工作内容与周报月报时使用。', 'builtin: true', '---', '', '# 工作总结', ''].join('\n'),
    'utf8'
  );

  if (options.localRules) {
    fs.mkdirSync(path.join(root, 'local', 'rules'), { recursive: true });
    for (const [name, content] of Object.entries(options.localRules)) {
      fs.writeFileSync(path.join(root, 'local', 'rules', name), content, 'utf8');
    }
  }

  return root;
}

test('本机规则列出来源、标题并跳过已停用项', (t) => {
  const root = makeRepo(t, {
    localRules: {
      'beta-notes.md': '# 乙规则\n\n- 内容。\n',
      'alpha-notes.md': '---\ntitle: 甲规则\n---\n\n- 内容。\n',
      'gone.md': '---\nstatus: deprecated\n---\n\n# 已停用\n'
    }
  });

  const rules = listLocalRules(root);
  assert.deepEqual(
    rules.map((rule) => rule.name),
    ['alpha-notes', 'beta-notes']
  );
  assert.equal(rules[0].title, '甲规则');
  assert.equal(rules[0].scope, 'local');
  assert.equal(rules[0].tracked, false);
  assert.equal(rules[0].relativeFile, 'local/rules/alpha-notes.md');
  assert.equal(rules[1].title, '乙规则');
});

test('入口本机规则小节列出文件与标题，没有规则时返回空串', (t) => {
  const root = makeRepo(t, { localRules: { 'alpha-notes.md': '# 甲规则\n' } });
  const section = renderLocalRulesSection(listLocalRules(root));

  assert.match(section, /## 本机规则/);
  assert.match(section, /`local\/rules\/alpha-notes\.md`：甲规则/);
  assert.match(section, /与仓库规则冲突时以本机规则为准/);
  assert.equal(renderLocalRulesSection([]), '');
});

test('本机规则允许盘符路径，编号前缀与索引文件名被拒绝', (t) => {
  const okRoot = makeRepo(t, { localRules: { 'local-notes.md': LOCAL_RULE } });
  const okLint = lintContent(okRoot);
  assert.equal(okLint.ok, true);
  assert.equal(okLint.errors.length, 0);
  assert.equal(okLint.rules.some((rule) => rule.scope === 'local'), true);

  const numbered = makeRepo(t, { localRules: { '01-local.md': '# 带编号\n' } });
  assert.equal(
    lintContent(numbered).errors.some((error) => error.message.includes('不要带两位编号')),
    true
  );

  const indexed = makeRepo(t, { localRules: { '00-index.md': '# 本机索引\n' } });
  assert.equal(
    lintContent(indexed).errors.some((error) => error.message.includes('00-index.md')),
    true
  );

  const badName = makeRepo(t, { localRules: { 'Bad_Name.md': '# 大写\n' } });
  assert.equal(
    lintContent(badName).errors.some((error) => error.message.includes('小写短横线')),
    true
  );
});

test('new-rule --local 写入 local/rules，不编号也不改索引', (t) => {
  const root = makeRepo(t);
  const indexBefore = fs.readFileSync(path.join(root, 'content', 'rules', '00-index.md'), 'utf8');

  const result = createRule(root, { slug: 'local-notes', title: '本机备注', scope: 'local' });
  assert.equal(result.scope, 'local');
  assert.equal(result.file, 'local/rules/local-notes.md');
  assert.equal(result.indexFile, null);
  assert.equal(result.readingOrderUpdated, false);
  assert.equal(fs.existsSync(path.join(root, 'local', 'rules', 'local-notes.md')), true);
  assert.equal(
    fs.readFileSync(path.join(root, 'content', 'rules', '00-index.md'), 'utf8'),
    indexBefore
  );
  assert.equal(lintContent(root).ok, true);
  assert.equal(listLocalRules(root).some((rule) => rule.name === 'local-notes'), true);

  assert.throws(
    () => createRule(root, { slug: 'local-notes', scope: 'local' }),
    /规则已存在/
  );
  assert.throws(
    () => createRule(root, { slug: '01-local', scope: 'local' }),
    /不要使用两位编号/
  );
  assert.equal(fs.existsSync(path.join(root, 'local', 'rules', '01-local.md')), false);
});

test('预演不创建本机规则目录', (t) => {
  const root = makeRepo(t);
  const result = createRule(root, { slug: 'local-notes', scope: 'local', dryRun: true });

  assert.equal(result.dryRun, true);
  assert.equal(result.file, 'local/rules/local-notes.md');
  assert.equal(fs.existsSync(path.join(root, 'local')), false);
});
