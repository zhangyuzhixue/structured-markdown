# TOML 模板规范

采用 TOML，扁平声明节点和属性，通过名称列表表达包含关系。数量约束集中在节点或属性自身的定义中，不为每一种父子关系分别配置。不同位置复用同一种节点或属性时，采用相同的数量约束；有真实需求后再扩展。

## 组织方式与示例

| 区域 | 用途 |
| --- | --- |
| template | 模板标识、名称、版本及说明 |
| document | 文档根节点允许的属性和子节点 |
| nodes | 各类结构节点及其约束 |
| attributes | 可复用的属性及其约束 |

```toml
[template]
id = "question"
name = "数学题目"
schema_version = 1
version = "1.0.0"

[document]
attributes = ["题型", "分值"]
children = ["题干", "小问"]

[nodes."题干"]
min = 1
max = 1
body = "required"

[nodes."小问"]
min = 1
numbered = true
body = "required"
attributes = ["分值"]
children = ["答案", "方法"]

[nodes."答案"]
min = 1
max = 1
body = "required"

[nodes."方法"]
min = 1
numbered = true
title = "required"
children = ["步骤"]

[nodes."步骤"]
min = 1
numbered = true
title = "required"
body = "required"
attributes = ["关联知识"]

[attributes."题型"]
type = "string"
min = 1
max = 1
enum = ["选择题", "填空题", "解答题"]

[attributes."分值"]
type = "number"
max = 1
min_value = 0

[attributes."关联知识"]
type = "reference"
```

示例仅用于展示通用规则，不代表正式题库结构；题型枚举也不意味着已经实现各题型的条件规则。小问与其他节点一样，可以通过 attributes 声明业务属性；类型、编号、名称是通用语法内置的结构信息，无需重复声明为业务属性。

## 版本

- schema_version：通用 TOML 模板规范的版本，由工具维护。
- version：具体业务模板的版本，由模板维护者管理。
- id：业务模板的稳定标识。
- Markdown 中的 `{模板: question}`、`{版本: 1.0.0}` 为保留全局属性。
- Web 显示当前正式模板版本并检查文档版本差异；初版不做自动迁移或历史版本兼容，版本不匹配应明确提示，不可误报为符合当前标准。

## 约束与默认值

| 字段 | 含义 / 默认值 |
| --- | --- |
| numbered | 是否需要编号；默认 false |
| title / body | required、optional、forbidden 三态；默认 optional |
| children / attributes | 允许的子节点及属性名称列表；默认空 |
| min / max | 在每个允许包含该节点或属性的父对象下的出现次数；默认 0 / 不限 |
| ordered | 是否按 children 声明的类型顺序排列；默认 false |
| type（属性） | string、integer、number、boolean、reference |
| enum | 可选的合法值集合 |
| min_value / max_value | 数值属性的取值范围，与出现次数分开 |

编号采用统一的连续递增规则，不另设配置。空值、布尔值及数值转换见 [检查机制](validation.md)；引用目标约束仍需明确。模板自身应检查未知字段或类型、重复关系、未定义引用、矛盾约束及结构深度。初版禁止递归节点。不支持任意表达式、自定义函数、脚本和复杂条件语言。

## 初版校验细节

`template` 与 `document` 必须存在，`nodes` 和 `attributes` 可省略。根对象同样支持 `body` 和 `ordered`，正文默认可选，位置在全局属性之后及第一个结构标题之前。节点及属性名称不含花括号、冒号、换行或边界空白。模板标识及版本使用无边界空白的非空单行文本，文档必须与之逐字匹配。数值边界为有限值，整数属性的边界为安全整数。枚举值须符合声明类型和数值范围，且不能重复。
