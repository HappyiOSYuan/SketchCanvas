# 1、新增访谈记录

**简要描述：**

- 新增访谈记录

**请求URL：**

- /saleInterview/addCustomerInterview.do

**请求示例**

```
# 代码块里的井号不是标题
{ "customer": 124 }
```

| **参数名**       | **必选** | **类型**  | **说明**                 |
| ------------- | ------ | ------- | ---------------------- |
| userIds       | 否      | String  | 何人可见用户id        |
| customer      | 是      | Integer | 客户id                   |

**返回示例**

| {  "code": 200 } |
| ---------------- |

**返回参数说明**

| **参数名** | **类型**  | **说明**      |
| ------- | ------- | ----------- |
| code    | Integer | 200正确 400错误 |
| msg     | String  | 错误信息        |

# 2. 修改访谈记录

- /saleInterview/updateCustomerInterview.do
