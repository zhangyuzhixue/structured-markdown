# CLI 接口

命令名暂定 smd。CLI 是 Core 的薄封装，供技术人员批量检查、转换、生成模板及 CI 集成。

```text
smd check <input> [--schema <file>] [--json]
smd parse <input> --schema <file> [-o <path>] [--force]
smd generate <input> --schema <file> [-o <path>] [--force]
smd template <schema> [-o <path>] [--force]
smd --help
smd --version
```

- check：检查 TOML 本身，或按显式指定的 TOML 检查 Markdown 文件及目录；根据输入类型区分。目录递归查找 Markdown 文件。--json 输出机器可读的诊断报告，而非题库数据。
- parse：Markdown 转通用 JSON；generate：通用 JSON 转 Markdown；template：由 TOML 生成空白 Markdown 模板。
- 批量转换保留相对目录结构，一份输入对应一份输出，文件扩展名随格式变化。不合并为业务题库。
- 单文件转换或生成未指定 -o 时输出到 stdout；指定 -o 时写入文件。批量转换必须指定输出目录。
- 输出文件已存在时默认拒绝覆盖，--force 显式允许覆盖。
- 批量转换先检查全部输入，再开始写入，避免因校验错误产生不完整的转换结果。实际 I/O 失败的处理及输出路径冲突检查由实现明确，不承诺文件系统事务。
- 存在 error 时禁止输出不合格数据；仅有 warning 时允许转换。
- 退出码：0 成功（允许警告），1 校验失败，2 参数或 I/O 等运行错误。
- 诊断与运行提示不得混入作为转换产物的 stdout JSON/Markdown；可使用 stderr。
- 不提供 CLI 项目配置文件、全局配置、模板注册、交互式界面或隐式模板搜索。经常执行的命令可由普通脚本封装。

teamdoc 生成下载文件的命令示意：

```bash
smd template schema.toml -o template.md
smd generate example.json --schema schema.toml -o example.md
```

跨文件资源检查仍为 Core / CLI 的候选能力，其具体输入和索引接口尚未确定，不提前增加命令。

递归检查按文件名排序查找扩展名匹配的普通文件，扩展名比较忽略大小写，递归时跳过符号链接。空输入目录、错误参数、读取错误和写入冲突返回 2。输入文件、规则文件以及映射到同一目标的输出不能被覆盖。批量操作会在写入前检查有效性和可预见的路径冲突。操作系统在写入阶段报错时，先前已写入的文件可能保留。

`check --json` 输出含 `ok`、`files`、`diagnostics` 的对象。校验失败在该报告中表示，参数及 I/O 错误输出到 stderr。
