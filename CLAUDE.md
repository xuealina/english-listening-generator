# 英语听力材料音频生成器 - 全局架构文档

> **文档版本**: v2.0
> **更新日期**: 2026-06-10
> **适用对象**: Claude Code / Claude Desktop 开发助手
> **作用域**: 项目全局 - 架构约定、代码规范、陷阱规避

---

## 1. 项目定位与架构原则

### 1.1 产品定位

**英语听力材料音频生成器**是一款支持免费使用与付费会员的在线听力材料音频生成工具，用于将英语听力考试文本材料转换为可播放、可下载的标准音频文件（WAV格式）。

**版本演进**:
- **v1.0**: 纯前端静态网页，本地Kokoro + Edge TTS回退
- **v2.0（当前）**: 动态网页部署，后端TTS服务，用户系统，付费会员
- **v3.0（远期）**: 多租户SaaS，API开放平台，企业版

### 1.2 架构原则

1. **分层优先**: 前端/后端/数据层严格分离，每层独立部署
2. **TTS服务独立**: TTS推理服务独立部署，支持水平扩展
3. **会员驱动设计**: 所有功能围绕会员等级设计，免费版受限
4. **语音池分级**: 语音资源按会员等级划分，付费解锁更多
5. **配额管控**: 所有生成操作受配额限制，超限需升级

---

## 2. 全局代码约定

### 2.1 命名规范

| 类型 | 规范 | 示例 |
|------|------|------|
| **文件** | kebab-case | `tts-service.js`, `voice-pool.js` |
| **函数** | camelCase | `generateAudio()`, `checkQuota()` |
| **类** | PascalCase | `AudioGenerator`, `QuotaManager` |
| **常量** | UPPER_SNAKE_CASE | `MAX_AUDIO_LENGTH`, `SAMPLE_RATE` |
| **数据库表** | snake_case | `users`, `voice_configs` |
| **API路由** | kebab-case | `/api/tts/generate`, `/api/membership/plans` |

### 2.2 目录结构约定

```
tts-generator/                 # 项目根目录
├── CLAUDE.md                  # ← 本文件：全局架构
├── CODE_MAP.md                # ← 模块地图
├── .claude/                   # ← Claude配置目录
│   └── hooks.json             # ← Hooks自动化配置
├── web/                       # 前端应用
│   ├── CLAUDE.md              # ← 前端约定
│   ├── src/
│   │   ├── components/
│   │   ├── services/
│   │   └── utils/
│   └── package.json
├── api/                       # 后端API服务
│   ├── CLAUDE.md              # ← API规范
│   ├── src/
│   │   ├── routes/
│   │   ├── middleware/
│   │   ├── models/
│   │   └── services/
│   └── package.json
├── tts-service/               # TTS推理服务
│   ├── CLAUDE.md              # ← TTS服务规范
│   ├── src/
│   │   ├── engines/
│   │   ├── models/
│   │   └── utils/
│   └── requirements.txt
├── payments/                  # 支付服务
│   ├── CLAUDE.md              # ← 支付规则
│   └── src/
├── infra/                     # 基础设施
│   ├── CLAUDE.md              # ← 部署规范
│   ├── docker/
│   └── k8s/
└── tests/                     # 测试
    ├── CLAUDE.md              # ← 测试规范
    ├── unit/
    ├── integration/
    └── e2e/
```

### 2.3 错误处理规范

```javascript
// 统一错误响应格式
{
    "error": "错误代码",
    "message": "用户友好的错误信息",
    "details": "技术详情（开发环境）",
    "upgradeUrl": "/upgrade"  // 配额不足时提供升级链接
}

// 错误代码规范
const ERROR_CODES = {
    QUOTA_EXCEEDED: 'quota_exceeded',
    VOICE_LOCKED: 'voice_locked',
    TTS_FAILED: 'tts_failed',
    PAYMENT_REQUIRED: 'payment_required',
    INVALID_TEXT: 'invalid_text',
    AUDIO_TOO_LONG: 'audio_too_long'
};
```

---

## 3. 全局陷阱与规避

### 3.1 TTS服务陷阱

| 陷阱 | 影响 | 规避方案 |
|------|------|---------|
| **Edge TTS超时** | 生成卡住 | 连接超时5s + 消息接收超时10s |
| **Kokoro模型加载慢** | 首次使用体验差 | 懒加载 + 进度条 + 降级到Edge |
| **并发过高** | 服务器资源耗尽 | 信号量控制，maxConcurrent=3 |
| **内存泄漏** | 长期运行后崩溃 | 定期释放AudioBuffer和ObjectURL |

### 3.2 付费系统陷阱

| 陷阱 | 影响 | 规避方案 |
|------|------|---------|
| **支付回调重复** | 重复充值 | 幂等性处理（订单号唯一） |
| **会员到期未降级** | 免费用户享受会员功能 | 定时任务检查 + 中间件验证 |
| **配额计算错误** | 用户投诉 | 数据库事务 + 原子操作 |
| **价格篡改** | 损失收入 | 服务端计算金额，不信任客户端 |

### 3.3 音频处理陷阱

| 陷阱 | 影响 | 规避方案 |
|------|------|---------|
| **采样率不一致** | 音频播放异常 | 统一重采样到24000Hz |
| **WAV头计算错误** | 播放器无法识别 | 精确计算chunkSize |
| **下载对话框超时** | 保存失败 | 先弹对话框再编码 |
| **大音频内存溢出** | 浏览器崩溃 | 分片处理，控制单次生成时长 |

---

## 4. 分层CLAUDE.md加载规则

```
项目根/
  CLAUDE.md          ← 全局架构（所有子目录继承）
  web/
    CLAUDE.md        ← 叠加：前端约定
    src/
      components/
        CLAUDE.md    ← 叠加：组件规范
  api/
    CLAUDE.md        ← 叠加：API规范
    src/
      payments/
        CLAUDE.md    ← 叠加：支付规则
      tts/
        CLAUDE.md    ← 叠加：TTS服务规则
```

**加载顺序**: 子目录CLAUDE.md自动叠加父目录所有CLAUDE.md的上下文。

---

## 5. 技术栈总览

| 层级 | 技术 | 版本 |
|------|------|------|
| **前端** | React + TypeScript | ^18.0 |
| | Tailwind CSS | ^3.0 |
| | Web Audio API | 原生 |
| **后端** | Node.js + Express | ^20.0 |
| | Python + FastAPI | ^3.11 |
| | ONNX Runtime | ^1.16 |
| **数据** | PostgreSQL | 15 |
| | Redis | 7 |
| **部署** | Docker + Docker Compose | 最新 |
| | Nginx | alpine |

---

*本文件为项目全局架构文档，所有子目录CLAUDE.md需与此保持一致。*
