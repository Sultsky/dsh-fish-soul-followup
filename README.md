# dsh-fish-soul-followup

给 [`dsh-fish-soul`](https://www.npmjs.com/package/dsh-fish-soul) 打的一个**最小、可逆**补丁：私聊里她说完话、主人没回音时，过 3–9 分钟自己追一句，追两次还没回就自然收尾，而不是把话头扔在那儿。

fish-soul 本身不开放"发完话之后"的钩子，这件事在插件外面做不到，所以只能补在它的 `gateway.js` 里。补丁只做**插入**，不改上游任何一行。

## 它补了什么

| 块 | 文件 | 作用 |
|---|---|---|
| `chain-methods` | `lib/gateway.js` | 新增 `followUpCfg()` / `noteInboundForFollowUp()` / `armFollowUp()` / `fireFollowUp()` 四个方法 |
| `inbound` | `lib/gateway.js` | 主人一说话就取消待发的追问、清零连追计数 |
| `outbound` | `lib/gateway.js` | 私聊真发出去之后挂定时器（群里、主动开口、她自己说"聊完了"都不挂） |
| `chat-preset-schema` | `lib/config-schema.js` | 新增 `tools.chatPreset` 配置项 |
| `chat-preset-resolve` | `lib/gateway-session.js` | 聊天会话优先用 `tools.chatPreset` 指定的预设，未配置/解析失败回落宿主默认 |

`chatPreset` 用来把 QQ 聊天会话挂到一份只放行记忆和联网工具的预设上（默认 `claude-code` 每轮会带上整套编码工具，29 轮里光工具描述就 28k 字符）。

**和 [`dsh-fish-soul-extra`](https://github.com/Sultsky/dsh-fish-soul-extra) 的关系**：装了那个插件时，`fireFollowUp` 会先问它一句 `decideFollowUp()`，判定"这句不值得追"就不追；没装就按上面的固定节奏走，互不依赖。

## 用法

```bash
node apply.mjs --check      # 只验证锚点，不写文件
node apply.mjs --apply      # 备份 + 写入 + node --check（失败自动回滚）
node apply.mjs --revert     # 撤掉补丁，回到上游原样
```

默认目标是 `~/.dsh/profiles/desktop/node_modules/dsh-fish-soul`，可用 `--profile web` 或 `--dir <路径>` 改。打完**重启 DSH** 生效。

改追问节奏：编辑 `config.json`（`minSeconds` / `maxSeconds` / `maxChain` / `enabled`），再 `--apply` 一次——补丁块会被整体替换，不会叠加。

## 升级 fish-soul 之后

升级会覆盖 `node_modules`，补丁随之消失。流程是：

```bash
node apply.mjs --check    # 锚点还在不在
node apply.mjs --apply
```

`--check` 会逐个报告锚点命中情况；**任何一个没命中就停下来**，说明上游改了那段代码，需要人工看 diff，工具不会猜着打。`patches.json` 里的 `tested` 记录已验过锚点的版本（当前 `0.19.49 / 0.19.45 / 0.19.43`）。

备份按时间戳放在 `backups/`，`--revert` 是从当前文件里摘掉标记块，不依赖备份。

## 验证

```bash
npm test     # 用最小 fixture 走 apply → 重复 apply 被拒 → revert 逐字节还原
```

真实安装上做过：`--revert` 后与升级后的上游原件**逐字节一致**（`Get-FileHash` 比对），`--apply` 后三个文件 `node --check` 全过。

## 许可与声明

MIT。补丁作用于 `dsh-fish-soul`（其版权归原作者），本仓库不包含该项目的任何源码，只包含插入位置锚点和新增代码。升级导致的行为变化与本补丁无关；出问题先 `--revert`。
