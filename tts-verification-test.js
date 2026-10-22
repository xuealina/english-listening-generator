/**
 * 音频一致性验证测试
 * 验证播放音频和下载音频是否完全一致
 */

// ==================== 测试1: WAV编码一致性验证 ====================

/**
 * 验证audioBufferToWavBlob的输出一致性
 * 同一AudioBuffer多次编码应得到完全相同的Blob
 */
async function testWavEncodingConsistency() {
    console.log('=== 测试1: WAV编码一致性 ===');

    // 创建测试AudioBuffer（1秒正弦波）
    const sampleRate = 24000;
    const duration = 1;
    const audioCtx = new OfflineAudioContext(1, sampleRate * duration, sampleRate);
    const buffer = audioCtx.createBuffer(1, sampleRate * duration, sampleRate);
    const data = buffer.getChannelData(0);

    // 生成440Hz正弦波
    for (let i = 0; i < data.length; i++) {
        data[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 0.5;
    }

    // 编码两次
    const blob1 = audioBufferToWavBlob(buffer);
    const blob2 = audioBufferToWavBlob(buffer);

    // 比较Blob大小
    console.assert(blob1.size === blob2.size, 
        `Blob大小不一致: ${blob1.size} vs ${blob2.size}`);

    // 比较Blob内容
    const array1 = new Uint8Array(await blob1.arrayBuffer());
    const array2 = new Uint8Array(await blob2.arrayBuffer());

    let identical = true;
    for (let i = 0; i < array1.length; i++) {
        if (array1[i] !== array2[i]) {
            identical = false;
            console.error(`差异位置: ${i}, 值1: ${array1[i]}, 值2: ${array2[i]}`);
            break;
        }
    }

    console.assert(identical, '两次编码的WAV内容不一致！');
    console.log(identical ? '✅ 编码一致性通过' : '❌ 编码一致性失败');
    return identical;
}

// ==================== 测试2: 播放与下载数据一致性 ====================

/**
 * 验证播放使用的AudioBuffer和下载使用的WAV Blob来自同一数据源
 */
async function testPlayDownloadConsistency() {
    console.log('=== 测试2: 播放与下载数据一致性 ===');

    // 模拟生成音频后的状态
    const sampleRate = 24000;
    const audioCtx = new OfflineAudioContext(1, sampleRate * 2, sampleRate); // 2秒
    const testBuffer = audioCtx.createBuffer(1, sampleRate * 2, sampleRate);
    const channelData = testBuffer.getChannelData(0);

    // 填充测试数据（模拟真实音频）
    for (let i = 0; i < channelData.length; i++) {
        channelData[i] = Math.sin(2 * Math.PI * 880 * i / sampleRate) * 0.3;
    }

    // 模拟全局状态
    globalAudioBuffer = testBuffer;

    // 播放使用的数据
    const playBuffer = globalAudioBuffer;
    const playData = playBuffer.getChannelData(0);

    // 下载使用的数据（通过同一函数编码）
    const wavBlob = audioBufferToWavBlob(globalAudioBuffer);
    const wavArrayBuffer = await wavBlob.arrayBuffer();

    // 解码WAV文件验证PCM数据
    const decodedData = decodeWavPcm(wavArrayBuffer);

    // 比较PCM数据（允许微小浮点误差）
    let maxDiff = 0;
    let diffCount = 0;
    const tolerance = 0.001; // 允许的误差范围

    for (let i = 0; i < Math.min(playData.length, decodedData.length); i++) {
        const diff = Math.abs(playData[i] - decodedData[i]);
        if (diff > maxDiff) maxDiff = diff;
        if (diff > tolerance) diffCount++;
    }

    console.log(`最大差异: ${maxDiff}, 超阈值样本数: ${diffCount}`);
    console.assert(maxDiff < tolerance, `PCM数据差异过大: ${maxDiff}`);
    console.assert(diffCount === 0, `有 ${diffCount} 个样本差异超过阈值`);

    const pass = maxDiff < tolerance && diffCount === 0;
    console.log(pass ? '✅ 播放与下载一致性通过' : '❌ 播放与下载一致性失败');
    return pass;
}

/**
 * 解码WAV文件的PCM数据（用于验证）
 */
function decodeWavPcm(arrayBuffer) {
    const dataView = new DataView(arrayBuffer);
    
    // 验证WAV头
    const riff = String.fromCharCode(...new Uint8Array(arrayBuffer, 0, 4));
    const wave = String.fromCharCode(...new Uint8Array(arrayBuffer, 8, 4));
    console.assert(riff === 'RIFF' && wave === 'WAVE', '无效的WAV文件');

    // 读取格式信息
    const numChannels = dataView.getUint16(22, true);
    const sampleRate = dataView.getUint32(24, true);
    const bitsPerSample = dataView.getUint16(34, true);

    console.log(`WAV信息: ${numChannels}ch, ${sampleRate}Hz, ${bitsPerSample}bit`);

    // 找到data chunk
    let offset = 36;
    while (offset < arrayBuffer.byteLength - 8) {
        const chunkId = String.fromCharCode(...new Uint8Array(arrayBuffer, offset, 4));
        const chunkSize = dataView.getUint32(offset + 4, true);
        if (chunkId === 'data') {
            offset += 8;
            break;
        }
        offset += 8 + chunkSize;
    }

    // 解码PCM数据为Float32
    const numSamples = (arrayBuffer.byteLength - offset) / (bitsPerSample / 8);
    const floatData = new Float32Array(numSamples);

    for (let i = 0; i < numSamples; i++) {
        const sample = dataView.getInt16(offset + i * 2, true);
        floatData[i] = sample / 32768; // 16-bit to float
    }

    return floatData;
}

// ==================== 测试3: 静音占位一致性 ====================

/**
 * 验证TTS全部失败时，静音占位生成的音频结构正确
 */
async function testSilenceFallback() {
    console.log('=== 测试3: 静音占位一致性 ===');

    const sampleRate = 24000;
    const silenceDuration = 3; // 3秒静音

    // 创建静音AudioBuffer
    const silenceBuffer = createSilenceAudioBuffer(silenceDuration, sampleRate);

    // 编码为WAV
    const wavBlob = audioBufferToWavBlob(silenceBuffer);
    const wavArrayBuffer = await wavBlob.arrayBuffer();

    // 解码验证
    const decodedData = decodeWavPcm(wavArrayBuffer);

    // 验证所有样本接近0
    let maxAmplitude = 0;
    for (let i = 0; i < decodedData.length; i++) {
        const amp = Math.abs(decodedData[i]);
        if (amp > maxAmplitude) maxAmplitude = amp;
    }

    console.assert(maxAmplitude < 0.0001, `静音中有非零样本: ${maxAmplitude}`);
    console.assert(Math.abs(decodedData.length - silenceDuration * sampleRate) < 10, 
        `静音时长不正确: ${decodedData.length / sampleRate}s`);

    const pass = maxAmplitude < 0.0001;
    console.log(pass ? '✅ 静音占位一致性通过' : '❌ 静音占位一致性失败');
    return pass;
}

// ==================== 测试4: 重采样一致性 ====================

/**
 * 验证重采样后数据的一致性
 */
async function testResamplingConsistency() {
    console.log('=== 测试4: 重采样一致性 ===');

    // 创建48kHz的测试音频
    const srcRate = 48000;
    const tgtRate = 24000;
    const srcCtx = new OfflineAudioContext(1, srcRate * 1, srcRate);
    const srcBuffer = srcCtx.createBuffer(1, srcRate * 1, srcRate);
    const srcData = srcBuffer.getChannelData(0);

    for (let i = 0; i < srcData.length; i++) {
        srcData[i] = Math.sin(2 * Math.PI * 1000 * i / srcRate) * 0.5;
    }

    // 重采样到24kHz
    const resampledBuffer = await resampleAudioBuffer(srcBuffer, tgtRate);

    console.assert(resampledBuffer.sampleRate === tgtRate, '重采样后采样率不正确');
    console.assert(Math.abs(resampledBuffer.length - tgtRate * 1) < 10, '重采样后长度不正确');

    // 验证重采样后的数据不是全零
    let hasNonZero = false;
    const resampledData = resampledBuffer.getChannelData(0);
    for (let i = 0; i < resampledData.length; i++) {
        if (Math.abs(resampledData[i]) > 0.001) {
            hasNonZero = true;
            break;
        }
    }

    console.assert(hasNonZero, '重采样后数据全为零！');

    const pass = hasNonZero && resampledBuffer.sampleRate === tgtRate;
    console.log(pass ? '✅ 重采样一致性通过' : '❌ 重采样一致性失败');
    return pass;
}

// ==================== 运行所有测试 ====================

async function runAllTests() {
    console.log('开始音频一致性验证测试...\n');

    const results = [];

    try { results.push(await testWavEncodingConsistency()); } 
    catch (e) { console.error('测试1失败:', e); results.push(false); }

    try { results.push(await testPlayDownloadConsistency()); } 
    catch (e) { console.error('测试2失败:', e); results.push(false); }

    try { results.push(await testSilenceFallback()); } 
    catch (e) { console.error('测试3失败:', e); results.push(false); }

    try { results.push(await testResamplingConsistency()); } 
    catch (e) { console.error('测试4失败:', e); results.push(false); }

    console.log('\n=== 测试结果汇总 ===');
    const allPass = results.every(r => r);
    console.log(`总测试数: ${results.length}`);
    console.log(`通过: ${results.filter(r => r).length}`);
    console.log(`失败: ${results.filter(r => !r).length}`);
    console.log(allPass ? '\n✅ 所有测试通过！播放与下载音频完全一致。' : '\n❌ 部分测试失败，请检查代码。');

    return allPass;
}

// 如果在浏览器环境运行测试
if (typeof window !== 'undefined') {
    window.runAudioTests = runAllTests;
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { runAllTests };
}
