# infra/ — 基础设施部署规范

> **作用域**: infra/ 目录及其子目录
> **继承**: 项目根目录 CLAUDE.md

---

## 1. 技术栈

- **容器化**: Docker + Docker Compose
- **编排**: Kubernetes (生产环境)
- **反向代理**: Nginx
- **监控**: Prometheus + Grafana
- **CI/CD**: GitHub Actions
- **云服务**: AWS / 阿里云

## 2. 部署架构

### 2.1 开发环境

```
docker-compose up -d
```

- 所有服务本地运行
- 使用本地PostgreSQL和Redis
- TTS模型挂载本地卷

### 2.2 测试环境

```
docker-compose -f docker-compose.yml -f docker-compose.test.yml up -d
```

- 独立测试数据库
- 模拟支付环境（沙箱）
- 自动化测试流水线

### 2.3 生产环境

```
kubectl apply -f k8s/
```

- Kubernetes集群部署
- 多副本高可用
- 自动扩缩容
- 负载均衡

## 3. Docker配置

### 3.1 API服务Dockerfile

```dockerfile
# infra/docker/Dockerfile.api
FROM node:20-alpine

WORKDIR /app

# 安装依赖
COPY api/package*.json ./
RUN npm ci --only=production

# 复制代码
COPY api/dist ./
COPY api/prisma ./prisma

# 生成Prisma客户端
RUN npx prisma generate

# 暴露端口
EXPOSE 3000

# 健康检查
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:3000/api/health || exit 1

# 启动
CMD ["node", "app.js"]
```

### 3.2 TTS服务Dockerfile

```dockerfile
# infra/docker/Dockerfile.tts
FROM python:3.11-slim

WORKDIR /app

# 安装系统依赖
RUN apt-get update && apt-get install -y \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# 安装Python依赖
COPY tts-service/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 复制代码
COPY tts-service/src ./

# 创建模型目录
RUN mkdir -p /models

# 暴露端口
EXPOSE 8880

# 健康检查
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD curl -f http://localhost:8880/health || exit 1

# 启动
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8880", "--workers", "2"]
```

### 3.3 Docker Compose配置

```yaml
# infra/docker/docker-compose.yml
version: '3.8'

services:
  nginx:
    image: nginx:alpine
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./nginx/nginx.conf:/etc/nginx/nginx.conf
      - ./nginx/ssl:/etc/nginx/ssl
      - ./web/build:/usr/share/nginx/html
    depends_on:
      - api
      - tts-service
    restart: always

  api:
    build:
      context: ../..
      dockerfile: infra/docker/Dockerfile.api
    environment:
      - NODE_ENV=production
      - DATABASE_URL=postgresql://user:pass@postgres:5432/ttsdb
      - REDIS_URL=redis://redis:6379
      - JWT_SECRET=${JWT_SECRET}
      - TTS_SERVICE_URL=http://tts-service:8880
    depends_on:
      - postgres
      - redis
    restart: always
    deploy:
      replicas: 2

  tts-service:
    build:
      context: ../..
      dockerfile: infra/docker/Dockerfile.tts
    environment:
      - MODEL_PATH=/models
      - MAX_WORKERS=2
      - DEVICE=cpu
    volumes:
      - ./models:/models
    restart: always
    deploy:
      replicas: 2

  postgres:
    image: postgres:15-alpine
    environment:
      - POSTGRES_USER=user
      - POSTGRES_PASSWORD=${DB_PASSWORD}
      - POSTGRES_DB=ttsdb
    volumes:
      - postgres_data:/var/lib/postgresql/data
    restart: always

  redis:
    image: redis:7-alpine
    volumes:
      - redis_data:/data
    restart: always

  prometheus:
    image: prom/prometheus
    volumes:
      - ./monitoring/prometheus.yml:/etc/prometheus/prometheus.yml
    ports:
      - "9090:9090"

  grafana:
    image: grafana/grafana
    volumes:
      - ./monitoring/grafana-dashboard.json:/var/lib/grafana/dashboards/dashboard.json
    ports:
      - "3001:3000"

volumes:
  postgres_data:
  redis_data:
```

## 4. Nginx配置

```nginx
# infra/nginx/nginx.conf

upstream api_servers {
    server api:3000;
    # 生产环境添加更多后端
    # server api-2:3000;
}

upstream tts_servers {
    server tts-service:8880;
}

server {
    listen 80;
    server_name yourapp.com;
    
    # 重定向到HTTPS
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name yourapp.com;
    
    # SSL证书
    ssl_certificate /etc/nginx/ssl/cert.pem;
    ssl_certificate_key /etc/nginx/ssl/key.pem;
    
    # 静态资源
    location / {
        root /usr/share/nginx/html;
        try_files $uri $uri/ /index.html;
        
        # 缓存策略
        location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg)$ {
            expires 1y;
            add_header Cache-Control "public, immutable";
        }
    }
    
    # API代理
    location /api/ {
        proxy_pass http://api_servers;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        
        # 超时设置
        proxy_connect_timeout 5s;
        proxy_send_timeout 60s;
        proxy_read_timeout 60s;
        
        # 限流
        limit_req zone=api_limit burst=20 nodelay;
    }
    
    # TTS服务代理（内部使用）
    location /tts/ {
        proxy_pass http://tts_servers;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        
        # 长超时（TTS生成可能较慢）
        proxy_connect_timeout 10s;
        proxy_send_timeout 120s;
        proxy_read_timeout 120s;
    }
    
    # 支付回调
    location /webhook/ {
        proxy_pass http://api_servers;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        
        # 支付回调需要保留原始body
        proxy_pass_request_body on;
        proxy_set_header Content-Type $content_type;
    }
}

# 限流配置
limit_req_zone $binary_remote_addr zone=api_limit:10m rate=10r/s;
```

## 5. Kubernetes配置

### 5.1 API服务Deployment

```yaml
# infra/k8s/api-deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api-deployment
  labels:
    app: api
spec:
  replicas: 3
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
      - name: api
        image: your-registry/tts-api:latest
        ports:
        - containerPort: 3000
        env:
        - name: NODE_ENV
          value: "production"
        - name: DATABASE_URL
          valueFrom:
            secretKeyRef:
              name: db-secret
              key: url
        - name: JWT_SECRET
          valueFrom:
            secretKeyRef:
              name: jwt-secret
              key: secret
        resources:
          requests:
            memory: "256Mi"
            cpu: "250m"
          limits:
            memory: "512Mi"
            cpu: "500m"
        livenessProbe:
          httpGet:
            path: /api/health
            port: 3000
          initialDelaySeconds: 10
          periodSeconds: 30
        readinessProbe:
          httpGet:
            path: /api/health
            port: 3000
          initialDelaySeconds: 5
          periodSeconds: 10
```

### 5.2 TTS服务Deployment

```yaml
# infra/k8s/tts-deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: tts-deployment
  labels:
    app: tts-service
spec:
  replicas: 2
  selector:
    matchLabels:
      app: tts-service
  template:
    metadata:
      labels:
        app: tts-service
    spec:
      containers:
      - name: tts-service
        image: your-registry/tts-service:latest
        ports:
        - containerPort: 8880
        env:
        - name: MODEL_PATH
          value: "/models"
        - name: MAX_WORKERS
          value: "2"
        - name: DEVICE
          value: "cpu"
        volumeMounts:
        - name: model-volume
          mountPath: /models
        resources:
          requests:
            memory: "1Gi"
            cpu: "1000m"
          limits:
            memory: "2Gi"
            cpu: "2000m"
      volumes:
      - name: model-volume
        persistentVolumeClaim:
          claimName: model-pvc
```

### 5.3 Service配置

```yaml
# infra/k8s/services.yaml
apiVersion: v1
kind: Service
metadata:
  name: api-service
spec:
  selector:
    app: api
  ports:
  - port: 80
    targetPort: 3000
  type: ClusterIP

---
apiVersion: v1
kind: Service
metadata:
  name: tts-service
spec:
  selector:
    app: tts-service
  ports:
  - port: 80
    targetPort: 8880
  type: ClusterIP

---
apiVersion: v1
kind: Service
metadata:
  name: nginx-service
spec:
  selector:
    app: nginx
  ports:
  - port: 80
    targetPort: 80
  - port: 443
    targetPort: 443
  type: LoadBalancer
```

### 5.4 HPA自动扩缩容

```yaml
# infra/k8s/hpa.yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: api-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: api-deployment
  minReplicas: 3
  maxReplicas: 10
  metrics:
  - type: Resource
    resource:
      name: cpu
      target:
        type: Utilization
        averageUtilization: 70
  - type: Resource
    resource:
      name: memory
      target:
        type: Utilization
        averageUtilization: 80
```

## 6. 监控配置

### 6.1 Prometheus配置

```yaml
# infra/monitoring/prometheus.yml
global:
  scrape_interval: 15s
  evaluation_interval: 15s

scrape_configs:
  - job_name: 'api'
    static_configs:
      - targets: ['api:3000']
    metrics_path: /api/metrics
    
  - job_name: 'tts-service'
    static_configs:
      - targets: ['tts-service:8880']
    metrics_path: /metrics
    
  - job_name: 'nginx'
    static_configs:
      - targets: ['nginx:9113']
    
  - job_name: 'postgres'
    static_configs:
      - targets: ['postgres:9187']
    
  - job_name: 'redis'
    static_configs:
      - targets: ['redis:9121']
```

### 6.2 告警规则

```yaml
# infra/monitoring/alerts.yml
groups:
  - name: tts-alerts
    rules:
      - alert: HighErrorRate
        expr: rate(api_requests_total{status=~"5.."}[5m]) > 0.05
        for: 5m
        labels:
          severity: critical
        annotations:
          summary: "API错误率过高"
          description: "错误率超过5%"
          
      - alert: TTSQueueBacklog
        expr: tts_queue_length > 100
        for: 2m
        labels:
          severity: warning
        annotations:
          summary: "TTS队列积压"
          description: "队列长度超过100"
          
      - alert: HighLatency
        expr: histogram_quantile(0.95, rate(api_request_duration_seconds_bucket[5m])) > 10
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "API延迟过高"
          description: "P95延迟超过10秒"
```

## 7. CI/CD配置

### 7.1 GitHub Actions工作流

```yaml
# .github/workflows/deploy.yml
name: Deploy

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      
      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'
          
      - name: Install dependencies
        run: npm ci
        
      - name: Run tests
        run: npm test
        
      - name: Run lint
        run: npm run lint

  build:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      
      - name: Build Docker images
        run: |
          docker build -t tts-api:${{ github.sha }} -f infra/docker/Dockerfile.api .
          docker build -t tts-service:${{ github.sha }} -f infra/docker/Dockerfile.tts .
          
      - name: Push to registry
        run: |
          echo ${{ secrets.DOCKER_PASSWORD }} | docker login -u ${{ secrets.DOCKER_USERNAME }} --password-stdin
          docker push tts-api:${{ github.sha }}
          docker push tts-service:${{ github.sha }}

  deploy:
    needs: build
    runs-on: ubuntu-latest
    if: github.ref == 'refs/heads/main'
    steps:
      - uses: actions/checkout@v4
      
      - name: Deploy to Kubernetes
        run: |
          kubectl set image deployment/api-deployment api=tts-api:${{ github.sha }}
          kubectl set image deployment/tts-deployment tts-service=tts-service:${{ github.sha }}
          kubectl rollout status deployment/api-deployment
          kubectl rollout status deployment/tts-deployment
```

## 8. 部署脚本

```bash
#!/bin/bash
# infra/scripts/deploy.sh

set -e

ENV=${1:-staging}
VERSION=${2:-latest}

echo "Deploying to $ENV with version $VERSION"

# 更新镜像
kubectl set image deployment/api-deployment api=tts-api:$VERSION -n $ENV
kubectl set image deployment/tts-deployment tts-service=tts-service:$VERSION -n $ENV

# 等待滚动更新
kubectl rollout status deployment/api-deployment -n $ENV --timeout=300s
kubectl rollout status deployment/tts-deployment -n $ENV --timeout=300s

# 验证健康
curl -f https://$ENV.yourapp.com/api/health

echo "Deployment to $ENV completed successfully"
```

## 9. 备份策略

### 9.1 数据库备份

```bash
#!/bin/bash
# infra/scripts/backup.sh

# 每日自动备份
0 2 * * * pg_dump $DATABASE_URL | gzip > /backup/db-$(date +%Y%m%d).sql.gz

# 保留7天
find /backup -name "db-*.sql.gz" -mtime +7 -delete
```

### 9.2 模型文件备份

```bash
# 模型文件同步到对象存储
aws s3 sync /models s3://your-bucket/models-backup/
```

## 10. 安全规范

### 10.1 容器安全

- 使用非root用户运行容器
- 最小化基础镜像（alpine）
- 定期扫描镜像漏洞
- 不将密钥硬编码到镜像

### 10.2 网络安全

- 所有通信使用TLS
- 内部服务使用私有网络
- API限流防止滥用
- WAF防护常见攻击

### 10.3 数据安全

- 数据库加密存储
- 定期备份
- 敏感数据脱敏
- 访问日志审计

---

*本文件为基础设施部署规范，继承项目根目录 CLAUDE.md 的所有规范。*
