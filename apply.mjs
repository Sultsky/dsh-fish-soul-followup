#!/usr/bin/env node
/**
 * fish-soul-followup —— 给 dsh-fish-soul 加「没回音就追问」的最小补丁
 *
 *   node apply.mjs --check              # 只验证锚点，不写文件
 *   node apply.mjs --apply              # 备份 + 写入 + node --check（失败自动回滚）
 *   node apply.mjs --revert             # 撤掉补丁，回到上游原样
 *   node apply.mjs --apply --dir <路径>  # 对指定插件目录操作
 *   node apply.mjs --apply --profile web
 *
 * 设计原则：只插入，不改上游任何一行；每个块用 // >>> fish-followup:<id> 包住，
 * 升级后版本号变了也能靠锚点重新定位；缺失的锚点会被明确报出来，不猜。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SPEC = JSON.parse(fs.readFileSync(path.join(HERE, 'patches.json'), 'utf8'));
const CFG = JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8'));

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const mode = has('--apply') ? 'apply' : has('--revert') ? 'revert' : 'check';
const profile = val('--profile', 'desktop');
const pluginDir = val('--dir', path.join(os.homedir(), '.dsh', 'profiles', profile, 'node_modules', 'dsh-fish-soul'));
const backupsRoot = path.join(HERE, 'backups');

const begin = (id) => `// >>> fish-followup:${id}`;
const end = (id) => `// <<< fish-followup:${id}`;

function die(msg) { console.error('[x] ' + msg); process.exit(1); }
function ok(msg) { console.log('[ok] ' + msg); }
function info(msg) { console.log('[i] ' + msg); }

const configLiteral = `{ enabled: ${CFG.enabled !== false}, minSeconds: ${Number(CFG.minSeconds ?? 180)}, maxSeconds: ${Number(CFG.maxSeconds ?? 540)}, maxChain: ${Number(CFG.maxChain ?? 2)} }`;

function renderBlock(insert) {
  const body = insert.code.join('\n').replace('{{CONFIG}}', configLiteral);
  return `${begin(insert.id)}\n${body}\n${end(insert.id)}`;
}

function stripBlocks(text) {
  let out = text;
  let removed = 0;
  for (const file of SPEC.files) {
    for (const insert of file.inserts) {
      // 块可能被旧版工具黏在锚点行尾，所以不要求标记在行首：
      // 从 `// >>> id` 一直删到 `// <<< id` 及其后一个换行为止，锚点行本身原样保留。
      const re = new RegExp(`${escapeRe(begin(insert.id))}\\r?\\n[\\s\\S]*?${escapeRe(end(insert.id))}\\r?\\n?`, 'g');
      out = out.replace(re, () => { removed += 1; return ''; });
    }
  }
  return { text: out, removed };
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function eolOf(text) { return text.includes('\r\n') ? '\r\n' : '\n'; }

function planEdit(text, insert) {
  const re = new RegExp(insert.after, 'm');
  const matches = [...text.matchAll(new RegExp(insert.after, 'gm'))];
  if (matches.length === 0) return { ok: false, reason: `锚点未命中 ${insert.id}` };
  if (matches.length > 1) return { ok: false, reason: `锚点命中 ${matches.length} 次，无法唯一确定 ${insert.id}` };
  const m = matches[0];
  const lineEnd = m.index + m[0].length;
  return { ok: true, at: lineEnd, id: insert.id };
}

function applyTo(text, insert, eol) {
  const plan = planEdit(text, insert);
  if (!plan.ok) return plan;
  const block = renderBlock(insert).replace(/\n/g, eol);
  return { ok: true, text: text.slice(0, plan.at) + eol + block + text.slice(plan.at) };
}

function check() {
  if (!fs.existsSync(pluginDir)) die('找不到插件目录：' + pluginDir);
  const pkg = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'));
  info(`目标 ${pkg.name}@${pkg.version} → ${pluginDir}`);
  if (!SPEC.tested.includes(pkg.version)) {
    console.log(`[!] 这套锚点只在 ${SPEC.tested.join(' / ')} 上验证过，当前是 ${pkg.version}：即便 --check 通过，也建议先看一遍 diff。`);
  }
  let bad = 0;
  for (const file of SPEC.files) {
    const abs = path.join(pluginDir, file.path);
    if (!fs.existsSync(abs)) { console.log(`[x] 缺文件 ${file.path}`); bad += 1; continue; }
    const raw = fs.readFileSync(abs, 'utf8');
    const stripped = stripBlocks(raw);
    if (stripped.removed > 0) console.log(`[!] ${file.path} 里已有 ${stripped.removed} 个补丁块（重复 apply 会拒绝）`);
    for (const insert of file.inserts) {
      const plan = planEdit(stripped.text, insert);
      if (plan.ok) console.log(`[ok] ${file.path} :: ${insert.id}`);
      else { console.log(`[x] ${file.path} :: ${plan.reason}`); bad += 1; }
    }
  }
  if (bad > 0) { console.log(`\n[x] ${bad} 个锚点未通过 —— 上游很可能改过这几处，别硬打。`); process.exit(1); }
  ok('全部锚点命中，可以 --apply');
}

function syntaxOk(file) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  return r.status === 0 ? null : (r.stderr || '').trim();
}

function apply() {
  if (!fs.existsSync(pluginDir)) die('找不到插件目录：' + pluginDir);
  const pkg = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'));
  info(`目标 ${pkg.name}@${pkg.version} → ${pluginDir}`);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(backupsRoot, stamp);
  fs.mkdirSync(backupDir, { recursive: true });

  const staged = [];
  for (const file of SPEC.files) {
    const abs = path.join(pluginDir, file.path);
    const raw = fs.readFileSync(abs, 'utf8');
    const stripped = stripBlocks(raw);
    if (stripped.removed > 0) die(`${file.path} 里已有补丁块，先 --revert 再 apply`);
    const eol = eolOf(raw);
    let text = raw;
    for (const insert of file.inserts) {
      const r = applyTo(text, insert, eol);
      if (!r.ok) die(r.reason);
      text = r.text;
    }
    const backup = path.join(backupDir, file.path.replace(/[\\/]/g, '__'));
    fs.copyFileSync(abs, backup);
    staged.push({ abs, text, backup });
  }

  for (const s of staged) {
    fs.writeFileSync(s.abs, s.text);
    const err = syntaxOk(s.abs);
    if (err) {
      for (const x of staged) fs.copyFileSync(x.backup, x.abs);
      die(`node --check 失败，已全部回滚：\n${err}`);
    }
  }
  ok(`写入 ${staged.length} 个文件，node --check 通过`);
  info(`备份：${backupDir}`);
  info('重启 DSH 后生效；升级 fish-soul 后重跑 --check --apply。');
}

function revert() {
  if (!fs.existsSync(pluginDir)) die('找不到插件目录：' + pluginDir);
  let total = 0;
  for (const file of SPEC.files) {
    const abs = path.join(pluginDir, file.path);
    if (!fs.existsSync(abs)) continue;
    const raw = fs.readFileSync(abs, 'utf8');
    const { text, removed } = stripBlocks(raw);
    if (removed === 0) continue;
    fs.writeFileSync(abs, text);
    total += removed;
    ok(`${file.path} 撤掉 ${removed} 个补丁块`);
  }
  if (total === 0) info('没有补丁块，无需回滚');
  else info('已回到上游原样，重启 DSH 后生效。');
}

if (mode === 'apply') apply();
else if (mode === 'revert') revert();
else check();
