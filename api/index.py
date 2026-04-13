def app(event, context):
    try:
        headers = {
            'Content-Type': 'text/html',
            'Access-Control-Allow-Origin': '*',
        }
        
        html = '''<!DOCTYPE html>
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
        .container { text-align: center; padding: 40px; }
        h1 { font-size: 2.5rem; margin-bottom: 20px; }
        p { font-size: 1.2rem; opacity: 0.9; }
        .status { margin-top: 30px; padding: 20px; background: rgba(255,255,255,0.2); border-radius: 10px; }
        a { color: #fff; }
    </style>
</head>
<body>
    <div class="container">
        <h1>英语听力材料音频生成器</h1>
        <p>服务正在运行...</p>
        <div class="status">
            <p>服务状态: <span style="color:#0f0;">正常</span></p>
        </div>
    </div>
</body>
</html>'''
        
        return {
            'statusCode': 200,
            'headers': headers,
            'body': html
        }
    except Exception as e:
        return {
            'statusCode': 500,
            'headers': {'Content-Type': 'application/json'},
            'body': '{"error": "' + str(e) + '"}'
        }
