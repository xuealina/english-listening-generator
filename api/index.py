#!/usr/bin/env python3
"""
TTS 后端服务 - 使用 Edge TTS 生成 16kHz 标准音质音频
适配 Vercel Serverless 环境
"""

import asyncio
import json
import os
import sys
import tempfile
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from http.server import BaseHTTPRequestHandler

# Vercel Python runtime requires a class named 'handler'
class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path
        
        # API 路由
        if path == '/api/health':
            self._send_json({
                'success': True,
                'message': 'TTS 服务运行正常',
                'timestamp': datetime.now().isoformat()
            })
        elif path == '/api/voices':
            self._handle_get_voices()
        elif path.startswith('/api/'):
            self._send_json({'error': 'API endpoint not found'}, 404)
        else:
            # 返回前端页面
            self._send_html()
    
    def do_POST(self):
        path = self.path
        
        if path == '/api/tts':
            self._handle_tts()
        elif path == '/api/tts/batch':
            self._handle_batch_tts()
        else:
            self._send_json({'error': 'Not found'}, 404)
    
    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()
    
    def _send_json(self, data, status=200):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())
    
    def _send_html(self, status=200):
        html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>英语听力材料音频生成器</title>
    <style>
        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            min-height: 100vh;
            display: flex;
            justify-content: center;
            align-items: center;
            margin: 0;
            color: white;
        }
        .container {
            text-align: center;
            padding: 40px;
        }
        h1 { font-size: 2.5rem; margin-bottom: 20px; }
        p { font-size: 1.2rem; opacity: 0.9; }
        .status { 
            margin-top: 30px; 
            padding: 20px; 
            background: rgba(255,255,255,0.2); 
            border-radius: 10px;
        }
    </style>
</head>
<body>
    <div class="container">
        <h1>英语听力材料音频生成器</h1>
        <p>服务正在运行...</p>
        <div class="status">
            <p>API 状态: <a href="/api/health" style="color: #fff;">/api/health</a></p>
            <p>音色列表: <a href="/api/voices" style="color: #fff;">/api/voices</a></p>
        </div>
    </div>
</body>
</html>"""
        self.send_response(status)
        self.send_header('Content-Type', 'text/html')
        self.end_headers()
        self.wfile.write(html.encode())
    
    def _handle_get_voices(self):
        try:
            from edge_tts import VoicesManager
            
            async def fetch_voices():
                voices_manager = await VoicesManager.create()
                voices = voices_manager.voices
                
                result = {
                    'chinese': [],
                    'english_male': [],
                    'english_female': [],
                }
                
                for voice in voices:
                    locale = voice.get('Locale', '')
                    gender = voice.get('Gender', '')
                    name = voice.get('ShortName', '')
                    
                    if locale.startswith('zh'):
                        result['chinese'].append({
                            'name': name,
                            'gender': gender,
                            'locale': locale,
                            'display_name': voice.get('FriendlyName', name)
                        })
                    elif locale.startswith('en'):
                        voice_info = {
                            'name': name,
                            'gender': gender,
                            'locale': locale,
                            'display_name': voice.get('FriendlyName', name)
                        }
                        if gender == 'Male':
                            result['english_male'].append(voice_info)
                        else:
                            result['english_female'].append(voice_info)
                
                return result
            
            voices = asyncio.run(fetch_voices())
            self._send_json({'success': True, 'data': voices})
        except Exception as e:
            self._send_json({'success': False, 'error': str(e)}, 500)
    
    def _handle_tts(self):
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length)
            data = json.loads(body.decode())
            
            if 'text' not in data:
                self._send_json({'success': False, 'error': '缺少 text 参数'}, 400)
                return
            
            import edge_tts
            
            text = data['text']
            voice = data.get('voice', 'en-US-JennyNeural')
            rate = data.get('rate', '+0%')
            pitch = data.get('pitch', '+0Hz')
            
            async def generate():
                file_id = str(uuid.uuid4())
                AUDIO_DIR = Path(tempfile.gettempdir()) / "tts_audio"
                AUDIO_DIR.mkdir(exist_ok=True)
                output_file = AUDIO_DIR / f"{file_id}.mp3"
                
                communicate = edge_tts.Communicate(
                    text=text,
                    voice=voice,
                    rate=rate,
                    pitch=pitch
                )
                await communicate.save(str(output_file))
                
                with open(output_file, 'rb') as f:
                    audio_data = f.read()
                output_file.unlink(missing_ok=True)
                return audio_data
            
            audio_data = asyncio.run(generate())
            
            self.send_response(200)
            self.send_header('Content-Type', 'audio/mpeg')
            self.send_header('Content-Disposition', f'attachment; filename=tts_{datetime.now().strftime("%Y%m%d_%H%M%S")}.mp3')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.end_headers()
            self.wfile.write(audio_data)
            
        except Exception as e:
            self._send_json({'success': False, 'error': str(e)}, 500)
    
    def _handle_batch_tts(self):
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(content_length)
            data = json.loads(body.decode())
            
            if 'segments' not in data:
                self._send_json({'success': False, 'error': '缺少 segments 参数'}, 400)
                return
            
            import edge_tts
            
            segments = data['segments']
            full_text = ''
            for seg in segments:
                if seg.get('type') == 'pause':
                    full_text += ' ... '
                elif seg.get('text'):
                    full_text += seg['text'] + ' '
            
            voice = data.get('voice', 'en-US-JennyNeural')
            rate = data.get('rate', '+0%')
            
            async def generate():
                file_id = str(uuid.uuid4())
                AUDIO_DIR = Path(tempfile.gettempdir()) / "tts_audio"
                AUDIO_DIR.mkdir(exist_ok=True)
                output_file = AUDIO_DIR / f"{file_id}.mp3"
                
                communicate = edge_tts.Communicate(
                    text=full_text.strip(),
                    voice=voice,
                    rate=rate
                )
                await communicate.save(str(output_file))
                
                with open(output_file, 'rb') as f:
                    audio_data = f.read()
                output_file.unlink(missing_ok=True)
                return audio_data
            
            audio_data = asyncio.run(generate())
            
            self.send_response(200)
            self.send_header('Content-Type', 'audio/mpeg')
            self.send_header('Content-Disposition', f'attachment; filename=tts_batch_{datetime.now().strftime("%Y%m%d_%H%M%S")}.mp3')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.end_headers()
            self.wfile.write(audio_data)
            
        except Exception as e:
            self._send_json({'success': False, 'error': str(e)}, 500)


# 为了兼容本地开发，也导出app
class AppWrapper:
    def __call__(self, environ, start_response):
        from wsgiref.util import setup_testing_defaults
        from io import BytesIO
        
        setup_testing_defaults(environ)
        
        # 创建请求处理器
        class MockRequest:
            def __init__(self, environ):
                self.environ = environ
                self.path = environ.get('PATH_INFO', '/')
                self.method = environ.get('REQUEST_METHOD', 'GET')
        
        # 简单的WSGI响应
        status = '200 OK'
        headers = [('Content-Type', 'text/html')]
        start_response(status, headers)
        
        html = b"""<!DOCTYPE html>
<html>
<head><title>TTS Service</title></head>
<body><h1>TTS Service Running</h1></body>
</html>"""
        return [html]

app = AppWrapper()
