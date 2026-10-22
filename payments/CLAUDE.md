# payments/ — 支付处理服务规范

> **作用域**: payments/ 目录及其子目录
> **继承**: 项目根目录 CLAUDE.md + api/ CLAUDE.md

---

## 1. 技术栈

- **运行时**: Node.js 20+
- **框架**: Express 4 + TypeScript
- **支付SDK**: 
  - 支付宝: `alipay-sdk`
  - 微信支付: `tenpay`
  - Stripe: `stripe`
- **安全**: `crypto` (签名验证)

## 2. 核心职责

1. **订单管理**: 创建、查询、取消订单
2. **支付处理**: 调用支付网关，处理支付请求
3. **回调处理**: 接收并验证支付平台回调
4. **订阅管理**: 会员订阅的创建、续费、取消
5. **退款处理**: 处理用户退款请求
6. **对账**: 与支付平台对账

## 3. 项目结构

```
payments/
├── src/
│   ├── gateways/       # 支付网关适配器
│   │   ├── alipay.ts   # 支付宝网关
│   │   ├── wechat.ts   # 微信支付网关
│   │   └── stripe.ts   # Stripe网关
│   ├── services/       # 支付业务逻辑
│   │   ├── orderService.ts
│   │   ├── subscriptionService.ts
│   │   └── refundService.ts
│   ├── webhooks/       # 回调处理
│   │   ├── alipayWebhook.ts
│   │   ├── wechatWebhook.ts
│   │   └── stripeWebhook.ts
│   ├── models/         # 数据模型
│   │   ├── Order.ts
│   │   └── Subscription.ts
│   ├── utils/          # 工具函数
│   │   ├── signature.ts    # 签名验证
│   │   └── idempotency.ts  # 幂等性处理
│   └── routes.ts       # 路由定义
├── tests/
└── package.json
```

## 4. 支付网关规范

### 4.1 网关接口

```typescript
// src/gateways/baseGateway.ts
export interface PaymentGateway {
    createOrder(order: Order): Promise<PaymentResult>;
    verifyWebhook(payload: any, signature: string): boolean;
    refund(orderId: string, amount: number): Promise<RefundResult>;
    queryOrder(orderId: string): Promise<OrderStatus>;
}

export interface PaymentResult {
    orderId: string;
    paymentUrl?: string;      // 跳转支付URL
    prepayId?: string;        // 预支付ID
    qrCode?: string;          // 支付二维码
    status: 'pending' | 'paid' | 'failed';
}
```

### 4.2 支付宝网关

```typescript
// src/gateways/alipay.ts
import AlipaySdk from 'alipay-sdk';
import { PaymentGateway, PaymentResult } from './baseGateway';

export class AlipayGateway implements PaymentGateway {
    private sdk: AlipaySdk;
    
    constructor() {
        this.sdk = new AlipaySdk({
            appId: process.env.ALIPAY_APP_ID,
            privateKey: process.env.ALIPAY_PRIVATE_KEY,
            alipayPublicKey: process.env.ALIPAY_PUBLIC_KEY
        });
    }
    
    async createOrder(order: Order): Promise<PaymentResult> {
        const result = await this.sdk.exec('alipay.trade.page.pay', {
            notify_url: process.env.ALIPAY_NOTIFY_URL,
            return_url: process.env.ALIPAY_RETURN_URL,
            bizContent: {
                out_trade_no: order.id,
                total_amount: order.amount.toString(),
                subject: `TTS生成器 - ${order.tier}会员`,
                product_code: 'FAST_INSTANT_TRADE_PAY'
            }
        });
        
        return {
            orderId: order.id,
            paymentUrl: result,
            status: 'pending'
        };
    }
    
    verifyWebhook(payload: any, signature: string): boolean {
        return this.sdk.checkNotifySign(payload);
    }
    
    async refund(orderId: string, amount: number): Promise<RefundResult> {
        const result = await this.sdk.exec('alipay.trade.refund', {
            bizContent: {
                out_trade_no: orderId,
                refund_amount: amount.toString()
            }
        });
        
        return {
            success: result.code === '10000',
            refundId: result.refund_fee
        };
    }
}
```

### 4.3 Stripe网关

```typescript
// src/gateways/stripe.ts
import Stripe from 'stripe';
import { PaymentGateway, PaymentResult } from './baseGateway';

export class StripeGateway implements PaymentGateway {
    private stripe: Stripe;
    
    constructor() {
        this.stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
            apiVersion: '2024-06-20'
        });
    }
    
    async createOrder(order: Order): Promise<PaymentResult> {
        const session = await this.stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            line_items: [{
                price_data: {
                    currency: order.currency.toLowerCase(),
                    product_data: {
                        name: `TTS Generator - ${order.tier} Membership`,
                        description: `${order.duration} subscription`
                    },
                    unit_amount: Math.round(order.amount * 100) // 转换为分
                },
                quantity: 1
            }],
            mode: 'subscription',
            success_url: `${process.env.FRONTEND_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${process.env.FRONTEND_URL}/payment/cancel`,
            metadata: {
                orderId: order.id,
                userId: order.userId,
                tier: order.tier
            }
        });
        
        return {
            orderId: order.id,
            paymentUrl: session.url,
            status: 'pending'
        };
    }
    
    verifyWebhook(payload: any, signature: string): boolean {
        try {
            this.stripe.webhooks.constructEvent(
                payload,
                signature,
                process.env.STRIPE_WEBHOOK_SECRET
            );
            return true;
        } catch (error) {
            return false;
        }
    }
}
```

## 5. 订单服务

```typescript
// src/services/orderService.ts
import { prisma } from '@/utils/prisma';
import { idempotencyKey } from '@/utils/idempotency';

export const orderService = {
    async createOrder(userId: string, tier: string, duration: string) {
        // 幂等性检查
        const key = idempotencyKey(userId, tier, duration);
        const existingOrder = await prisma.order.findFirst({
            where: { idempotencyKey: key, status: 'pending' }
        });
        
        if (existingOrder) {
            return existingOrder;
        }
        
        // 计算金额
        const prices = {
            basic: { month: 9.9, year: 99 },
            pro: { month: 29.9, year: 299 }
        };
        
        const amount = prices[tier][duration];
        
        // 创建订单
        const order = await prisma.order.create({
            data: {
                userId,
                tier,
                duration,
                amount,
                currency: 'CNY',
                status: 'pending',
                idempotencyKey: key,
                createdAt: new Date()
            }
        });
        
        return order;
    },
    
    async processPayment(orderId: string, paymentMethod: string) {
        const order = await prisma.order.findUnique({
            where: { id: orderId }
        });
        
        if (!order || order.status !== 'pending') {
            throw new Error('订单不存在或已处理');
        }
        
        // 选择支付网关
        const gateway = getGateway(paymentMethod);
        
        // 创建支付
        const result = await gateway.createOrder(order);
        
        // 更新订单
        await prisma.order.update({
            where: { id: orderId },
            data: {
                paymentMethod,
                paymentId: result.prepayId || result.orderId,
                status: result.status
            }
        });
        
        return result;
    },
    
    async confirmPayment(orderId: string, paymentData: any) {
        const order = await prisma.order.findUnique({
            where: { id: orderId }
        });
        
        if (!order) {
            throw new Error('订单不存在');
        }
        
        // 验证支付
        const gateway = getGateway(order.paymentMethod);
        const isValid = gateway.verifyWebhook(paymentData, paymentData.sign);
        
        if (!isValid) {
            throw new Error('支付签名验证失败');
        }
        
        // 更新订单状态
        await prisma.order.update({
            where: { id: orderId },
            data: {
                status: 'paid',
                paidAt: new Date()
            }
        });
        
        // 更新用户会员等级
        const expiresAt = calculateExpiry(order.duration);
        await prisma.user.update({
            where: { id: order.userId },
            data: {
                tier: order.tier,
                tierExpiresAt: expiresAt
            }
        });
        
        return { success: true };
    }
};

function calculateExpiry(duration: string): Date {
    const now = new Date();
    if (duration === 'month') {
        return new Date(now.setMonth(now.getMonth() + 1));
    }
    if (duration === 'year') {
        return new Date(now.setFullYear(now.getFullYear() + 1));
    }
    return now;
}
```

## 6. 回调处理规范

### 6.1 支付宝回调

```typescript
// src/webhooks/alipayWebhook.ts
import { Request, Response } from 'express';
import { orderService } from '@/services/orderService';

export const alipayWebhook = async (req: Request, res: Response) => {
    try {
        const payload = req.body;
        
        // 支付宝要求返回 success
        if (payload.trade_status === 'TRADE_SUCCESS') {
            await orderService.confirmPayment(payload.out_trade_no, payload);
            res.send('success');
        } else {
            res.send('success'); // 非成功状态也返回success
        }
    } catch (error) {
        // 记录错误，但返回200避免支付宝重试
        logger.error('支付宝回调处理失败', { error, body: req.body });
        res.send('success');
    }
};
```

### 6.2 Stripe回调

```typescript
// src/webhooks/stripeWebhook.ts
import { Request, Response } from 'express';
import Stripe from 'stripe';

export const stripeWebhook = async (req: Request, res: Response) => {
    const sig = req.headers['stripe-signature'];
    const payload = req.body;
    
    try {
        const event = stripe.webhooks.constructEvent(
            payload,
            sig,
            process.env.STRIPE_WEBHOOK_SECRET
        );
        
        switch (event.type) {
            case 'checkout.session.completed':
                const session = event.data.object;
                await orderService.confirmPayment(session.metadata.orderId, {
                    ...session,
                    sign: sig
                });
                break;
                
            case 'invoice.payment_failed':
                // 处理支付失败
                await handlePaymentFailure(event.data.object);
                break;
                
            case 'customer.subscription.deleted':
                // 处理订阅取消
                await handleSubscriptionCancelled(event.data.object);
                break;
        }
        
        res.json({ received: true });
    } catch (error) {
        logger.error('Stripe回调处理失败', { error });
        res.status(400).send(`Webhook Error: ${error.message}`);
    }
};
```

## 7. 安全规范

### 7.1 签名验证

- 所有支付回调必须验证签名
- 使用支付平台提供的公钥验证
- 拒绝签名不匹配的请求

### 7.2 幂等性处理

- 同一笔订单只能处理一次
- 使用 `idempotencyKey` 防止重复处理
- 数据库唯一约束保证

### 7.3 金额验证

- 服务端计算金额，不信任客户端
- 回调中验证金额与订单一致
- 防止金额篡改

### 7.4 敏感信息

- 支付密钥不提交到代码仓库
- 使用环境变量管理密钥
- 定期轮换密钥

## 8. 错误处理

| 错误场景 | 处理方案 |
|---------|---------|
| 支付超时 | 查询订单状态，避免重复支付 |
| 回调重复 | 幂等性检查，忽略重复回调 |
| 签名验证失败 | 记录日志，拒绝处理 |
| 金额不一致 | 记录异常，人工审核 |
| 用户重复购买 | 延长有效期，而非创建新订阅 |

---

*本文件为支付处理服务规范，继承项目根目录 CLAUDE.md 和 api/ CLAUDE.md 的所有规范。*
