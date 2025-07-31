"""
VR WebSocket server for receiving controller data from web browsers.
Adapted from the original vr_robot_teleop.py script.
"""

import asyncio
import base64
import hashlib
import json
import logging
import socket
import ssl
import struct
import time
from typing import Dict, Optional, Set

import numpy as np

from ..config import TelegripConfig
from ..core.geometry import pose2transform
from .base import BaseInputProvider, ControlGoal, EventType

logger = logging.getLogger(__name__)

# WebSocket read timeout in seconds
WEBSOCKET_READ_TIMEOUT = 0.1  # 100ms timeout to prevent blocking


class VRControllerState:
    """State tracking for a VR controller."""

    def __init__(self, hand: str):
        self.hand = hand
        self.grip_active = False
        self.trigger_active = False

        # Origin pose when grip was activated
        self.origin_transform: Optional[np.ndarray] = None  # 4x4 transform matrix

        # Current pose
        self.current_transform: Optional[np.ndarray] = None  # 4x4 transform matrix

    def reset_grip(self):
        """Reset grip state but preserve trigger state."""
        self.grip_active = False
        self.origin_transform = None
        self.current_transform = None


class RawWebSocketHandler:
    """Raw WebSocket implementation to bypass library buffering."""

    WEBSOCKET_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

    def __init__(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
        self.reader = reader
        self.writer = writer
        self.connected = False

    async def _read_bytes_non_blocking(self, n: int) -> bytes:
        """Read n bytes without blocking the event loop for extended periods."""
        result = b""
        bytes_remaining = n
        max_chunk_size = 1024  # Read in chunks to avoid long blocks

        while bytes_remaining > 0:
            # Determine how much to read this iteration
            chunk_size = min(bytes_remaining, max_chunk_size)

            try:
                # Use read() instead of readexactly() to avoid blocking
                chunk = await self.reader.read(chunk_size)
                if not chunk:  # Connection closed
                    raise ConnectionResetError("Connection closed during read")

                result += chunk
                bytes_remaining -= len(chunk)

                # If we got less than requested, yield control and try again
                if len(chunk) < chunk_size and bytes_remaining > 0:
                    await asyncio.sleep(0)  # Yield to event loop

            except Exception as e:
                logger.error(f"Error reading {chunk_size} bytes: {e}")
                raise

        return result

    async def handshake(self) -> bool:
        """Perform WebSocket handshake."""
        try:
            # Read HTTP request
            request_line = await self.reader.readline()
            if not request_line.startswith(b"GET"):
                return False

            headers = {}
            while True:
                line = await self.reader.readline()
                if line == b"\r\n":
                    break
                header, value = line.decode().strip().split(": ", 1)
                headers[header.lower()] = value

            # Check required WebSocket headers
            if headers.get("upgrade", "").lower() != "websocket" or "sec-websocket-key" not in headers:
                return False

            # Generate accept key
            key = headers["sec-websocket-key"]
            accept = base64.b64encode(hashlib.sha1((key + self.WEBSOCKET_MAGIC).encode()).digest()).decode()

            # Send handshake response
            response = f"""HTTP/1.1 101 Switching Protocols\r
Upgrade: websocket\r
Connection: Upgrade\r
Sec-WebSocket-Accept: {accept}\r
\r
"""
            self.writer.write(response.encode())
            await self.writer.drain()

            self.connected = True
            return True

        except Exception as e:
            logger.error(f"WebSocket handshake failed: {e}")
            return False

    async def read_frame(self) -> Optional[str]:
        """Read a single WebSocket frame and return the payload."""
        frame_receive_time = time.perf_counter()  # Timestamp when we start reading frame

        try:
            # Read first 2 bytes (non-blocking)
            first_bytes = await self._read_bytes_non_blocking(2)
            if len(first_bytes) != 2:
                return None

            byte1, byte2 = first_bytes

            # Parse frame header
            fin = bool(byte1 & 0x80)
            opcode = byte1 & 0x0F
            masked = bool(byte2 & 0x80)
            payload_length = byte2 & 0x7F

            # ADD DETAILED LOGGING HERE:
            logger.debug(f"🔍 VR Frame: opcode=0x{opcode:x}, fin={fin}, masked={masked}, payload_len={payload_length}")

            # Read extended payload length (non-blocking)
            if payload_length == 126:
                length_bytes = await self._read_bytes_non_blocking(2)
                payload_length = struct.unpack(">H", length_bytes)[0]
            elif payload_length == 127:
                length_bytes = await self._read_bytes_non_blocking(8)
                payload_length = struct.unpack(">Q", length_bytes)[0]

            # Read mask key if present (non-blocking)
            if masked:
                mask_key = await self._read_bytes_non_blocking(4)

            # Read payload (non-blocking, most important change)
            payload = await self._read_bytes_non_blocking(payload_length)

            # Unmask payload if needed
            if masked:
                payload = bytes(payload[i] ^ mask_key[i % 4] for i in range(len(payload)))

            frame_complete_time = time.perf_counter()  # Timestamp when frame is fully read
            frame_read_duration = (frame_complete_time - frame_receive_time) * 1000

            # Handle different frame types properly
            if opcode == 0x1:  # Text frame
                logger.debug(
                    f"📝 Processing text frame ({len(payload)} bytes) - Frame read took {frame_read_duration:.2f}ms"
                )

                # Add timestamp analysis for text frames
                try:
                    data = json.loads(payload.decode("utf-8"))
                    vr_timestamp = data.get("timestamp", 0)

                    logger.debug(
                        f"⏱️  Message vr timestamp: {vr_timestamp}ms server time: {time.perf_counter()*1000:.2f}ms | Frame read: {frame_read_duration:.2f}ms"
                    )

                except (json.JSONDecodeError, KeyError):
                    logger.debug("⏱️  Could not parse timestamp from message")

                return payload.decode("utf-8")
            elif opcode == 0x8:  # Close frame
                logger.debug("📪 VR sent close frame")
                return None
            elif opcode == 0x9:  # Ping frame
                logger.debug(f"🏓 VR sent ping frame ({len(payload)} bytes)")
                # Send pong response with same payload
                await self._send_pong(payload)
                # Continue reading next frame
                return await self.read_frame()
            elif opcode == 0xA:  # Pong frame
                logger.debug(f"🏓 VR sent pong frame ({len(payload)} bytes)")
                # Continue reading next frame
                return await self.read_frame()
            else:
                logger.warning(f"❓ VR sent unknown frame: opcode=0x{opcode:x}, continuing...")
                # Skip unknown frames, continue reading
                return await self.read_frame()

        except Exception as e:
            logger.error(f"Error reading WebSocket frame: {e}")
            return None

    async def _send_pong(self, payload: bytes):
        """Send a WebSocket pong frame in response to a ping."""
        try:
            # Build pong frame header
            # FIN=1, RSV=000, Opcode=0xA (pong)
            byte1 = 0x80 | 0x0A  # FIN + pong opcode

            payload_length = len(payload)

            if payload_length < 126:
                # Small payload
                byte2 = payload_length  # No mask bit for server-to-client
                frame = bytes([byte1, byte2]) + payload
            elif payload_length < 65536:
                # Medium payload
                byte2 = 126
                frame = bytes([byte1, byte2]) + struct.pack(">H", payload_length) + payload
            else:
                # Large payload
                byte2 = 127
                frame = bytes([byte1, byte2]) + struct.pack(">Q", payload_length) + payload

            # Send the pong frame
            self.writer.write(frame)
            await self.writer.drain()
            logger.debug(f"🏓 Sent pong frame ({len(payload)} bytes)")

        except Exception as e:
            logger.error(f"❌ Error sending pong frame: {e}")

    def close(self):
        """Close the connection."""
        self.writer.close()


class VRWebSocketServer(BaseInputProvider):
    """WebSocket server for VR controller input."""

    def __init__(self, command_queue: asyncio.Queue, config: TelegripConfig):
        super().__init__(command_queue)
        self.config = config
        self.clients: Set = set()
        self.server = None

        # Controller states
        self.left_controller = VRControllerState("left")
        self.right_controller = VRControllerState("right")

        # Simple frequency tracking
        self.msg_count = 0
        self.start_time = None

    def setup_ssl(self) -> Optional[ssl.SSLContext]:
        """Setup SSL context for WebSocket server."""
        # Automatically generate SSL certificates if they don't exist
        if not self.config.ssl_files_exist:
            logger.info("SSL certificates not found for WebSocket server, attempting to generate them...")
            if not self.config.ensure_ssl_certificates():
                logger.error("Failed to generate SSL certificates for WebSocket server")
                return None

        ssl_context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        try:
            # Get absolute paths for SSL certificates
            cert_path, key_path = self.config.get_absolute_ssl_paths()
            ssl_context.load_cert_chain(certfile=cert_path, keyfile=key_path)
            logger.info("SSL certificate and key loaded successfully for WebSocket server")
            return ssl_context
        except ssl.SSLError as e:
            logger.error(f"Error loading SSL cert/key: {e}")
            return None

    async def start(self):
        """Start the raw WebSocket server."""
        ssl_context = self.setup_ssl()
        # Note: For testing, you might want to disable SSL first
        # ssl_context = None

        host = self.config.host_ip
        port = self.config.websocket_port

        try:
            # Create server with custom socket configuration
            self.server = await asyncio.start_server(
                self.raw_websocket_handler,
                host,
                port,
                ssl=ssl_context,
                # Configure socket for better handling of fragmented reads
                reuse_address=True,
                reuse_port=True,
            )
            self.is_running = True
            protocol = "wss" if ssl_context else "ws"
            logger.info(f"Raw VR WebSocket server running on {protocol}://{host}:{port}")
        except Exception as e:
            logger.error(f"Failed to start raw WebSocket server: {e}")

    async def stop(self):
        """Stop the WebSocket server."""
        self.is_running = False
        if self.server:
            self.server.close()
            await self.server.wait_closed()
            logger.info("VR WebSocket server stopped")

    async def raw_websocket_handler(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
        """Handle raw WebSocket connections."""
        client_address = writer.get_extra_info("peername")
        logger.info(f"Raw VR client connected: {client_address}")

        # Configure socket for low-latency, non-blocking behavior
        sock = writer.get_extra_info("socket")
        if sock:
            sock.setsockopt(socket.SOL_TCP, socket.TCP_NODELAY, 1)  # Disable Nagle's algorithm
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 65536)  # Larger receive buffer

        ws = RawWebSocketHandler(reader, writer)

        if not await ws.handshake():
            logger.error("WebSocket handshake failed")
            ws.close()
            return

        vr_connected = False
        frame_count = 0
        try:
            while True:
                # Add explicit debug logging with timestamp
                read_start_time = time.perf_counter()
                logger.debug(f"🔄 About to read WebSocket frame... (t={read_start_time*1000:.1f})")

                message = await ws.read_frame()
                if message is None:
                    logger.debug("📭 No message received, connection might be closed")
                    break

                read_complete_time = time.perf_counter()
                read_duration = (read_complete_time - read_start_time) * 1000
                logger.debug(f"📨 Raw message received: {len(message)} bytes (wait time: {read_duration:.2f}ms)")

                start_time = time.perf_counter()
                if not vr_connected:
                    vr_connected = True
                    logger.info("👋 VR message received via raw WebSocket")

                try:
                    # Same processing as before
                    self.msg_count += 1
                    if self.start_time is None:
                        self.start_time = time.perf_counter()
                    elif self.msg_count % 100 == 0:
                        elapsed = time.perf_counter() - self.start_time
                        freq = self.msg_count / elapsed
                        logger.debug(f"📊 Message frequency: {freq:.1f} Hz ({self.msg_count} msgs)")
                        self.msg_count = 0
                        self.start_time = None

                    data = json.loads(message)
                    await self.process_controller_data(data)
                    end_time = time.perf_counter()
                    logger.debug(f"🕒 VR message processing time: {(end_time - start_time)*1000:.1f}ms")

                except json.JSONDecodeError:
                    logger.warning(f"Received non-JSON message: {message}")
                except Exception as e:
                    logger.error(f"Error processing VR data: {e}")

                # Yield control to event loop every few frames to prevent starvation
                frame_count += 1
                if frame_count % 5 == 0:
                    await asyncio.sleep(0)

        except Exception as e:
            logger.error(f"Raw WebSocket error: {e}")
        finally:
            ws.close()
            await self.handle_grip_release("left")
            await self.handle_grip_release("right")

    async def process_controller_data(self, data: Dict):
        """Process incoming VR controller data."""

        # Handle new dual controller format
        if "leftController" in data and "rightController" in data:
            left_data = data["leftController"]
            right_data = data["rightController"]

            # Process left controller
            if left_data.get("position") and (left_data.get("gripActive", False) or left_data.get("trigger", 0) > 0.5):
                await self.process_single_controller("left", left_data)
            elif not left_data.get("gripActive", False) and self.left_controller.grip_active:
                await self.handle_grip_release("left")

            # Process right controller
            if right_data.get("position") and (
                right_data.get("gripActive", False) or right_data.get("trigger", 0) > 0.5
            ):
                await self.process_single_controller("right", right_data)
            elif not right_data.get("gripActive", False) and self.right_controller.grip_active:
                await self.handle_grip_release("right")

            await self.command_queue.put(ControlGoal(event_type=EventType.RESET_BUTTON_RELEASE, arm="left"))
            return

        # Handle legacy single controller format
        hand = data.get("hand")

        # Handle explicit release messages
        if data.get("gripReleased"):
            await self.handle_grip_release(hand)
            return

        if data.get("triggerReleased"):
            await self.handle_trigger_release(hand)
            return

        if data.get("resetEvent"):
            await self.handle_reset_button_release(hand)
            return

    async def process_single_controller(self, hand: str, data: Dict):
        """Process data for a single controller."""
        position = data.get("position", {})
        quaternion = data.get("quaternion", {})  # Get quaternion data directly
        grip_active = data.get("gripActive", False)
        trigger = data.get("trigger", 0)

        assert quaternion is not None and all(k in quaternion for k in ["x", "y", "z", "w"]), "Quaternion data missing"
        quaternion = np.array([quaternion["x"], quaternion["y"], quaternion["z"], quaternion["w"]])
        position = np.array([position["x"], position["y"], position["z"]])
        transform = pose2transform(position, quaternion)

        controller = self.left_controller if hand == "left" else self.right_controller

        # Handle trigger for gripper control
        trigger_active = trigger > 0.5
        if trigger_active != controller.trigger_active:
            controller.trigger_active = trigger_active

            # Send gripper control goal - do not specify mode to avoid interfering with position control
            # Reverse behavior: gripper open by default, closes when trigger pressed
            gripper_goal = ControlGoal(
                event_type=(EventType.TRIGGER_ACTIVE if trigger_active else EventType.TRIGGER_RELEASE),
                arm=hand,
                gripper_closed=not trigger_active,  # Inverted: closed when trigger NOT active
            )
            await self.send_goal(gripper_goal)

            logger.info(
                f"🤏 {hand.upper()} trigger {'ACTIVE' if trigger_active else 'RELEASED'} - gripper {'OPENED' if trigger_active else 'CLOSED'}"
            )

        # Handle grip button for arm movement control
        if grip_active:
            if not controller.grip_active:
                # Grip just activated - set origin and reset target position
                controller.grip_active = True
                controller.origin_transform = transform.copy()

                # Send reset signal to control loop to reset target position to current robot position
                reset_goal = ControlGoal(
                    event_type=EventType.GRIP_ACTIVE_INIT,
                    arm=hand,
                )
                await self.send_goal(reset_goal)

                logger.info(f"🔒 {hand.upper()} grip activated - arm control enabled")

            # Compute target position
            if controller.origin_transform is not None:

                # Create control goal with relative transform
                goal = ControlGoal(
                    event_type=EventType.GRIP_ACTIVE,
                    arm=hand,
                    vr_reference_transform=controller.origin_transform,
                    vr_target_transform=transform,
                )
                await self.send_goal(goal)

    async def handle_grip_release(self, hand: str):
        """Handle grip release for a controller."""
        if hand == "left":
            controller = self.left_controller
        elif hand == "right":
            controller = self.right_controller
        else:
            return

        if controller.grip_active:
            controller.reset_grip()

            # Send idle goal to stop arm control
            goal = ControlGoal(
                event_type=EventType.GRIP_RELEASE,
                arm=hand,
            )
            await self.send_goal(goal)

            logger.info(f"🔓 {hand.upper()} grip released - arm control stopped")

    async def handle_trigger_release(self, hand: str):
        """Handle trigger release for a controller."""
        controller = self.left_controller if hand == "left" else self.right_controller

        if controller.trigger_active:
            controller.trigger_active = False

            # Send gripper closed goal - reversed behavior: gripper closes when trigger released
            goal = ControlGoal(
                event_type=EventType.TRIGGER_RELEASE,
                arm=hand,
                gripper_closed=True,  # Close gripper when trigger released
            )
            await self.send_goal(goal)

            logger.info(f"🤏 {hand.upper()} trigger released - gripper CLOSED")

    async def handle_reset_button_release(self, hand: str):
        """Handle X button release for a controller."""
        goal = ControlGoal(
            event_type=EventType.RESET_BUTTON_RELEASE,
            arm=hand,
        )
        await self.send_goal(goal)

        logger.info(f"🔓 {hand.upper()} reset button released - going to initial position")
