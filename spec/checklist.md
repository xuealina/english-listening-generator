# 修复检查清单

## 修复前检查
- [x] 确认当前代码位置: `/Users/mac/text-to-speech-app/index.html`
- [x] 确认问题: 第一遍无题号、男女声无法区分、朗读顺序混乱
- [x] 创建 spec 文档
- [x] 创建 tasks 文档

## 修复实施检查

### 任务 1: 题号朗读修复
- [ ] 修改 `playAudio()` 函数
  - [ ] 第一遍使用完整内容 `seg.content`
  - [ ] 第二遍使用无题号内容 `extractQuestionContent(seg.content)`
  - [ ] 对话类使用完整内容

### 任务 2: pitch 参数添加
- [ ] 修改 `playSpeech()` 函数
  - [ ] 女声 `utterance.pitch = 1.2`
  - [ ] 男声 `utterance.pitch = 0.9`
  - [ ] 中文 `utterance.pitch = 1.0`

### 任务 3: 朗读顺序修复
- [ ] 修改 `parseMaterial()` 函数
  - [ ] 奇数题: 女声 → 男声
  - [ ] 偶数题: 男声 → 女声
  - [ ] 对话类 W: 女声, M: 男声

## 修复后验证检查

### 功能验证
- [ ] 第一遍朗读包含题号
- [ ] 第二遍朗读不包含题号
- [ ] 女声音调高于男声
- [ ] 句子类第1题: 女声(带题号) → 男声(无题号)
- [ ] 句子类第2题: 男声(带题号) → 女声(无题号)
- [ ] 对话类 W: 女声读一遍
- [ ] 对话类 M: 男声读一遍
- [ ] 中文指令正常朗读

### 浏览器测试
- [ ] Chrome 浏览器正常
- [ ] Safari 浏览器正常
- [ ] Firefox 浏览器正常

### 示例材料测试
```
期末预测卷

Ⅰ. 听句子，选出与所听内容相符的图片。每个句子读两遍。

1. What is the man doing?
2. Where does this conversation take place?

Ⅱ. 听对话，选出正确的选项，回答问题。每段对话读两遍。

W: What time is it now?
M: It's half past eight.
```

**预期音频序列:**
```
[中文] 期末预测卷
[中文] Ⅰ. 听句子，选出与所听内容相符的图片...
🔔 叮咚
[女声高音] 1. What is the man doing?
[男声低音] What is the man doing?
⏸️ 5秒
🔔 叮咚
[男声低音] 2. Where does this conversation take place?
[女声高音] Where does this conversation take place?
⏸️ 5秒
[中文] Ⅱ. 听对话，选出正确的选项...
🔔 叮咚
[女声高音] W: What time is it now?
⏸️ 5秒
🔔 叮咚
[男声低音] M: It's half past eight.
```

## 文档更新检查
- [x] spec.md 已创建
- [x] tasks.md 已创建
- [x] checklist.md 已创建

## 部署检查
- [ ] 服务器正常启动
- [ ] 网站可正常访问
- [ ] 所有功能正常工作
