# Antigravity × Codex

在 Antigravity 里和 Gemini 对话。需要查资料、读代码或改项目时，用 `/codex` 把这次任务交给本机 Codex，完成后由 Gemini 核对结果并解释。

[下载 macOS 插件](https://github.com/Yuwangzhi/Antigravity-Codex/releases/download/v1.2.0/codex-companion-1.2.0.zip) · [使用说明](使用说明.md) · [版本记录](https://github.com/Yuwangzhi/Antigravity-Codex/releases)

> /codex 对照官方文档查一下刚才那个报错，修好后跑测试。用两句话告诉我原因和影响。

## 在对话中使用

每次委托时输入 `/codex` 或说“让 Codex 做”。Gemini 根据这条消息决定是否需要检索、读取文件和修改项目。只说“继续”时仍由 Gemini 回答。

| 任务 | 可以直接这样说 |
| --- | --- |
| 只读检查 | 让 Codex 看看这次提交有没有漏掉边界条件，先别改。 |
| 联网调研 | /codex 核对这几篇论文的正式出版信息，附上原始链接。 |
| 临时调整 | /codex 这次推理用 high，修复刚才的问题，再跑一遍测试。 |

模型跟随本机 Codex，联动默认使用 **xhigh，Fast 关闭**。可以在同一句里指定模型、推理强度或“这次开启 Fast”。下一次委托恢复默认值，独立使用 Codex 时的设置保持不变。可用选项取决于本机 Codex 及当前账号。

## 可选的右侧进度栏

在会话右侧打开 **概览 → 扩展插件 → Codex 进度**，或直接说“打开 Codex 进度栏”。折叠时可以看到会话回报的模型、推理强度和 Fast 状态。展开后可以查看执行时间线、命令退出码、文件增删、Token 用量和历史耗时。

<p align="center">
  <img src="进度栏预览.png" width="42%" alt="浅色侧栏，检索时间线、Token 用量和历史任务">
  <img src="进度栏预览-改码.png" width="42%" alt="深色侧栏，命令明细、补丁增删和上下文占用">
</p>

预览来自隔离测试任务。文件统计基于补丁事件，可能遗漏终端直接写入的变化。Token 环图表示上下文占用，无法用它估算剩余时间或费用。

## 在 Mac 上安装

使用支持插件和 MCP Apps 的 Antigravity 桌面端、`agy` 命令行、Node.js 20 或更高版本，以及 `/usr/bin/python3`。插件从 `~/.local/bin/codex` 启动已登录的 Codex CLI，需要该版本支持 `app-server --stdio`。

1. [下载 v1.2.0 安装包](https://github.com/Yuwangzhi/Antigravity-Codex/releases/tag/v1.2.0)，在“下载”目录解压 `codex-companion-1.2.0.zip`。
2. 打开终端，确认 Codex 登录状态并安装解压后的目录。

   ```sh
   "$HOME/.local/bin/codex" login status
   agy plugin validate --strict "$HOME/Downloads/codex-companion"
   agy plugin install "$HOME/Downloads/codex-companion"
   ```

3. 在 Antigravity 中打开项目，选择 Gemini，新建对话试试“让 Codex 只读检查当前项目的目录结构”。

插件安装在 `~/.gemini/config/plugins/codex-companion/`。也可以从仓库根目录运行 `agy plugin install "$PWD/plugin"`。预构建文件已包含在仓库和安装包内。停用或卸载可在 **扩展插件 → 已安装 → Codex 联动** 中操作。

## 数据与权限

- 委托规则由 Gemini 遵循。任务说明及必要的项目内容会交给 Codex，结果返回当前 Gemini 对话。两个产品分别使用各自的账号和额度。
- 只读任务限制写入。明确要求修改时才请求工作区写权限。请核对终端提示中的项目目录，避免委托涉及凭据或禁止跨服务处理的材料。
- 本机进度栏保留最近 30 条已结束的任务摘要，包括项目名、相对变更路径、时间、模型设置和计数。摘要不保存提示词、完整命令或回复。详情见[使用说明](使用说明.md)。

## 开发与验证

`plugin/` 包含技能、规则、Python 执行脚本和打包后的侧栏。`src/` 是侧栏与 MCP 服务的源码，`tests/` 包含协议、界面和执行脚本测试。界面测试通过 Playwright 启动本机 Microsoft Edge 的隔离实例。

```sh
npm ci
npm run check
```

检查会重新构建插件、执行 Antigravity 严格校验并运行自动化测试。第三方组件的许可声明见 [NOTICES.txt](plugin/NOTICES.txt)。
