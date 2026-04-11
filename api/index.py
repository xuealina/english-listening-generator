#!/usr/bin/env python3
"""
TTS 后端服务 - 使用 Edge TTS 生成 16kHz 标准音质音频
适配 Vercel Serverless 环境
"""

import asyncio
import json
import os
import tempfile
import uuid
from datetime import datetime, timedelta
from pathlib import Path

import edge_tts
from edge_tts import VoicesManager
from flask import Flask, request, jsonify, send_file, make_response
from flask_cors import CORS

app = Flask(__name__)
CORS(app, resources={
    r"/api/*": {
        "origins": ["*"],
        "methods": ["GET", "POST", "OPTIONS"],
        "allow_headers": ["Content-Type"]
    }
})

# 音频文件临时存储目录
AUDIO_DIR = Path(tempfile.gettempdir()) / "tts_audio"
AUDIO_DIR.mkdir(exist_ok=True)

# 音频文件过期时间（分钟）
AUDIO_EXPIRE_MINUTES = 30

# 音色映射
VOICE_MAPPING = {
    # 中文音色
    'zh-CN-XiaoxiaoNeural': 'zh-CN-XiaoxiaoNeural',  # 晓晓 女声
    'zh-CN-XiaoyiNeural': 'zh-CN-XiaoyiNeural',      # 晓伊 女声
    'zh-CN-YunjianNeural': 'zh-CN-YunjianNeural',    # 云健 男声
    'zh-CN-YunxiNeural': 'zh-CN-YunxiNeural',        # 云希 男声
    'zh-CN-YunxiaNeural': 'zh-CN-YunxiaNeural',      # 云夏 男声
    'zh-CN-YunyangNeural': 'zh-CN-YunyangNeural',    # 云扬 男声
    'zh-CN-liaoning-XiaobeiNeural': 'zh-CN-liaoning-XiaobeiNeural',  # 晓北 东北口音
    'zh-CN-shaanxi-XiaoniNeural': 'zh-CN-shaanxi-XiaoniNeural',      # 晓妮 陕西口音
    
    # 英文音色 - 美式
    'en-US-AriaNeural': 'en-US-AriaNeural',          # Aria 女声
    'en-US-AnaNeural': 'en-US-AnaNeural',            # Ana 女声 (儿童)
    'en-US-ChristopherNeural': 'en-US-ChristopherNeural',  # Christopher 男声
    'en-US-EricNeural': 'en-US-EricNeural',          # Eric 男声
    'en-US-GuyNeural': 'en-US-GuyNeural',            # Guy 男声
    'en-US-JennyNeural': 'en-US-JennyNeural',        # Jenny 女声
    'en-US-MichelleNeural': 'en-US-MichelleNeural',  # Michelle 女声
    'en-US-RogerNeural': 'en-US-RogerNeural',        # Roger 男声
    'en-US-SteffanNeural': 'en-US-SteffanNeural',    # Steffan 男声
    
    # 英文音色 - 英式
    'en-GB-LibbyNeural': 'en-GB-LibbyNeural',        # Libby 女声
    'en-GB-MaisieNeural': 'en-GB-MaisieNeural',      # Maisie 女声 (儿童)
    'en-GB-RyanNeural': 'en-GB-RyanNeural',          # Ryan 男声
    'en-GB-SoniaNeural': 'en-GB-SoniaNeural',        # Sonia 女声
    'en-GB-ThomasNeural': 'en-GB-ThomasNeural',      # Thomas 男声
}

# 默认音色
DEFAULT_VOICES = {
    'chinese': 'zh-CN-XiaoxiaoNeural',
    'english_male': 'en-US-ChristopherNeural',
    'english_female': 'en-US-JennyNeural',
}


async def get_available_voices():
    """获取所有可用的音色"""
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


async def generate_audio(text, voice, rate='+0%', pitch='+0Hz'):
    """
    生成音频文件
    
    Args:
        text: 要合成的文本
        voice: 音色名称
        rate: 语速（如 '+0%', '-50%', '+50%'）
        pitch: 音调（如 '+0Hz', '-50Hz', '+50Hz'）
    
    Returns:
        音频文件路径
    """
    # 生成唯一文件名
    file_id = str(uuid.uuid4())
    output_file = AUDIO_DIR / f"{file_id}.mp3"
    
    # 创建 TTS 通信对象
    communicate = edge_tts.Communicate(
        text=text,
        voice=voice,
        rate=rate,
        pitch=pitch
    )
    
    # 生成音频
    await communicate.save(str(output_file))
    
    return output_file


def cleanup_old_files():
    """清理过期的音频文件"""
    try:
        expire_time = datetime.now() - timedelta(minutes=AUDIO_EXPIRE_MINUTES)
        for file_path in AUDIO_DIR.glob('*.mp3'):
            if datetime.fromtimestamp(file_path.stat().st_mtime) < expire_time:
                file_path.unlink()
    except Exception as e:
        print(f"清理文件失败: {e}")


@app.route('/api/voices', methods=['GET'])
def get_voices():
    """获取可用音色列表"""
    try:
        voices = asyncio.run(get_available_voices())
        return jsonify({
            'success': True,
            'data': voices
        })
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500


@app.route('/api/tts', methods=['POST'])
def text_to_speech():
    """文本转语音接口"""
    try:
        data = request.get_json()
        
        if not data or 'text' not in data:
            return jsonify({
                'success': False,
                'error': '缺少 text 参数'
            }), 400
        
        text = data['text']
        voice = data.get('voice', DEFAULT_VOICES['english_female'])
        rate = data.get('rate', '+0%')
        pitch = data.get('pitch', '+0Hz')
        
        # 清理旧文件
        cleanup_old_files()
        
        # 生成音频
        audio_file = asyncio.run(generate_audio(text, voice, rate, pitch))
        
        # 读取音频文件内容
        with open(audio_file, 'rb') as f:
            audio_data = f.read()
        
        # 删除临时文件
        audio_file.unlink(missing_ok=True)
        
        # 返回音频数据
        response = make_response(audio_data)
        response.headers['Content-Type'] = 'audio/mpeg'
        response.headers['Content-Disposition'] = f'attachment; filename=tts_{datetime.now().strftime("%Y%m%d_%H%M%S")}.mp3'
        response.headers['Access-Control-Allow-Origin'] = '*'
        
        return response
        
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500


@app.route('/api/tts/batch', methods=['POST'])
def batch_text_to_speech():
    """批量文本转语音接口（支持多个段落）"""
    try:
        data = request.get_json()
        
        if not data or 'segments' not in data:
            return jsonify({
                'success': False,
                'error': '缺少 segments 参数'
            }), 400
        
        segments = data['segments']
        
        # 构建完整文本
        full_text = ''
        for seg in segments:
            if seg.get('type') == 'pause':
                # 添加停顿标记（使用特殊字符或空格）
                full_text += ' ... '
            elif seg.get('text'):
                full_text += seg['text'] + ' '
        
        # 获取音色设置
        voice = data.get('voice', DEFAULT_VOICES['english_female'])
        rate = data.get('rate', '+0%')
        
        # 清理旧文件
        cleanup_old_files()
        
        # 生成音频
        audio_file = asyncio.run(generate_audio(full_text.strip(), voice, rate))
        
        # 读取音频文件内容
        with open(audio_file, 'rb') as f:
            audio_data = f.read()
        
        # 删除临时文件
        audio_file.unlink(missing_ok=True)
        
        # 返回音频数据
        response = make_response(audio_data)
        response.headers['Content-Type'] = 'audio/mpeg'
        response.headers['Content-Disposition'] = f'attachment; filename=tts_batch_{datetime.now().strftime("%Y%m%d_%H%M%S")}.mp3'
        response.headers['Access-Control-Allow-Origin'] = '*'
        
        return response
        
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500


@app.route('/api/health', methods=['GET'])
def health_check():
    """健康检查接口"""
    return jsonify({
        'success': True,
        'message': 'TTS 服务运行正常',
        'timestamp': datetime.now().isoformat()
    })


# Vercel Serverless 入口点
# 使用 app 作为 WSGI 应用入口
