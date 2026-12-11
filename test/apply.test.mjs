/**
 * 用一份最小 fixture 验证补丁的三种状态：apply → 有标记且语法通过；重复 apply → 拒绝；revert → 回到原样。
 * 不碰真实安装目录。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tool = path.join(here, '..', 'apply.mjs');

const fixture = `export class Gateway {
	/** OneBot 事件入口（实时推送和断线补拉共用）。 */
	async onEvent(event, { backfill = false } = {}) {
		const m = event;
		this.advanceCursor(m.channelId, m.timeMs, m.messageId);
		// 只有真正新的实质入站消息才算「换了话题」
		this.shouldClearRecentSent(m.channelId, m.text);
	}
	async sendReply(row, st, paragraphs, { isGroup = false, allOk = true, queuedCount = 0, interject = false, closing = false, voiced = [], memories = [], recallNote = {} } = {}) {
		const reason = !allOk ? '有消息没发出去' : '';
		this.note(allOk && queuedCount === 0 ? 'sent' : 'failed', { channelId: row.channel_id, title: row.title, text: paragraphs.join(' / '), reason, memories, ...recallNote });
		return allOk;
	}
}
`;

function run(args) {
  const r = spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fish-followup-'));
const dir = path.join(root, 'dsh-fish-soul');
fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'dsh-fish-soul', version: '0.19.49' }));
const target = path.join(dir, 'lib', 'gateway.js');
fs.writeFileSync(target, fixture);
const schemaTarget = path.join(dir, 'lib', 'config-schema.js');
fs.writeFileSync(schemaTarget, [
  'export const cfg = {',
  "\tsessionAllow: z.string().default('memory'),",
  '\t// #340 comment',
  '\textraAllow: z.array(z.string()).default([]),',
  '};',
  ''
].join('\n'));
const sessionTarget = path.join(dir, 'lib', 'gateway-session.js');
fs.writeFileSync(sessionTarget, [
  'export class S {',
  '\tasync chatPresetId() {',
  "\t\tconst presets = service(this.ctx, 'agentPresets');",
  "\t\tif (!presets || typeof presets.resolve !== 'function') return undefined;",
  '\t\treturn undefined;'
].join('\n'));

let failed = 0;
const assert = (cond, label, detail = '') => {
  console.log(`${cond ? '[ok]' : '[x] '} ${label}`);
  if (!cond) { failed += 1; if (detail) console.log('    ↳ ' + detail.trim().split('\n').slice(-4).join('\n    ')); }
};

const before = fs.readFileSync(target, 'utf8');

const check = run(['--check', '--dir', dir]);
assert(check.code === 0, '--check 在干净原件上通过', check.out);
assert(/全部锚点命中/.test(check.out), '--check 报告锚点全中');

const applied = run(['--apply', '--dir', dir]);
assert(applied.code === 0, '--apply 成功', applied.out);
const patched = fs.readFileSync(target, 'utf8');
assert(patched.includes('// >>> fish-followup:chain-methods'), '写入了 chain-methods 块');
assert(patched.includes('// >>> fish-followup:inbound'), '写入了 inbound 块');
assert(patched.includes('// >>> fish-followup:outbound'), '写入了 outbound 块');
assert(patched.includes('minSeconds: 180'), 'config.json 的数值被渲染进代码');
assert(patched.length > before.length, '文件确实变长');

const syntax = spawnSync(process.execPath, ['--check', target], { encoding: 'utf8' });
assert(syntax.status === 0, '打完补丁的 fixture 语法通过');

const twice = run(['--apply', '--dir', dir]);
assert(twice.code !== 0, '重复 --apply 被拒绝');

const reverted = run(['--revert', '--dir', dir]);
assert(reverted.code === 0, '--revert 成功');
assert(fs.readFileSync(target, 'utf8') === before, '回滚后与原件逐字节一致');

fs.rmSync(root, { recursive: true, force: true });
if (failed > 0) { console.error(`\n${failed} 项失败`); process.exit(1); }
console.log('\n全部通过');
