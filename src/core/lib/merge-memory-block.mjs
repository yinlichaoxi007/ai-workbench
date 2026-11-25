import fs from 'node:fs';
import { decodeText, detectNewline, normalizeNewlines } from './encoding.mjs';
import { sha256 } from './hash.mjs';
import {
  MEMORY_HOOK_PREFIX,
  SPLIT_FILE_HEADER,
  buildMemoryHook,
  buildSplitFileContent,
  isWorkbenchSplitFile,
  memorySpec,
  splitFileHashOf
} from './memory-block.mjs';
import {
  blockContentHash,
  findBlock,
  normalizeMarkers,
  replaceBlock,
  wrapBlock
} from './merge-engine.mjs';

/**
 * 按磁盘实况判断记忆区块处于内联还是钩子模式；不信任部署记录。
 * @param {string} inner 记忆区块正文
 * @returns {'inline'|'hook'} 模式
 */
export function detectMemoryInnerMode(inner) {
  return String(inner ?? '').startsWith(MEMORY_HOOK_PREFIX) ? 'hook' : 'inline';
}

/**
 * 规划 WorkBuddy 记忆区块与拆分文件的手工合并。
 * 块内是规则正文且无拆分文件 → 只合并区块；块内是钩子且有工作台拆分文件 → 双文件原子合并。
 * 状态不匹配或标记异常只阻断，不生成可写建议。
 * @param {{
 *   memoryText: string|null,
 *   split?: {exists: boolean, text: string|null, hash: string|null},
 *   workbenchInner: string,
 *   splitFilePath: string,
 *   storedBlockHash?: string|null,
 *   storedSplitFileHash?: string|null,
 *   markers?: object,
 *   budget?: object,
 *   placement?: 'top'|'bottom'
 * }} options 规划输入
 * @returns {object} 合并计划
 */
export function planMemoryMerge(options) {
  const {
    memoryText = null,
    split = { exists: false, text: null, hash: null },
    workbenchInner,
    splitFilePath,
    storedBlockHash = null,
    storedSplitFileHash = null,
    markers,
    budget = {},
    placement = 'top'
  } = options;

  const spec = memorySpec({ markers, budget, placement });
  const fullInner = normalizeNewlines(String(workbenchInner ?? '')).trimEnd();
  if (!fullInner) throw new Error('工作台内容为空，不能合并');
  if (!splitFilePath) throw new Error('记忆注入缺少拆分文件路径');

  const exists = typeof memoryText === 'string';
  const found = exists ? findBlock(memoryText, spec.markers) : { status: 'absent' };
  const newline = exists ? detectNewline(memoryText) : '\n';
  const splitExists = split?.exists === true;
  const splitText = split?.text ?? null;
  const splitHash = split?.hash ?? null;
  const splitOwned = isWorkbenchSplitFile(splitText);
  const mode = found.status === 'present' ? detectMemoryInnerMode(found.inner) : null;

  const base = {
    exists,
    strategy: 'memory-block',
    newline,
    memoryMode: mode,
    placement: spec.placement,
    blockStatus: found.status,
    blockReason: found.status === 'malformed' ? found.reason : null,
    currentBlockHash: found.status === 'present' ? found.blockHash : null,
    currentInner: found.status === 'present' ? found.inner : null,
    workbenchBlockHash: blockContentHash(fullInner),
    storedBlockHash,
    split: {
      path: splitFilePath,
      exists: splitExists,
      readable: splitText !== null,
      owned: splitOwned,
      hash: splitHash,
      storedHash: storedSplitFileHash
    },
    modifiedSinceDeploy: Boolean(
      found.status === 'present' && storedBlockHash && found.blockHash !== storedBlockHash
    ),
    splitModifiedSinceDeploy: Boolean(
      splitExists && splitHash && storedSplitFileHash && splitHash !== storedSplitFileHash
    ),
    suggested: null,
    suggestedSplit: null,
    canApply: false,
    reason: '',
    warnings: [],
    issues: []
  };

  if (found.status === 'malformed') {
    return blockedPlan(
      base,
      'memory-malformed',
      `记忆区块标记异常：${found.reason}；先修正 BEGIN/END 标记各一处，或从备份恢复后再合并。`
    );
  }
  if (found.status === 'absent') {
    return blockedPlan(
      base,
      'memory-no-block',
      '记忆文件中没有工作台区块；请先执行部署，再回来合并手工调整。'
    );
  }

  if (mode === 'inline') {
    if (splitExists) {
      return blockedPlan(
        base,
        'mode-mismatch',
        '记忆区块是规则正文，但拆分文件仍存在；内联与钩子状态不一致，请先到部署页完成模式切换后再合并。'
      );
    }
    const blockText = wrapBlock(fullInner, newline, spec.markers);
    const chars = countChars(blockText);
    if (chars > spec.budget.blockBudget) {
      return blockedPlan(
        base,
        'inline-over-budget',
        `内联区块 ${chars} 字符，超过预算 ${spec.budget.blockBudget}；请先在部署页部署，切换到钩子加拆分文件模式后再合并。`
      );
    }
    return {
      ...base,
      suggested: replaceBlock(memoryText, blockText, spec.markers),
      suggestedSplit: null,
      canApply: true,
      reason: '用当前工作台内容替换记忆区块正文；区块外原文保持不变，本次不写入拆分文件。'
    };
  }

  if (!splitExists) {
    return blockedPlan(
      base,
      'split-missing',
      `钩子引用的拆分文件不存在：${splitFilePath}；请先从备份恢复，或到部署页重新部署。`
    );
  }
  if (splitText === null) {
    return blockedPlan(base, 'split-unreadable', '拆分文件不是可识别 UTF-8 文本，不能合并。');
  }
  if (!splitOwned) {
    return blockedPlan(
      base,
      'split-foreign',
      `拆分文件不是本工作台生成的内容：${splitFilePath}；请先手工处理该文件。`
    );
  }

  const hookInner = buildMemoryHook(splitFilePath);
  const blockText = wrapBlock(hookInner, newline, spec.markers);
  const chars = countChars(blockText);
  if (chars > spec.budget.blockBudget) {
    return blockedPlan(
      base,
      'hook-over-budget',
      `钩子区块 ${chars} 字符，超过预算 ${spec.budget.blockBudget}；请缩短拆分文件路径或调整预算。`
    );
  }

  const warnings = [];
  if (base.modifiedSinceDeploy) {
    warnings.push('记忆区块与部署记录不一致（可能被手工修改）；保存后会用本次合并结果更新部署记录。');
  }
  if (base.splitModifiedSinceDeploy) {
    warnings.push('拆分文件与部署记录不一致（可能被手工修改）；保存后会用本次合并结果更新部署记录。');
  }

  return {
    ...base,
    warnings,
    suggested: replaceBlock(memoryText, blockText, spec.markers),
    suggestedSplit: buildSplitFileContent(fullInner),
    canApply: true,
    reason: '记忆区块保留钩子，拆分文件同步为当前工作台内容；区块外原文与拆分文件头部保持不变。'
  };
}

/**
 * 校验提交的记忆区块与拆分文件合并结果。
 * @param {{
 *   memoryText: string|null,
 *   mergedMemoryText: string,
 *   splitText?: string|null,
 *   mergedSplitText?: string|null,
 *   markers?: object,
 *   mode: 'inline'|'hook'
 * }} options 校验输入
 * @returns {{ok: boolean, issues: Array<object>, blockHash: string|null, inner: string|null, splitContent: string|null, splitHash: string|null}} 校验结果
 */
export function validateMemoryMerge(options) {
  const {
    memoryText = null,
    mergedMemoryText,
    splitText = null,
    mergedSplitText = null,
    markers,
    mode = 'hook'
  } = options;

  const spec = normalizeMarkers(markers);
  if (typeof mergedMemoryText !== 'string') throw new Error('合并结果必须是文本');

  const issues = [];
  const current = typeof memoryText === 'string' ? findBlock(memoryText, spec) : { status: 'absent' };
  const merged = findBlock(mergedMemoryText, spec);

  if (merged.status === 'malformed') {
    issues.push({
      code: 'merged-malformed',
      message: `合并结果的记忆区块标记异常：${merged.reason}；BEGIN/END 各保留一处且顺序正确。`
    });
  } else if (merged.status === 'absent') {
    issues.push({ code: 'missing-block', message: '合并结果缺少记忆区块；BEGIN 与 END 标记各保留一处。' });
  } else if (!merged.inner.trim()) {
    issues.push({ code: 'empty-block', message: '记忆区块正文不能为空；如需移除工作台内容，请使用 uninstall。' });
  }

  if (current.status === 'malformed') {
    issues.push({
      code: 'current-malformed',
      message: `当前记忆区块标记异常（${current.reason}），无法安全定位；先修正标记或从备份恢复。`
    });
  }

  if (merged.status === 'present' && current.status === 'present') {
    const mergedPrefix = normalizeNewlines(mergedMemoryText.slice(0, merged.beginIndex));
    const mergedSuffix = normalizeNewlines(mergedMemoryText.slice(merged.endIndex));
    const currentPrefix = normalizeNewlines(memoryText.slice(0, current.beginIndex));
    const currentSuffix = normalizeNewlines(memoryText.slice(current.endIndex));
    if (mergedPrefix !== currentPrefix) {
      issues.push({
        code: 'prefix-changed',
        message: '记忆区块之前的原文被改动；只有块内正文可以修改，块外内容必须保持原样。'
      });
    }
    if (!acceptableSuffix(currentSuffix, mergedSuffix)) {
      issues.push({
        code: 'suffix-changed',
        message: '记忆区块之后的原文被改动；只有块内正文可以修改，块外内容必须保持原样。'
      });
    }
  }

  let splitContent = null;
  let splitHash = null;
  if (mode === 'hook') {
    if (typeof mergedSplitText !== 'string') {
      issues.push({ code: 'split-missing', message: '钩子模式必须提交拆分文件的合并结果。' });
    } else {
      splitContent = `${normalizeNewlines(mergedSplitText).trimEnd()}\n`;
      if (!isWorkbenchSplitFile(splitContent)) {
        issues.push({
          code: 'split-header-changed',
          message: '拆分文件头部必须与工作台生成的头部一致；头部之前不能插入或改动内容。'
        });
      } else if (!splitContent.slice(SPLIT_FILE_HEADER.length).trim()) {
        issues.push({ code: 'split-empty', message: '拆分文件正文不能为空。' });
      }
      splitHash = splitFileHashOf(splitContent);
    }
  } else if (mergedSplitText !== null && mergedSplitText !== undefined && String(mergedSplitText).trim()) {
    issues.push({ code: 'split-unexpected', message: '内联模式没有拆分文件；不要提交拆分文件内容。' });
  }

  return {
    ok: issues.length === 0,
    issues,
    blockHash: merged.status === 'present' ? merged.blockHash : null,
    inner: merged.status === 'present' ? merged.inner : null,
    splitContent,
    splitHash,
    mode
  };
}

/**
 * 用校验后的块正文重建完整记忆文件，保留块外原文与换行风格。
 * @param {{memoryText: string, inner: string, markers?: object}} options 重建输入
 * @returns {string} 重建后的记忆文件文本
 */
export function buildMergedMemoryText({ memoryText, inner, markers }) {
  if (typeof memoryText !== 'string') throw new Error('缺少当前记忆文件正文');
  if (!String(inner ?? '').trim()) throw new Error('合并结果的记忆区块正文不能为空');
  const found = findBlock(memoryText, markers);
  if (found.status !== 'present') throw new Error(`当前记忆区块不可用：${found.status}`);
  return replaceBlock(memoryText, wrapBlock(inner, detectNewline(memoryText), markers), markers);
}

/**
 * 校验写入后的区块与字节，供合并动作在备份回滚前调用。
 * @param {string} entryPath 记忆文件路径
 * @param {Buffer} expectedBuffer 期望写入的字节
 * @param {string} expectedBlockHash 期望块哈希
 * @param {object} [markers] 标记
 */
export function verifyMemoryWritten(entryPath, expectedBuffer, expectedBlockHash, markers) {
  const written = fs.readFileSync(entryPath);
  if (sha256(written) !== sha256(expectedBuffer)) {
    throw new Error('写后字节校验不一致');
  }
  const decoded = decodeText(written);
  if (decoded.text === null) {
    throw new Error(`写后文件无法解码为文本（检测为 ${decoded.encoding}）`);
  }
  const found = findBlock(decoded.text, markers);
  if (found.status !== 'present') {
    throw new Error(`写后未找到完整记忆区块（${found.status}）`);
  }
  if (found.blockHash !== expectedBlockHash) {
    throw new Error('写后块哈希与计划不一致');
  }
}

function acceptableSuffix(currentSuffix, mergedSuffix) {
  if (mergedSuffix === currentSuffix) return true;
  if (currentSuffix === '') return mergedSuffix === '\n';
  if (!currentSuffix.startsWith('\n') && mergedSuffix === `\n${currentSuffix}`) return true;
  return false;
}

function blockedPlan(base, code, reason) {
  return {
    ...base,
    canApply: false,
    reason,
    issues: [{ code, message: reason }]
  };
}

function countChars(text) {
  return Array.from(String(text ?? '')).length;
}
