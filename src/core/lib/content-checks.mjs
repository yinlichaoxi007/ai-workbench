import fs from 'node:fs';
import path from 'node:path';
import { readContentStatus, normalizeContentStatus } from './content-status.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { toPosixPath } from './paths.mjs';
import { ruleSourceDirs } from './rule-sources.mjs';
import { skillSourceDirs } from './skill-sources.mjs';

/** 必须存在且标记 builtin: true 的技能；删除或改名只能通过仓库维护。 */
export const REQUIRED_BUILTIN_SKILLS = ['aiwb', 'work-summary'];

const RULE_FILE_PATTERN = /^(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const LOCAL_RULE_FILE_PATTERN = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RULE_REFERENCE_PATTERN = /`(\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.md)`/g;
const ABSOLUTE_PATH_PATTERN = /(?:^|[^A-Za-z0-9_])[A-Za-z]:[\\/]/;
const PLACEHOLDER_PATTERN = /\{\{([a-zA-Z0-9_]+)\}\}/g;
/** 入口模板允许使用的占位符；与 entry-builder.mjs 的 values 及项目挂载的 entryPath 对齐。 */
const ALLOWED_PLACEHOLDERS = new Set([
  'repoPath',
  'machine',
  'generatedAt',
  'contentHash',
  'rulesIndexPath',
  'machinePath',
  'skillsDir',
  'projectRoot',
  'globalWorkbench',
  'referenceDirs',
  'skillsList',
  'entryPath',
  'localRulesSection'
]);
const TEMPLATE_NAMES = new Set([
  'entry-header',
  'entry-essentials',
  'entry-index',
  'codebuddy-frontmatter',
  'project-block'
]);

/**
 * 校验 content/rules、content/skills 与 content/templates 的结构和一致性。
 * @param {string} repoRoot 仓库根目录
 * @param {{overrides?: Record<string, string>}} [options] 用仓库相对路径覆盖待校验的正文
 * @returns {{ok: boolean, errors: Array<object>, warnings: Array<object>, rules: Array<object>, skills: Array<object>, templates: Array<object>}} 校验结果
 */
export function lintContent(repoRoot, options = {}) {
  const errors = [];
  const warnings = [];
  const overrides = options.overrides ?? {};
  const rules = lintRules(repoRoot, errors, warnings, overrides);
  const skills = lintSkills(repoRoot, errors, warnings, overrides);
  const templates = lintTemplates(repoRoot, errors, warnings, overrides);
  lintLocalRulesEntry(repoRoot, rules, warnings, overrides);

  return { ok: errors.length === 0, errors, warnings, rules, skills, templates };
}

function lintTemplates(repoRoot, errors, warnings, overrides) {
  const templatesDir = path.join(repoRoot, 'content', 'templates');
  if (!fs.existsSync(templatesDir)) return [];

  const templates = [];
  for (const name of TEMPLATE_NAMES) {
    const filePath = path.join(templatesDir, `${name}.md`);
    if (!fs.existsSync(filePath) && !Object.hasOwn(overrides, toPosixPath(path.relative(repoRoot, filePath)))) {
      continue;
    }
    const text = readText(repoRoot, filePath, overrides);
    const relFile = toPosixPath(path.relative(repoRoot, filePath));

    if (ABSOLUTE_PATH_PATTERN.test(text)) {
      errors.push(issue('templates', filePath, '入口模板不应包含本机盘符绝对路径'));
    }
    for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
      if (!ALLOWED_PLACEHOLDERS.has(match[1])) {
        errors.push(issue('templates', filePath, `占位符 {{${match[1]}}} 不受支持，构建时会残留`));
      }
    }
    if (name === 'entry-essentials') {
      const section = /^##\s+必须遵守\s*$/m.exec(text);
      if (!section) {
        errors.push(issue('templates', filePath, '入口模板必须包含“## 必须遵守”小节'));
      } else {
        const rest = text.slice(section.index + section[0].length);
        const nextHeading = /^##\s/m.exec(rest);
        const body = nextHeading ? rest.slice(0, nextHeading.index) : rest;
        if (!/^-\s+\S+/m.test(body)) {
          errors.push(issue('templates', filePath, '“必须遵守”小节至少要有一条列表项'));
        }
      }
    }

    templates.push({ name, file: relFile });
  }
  return templates;
}

function lintRules(repoRoot, errors, warnings, overrides) {
  const sources = ruleSourceDirs(repoRoot, { includeMissing: true });
  const repoSource = sources.find((source) => source.scope === 'repo');
  const localSource = sources.find((source) => source.scope === 'local');
  const rulesDir = repoSource.dir;
  if (!fs.existsSync(rulesDir)) {
    errors.push(issue('rules', rulesDir, '缺少 content/rules 目录'));
    return [];
  }

  const fileNames = fs
    .readdirSync(rulesDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name)
    .sort();

  const indexPath = path.join(rulesDir, '00-index.md');
  const indexExists = fs.existsSync(indexPath);
  const indexText = readText(repoRoot, indexPath, overrides);
  if (!indexExists) {
    errors.push(issue('rules', indexPath, '缺少规则总索引 00-index.md'));
  }

  if (indexExists) {
    try {
      if (readContentStatus(indexText) === 'deprecated') {
        errors.push(issue('rules', indexPath, '内置规则索引 00-index.md 不能停用'));
      }
    } catch (error) {
      errors.push(issue('rules', indexPath, error.message));
    }
  }

  const rules = [];
  const prefixes = new Map();

  for (const fileName of fileNames) {
    if (fileName === '00-index.md') continue;

    const filePath = path.join(rulesDir, fileName);
    const match = RULE_FILE_PATTERN.exec(fileName);

    if (!match) {
      errors.push(
        issue('rules', filePath, '规则文件名应为“两位编号-小写短横线.md”，例如 04-content.md')
      );
    } else if (prefixes.has(match[1])) {
      errors.push(issue('rules', filePath, `编号 ${match[1]} 与 ${prefixes.get(match[1])} 重复`));
    } else {
      prefixes.set(match[1], fileName);
    }

    const text = readText(repoRoot, filePath, overrides);
    if (ABSOLUTE_PATH_PATTERN.test(text)) {
      errors.push(issue('rules', filePath, '规则正文不应包含本机盘符绝对路径'));
    }

    let status = 'active';
    try {
      status = readContentStatus(text);
    } catch (error) {
      errors.push(issue('rules', filePath, error.message));
    }
    if (status === 'deprecated') {
      errors.push(
        issue('rules', filePath, `内置规则 ${fileName} 不能停用；content/rules 下内容均为内置，个人规则请放 local/rules`)
      );
    }

    const indexed = status === 'deprecated' ? true : indexText.includes(fileName);
    if (!indexed) {
      errors.push(issue('rules', filePath, '未在 00-index.md 的阅读顺序或文件职责中登记'));
    }

    rules.push({ file: fileName, indexed, status, scope: repoSource.scope, tracked: true, builtin: true });
  }

  for (const match of indexText.matchAll(RULE_REFERENCE_PATTERN)) {
    if (!fileNames.includes(match[1])) {
      errors.push(issue('rules', indexPath, `引用了不存在的规则文件 ${match[1]}`));
    }
  }

  if (localSource && fs.existsSync(localSource.dir)) {
    rules.push(...lintLocalRules(repoRoot, localSource, errors, overrides));
  }

  if (rules.length === 0) {
    warnings.push(issue('rules', rulesDir, '当前没有规则文件'));
  }

  return rules;
}

function lintLocalRules(repoRoot, source, errors, overrides) {
  const fileNames = fs
    .readdirSync(source.dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name)
    .sort();
  const rules = [];

  for (const fileName of fileNames) {
    const filePath = path.join(source.dir, fileName);
    const name = fileName.replace(/\.md$/, '');
    const match = LOCAL_RULE_FILE_PATTERN.exec(fileName);

    if (name === '00-index') {
      errors.push(
        issue('rules', filePath, '本机规则不要使用 00-index.md，索引只属于仓库规则 content/rules')
      );
    } else if (/^\d{2}-/.test(name)) {
      errors.push(
        issue('rules', filePath, '本机规则文件名不要带两位编号前缀，编号只用于仓库规则')
      );
    } else if (!match) {
      errors.push(
        issue('rules', filePath, '本机规则文件名应为“小写短横线.md”，例如 local-notes.md')
      );
    }

    const text = readText(repoRoot, filePath, overrides);
    let status = 'active';
    try {
      status = readContentStatus(text);
    } catch (error) {
      errors.push(issue('rules', filePath, error.message));
    }

    // 本机规则服务于本机环境，允许写盘符路径；入口只列标题与文件位置。
    rules.push({
      file: `local/rules/${fileName}`,
      indexed: true,
      status,
      scope: source.scope,
      tracked: false,
      builtin: false
    });
  }

  return rules;
}

function lintLocalRulesEntry(repoRoot, rules, warnings, overrides) {
  const activeLocal = rules.filter((rule) => rule.scope === 'local' && rule.status !== 'deprecated');
  if (activeLocal.length === 0) return;

  const templatePath = path.join(repoRoot, 'content', 'templates', 'entry-index.md');
  if (!fs.existsSync(templatePath)) return;
  if (readText(repoRoot, templatePath, overrides).includes('{{localRulesSection}}')) return;

  warnings.push(
    issue(
      'templates',
      templatePath,
      '入口模板缺少 {{localRulesSection}}，本机规则不会出现在入口；恢复该占位符或删除本机规则'
    )
  );
}

function lintSkills(repoRoot, errors, warnings, overrides) {
  const sources = skillSourceDirs(repoRoot, { includeMissing: true });
  const repoSource = sources.find((source) => source.scope === 'repo') ?? sources[0];
  if (!fs.existsSync(repoSource.dir)) {
    errors.push(issue('skills', repoSource.dir, '缺少 content/skills 目录'));
    return [];
  }

  const skills = [];
  const names = new Map();

  for (const source of sources) {
    if (!fs.existsSync(source.dir)) continue;
    const isLocal = source.scope === 'local';
    const dirNames = fs
      .readdirSync(source.dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    for (const dirName of dirNames) {
      const skillDir = path.join(source.dir, dirName);
      const filePath = path.join(skillDir, 'SKILL.md');

      if (!fs.existsSync(filePath)) {
        errors.push(issue('skills', skillDir, '技能目录缺少 SKILL.md'));
        continue;
      }

      const text = readText(repoRoot, filePath, overrides);
      const { meta } = parseFrontmatter(text);
      const name = String(meta.name ?? '').trim();
      const description = String(meta.description ?? '').trim();
      const declaredBuiltin = meta.builtin === true || String(meta.builtin).toLowerCase() === 'true';
      const builtin = !isLocal;
      let status = 'active';
      if (meta.status !== undefined) {
        try {
          status = normalizeContentStatus(meta.status);
        } catch (error) {
          errors.push(issue('skills', filePath, error.message));
        }
      }
      const scopeLabel = isLocal ? '本机技能' : '技能';

      if (!SKILL_NAME_PATTERN.test(dirName)) {
        errors.push(issue('skills', skillDir, '技能目录名应为小写短横线格式'));
      }
      if (!name) {
        errors.push(issue('skills', filePath, 'frontmatter 缺少 name'));
      } else if (name !== dirName) {
        errors.push(issue('skills', filePath, `name“${name}”与目录名“${dirName}”不一致`));
      }
      if (!description) {
        errors.push(issue('skills', filePath, 'frontmatter 缺少 description（写清触发场景）'));
      } else if (description.length < 10) {
        warnings.push(issue('skills', filePath, 'description 偏短，建议写清触发场景'));
      }
      if (ABSOLUTE_PATH_PATTERN.test(text)) {
        if (isLocal) {
          warnings.push(
            issue('skills', filePath, '本机技能正文包含本机盘符绝对路径；建议改为从机器档案取路径')
          );
        } else {
          errors.push(issue('skills', filePath, '技能正文不应包含本机盘符绝对路径'));
        }
      }
      if (name && names.has(name)) {
        const existing = names.get(name);
        if (existing.scope !== source.scope) {
          const localPath = isLocal ? filePath : existing.file;
          warnings.push(
            issue(
              'skills',
              localPath,
              `本机技能“${name}”与内置技能同名，构建、入口与部署以本机版为准，内置版被跳过`
            )
          );
        } else if (isLocal) {
          errors.push(
            issue('skills', filePath, `本机技能 name“${name}”与 ${existing.file} 重复`)
          );
        } else {
          errors.push(issue('skills', filePath, `技能 name“${name}”与 ${existing.label} 重复`));
        }
      } else if (name) {
        names.set(name, {
          scope: source.scope,
          file: toPosixPath(path.relative(repoRoot, filePath)),
          label: isLocal ? `本机技能 ${dirName}` : dirName
        });
      }

      if (builtin && status === 'deprecated') {
        errors.push(
          issue('skills', filePath, `内置技能 ${name || dirName} 不能停用；个人技能请放 local/skills`)
        );
      }

      skills.push({
        name: name || dirName,
        dir: dirName,
        scope: source.scope,
        tracked: source.tracked,
        file: toPosixPath(path.relative(repoRoot, filePath)),
        description,
        status,
        builtin,
        declaredBuiltin
      });
    }
  }

  for (const required of REQUIRED_BUILTIN_SKILLS) {
    const skill = skills.find((item) => item.name === required && item.scope === 'repo');
    if (!skill) {
      errors.push(issue('skills', repoSource.dir, `缺少内置技能 ${required}；内置技能只能通过仓库维护`));
    } else if (!skill.declaredBuiltin) {
      errors.push(
        issue('skills', path.join(repoSource.dir, required, 'SKILL.md'), `内置技能 ${required} 必须标记 builtin: true`)
      );
    }
  }

  return skills;
}

function readText(repoRoot, filePath, overrides) {
  const key = toPosixPath(path.relative(repoRoot, filePath));
  if (Object.hasOwn(overrides, key)) return overrides[key];
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
}

function issue(scope, filePath, message) {
  return {
    scope,
    file: toPosixPath(filePath),
    message
  };
}
