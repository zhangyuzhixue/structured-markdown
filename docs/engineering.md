# 工程与发布

本项目独立仓库维护通用工具；teamdoc 负责正式模板、说明与统一使用入口。未来题库构建工具可复用 Core。

建议工程结构（未实施）：

```text
structured-markdown/
├── src/
│   ├── core/
│   ├── cli/
│   └── web/
├── docs/
├── examples/
├── tests/
└── README.md
```

已确认使用 TypeScript，使 CLI（Node.js）与浏览器共享一套 Core，无需 WebAssembly。Core 接收文本、数据及显式上下文，返回数据与诊断，不直接访问文件系统、网络或浏览器 UI。

其余推荐选型（实际实现前核对兼容性，不锁死依赖）：Svelte + Vite（不使用 SvelteKit）、remark-parse / remark-gfm / remark-math、smol-toml、KaTeX（需核对未来学生端实际渲染兼容性）、Commander、Vitest、npm。建议单仓库单 package，CLI 和 Web 分别构建，初期不发布独立 npm 包或原生可执行程序。不需要数据库、独立业务后端、复杂 monorepo、UI 组件库、状态管理库或插件体系。

测试优先覆盖合法与非法模板、语法解析、结构约束、全半角/公式/代码块/空值等边界情况、JSON 与 Markdown 的往返转换及正文保真；建议使用真实文件作为测试夹具。CLI 与 Web 均复用 Core，不重复实现解析和检查逻辑。

## 仓库集成与发布（初版手动）

teamdoc 已使用 Hugo 并具备 Cloudflare Pages 相关配置及认证中间件。保留现有网站和部署流程，不新增独立网站、服务端或认证机制。

- structured-markdown 独立维护通用工具源代码；不依赖 teamdoc。
- teamdoc 维护正式 TOML、JSON 示例、编写指南及工具入口。
- 初版采用手动发布：技术人员在本地构建 Web，使用 CLI 检查正式 TOML 和 JSON 示例并生成 Markdown 下载文件，将静态发布文件手动复制到 teamdoc 仓库，审核后随 teamdoc 正常提交及部署。
- 建议将发布文件置于 static/tools/structured-markdown/，包含 index.html、assets/、正式 schema.toml 副本、template.md 和 example.md。正式源文件仍在 templates/question/；JSON 示例源文件不放入静态发布目录。路径为建议，实际集成时可调整。
- Web 从同一站点读取发布的 schema.toml，提供生成好的 Markdown 文件下载，在本地检查用户文档；不要求 Web 在运行时生成下载文件。
- 每次正式模板、示例或工具版本更新时，维护人员手动重新生成或替换相应产物，并检查模板、示例与当前工具的兼容性；发布目录内不遗留旧的构建资源。不得手工编辑生成文件代替更新源文件。
- 不引入 Git Submodule、跨仓库构建或触发器、工具版本 lock 文件、自动发布脚本及 npm 发布机制；实际需求增加后再评估。
- 工具程序版本及业务模板版本、通用模板规范版本分别管理，Web 重点展示业务模板版本。

实际部署前需核验子路径静态资源加载、访问控制覆盖及本地文件处理行为；当前仅检查过 teamdoc 仓库配置，尚未验证 Cloudflare 控制台设置。

## Core 职责

与浏览器 UI、文件系统和章鱼智学业务分离的核心逻辑：

- 解析与校验 TOML 规则。
- 解析 Markdown 为通用结构树，保留类型、编号、名称、属性、正文、子节点及源文件位置。
- 校验控制语法、允许的节点/属性、层级、次数、编号、名称/正文要求、值类型及约束、模板版本。
- 检查公式分隔符及渲染兼容性。
- 提供结构化诊断、空白模板生成与通用 JSON 双向转换接口；正式题库的字段映射由下游完成。
- 支持有足够上下文时的跨文件 ID、引用及资源检查；具体能力和接口待定。

检查结果至少包含文件名、行号、原始内容、原因与修改建议。缺少资源上下文时不应凭空认定引用不存在。结构不合法的文件不得作为合格数据导出。

## 未验证的工程事项

依赖兼容性、实际构建和测试、teamdoc 实际集成与部署验证仍待落实。其他未冻结事项见 [开发交接](handoff.md)。
