# 便签接口文档（虚构示例）

### 1. 便签列表

- 接口：`/note/list.do`　方式：表单

**入参说明**

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| pageNo | int | 是 | 页码，从 1 开始 |
| pageSize | int | 否 | 每页条数，默认 20 |

**返回参数说明**

| 字段 | 类型 | 说明 |
|---|---|---|
| list[].id | int | 便签 id |
| list[].title | string | 标题 |
| list[].updateTime | string | 最近更新时间 |

### 2. 便签详情

- 接口：`/note/detail.do`　方式：表单

**入参说明**

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| id | int | 是 | 便签 id |

**返回参数说明**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | int | 便签 id |
| title | string | 标题 |
| content | string | 正文 |
| updateTime | string | 最近更新时间 |

### 3. 保存便签

- 接口：`/note/save.do`　方式：**JSON**

**入参说明**

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| id | int | 否 | 便签 id；不传 = 新建 |
| title | string | 是 | 标题 |
| content | string | 否 | 正文 |

**返回参数说明**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | int | 保存后的便签 id |
