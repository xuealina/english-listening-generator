# api/ — 后端API服务规范

> **作用域**: api/ 目录及其子目录
> **继承**: 项目根目录 CLAUDE.md

---

## 1. 技术栈

- **运行时**: Node.js 20+
- **框架**: Express 4 + TypeScript
- **ORM**: Prisma
- **认证**: JWT (jsonwebtoken)
- **验证**: Zod
- **日志**: Winston

## 2. 项目结构

```
api/
├── src/
│   ├── routes/         # 路由定义
│   ├── controllers/    # 控制器
│   ├── services/       # 业务逻辑
│   ├── middleware/     # 中间件
│   ├── models/         # 数据模型（Prisma）
│   ├── utils/          # 工具函数
│   └── types/          # TypeScript类型定义
├── prisma/
│   └── schema.prisma   # 数据库Schema
├── tests/
│   ├── unit/
│   └── integration/
└── package.json
```

## 3. 路由规范

### 3.1 路由文件命名

- `featureRoutes.ts` — 功能模块路由
- 示例: `ttsRoutes.ts`, `authRoutes.ts`, `paymentRoutes.ts`

### 3.2 路由注册

```typescript
// src/routes/ttsRoutes.ts
import { Router } from 'express';
import { ttsController } from '@/controllers/ttsController';
import { authMiddleware } from '@/middleware/authMiddleware';
import { quotaMiddleware } from '@/middleware/quotaMiddleware';

const router = Router();

// 所有TTS路由需要认证
router.use(authMiddleware);

// 生成音频（需要配额检查）
router.post('/generate', quotaMiddleware, ttsController.generate);

// 查询生成状态
router.get('/status/:id', ttsController.getStatus);

// 获取生成历史（会员功能）
router.get('/history', ttsController.getHistory);

export default router;
```

### 3.3 路由注册入口

```typescript
// src/app.ts
import express from 'express';
import ttsRoutes from '@/routes/ttsRoutes';
import authRoutes from '@/routes/authRoutes';
import paymentRoutes from '@/routes/paymentRoutes';

const app = express();

app.use('/api/tts', ttsRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/payments', paymentRoutes);
```

## 4. 控制器规范

### 4.1 控制器模板

```typescript
// src/controllers/ttsController.ts
import { Request, Response } from 'express';
import { ttsService } from '@/services/ttsService';
import { quotaService } from '@/services/quotaService';
import { ApiError } from '@/utils/ApiError';

export const ttsController = {
    async generate(req: Request, res: Response) {
        try {
            const { text, voiceConfig } = req.body;
            const userId = req.user.id;
            
            // 验证输入
            if (!text || text.length > 100000) {
                throw new ApiError('INVALID_TEXT', '文本长度超过限制');
            }
            
            // 检查配额
            await quotaService.checkQuota(userId, 'dailyGenerations');
            
            // 创建生成任务
            const generation = await ttsService.createGeneration({
                userId,
                text,
                voiceConfig
            });
            
            // 异步生成音频
            ttsService.processGeneration(generation.id);
            
            res.status(202).json({
                id: generation.id,
                status: 'processing',
                estimatedTime: 30
            });
        } catch (error) {
            if (error instanceof ApiError) {
                res.status(error.statusCode).json({
                    error: error.code,
                    message: error.message,
                    upgradeUrl: error.upgradeUrl
                });
            } else {
                res.status(500).json({
                    error: 'INTERNAL_ERROR',
                    message: '服务器内部错误'
                });
            }
        }
    },
    
    async getStatus(req: Request, res: Response) {
        const { id } = req.params;
        const generation = await ttsService.getGeneration(id);
        
        if (!generation) {
            throw new ApiError('NOT_FOUND', '生成任务不存在');
        }
        
        res.json({
            id: generation.id,
            status: generation.status,
            audioUrl: generation.audioUrl,
            duration: generation.duration
        });
    }
};
```

## 5. 中间件规范

### 5.1 认证中间件

```typescript
// src/middleware/authMiddleware.ts
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

export const authMiddleware = (req: Request, res: Response, next: NextFunction) => {
    const token = req.headers.authorization?.split(' ')[1];
    
    if (!token) {
        return res.status(401).json({
            error: 'UNAUTHORIZED',
            message: '请先登录'
        });
    }
    
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET) as UserPayload;
        req.user = decoded;
        next();
    } catch (error) {
        return res.status(401).json({
            error: 'INVALID_TOKEN',
            message: '登录已过期，请重新登录'
        });
    }
};
```

### 5.2 配额中间件

```typescript
// src/middleware/quotaMiddleware.ts
import { Request, Response, NextFunction } from 'express';
import { quotaService } from '@/services/quotaService';

export const quotaMiddleware = async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user.id;
    const userTier = req.user.tier;
    
    const quota = QUOTA_CONFIG[userTier];
    const todayGenerations = await quotaService.getTodayGenerations(userId);
    
    if (todayGenerations >= quota.dailyGenerations) {
        return res.status(429).json({
            error: 'QUOTA_EXCEEDED',
            message: '今日生成次数已用完',
            upgradeUrl: '/upgrade',
            current: todayGenerations,
            limit: quota.dailyGenerations
        });
    }
    
    next();
};
```

### 5.3 错误处理中间件

```typescript
// src/middleware/errorHandler.ts
import { Request, Response, NextFunction } from 'express';
import { ApiError } from '@/utils/ApiError';

export const errorHandler = (
    err: Error,
    req: Request,
    res: Response,
    next: NextFunction
) => {
    if (err instanceof ApiError) {
        return res.status(err.statusCode).json({
            error: err.code,
            message: err.message,
            details: process.env.NODE_ENV === 'development' ? err.stack : undefined
        });
    }
    
    // 记录未预期错误
    logger.error('未预期的错误', { error: err, path: req.path });
    
    res.status(500).json({
        error: 'INTERNAL_ERROR',
        message: '服务器内部错误'
    });
};
```

## 6. 服务层规范

### 6.1 服务模板

```typescript
// src/services/ttsService.ts
import { prisma } from '@/utils/prisma';
import { ttsClient } from '@/utils/ttsClient';

export const ttsService = {
    async createGeneration(data: CreateGenerationInput) {
        return await prisma.generation.create({
            data: {
                userId: data.userId,
                text: data.text,
                voiceConfig: data.voiceConfig,
                status: 'pending',
                createdAt: new Date()
            }
        });
    },
    
    async processGeneration(generationId: string) {
        const generation = await prisma.generation.findUnique({
            where: { id: generationId }
        });
        
        if (!generation) return;
        
        try {
            // 调用TTS服务生成音频
            const result = await ttsClient.generate({
                text: generation.text,
                voiceConfig: generation.voiceConfig as VoiceConfig
            });
            
            // 更新生成状态
            await prisma.generation.update({
                where: { id: generationId },
                data: {
                    status: 'completed',
                    audioUrl: result.audioUrl,
                    duration: result.duration,
                    completedAt: new Date()
                }
            });
        } catch (error) {
            await prisma.generation.update({
                where: { id: generationId },
                data: {
                    status: 'failed',
                    error: error.message
                }
            });
        }
    }
};
```

## 7. Prisma Schema规范

```prisma
// prisma/schema.prisma

generator client {
    provider = "prisma-client-js"
}

datasource db {
    provider = "postgresql"
    url      = env("DATABASE_URL")
}

model User {
    id                String   @id @default(uuid())
    email             String   @unique
    passwordHash      String
    tier              String   @default("free")
    tierExpiresAt     DateTime?
    dailyGenerations  Int      @default(0)
    lastGenerationDate DateTime?
    totalGenerations  Int      @default(0)
    createdAt         DateTime @default(now())
    updatedAt         DateTime @updatedAt
    
    generations       Generation[]
    orders            Order[]
}

model Generation {
    id          String   @id @default(uuid())
    userId      String
    text        String
    voiceConfig Json?
    audioUrl    String?
    duration    Int?
    status      String   @default("pending")
    error       String?
    createdAt   DateTime @default(now())
    completedAt DateTime?
    
    user        User     @relation(fields: [userId], references: [id])
}

model Order {
    id            String   @id @default(uuid())
    userId        String
    tier          String
    duration      String
    amount        Decimal
    currency      String   @default("CNY")
    status        String   @default("pending")
    paymentMethod String?
    paymentId     String?
    paidAt        DateTime?
    createdAt     DateTime @default(now())
    
    user          User     @relation(fields: [userId], references: [id])
}
```

## 8. API响应规范

### 8.1 成功响应

```json
{
    "success": true,
    "data": {
        // 响应数据
    },
    "meta": {
        "timestamp": "2026-06-10T12:00:00Z",
        "requestId": "req_xxx"
    }
}
```

### 8.2 错误响应

```json
{
    "success": false,
    "error": {
        "code": "QUOTA_EXCEEDED",
        "message": "今日生成次数已用完",
        "details": "您已使用5/5次生成配额",
        "upgradeUrl": "/upgrade"
    },
    "meta": {
        "timestamp": "2026-06-10T12:00:00Z",
        "requestId": "req_xxx"
    }
}
```

## 9. 环境变量

```bash
# 数据库
DATABASE_URL=postgresql://user:pass@localhost:5432/ttsdb

# JWT
JWT_SECRET=your-secret-key
JWT_EXPIRES_IN=7d

# TTS服务
TTS_SERVICE_URL=http://localhost:8880
TTS_API_KEY=your-tts-api-key

# 支付
ALIPAY_APP_ID=your-app-id
ALIPAY_PRIVATE_KEY=your-private-key
STRIPE_SECRET_KEY=sk_test_xxx

# 存储
S3_BUCKET=your-bucket
S3_REGION=ap-northeast-1
```

---

*本文件为后端API服务规范，继承项目根目录 CLAUDE.md 的所有规范。*
