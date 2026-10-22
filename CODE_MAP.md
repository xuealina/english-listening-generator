# Code Map — 业务模块一览

> **项目**: 英语听力材料音频生成器
> **版本**: v2.0
> **更新日期**: 2026-06-10

---

## 模块总览

```
tts-generator/
├── web/                    — 前端应用 (React + TypeScript)
├── api/                    — 后端API服务 (Node.js + Express)
├── tts-service/            — TTS推理服务 (Python + FastAPI)
├── payments/               — 支付处理服务 (Node.js)
├── infra/                  — 基础设施 (Docker, K8s, CI/CD)
└── tests/                  — 测试套件 (Unit, Integration, E2E)
```

---

## 模块详情

### web/ — 前端应用

**技术栈**: React 18 + TypeScript + Tailwind CSS + Web Audio API

| 子模块 | 职责 | 关键文件 |
|--------|------|---------|
| `components/` | UI组件 | `AudioPlayer.tsx`, `VoiceSelector.tsx`, `TextParser.tsx` |
| `services/` | API客户端 | `ttsApi.ts`, `authApi.ts`, `paymentApi.ts` |
| `hooks/` | 自定义Hooks | `useTTS.ts`, `useAuth.ts`, `useQuota.ts` |
| `store/` | 状态管理 | `authStore.ts`, `ttsStore.ts` |
| `utils/` | 工具函数 | `audioUtils.ts`, `voicePool.ts`, `textParser.ts` |

**核心页面**:
- `/` — 首页（文本输入 + 解析）
- `/editor` — 音频编辑器（音色配置 + 预览）
- `/history` — 生成历史（会员功能）
- `/upgrade` — 会员升级页面
- `/api-docs` — API文档（Pro会员）

---

### api/ — 后端API服务

**技术栈**: Node.js + Express + TypeScript + Prisma

| 子模块 | 职责 | 关键文件 |
|--------|------|---------|
| `routes/` | API路由定义 | `ttsRoutes.ts`, `authRoutes.ts`, `paymentRoutes.ts` |
| `middleware/` | 中间件 | `authMiddleware.ts`, `quotaMiddleware.ts`, `errorHandler.ts` |
| `models/` | 数据模型 | `User.ts`, `Order.ts`, `Generation.ts` |
| `services/` | 业务逻辑 | `ttsService.ts`, `quotaService.ts`, `paymentService.ts` |
| `controllers/` | 控制器 | `ttsController.ts`, `authController.ts` |

**核心API**:
- `POST /api/auth/register` — 用户注册
- `POST /api/auth/login` — 用户登录
- `POST /api/tts/generate` — 生成音频
- `GET /api/tts/status/:id` — 查询生成状态
- `GET /api/membership/plans` — 获取会员方案
- `POST /api/payments/create-order` — 创建订单
- `POST /api/payments/webhook/alipay` — 支付宝回调

---

### tts-service/ — TTS推理服务

**技术栈**: Python + FastAPI + ONNX Runtime

| 子模块 | 职责 | 关键文件 |
|--------|------|---------|
| `engines/` | TTS引擎 | `kokoroEngine.py`, `edgeEngine.py`, `builtinEngine.py` |
| `models/` | 模型管理 | `modelLoader.py`, `voicePool.py` |
| `utils/` | 音频处理 | `audioMerger.py`, `formatConverter.py`, `resampler.py` |
| `workers/` | 异步任务 | `generateWorker.py`, `queueManager.py` |

**核心功能**:
- Kokoro ONNX推理（CPU/GPU）
- Edge TTS WebSocket调用
- 音频合并与格式转换
- 语音克隆（Pro会员）

---

### payments/ — 支付处理服务

**技术栈**: Node.js + Express

| 子模块 | 职责 | 关键文件 |
|--------|------|---------|
| `gateways/` | 支付网关 | `alipayGateway.ts`, `wechatGateway.ts`, `stripeGateway.ts` |
| `services/` | 支付逻辑 | `orderService.ts`, `subscriptionService.ts` |
| `webhooks/` | 回调处理 | `alipayWebhook.ts`, `stripeWebhook.ts` |
| `models/` | 订单模型 | `Order.ts`, `Subscription.ts` |

**支持的支付方式**:
- 支付宝（国内）
- 微信支付（国内）
- Stripe（国际）
- PayPal（国际，计划中）

---

### infra/ — 基础设施

| 子模块 | 职责 | 关键文件 |
|--------|------|---------|
| `docker/` | Docker配置 | `Dockerfile.api`, `Dockerfile.tts`, `docker-compose.yml` |
| `k8s/` | Kubernetes配置 | `deployment.yaml`, `service.yaml`, `ingress.yaml` |
| `nginx/` | Nginx配置 | `nginx.conf`, `ssl.conf` |
| `scripts/` | 部署脚本 | `deploy.sh`, `backup.sh`, `migrate.sh` |
| `monitoring/` | 监控配置 | `prometheus.yml`, `grafana-dashboard.json` |

---

### tests/ — 测试套件

| 子模块 | 职责 | 关键文件 |
|--------|------|---------|
| `unit/` | 单元测试 | `ttsEngine.test.ts`, `quotaService.test.ts` |
| `integration/` | 集成测试 | `api.test.ts`, `paymentFlow.test.ts` |
| `e2e/` | 端到端测试 | `generateAudio.spec.ts`, `upgradeFlow.spec.ts` |
| `load/` | 压力测试 | `ttsLoad.test.ts` |

---

## 数据流图

```
用户输入文本
    │
    ▼
┌─────────────┐
│  前端解析    │ ← 文本解析、结构化
└─────────────┘
    │
    ▼
┌─────────────┐
│  API网关     │ ← 认证、限流、配额检查
└─────────────┘
    │
    ▼
┌─────────────┐     ┌─────────────┐
│  TTS服务     │────→│  支付服务    │
│  (生成音频)  │     │  (会员验证)  │
└─────────────┘     └─────────────┘
    │
    ▼
┌─────────────┐
│  文件存储    │ ← S3/OSS存储音频文件
└─────────────┘
    │
    ▼
┌─────────────┐
│  前端下载    │ ← 用户下载WAV文件
└─────────────┘
```

---

## 模块依赖关系

```
web/ ──────→ api/ ──────→ tts-service/
              │              │
              ▼              ▼
           payments/ ───→ PostgreSQL
              │              │
              ▼              ▼
           Redis ←──────────┘
```

---

## 关键配置项

| 配置项 | 位置 | 说明 |
|--------|------|------|
| `DATABASE_URL` | `.env` | PostgreSQL连接字符串 |
| `REDIS_URL` | `.env` | Redis连接字符串 |
| `JWT_SECRET` | `.env` | JWT签名密钥 |
| `ALIPAY_APP_ID` | `.env` | 支付宝应用ID |
| `STRIPE_SECRET_KEY` | `.env` | Stripe密钥 |
| `MODEL_PATH` | `.env` | TTS模型文件路径 |
| `MAX_WORKERS` | `.env` | TTS服务最大工作线程 |

---

*本文档为模块地图，用于快速了解项目结构和各模块职责。*
