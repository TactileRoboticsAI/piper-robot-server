import asyncio
import json
import logging
import os
import pickle
import threading
import time
from pathlib import Path

import cv2
import numpy as np
from dotenv import load_dotenv
from livekit import rtc

from camera_streaming.auth import generate_token

# Load environment variables from the project root
load_dotenv()

LIVEKIT_URL = os.getenv("LIVEKIT_URL")

WIDTH = 640
HEIGHT = 480
# Default camera index. This can be overridden by setting the CAMERA_INDEX environment variable.
DEFAULT_CAM_INDEX = int(os.getenv("CAMERA_INDEX", 6))


class VideoStreamer:
    def __init__(
        self,
        cam_indices: dict[str, int],
        calibration_file: str,
        cap_backend: int = cv2.CAP_V4L2,
        cam_name="robot0-birds-eye",
    ):
        self.logger = logging.getLogger(__name__)

        self.cam_index_left = cam_indices["left"]
        self.cam_index_right = cam_indices["right"]
        self.cap_backend = cap_backend
        self.calibration_file = calibration_file

        # Load calibration data
        self.load_calibration_data()

        # Video source - use calibrated frame dimensions
        self.source = rtc.VideoSource(self.frame_width * 2, self.frame_height)  # Side-by-side
        self.track = rtc.LocalVideoTrack.create_video_track(cam_name, self.source)

        # Track publish options
        self.options = rtc.TrackPublishOptions(
            source=rtc.TrackSource.SOURCE_CAMERA,
            simulcast=False,
            video_encoding=rtc.VideoEncoding(
                max_framerate=30,
                max_bitrate=3_000_000,
            ),
            video_codec=rtc.VideoCodec.H264,
        )

        # Initialize cameras with calibrated dimensions
        self.setup_cameras()

        self.is_running = False
        self.frame_thread = None

    def load_calibration_data(self):
        """Load calibration data from file."""
        self.logger.info(f"Loading calibration data from {self.calibration_file}...")

        try:
            if self.calibration_file.endswith(".pkl"):
                with open(self.calibration_file, "rb") as f:
                    calib_data = pickle.load(f)
            elif self.calibration_file.endswith(".json"):
                with open(self.calibration_file, "r") as f:
                    json_data = json.load(f)
                # Convert lists back to numpy arrays
                calib_data = {}
                for key, value in json_data.items():
                    if isinstance(value, list) and key not in ["checkerboard_size"]:
                        calib_data[key] = np.array(value)
                    else:
                        calib_data[key] = value
            else:
                raise ValueError("Calibration file must be .pkl or .json")

            # Extract calibration parameters
            self.camera_matrix_left = calib_data["camera_matrix_left"]
            self.dist_coeffs_left = calib_data["dist_coeffs_left"]
            self.camera_matrix_right = calib_data["camera_matrix_right"]
            self.dist_coeffs_right = calib_data["dist_coeffs_right"]

            self.rotation_matrix = calib_data["rotation_matrix"]
            self.translation_vector = calib_data["translation_vector"]

            self.rect_left = calib_data["rect_left"]
            self.rect_right = calib_data["rect_right"]
            self.proj_left_scaled = calib_data["proj_left_scaled"]
            self.proj_right_scaled = calib_data["proj_right_scaled"]
            self.Q = calib_data["Q"]

            # These are the key rectification maps for fast processing
            self.map_left = calib_data["map_left"]
            self.map_right = calib_data["map_right"]

            self.frame_width = calib_data["frame_width"]
            self.frame_height = calib_data["frame_height"]
            self.physical_baseline_mm = calib_data["physical_baseline_mm"]
            self.target_ipd_mm = calib_data["target_ipd_mm"]
            self.baseline_scale_factor = calib_data["baseline_scale_factor"]

            self.logger.info("✓ Calibration data loaded successfully")
            self.logger.info(f"  Frame size: {self.frame_width}x{self.frame_height}")
            self.logger.info(f"  Baseline scaling: {self.physical_baseline_mm}mm → {self.target_ipd_mm}mm")

        except Exception as e:
            self.logger.error(f"Error loading calibration data: {e}")
            raise RuntimeError(f"Failed to load calibration data: {e}")

    def setup_cameras(self):
        """Initialize cameras with calibrated parameters."""
        # Left camera capture
        self.cap_left = cv2.VideoCapture(index=self.cam_index_left, apiPreference=self.cap_backend)
        self.cap_left.set(cv2.CAP_PROP_FRAME_WIDTH, self.frame_width)
        self.cap_left.set(cv2.CAP_PROP_FRAME_HEIGHT, self.frame_height)
        self.cap_left.set(cv2.CAP_PROP_FPS, 30)
        self.cap_left.set(cv2.CAP_PROP_BUFFERSIZE, 1)  # reduce buffering to 1 frame

        if not self.cap_left.isOpened():
            raise RuntimeError(f"Failed to open left camera at index {self.cam_index_left}")

        # Right camera capture
        self.cap_right = cv2.VideoCapture(index=self.cam_index_right, apiPreference=self.cap_backend)
        self.cap_right.set(cv2.CAP_PROP_FRAME_WIDTH, self.frame_width)
        self.cap_right.set(cv2.CAP_PROP_FRAME_HEIGHT, self.frame_height)
        self.cap_right.set(cv2.CAP_PROP_FPS, 30)
        self.cap_right.set(cv2.CAP_PROP_BUFFERSIZE, 1)  # reduce buffering to 1 frame

        if not self.cap_right.isOpened():
            raise RuntimeError(f"Failed to open right camera at index {self.cam_index_right}")

        self.logger.info(f"Cameras initialized at {self.frame_width}x{self.frame_height}")

    def rectify_frames(self, frame_left, frame_right):
        """Apply calibration rectification to stereo frames."""
        # Apply rectification mapping using precomputed maps
        rect_left = cv2.remap(frame_left, self.map_left[0], self.map_left[1], cv2.INTER_LINEAR)
        rect_right = cv2.remap(frame_right, self.map_right[0], self.map_right[1], cv2.INTER_LINEAR)

        return rect_left, rect_right

    def start_camera_loop(self):
        self.is_running = True
        self.cap_thread = threading.Thread(target=self._camera_loop)
        self.cap_thread.daemon = True
        self.cap_thread.start()
        self.logger.info(
            f"Started calibrated camera capture loop for cameras {self.cam_index_left} and {self.cam_index_right}"
        )

    def stop_camera_loop(self):
        self.is_running = False
        if self.cap_thread:
            self.cap_thread.join(timeout=2)
            if self.cap_thread.is_alive():
                self.logger.warning("Camera thread did not shut down cleanly")
        self.cap_left.release()
        self.cap_right.release()
        self.logger.info("Stopped calibrated camera stream")

    def _camera_loop(self):
        """Continuous loop to capture, rectify, and stream camera frames."""
        while self.is_running:
            ret_left, frame_left = self.cap_left.read()
            ret_right, frame_right = self.cap_right.read()

            if not ret_left or not ret_right:
                self.logger.warning("Can't receive frame (stream end?). Retrying...")
                time.sleep(0.1)
                continue

            try:
                # Apply calibration rectification (this is the key step!)
                rect_left, rect_right = self.rectify_frames(frame_left, frame_right)

                # Convert BGR to RGB
                frame_rgb_left = cv2.cvtColor(rect_left, cv2.COLOR_BGR2RGB)
                frame_rgb_right = cv2.cvtColor(rect_right, cv2.COLOR_BGR2RGB)

                # Ensure frames are correct size (should already be from calibration)
                if frame_rgb_left.shape[:2] != (self.frame_height, self.frame_width):
                    frame_rgb_left = cv2.resize(frame_rgb_left, (self.frame_width, self.frame_height))
                if frame_rgb_right.shape[:2] != (self.frame_height, self.frame_width):
                    frame_rgb_right = cv2.resize(frame_rgb_right, (self.frame_width, self.frame_height))

                # Concatenate rectified left and right frames width-wise
                concat_frame = cv2.hconcat([frame_rgb_left, frame_rgb_right])

                # Push concatenated frame to livekit track
                frame_bytes = concat_frame.tobytes()
                video_frame = rtc.VideoFrame(
                    self.frame_width * 2,
                    self.frame_height,
                    rtc.VideoBufferType.RGB24,
                    frame_bytes,
                )
                self.source.capture_frame(video_frame)

            except Exception as e:
                self.logger.error(f"Error processing frame: {e}")
                continue

    async def publish_track(self, room: rtc.Room):
        """Publish the video track to livekit room"""
        await room.local_participant.publish_track(self.track, self.options)
        self.logger.info(f"Published calibrated video track to room {room.name}")


async def main(participant_name: str, cam_indices: dict[str, int], room_name: str):
    logger = logging.getLogger(__name__)
    logger.info("=== STARTING CALIBRATED CAMERA VIDEO STREAMER ===")

    # Check environment variables
    if not LIVEKIT_URL:
        logger.error("LIVEKIT_URL environment variables must be set")
        return

    # Use your successful calibration file
    calibration_file = "/home/alex/git/piper_grip/camera_streaming/stereo_calibration_vr_SUCCESS_20250803_043704.pkl"

    if not Path(calibration_file).exists():
        logger.error(f"Calibration file not found: {calibration_file}")
        return

    room = rtc.Room()
    lk_token = generate_token(room_name, participant_identity=participant_name)

    @room.on("participant_connected")
    def on_participant_connected(participant: rtc.RemoteParticipant):
        logger.info(f"Participant connected {participant.sid}, {participant.identity}")

    @room.on("track_subscribed")
    def on_track_subscribed(
        track: rtc.Track,
        publication: rtc.RemoteTrackPublication,
        participant: rtc.RemoteParticipant,
    ):
        logger.info("track subscribed: %s", publication.sid)

    # Use the calibrated streamer
    streamer = VideoStreamer(cam_indices=cam_indices, calibration_file=calibration_file)
    streamer.start_camera_loop()

    try:
        await room.connect(LIVEKIT_URL, lk_token)
        await streamer.publish_track(room)

        # keep running
        while True:
            await asyncio.sleep(1)
    except KeyboardInterrupt:
        logger.info("KeyboardInterrupt, shutting down")
    finally:
        streamer.stop_camera_loop()
        await room.disconnect()


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Calibrated Stereo Camera Streamer")
    parser.add_argument("--participant", default="calibrated-streamer", help="Participant name")
    parser.add_argument("--room", default="vr_stereo_room", help="Room name")
    parser.add_argument("--left-cam", type=int, default=4, help="Left camera index")
    parser.add_argument("--right-cam", type=int, default=6, help="Right camera index")

    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO)

    cam_indices = {"left": args.left_cam, "right": args.right_cam}

    asyncio.run(main(args.participant, cam_indices, args.room))
