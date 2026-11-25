import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_MEMORY_BUDGET,
  DEFAULT_MEMORY_MARKERS,
  SPLIT_FILE_HEADER,
  buildMemoryHook,
  buildSplitFileContent,
  splitFileHashOf
} from '../../src/core/lib/memory-block.mjs';
import { blockContentHash, findBlock, replaceBlock, wrapBlock } from '../../src/core/lib/merge-engine.mjs';
import {
  buildMergedMemoryText,
  detectMemoryInnerMode,
  planMemoryMerge,
  validateMemoryMerge,
  verifyMemoryWritten
} from '../../src/core/lib/merge-memory-block.mjs';

const SPLIT_PATH = 'C:\\Users\\demo\\.workbuddy\\memory\\ai-workbench-global-rules.md';
const MARKERS = DEFAULT_MEMORY_MARKERS;

function inlineMemory(inner = '旧规则') {
  return `${wrapBlock(inner, '\n', MARKERS)}\n# 用户记忆\n\n- 保留我\n`;
}

function hookMemory() {
  return `${wrapBlock(buildMemoryHook(SPLIT_PATH), '\n', MARKERS)}\n# 用户记忆\n`;
}

function plan(overrides = {}) {
  return planMemoryMerge({
    memoryText: inlineMemory(),
    split: { exists: false, text: null, hash: null },
    workbenchInner: '新规则',
    splitFilePath: SPLIT_PATH,
    markers: MARKERS,
    budget: DEFAULT_MEMORY_BUDGET,
    ...overrides
  });
}

test('按块内正文识别内联与钩子模式', () => {
  assert.equal(detectMemoryInnerMode(buildMemoryHook(SPLIT_PATH)), 'hook');
  assert.equal(detectMemoryInnerMode('# AI 工作台全局规则'), 'inline');
  assert.equal(detectMemoryInnerMode(''), 'inline');
});

test('内联模式只合并区块，不生成拆分文件', () => {
  const result = plan({ memoryText: inlineMemory('被手工改过的规则') });

  assert.equal(result.memoryMode, 'inline');
  assert.equal(result.canApply, true);
  assert.equal(result.suggestedSplit, null);
  assert.equal(findBlock(result.suggested, MARKERS).inner, '新规则');
  assert.ok(result.suggested.endsWith('# 用户记忆\n\n- 保留我\n'));
  assert.ok(!result.suggested.includes('被手工改过的规则'));
});

test('钩子模式双文件合并，手工漂移只提醒不阻断', () => {
  const splitText = buildSplitFileContent('被手工改过的拆分规则');
  const result = plan({
    memoryText: hookMemory(),
    split: { exists: true, text: splitText, hash: splitFileHashOf(splitText) },
    storedBlockHash: blockContentHash(buildMemoryHook(SPLIT_PATH)),
    storedSplitFileHash: 'sha256:stale'
  });

  assert.equal(result.memoryMode, 'hook');
  assert.equal(result.canApply, true);
  assert.equal(findBlock(result.suggested, MARKERS).inner, buildMemoryHook(SPLIT_PATH));
  assert.ok(result.suggestedSplit.includes('新规则'));
  assert.equal(result.splitModifiedSinceDeploy, true);
  assert.equal(result.modifiedSinceDeploy, false);
  assert.equal(result.warnings.length, 1);
});

test('内联区块与拆分文件共存时阻断，且不生成可写建议', () => {
  const splitText = buildSplitFileContent('旧规则');
  const result = plan({
    split: { exists: true, text: splitText, hash: splitFileHashOf(splitText) }
  });

  assert.equal(result.canApply, false);
  assert.equal(result.issues[0].code, 'mode-mismatch');
  assert.equal(result.suggested, null);
  assert.equal(result.suggestedSplit, null);
});

test('钩子模式拆分文件缺失或非工作台生成时阻断', () => {
  const missing = plan({ memoryText: hookMemory() });
  assert.equal(missing.canApply, false);
  assert.equal(missing.issues[0].code, 'split-missing');

  const foreign = plan({
    memoryText: hookMemory(),
    split: { exists: true, text: '# 别的应用的规则\n', hash: 'sha256:foreign' }
  });
  assert.equal(foreign.canApply, false);
  assert.equal(foreign.issues[0].code, 'split-foreign');
});

test('标记异常与缺少区块时阻断', () => {
  const malformed = plan({ memoryText: `${MARKERS.begin}\n规则\n` });
  assert.equal(malformed.issues[0].code, 'memory-malformed');

  const absent = plan({ memoryText: '# 只有用户内容\n' });
  assert.equal(absent.issues[0].code, 'memory-no-block');
});

test('校验拒绝块外改动、拆分文件头部改动与空正文', () => {
  const current = hookMemory();
  const merged = replaceBlock(current, wrapBlock(buildMemoryHook(SPLIT_PATH), '\n', MARKERS), MARKERS);
  const split = buildSplitFileContent('新规则');
  const ok = validateMemoryMerge({
    memoryText: current,
    mergedMemoryText: merged,
    mergedSplitText: split,
    markers: MARKERS,
    mode: 'hook'
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.inner, buildMemoryHook(SPLIT_PATH));
  assert.equal(ok.splitHash, splitFileHashOf(split));

  const prefix = validateMemoryMerge({
    memoryText: current,
    mergedMemoryText: `# 改了\n${merged}`,
    mergedSplitText: split,
    markers: MARKERS,
    mode: 'hook'
  });
  assert.equal(prefix.issues.some((issue) => issue.code === 'prefix-changed'), true);

  const header = validateMemoryMerge({
    memoryText: current,
    mergedMemoryText: merged,
    mergedSplitText: `# 插入行\n${split}`,
    markers: MARKERS,
    mode: 'hook'
  });
  assert.equal(header.issues.some((issue) => issue.code === 'split-header-changed'), true);

  const empty = validateMemoryMerge({
    memoryText: current,
    mergedMemoryText: merged,
    mergedSplitText: SPLIT_FILE_HEADER,
    markers: MARKERS,
    mode: 'hook'
  });
  assert.equal(empty.issues.some((issue) => issue.code === 'split-empty'), true);

  const unexpected = validateMemoryMerge({
    memoryText: inlineMemory(),
    mergedMemoryText: buildMergedMemoryText({
      memoryText: inlineMemory(),
      inner: '新规则',
      markers: MARKERS
    }),
    mergedSplitText: split,
    markers: MARKERS,
    mode: 'inline'
  });
  assert.equal(unexpected.issues.some((issue) => issue.code === 'split-unexpected'), true);
});

test('重建保留块外原文，写后校验能发现字节不一致', (t) => {
  const current = inlineMemory();
  const merged = buildMergedMemoryText({ memoryText: current, inner: '新规则', markers: MARKERS });
  assert.equal(merged, `${wrapBlock('新规则', '\n', MARKERS)}\n# 用户记忆\n\n- 保留我\n`);
  assert.equal(findBlock(merged, MARKERS).blockHash, blockContentHash('新规则'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiwb-merge-memory-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'MEMORY.md');
  const buffer = Buffer.from(merged, 'utf8');
  fs.writeFileSync(target, buffer);
  assert.doesNotThrow(() =>
    verifyMemoryWritten(target, buffer, blockContentHash('新规则'), MARKERS)
  );
  assert.throws(
    () => verifyMemoryWritten(target, Buffer.from(`${merged}x`, 'utf8'), blockContentHash('新规则'), MARKERS),
    /写后字节校验不一致/
  );
});
