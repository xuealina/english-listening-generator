from datetime import datetime

def app(event, context):
    return {
        'statusCode': 200,
        'headers': {'Content-Type': 'application/json'},
        'body': '{"success": true, "message": "OK", "time": "' + datetime.now().isoformat() + '"}'
    }
