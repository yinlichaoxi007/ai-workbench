import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as backupAction from '../core/actions/backup.mjs';
import * as buildAction from '../core/actions/build.mjs';
import * as contentAction from '../core/actions/content.mjs';
import * as deployAction from '../core/actions/deploy.mjs';
import * as detectAction from '../core/actions/detect.mjs';
import * as diagnoseAction from '../core/actions/diagnose.mjs';
import * as doctorAction from '../core/actions/doctor.mjs';
import * as logAction from '../core/actions/log.mjs';
import * as mergeAction from '../core/actions/merge.mjs';
import * as projectAction from '../core/actions/project.mjs';
import * as settingsAction from '../core/actions/settings.mjs';
import * as statusAction from '../core/actions/status.mjs';
import * as uninstallAction from '../core/actions/uninstall.mjs';
import { loadMachine } from '../core/lib/machine.mjs';
import { isAllowedProjectPath, PROJECT_MODES } from '../core/lib/projects.mjs';

const HOST = '127.0.0.1';
const IDLE_MS = 30 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;
const WEB_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'web');

const RUNNERS = {
  status: (ctx) => statusAction.run(ctx),
  detect: (ctx) => detectAction.run(ctx),
  doctor: async (ctx, params) => {
    const { actions } = await import('../core/registry.mjs');
    return doctorAction.run(ctx, params, actions);
  },
  diagnose: async (ctx, params) => {
    const { actions } = await import('../core/registry.mjs');
    return diagnoseAction.run(ctx, params, actions);
  },
  build: (ctx, params) => buildAction.run(ctx, params),
  content: (ctx, params) => contentAction.run(ctx, params),
  log: (ctx, params) => logAction.run(ctx, params),
  deploy: (ctx, params) => deployAction.run(ctx, params),
  merge: (ctx, params) => mergeAction.run(ctx, params),
  backup: (ctx, params) => backupAction.run(ctx, params),
  uninstall: (ctx, params) => uninstallAction.run(ctx, params),
  settings: (ctx, params) => settingsAction.run(ctx, params),
  scan: (ctx, params) => projectAction.runScan(ctx, params),
  attach: (ctx, params) => projectAction.runAttach(ctx, params),
  detach: (ctx, params) => projectAction.runDetach(ctx, params)
};

/**
 * 启动只监听本机回环地址的 GUI 服务。
 * @param {{repoRoot: string, hostname: string, port?: number}} options 启动选项
 * @returns {Promise<{port: number, token: string, close: () => void, whenClosed: Promise<void>}>} 服务句柄
 */
export async function startServer(options) {
  const token = randomBytes(32).toString('hex');

  const server = http.createServer((request, response) => {
    touchIdle();
    handleRequest({ request, response, token, repoRoot: options.repoRoot, hostname: options.hostname }).catch(
      (error) => {
        sendJson(response, error.statusCode ?? 500, {
          ok: false,
          error: error.message
        });
      }
    );
  });

  let idleTimer = null;
  const close = () => {
    if (idleTimer) clearTimeout(idleTimer);
    server.close();
    server.closeAllConnections?.();
  };
  const touchIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(close, IDLE_MS);
    idleTimer.unref?.();
  };
  touchIdle();

  const whenClosed = new Promise((resolve) => {
    server.on('close', resolve);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, HOST, () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    port: server.address().port,
    token,
    close,
    whenClosed
  };
}

async function handleRequest({ request, response, token, repoRoot, hostname }) {
  const url = new URL(request.url, `http://${HOST}`);

  if (request.method === 'GET' && (url.pathname === '/app.js' || url.pathname === '/style.css')) {
    return serveStatic(url.pathname, response);
  }

  if (!isAuthorized(request, url, token)) {
    const message = '缺少或错误的访问令牌。请使用 aiwb gui 输出的完整地址打开。';
    if (url.pathname.startsWith('/api/')) {
      return sendJson(response, 403, { ok: false, error: message });
    }
    return sendText(response, 403, message);
  }

  if (request.method === 'GET' && url.pathname === '/') {
    const html = fs.readFileSync(path.join(WEB_DIR, 'index.html'));
    response.writeHead(200, securityHeaders({ 'Content-Type': 'text/html; charset=utf-8' }));
    response.end(html);
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/run') {
    const body = await readJson(request);
    const result = await runAction({ body, repoRoot, hostname });
    return sendJson(response, 200, { ok: true, result });
  }

  if (request.method === 'GET' && url.pathname === '/api/ping') {
    return sendJson(response, 200, { ok: true });
  }

  sendJson(response, 404, { ok: false, error: '未知接口' });
}

async function runAction({ body, repoRoot, hostname }) {
  const action = typeof body?.action === 'string' ? body.action : '';
  const runner = RUNNERS[action];
  if (!runner) {
    throw httpError(400, `不支持的动作：${action || '（未指定）'}`);
  }

  const params = sanitizeParams(body?.params);
  assertAllowed(action, params, { repoRoot, hostname });
  const contentCreate =
    action === 'content' &&
    ['new-rule', 'new-skill'].includes(params.positionals[0]) &&
    params.dryRun !== true;
  const writes =
    params.apply ||
    (action === 'backup' && params.positionals[0] === 'create') ||
    contentCreate ||
    (action === 'diagnose' && params.zip === true);
  if (writes && body?.confirm !== true) {
    throw httpError(403, '执行写入前需要在界面中确认');
  }

  return runner(
    { repoRoot, hostname, now: new Date(), source: 'gui' },
    { ...params, positionals: params.positionals }
  );
}

function assertAllowed(action, params, { repoRoot, hostname }) {
  if (action === 'build' && !params.check) {
    throw httpError(403, 'GUI 只允许 build --check，不写入构建产物');
  }
  if (action === 'content') {
    assertAllowedContent(params);
  }
  if (
    action === 'backup' &&
    !['list', 'create', 'prune', 'restore'].includes(params.positionals[0])
  ) {
    throw httpError(
      400,
      '用法：backup list、backup create、backup prune 或 backup restore <工具 id> <时间戳>'
    );
  }
  if (action === 'deploy' && params.apply && params.dryRun) {
    throw httpError(400, 'apply 与 dryRun 不能同时使用');
  }
  if (action === 'merge') {
    if (params.contentFile || params.contentSplitFile) {
      throw httpError(403, 'GUI 不读取任意文件，合并内容由页面编辑器提交');
    }
    if (params.apply && params.dryRun) {
      throw httpError(400, 'apply 与 dryRun 不能同时使用');
    }
  }
  if (action === 'scan' && params.root) {
    throw httpError(403, 'GUI 扫描只使用机器档案中的项目父级，不接收自定义路径');
  }
  if (action === 'log') {
    if (params.apply || params.dryRun) {
      throw httpError(400, '操作历史是只读操作，不接收写入参数');
    }
    if (params.limit !== undefined) {
      const limit = Number(params.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
        throw httpError(400, 'limit 必须是 1 到 1000 的整数');
      }
    }
  }
  if (action === 'diagnose') {
    if (params.apply || params.dryRun) {
      throw httpError(400, '诊断包不接受 apply 或 dryRun');
    }
    if (params.zip !== true) {
      throw httpError(403, 'GUI 诊断页只生成 zip 诊断包');
    }
  }
  if (action === 'settings') {
    const subcommand = params.positionals[0] ?? (params.changes ? 'set' : 'show');
    if (!['show', 'set', 'unset'].includes(subcommand)) {
      throw httpError(400, '用法：settings show、settings set 或 settings unset');
    }
    if (subcommand === 'show' && (params.apply || params.changes)) {
      throw httpError(400, '查看设置不接收 apply 或 changes');
    }
    if (subcommand !== 'show' && !params.changes) {
      throw httpError(400, '设置修改需要提交 changes 对象');
    }
    if (params.changes && Object.keys(params.changes).length === 0) {
      throw httpError(400, 'changes 不能为空');
    }
    if (params.expectedFileHash && !/^(sha256:)?[0-9a-fA-F]{64}$/.test(params.expectedFileHash)) {
      throw httpError(400, 'expectedFileHash 必须是完整的 SHA-256 哈希');
    }
    if (params.apply && params.dryRun) {
      throw httpError(400, 'apply 与 dryRun 不能同时使用');
    }
  }
  if (action === 'attach' || action === 'detach') {
    if (!params.path || !path.isAbsolute(params.path)) {
      throw httpError(400, '需要项目绝对路径');
    }
    if (params.apply && params.dryRun) {
      throw httpError(400, 'apply 与 dryRun 不能同时使用');
    }
    if (action === 'attach' && params.mode && !PROJECT_MODES.includes(params.mode)) {
      throw httpError(400, `未知挂载方式：${params.mode}`);
    }
    let allowed = false;
    try {
      allowed = isAllowedProjectPath(loadMachine(repoRoot, hostname), params.path);
    } catch {
      allowed = false;
    }
    if (!allowed) {
      throw httpError(403, '项目不在机器档案允许的范围内；先在机器档案登记或让扫描发现该项目');
    }
  }
}

function assertAllowedContent(params) {
  const [subcommand, kind, name] = params.positionals;

  if (
    !['lint', 'list', 'read', 'save', 'status', 'delete', 'reset', 'new-rule', 'new-skill'].includes(
      subcommand
    )
  ) {
    throw httpError(
      400,
      '用法：content lint、list、read <类型> <名称>、save <类型> <名称>、status <类型> <名称> --status active|deprecated、delete <类型> <名称>、reset <类型> <名称>、new-rule 或 new-skill'
    );
  }
  if (params.scope !== undefined && !['repo', 'local'].includes(params.scope)) {
    throw httpError(400, 'scope 只能是 repo 或 local');
  }
  if (params.contentFile) {
    throw httpError(403, 'GUI 不读取任意文件，内容由页面编辑器提交');
  }

  if (subcommand === 'lint' || subcommand === 'list') {
    if (params.apply || params.content !== undefined) {
      throw httpError(400, `${subcommand} 是只读操作，不接收正文或写入参数`);
    }
    return;
  }

  if (subcommand === 'read') {
    if (!kind || !name) throw httpError(400, '读取内容需要指定类型和名称');
    if (params.apply || params.content !== undefined) {
      throw httpError(400, '读取内容不接收正文或写入参数');
    }
    return;
  }

  if (subcommand === 'save') {
    if (!kind || !name) throw httpError(400, '保存内容需要指定类型和名称');
    if (typeof params.content !== 'string' || params.content.trim() === '') {
      throw httpError(400, '保存内容不能为空');
    }
    if (params.apply && params.dryRun) {
      throw httpError(400, 'apply 与 dryRun 不能同时使用');
    }
    if (
      params.expectedFileHash &&
      !/^(sha256:)?[0-9a-fA-F]{64}$/.test(params.expectedFileHash)
    ) {
      throw httpError(400, 'expectedFileHash 必须是完整的 SHA-256 哈希');
    }
    if (params.apply && !params.expectedFileHash) {
      throw httpError(400, '保存前需要提交读取时的文件哈希');
    }
    return;
  }

  if (subcommand === 'delete') {
    if (!kind || !name) throw httpError(400, '删除内容需要指定类型和名称');
    if (params.content !== undefined) {
      throw httpError(400, '删除内容不接收正文');
    }
    if (
      params.expectedFileHash &&
      !/^(sha256:)?[0-9a-fA-F]{64}$/.test(params.expectedFileHash)
    ) {
      throw httpError(400, 'expectedFileHash 必须是完整的 SHA-256 哈希');
    }
    if (params.apply && !params.expectedFileHash) {
      throw httpError(400, '删除前需要提交读取时的文件哈希');
    }
    return;
  }

  if (subcommand === 'reset') {
    if (!kind || !name) throw httpError(400, '重置内容需要指定类型和名称');
    if (params.content !== undefined) {
      throw httpError(400, '重置内容按默认基准生成，不接收正文');
    }
    if (
      params.expectedFileHash &&
      !/^(sha256:)?[0-9a-fA-F]{64}$/.test(params.expectedFileHash)
    ) {
      throw httpError(400, 'expectedFileHash 必须是完整的 SHA-256 哈希');
    }
    if (params.apply && !params.expectedFileHash) {
      throw httpError(400, '重置前需要提交读取时的文件哈希');
    }
    return;
  }

  if (subcommand === 'status') {
    if (!kind || !name) throw httpError(400, '设置状态需要指定类型和名称');
    if (params.content !== undefined) {
      throw httpError(400, '设置状态按文件当前内容生成，不接收正文');
    }
    if (!['active', 'deprecated'].includes(params.status)) {
      throw httpError(400, 'status 只能是 active 或 deprecated');
    }
    if (
      params.expectedFileHash &&
      !/^(sha256:)?[0-9a-fA-F]{64}$/.test(params.expectedFileHash)
    ) {
      throw httpError(400, 'expectedFileHash 必须是完整的 SHA-256 哈希');
    }
    if (params.apply && !params.expectedFileHash) {
      throw httpError(400, '设置状态前需要提交读取时的文件哈希');
    }
    return;
  }

  if (!kind) throw httpError(400, '新建内容需要指定名称');
  if (params.content !== undefined) {
    throw httpError(400, '新建内容使用工作台生成的模板，不接收正文');
  }
  if (params.apply) {
    throw httpError(400, '新建内容使用 dryRun 预演，确认后直接创建');
  }
}

function sanitizeParams(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  return {
    tool: typeof input.tool === 'string' ? input.tool : undefined,
    path: typeof input.path === 'string' ? input.path : undefined,
    root: typeof input.root === 'string' ? input.root : undefined,
    mode: typeof input.mode === 'string' ? input.mode : undefined,
    keep:
      typeof input.keep === 'string' || typeof input.keep === 'number'
        ? input.keep
        : undefined,
    limit:
      typeof input.limit === 'string' || typeof input.limit === 'number'
        ? input.limit
        : undefined,
    title: typeof input.title === 'string' ? input.title : undefined,
    description: typeof input.description === 'string' ? input.description : undefined,
    status: typeof input.status === 'string' ? input.status : undefined,
    scope: typeof input.scope === 'string' ? input.scope : undefined,
    content: typeof input.content === 'string' ? input.content : undefined,
    contentSplit: typeof input.contentSplit === 'string' ? input.contentSplit : undefined,
    contentFile: typeof input.contentFile === 'string' ? input.contentFile : undefined,
    contentSplitFile: typeof input.contentSplitFile === 'string' ? input.contentSplitFile : undefined,
    changes: sanitizeChanges(input.changes),
    expectedFileHash:
      typeof input.expectedFileHash === 'string' ? input.expectedFileHash : undefined,
    expectedBuildHash:
      typeof input.expectedBuildHash === 'string' ? input.expectedBuildHash : undefined,
    expectedSplitHash:
      typeof input.expectedSplitHash === 'string' ? input.expectedSplitHash : undefined,
    check: input.check === true,
    apply: input.apply === true,
    dryRun: input.dryRun === true,
    build: input.build === true,
    local: input.local === true,
    zip: input.zip === true,
    force: input.force === true,
    parity: input.parity === true,
    positionals: Array.isArray(input.positionals)
      ? input.positionals.filter((item) => typeof item === 'string')
      : []
  };
}

function sanitizeChanges(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw httpError(400, 'changes 必须是对象');
  }

  const entries = Object.entries(raw);
  if (entries.length > 200) throw httpError(400, 'changes 设置项过多');
  const output = {};
  for (const [key, value] of entries) {
    if (typeof key !== 'string' || key.length === 0 || key.length > 200) {
      throw httpError(400, 'changes 含无效设置项名');
    }
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      throw httpError(400, `changes 含不允许的设置项：${key}`);
    }
    if (
      value !== null &&
      typeof value !== 'string' &&
      typeof value !== 'number' &&
      typeof value !== 'boolean'
    ) {
      throw httpError(400, `changes.${key} 的值类型不支持`);
    }
    output[key] = value;
  }
  return output;
}

function isAuthorized(request, url, token) {
  const header = request.headers['x-aiwb-token'];
  const query = url.searchParams.get('token');
  return header === token || query === token;
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(httpError(413, '请求体过大'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(httpError(400, '请求体不是合法 JSON'));
      }
    });
    request.on('error', reject);
  });
}

function serveStatic(pathname, response) {
  const fileName = pathname === '/app.js' ? 'app.js' : 'style.css';
  const contentType =
    fileName === 'app.js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8';
  const filePath = path.join(WEB_DIR, fileName);
  if (!fs.existsSync(filePath)) {
    sendText(response, 404, '静态资源不存在');
    return;
  }

  response.writeHead(200, securityHeaders({ 'Content-Type': contentType }));
  response.end(fs.readFileSync(filePath));
}

function securityHeaders(extra) {
  return {
    'Cache-Control': 'no-store',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'",
    'X-Content-Type-Options': 'nosniff',
    ...extra
  };
}

function sendJson(response, statusCode, payload) {
  if (response.headersSent) return;
  response.writeHead(statusCode, securityHeaders({ 'Content-Type': 'application/json; charset=utf-8' }));
  response.end(`${JSON.stringify(payload, null, 2)}\n`);
}

function sendText(response, statusCode, text) {
  if (response.headersSent) return;
  response.writeHead(statusCode, securityHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
  response.end(`${text}\n`);
}

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}
