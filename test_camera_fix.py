#!/usr/bin/env python3
"""
Test script to verify the camera streamer fix works in main process.
"""

import asyncio
import logging
import sys
from dotenv import load_dotenv

# Add telegrip to path
sys.path.insert(0, '.')
from camera_streaming.camera_streamer import CameraStreamer

# Load environment
load_dotenv()

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    datefmt="%H:%M:%S"
)

logger = logging.getLogger(__name__)

async def test_camera_streamer():
    """Test the camera streamer with the new asyncio-based approach."""
    logger.info("🧪 Testing camera streamer with asyncio (no multiprocessing)")
    
    # Use a non-existent camera index to avoid camera initialization issues during testing
    # The connection should still work even if camera fails
    camera_streamer = CameraStreamer(cam_index=999, cam_name="test-camera")
    
    try:
        logger.info("🚀 Starting camera streamer...")
        # This should now work without timeout issues
        await camera_streamer.start(
            room_name="robot-vr-teleop-room",
            participant_name="test-camera-streamer"
        )
        
        # Wait a bit to see connection logs
        logger.info("⏱️  Waiting 10 seconds to observe connection...")
        await asyncio.sleep(10)
        
    except KeyboardInterrupt:
        logger.info("⌨️  Test interrupted by user")
    except Exception as e:
        logger.error(f"❌ Test failed: {e}")
    finally:
        logger.info("🧹 Cleaning up...")
        await camera_streamer.stop()
        logger.info("✅ Test completed")

if __name__ == "__main__":
    try:
        asyncio.run(test_camera_streamer())
    except KeyboardInterrupt:
        logger.info("👋 Test stopped")