/**
 * TTS音频生成器 - 缺陷修复补丁
 * 基于TDD测试发现的8个缺陷，提供修复方案
 */

// ==================== 修复1: Edge TTS WebSocket 完整超时控制 ====================

/**
 * 缺陷：原代码timeout只覆盖连接阶段，不覆盖数据接收阶段
 * 修复：为整个生命周期添加超时控制
 */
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
            if (!isResolved) {
                isResolved = true;
                cleanup();
                resolve(result);
            }
        };

        const rejectOnce = (error) => {
            if (!isResolved) {
                isResolved = true;
                cleanup();
                reject(error);
            }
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
                    // 有数据但服务器停止响应，返回已有数据
                    const blob = new Blob(audioChunks, { type: 'audio/mpeg' });
                    resolveOnce(blob);
                } else {
                    rejectOnce(new Error('Edge TTS消息接收超时'));
                }
            }, 10000); // 10秒无消息则超时
        };

        ws.onopen = () => {
            clearTimeout(connectTimeout);
            resetMessageTimeout();

            const configMessage = JSON.stringify({
                context: {
                    synthesis: {
                        audio: {
                            metadataoptions: { sentenceBoundaryEnabled: false, wordBoundaryEnabled: false },
                            outputFormat: 'audio-24khz-48kbitrate-mono-mp3'
                        }
                    }
                }
            });
            ws.send(configMessage);

            const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voice.lang || 'en-US'}">
                <voice name="${voice.name || 'en-US-JennyNeural'}">
                    <prosody rate="${(voice.rate || 1.0) * 100}%">${escapeXml(text)}</prosody>
                </voice>
            </speak>`;
            ws.send(ssml);
        };

        ws.onmessage = (event) => {
            resetMessageTimeout();

            if (typeof event.data === 'string') {
                try {
                    const message = JSON.parse(event.data);
                    if (message.type === 'end') {
                        const blob = new Blob(audioChunks, { type: 'audio/mpeg' });
                        resolveOnce(blob);
                    }
                } catch (e) {
                    // 忽略非JSON消息
                }
            } else {
                audioChunks.push(event.data);
            }
        };

        ws.onerror = () => {
            rejectOnce(new Error('Edge TTS连接错误'));
        };

        ws.onclose = () => {
            if (!isResolved && audioChunks.length > 0) {
                const blob = new Blob(audioChunks, { type: 'audio/mpeg' });
                resolveOnce(blob);
            }
        };
    });
}

// ==================== 修复2: 更准确的文本时长估算 ====================

/**
 * 缺陷：estimateTextDuration过于简单，未考虑语速和语言
 * 修复：根据语速配置和语言类型动态估算
 */
function estimateTextDuration(text, voice = null) {
    if (!text || text.trim().length === 0) {
        return 0.5; // 空文本至少0.5秒
    }

    const rate = voice?.rate || 1.0;
    const lang = voice?.lang || 'en';

    // 中文字符和英文单词分别计算
    const chineseChars = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
    const englishWords = text.split(/\s+/).filter(w => /[a-zA-Z]/.test(w)).length;
    const otherChars = text.length - chineseChars - englishWords;

    // 中文约每秒3-4字，英文约每秒2-3词
    const chineseDuration = chineseChars / (3.5 * rate);
    const englishDuration = englishWords / (2.5 * rate);
    const otherDuration = otherChars / (3.0 * rate);

    const totalDuration = chineseDuration + englishDuration + otherDuration;
    
    // 最小2秒，避免过短
    return Math.max(2.0, totalDuration);
}

// ==================== 修复3: 真正的并发控制 ====================

/**
 * 缺陷：Promise同时创建，只是await分批，实际并发未受控
 * 修复：使用信号量模式限制同时进行的请求数
 */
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

const ttsSemaphore = new Semaphore(3); // 最多3个并发TTS请求

/**
 * 修复后的generateSegmentWithFallback
 */
async function generateSegmentWithFixedConcurrency(audioItem, index, total) {
    await ttsSemaphore.acquire();
    try {
        return await generateSegmentWithFallback(audioItem, index, total);
    } finally {
        ttsSemaphore.release();
    }
}

/**
 * 修复后的generateAllSegments
 */
async function generateAllSegmentsFixed(audioTexts) {
    const segments = [];
    const total = audioTexts.length;

    // 使用Promise.all + 信号量实现真正的并发控制
    const promises = audioTexts.map((item, idx) => 
        generateSegmentWithFixedConcurrency(item, idx, total)
            .then(segment => {
                segments[idx] = segment; // 保持顺序
                const progress = Math.round((segments.filter(s => s).length) / total * 50);
                updateProgress(progress, `已生成 ${segments.filter(s => s).length}/${total} 个片段`);
                return segment;
            })
    );

    await Promise.all(promises);
    return segments;
}

// ==================== 修复4: 内存泄漏修复 ====================

/**
 * 缺陷：globalAudioBuffer和ObjectURL未释放
 * 修复：提供清理函数，在生成新音频前释放旧资源
 */
let globalAudioBuffer = null;
let globalPlayUrl = null;
let globalAudioContext = null;

/**
 * 释放旧音频资源
 */
function releaseAudioResources() {
    // 释放旧的ObjectURL
    if (globalPlayUrl) {
        URL.revokeObjectURL(globalPlayUrl);
        globalPlayUrl = null;
    }

    // 关闭旧的AudioContext
    if (globalAudioContext) {
        globalAudioContext.close().catch(() => {});
        globalAudioContext = null;
    }

    // 释放AudioBuffer引用（让GC回收）
    globalAudioBuffer = null;
}

/**
 * 修复后的synthesizeAndRecord
 */
async function synthesizeAndRecordFixed(audioTexts) {
    if (isGenerating) {
        throw new Error('音频生成中，请稍候...');
    }
    isGenerating = true;

    try {
        // 释放旧资源
        releaseAudioResources();
        
        updateProgress(0, '开始生成音频...');

        const audioSegments = await generateAllSegmentsFixed(audioTexts);
        updateProgress(60, '音频片段生成完成，正在合并...');

        const mergedBuffer = await mergeAudioSegments(audioSegments);
        updateProgress(85, '音频合并完成');

        // 存储到全局变量
        globalAudioBuffer = mergedBuffer;

        // 创建新的ObjectURL（旧的在releaseAudioResources中已释放）
        const wavBlob = audioBufferToWavBlob(mergedBuffer);
        globalPlayUrl = URL.createObjectURL(wavBlob);

        updateProgress(100, '音频生成完成！');
        return { audioBuffer: mergedBuffer, wavBlob, playUrl: globalPlayUrl };

    } catch (error) {
        console.error('音频生成失败:', error);
        throw error;
    } finally {
        isGenerating = false;
    }
}

// ==================== 修复5: WAV文件头精确计算 ====================

/**
 * 缺陷：chunkSize计算可能不准确
 * 修复：精确计算所有字段
 */
function audioBufferToWavBlobFixed(audioBuffer) {
    const numChannels = 1; // 强制单声道输出
    const sampleRate = audioBuffer.sampleRate;
    const format = 1; // PCM
    const bitDepth = 16;
    const bytesPerSample = bitDepth / 8;

    // 混音为单声道
    const length = audioBuffer.length;
    const samples = new Float32Array(length);
    
    for (let i = 0; i < audioBuffer.numberOfChannels; i++) {
        const channel = audioBuffer.getChannelData(i);
        for (let j = 0; j < length; j++) {
            samples[j] += channel[j];
        }
    }
    
    if (audioBuffer.numberOfChannels > 1) {
        for (let j = 0; j < length; j++) {
            samples[j] /= audioBuffer.numberOfChannels;
        }
    }

    // Float32转换为16-bit PCM
    const pcmData = floatTo16BitPCM(samples);
    const dataLength = pcmData.byteLength;

    // 精确计算chunkSize: 4(WAVE) + 24(fmt) + 8(data头) + dataLength = 36 + dataLength
    const chunkSize = 36 + dataLength;

    // 构建WAV文件
    const buffer = new ArrayBuffer(44 + dataLength);
    const view = new DataView(buffer);

    // RIFF chunk descriptor
    writeString(view, 0, 'RIFF');
    view.setUint32(4, chunkSize, true);
    writeString(view, 8, 'WAVE');

    // fmt sub-chunk
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, format, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
    view.setUint16(32, numChannels * bytesPerSample, true);
    view.setUint16(34, bitDepth, true);

    // data sub-chunk
    writeString(view, 36, 'data');
    view.setUint32(40, dataLength, true);

    // 写入PCM数据
    const pcmView = new Uint8Array(buffer, 44);
    pcmView.set(new Uint8Array(pcmData));

    return new Blob([buffer], { type: 'audio/wav' });
}

// ==================== 修复6: 输入验证和过滤 ====================

/**
 * 缺陷：空文本和特殊字符未做前置处理
 * 修复：添加输入验证和清理
 */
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

    // 限制最大长度（防止TTS服务拒绝）
    const MAX_LENGTH = 5000;
    if (cleaned.length > MAX_LENGTH) {
        console.warn(`文本过长(${cleaned.length}字符)，截断至${MAX_LENGTH}字符`);
        cleaned = cleaned.substring(0, MAX_LENGTH);
    }

    return { valid: true, text: cleaned };
}

/**
 * 修复后的generateSegmentWithFallback（添加验证）
 */
async function generateSegmentWithValidation(audioItem, index, total) {
    const { text, voice, type, silenceAfter } = audioItem;

    // 验证输入
    const validation = validateAndCleanText(text);
    if (!validation.valid) {
        console.warn(`片段[${index}]验证失败: ${validation.error}`);
        // 返回静音占位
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

    let audioBlob = null;
    let source = '';

    // TTS源回退（使用清理后的文本）
    try {
        audioBlob = await googleTTS(cleanedText, voice);
        source = 'google';
    } catch (e) {
        console.warn(`Google TTS失败[${index}]:`, e.message);
    }

    if (!audioBlob) {
        try {
            audioBlob = await edgeTTS(cleanedText, voice);
            source = 'edge';
        } catch (e) {
            console.warn(`Edge TTS失败[${index}]:`, e.message);
        }
    }

    if (!audioBlob) {
        try {
            audioBlob = await generateSpeechWav(cleanedText, voice);
            source = 'local';
        } catch (e) {
            console.warn(`本地合成失败[${index}]:`, e.message);
        }
    }

    if (!audioBlob) {
        const duration = estimateTextDuration(cleanedText, voice) + (silenceAfter || 0);
        audioBlob = createSilenceBlob(duration);
        source = 'silence';
    }

    return {
        blob: audioBlob,
        source,
        type,
        silenceAfter: silenceAfter || 0,
        text: cleanedText.substring(0, 30) + '...'
    };
}

// ==================== 修复7: 精确的静音时长计算 ====================

/**
 * 缺陷：Math.floor导致静音时长精度丢失
 * 修复：使用更精确的计算，在合并时补偿误差
 */
async function mergeAudioSegmentsFixed(segments) {
    const sampleRate = AUDIO_PARAMS.sampleRate;
    const audioCtx = new OfflineAudioContext(1, 1, sampleRate);

    // 解码所有片段
    const decodedSegments = [];
    for (const segment of segments) {
        try {
            const arrayBuffer = await segment.blob.arrayBuffer();
            const audioBuffer = await decodeAudioDataCompat(audioCtx, arrayBuffer);
            
            const resampledBuffer = audioBuffer.sampleRate !== sampleRate 
                ? await resampleAudioBuffer(audioBuffer, sampleRate)
                : audioBuffer;

            decodedSegments.push({
                buffer: resampledBuffer,
                silenceAfter: segment.silenceAfter
            });
        } catch (e) {
            console.warn('解码失败，使用静音:', e);
            const silenceDuration = estimateTextDuration(segment.text) + segment.silenceAfter;
            const silenceBuffer = createSilenceAudioBuffer(silenceDuration, sampleRate);
            decodedSegments.push({ buffer: silenceBuffer, silenceAfter: 0 });
        }
    }

    // 计算总长度（使用Math.round替代Math.floor）
    let totalLength = 0;
    for (const seg of decodedSegments) {
        totalLength += seg.buffer.length;
        totalLength += Math.round(seg.silenceAfter * sampleRate); // 使用round替代floor
    }

    const mergedBuffer = audioCtx.createBuffer(1, totalLength, sampleRate);
    const channelData = mergedBuffer.getChannelData(0);

    let offset = 0;
    for (const seg of decodedSegments) {
        const segData = seg.buffer.getChannelData(0);
        channelData.set(segData, offset);
        offset += segData.length;

        if (seg.silenceAfter > 0) {
            const silenceSamples = Math.round(seg.silenceAfter * sampleRate);
            offset += silenceSamples;
        }
    }

    return mergedBuffer;
}

// ==================== 修复8: 下载时序修复 ====================

/**
 * 缺陷：WAV编码在showSaveFilePicker之前执行，可能导致手势过期
 * 修复：先弹对话框获取fileHandle，再编码和写入
 */
async function downloadAudioFixed(filename = 'listening-material.wav') {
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

        // Step 2: 再编码WAV（此时已完成对话框交互）
        updateProgress(95, '正在编码WAV...');
        const wavBlob = audioBufferToWavBlobFixed(globalAudioBuffer);

        // Step 3: 写入文件
        if (fileHandle) {
            const writable = await fileHandle.createWritable();
            await writable.write(wavBlob);
            await writable.close();
            console.log('音频已保存到指定路径');
        } else {
            // 回退到自动下载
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

// ==================== 辅助函数（保持不变） ====================

function writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
    }
}

function floatTo16BitPCM(floatArray) {
    const buffer = new ArrayBuffer(floatArray.length * 2);
    const view = new DataView(buffer);
    for (let i = 0; i < floatArray.length; i++) {
        let sample = Math.max(-1, Math.min(1, floatArray[i]));
        sample = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
        view.setInt16(i * 2, sample, true);
    }
    return buffer;
}

function decodeAudioDataCompat(audioCtx, arrayBuffer) {
    return new Promise((resolve, reject) => {
        audioCtx.decodeAudioData(arrayBuffer, resolve, reject);
    });
}

function resampleAudioBuffer(audioBuffer, targetSampleRate) {
    const duration = audioBuffer.duration;
    const newLength = Math.floor(duration * targetSampleRate);
    const offlineCtx = new OfflineAudioContext(1, newLength, targetSampleRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(offlineCtx.destination);
    source.start();
    return offlineCtx.startRendering();
}

function createSilenceAudioBuffer(durationSeconds, sampleRate) {
    const length = Math.floor(durationSeconds * sampleRate);
    const audioCtx = new OfflineAudioContext(1, length, sampleRate);
    return audioCtx.createBuffer(1, length, sampleRate);
}

function createSilenceBlob(durationSeconds) {
    const sampleRate = AUDIO_PARAMS.sampleRate;
    const numSamples = Math.floor(sampleRate * durationSeconds);
    const buffer = new ArrayBuffer(numSamples * 2);
    return new Blob([buffer], { type: 'audio/raw' });
}

function updateProgress(percent, message) {
    console.log(`[${percent}%] ${message}`);
}

function escapeXml(text) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

// ==================== 导出修复后的函数 ====================

const TTSAudioGeneratorFixed = {
    // 核心流程
    synthesizeAndRecord: synthesizeAndRecordFixed,
    downloadAudio: downloadAudioFixed,
    
    // TTS服务
    edgeTTS,
    googleTTS,
    generateSpeechWav,
    
    // 辅助函数
    generateSegmentWithFallback: generateSegmentWithValidation,
    generateAllSegments: generateAllSegmentsFixed,
    mergeAudioSegments: mergeAudioSegmentsFixed,
    audioBufferToWavBlob: audioBufferToWavBlobFixed,
    estimateTextDuration,
    validateAndCleanText,
    releaseAudioResources,
    
    // 配置
    AUDIO_PARAMS,
    voiceConfig
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = TTSAudioGeneratorFixed;
}
if (typeof window !== 'undefined') {
    window.TTSAudioGeneratorFixed = TTSAudioGeneratorFixed;
}
