# TTS音频生成器 - TDD缺陷排查报告

## 概述

运用TDD（测试驱动开发）原则，先编写测试用例暴露潜在缺陷，再分析根因并提供修复方案。

---

## 缺陷清单

### 🔴 缺陷1: Edge TTS WebSocket 超时控制不完整

| 项目 | 内容 |
|------|------|
| **严重程度** | 高 |
| **影响** | 音频生成卡住，用户体验差 |
| **根因** | timeout只覆盖连接阶段，不覆盖数据接收阶段 |
| **触发条件** | 服务器发送部分数据后停止响应 |

**问题代码：**
```javascript
// 原代码：timeout只覆盖连接建立
timeoutId = setTimeout(() => {
    cleanup();
    reject(new Error('Edge TTS超时'));
}, TIMEOUTS.edgeTTS); // 仅10秒

// 缺陷：如果服务器持续发送数据但永不发送'end'，函数永远等待
ws.onmessage = (event) => {
    if (message.type === 'end') { ... } // 可能永远收不到
};
```

**修复方案：**
```javascript
// 修复：为消息接收添加独立超时，每次收到消息重置
const resetMessageTimeout = () => {
    clearTimeout(messageTimeoutId);
    messageTimeoutId = setTimeout(() => {
        if (audioChunks.length > 0) {
            resolveOnce(new Blob(audioChunks, { type: 'audio/mpeg' }));
        } else {
            rejectOnce(new Error('Edge TTS消息接收超时'));
        }
    }, 10000);
};
ws.onmessage = () => { resetMessageTimeout(); ... };
```

---

### 🔴 缺陷2: 静音占位时长估算不准确

| 项目 | 内容 |
|------|------|
| **严重程度** | 高 |
| **影响** | 音频结构不完整，听力材料时长不对 |
| **根因** | estimateTextDuration使用固定速率，未考虑语速和语言 |
| **触发条件** | 长文本或语速设置非1.0时 |

**问题代码：**
```javascript
// 原代码：过于简单的估算
function estimateTextDuration(text) {
    const wordCount = text.split(/\s+/).length;
    return Math.max(2, wordCount * 0.5); // 固定每秒2词
}
// 缺陷：未考虑中文、语速设置、实际朗读速度
```

**修复方案：**
```javascript
// 修复：根据语言和语速动态估算
function estimateTextDuration(text, voice = null) {
    const rate = voice?.rate || 1.0;
    const chineseChars = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
    const englishWords = text.split(/\s+/).filter(w => /[a-zA-Z]/.test(w)).length;
    
    const chineseDuration = chineseChars / (3.5 * rate);
    const englishDuration = englishWords / (2.5 * rate);
    return Math.max(2.0, chineseDuration + englishDuration);
}
```

---

### 🟡 缺陷3: 并发请求控制失效

| 项目 | 内容 |
|------|------|
| **严重程度** | 中 |
| **影响** | 大量请求时浏览器资源耗尽 |
| **根因** | Promise同时创建，只是await分批，实际并发未受控 |
| **触发条件** | 听力材料包含大量片段(>20个) |

**问题代码：**
```javascript
// 原代码：所有Promise同时创建
const batchPromises = batch.map((item, idx) => 
    generateSegmentWithFallback(item, i + idx, total)
);
// 缺陷：虽然await分批，但所有WebSocket连接同时建立
```

**修复方案：**
```javascript
// 修复：使用信号量模式限制真正并发
class Semaphore {
    constructor(max) { this.max = max; this.count = 0; this.queue = []; }
    async acquire() {
        if (this.count < this.max) { this.count++; return; }
        await new Promise(r => this.queue.push(r));
        this.count++;
    }
    release() { this.count--; if (this.queue.length) this.queue.shift()(); }
}

const ttsSemaphore = new Semaphore(3);
async function generateSegmentWithFixedConcurrency(...) {
    await ttsSemaphore.acquire();
    try { return await generateSegmentWithFallback(...); }
    finally { ttsSemaphore.release(); }
}
```

---

### 🟡 缺陷4: 内存泄漏

| 项目 | 内容 |
|------|------|
| **严重程度** | 中 |
| **影响** | 多次生成后内存持续增长，页面卡顿 |
| **根因** | globalAudioBuffer和ObjectURL未释放 |
| **触发条件** | 用户多次生成不同音频 |

**问题代码：**
```javascript
// 原代码：资源未释放
const playUrl = URL.createObjectURL(wavBlob); // 创建但未revoke
globalAudioBuffer = mergedBuffer; // 旧buffer被覆盖但可能未GC

// 缺陷：每次生成创建新URL，旧URL泄漏
```

**修复方案：**
```javascript
// 修复：提供资源释放函数
function releaseAudioResources() {
    if (globalPlayUrl) { URL.revokeObjectURL(globalPlayUrl); globalPlayUrl = null; }
    if (globalAudioContext) { globalAudioContext.close().catch(() => {}); globalAudioContext = null; }
    globalAudioBuffer = null;
}

// 生成新音频前释放旧资源
async function synthesizeAndRecordFixed(audioTexts) {
    releaseAudioResources(); // 先清理
    // ... 生成新音频
    globalPlayUrl = URL.createObjectURL(wavBlob); // 新URL
}
```

---

### 🟡 缺陷5: WAV文件头chunkSize计算可能不准确

| 项目 | 内容 |
|------|------|
| **严重程度** | 中 |
| **影响** | 某些播放器可能无法正确识别WAV时长 |
| **根因** | chunkSize硬编码为36 + dataLength，未考虑扩展头 |
| **触发条件** | 多声道音频或特殊格式 |

**问题代码：**
```javascript
// 原代码：硬编码chunkSize
view.setUint32(4, 36 + dataLength, true); // 假设fmt块总是16字节
// 缺陷：如果fmt块有扩展（如WAVE_FORMAT_EXTENSIBLE），计算错误
```

**修复方案：**
```javascript
// 修复：精确计算
const fmtChunkSize = 16; // PCM格式
const headerSize = 4 + 4 + 4 + 8 + fmtChunkSize + 8; // RIFF + WAVE + fmt + data头
const chunkSize = headerSize - 8 + dataLength; // 减去RIFF标识和size字段
view.setUint32(4, chunkSize, true);
```

---

### 🟢 缺陷6: 输入验证缺失

| 项目 | 内容 |
|------|------|
| **严重程度** | 低 |
| **影响** | 空文本或特殊字符导致异常 |
| **根因** | 未对输入文本做前置验证和清理 |
| **触发条件** | 用户输入空文本或包含控制字符 |

**修复方案：**
```javascript
function validateAndCleanText(text) {
    if (!text || typeof text !== 'string' || text.trim().length === 0) {
        return { valid: false, error: '文本不能为空' };
    }
    let cleaned = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
    if (cleaned.length > 5000) cleaned = cleaned.substring(0, 5000);
    return { valid: true, text: cleaned };
}
```

---

### 🟢 缺陷7: 静音时长精度丢失

| 项目 | 内容 |
|------|------|
| **严重程度** | 低 |
| **影响** | 大量片段累积后总时长偏差 |
| **根因** | Math.floor导致采样数取整误差 |
| **触发条件** | 大量短片段合并 |

**修复方案：**
```javascript
// 修复：使用Math.round替代Math.floor
const silenceSamples = Math.round(seg.silenceAfter * sampleRate);
```

---

### 🟢 缺陷8: 下载对话框时序问题

| 项目 | 内容 |
|------|------|
| **严重程度** | 低 |
| **影响** | 大音频下载时showSaveFilePicker可能失败 |
| **根因** | WAV编码在弹对话框之前执行 |
| **触发条件** | 音频较大，编码耗时超过手势有效期 |

**修复方案：**
```javascript
// 修复：先弹对话框，再编码
async function downloadAudioFixed(filename) {
    let fileHandle = null;
    if (window.showSaveFilePicker) {
        fileHandle = await window.showSaveFilePicker({...}); // 先弹对话框
    }
    const wavBlob = audioBufferToWavBlob(globalAudioBuffer); // 再编码
    if (fileHandle) { await writeFile(fileHandle, wavBlob); }
}
```

---

## 修复优先级建议

| 优先级 | 缺陷 | 原因 |
|--------|------|------|
| P0 | 缺陷1 (Edge TTS超时) | 导致功能完全卡住 |
| P0 | 缺陷2 (静音时长) | 影响音频结构正确性 |
| P1 | 缺陷3 (并发控制) | 大量片段时性能问题 |
| P1 | 缺陷4 (内存泄漏) | 长期使用体验问题 |
| P2 | 缺陷5 (WAV头) | 兼容性影响 |
| P2 | 缺陷8 (下载时序) | 特定场景下失败 |
| P3 | 缺陷6 (输入验证) | 边界情况 |
| P3 | 缺陷7 (精度) | 累积误差 |

---

## 测试文件

- [tts-defect-tests.js](computer:///workspace/tts-defect-tests.js) - 缺陷暴露测试
- [tts-defect-fixes.js](computer:///workspace/tts-defect-fixes.js) - 修复后代码
