"""
Arm State Publisher for sending robot arm state observations to VR via LiveKit.
"""

import asyncio
import json
import logging
import os
import time
from typing import Dict, Optional

import numpy as np
from livekit import rtc

from tactile_teleop.config import TelegripConfig
from tactile_teleop.livekit_auth import generate_token
from tactile_teleop.robot_server.control_loop import ArmState

logger = logging.getLogger(__name__)

LIVEKIT_URL = os.getenv("LIVEKIT_URL")


class ArmStatePublisher:
    """Publisher for sending arm state observations to VR via LiveKit."""

    def __init__(self, config: TelegripConfig):
        self.logger = logging.getLogger(__name__)
        self.config = config
        self.room: Optional[rtc.Room] = None
        self.connected = False

        # Publishing rate control
        self.last_publish_time = 0.0
        self.publish_rate_hz = 30.0  # 30 Hz publishing rate
        self.publish_interval = 1.0 / self.publish_rate_hz

    async def start(self, room_name: str, participant_name: str):
        """Connect to LiveKit room for publishing arm state data."""
        self.logger.info("Connecting to LiveKit room for arm state publishing")

        # Check environment variables
        if not LIVEKIT_URL:
            self.logger.error("LIVEKIT_URL environment variable must be set")
            return

        try:
            lk_token = generate_token(
                room_name=room_name,
                participant_identity=participant_name,
                canPublish=True,  # Need publish permissions to send data
            )
            self.logger.info(f"(ArmStatePublisher) Token generated successfully. Length: {len(lk_token)}")
            self.logger.debug(f"(ArmStatePublisher) Token preview: {lk_token[:50]}...")
        except Exception as e:
            self.logger.error(f"Failed to generate token: {e}", exc_info=True)
            return

        self.room = rtc.Room()

        # Event handlers
        @self.room.on("connected")
        def on_connected():
            self.logger.info("(ArmStatePublisher) ✅ Connected to LiveKit room")
            self.connected = True

        @self.room.on("disconnected")
        def on_disconnected(reason):
            self.logger.warning(f"(ArmStatePublisher) ❌ Room disconnected: {reason}")
            self.connected = False

        @self.room.on("participant_connected")
        def on_participant_connected(participant: rtc.RemoteParticipant):
            self.logger.info(f"(ArmStatePublisher) 👤 Participant connected {participant.sid}, {participant.identity}")
            if participant.identity == self.config.vr_viewer_participant:
                self.logger.info("🥽 VR Viewer participant connected - ready to send arm state data!")

        try:
            # Connect to LiveKit room
            self.logger.info(f"(ArmStatePublisher) 🔌 Connecting to LiveKit, URL: {LIVEKIT_URL}")
            await self.room.connect(LIVEKIT_URL, lk_token)
            self.logger.info(f"(ArmStatePublisher) ✅ Connected to LiveKit room {room_name} as {participant_name}")

        except Exception as e:
            self.logger.error(f"Failed to connect to LiveKit: {e}")
            raise

    async def publish_arm_state(self, left_arm: ArmState, right_arm: ArmState):
        """Publish current arm state to VR via LiveKit data channel."""
        if not self.room.connection_state == rtc.ConnectionState.CONN_CONNECTED:
            return

        # Rate limiting
        current_time = time.perf_counter()
        if current_time - self.last_publish_time < self.publish_interval:
            return

        try:
            # Create arm state observation dictionary
            arm_state_data = self._create_arm_state_dict(left_arm, right_arm)

            # Serialize to JSON
            json_data = json.dumps(arm_state_data)
            encoded_data = json_data.encode("utf-8")

            # Send to VR viewer participant
            await self.room.local_participant.publish_data(
                encoded_data,
                reliable=True,
                destination_identities=[self.config.vr_viewer_participant],
                topic="arm-state-observations",
            )

            self.last_publish_time = current_time
            self.logger.debug(f"📤 Published arm state data: {len(json_data)} bytes")

        except Exception as e:
            self.logger.error(f"Failed to publish arm state data: {e}", exc_info=True)

    def _create_arm_state_dict(self, left_arm: ArmState, right_arm: ArmState) -> Dict:
        """Create a dictionary representation of current arm states."""
        return {
            "timestamp": time.time(),
            "left_arm": {
                "arm_name": left_arm.arm_name,
                "target_transform": self._transform_to_dict(left_arm.target_transform),
                "origin_transform": self._transform_to_dict(left_arm.origin_transform),
                "gripper_closed": left_arm.gripper_closed,
                "endeffector_force_magnitude": left_arm.endeffector_force_magnitude,
                "has_target": left_arm.target_transform is not None,
            },
            "right_arm": {
                "arm_name": right_arm.arm_name,
                "target_transform": self._transform_to_dict(right_arm.target_transform),
                "origin_transform": self._transform_to_dict(right_arm.origin_transform),
                "gripper_closed": right_arm.gripper_closed,
                "endeffector_force_magnitude": right_arm.endeffector_force_magnitude,
                "has_target": right_arm.target_transform is not None,
            },
        }

    def _transform_to_dict(self, transform: Optional[np.ndarray]) -> Optional[Dict]:
        """Convert a 4x4 transform matrix to a dictionary for JSON serialization."""
        if transform is None:
            return None

        return {
            "matrix": transform.tolist(),  # Convert numpy array to list
            "position": {"x": float(transform[0, 3]), "y": float(transform[1, 3]), "z": float(transform[2, 3])},
            # Extract rotation matrix (3x3 upper left)
            "rotation_matrix": transform[:3, :3].tolist(),
        }

    async def stop(self):
        """Disconnect from LiveKit room."""
        if self.room and self.connected:
            self.logger.info("(ArmStatePublisher) Disconnecting from LiveKit room")
            await self.room.disconnect()
            self.connected = False
