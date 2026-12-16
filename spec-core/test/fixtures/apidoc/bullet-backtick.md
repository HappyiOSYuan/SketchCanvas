### 12. 可领材料列表

- 接口：`/pickingApply/getUserMtList.do`　方式：表单

**接口说明**：不传 `category` 时用 `/pickingApply/getUserMtList.do`；原 `/picking/getUserMtListTree.do` 已注释。

**入参说明**

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| category | int | 否 | 分类 id |
| mtIds | string | 是 | 材料 id |

**返回参数说明**

| 字段 | 类型 | 说明 |
|---|---|---|
| [].id | int | 材料 id |

### 12.1 子接口

- 接口：`/pickingApply/getOther.do`　方式：**JSON**
