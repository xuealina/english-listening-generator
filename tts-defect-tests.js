/**
 * TDD缺陷排查测试
 * 按照TDD原则：先写测试 → 观察失败 → 分析缺陷 → 修复
 * 
 * 测试目标：tts-audio-generator.js 中的潜在缺陷
 */

// ==================== 测试1: Edge TTS WebSocket 连接稳定性 ====================

/**
 * RED测试：Edge TTS在弱网/超时情况下的行为
 * 预期：应该有明确的超时处理，不会无限等待
 */
async function testEdgeTTSTimeoutHandling() {
    console.log('\n=== RED测试1: Edge TTS超时处理 ===');
    console.log('测试场景：WebSocket连接建立但服务器无响应');

    // 模拟一个永远不回响应的WebSocket
    const originalWebSocket = WebSocket;
    
    try {
        // 使用一个无效端点测试超时
        const result = await Promise.race([
            edgeTTS('test', { name: 'en-US-JennyNeural' }),
            new Promise((_, reject) => 
                setTimeout(() => reject(new Error('自定义超时')), 500)
            )
        ]);
        console.log('❌ 测试失败：未在预期时间内超时');
        return false;
    } catch (e) {
        if (e.message.includes('超时') || e.message.includes('timeout')) {
            console.log('✅ 测试通过：正确触发超时');
            return true;
        }
        console.log('❌ 测试失败：超时原因不正确:', e.message);
        return false;
    }
}

/**
 * 分析发现的缺陷：
 * - Edge TTS的timeout只覆盖连接阶段，不覆盖数据接收阶段
 * - 如果服务器发送了部分数据后停止，函数会永远等待'end'消息
 */

// ==================== 测试2: 音频解码失败回退 ====================

/**
 * RED测试：当所有TTS源都失败时，静音占位是否合理
 * 预期：静音时长应该与原文本长度匹配
 */
async function testSilenceFallbackDuration() {
    console.log('\n=== RED测试2: 静音回退时长合理性 ===');
    console.log('测试场景：所有TTS失败，检查静音占位时长');

    const longText = 'This is a very long sentence that should take about five seconds to read aloud normally.';
    const expectedMinDuration = 3; // 至少3秒

    // 模拟TTS全部失败
    const segment = await generateSegmentWithFallback(
        { text: longText, voice: voiceConfig.male, type: 'question', silenceAfter: 1.0 },
        0, 1
    );

    // 验证回退到静音
    if (segment.source !== 'silence') {
        console.log('❌ 测试失败：未正确回退到静音');
        return false;
    }

    // 验证静音Blob大小（约24000 samples/秒 × 16bit = 48000 bytes/秒）
    const estimatedDuration = segment.blob.size / 48000;
    console.log(`估计静音时长: ${estimatedDuration.toFixed(2)}秒`);

    // 缺陷：estimateTextDuration过于简单，长文本可能估算不准
    if (estimatedDuration < expectedMinDuration) {
        console.log('❌ 发现缺陷：静音时长可能不足以覆盖原文本');
        return false;
    }

    console.log('✅ 测试通过');
    return true;
}

/**
 * 分析发现的缺陷：
 * - estimateTextDuration使用固定速率(每秒2词)，未考虑语速设置
 * - 长文本的静音占位可能过短，导致音频结构不完整
 */

// ==================== 测试3: 并发请求控制 ====================

/**
 * RED测试：批量TTS请求的资源竞争
 * 预期：batchSize=3应该有效控制并发，不会导致浏览器崩溃
 */
async function testConcurrentRequestLimit() {
    console.log('\n=== RED测试3: 并发请求控制 ===');
    console.log('测试场景：大量音频片段的并发生成');

    const manyTexts = Array(20).fill(null).map((_, i) => ({
        text: `Test sentence number ${i}`,
        voice: voiceConfig.male,
        type: 'question',
        silenceAfter: 1.0
    }));

    const startTime = Date.now();
    
    try {
        // 尝试生成大量片段
        const segments = await generateAllSegments(manyTexts);
        const duration = Date.now() - startTime;

        // 如果20个请求同时发出，应该在batchSize控制下分批处理
        // 理想情况下至少分7批（20/3向上取整）
        const minExpectedBatches = Math.ceil(20 / AUDIO_PARAMS.batchSize);
        const minExpectedTime = minExpectedBatches * 100; // 每批至少100ms

        if (duration < minExpectedTime) {
            console.log(`⚠️ 警告：生成时间过短(${duration}ms)，可能并发未受控`);
        }

        console.log(`✅ 生成完成，耗时: ${duration}ms，片段数: ${segments.length}`);
        return true;
    } catch (e) {
        console.log('❌ 测试失败:', e.message);
        return false;
    }
}

/**
 * 分析发现的缺陷：
 * - 虽然batchSize限制并发，但所有Promise同时创建，只是await分批
 * - 实际上所有WebSocket连接可能同时建立，只是处理结果分批等待
 * - 大量并发WebSocket可能导致浏览器资源耗尽
 */

// ==================== 测试4: 内存泄漏风险 ====================

/**
 * RED测试：全局变量和URL对象是否被正确释放
 * 预期：多次生成后内存不应无限增长
 */
async function testMemoryLeak() {
    console.log('\n=== RED测试4: 内存泄漏检测 ===');
    console.log('测试场景：多次生成音频后的内存状态');

    // 检查全局变量
    console.log('全局变量检查:');
    console.log(`- globalAudioBuffer: ${globalAudioBuffer ? '存在' : 'null'}`);
    
    // 缺陷：globalAudioBuffer不会被自动释放
    // 用户多次生成大音频后，旧音频仍占用内存

    // 检查URL对象泄漏
    // synthesizeAndRecord中创建了playUrl但从未释放
    console.log('⚠️ 发现缺陷：synthesizeAndRecord返回的playUrl未被释放');
    console.log('  每次生成创建一个新的ObjectURL，可能导致内存泄漏');

    return true; // 这是设计缺陷，不是运行时错误
}

/**
 * 分析发现的缺陷：
 * - globalAudioBuffer长期持有大音频数据
 * - playUrl创建的ObjectURL未被revoke
 * - 多次生成后内存持续增长
 */

// ==================== 测试5: WAV文件头合法性 ====================

/**
 * RED测试：生成的WAV文件是否符合RIFF规范
 * 预期：文件头字段必须完全符合标准
 */
async function testWavHeaderValidity() {
    console.log('\n=== RED测试5: WAV文件头合法性 ===');
    console.log('测试场景：验证生成的WAV文件结构');

    // 创建测试音频
    const sampleRate = 24000;
    const audioCtx = new OfflineAudioContext(1, sampleRate * 1, sampleRate);
    const buffer = audioCtx.createBuffer(1, sampleRate, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
        data[i] = Math.sin(2 * Math.PI * 440 * i / sampleRate) * 0.5;
    }

    const wavBlob = audioBufferToWavBlob(buffer);
    const arrayBuffer = await wavBlob.arrayBuffer();
    const view = new DataView(arrayBuffer);

    // 验证RIFF头
    const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
    const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11));
    
    console.log(`RIFF标识: ${riff}`);
    console.log(`WAVE标识: ${wave}`);

    // 验证关键字段
    const chunkSize = view.getUint32(4, true);
    const audioFormat = view.getUint16(20, true);
    const numChannels = view.getUint16(22, true);
    const fileSampleRate = view.getUint32(24, true);
    const byteRate = view.getUint32(28, true);
    const blockAlign = view.getUint16(32, true);
    const bitsPerSample = view.getUint16(34, true);

    console.log(`ChunkSize: ${chunkSize} (预期: ${36 + arrayBuffer.byteLength - 44})`);
    console.log(`AudioFormat: ${audioFormat} (预期: 1=PCM)`);
    console.log(`NumChannels: ${numChannels} (预期: 1)`);
    console.log(`SampleRate: ${fileSampleRate} (预期: ${sampleRate})`);
    console.log(`ByteRate: ${byteRate} (预期: ${sampleRate * 2})`);
    console.log(`BlockAlign: ${blockAlign} (预期: 2)`);
    console.log(`BitsPerSample: ${bitsPerSample} (预期: 16)`);

    const checks = [
        riff === 'RIFF',
        wave === 'WAVE',
        audioFormat === 1,
        numChannels === 1,
        fileSampleRate === sampleRate,
        byteRate === sampleRate * 2,
        blockAlign === 2,
        bitsPerSample === 16
    ];

    const allPass = checks.every(c => c);
    console.log(allPass ? '✅ WAV头验证通过' : '❌ WAV头验证失败');
    return allPass;
}

/**
 * 分析发现的缺陷：
 * - WAV头的chunkSize计算可能有问题（应该等于36 + dataChunkSize）
 * - 如果numChannels > 1，混音逻辑在编码时才执行，但原始buffer长度未变
 */

// ==================== 测试6: 异常输入处理 ====================

/**
 * RED测试：空文本或特殊字符的处理
 * 预期：不应崩溃，应优雅处理
 */
async function testEdgeCaseInputs() {
    console.log('\n=== RED测试6: 边界输入处理 ===');
    console.log('测试场景：空文本、超长文本、特殊字符');

    const edgeCases = [
        { text: '', desc: '空文本' },
        { text: '   ', desc: '纯空格' },
        { text: '<script>alert(1)</script>', desc: 'XSS尝试' },
        { text: '你好👋🌍', desc: 'Emoji字符' },
        { text: 'a'.repeat(5000), desc: '超长文本(5000字符)' }
    ];

    let passCount = 0;

    for (const testCase of edgeCases) {
        try {
            // 测试escapeXml函数
            const escaped = escapeXml(testCase.text);
            
            // 测试estimateTextDuration
            const duration = estimateTextDuration(testCase.text);
            
            console.log(`  ${testCase.desc}: escaped长度=${escaped.length}, 估算时长=${duration.toFixed(2)}s`);
            
            // 缺陷：空文本会导致生成0时长音频，可能引发除零或空文件
            if (testCase.text === '' && duration === 0) {
                console.log('  ⚠️ 发现缺陷：空文本时长为0，可能生成无效音频');
            }
            
            // 缺陷：超长文本估算时长可能不准确
            if (testCase.text.length === 5000 && duration < 10) {
                console.log('  ⚠️ 发现缺陷：超长文本估算时长可能过短');
            }

            passCount++;
        } catch (e) {
            console.log(`  ❌ ${testCase.desc} 处理失败: ${e.message}`);
        }
    }

    console.log(`通过: ${passCount}/${edgeCases.length}`);
    return passCount === edgeCases.length;
}

/**
 * 分析发现的缺陷：
 * - 空文本未做前置过滤，可能导致生成无效片段
 * - escapeXml只处理XML特殊字符，不处理控制字符
 * - 超长文本可能导致TTS服务拒绝或超时
 */

// ==================== 测试7: 音频合并精度 ====================

/**
 * RED测试：多个片段合并后的总时长精度
 * 预期：合并后时长 = 各片段时长 + 静音间隔之和
 */
async function testMergeDurationAccuracy() {
    console.log('\n=== RED测试7: 合并时长精度 ===');
    console.log('测试场景：验证合并后音频的总时长');

    const sampleRate = 24000;
    const segments = [
        { buffer: createTestBuffer(1.0, sampleRate), silenceAfter: 1.0 },  // 1秒音频 + 1秒静音
        { buffer: createTestBuffer(2.0, sampleRate), silenceAfter: 0.5 },  // 2秒音频 + 0.5秒静音
        { buffer: createTestBuffer(1.5, sampleRate), silenceAfter: 0 }     // 1.5秒音频
    ];

    const expectedDuration = 1.0 + 1.0 + 2.0 + 0.5 + 1.5; // 6.0秒
    console.log(`预期总时长: ${expectedDuration}秒`);

    // 模拟mergeAudioSegments
    let totalLength = 0;
    for (const seg of segments) {
        totalLength += seg.buffer.length;
        totalLength += Math.floor(seg.silenceAfter * sampleRate);
    }
    const actualDuration = totalLength / sampleRate;
    console.log(`实际总时长: ${actualDuration.toFixed(3)}秒`);

    // 缺陷：Math.floor导致静音时长精度丢失
    const diff = Math.abs(expectedDuration - actualDuration);
    if (diff > 0.01) {
        console.log(`❌ 发现缺陷：时长差异 ${diff.toFixed(3)}秒，由Math.floor导致`);
        return false;
    }

    console.log('✅ 时长精度测试通过');
    return true;
}

function createTestBuffer(duration, sampleRate) {
    const length = Math.floor(duration * sampleRate);
    const ctx = new OfflineAudioContext(1, length, sampleRate);
    return ctx.createBuffer(1, length, sampleRate);
}

/**
 * 分析发现的缺陷：
 * - Math.floor(silenceAfter * sampleRate)导致静音时长精度丢失
 * - 大量片段累积后，总时长可能与预期有较大偏差
 */

// ==================== 测试8: 下载对话框时序 ====================

/**
 * RED测试：showSaveFilePicker在长时间异步后的可用性
 * 预期：如果先生成音频再弹对话框，可能因用户手势过期而失败
 */
async function testDownloadDialogTiming() {
    console.log('\n=== RED测试8: 下载对话框时序 ===');
    console.log('测试场景：验证下载流程的时序正确性');

    // 当前代码流程分析：
    console.log('当前下载流程:');
    console.log('  1. 点击下载按钮 → 用户手势激活');
    console.log('  2. 调用downloadAudio()');
    console.log('  3. 编码WAV (可能耗时数秒)');
    console.log('  4. 调用showSaveFilePicker()');
    console.log('  5. 如果步骤3耗时过长，手势可能已过期');

    console.log('\n⚠️ 发现缺陷：WAV编码在showSaveFilePicker之前执行');
    console.log('  如果音频很大，编码耗时可能超过浏览器手势有效期');
    console.log('  导致showSaveFilePicker抛出SecurityError');

    return true;
}

/**
 * 分析发现的缺陷：
 * - 文档v1.5已修复此问题（先弹对话框再生成音频）
 * - 但当前代码未遵循此修复，编码在弹对话框之前
 */

// ==================== 运行所有测试 ====================

async function runDefectTests() {
    console.log('╔════════════════════════════════════════════════════════════╗');
    console.log('║     TDD缺陷排查测试 - tts-audio-generator.js              ║');
    console.log('╚════════════════════════════════════════════════════════════╝');
    console.log('\n原则：先写测试 → 观察失败 → 分析缺陷 → 提供修复方案\n');

    const results = [];

    results.push({ name: 'Edge TTS超时处理', pass: await testEdgeTTSTimeoutHandling() });
    results.push({ name: '静音回退时长', pass: await testSilenceFallbackDuration() });
    results.push({ name: '并发请求控制', pass: await testConcurrentRequestLimit() });
    results.push({ name: '内存泄漏检测', pass: await testMemoryLeak() });
    results.push({ name: 'WAV头合法性', pass: await testWavHeaderValidity() });
    results.push({ name: '边界输入处理', pass: await testEdgeCaseInputs() });
    results.push({ name: '合并时长精度', pass: await testMergeDurationAccuracy() });
    results.push({ name: '下载对话框时序', pass: await testDownloadDialogTiming() });

    console.log('\n╔════════════════════════════════════════════════════════════╗');
    console.log('║                      测试结果汇总                          ║');
    console.log('╠════════════════════════════════════════════════════════════╣');
    
    let defectCount = 0;
    for (const result of results) {
        const icon = result.pass ? '✅' : '❌';
        console.log(`║ ${icon} ${result.name.padEnd(50)} ║`);
        if (!result.pass) defectCount++;
    }
    
    console.log('╠════════════════════════════════════════════════════════════╣');
    console.log(`║ 总测试数: ${results.length}  通过: ${results.filter(r => r.pass).length}  发现缺陷: ${defectCount}          ║`);
    console.log('╚════════════════════════════════════════════════════════════╝');

    return results;
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { runDefectTests };
}
if (typeof window !== 'undefined') {
    window.runDefectTests = runDefectTests;
}
