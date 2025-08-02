import asyncio
import logging
import os
import threading
import time
from pathlib import Path

import cv2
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
    def __init__(self, cam_indices: dict[str, int], cap_backend: int = cv2.CAP_V4L2, cam_name="robot0-birds-eye"):
        self.logger = logging.getLogger(__name__)

        self.cam_index_left = cam_indices["left"]
        self.cam_index_right = cam_indices["right"]
        self.cap_backend = cap_backend

        # Video source
        self.source = rtc.VideoSource(WIDTH, HEIGHT)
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

        # Left camera capture
        self.cap_left = cv2.VideoCapture(index=self.cam_index_left, apiPreference=self.cap_backend)
        self.cap_left.set(cv2.CAP_PROP_FRAME_WIDTH, WIDTH)
        self.cap_left.set(cv2.CAP_PROP_FRAME_HEIGHT, HEIGHT)
        self.cap_left.set(cv2.CAP_PROP_FPS, 30)
        self.cap_left.set(cv2.CAP_PROP_BUFFERSIZE, 1)  # reduce buffering to 1 frame

        if not self.cap_left.isOpened():
            raise RuntimeError(f"Failed to open camera at index {self.cam_index_left}")

        # Right camera capture
        self.cap_right = cv2.VideoCapture(index=self.cam_index_right, apiPreference=self.cap_backend)
        self.cap_right.set(cv2.CAP_PROP_FRAME_WIDTH, WIDTH)
        self.cap_right.set(cv2.CAP_PROP_FRAME_HEIGHT, HEIGHT)
        self.cap_right.set(cv2.CAP_PROP_FPS, 30)
        self.cap_right.set(cv2.CAP_PROP_BUFFERSIZE, 1)  # reduce buffering to 1 frame

        if not self.cap_right.isOpened():
            raise RuntimeError(f"Failed to open camera at index {self.cam_index_right}")

        self.is_running = False
        self.frame_thread = None

        # Check if camera opened successfully

    def start_camera_loop(self):
        self.is_running = True
        self.cap_thread = threading.Thread(target=self._camera_loop)  # independently running the camera loop
        self.cap_thread.daemon = True
        self.cap_thread.start()
        self.logger.info(f"Started camera capture loop for camera {self.cam_index_left} and {self.cam_index_right}")

    def stop_camera_loop(self):
        self.is_running = False
        if self.cap_thread:
            self.cap_thread.join(timeout=2)  # Avoid hanging indefinitely
            if self.cap_thread.is_alive():
                self.logger.warning("Camera thread did not shut down cleanly")
        self.cap_left.release()
        self.cap_right.release()
        self.logger.info("Stopped Camera Stream")

    def _camera_loop(self):
        """Continuous loop to capture the camera frames and push them to the livekit track"""
        while self.is_running:
            ret_left, frame_left = self.cap_left.read()  # blocking call (synchronous)
            ret_right, frame_right = self.cap_right.read()  # blocking call (synchronous)

            if not ret_left or not ret_right:
                self.logger.warning("Can't receive frame (stream end?). Retrying...")
                time.sleep(0.1)  # Small delay before retry
                continue

            try:
                # Convert BGR to RGB and resize if needed
                frame_rgb_left = cv2.cvtColor(frame_left, cv2.COLOR_BGR2RGB)
                frame_rgb_right = cv2.cvtColor(frame_right, cv2.COLOR_BGR2RGB)
                if frame_rgb_left.shape[:2] != (HEIGHT, WIDTH):
                    frame_rgb_left = cv2.resize(frame_rgb_left, (WIDTH, HEIGHT))
                if frame_rgb_right.shape[:2] != (HEIGHT, WIDTH):
                    frame_rgb_right = cv2.resize(frame_rgb_right, (WIDTH, HEIGHT))

                # Concatenate left and right frames width-wise
                concat_frame = cv2.hconcat([frame_rgb_left, frame_rgb_right])

                # Push concatenated frame to livekit track
                frame_bytes = concat_frame.tobytes()
                video_frame = rtc.VideoFrame(WIDTH * 2, HEIGHT, rtc.VideoBufferType.RGB24, frame_bytes)
                self.source.capture_frame(video_frame)
            except Exception as e:
                self.logger.error(f"Error processing frame: {e}")
                continue

    async def publish_track(self, room: rtc.Room):
        """Publish the video track to livekit room"""
        await room.local_participant.publish_track(self.track, self.options)
        self.logger.info(f"Published video track to room {room.name}")


async def main(participant_name: str, cam_indices: dict[str, int], room_name: str):
    logger = logging.getLogger(__name__)
    logger.info("=== STARTING CAMERA VIDEO STREAMER ===")

    # Check environment variables
    if not LIVEKIT_URL:
        logger.error("LIVEKIT_URL environment variables must be set")
        return

    room = rtc.Room()

    lk_token = generate_token(room_name, participant_identity=participant_name)

    @room.on("participant_connected")
    def on_participant_connected(participant: rtc.RemoteParticipant):
        logger.info(f"Participant connected {participant.sid}, {participant.identity}")

    # track_subscribed is emitted whenever the local participant is subscribed to a new track
    @room.on("track_subscribed")
    def on_track_subscribed(
        track: rtc.Track, publication: rtc.RemoteTrackPublication, participant: rtc.RemoteParticipant
    ):
        logger.info("track subscribed: %s", publication.sid)

    streamer = VideoStreamer(cam_indices=cam_indices)
    streamer.start_camera_loop()

    try:
        await room.connect(LIVEKIT_URL, lk_token)
        await streamer.publish_track(room)

        # keep running
        while True:
            await asyncio.sleep(1)  # livekit room stay alive signal
    except KeyboardInterrupt:
        logger.info("KeyboardInterrupt, shutting down")
    finally:
        streamer.stop_camera_loop()
        await room.disconnect()
