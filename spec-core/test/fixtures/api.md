# 接口文档

### 1. 表单接口

- 接口：`/a/getList.do`　方式：表单

**入参说明**

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| id | int | 是 | 编号 |
| name | string | 否 | 名称 |

**返回参数说明**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | int | 编号 |
| title | string | 标题 |

### 2. JSON 接口

- 接口：`/a/judge.do`　方式：**JSON**

**入参说明**

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| material | int | 是 | 材料 id |
| num | number | 是 | 数量 |
| supplier | int | 否 | 供应商 |

**返回参数说明**

| 字段 | 类型 | 说明 |
|---|---|---|
| passed | boolean | 是否通过 |
| page | string | 需弹出的页面：`W39`/`AK39`/`BF2`，null = 无需弹页 |
| mode | string | 跳转提示，仅一个 `W39` |
| extra | string | 额外字段 |
| candidates[].supplier | int | 嵌套行，不参与 S15 |
| data | object | 外壳 |

### 3. 数组响应

- 接口：`/a/rows.do`　方式：表单

**入参说明**

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| list[].id | int | 是 | 嵌套入参 |
| list[].num | int | 是 | 嵌套入参 |

**返回参数说明**

| 字段 | 类型 | 说明 |
|---|---|---|
| [].id | int | 行 id |
| [].name | string | 行名 |

### 12.1 其他计划

- 接口：`/a/other.do`　方式：**multipart/form-data**

**返回参数说明**

| 字段 | 类型 | 说明 |
|---|---|---|
| x | int | x |

## 附录

- 接口：`/a/ignored.do`　方式：表单
