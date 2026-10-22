/**
 * 英语听力材料音频生成器 - 统一音频生成与下载模块
 * 核心优化：确保播放音频和下载音频完全一致
 * 文档版本：v1.5
 */

// ==================== 配置参数 ====================
const AUDIO_PARAMS = {
    sampleRate: 24000,
    bitsPerSample: 16,
    channels: 1,
    preludeDuration: 2.0,
    silenceBetweenSegments: 1.0,
    silenceBetweenQuestions: 5.0,
    silenceBetweenDialogueRepeats: 2.0,
    batchSize: 3
};

const TIMEOUTS = {
    googleTTS: 10000,
    edgeTTS: 10000,
    speechSynthesis: 30000
};

const voiceConfig = {
    male: { name: 'en-US-ChristopherNeural', rate: 1.0 },
    female: { name: 'en-US-JennyNeural', rate: 1.0 },
    female2: { name: 'en-US-AriaNeural', rate: 1.0 },
    chineseFemale: { name: 'zh-CN-XiaoxiaoNeural', rate: 1.0 }
};

// ==================== 全局状态 ====================
let globalAudioBuffer = null;  // 统一音频缓冲区：播放和下载共用
let globalAudioContext = null;
let isGenerating = false;

// ==================== 核心优化：统一音频生成流程 ====================

/**
 * 生成完整音频（统一入口）
 * 所有音频数据通过此函数生成，确保播放和下载完全一致
 */
async function synthesizeAndRecord(audioTexts) {
    if (isGenerating) {
        throw new Error('音频生成中，请稍候...');
    }
    isGenerating = true;

    try {
        updateProgress(0, '开始生成音频...');

        // Step 1: 并行生成所有音频片段（带TTS源回退）
        const audioSegments = await generateAllSegments(audioTexts);
        updateProgress(60, '音频片段生成完成，正在合并...');

        // Step 2: 统一解码并合并为单个AudioBuffer
        const mergedBuffer = await mergeAudioSegments(audioSegments);
        updateProgress(85, '音频合并完成');

        // Step 3: 转换为WAV格式的Blob（同时用于播放和下载）
        const wavBlob = audioBufferToWavBlob(mergedBuffer);
        updateProgress(95, 'WAV编码完成');

        // Step 4: 存储到全局变量（播放和下载共用同一数据）
        globalAudioBuffer = mergedBuffer;

        // Step 5: 创建可用于播放的URL
        const playUrl = URL.createObjectURL(wavBlob);

        updateProgress(100, '音频生成完成！');
        return { audioBuffer: mergedBuffer, wavBlob, playUrl };

    } catch (error) {
        console.error('音频生成失败:', error);
        throw error;
    } finally {
        isGenerating = false;
    }
}

/**
 * 生成所有音频片段（带批处理和回退）
 */
async function generateAllSegments(audioTexts) {
    const segments = [];
    const total = audioTexts.length;

    for (let i = 0; i < total; i += AUDIO_PARAMS.batchSize) {
        const batch = audioTexts.slice(i, i + AUDIO_PARAMS.batchSize);
        const batchPromises = batch.map((item, idx) => 
            generateSegmentWithFallback(item, i + idx, total)
        );
        const batchResults = await Promise.all(batchPromises);
        segments.push(...batchResults);

        const progress = Math.round((i + batch.length) / total * 50);
        updateProgress(progress, `已生成 ${Math.min(i + batch.length, total)}/${total} 个片段`);
    }

    return segments;
}

/**
 * 生成单个音频片段（TTS源优先级回退）
 */
async function generateSegmentWithFallback(audioItem, index, total) {
    const { text, voice, type, silenceAfter } = audioItem;

    let audioBlob = null;
    let source = '';

    // 优先级1: Google TTS
    try {
        audioBlob = await googleTTS(text, voice);
        source = 'google';
    } catch (e) {
        console.warn(`Google TTS失败[${index}]:`, e.message);
    }

    // 优先级2: Edge TTS
    if (!audioBlob) {
        try {
            audioBlob = await edgeTTS(text, voice);
            source = 'edge';
        } catch (e) {
            console.warn(`Edge TTS失败[${index}]:`, e.message);
        }
    }

    // 优先级3: 本地Formant合成
    if (!audioBlob) {
        try {
            audioBlob = await generateSpeechWav(text, voice);
            source = 'local';
        } catch (e) {
            console.warn(`本地合成失败[${index}]:`, e.message);
        }
    }

    // 优先级4: 静音占位（确保结构完整）
    if (!audioBlob) {
        const duration = estimateTextDuration(text);
        audioBlob = createSilenceBlob(duration);
        source = 'silence';
    }

    return {
        blob: audioBlob,
        source,
        type,
        silenceAfter: silenceAfter || 0,
        text: text.substring(0, 30) + '...'
    };
}

// ==================== TTS服务实现 ====================

/**
 * Google TTS API调用
 */
async function googleTTS(text, voice) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(text)}&tl=${voice.lang || 'en'}&client=tw-ob`;
    
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUTS.googleTTS);

    try {
        const response = await fetch(url, { 
            signal: controller.signal,
            headers: { 'User-Agent': 'Mozilla/5.0' }
        });
        clearTimeout(timeoutId);

        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.blob();
    } catch (error) {
        clearTimeout(timeoutId);
        throw error;
    }
}

/**
 * Edge TTS WebSocket调用
 */
async function edgeTTS(text, voice) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket('wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1');
        const audioChunks = [];
        let timeoutId;

        const cleanup = () => {
            clearTimeout(timeoutId);
            if (ws.readyState === WebSocket.OPEN) ws.close();
        };

        timeoutId = setTimeout(() => {
            cleanup();
            reject(new Error('Edge TTS超时'));
        }, TIMEOUTS.edgeTTS);

        ws.onopen = () => {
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
            if (typeof event.data === 'string') {
                const message = JSON.parse(event.data);
                if (message.type === 'audio') {
                    // 音频数据在下一个二进制消息中
                } else if (message.type === 'end') {
                    cleanup();
                    const blob = new Blob(audioChunks, { type: 'audio/mpeg' });
                    resolve(blob);
                }
            } else {
                audioChunks.push(event.data);
            }
        };

        ws.onerror = (error) => {
            cleanup();
            reject(new Error('Edge TTS连接错误'));
        };

        ws.onclose = () => {
            if (audioChunks.length > 0) {
                const blob = new Blob(audioChunks, { type: 'audio/mpeg' });
                resolve(blob);
            }
        };
    });
}

/**
 * 本地Formant合成（简化版）
 */
async function generateSpeechWav(text, voice) {
    // 使用Web Speech API作为本地回退
    return new Promise((resolve, reject) => {
        if (!window.speechSynthesis) {
            reject(new Error('浏览器不支持语音合成'));
            return;
        }

        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = voice.lang || 'en-US';
        utterance.rate = voice.rate || 1.0;

        // 尝试匹配语音
        const voices = window.speechSynthesis.getVoices();
        const matchedVoice = voices.find(v => v.name.includes(voice.name) || v.lang === voice.lang);
        if (matchedVoice) utterance.voice = matchedVoice;

        // 使用AudioContext录制输出
        const audioCtx = new AudioContext({ sampleRate: AUDIO_PARAMS.sampleRate });
        const dest = audioCtx.createMediaStreamDestination();
        const mediaRecorder = new MediaRecorder(dest.stream);
        const chunks = [];

        mediaRecorder.ondataavailable = (e) => chunks.push(e.data);
        mediaRecorder.onstop = () => {
            const blob = new Blob(chunks, { type: 'audio/wav' });
            resolve(blob);
        };

        mediaRecorder.start();
        window.speechSynthesis.speak(utterance);

        utterance.onend = () => {
            setTimeout(() => mediaRecorder.stop(), 500);
        };

        utterance.onerror = (e) => {
            mediaRecorder.stop();
            reject(new Error('语音合成失败'));
        };
    });
}

/**
 * 生成静音Blob
 */
function createSilenceBlob(durationSeconds) {
    const sampleRate = AUDIO_PARAMS.sampleRate;
    const numSamples = Math.floor(sampleRate * durationSeconds);
    const buffer = new ArrayBuffer(numSamples * 2); // 16-bit
    const view = new DataView(buffer);

    for (let i = 0; i < numSamples; i++) {
        view.setInt16(i * 2, 0, true); // 静音样本
    }

    return new Blob([buffer], { type: 'audio/raw' });
}

// ==================== 核心优化：统一音频合并 ====================

/**
 * 合并音频片段为统一的AudioBuffer
 * 所有片段统一解码为Float32 PCM，重采样到24000Hz，然后合并
 */
async function mergeAudioSegments(segments) {
    const sampleRate = AUDIO_PARAMS.sampleRate;
    const audioCtx = new OfflineAudioContext(1, 1, sampleRate); // 临时context用于解码

    // 解码所有片段
    const decodedSegments = [];
    for (const segment of segments) {
        try {
            const arrayBuffer = await segment.blob.arrayBuffer();
            const audioBuffer = await decodeAudioDataCompat(audioCtx, arrayBuffer);
            
            // 重采样到目标采样率（如果需要）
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

    // 计算总长度
    let totalLength = 0;
    for (const seg of decodedSegments) {
        totalLength += seg.buffer.length;
        totalLength += Math.floor(seg.silenceAfter * sampleRate);
    }

    // 创建合并后的AudioBuffer
    const mergedBuffer = audioCtx.createBuffer(1, totalLength, sampleRate);
    const channelData = mergedBuffer.getChannelData(0);

    // 填充数据
    let offset = 0;
    for (const seg of decodedSegments) {
        // 复制音频数据
        const segData = seg.buffer.getChannelData(0);
        channelData.set(segData, offset);
        offset += segData.length;

        // 添加段后静音
        if (seg.silenceAfter > 0) {
            const silenceSamples = Math.floor(seg.silenceAfter * sampleRate);
            offset += silenceSamples; // Float32数组默认值为0，无需显式填充
        }
    }

    return mergedBuffer;
}

/**
 * 兼容的音频解码函数
 */
function decodeAudioDataCompat(audioCtx, arrayBuffer) {
    return new Promise((resolve, reject) => {
        audioCtx.decodeAudioData(arrayBuffer, resolve, reject);
    });
}

/**
 * 重采样AudioBuffer到目标采样率
 */
async function resampleAudioBuffer(audioBuffer, targetSampleRate) {
    const duration = audioBuffer.duration;
    const newLength = Math.floor(duration * targetSampleRate);
    const offlineCtx = new OfflineAudioContext(1, newLength, targetSampleRate);
    
    const source = offlineCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(offlineCtx.destination);
    source.start();
    
    return await offlineCtx.startRendering();
}

/**
 * 创建静音AudioBuffer
 */
function createSilenceAudioBuffer(durationSeconds, sampleRate) {
    const length = Math.floor(durationSeconds * sampleRate);
    const audioCtx = new OfflineAudioContext(1, length, sampleRate);
    return audioCtx.createBuffer(1, length, sampleRate);
}

// ==================== 核心优化：统一WAV编码 ====================

/**
 * 将AudioBuffer转换为标准WAV格式的Blob
 * 播放和下载使用同一函数，确保完全一致
 */
function audioBufferToWavBlob(audioBuffer) {
    const numChannels = audioBuffer.numberOfChannels;
    const sampleRate = audioBuffer.sampleRate;
    const format = 1; // PCM
    const bitDepth = AUDIO_PARAMS.bitsPerSample;
    const bytesPerSample = bitDepth / 8;

    // 合并多声道为单声道（如果文档要求单声道）
    let samples;
    if (numChannels === 1) {
        samples = audioBuffer.getChannelData(0);
    } else {
        // 混音为单声道
        const length = audioBuffer.length;
        samples = new Float32Array(length);
        for (let i = 0; i < numChannels; i++) {
            const channel = audioBuffer.getChannelData(i);
            for (let j = 0; j < length; j++) {
                samples[j] += channel[j];
            }
        }
        for (let j = 0; j < length; j++) {
            samples[j] /= numChannels;
        }
    }

    // Float32转换为16-bit PCM
    const pcmData = floatTo16BitPCM(samples);
    const dataLength = pcmData.byteLength;

    // 构建WAV文件头
    const buffer = new ArrayBuffer(44 + dataLength);
    const view = new DataView(buffer);

    // RIFF chunk descriptor
    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataLength, true);
    writeString(view, 8, 'WAVE');

    // fmt sub-chunk
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);           // Subchunk1Size
    view.setUint16(20, format, true);       // AudioFormat (PCM)
    view.setUint16(22, 1, true);            // NumChannels (Mono)
    view.setUint32(24, sampleRate, true);   // SampleRate
    view.setUint32(28, sampleRate * bytesPerSample, true); // ByteRate
    view.setUint16(32, bytesPerSample, true); // BlockAlign
    view.setUint16(34, bitDepth, true);     // BitsPerSample

    // data sub-chunk
    writeString(view, 36, 'data');
    view.setUint32(40, dataLength, true);

    // 写入PCM数据
    const pcmView = new Uint8Array(buffer, 44);
    pcmView.set(new Uint8Array(pcmData));

    return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Float32数组转16-bit PCM ArrayBuffer
 */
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

/**
 * 在DataView中写入字符串
 */
function writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
        view.setUint8(offset + i, string.charCodeAt(i));
    }
}

// ==================== 核心优化：统一下载流程 ====================

/**
 * 下载音频（与生成流程共用同一数据）
 * 优化：先弹保存对话框获取fileHandle，再写入（解决长时间异步后失效问题）
 */
async function downloadAudio(filename = 'listening-material.wav') {
    if (!globalAudioBuffer) {
        alert('请先生成音频');
        return;
    }

    try {
        // 使用统一的WAV编码函数（与生成时完全一致）
        const wavBlob = audioBufferToWavBlob(globalAudioBuffer);

        // 方案1: 使用File System Access API（支持选择保存路径）
        if (window.showSaveFilePicker) {
            try {
                const fileHandle = await window.showSaveFilePicker({
                    suggestedName: filename,
                    types: [{
                        description: 'WAV音频文件',
                        accept: { 'audio/wav': ['.wav'] }
                    }]
                });

                const writable = await fileHandle.createWritable();
                await writable.write(wavBlob);
                await writable.close();

                console.log('音频已保存到指定路径');
                return;
            } catch (e) {
                // 用户取消或API失败，回退到方案2
                if (e.name !== 'AbortError') {
                    console.warn('showSaveFilePicker失败，回退到自动下载:', e);
                }
            }
        }

        // 方案2: 自动下载到浏览器默认文件夹
        const url = URL.createObjectURL(wavBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);

        // 延迟释放URL
        setTimeout(() => URL.revokeObjectURL(url), 1000);

    } catch (error) {
        console.error('下载失败:', error);
        alert('下载失败: ' + error.message);
    }
}

// ==================== 播放功能（共用同一数据） ====================

/**
 * 播放生成的音频（使用globalAudioBuffer）
 */
function playAudio() {
    if (!globalAudioBuffer) {
        alert('请先生成音频');
        return;
    }

    if (!globalAudioContext) {
        globalAudioContext = new AudioContext({ sampleRate: AUDIO_PARAMS.sampleRate });
    }

    const source = globalAudioContext.createBufferSource();
    source.buffer = globalAudioBuffer;
    source.connect(globalAudioContext.destination);
    source.start();

    return source;
}

/**
 * 停止播放
 */
function stopAudio() {
    if (globalAudioContext) {
        globalAudioContext.close();
        globalAudioContext = null;
    }
}

// ==================== 辅助函数 ====================

/**
 * 估算文本朗读时长（用于静音占位）
 */
function estimateTextDuration(text) {
    const wordCount = text.split(/\s+/).length;
    return Math.max(2, wordCount * 0.5); // 每秒约2个词
}

/**
 * XML转义
 */
function escapeXml(text) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

/**
 * 更新进度显示
 */
function updateProgress(percent, message) {
    console.log(`[${percent}%] ${message}`);
    // 可扩展为更新UI进度条
    const progressBar = document.getElementById('progress-bar');
    const progressText = document.getElementById('progress-text');
    if (progressBar) progressBar.style.width = percent + '%';
    if (progressText) progressText.textContent = message;
}

// ==================== 使用示例 ====================

/**
 * 完整使用流程示例
 */
async function exampleUsage() {
    // 1. 准备音频文本（由parseContent和collectAudioTexts生成）
    const audioTexts = [
        { text: '听力测试', voice: voiceConfig.chineseFemale, type: 'title', silenceAfter: 1.0 },
        { text: '请听下面一段对话', voice: voiceConfig.chineseFemale, type: 'instruction', silenceAfter: 2.0 },
        { text: 'Hello, how are you today?', voice: voiceConfig.male, type: 'dialogue', silenceAfter: 5.0 },
        { text: 'I\'m fine, thank you.', voice: voiceConfig.female, type: 'dialogue', silenceAfter: 2.0 }
    ];

    // 2. 生成音频（统一入口）
    const { audioBuffer, wavBlob, playUrl } = await synthesizeAndRecord(audioTexts);

    // 3. 播放音频（使用同一audioBuffer）
    playAudio();

    // 4. 下载音频（使用同一WAV编码函数，确保与播放一致）
    await downloadAudio('listening-test.wav');
}

// 导出模块
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        synthesizeAndRecord,
        downloadAudio,
        playAudio,
        stopAudio,
        audioBufferToWavBlob,
        mergeAudioSegments,
        AUDIO_PARAMS,
        voiceConfig
    };
}
