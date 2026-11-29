import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SKILL_PROFILE_MARKER,
  applySkillProfile,
  applySkillProfileRemoval,
  inspectSkillProfile,
  planSkillProfile,
  planSkillProfileRemoval,
  renderSkillProfile,
  skillProfilePath
} from '../../src/core/lib/skill-profile.mjs';

function makeSandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-profile-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    root,
    repoRoot: path.join(root, 'repo'),
    skillsDir: path.join(root, 'skills'),
    machine: {
      filePath: path.join(root, 'repo', 'machines', 'HOST.md'),
      paths: { 全局工作台: path.join(root, 'global') }
    }
  };
}

test('skills-only 引导文件：创建、幂等、路径只存指针', (t) => {
  const sandbox = makeSandbox(t);
  const tool = { skillsDir: sandbox.skillsDir };
  const context = { repoRoot: sandbox.repoRoot, machine: sandbox.machine };

  assert.equal(skillProfilePath(tool), path.join(path.dirname(sandbox.skillsDir), '.aiwb', 'profile.md'));

  const first = planSkillProfile(tool, context);
  assert.equal(first.action, 'create');
  assert.match(first.text, new RegExp(SKILL_PROFILE_MARKER));
  assert.match(first.text, /仓库：/);
  assert.match(first.text, /机器档案：/);
  assert.match(first.text, /全局工作台：/);

  const applied = applySkillProfile(first);
  assert.equal(applied.applyStatus, 'created');
  assert.equal(fs.readFileSync(applied.path, 'utf8'), first.text);

  const second = planSkillProfile(tool, context);
  assert.equal(second.action, 'unchanged');
  assert.equal(applySkillProfile(second).applyStatus, 'unchanged');

  const inspected = inspectSkillProfile(tool);
  assert.equal(inspected.exists, true);
  assert.equal(inspected.managed, true);
});

test('skills-only 引导文件：不覆盖用户自建同名文件，卸载只删工作台文件', (t) => {
  const sandbox = makeSandbox(t);
  const tool = { skillsDir: sandbox.skillsDir };
  const context = { repoRoot: sandbox.repoRoot, machine: sandbox.machine };
  const profilePath = skillProfilePath(tool);

  fs.mkdirSync(path.dirname(profilePath), { recursive: true });
  fs.writeFileSync(profilePath, '# 用户自己的说明\n', 'utf8');

  const conflict = planSkillProfile(tool, context);
  assert.equal(conflict.action, 'conflict');
  assert.throws(() => applySkillProfile(conflict), /用户文件|不是工作台生成|保留原文件/);

  const removalConflict = planSkillProfileRemoval(tool);
  assert.equal(removalConflict.action, 'conflict');
  assert.equal(applySkillProfileRemoval(removalConflict).applyStatus, 'skipped');
  assert.equal(fs.existsSync(profilePath), true);

  fs.unlinkSync(profilePath);
  const created = applySkillProfile(planSkillProfile(tool, context));
  assert.equal(created.applyStatus, 'created');
  assert.equal(fs.existsSync(profilePath), true);

  const removal = planSkillProfileRemoval(tool);
  assert.equal(removal.action, 'remove');
  assert.equal(applySkillProfileRemoval(removal).applyStatus, 'removed');
  assert.equal(fs.existsSync(profilePath), false);
});

test('renderSkillProfile 只使用路径指针，不复制机器档案正文', () => {
  const text = renderSkillProfile({
    repoRoot: 'C:\\repo',
    machine: {
      filePath: 'C:\\repo\\machines\\HOST.md',
      paths: { 全局工作台: 'C:\\global' },
      body: '机器档案正文不应出现'
    }
  });
  assert.equal(text.includes('机器档案正文不应出现'), false);
  assert.match(text, /C:\\repo/);
  assert.match(text, /machines\\HOST\.md/);
  assert.match(text, /C:\\global/);
});
