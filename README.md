# Structured Markdown

由 TOML 模板驱动的轻量结构化 Markdown 工具，面向需要编写、检查和转换结构化内容的团队。

当前版本为 0.1.0。首个应用场景为章鱼智学题库内容生产，核心工具可用于其他 TOML 模板。

## 核心功能

- Core：模板解析、文档解析与校验、Markdown 与 JSON 双向转换、空白模板生成。
- CLI：单文件及批量检查、转换与生成，供技术人员使用。
- Web：下载正式 Markdown 模板及示例，在浏览器本地检查文档；不提供编辑器、JSON 导出或在线存储。

技术方向：TypeScript，浏览器与 Node.js 共享同一套 Core。初版手动将静态 Web 产物集成到 teamdoc。

## 文档

| 文档 | 内容 |
| --- | --- |
| [项目范围](docs/scope.md) | 目标、边界与工作流 |
| [Markdown 语法](docs/markdown-syntax.md) | 控制标题、属性、层级及公式 |
| [TOML 规范](docs/toml-schema.md) | 模板配置、版本、约束与默认值 |
| [JSON 交换格式](docs/json-format.md) | 通用数据结构及保真要求 |
| [模板与示例生成](docs/generation.md) | 空白模板、完整示例与双向转换 |
| [检查机制](docs/validation.md) | 校验规则、诊断与错误恢复 |
| [CLI 接口](docs/cli.md) | 命令、输入输出与退出状态 |
| [Web 功能](docs/web.md) | 面向编写人员的界面与限制 |
| [工程与发布](docs/engineering.md) | 技术选型、测试、teamdoc 手动集成 |
| [开发交接](docs/handoff.md) | Codex 开发任务、验收与待定事项 |

## 开发

需要 Node.js 22.12+ 和 npm。在仓库根目录运行：

```bash
npm ci
npm run dev
npm run typecheck
npm test
npm run build
```

`npm run test:web` 使用 Chromium 验证开发服务和静态子路径。默认使用 `/usr/bin/chromium`，也可用 `SMD_CHROMIUM` 指定可执行文件。开发服务及默认静态产物使用 `examples/` 下的通用测试规则。

## CLI 快速使用

```bash
node dist/cli/smd.js check examples/schema.toml
node dist/cli/smd.js check examples/valid.md --schema examples/schema.toml
node dist/cli/smd.js parse examples/valid.md --schema examples/schema.toml
node dist/cli/smd.js generate examples/example.json --schema examples/schema.toml
node dist/cli/smd.js template examples/schema.toml
```

CLI 位于 `dist/cli/smd.js`，Web 产物位于 `dist/web/`。使用正式 TOML 和 JSON 替换测试下载文件的步骤见 [工程与发布](docs/engineering.md)。
