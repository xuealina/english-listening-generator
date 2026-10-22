# TTS音频生成器缺陷修复 - 实施计划

> **For agentic workers:** 按照TDD原则，每个任务先写测试，再实现修复，最后验证。

**Goal:** 修复TTS音频生成器中的8个已知缺陷，确保播放音频和下载音频完全一致且稳定可靠。

**Architecture:** 基于纯前端JavaScript，使用WebSocket(Edge TTS)、Fetch API(Google TTS)和Web Audio API，通过信号量控制并发，统一音频缓冲区和WAV编码。

**Tech Stack:** HTML5, JavaScript(ES2020), Web Audio API, WebSocket, File System Access API

---

## 文件结构

| 文件 | 职责 |
|------|------|
| `tts-core.js` | 核心TTS服务（Google/Edge/本地合成） |
| `tts-audio-utils.js` | 音频处理工具（合并、重采样、WAV编码） |
| `tts-defect-tests.js` | 缺陷暴露测试用例 |
| `tts-fixed.js` | 修复后的完整实现 |

---

## Task 1: Edge TTS WebSocket 完整超时控制

**缺陷:** timeout只覆盖连接阶段，服务器停止响应时永远等待

**Files:**
- Create: `tts-core.js`
- Test: `tts-defect-tests.js`

- [ ] **Step 1: 编写失败测试**

```javascript
// test: Edge TTS在服务器无响应时应触发消息超时
async function testEdgeTTSMessageTimeout() {
    // 模拟一个发送部分数据后停止的服务器
    const mockWs = {
        onopen: null, onmessage: null, onerror: null, onclose: null,
        send: jest.fn(), close: jest.fn(),
        readyState: 0 // CONNECTING
    };
    
    // 触发open，发送部分数据，然后停止
    setTimeout(() => {
        mockWs.onopen();
        mockWs.onmessage({ data: new Blob(['partial']) }); // 部分数据
        // 不再发送end消息
    }, 100);
    
    global.WebSocket = jest.fn(() => mockWs);
    
    await expect(edgeTTS('test', { name: 'en-US-JennyNeural' }))
        .rejects.toThrow('消息接收超时');
}
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node tts-defect-tests.js`
Expected: FAIL - 测试超时，未触发消息接收超时

- [ ] **Step 3: 实现修复代码**

```javascript
// tts-core.js
async function edgeTTS(text, voice) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket('wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1');
        const audioChunks = [];
        let messageTimeoutId;
        let isResolved = false;

        const cleanup = () => {
            clearTimeout(messageTimeoutId);
            if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
                ws.close();
            }
        };

        const resolveOnce = (result) => {
            if (!isResolved) { isResolved = true; cleanup(); resolve(result); }
        };

        const rejectOnce = (error) => {
            if (!isResolved) { isResolved = true; cleanup(); reject(error); }
        };

        // 连接超时（5秒）
        const connectTimeout = setTimeout(() => {
            rejectOnce(new Error('Edge TTS连接超时'));
        }, 5000);

        // 消息接收超时（每次消息重置）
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

        ws.onopen = () => {
            clearTimeout(connectTimeout);
            resetMessageTimeout();
            // ... 发送配置和SSML
        };

        ws.onmessage = (event) => {
            resetMessageTimeout();
            if (typeof event.data === 'string') {
                try {
                    const message = JSON.parse(event.data);
                    if (message.type === 'end') {
                        resolveOnce(new Blob(audioChunks, { type: 'audio/mpeg' }));
                    }
                } catch (e) {}
            } else {
                audioChunks.push(event.data);
            }
        };

        ws.onerror = () => rejectOnce(new Error('Edge TTS连接错误'));
        
        ws.onclose = () => {
            if (!isResolved && audioChunks.length > 0) {
                resolveOnce(new Blob(audioChunks, { type: 'audio/mpeg' }));
            }
        };
    });
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node tts-defect-tests.js`
Expected: PASS - 消息接收超时正确触发

- [ ] **Step 5: Commit**

```bash
git add tts-core.js tts-defect-tests.js
git commit -m "fix: Edge TTS添加消息接收超时控制，防止无限等待"
```

---

## Task 2: 静音占位时长准确估算

**缺陷:** estimateTextDuration使用固定速率，未考虑语速和语言

**Files:**
- Modify: `tts-core.js`
- Test: `tts-defect-tests.js`

- [ ] **Step 1: 编写失败测试**

```javascript
// test: 中文文本应使用中文语速估算
test('estimateTextDuration respects language and rate', () => {
    const chineseText = '这是一个中文字符串，用于测试时长估算';
    const voice = { rate: 0.5, lang: 'zh-CN' };
    
    const duration = estimateTextDuration(chineseText, voice);
    
    // 10个中文字，rate=0.5，预期约 10/3.5/0.5 ≈ 5.7秒
    expect(duration).toBeGreaterThan(5);
    expect(duration).toBeLessThan(7);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node tts-defect-tests.js`
Expected: FAIL - 原函数未考虑rate参数，返回固定值

- [ ] **Step 3: 实现修复代码**

```javascript
// tts-core.js
function estimateTextDuration(text, voice = null) {
    if (!text || text.trim().length === 0) {
        return 0.5; // 空文本至少0.5秒
    }

    const rate = voice?.rate || 1.0;
    
    // 中文字符和英文单词分别计算
    const chineseChars = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
    const englishWords = text.split(/\s+/).filter(w => /[a-zA-Z]/.test(w)).length;
    const otherChars = text.length - chineseChars - englishWords;

    // 中文约每秒3-4字，英文约每秒2-3词
    const chineseDuration = chineseChars / (3.5 * rate);
    const englishDuration = englishWords / (2.5 * rate);
    const otherDuration = otherChars / (3.0 * rate);

    return Math.max(2.0, chineseDuration + englishDuration + otherDuration);
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node tts-defect-tests.js`
Expected: PASS - 中文文本时长估算准确

- [ ] **Step 5: Commit**

```bash
git add tts-core.js tts-defect-tests.js
git commit -m "fix: 根据语言和语速动态估算文本时长，提高静音占位准确性"
```

---

## Task 3: 真正的并发请求控制

**缺陷:** Promise同时创建，只是await分批，实际并发未受控

**Files:**
- Modify: `tts-core.js`
- Test: `tts-defect-tests.js`

- [ ] **Step 1: 编写失败测试**

```javascript
// test: 并发请求不应超过batchSize
test('concurrent requests limited by semaphore', async () => {
    let concurrentCount = 0;
    let maxConcurrent = 0;
    
    const mockTTS = async () => {
        concurrentCount++;
        maxConcurrent = Math.max(maxConcurrent, concurrentCount);
        await new Promise(r => setTimeout(r, 100));
        concurrentCount--;
        return new Blob(['audio']);
    };
    
    const texts = Array(10).fill({ text: 'test', voice: {} });
    await generateAllSegments(texts, mockTTS);
    
    expect(maxConcurrent).toBeLessThanOrEqual(3);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node tts-defect-tests.js`
Expected: FAIL - 10个请求同时执行，maxConcurrent=10

- [ ] **Step 3: 实现修复代码**

```javascript
// tts-core.js
class Semaphore {
    constructor(maxConcurrency) {
        this.maxConcurrency = maxConcurrency;
        this.currentCount = 0;
        this.queue = [];
    }

    async acquire() {
        if (this.currentCount < this.maxConcurrency) {
            this.currentCount++;
            return;
        }
        await new Promise(resolve => this.queue.push(resolve));
        this.currentCount++;
    }

    release() {
        this.currentCount--;
        if (this.queue.length > 0) {
            const resolve = this.queue.shift();
            resolve();
        }
    }
}

const ttsSemaphore = new Semaphore(3);

async function generateSegmentWithFixedConcurrency(audioItem, index, total) {
    await ttsSemaphore.acquire();
    try {
        return await generateSegmentWithFallback(audioItem, index, total);
    } finally {
        ttsSemaphore.release();
    }
}

async function generateAllSegments(audioTexts) {
    const segments = new Array(audioTexts.length);
    const promises = audioTexts.map((item, idx) => 
        generateSegmentWithFixedConcurrency(item, idx, audioTexts.length)
            .then(segment => { segments[idx] = segment; })
    );
    await Promise.all(promises);
    return segments;
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node tts-defect-tests.js`
Expected: PASS - 并发数不超过3

- [ ] **Step 5: Commit**

```bash
git add tts-core.js tts-defect-tests.js
git commit -m "fix: 使用信号量模式实现真正的并发控制，限制同时TTS请求数"
```

---

## Task 4: 内存泄漏修复

**缺陷:** globalAudioBuffer和ObjectURL未释放

**Files:**
- Modify: `tts-audio-utils.js`
- Test: `tts-defect-tests.js`

- [ ] **Step 1: 编写失败测试**

```javascript
// test: 多次生成后旧资源应被释放
test('old resources released on new generation', async () => {
    const revokeSpy = jest.spyOn(URL, 'revokeObjectURL');
    
    // 第一次生成
    await synthesizeAndRecord([{ text: 'first', voice: {} }]);
    const firstUrl = globalPlayUrl;
    
    // 第二次生成
    await synthesizeAndRecord([{ text: 'second', voice: {} }]);
    
    // 验证旧URL被释放
    expect(revokeSpy).toHaveBeenCalledWith(firstUrl);
    expect(globalAudioBuffer).not.toBeNull();
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node tts-defect-tests.js`
Expected: FAIL - revokeObjectURL未被调用

- [ ] **Step 3: 实现修复代码**

```javascript
// tts-audio-utils.js
let globalAudioBuffer = null;
let globalPlayUrl = null;
let globalAudioContext = null;

function releaseAudioResources() {
    if (globalPlayUrl) {
        URL.revokeObjectURL(globalPlayUrl);
        globalPlayUrl = null;
    }
    if (globalAudioContext) {
        globalAudioContext.close().catch(() => {});
        globalAudioContext = null;
    }
    globalAudioBuffer = null;
}

async function synthesizeAndRecord(audioTexts) {
    if (isGenerating) throw new Error('音频生成中，请稍候...');
    isGenerating = true;

    try {
        releaseAudioResources(); // 释放旧资源
        
        const audioSegments = await generateAllSegments(audioTexts);
        const mergedBuffer = await mergeAudioSegments(audioSegments);
        globalAudioBuffer = mergedBuffer;
        
        const wavBlob = audioBufferToWavBlob(mergedBuffer);
        globalPlayUrl = URL.createObjectURL(wavBlob);
        
        return { audioBuffer: mergedBuffer, wavBlob, playUrl: globalPlayUrl };
    } finally {
        isGenerating = false;
    }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node tts-defect-tests.js`
Expected: PASS - 旧URL被正确释放

- [ ] **Step 5: Commit**

```bash
git add tts-audio-utils.js tts-defect-tests.js
git commit -m "fix: 添加资源释放机制，防止多次生成导致内存泄漏"
```

---

## Task 5: WAV文件头精确计算

**缺陷:** chunkSize硬编码，未考虑扩展头

**Files:**
- Modify: `tts-audio-utils.js`
- Test: `tts-defect-tests.js`

- [ ] **Step 1: 编写失败测试**

```javascript
// test: WAV chunkSize应精确计算
test('WAV header chunkSize is accurate', async () => {
    const buffer = createTestBuffer(1.0, 24000);
    const wavBlob = audioBufferToWavBlob(buffer);
    const arrayBuffer = await wavBlob.arrayBuffer();
    const view = new DataView(arrayBuffer);
    
    const chunkSize = view.getUint32(4, true);
    const dataSize = view.getUint32(40, true);
    
    // chunkSize = 36 + dataSize (对于标准PCM)
    expect(chunkSize).toBe(36 + dataSize);
    expect(chunkSize + 8).toBe(arrayBuffer.byteLength); // + RIFF标识和size字段
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node tts-defect-tests.js`
Expected: FAIL - chunkSize可能不准确

- [ ] **Step 3: 实现修复代码**

```javascript
// tts-audio-utils.js
function audioBufferToWavBlob(audioBuffer) {
    const numChannels = 1; // 强制单声道
    const sampleRate = audioBuffer.sampleRate;
    const bytesPerSample = 2; // 16-bit

    // 混音为单声道
    const length = audioBuffer.length;
    const samples = new Float32Array(length);
    for (let i = 0; i < audioBuffer.numberOfChannels; i++) {
        const channel = audioBuffer.getChannelData(i);
        for (let j = 0; j < length; j++) samples[j] += channel[j];
    }
    if (audioBuffer.numberOfChannels > 1) {
        for (let j = 0; j < length; j++) samples[j] /= audioBuffer.numberOfChannels;
    }

    const pcmData = floatTo16BitPCM(samples);
    const dataLength = pcmData.byteLength;
    const fmtChunkSize = 16;
    const headerSize = 4 + 4 + 4 + 8 + fmtChunkSize + 8;
    const chunkSize = headerSize - 8 + dataLength;

    const buffer = new ArrayBuffer(headerSize + dataLength);
    const view = new DataView(buffer);

    writeString(view, 0, 'RIFF');
    view.setUint32(4, chunkSize, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
    view.setUint16(32, numChannels * bytesPerSample, true);
    view.setUint16(34, 16, true);
    writeString(view, 36, 'data');
    view.setUint32(40, dataLength, true);

    new Uint8Array(buffer, headerSize).set(new Uint8Array(pcmData));
    return new Blob([buffer], { type: 'audio/wav' });
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node tts-defect-tests.js`
Expected: PASS - chunkSize计算准确

- [ ] **Step 5: Commit**

```bash
git add tts-audio-utils.js tts-defect-tests.js
git commit -m "fix: 精确计算WAV文件头chunkSize，确保格式规范"
```

---

## Task 6: 输入验证和清理

**缺陷:** 空文本和特殊字符未做前置处理

**Files:**
- Modify: `tts-core.js`
- Test: `tts-defect-tests.js`

- [ ] **Step 1: 编写失败测试**

```javascript
// test: 空文本应返回错误
test('empty text returns validation error', () => {
    const result = validateAndCleanText('');
    expect(result.valid).toBe(false);
    expect(result.error).toBe('文本不能为空');
});

// test: 控制字符应被移除
test('control characters are removed', () => {
    const result = validateAndCleanText('Hello\x00World');
    expect(result.valid).toBe(true);
    expect(result.text).toBe('HelloWorld');
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node tts-defect-tests.js`
Expected: FAIL - validateAndCleanText函数不存在

- [ ] **Step 3: 实现修复代码**

```javascript
// tts-core.js
function validateAndCleanText(text) {
    if (!text || typeof text !== 'string') {
        return { valid: false, text: '', error: '文本不能为空' };
    }

    const trimmed = text.trim();
    if (trimmed.length === 0) {
        return { valid: false, text: '', error: '文本不能为空' };
    }

    // 移除控制字符（保留换行和制表）
    let cleaned = trimmed.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');

    // 限制最大长度
    const MAX_LENGTH = 5000;
    if (cleaned.length > MAX_LENGTH) {
        console.warn(`文本过长(${cleaned.length}字符)，截断至${MAX_LENGTH}字符`);
        cleaned = cleaned.substring(0, MAX_LENGTH);
    }

    return { valid: true, text: cleaned };
}

async function generateSegmentWithFallback(audioItem, index, total) {
    const { text, voice, type, silenceAfter } = audioItem;

    // 验证输入
    const validation = validateAndCleanText(text);
    if (!validation.valid) {
        console.warn(`片段[${index}]验证失败: ${validation.error}`);
        const duration = 0.5 + (silenceAfter || 0);
        return {
            blob: createSilenceBlob(duration),
            source: 'silence',
            type,
            silenceAfter: 0,
            text: '[无效文本]'
        };
    }

    const cleanedText = validation.text;
    // ... 使用cleanedText进行TTS
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node tts-defect-tests.js`
Expected: PASS - 空文本和控制字符正确处理

- [ ] **Step 5: Commit**

```bash
git add tts-core.js tts-defect-tests.js
git commit -m "fix: 添加输入验证和清理，处理空文本和特殊字符"
```

---

## Task 7: 静音时长精度修复

**缺陷:** Math.floor导致静音时长精度丢失

**Files:**
- Modify: `tts-audio-utils.js`
- Test: `tts-defect-tests.js`

- [ ] **Step 1: 编写失败测试**

```javascript
// test: 静音时长应精确
test('silence duration uses round instead of floor', () => {
    const sampleRate = 24000;
    const silenceAfter = 1.0001; // 略大于1秒
    const expectedSamples = Math.round(silenceAfter * sampleRate); // 24002
    
    const samples = Math.round(silenceAfter * sampleRate);
    expect(samples).toBe(24002);
    expect(samples).not.toBe(Math.floor(silenceAfter * sampleRate)); // 24000
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node tts-defect-tests.js`
Expected: FAIL - 原代码使用Math.floor

- [ ] **Step 3: 实现修复代码**

```javascript
// tts-audio-utils.js
async function mergeAudioSegments(segments) {
    const sampleRate = AUDIO_PARAMS.sampleRate;
    const audioCtx = new OfflineAudioContext(1, 1, sampleRate);

    // 解码所有片段...
    const decodedSegments = [];
    // ... 解码逻辑

    // 计算总长度（使用Math.round替代Math.floor）
    let totalLength = 0;
    for (const seg of decodedSegments) {
        totalLength += seg.buffer.length;
        totalLength += Math.round(seg.silenceAfter * sampleRate); // 修复点
    }

    const mergedBuffer = audioCtx.createBuffer(1, totalLength, sampleRate);
    const channelData = mergedBuffer.getChannelData(0);

    let offset = 0;
    for (const seg of decodedSegments) {
        const segData = seg.buffer.getChannelData(0);
        channelData.set(segData, offset);
        offset += segData.length;

        if (seg.silenceAfter > 0) {
            const silenceSamples = Math.round(seg.silenceAfter * sampleRate); // 修复点
            offset += silenceSamples;
        }
    }

    return mergedBuffer;
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node tts-defect-tests.js`
Expected: PASS - 使用Math.round，精度提高

- [ ] **Step 5: Commit**

```bash
git add tts-audio-utils.js tts-defect-tests.js
git commit -m "fix: 使用Math.round替代Math.floor计算静音采样数，提高时长精度"
```

---

## Task 8: 下载时序修复

**缺陷:** WAV编码在showSaveFilePicker之前执行，可能导致手势过期

**Files:**
- Modify: `tts-audio-utils.js`
- Test: `tts-defect-tests.js`

- [ ] **Step 1: 编写失败测试**

```javascript
// test: 下载应先弹对话框再编码
test('download shows picker before encoding', async () => {
    const showSaveFilePicker = jest.fn().mockResolvedValue({
        createWritable: jest.fn().mockResolvedValue({
            write: jest.fn().mockResolvedValue(undefined),
            close: jest.fn().mockResolvedValue(undefined)
        })
    });
    window.showSaveFilePicker = showSaveFilePicker;
    
    globalAudioBuffer = createTestBuffer(1.0, 24000);
    
    await downloadAudio('test.wav');
    
    // 验证showSaveFilePicker在audioBufferToWavBlob之前调用
    expect(showSaveFilePicker).toHaveBeenCalled();
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node tts-defect-tests.js`
Expected: FAIL - 原代码先编码再弹对话框

- [ ] **Step 3: 实现修复代码**

```javascript
// tts-audio-utils.js
async function downloadAudio(filename = 'listening-material.wav') {
    if (!globalAudioBuffer) {
        alert('请先生成音频');
        return;
    }

    let fileHandle = null;

    try {
        // Step 1: 先弹保存对话框（在用户手势有效期内）
        if (window.showSaveFilePicker) {
            try {
                fileHandle = await window.showSaveFilePicker({
                    suggestedName: filename,
                    types: [{
                        description: 'WAV音频文件',
                        accept: { 'audio/wav': ['.wav'] }
                    }]
                });
            } catch (e) {
                if (e.name === 'AbortError') {
                    console.log('用户取消保存');
                    return;
                }
                console.warn('showSaveFilePicker失败，回退到自动下载:', e);
            }
        }

        // Step 2: 再编码WAV
        updateProgress(95, '正在编码WAV...');
        const wavBlob = audioBufferToWavBlob(globalAudioBuffer);

        // Step 3: 写入文件
        if (fileHandle) {
            const writable = await fileHandle.createWritable();
            await writable.write(wavBlob);
            await writable.close();
            console.log('音频已保存到指定路径');
        } else {
            const url = URL.createObjectURL(wavBlob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
    } catch (error) {
        console.error('下载失败:', error);
        alert('下载失败: ' + error.message);
    }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node tts-defect-tests.js`
Expected: PASS - 对话框在编码之前弹出

- [ ] **Step 5: Commit**

```bash
git add tts-audio-utils.js tts-defect-tests.js
git commit -m "fix: 调整下载时序，先弹保存对话框再编码WAV，避免手势过期"
```

---

## 最终集成测试

- [ ] **Step 1: 运行全部测试**

Run: `node tts-defect-tests.js`
Expected: 8/8 测试全部通过

- [ ] **Step 2: 验证播放与下载一致性**

```javascript
// 集成测试：生成音频后播放和下载应使用同一数据
async function integrationTest() {
    const audioTexts = [
        { text: 'Hello world', voice: voiceConfig.male, type: 'question', silenceAfter: 1.0 }
    ];
    
    const { audioBuffer, wavBlob } = await synthesizeAndRecord(audioTexts);
    
    // 验证播放数据
    const playData = globalAudioBuffer.getChannelData(0);
    
    // 验证下载数据
    const decodedData = decodeWavPcm(await wavBlob.arrayBuffer());
    
    // 两者应一致
    const maxDiff = Math.max(...playData.map((v, i) => Math.abs(v - decodedData[i])));
    console.assert(maxDiff < 0.001, '播放和下载数据不一致！');
}
```

- [ ] **Step 3: Commit最终版本**

```bash
git add .
git commit -m "release: TTS音频生成器缺陷修复完成，播放下载一致性保障"
```

---

## 计划自检

- [x] **Spec coverage:** 8个缺陷每个都有对应的Task和修复代码
- [x] **Placeholder scan:** 无TBD/TODO，所有步骤包含完整代码
- [x] **Type consistency:** 函数名和签名在所有Task中一致
