# web/ — 前端应用约定

> **作用域**: web/ 目录及其子目录
> **继承**: 项目根目录 CLAUDE.md

---

## 1. 技术栈

- **框架**: React 18 + TypeScript
- **样式**: Tailwind CSS
- **状态管理**: Zustand
- **HTTP客户端**: Axios
- **音频处理**: Web Audio API（原生）

## 2. 组件规范

### 2.1 组件命名

- 页面组件: `PascalCase` + `Page` 后缀，如 `HomePage.tsx`, `EditorPage.tsx`
- 业务组件: `PascalCase`，如 `AudioPlayer.tsx`, `VoiceSelector.tsx`
- 基础组件: `PascalCase`，如 `Button.tsx`, `Modal.tsx`

### 2.2 组件结构

```tsx
// 标准组件模板
import React, { useState, useEffect } from 'react';
import { useAuthStore } from '@/store/authStore';

interface AudioPlayerProps {
    audioUrl: string;
    onPlay?: () => void;
    onPause?: () => void;
}

export const AudioPlayer: React.FC<AudioPlayerProps> = ({
    audioUrl,
    onPlay,
    onPause
}) => {
    const [isPlaying, setIsPlaying] = useState(false);
    const { user } = useAuthStore();
    
    // ...
};
```

## 3. 状态管理

### 3.1 Store划分

| Store | 职责 | 持久化 |
|-------|------|--------|
| `authStore` | 用户认证状态 | localStorage |
| `ttsStore` | TTS生成状态 | 不持久化 |
| `quotaStore` | 用户配额状态 | 不持久化 |
| `uiStore` | UI状态（主题、侧边栏） | localStorage |

### 3.2 Store示例

```typescript
// store/authStore.ts
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface AuthState {
    user: User | null;
    token: string | null;
    isAuthenticated: boolean;
    login: (email: string, password: string) => Promise<void>;
    logout: () => void;
}

export const useAuthStore = create<AuthState>()(
    persist(
        (set) => ({
            user: null,
            token: null,
            isAuthenticated: false,
            login: async (email, password) => {
                const { user, token } = await authApi.login(email, password);
                set({ user, token, isAuthenticated: true });
            },
            logout: () => {
                set({ user: null, token: null, isAuthenticated: false });
            }
        }),
        { name: 'auth-storage' }
    )
);
```

## 4. API调用规范

### 4.1 错误处理

```typescript
// services/ttsApi.ts
import axios from 'axios';

export const ttsApi = {
    async generate(text: string, voiceConfig: VoiceConfig) {
        try {
            const response = await axios.post('/api/tts/generate', {
                text,
                voiceConfig
            });
            return response.data;
        } catch (error) {
            if (error.response?.status === 429) {
                // 配额不足，引导升级
                throw new QuotaExceededError(error.response.data);
            }
            throw error;
        }
    }
};
```

## 5. 音频处理规范

### 5.1 Web Audio API使用

```typescript
// utils/audioUtils.ts
export class AudioProcessor {
    private audioContext: AudioContext;
    
    constructor() {
        this.audioContext = new AudioContext({
            sampleRate: 24000
        });
    }
    
    async decodeAudio(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
        return await this.audioContext.decodeAudioData(arrayBuffer);
    }
    
    async mergeAudioBuffers(buffers: AudioBuffer[]): Promise<AudioBuffer> {
        const totalLength = buffers.reduce((sum, buf) => sum + buf.length, 0);
        const offlineContext = new OfflineAudioContext(
            1, totalLength, 24000
        );
        
        let offset = 0;
        for (const buffer of buffers) {
            const source = offlineContext.createBufferSource();
            source.buffer = buffer;
            source.connect(offlineContext.destination);
            source.start(offset / 24000);
            offset += buffer.length;
        }
        
        return await offlineContext.startRendering();
    }
}
```

## 6. 路由配置

```typescript
// App.tsx
import { BrowserRouter, Routes, Route } from 'react-router-dom';

export const App: React.FC = () => {
    return (
        <BrowserRouter>
            <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/editor" element={<EditorPage />} />
                <Route path="/history" element={<HistoryPage />} />
                <Route path="/upgrade" element={<UpgradePage />} />
                <Route path="/api-docs" element={<ApiDocsPage />} />
            </Routes>
        </BrowserRouter>
    );
};
```

## 7. 性能优化

- **懒加载**: 路由级别代码分割
- **图片优化**: 使用WebP格式，懒加载
- **音频缓存**: 生成的音频URL缓存到IndexedDB
- **模型懒加载**: Kokoro模型按需加载，显示进度条

---

*本文件为前端应用约定，继承项目根目录 CLAUDE.md 的所有规范。*
