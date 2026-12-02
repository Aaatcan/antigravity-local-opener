# Antigravity Local Opener

轻量级 Windows 本机文件定位/打开伴生服务，专门解决 AI Agent 客户端（如 Google Antigravity）在聊天中点击 `file:///` 只能拉起代码编辑器、而从受限终端直接调 `explorer.exe` 又无法弹窗的痛点。

- **零第三方依赖**：仅依赖本机 Node.js 与 Windows 自带 `.NET Framework 4`（`csc.exe`）
- **免浏览器直弹 + 前台置顶**：支持由 AI 在后台直接触发，跳过浏览器、不产生多余标签页、不缩在任务栏闪烁
- **安全护栏**：仅监听 `127.0.0.1:18765`；自动生成本机随机 Token 防跨站误触；`/open` 禁止执行 `.exe`/`.bat`/`.ps1`/`.vbs` 等可执行脚本；无 VBS / 无隐藏 PowerShell 调用

## 文件说明

| 文件 | 作用 |
| :--- | :--- |
| `server.mjs` | 纯 Node.js HTTP 服务（`/health`、`/reveal`、`/open`） |
| `focus-explorer.cs` | 极简 Win32 窗口置顶源码（安装时编译为本地 `focus-explorer.exe`） |
| `ensure-running.ps1` | 健康探测、未运行时经计划任务自动拉起、支持 `-Reveal`/`-Open` 后台直弹及生成备查链接 |
| `install.ps1` | 一键安装脚本（编译置顶工具 + 注册无黑框开机自启计划任务 + 生成本机 Token） |
| `uninstall.ps1` | 一键停止服务并清理计划任务 |

## 快速安装（Windows 10 / 11）

前提：已安装 Node.js（建议 v18+）。

```powershell
git clone https://github.com/Aaatcan/antigravity-local-opener.git
cd antigravity-local-opener
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

安装完成后会：
1. 自动将 `focus-explorer.cs` 编译为本机 `focus-explorer.exe`；
2. 注册用户级 Windows 计划任务 `AntigravityLocalOpener`（无需管理员权限，经原生 `conhost.exe --headless` 静默运行 `node.exe`）；
3. 启动服务并自动生成仅保存在本机的随机 `token.txt`；
4. 打印可直接粘贴进 `~/.gemini/GEMINI.md` 的全局规则片段。

> **安全软件提示**：若使用火绒等安全软件，建议将安装目录加入“信任区”，避免主动防御拦截自启或置顶动作。

## 日常命令

```powershell
# 1. 后台直弹资源管理器并置顶选中文件（不经过浏览器，同时输出备查链接）
powershell -NoProfile -ExecutionPolicy Bypass -File "<安装目录>\ensure-running.ps1" -Reveal -Target "<文件或目录绝对路径>"

# 2. 后台调用默认软件直接打开成品（PPT / 视频 / 图片 / PDF 等）
powershell -NoProfile -ExecutionPolicy Bypass -File "<安装目录>\ensure-running.ps1" -Open -Target "<文件绝对路径>"

# 3. 仅确保服务运行并输出可点击备查链接（不弹窗）
powershell -NoProfile -ExecutionPolicy Bypass -File "<安装目录>\ensure-running.ps1" -Target "<绝对路径>"
```

## 卸载

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
```
