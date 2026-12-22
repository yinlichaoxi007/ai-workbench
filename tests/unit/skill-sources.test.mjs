import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lintContent } from '../../src/core/lib/content-checks.mjs';
import { listShadowedSkills, listSkills, renderSkillsIndex } from '../../src/core/lib/skills-index.mjs';
import { createSkill } from '../../src/core/lib/scaffold.mjs';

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

const REPO_SKILL = [
  '---',
  'name: repo-skill',
  'description: 随仓库分发的通用技能。',
  '---',
  '',
  '# 通用技能',
  ''
].join('\n');

const LOCAL_SKILL = [
  '---',
  'name: local-only',
  'description: 只在本机使用的技能，依赖本机环境。',
  '---',
  '',
  '# 本机技能',
  '',
  '平台地址见机器档案，不要写死 C:\\Users\\me\\profile。',
  ''
].join('\n');

function writeSkill(root, relativeDir, name, content) {
  const dir = path.join(root, ...relativeDir.split('/'), name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), content, 'utf8');
}

function makeRepo(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-local-skill-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const rulesDir = path.join(root, 'content', 'rules');
  fs.mkdirSync(rulesDir, { recursive: true });
  fs.writeFileSync(
    path.join(rulesDir, '00-index.md'),
    ['# 规则', '', '## 阅读顺序', '', '1. `01-test.md`：测试规则。', '', '## 文件职责', '', '| 文件 | 职责 |', '|---|---|', '| `01-test.md` | 测试。 |', ''].join('\n'),
    'utf8'
  );
  fs.writeFileSync(path.join(rulesDir, '01-test.md'), '# 测试规则\n\n- 规则内容。\n', 'utf8');

  const templatesDir = path.join(root, 'content', 'templates');
  fs.mkdirSync(templatesDir, { recursive: true });
  fs.writeFileSync(
    path.join(templatesDir, 'entry-essentials.md'),
    '## 必须遵守\n\n- 中文交流。\n',
    'utf8'
  );
  writeSkill(root, 'content/skills', 'aiwb', BUILTIN_SKILL);
  writeSkill(
    root,
    'content/skills',
    'work-summary',
    ['---', 'name: work-summary', 'description: 梳理工作内容与周报月报时使用。', 'builtin: true', '---', '', '# 工作总结', ''].join('\n')
  );

  if (options.repoSkill !== false) {
    writeSkill(root, 'content/skills', 'repo-skill', options.repoSkill ?? REPO_SKILL);
  }
  if (options.localSkill) {
    writeSkill(root, 'local/skills', 'local-only', options.localSkill);
  }

  return root;
}

test('本机技能与仓库技能一并列出，来源可区分', (t) => {
  const root = makeRepo(t, { localSkill: LOCAL_SKILL });
  const skills = listSkills(root);

  assert.deepEqual(
    skills.map((skill) => skill.name),
    ['aiwb', 'local-only', 'repo-skill', 'work-summary']
  );
  assert.equal(skills.find((skill) => skill.name === 'local-only').scope, 'local');
  assert.equal(skills.find((skill) => skill.name === 'local-only').tracked, false);
  assert.equal(skills.find((skill) => skill.name === 'repo-skill').scope, 'repo');
  assert.equal(skills.find((skill) => skill.name === 'repo-skill').tracked, true);
});

test('缺少 local/skills 时只列仓库技能', (t) => {
  const root = makeRepo(t);
  const skills = listSkills(root);

  assert.deepEqual(
    skills.map((skill) => skill.name),
    ['aiwb', 'repo-skill', 'work-summary']
  );
});

test('同名技能以本机版本为准并给出覆盖提醒', (t) => {
  const root = makeRepo(t, { localSkill: LOCAL_SKILL });
  writeSkill(root, 'local/skills', 'repo-skill', LOCAL_SKILL.replace('local-only', 'repo-skill'));

  const skills = listSkills(root);
  const hit = skills.filter((skill) => skill.name === 'repo-skill');
  assert.equal(hit.length, 1);
  assert.equal(hit[0].scope, 'local');
  assert.equal(hit[0].overridesBuiltin, true);

  const shadowed = listShadowedSkills(root);
  assert.equal(shadowed.length, 1);
  assert.equal(shadowed[0].name, 'repo-skill');
  assert.equal(shadowed[0].builtin.scope, 'repo');
  assert.equal(shadowed[0].local.scope, 'local');

  const index = renderSkillsIndex(skills);
  assert.match(index, /本机版，覆盖同名内置/);

  const lint = lintContent(root);
  assert.equal(lint.ok, true);
  assert.equal(
    lint.warnings.some((item) => item.message.includes('本机技能“repo-skill”与内置技能同名')),
    true
  );
});

test('入口索引标注本机专用技能', (t) => {
  const root = makeRepo(t, { localSkill: LOCAL_SKILL });
  const index = renderSkillsIndex(listSkills(root));

  assert.match(index, /local-only（本机专用，不进仓库）：/);
  assert.match(index, /`local\/skills\/local-only\/SKILL\.md`/);
});

test('本机技能含盘符路径只提醒，仓库技能仍然报错', (t) => {
  const localRoot = makeRepo(t, { localSkill: LOCAL_SKILL });
  const localLint = lintContent(localRoot);
  const localErrors = localLint.errors.filter((item) => item.scope === 'skills');
  const localWarnings = localLint.warnings.filter((item) => item.scope === 'skills');

  assert.equal(localErrors.length, 0);
  assert.equal(localLint.ok, true);
  assert.equal(
    localWarnings.some((item) => item.message.includes('本机盘符绝对路径')),
    true
  );
  assert.equal(localLint.skills.some((item) => item.scope === 'local'), true);

  const repoRoot = makeRepo(t, { repoSkill: REPO_SKILL + '\n路径：D:\\project\\demo\n' });
  const repoLint = lintContent(repoRoot);
  assert.equal(
    repoLint.errors.some((item) => item.message === '技能正文不应包含本机盘符绝对路径'),
    true
  );
});

test('new-skill --local 写入 local/skills 且不进仓库技能目录', (t) => {
  const root = makeRepo(t);
  const result = createSkill(root, {
    name: 'local-tool',
    description: '只在本机使用的测试技能。',
    scope: 'local'
  });

  assert.equal(result.scope, 'local');
  assert.equal(result.file, 'local/skills/local-tool/SKILL.md');
  assert.equal(fs.existsSync(path.join(root, 'local', 'skills', 'local-tool', 'SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(root, 'content', 'skills', 'local-tool')), false);
  assert.equal(listSkills(root).some((skill) => skill.name === 'local-tool'), true);
});
