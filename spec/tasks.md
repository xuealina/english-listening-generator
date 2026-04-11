# 修复任务列表

## 任务 1: 修复题号朗读问题
**状态**: 🔄 进行中
**优先级**: 高

### 描述
确保第一遍朗读包含题号，第二遍朗读不包含题号。

### 实现步骤
1. [ ] 修改 `playAudio()` 函数中的句子/短文类处理逻辑
2. [ ] 第一遍使用 `seg.content`（完整内容带题号）
3. [ ] 第二遍使用 `extractQuestionContent(seg.content)`（无题号）
4. [ ] 确保对话类也使用完整内容（带 W:/M: 标识）

### 代码位置
- 文件: `/Users/mac/text-to-speech-app/index.html`
- 函数: `playAudio()` 中的 `else if (seg.type === 'question')` 分支

---

## 任务 2: 添加 pitch 参数区分男女声
**状态**: 🔄 进行中
**优先级**: 高

### 描述
使用 pitch 参数区分男女声，女声高音，男声低音。

### 实现步骤
1. [ ] 修改 `playSpeech()` 函数
2. [ ] 女声设置 `utterance.pitch = 1.2`
3. [ ] 男声设置 `utterance.pitch = 0.9`
4. [ ] 中文语音设置 `utterance.pitch = 1.0`

### 代码位置
- 文件: `/Users/mac/text-to-speech-app/index.html`
- 函数: `playSpeech()`

---

## 任务 3: 修复朗读顺序规则
**状态**: 🔄 进行中
**优先级**: 高

### 描述
确保句子/短文类按照奇偶题号轮流使用男女声。

### 实现步骤
1. [ ] 修改 `parseMaterial()` 函数中的句子类处理
2. [ ] 奇数题（第1、3、5...题）: firstVoice='female', secondVoice='male'
3. [ ] 偶数题（第2、4、6...题）: firstVoice='male', secondVoice='female'
4. [ ] 对话类保持: W: 女声, M: 男声

### 代码位置
- 文件: `/Users/mac/text-to-speech-app/index.html`
- 函数: `parseMaterial()`

---

## 任务 4: 测试验证
**状态**: ⏳ 待开始
**优先级**: 中

### 测试用例
1. [ ] 测试句子类第1题: 女声(带题号) → 男声(无题号)
2. [ ] 测试句子类第2题: 男声(带题号) → 女声(无题号)
3. [ ] 测试对话类 W: 女声读一遍
4. [ ] 测试对话类 M: 男声读一遍
5. [ ] 测试中文指令正常朗读

### 预期结果
- 第一遍包含题号
- 第二遍不包含题号
- 女声音调明显高于男声
- 朗读顺序符合规则

---

## 任务 5: 更新预览显示
**状态**: ⏳ 待开始
**优先级**: 低

### 描述
更新解析预览，清晰显示每道题的朗读顺序。

### 实现步骤
1. [ ] 修改 `displayPreview()` 函数
2. [ ] 显示奇偶题号标记
3. [ ] 显示朗读顺序（如：女声→男声）

### 代码位置
- 文件: `/Users/mac/text-to-speech-app/index.html`
- 函数: `displayPreview()`
