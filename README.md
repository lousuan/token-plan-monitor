# Token Plan Monitor

GNOME Shell 顶栏扩展：轮换显示多个 AI Coding Plan 的剩余额度（5 小时 / 周 / 月窗口），点击查看各套餐卡片、进度条与重置倒计时。

支持 GNOME Shell 46–50。只使用各 Provider **官方公开文档**提供的查询方式。

## 支持情况

| Provider | 凭据 | 数据来源 |
| --- | --- | --- |
| 火山引擎 AgentPlan | IAM AK / SK | 官方 `GetAFPUsage` OpenAPI（V4 签名） |
| OpenCode Go | Go API Key | 官方用量接口 `GET https://opencode.ai/zen/go/v1/usage` |

同一个 Provider 类型可以添加多个实例（不同订阅分别显示）。扩展只查询已填写凭据的实例；查询失败时不会把未知状态显示成 `0%`。

OpenCode Go 的官方用量接口只返回 5 小时 / 周 / 月三个窗口的 `percent` 与 `resetsAt`，**不提供**套餐到期时间或 API Key 过期时间。月窗口的 `resetsAt` 是当前付费周期的结束/续费时刻，扩展已把它作为月窗口的重置倒计时显示；没有单独的“套餐过期”字段可查。

## 配置凭据

最简单的方式是打开扩展的**设置页**：右上角 **+** 添加服务商，进入子页编辑显示名称、顶栏缩写和凭据字段（密钥默认掩码，右侧按钮可查看）。OpenCode Go 不显示月度重置选项（接口会返回月窗口重置时间）；其他服务商可选手动配置。凭据保存在本地 `credentials.json`（权限 600），不写入 GSettings。

手工编辑 JSON 同样支持：

```bash
cp credentials.example.json credentials.json
chmod 600 credentials.json
```

- `opencodeGo.apiKey`：OpenCode Go 的 API Key（控制台或 `opencode auth` 获取）。
- `volcengineAgentPlan.accessKeyId` / `secretAccessKey`：IAM AK/SK，不是模型推理 API Key。建议使用仅有必要只读权限的子账号凭据。
- `volcengineAgentPlan` 实例可配置 `monthlyReset`（如 `17 08:30:00`）：接口不返回月度重置时间时，按每月该时刻计算倒计时。OpenCode Go 不使用该选项。

不要提交 `credentials.json`；它已被 `.gitignore` 排除。设置页可以指定凭据文件路径，留空时读取扩展目录中的 `credentials.json`。

## 本地安装

安装目录名必须与扩展 UUID 一致：

```bash
UUID=token-plan-monitor@lousuan.github.io
DEST="$HOME/.local/share/gnome-shell/extensions/$UUID"
mkdir -p "$DEST/schemas" "$DEST/providers"
cp metadata.json extension.js prefs.js panel-format.js stylesheet.css "$DEST/"
cp providers/*.js "$DEST/providers/"
cp schemas/org.gnome.shell.extensions.token-plan-usage.gschema.xml "$DEST/schemas/"
glib-compile-schemas "$DEST/schemas"
gnome-extensions enable "$UUID"
```

X11 会话可按 `Alt+F2` 输入 `r` 重载 Shell；Wayland 会话需注销后重新登录。

## 显示规则

顶栏按可配置间隔轮换显示各实例，格式为 `缩写 5小时 88% 周 72% 月 ∞ | 6 天`（一律显示**剩余**额度；无对应限额的窗口显示 ∞）。月窗口有重置时间时追加 `| x 天`（不足 1 天显示 `x 小时`，普通字体颜色）；查不到月度重置时间时不追加，保持原来的 `月 x%` 结尾。百分比按剩余量着色：剩余 ≤10% 红、≤30% 黄、其余绿。

点击顶栏打开下拉：每个实例一张卡片，左侧名称与类型，右侧三个窗口的进度条、剩余百分比与重置倒计时；底部可立即刷新或打开设置。

- `AI …`：正在首次刷新
- `AI --`：未配置任何实例
- `AI !`：全部实例查询失败

自动刷新默认每 5 分钟一次（60–3600 秒可配）；打开菜单时若数据已超过 15 秒未更新会自动刷新一次。

## 隐私与稳定性

- 凭据仅从本地 JSON 文件读取并发送到对应 Provider，不写入 GSettings，也不会输出到错误日志。
- 请遵守各 Provider 的 Coding Plan 使用政策。此扩展只做个人只读用量展示。

## 校验与打包

```bash
glib-compile-schemas --strict schemas
tools/run-tests.sh          # 全部纯 JS 单元测试；或逐个运行 tests/provider/*.js
tools/test-shell.sh         # GNOME 50+：临时 headless Shell 冒烟测试，不需要注销
tools/package.sh             # 生成可上传 extensions.gnome.org 的 zip
```

`tools/test-shell.sh` 会重新打包，用 `gnome-shell-test-tool --headless` 启动一个全新的临时 GNOME Shell，安装并启用扩展，确认顶栏指示器、后端模块以及三条进度条能正常加载和绘制。它不会影响当前桌面，也不会触发注销。
