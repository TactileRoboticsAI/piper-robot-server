import asyncio
import logging

import cv2

from piper_teleop.robot_server.camera_streaming.base_camera import BaseCamera

logger = logging.getLogger(__name__)


class StereoCam(BaseCamera):
    def __init__(self, camera_config: dict):
        # Camera index for the stereo camera
        self.cam_index = camera_config.get("cam_index", 8)  # Default to index 8
        self.cap_backend = camera_config.get("cap_backend", cv2.CAP_V4L2)
        self.cap = None

        # Frame dimensions for the full concatenated image
        self.full_frame_width = camera_config.get("frame_width", 1280)
        self.frame_height = camera_config.get("frame_height", 480)

        # Calculate individual frame width (split in half)
        self.frame_width = self.full_frame_width // 2

        # Edge cropping configuration (if needed for compatibility)
        self.edge_crop_pixels = camera_config.get("edge_crop_pixels", 0)
        self.cropped_width = self.frame_width - self.edge_crop_pixels

    def init_camera(self):
        """Initialize camera capture - called in the correct async context."""
        if self.cap is not None:
            return  # Already initialized

        # Initialize stereo camera capture
        self.cap = cv2.VideoCapture(index=self.cam_index, apiPreference=self.cap_backend)
        self.cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        self.cap.set(cv2.CAP_PROP_FRAME_WIDTH, 3200)
        self.cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 1200)
        self.cap.set(cv2.CAP_PROP_FPS, 60)
        self.cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)

        if not self.cap.isOpened():
            raise RuntimeError(f"Failed to open stereo camera at index {self.cam_index}")

        logger.info(f"Stereo camera initialized at {self.full_frame_width}x{self.frame_height}")
        logger.debug(f"Camera loop starting, cap.isOpened()={self.cap.isOpened()}")

    async def capture_frame(self):
        """Capture a frame from the stereo camera and split it into left and right."""
        loop = asyncio.get_event_loop()
        ret, frame = await loop.run_in_executor(None, self.cap.read)

        if not ret:
            logger.warning("Can't receive frame (stream end?). Retrying...")
            await asyncio.sleep(0.1)
            return None, None

        # Split the concatenated frame in the middle
        # Left half: frame[:, :self.frame_width]
        # Right half: frame[:, self.frame_width:]
        mid = frame.shape[1] // 2
        frame_left = frame[:, :mid]
        frame_right = frame[:, mid:]

        # Convert BGR to RGB
        frame_rgb_left = cv2.cvtColor(frame_left, cv2.COLOR_BGR2RGB)
        frame_rgb_right = cv2.cvtColor(frame_right, cv2.COLOR_BGR2RGB)

        # Ensure frames are correct size
        if frame_rgb_left.shape[:2] != (self.frame_height, self.frame_width):
            frame_rgb_left = cv2.resize(frame_rgb_left, (self.frame_width, self.frame_height))
        if frame_rgb_right.shape[:2] != (self.frame_height, self.frame_width):
            frame_rgb_right = cv2.resize(frame_rgb_right, (self.frame_width, self.frame_height))

        return frame_rgb_left, frame_rgb_right

    def stop_camera(self):
        """Stop and release the camera."""
        if self.cap:
            self.cap.release()
        logger.info("Stopped Stereo Camera Stream")
