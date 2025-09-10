import asyncio
import logging
import os
import cv2

from typing import Optional
from dotenv import load_dotenv

from tactile_teleop_sdk import TactileAPI

from camera_streaming.camera_adapters.dual_camera_opencv import DualCameraOpenCV
from camera_streaming.utils import crop_stereo_edges

# Load environment variables from the project root
load_dotenv()

class CameraLoop:
    def __init__(
        self,
        camera_config: dict,
    ):
        self.logger = logging.getLogger(__name__)
        
        # Validate required environment variables
        api_key = os.getenv("TACTILE_API_KEY")
        robot_name = os.getenv("ROBOT_NAME")
        
        if not api_key:
            raise ValueError("TACTILE_API_KEY environment variable is required")
        if not robot_name:
            raise ValueError("ROBOT_NAME environment variable is required")
            
        self.api = TactileAPI(api_key=api_key, robot_name=robot_name)
        self.cam_loop_task: Optional[asyncio.Task] = None
        self.is_running = False

        if camera_config["type"] == "dual_camera_opencv":
            self.camera = DualCameraOpenCV(camera_config)
        else:
            raise ValueError(f"Unsupported camera type: {camera_config['type']}")

        # Necessary for cropping out monocular zones
        self.edge_crop_pixels = self.camera.edge_crop_pixels


    async def _camera_loop(self):
        """Continuous loop to capture, rectify, and stream camera frames."""
        try:
            # Initialize cameras in the correct async context
            self.camera.init_camera()
            await self.api.connect_camera_streamer()
            
            self.is_running = True
            # Camera loop
            while self.is_running:
                try:
                    frame_left, frame_right = await self.camera.capture_frame()
                    
                    # Check if frames are valid
                    if frame_left is None or frame_right is None:
                        self.logger.warning("Received None frames from camera, skipping...")
                        await asyncio.sleep(0.1)
                        continue
                        
                except Exception as e:
                    self.logger.error(f"Error reading from cameras: {e}")
                    await asyncio.sleep(0.1)
                    continue
                    
                try:
                    # Crop outer edges to remove monocular zones
                    cropped_left, cropped_right = crop_stereo_edges(frame_left, frame_right, self.edge_crop_pixels)
                    await self.api.send_stereo_frame(cv2.hconcat([cropped_left, cropped_right]))

                except Exception as e:
                    self.logger.error(f"Error processing frame: {e}")
                    continue
                    
        except Exception as e:
            self.logger.error(f"Fatal error in camera loop: {e}")
            raise
        finally:
            # Ensure camera resources are cleaned up
            try:
                self.camera.stop_camera()
            except Exception as e:
                self.logger.error(f"Error stopping camera during cleanup: {e}")

    async def start(self, room_name: str, participant_name: str):
        """Start the camera streamer and wait for it to complete."""
        if self.cam_loop_task and not self.cam_loop_task.done():
            self.logger.info("Camera streamer already running")
            return

        self.logger.info("Starting camera streamer...")
        self.is_running = True
        self.cam_loop_task = asyncio.create_task(self._camera_loop())
        self.logger.info("Camera streamer task started")

        # Wait for the task to complete (runs indefinitely)
        await self.cam_loop_task

    async def stop(self, timeout: float = 5.0):
        """Stop the camera streamer task."""
        if not self.cam_loop_task:
            return

        self.logger.info("Stopping camera streamer task...")

        # Signal the loop to stop gracefully
        self.is_running = False
        
        # Cancel the publisher task
        self.cam_loop_task.cancel()

        try:
            await asyncio.wait_for(self.cam_loop_task, timeout=timeout)
        except asyncio.CancelledError:
            self.logger.info("Camera streamer task cancelled")
        except asyncio.TimeoutError:
            self.logger.warning(f"Camera streamer task did not stop within {timeout}s")
        except Exception as e:
            self.logger.error(f"Error stopping camera streamer task: {e}")
        finally:
            # Ensure camera resources are cleaned up
            try:
                self.camera.stop_camera()
            except Exception as e:
                self.logger.error(f"Error stopping camera during final cleanup: {e}")

        self.cam_loop_task = None
        self.logger.info("Camera streamer stopped")
