#!/usr/bin/env python3
"""
Debug script to isolate LiveKit connection issues.
Tests both canPublish=True and canPublish=False connections.
"""

import asyncio
import logging
import os
import sys
from dotenv import load_dotenv
from livekit import rtc

# Add telegrip to path
sys.path.insert(0, '.')
from telegrip.livekit_auth import generate_token

# Load environment
load_dotenv()

# Configure logging
logging.basicConfig(
    level=logging.DEBUG,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    datefmt="%H:%M:%S"
)

logger = logging.getLogger(__name__)

LIVEKIT_URL = os.getenv("LIVEKIT_URL")
ROOM_NAME = "robot-vr-teleop-room"

async def test_connection(participant_name: str, can_publish: bool, timeout: float = 15.0):
    """Test LiveKit connection with given parameters."""
    logger.info(f"🧪 Testing connection: {participant_name} (canPublish={can_publish})")
    
    if not LIVEKIT_URL:
        logger.error("❌ LIVEKIT_URL not set")
        return False
    
    # Generate token
    try:
        token = generate_token(
            room_name=ROOM_NAME,
            participant_identity=participant_name,
            canPublish=can_publish
        )
        logger.info(f"✅ Token generated (length: {len(token)})")
    except Exception as e:
        logger.error(f"❌ Token generation failed: {e}")
        return False
    
    # Create room and attempt connection
    room = rtc.Room()
    
    # Add event handlers
    @room.on("connected")
    def on_connected():
        logger.info(f"✅ {participant_name}: Connected event fired")

    @room.on("disconnected")
    def on_disconnected(reason):
        logger.warning(f"❌ {participant_name}: Disconnected - {reason}")

    @room.on("connection_state_changed")
    def on_connection_state_changed(state):
        logger.info(f"🔄 {participant_name}: Connection state - {state}")

    try:
        logger.info(f"🔌 {participant_name}: Connecting to {LIVEKIT_URL}")
        start_time = asyncio.get_event_loop().time()
        
        # Test with timeout
        await asyncio.wait_for(room.connect(LIVEKIT_URL, token), timeout=timeout)
        
        connection_time = asyncio.get_event_loop().time() - start_time
        logger.info(f"✅ {participant_name}: Connected successfully in {connection_time:.2f}s")
        
        # Log room state
        logger.info(f"📊 {participant_name}: Room SID: {room.sid}")
        logger.info(f"📊 {participant_name}: Local participant SID: {room.local_participant.sid}")
        
        # Keep connection alive briefly
        await asyncio.sleep(2)
        
        return True
        
    except asyncio.TimeoutError:
        logger.error(f"⏰ {participant_name}: Connection timeout after {timeout}s")
        return False
    except Exception as e:
        logger.error(f"💥 {participant_name}: Connection failed - {e}")
        logger.error(f"🔍 Exception type: {type(e).__name__}")
        return False
    finally:
        try:
            await room.disconnect()
            logger.info(f"🔌 {participant_name}: Disconnected")
        except Exception as e:
            logger.warning(f"⚠️  {participant_name}: Error during disconnect - {e}")

async def main():
    """Run connection tests."""
    logger.info("🚀 Starting LiveKit connection debug tests")
    logger.info(f"🌐 LiveKit URL: {LIVEKIT_URL}")
    logger.info(f"🏠 Room: {ROOM_NAME}")
    
    # Test 1: VR Controller connection (canPublish=False) - This should work
    logger.info("\n" + "="*60)
    logger.info("TEST 1: VR Controller Connection (canPublish=False)")
    logger.info("="*60)
    
    vr_success = await test_connection("debug-vr-controller", can_publish=False, timeout=15.0)
    
    # Small delay between tests
    await asyncio.sleep(1)
    
    # Test 2: Camera Streamer connection (canPublish=True) - This should fail
    logger.info("\n" + "="*60)
    logger.info("TEST 2: Camera Streamer Connection (canPublish=True)")
    logger.info("="*60)
    
    camera_success = await test_connection("debug-camera-streamer", can_publish=True, timeout=15.0)
    
    # Summary
    logger.info("\n" + "="*60)
    logger.info("SUMMARY")
    logger.info("="*60)
    logger.info(f"VR Controller (canPublish=False): {'✅ SUCCESS' if vr_success else '❌ FAILED'}")
    logger.info(f"Camera Streamer (canPublish=True): {'✅ SUCCESS' if camera_success else '❌ FAILED'}")
    
    if vr_success and not camera_success:
        logger.error("🔍 DIAGNOSIS: canPublish=True connections are failing")
        logger.error("🔍 This suggests a LiveKit server policy or SDK issue with publishing participants")
    elif not vr_success and not camera_success:
        logger.error("🔍 DIAGNOSIS: All connections failing - likely server/network issue")
    elif vr_success and camera_success:
        logger.info("🔍 DIAGNOSIS: Both connections work - issue might be subprocess-related")

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        logger.info("⌨️  Interrupted by user")