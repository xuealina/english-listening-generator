# TTS工具集成与音频合成计划

## 目标
将现有的Web Speech API升级为专业TTS服务（Azure/Google），实现高质量的听力音频生成。

## 当前状态
- 使用浏览器内置Web Speech API
- 音质有限，男女声区分不明显
- 无法导出MP3文件

## 计划实施步骤

### 阶段1: 选择TTS服务提供商

#### 方案A: Microsoft Azure Text-to-Speech（推荐）
**优势:**
- 神经网络语音质量优秀
- 支持SSML精细控制
- 丰富的中文和英文语音库
- 明确的性别和角色区分

**需要:**
- Azure订阅和API密钥
- 后端服务器处理API调用
- 或前端使用JavaScript SDK

#### 方案B: Google Cloud Text-to-Speech
**优势:**
- WaveNet声音质量高
- 支持多种语言和方言
- SSML支持

**需要:**
- Google Cloud项目
- API密钥管理

### 阶段2: 后端服务搭建

#### 2.1 创建Node.js/Python后端
```
backend/
├── server.js          # Express服务器
├── tts-service.js     # TTS服务封装
├── audio-processor.js # 音频处理
└── config/
    └── config.js      # API密钥配置
```

#### 2.2 API端点设计
```javascript
// POST /api/generate-audio
{
  "segments": [
    {
      "type": "title",
      "content": "期末预测卷",
      "voice": "zh-CN-XiaoxiaoNeural"
    },
    {
      "type": "sentence",
      "content": "What is the man doing?",
      "firstVoice": "en-US-JennyNeural",
      "secondVoice": "en-US-GuyNeural"
    }
  ]
}

// Response: 返回MP3文件URL或音频数据
```

### 阶段3: 分段音频生成流程

#### 3.1 文本预处理
```javascript
function parseSegments(text) {
  // 解析XML标签或传统格式
  //