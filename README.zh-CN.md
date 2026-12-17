# NodeBB Integration

NodeBB 的 AI 与 MCP 集成层。

该插件将 NodeBB 连接到 AI 服务，提供基于论坛内容且遵循权限控制的语义搜索，提供兼容 OpenAI 的 LLM API，并通过模型上下文协议（MCP）向外部 AI 客户端开放论坛功能。

**其他语言：** [English](README.md) · [Русский](README.ru.md)

- **版本：** 0.7.2
- **许可证：** MIT
- **NodeBB：** 4.x
- **Node.js：** >= 22

## 功能

### AI 与语义搜索

- 独立配置 LLM 和 Embeddings 服务。
- 支持兼容 OpenAI API 的 LLM 和 Embeddings 服务提供商。
- 可配置 API 端点、API 密钥、模型和请求超时时间。
- 支持 LLM Chat Completions 和流式响应。
- 支持流式工具调用。
- 支持获取 LLM 模型列表。
- 在生成 Embeddings 前将 HTML 内容规范化为纯文本。
- 可配置 Embeddings 向量维度。
- 支持 OpenAI、Ollama、LM Studio、LocalAI 和 vLLM 等兼容 OpenAI API 的服务适配器。
- 验证返回的 Embeddings，包括向量维度和所有向量值是否为有限数值。
- 支持通过临时 collection 安全迁移 Qdrant 向量维度，并在索引成功后切换。
- 集成 Qdrant 向量数据库。
- 自动索引新建和更新的论坛帖子。
- 删除已删除或不再可用内容对应的向量。
- 支持排除指定分类。
- 使用 NodeBB 当前权限控制语义搜索结果。
- NodeBB 始终是帖子内容和访问权限的唯一可信来源。

### AI API

- 提供兼容 OpenAI 的模型查询和聊天补全 API 端点。
- 使用独立的 AI API 身份验证令牌。
- 支持普通响应和 Server-Sent Events（SSE）流式响应。
- 支持将多模态消息和工具调用消息转发给已配置的 LLM 服务提供商。
- AI API 独立于 MCP 的启用状态和身份验证。

### MCP 与 OAuth

- 使用 Streamable HTTP 传输协议的 MCP 服务器。
- 由插件管理的独立 MCP 子进程。
- MCP 客户端使用 OAuth 2.0 Authorization Code + PKCE（`S256`）进行身份验证。
- 支持公共 OAuth 客户端的 CIMD（Client ID Metadata Documents）。
- 提供明确的用户授权和 MCP 访问管理。
- 为向后兼容保留旧版静态 Bearer Token 身份验证。
- 内部 NodeBB API 使用独立的身份验证令牌。
- 可配置 MCP 监听地址、端口和身份验证模式。
- 提供 15 个用于论坛信息、内容读取、搜索和内容管理的 MCP 工具。

### 管理

- 提供 NodeBB ACP 管理配置界面。
- 为 LLM、Embeddings、AI API、Qdrant、索引和 MCP 提供独立配置区域。
- 显示 API 密钥配置状态，但不暴露服务提供商的密钥。
- 支持显示、复制和重新生成 AI API 令牌。
- 支持管理 MCP Bearer Token。

## 系统要求

- Node.js >= 22。
- npm >= 10。
- NodeBB >= 4.16.8。
- 正常运行的 NodeBB 实例。

使用相应功能还需要以下服务：

- 实现兼容 OpenAI Chat Completions API 的 LLM 服务提供商。
- 实现兼容 OpenAI Embeddings API 的 Embeddings 服务提供商。
- 用于语义搜索且可访问的 Qdrant 实例。

LLM 和 Embeddings 服务可以独立配置。它们可以使用不同的服务、端点、API 密钥和模型。

不依赖语义搜索的 MCP 工具可以独立于 LLM、Embeddings 和 Qdrant 配置运行。`search_knowledge` 工具需要正常工作的 Embeddings 服务和 Qdrant collection。

AI API 需要配置 LLM 服务提供商，但不要求启用 MCP。

## 安装

可以通过 NodeBB 管理界面或 NodeBB 标准插件安装流程安装本插件。

手动安装：

```bash
cd /path/to/nodebb
npm install nodebb-plugin-integration
```

按照当前 NodeBB 部署方式构建并重启 NodeBB。

安装完成后，打开：

**NodeBB ACP → Plugins → NodeBB Integration**

配置所需选项并保存。

## 升级说明

0.7.0 版本引入了新的 AI 配置和索引架构。

**升级后使用 AI 功能之前，请完成以下操作：**

1. 配置 LLM Base URL、API 密钥和模型。
2. 配置 Embeddings Base URL、API 密钥、模型和向量维度。
3. 确认 Qdrant collection 的向量维度与 Embeddings 配置一致。
4. 对论坛内容执行完整重新索引。

不要假定旧版 AI 或 Embeddings 设置会自动迁移。请明确配置新的 LLM 和 Embeddings 设置。

必须使用为 0.7.0 配置的 Embeddings 模型和向量维度重新生成现有 Qdrant 向量。为其他向量大小创建的 collection 不兼容。索引期间，插件会检查 collection 配置，并在发现不兼容时报告错误，而不会静默使用不兼容的 collection。

即使 collection 已存在且维度匹配，也必须执行完整重新索引：不同模型或配置生成的向量不应混合使用。

插件不会自动迁移旧向量，也不保证现有 collection 中包含兼容的 Embeddings。

MCP 和 OAuth 配置与新的 AI 配置相互独立。其设置和身份验证流程不依赖 LLM 和 Embeddings 服务提供商。

### 0.7.1 版本

0.7.1 版本新增了专门的迁移流程，用于更改现有 Qdrant collection 的 Embeddings 向量维度，同时改进了对兼容 OpenAI API 的 LLM 和 Embeddings 服务的支持。

从 0.7.0 升级时，如果当前 Embeddings 配置与 Qdrant collection 已经兼容，则无需仅因升级而执行维度迁移。普通的完整重新索引仍然是独立操作。

如果需要更改 Embeddings 向量维度，请使用专门的维度迁移操作。不要手动修改现有 collection 的维度，也不要尝试通过普通完整重新索引完成维度迁移。新向量将使用当前配置的 Embeddings 服务提供商和模型重新生成。

### 0.7.2 版本

0.7.2 版本新增了从零创建 Qdrant 知识索引的 bootstrap 流程、单篇帖子手动索引功能，以及 ACP 中已索引帖子数量的显示。Bootstrap、完整重新索引和 Embeddings 维度迁移现在共享操作锁，以避免操作冲突。

从 0.7.1 升级时，不需要仅因版本更新而执行维度迁移或完整重新索引。现有 Qdrant collection 和向量会保留。创建全新索引时使用 bootstrap；需要重新索引单篇帖子时使用手动索引功能。

## 配置

通过 NodeBB ACP 管理插件配置：

**NodeBB ACP → Plugins → NodeBB Integration**

### LLM

LLM 服务提供商用于聊天补全和 AI API。

| 设置 | 说明 |
|---|---|
| LLM Base URL | 兼容 OpenAI API 的基础 URL |
| LLM API Key | 服务提供商 API 密钥 |
| LLM Model | 默认聊天补全模型 |
| LLM Timeout | 请求超时时间，单位为毫秒 |

默认值：

| 设置 | 默认值 |
|---|---|
| LLM Base URL | `https://api.openai.com/v1` |
| LLM Model | 空；必须配置 |
| LLM Timeout | `60000` 毫秒 |

服务提供商必须实现兼容 OpenAI 的 Chat Completions API 和模型列表端点。

API 密钥会发送给已配置的 LLM 服务提供商。插件不会通过公开配置端点返回该密钥。

对于本地或自托管的 OpenAI 兼容服务，请配置相应的 Base URL 和模型。如果服务提供商不要求身份验证，可以将 API 密钥留空。

### Embeddings

Embeddings 与 LLM 独立配置。

| 设置 | 说明 |
|---|---|
| Embeddings Base URL | 兼容 OpenAI Embeddings API 的基础 URL |
| Embeddings API Key | 服务提供商 API 密钥 |
| Embeddings Model | Embeddings 模型名称 |
| Embeddings Dimensions | 预期向量维度 |
| Send Dimensions | 是否在服务提供商请求中包含 `dimensions` 参数 |
| Embeddings Timeout | 请求超时时间，单位为毫秒 |

默认值：

| 设置 | 默认值 |
|---|---|
| Embeddings Base URL | `https://api.openai.com/v1` |
| Embeddings Model | 空；必须配置 |
| Embeddings Dimensions | `1536` |
| Send Dimensions | 已启用 |
| Embeddings Timeout | `60000` 毫秒 |

服务提供商必须实现兼容 OpenAI 的 Embeddings API。

插件会验证每个返回的 Embedding：

- 响应必须包含 Embedding 向量。
- 向量长度必须与配置的维度一致。
- 每个向量值都必须是有限数值。

启用 **Send Dimensions** 后，配置的维度将作为 `dimensions` 参数发送给服务提供商。只有在所选服务提供商不支持此参数、且默认返回的向量维度已经符合配置时，才应禁用此选项。

Embeddings API 密钥独立于 LLM API 密钥，不会通过插件公开配置接口暴露。

### Embeddings 向量维度迁移

0.7.1 版本在 ACP 中提供了专门的工作流程，用于更改现有 Qdrant collection 的向量维度。

迁移过程包括：

1. 如果现有 Qdrant collection 可访问，则读取其实际向量维度。
2. 使用新配置的维度和 Cosine 距离创建临时目标 collection。
3. 重新生成论坛帖子 Embeddings，并将其索引到目标 collection。
4. 跟踪迁移期间发生的帖子更新和删除，并将这些变化同步到目标 collection。
5. 只有在索引和同步全部成功后，才将活动配置切换到目标 collection。
6. 切换后删除旧 collection。如果清理失败，新 collection 仍保持活动状态，旧 collection 可能需要手动删除。

如果迁移在切换之前失败，现有 collection 将继续保持活动状态。这不是对旧向量进行数学转换；插件会使用当前配置的 Embeddings 服务提供商和模型重新生成向量。

普通的**完整重新索引**与 **Embeddings 维度迁移**是不同的操作。完整重新索引会重建当前索引，但不会更改现有 collection 的维度。需要更改向量大小时，请使用维度迁移。

ACP 还会显示检测到的 collection 维度和迁移状态。如果 Qdrant 不可用，则可能显示已保存的维度设置并附带警告，因为此时无法验证 collection 的实际配置。

### AI API

插件提供兼容 OpenAI 的 API，使应用程序能够通过 NodeBB 使用已配置的 LLM。

AI API 使用独立自动生成的身份验证令牌。该令牌与以下凭据均相互独立：

- LLM 服务提供商 API 密钥。
- Embeddings 服务提供商 API 密钥。
- MCP OAuth 访问令牌和刷新令牌。
- 旧版 MCP Bearer Token。
- 内部 NodeBB API 令牌。

AI API 令牌显示在经过身份验证的 ACP 配置页面中，可以在那里复制或重新生成。

重新生成令牌会立即使使用旧令牌的客户端失效。

#### API 端点

基础路径：

`/api/v3/integration/ai/v1`

| 方法 | 端点 | 说明 |
|---|---|---|
| `GET` | `/models` | 获取已配置 LLM 服务提供商提供的模型列表 |
| `POST` | `/chat/completions` | 创建聊天补全 |

两个端点都需要以下身份验证头：

```http
Authorization: Bearer YOUR_AI_API_TOKEN
```

#### 获取模型列表

```bash
curl https://forum.example.com/api/v3/integration/ai/v1/models \
  -H "Authorization: Bearer YOUR_AI_API_TOKEN"
```

该端点会将模型列表请求转发给已配置的 LLM 服务提供商。

#### 聊天补全

```bash
curl https://forum.example.com/api/v3/integration/ai/v1/chat/completions \
  -H "Authorization: Bearer YOUR_AI_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "your-model",
    "messages": [
      {
        "role": "user",
        "content": "Hello"
      }
    ]
  }'
```

`model` 字段可以为单个请求指定模型。如果省略，则使用已配置的默认 LLM 模型。

API 使用兼容 OpenAI 的 Chat Completions 接口将请求转发给已配置的服务提供商。

消息和受支持的选项都会转发给服务提供商，包括工具调用消息，以及所选服务提供商支持的多模态消息内容。

#### 流式响应

将 `stream` 设置为 `true`，即可接收 Server-Sent Events：

```bash
curl -N https://forum.example.com/api/v3/integration/ai/v1/chat/completions \
  -H "Authorization: Bearer YOUR_AI_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "your-model",
    "stream": true,
    "messages": [
      {
        "role": "user",
        "content": "Write a short introduction."
      }
    ]
  }'
```

流式响应使用 `text/event-stream` Content-Type，并以以下内容结束：

```text
data: [DONE]
```

API 会处理客户端断开连接和响应背压。

AI API 独立于 MCP。禁用 MCP 不会禁用 AI API。

### Qdrant

| 设置 | 说明 |
|---|---|
| Qdrant URL | Qdrant 服务器 URL |
| Collection | 用于存储帖子向量的 collection |

默认值：

| 设置 | 默认值 |
|---|---|
| Qdrant URL | `http://qdrant:6333` |
| Collection | `nodebb_knowledge` |

索引帖子时，如果配置的 collection 不存在，插件会自动创建。新建 collection 使用已配置的 Embeddings 维度和 Cosine 距离。

索引期间，插件会检查现有 collection 的向量大小和距离配置。collection 必须满足：

- 向量大小与 `embeddingDimensions` 一致。
- 使用 Cosine 距离。

如果 collection 不兼容，插件会报告错误。插件不会自动调整或重新创建现有 collection。

### 搜索与索引

插件使用 Embeddings 对论坛帖子进行索引，并使用 Qdrant 存储和检索向量。

生成 Embeddings 前会对帖子内容进行规范化：

- 解析并移除 HTML 标记。
- 跳过脚本、样式、嵌入内容和其他非正文元素。
- 使用块级元素分隔内容，以保留文本结构。
- 保留代码和预格式化内容中的空白字符。
- 在生成 Embeddings 前将文本限制为最多 30,000 个字符。

索引器处理相关的 NodeBB 帖子和主题生命周期事件，包括帖子创建、编辑、删除和恢复，以及主题删除、恢复和移动。

每个帖子都对应一个确定性的向量 point ID。重新索引帖子时，会更新现有 point，而不是创建新的 point。

出现以下情况时，索引器会删除对应的帖子向量：帖子或主题被删除、帖子不可用、无法解析主题、分类无效，或分类被排除。

在单个 NodeBB 进程内，同一帖子的操作会串行执行，以避免索引和删除操作重叠。

#### 完整重新索引

ACP 提供 **Start full reindex** 操作，用于重建 Qdrant 索引。

打开 **NodeBB ACP → Plugins → NodeBB Integration**，在索引配置区域启动该操作。

重新索引过程：

1. 获取当前 NodeBB 帖子 ID 快照。
2. 按顺序处理帖子并更新对应的 Qdrant points。
3. 统计已处理、已索引、已跳过和失败的帖子。
4. 只有在快照中的所有帖子都成功处理后，才删除 Qdrant 中的过期 points。

如果任何帖子索引失败，则跳过过期向量清理。这样可以避免部分完成的重新索引删除仍可能需要的向量。

ACP 会显示操作状态和进度。同一个 NodeBB 进程中，已有重新索引任务运行时，不能启动另一个任务。

**多进程限制：** 索引操作和完整重新索引状态保存在进程内存中，不会在多个 NodeBB 进程之间协调。在多进程部署中，不同工作进程可能独立执行索引或重新索引任务，状态查询也可能被路由到另一个工作进程。目前尚未提供分布式协调机制。

#### 搜索权限

搜索结果不会仅根据向量相似度直接返回。

返回结果之前，插件会检查当前 NodeBB 用户是否有权读取对应的帖子和主题。随后，插件会从 NodeBB 获取最新的帖子和主题数据，并验证内容仍然可用，且属于预期的主题和分类。

**Excluded Categories** 允许排除指定分类，使其不参与索引和语义搜索。

Qdrant 仅作为向量索引使用；NodeBB 始终是帖子内容和访问权限的唯一可信来源。

## MCP 服务器

通过以下位置管理 MCP 设置：

**NodeBB ACP → Plugins → NodeBB Integration**

| 设置 | 说明 |
|---|---|
| Enable MCP | 启用或禁用 MCP 服务器 |
| Authentication mode | OAuth 2.0 或 Legacy Bearer Token |
| Bind address | MCP HTTP 服务器监听的地址 |
| Port | MCP HTTP 端口 |
| NodeBB URL | MCP 进程访问 NodeBB 时使用的内部 URL |
| Bearer token | 共享身份验证令牌；仅用于 Legacy Bearer 模式 |
| Service user UID | MCP 操作使用的 NodeBB 账户；仅用于 Legacy Bearer 模式 |

OAuth 2.0 是默认身份验证模式。每个 MCP 客户端都会授权一个特定的 NodeBB 用户。之后，MCP 操作将以该用户的身份和权限执行。

Legacy Bearer Token 模式为向后兼容而保留。在此模式下，所有客户端共享配置的 Bearer Token，MCP 操作以指定的服务用户身份执行。

默认 MCP 连接设置：

```text
Bind address: 127.0.0.1
Port:         3100
NodeBB URL:   http://127.0.0.1:4567
```

默认监听地址仅允许 localhost 访问。只有在确实需要远程访问且网络暴露受到保护时，才应修改此设置。

通过反向代理公开 MCP 时，请使用 HTTPS 发布外部 `/mcp` 端点。

### Nginx 反向代理

在论坛现有的 HTTPS `server` 块中添加以下 location。保留常规 NodeBB 代理 location（通常为 `location /`），以确保 OAuth 授权和元数据端点仍由 NodeBB 处理。

```nginx
location = /mcp {
    proxy_pass http://nodebb:3100;
    proxy_http_version 1.1;

    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Connection "";

    # Required for MCP Streamable HTTP responses.
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_cache off;

    # Allow long-running MCP requests and streams.
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
}
```

此示例假定 Nginx 和 NodeBB 容器连接到同一个 Docker 网络，并且 MCP 进程可通过 `nodebb:3100` 访问。在插件 ACP 中，将 **Bind address** 设置为 `0.0.0.0`，以支持这种容器间连接。不要将 3100 端口发布到公网主机；应仅允许私有 Docker 网络访问该端口。

如果 Nginx 直接运行在同一主机上，并且与 MCP 进程共享主机网络命名空间，则使用 `proxy_pass http://127.0.0.1:3100;`，并将 **Bind address** 保持为 `127.0.0.1`。

该 location 使用精确匹配，且 `proxy_pass` 指令没有 URI 后缀，因此 Nginx 会原样转发原始 `/mcp` 路径。不要将 OAuth 的 `/.well-known` 端点转发到 3100 端口；这些端点由 NodeBB 通过常规论坛代理 location 提供。

保留现有的 ACME HTTP-01 challenge 处理配置，不要修改 `/.well-known/acme-challenge/` 的路由（例如 Certbot webroot 或 standalone 配置）。不要将 ACME challenge 请求转发到 MCP 端口。OAuth 元数据路径（例如 `/.well-known/oauth-authorization-server` 和 `/.well-known/oauth-protected-resource/mcp`）与 ACME challenge 路径相互独立。

插件会自动生成一个独立的随机令牌，用于 MCP 进程与 NodeBB 插件之间的内部 API 通信。该令牌不同于客户端访问令牌，绝不能分享给 MCP 客户端。

在 OAuth 模式下，用户可以从 NodeBB 账户页面管理 MCP 访问权限，并撤销单个客户端的授权：

`/user/<userslug>/integration`

## MCP 身份验证

### OAuth 2.0

OAuth 2.0 是默认身份验证模式。

插件实现了带 PKCE（`S256`）的 OAuth 2.0 Authorization Code 流程。MCP 客户端属于公共客户端，不使用 client secret。

授权服务器在以下地址提供元数据：

`https://forum.example.com/.well-known/oauth-authorization-server`

插件支持 Client ID Metadata Documents（CIMD）。客户端使用指向其元数据文档的 HTTPS URL 标识自身。

受保护资源元数据端点：

`https://forum.example.com/.well-known/oauth-protected-resource/mcp`

用户连接新客户端时：

1. 插件获取并验证客户端元数据。
2. 用户通过 NodeBB 完成身份验证。
3. NodeBB 显示授权确认页面。
4. 用户批准访问后，客户端自动获得该用户的授权。

只要授权许可和客户端元数据仍然有效，已批准的客户端就不需要再次请求授权。如果授权被撤销或客户端元数据发生变化，用户必须重新批准授权。

每个 OAuth 客户端都以授权它的 NodeBB 用户身份运行。该用户的 NodeBB 权限适用于 MCP 操作。

OAuth 令牌有效期：

| 令牌 | 有效期 |
|---|---|
| Authorization code | 5 分钟 |
| Access token | 15 分钟 |
| Refresh token | 30 天 |

使用刷新令牌时会进行轮换。

用户可以从 NodeBB 账户页面管理 MCP 访问权限。他们可以全局禁用 MCP 访问，也可以撤销单个客户端的授权。全局禁用访问会使现有令牌失效。重新启用访问后，客户端必须重新进行授权。

### Legacy Bearer Token

Legacy Bearer Token 模式用于向后兼容。

在此模式下，所有 MCP 客户端使用同一个已配置的静态 Bearer Token。MCP 操作以 Service user UID 设置中指定的 NodeBB 账户身份执行。

仅在需要兼容现有 Bearer Token 集成时使用此模式。

## MCP 工具

MCP 服务器提供 15 个工具：

| 工具 | 说明 |
|---|---|
| `get_forum_info` | 获取论坛公开信息 |
| `get_post` | 读取帖子 |
| `get_topic` | 读取主题元数据 |
| `get_user` | 读取公开用户资料字段 |
| `search_knowledge` | 对已索引的论坛内容执行语义搜索 |
| `create_topic` | 创建主题 |
| `delete_topic` | 软删除主题 |
| `restore_topic` | 恢复主题 |
| `list_topics` | 列出当前用户可访问的主题 |
| `create_post` | 创建回复 |
| `edit_post` | 编辑帖子 |
| `delete_post` | 软删除帖子 |
| `restore_post` | 恢复帖子 |
| `delete_user_posts` | 分批软删除指定用户的回复 |
| `list_posts` | 列出主题中的帖子 |

所有写操作都使用 NodeBB 原生方法和权限检查。

删除工具执行的是软删除，而不是永久删除数据。`delete_user_posts` 会跳过每个主题的首帖。恢复主题不会自动恢复此前单独删除的帖子。

有关参数结构、默认值、限制、响应字段、权限、分页和示例的完整参考，请参阅：

- [MCP API Reference (English)](docs/MCP.md)
- [MCP API 参考（简体中文）](docs/MCP.zh-CN.md)

## 安全

- OAuth 2.0 是默认的 MCP 身份验证模式，使用 Authorization Code + PKCE（`S256`）和明确的用户授权。
- OAuth 访问令牌在 15 分钟后过期。刷新令牌有效期为 30 天，并在使用时轮换。
- OAuth 客户端元数据通过 HTTPS CIMD URL 获取。插件在获取元数据时会验证公开 DNS 地址和 TLS 证书。
- 用户可以全局禁用 MCP 访问，也可以撤销单个客户端的授权。
- Legacy Bearer 模式使用共享静态令牌和指定的服务账户，仅在需要向后兼容时使用。
- 内部 NodeBB API 使用单独自动生成的令牌。绝不要将此令牌暴露给 MCP 客户端。
- AI API 使用独立令牌，与 MCP 和服务提供商凭据分离。
- LLM 和 Embeddings 服务提供商 API 密钥不会通过插件公开配置接口返回。
- 内部 API 路由需要身份验证，并且在 MCP 禁用时也会被禁用。
- MCP 默认监听地址为 `127.0.0.1`。
- 读写操作使用经过 OAuth 身份验证的用户权限，或配置的 Legacy 服务用户权限。
- 语义搜索会根据当前用户的权限过滤结果。
- 公开用户查询只返回指定的资料字段。
- 插件公开配置信息不包含机密值。

对外提供 MCP 和 OAuth 端点时，请使用 HTTPS。不要暴露内部 API 令牌。在 Legacy Bearer 模式下，应像保护具有服务账户访问权限的凭据一样保护共享令牌。AI API 令牌是另一项独立凭据，应妥善保护，以控制通过插件访问 LLM 的权限。

## 开发

安装依赖：

```bash
npm install
```

运行语法检查：

```bash
npm run check
```

运行测试套件：

```bash
npm test
```

测试覆盖 API 身份验证、API 处理程序、参数验证、MCP 工具行为、AI API 请求与流式响应，以及 AI 相关组件。

## 项目结构

```text
.
├── library.js
├── plugin.json
├── package.json
├── README.md
├── README.ru.md
├── docs/
│   ├── MCP.md
│   └── MCP.ru.md
├── src/
│   ├── ai/
│   │   ├── embeddings/
│   │   ├── llm/
│   │   ├── embeddings.js
│   │   ├── index.js
│   │   ├── indexer.js
│   │   ├── qdrant.js
│   │   ├── reindex.js
│   │   └── search.js
│   ├── config/
│   ├── mcp/
│   ├── nodebb/
│   ├── oauth/
│   └── routes/
│       └── ai-api.js
├── public/
├── languages/
└── test/
```

## 兼容性

最低已测试的 NodeBB 版本为 4.16.8。尚未验证更早版本的兼容性。

需要 Node.js >= 22。NodeBB 的原生响应字段和钩子可能因 NodeBB 版本而异。

## 许可证

MIT
