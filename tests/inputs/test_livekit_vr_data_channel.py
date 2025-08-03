import os
import asyncio
import pytest
import json
from telegrip.livekit_auth import generate_token, LIVEKIT_URL
from livekit import rtc

ROOM_NAME = os.getenv("LIVEKIT_TEST_ROOM", "robot-vr-teleop-room")
SENDER_ID = "test-sim-sender"
RECEIVER_ID = "test-sim-receiver"

@pytest.mark.asyncio
async def test_livekit_vr_data_channel():
    assert LIVEKIT_URL, "LIVEKIT_URL must be set in environment"
    
    # Shared state for assertion
    received = asyncio.Event()
    received_data = {}

    async def receiver():
        token = generate_token(room_name=ROOM_NAME, participant_identity=RECEIVER_ID)
        room = rtc.Room()

        @room.on("data_received")
        def on_data_received(packet: rtc.DataPacket):
            try:
                payload = json.loads(packet.data.decode("utf-8"))
                received_data["payload"] = payload
                received.set()
            except Exception as e:
                pytest.fail(f"Receiver failed to decode packet: {e}")

        await room.connect(LIVEKIT_URL, token)
        try:
            await asyncio.wait_for(received.wait(), timeout=10)
        finally:
            await room.disconnect()

    async def sender():
        token = generate_token(room_name=ROOM_NAME, participant_identity=SENDER_ID)
        room = rtc.Room()
        await room.connect(LIVEKIT_URL, token)
        await asyncio.sleep(1)  # ensure receiver is ready
        test_packet = {
            "timestamp": 1234567890,
            "leftController": {
                "hand": "left",
                "position": {"x": 1.0, "y": 2.0, "z": 3.0},
                "rotation": {"x": 10, "y": 20, "z": 30},
                "quaternion": {"x": 0, "y": 0, "z": 0, "w": 1},
                "gripActive": True,
                "trigger": 1,
                "xButtonDown": False
            },
            "rightController": {
                "hand": "right",
                "position": {"x": 4.0, "y": 5.0, "z": 6.0},
                "rotation": {"x": 40, "y": 50, "z": 60},
                "quaternion": {"x": 0, "y": 0, "z": 0, "w": 1},
                "gripActive": False,
                "trigger": 0,
                "aButtonDown": True
            }
        }
        encoded = json.dumps(test_packet).encode("utf-8")
        await room.local_participant.publish_data(
            encoded, reliable=True, destination_identities=[RECEIVER_ID]
        )
        await asyncio.sleep(1)
        await room.disconnect()

    await asyncio.gather(receiver(), sender())

    # Assert the received packet matches what was sent
    payload = received_data["payload"]
    assert payload["timestamp"] == 1234567890
    assert payload["leftController"]["hand"] == "left"
    assert payload["rightController"]["hand"] == "right"