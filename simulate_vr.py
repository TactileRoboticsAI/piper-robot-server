import asyncio
import json
import math
import ssl
import time

import websockets


async def simulate_vr_messages():
    # Use wss:// for SSL connection
    uri = "wss://10.11.25.5:8442"  # Use wss instead of ws

    try:
        # Create SSL context for self-signed certificates
        ssl_context = ssl.create_default_context()
        ssl_context.check_hostname = False
        ssl_context.verify_mode = ssl.CERT_NONE

        async with websockets.connect(uri, ssl=ssl_context) as websocket:
            print("✅ Connected to WebSocket (SSL)")

            message_count = 0
            start_time = time.time()

            while True:
                timestamp = int(time.time() * 1000)

                # Generate realistic VR data
                t = time.time()
                message = {
                    "timestamp": timestamp,
                    "leftController": {
                        "hand": "left",
                        "position": {
                            "x": 0.2 + math.sin(t * 0.5) * 0.1,
                            "y": 0.1 + math.cos(t * 0.3) * 0.05,
                            "z": 0.3 + math.sin(t * 0.7) * 0.08,
                        },
                        "quaternion": {
                            "x": math.sin(t * 0.2) * 0.3,
                            "y": math.cos(t * 0.4) * 0.2,
                            "z": math.sin(t * 0.1) * 0.1,
                            "w": 0.9,
                        },
                        "gripActive": False,
                        "trigger": 0.0,
                    },
                    "rightController": {
                        "hand": "right",
                        "position": {
                            "x": -0.2 + math.cos(t * 0.6) * 0.1,
                            "y": 0.1 + math.sin(t * 0.4) * 0.05,
                            "z": 0.3 + math.cos(t * 0.8) * 0.08,
                        },
                        "quaternion": {
                            "x": math.cos(t * 0.3) * 0.3,
                            "y": math.sin(t * 0.5) * 0.2,
                            "z": math.cos(t * 0.2) * 0.1,
                            "w": 0.9,
                        },
                        "gripActive": False,
                        "trigger": 0.0,
                    },
                }

                await websocket.send(json.dumps(message))
                message_count += 1

                if message_count % 100 == 0:
                    elapsed = time.time() - start_time
                    freq = message_count / elapsed
                    print(f"📊 Sent {message_count} messages at {freq:.1f} Hz")

                await asyncio.sleep(0.01)  # ~100Hz

    except Exception as e:
        print(f"❌ Error: {e}")


if __name__ == "__main__":
    asyncio.run(simulate_vr_messages())
