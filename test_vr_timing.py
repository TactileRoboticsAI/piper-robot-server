"""
The main entry point for the teleoperation system.
"""

import argparse
import asyncio
import http.server
import json
import logging
import ssl
import threading
import time
from typing import Optional, Set

import numpy as np
import websockets

from telegrip.config import TelegripConfig, config
from telegrip.utils import get_local_ip

logger = logging.getLogger(__name__)


class APIHandler(http.server.BaseHTTPRequestHandler):
    """HTTP request handler for the teleoperation API."""

    def __init__(self, *args, **kwargs):
        # Set CORS headers for all requests
        super().__init__(*args, **kwargs)

    def end_headers(self):
        """Add CORS headers to all responses."""
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        try:
            super().end_headers()
        except (
            BrokenPipeError,
            ConnectionResetError,
            ConnectionAbortedError,
            ssl.SSLError,
        ):
            # Client disconnected or SSL error - ignore silently
            pass

    def do_OPTIONS(self):
        """Handle preflight CORS requests."""
        self.send_response(200)
        self.end_headers()

    def log_message(self, format, *args):
        """Override to reduce HTTP request logging noise."""
        pass  # Disable default HTTP logging

    def do_GET(self):
        """Handle GET requests."""
        if self.path == "/" or self.path == "/index.html":
            # Serve main page from web-ui directory
            self.serve_file("web-ui/index.html", "text/html")
        elif self.path.endswith(".css"):
            # Serve CSS files from web-ui directory
            self.serve_file(f"web-ui{self.path}", "text/css")
        elif self.path.endswith(".js"):
            # Serve JS files from web-ui directory
            self.serve_file(f"web-ui{self.path}", "application/javascript")
        elif self.path.endswith(".ico"):
            self.serve_file(self.path[1:], "image/x-icon")
        elif self.path.endswith((".jpg", ".jpeg")):
            # Serve image files from web-ui directory
            self.serve_file(f"web-ui{self.path}", "image/jpeg")
        elif self.path.endswith(".png"):
            # Serve image files from web-ui directory
            self.serve_file(f"web-ui{self.path}", "image/png")
        elif self.path.endswith(".gif"):
            # Serve image files from web-ui directory
            self.serve_file(f"web-ui{self.path}", "image/gif")
        else:
            self.send_error(404, "Not found")

    def serve_file(self, filename, content_type):
        """Serve a static file from the project directory."""
        from telegrip.utils import get_absolute_path

        try:
            # Convert relative path to absolute path in project directory
            abs_path = get_absolute_path(filename)

            with open(abs_path, "rb") as f:
                file_content = f.read()

            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", len(file_content))
            self.end_headers()
            self.wfile.write(file_content)

        except FileNotFoundError:
            self.send_error(404, f"File {filename} not found")
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # Client disconnected - log quietly and continue
            logger.debug(f"Client disconnected while serving {filename}")
        except Exception as e:
            logger.error(f"Error serving file {filename}: {e}")
            try:
                self.send_error(500, "Internal server error")
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                # Client already disconnected, ignore
                pass


class HTTPSServer:
    """HTTPS server for the teleoperation API."""

    def __init__(self, config: TelegripConfig):
        self.config = config
        self.httpd = None
        self.server_thread = None
        self.system_ref = None  # Direct reference to the main system

    def set_system_ref(self, system_ref):
        """Set reference to the main teleoperation system."""
        self.system_ref = system_ref

    async def start(self):
        """Start the HTTPS server."""
        try:
            # Create server - directly use APIHandler class
            self.httpd = http.server.HTTPServer((self.config.host_ip, self.config.https_port), APIHandler)

            # Set API handler reference for command queuing
            self.httpd.api_handler = self.system_ref

            # Setup SSL
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            # Get absolute paths for SSL certificates
            cert_path, key_path = self.config.get_absolute_ssl_paths()
            context.load_cert_chain(cert_path, key_path)
            self.httpd.socket = context.wrap_socket(self.httpd.socket, server_side=True)

            # Start server in a separate thread
            self.server_thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
            self.server_thread.start()

            # Only log if INFO level or more verbose
            if getattr(logging, self.config.log_level.upper()) <= logging.INFO:
                logger.info(f"HTTPS server started on {self.config.host_ip}:" f"{self.config.https_port}")

        except Exception as e:
            logger.error(f"Failed to start HTTPS server: {e}")
            raise

    async def stop(self):
        """Stop the HTTPS server."""
        if self.httpd:
            self.httpd.shutdown()
            if self.server_thread:
                self.server_thread.join(timeout=5)
            logger.info("HTTPS server stopped")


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


class VRWebSocketServer:
    """WebSocket server for VR controller input."""

    def __init__(self, config: TelegripConfig):
        self.config = config
        self.clients: Set = set()
        self.server = None

        # Simple frequency tracking
        self.msg_count = 0
        self.start_time = None

        # Add burst detection tracking
        self.last_vr_timestamp = None
        self.last_receive_time = None
        self.burst_count = 0
        self.vr_gaps: list[float] = []
        self.receive_gaps: list[float] = []
        self.burst_threshold = 50  # Gap > 50ms indicates burst
        self.total_msg_count = 0  # NEW: Never gets reset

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
        """Start the WebSocket server."""
        ssl_context = self.setup_ssl()
        if ssl_context is None:
            logger.error("Failed to setup SSL for WebSocket server")
            return

        host = self.config.host_ip
        port = self.config.websocket_port

        try:
            self.server = await websockets.serve(self.websocket_handler, host, port, ssl=ssl_context, compression=None)
            self.is_running = True
            logger.info(f"VR WebSocket server running on wss://{host}:{port}")
        except Exception as e:
            logger.error(f"Failed to start WebSocket server: {e}")

    async def stop(self):
        """Stop the WebSocket server."""
        self.is_running = False
        if self.server:
            self.server.close()
            await self.server.wait_closed()
            logger.info("VR WebSocket server stopped")

    async def websocket_handler(self, websocket, path=None):
        """Handle WebSocket connections from VR controllers."""
        client_address = websocket.remote_address
        logger.info(f"VR client connected: {client_address}")
        self.clients.add(websocket)
        vr_connected = False
        async for message in websocket:
            start_time = time.perf_counter()
            receive_time = time.perf_counter()  # Capture exact receive time

            if not vr_connected:
                vr_connected = True
                logger.info("👋 VR message received")

            # Simple frequency tracking
            self.msg_count += 1
            self.total_msg_count += 1  # NEW: Increment total counter

            if self.start_time is None:
                self.start_time = time.perf_counter()
            elif self.msg_count % 100 == 0:  # Log every 100 messages
                elapsed = time.perf_counter() - self.start_time
                freq = self.msg_count / elapsed
                logger.debug(f"📊 Message frequency: {freq:.1f} Hz ({self.msg_count} msgs)")
                self.msg_count = 0
                self.start_time = None

            data = json.loads(message)

            # ADD BURST DETECTION HERE
            vr_timestamp = data.get("timestamp", 0)

            if self.last_vr_timestamp is not None and self.last_receive_time is not None:
                vr_gap = vr_timestamp - self.last_vr_timestamp
                self.vr_gaps.append(vr_gap)

                receive_gap = (receive_time - self.last_receive_time) * 1000
                self.receive_gaps.append(receive_gap)

                # Detect burst pattern
                if receive_gap > self.burst_threshold:
                    self.burst_count += 1
                    logger.info(
                        f"🚀 BURST #{self.burst_count}: Receive gap: {receive_gap:.1f}ms, VR gap: {vr_gap:.1f}ms"
                    )
                # Print statistics every 200 messages
                if (
                    self.total_msg_count % 200 == 0 and len(self.vr_gaps) > 10 and len(self.receive_gaps) > 10
                ):  # Use total_msg_count here
                    recent_vr_gaps = self.vr_gaps[-100:] if len(self.vr_gaps) > 100 else self.vr_gaps
                    avg_vr_gap = sum(recent_vr_gaps) / len(recent_vr_gaps)
                    min_vr_gap = min(recent_vr_gaps)
                    max_vr_gap = max(recent_vr_gaps)
                    recent_receive_gaps = (
                        self.receive_gaps[-100:] if len(self.receive_gaps) > 100 else self.receive_gaps
                    )
                    avg_receive_gap = sum(recent_receive_gaps) / len(recent_receive_gaps)
                    min_receive_gap = min(recent_receive_gaps)
                    max_receive_gap = max(recent_receive_gaps)
                    burst_rate = (self.burst_count / self.total_msg_count) * 100  # Use total_msg_count here

                    logger.info(
                        f"📊 TIMING STATS: Avg VR gap: {avg_vr_gap:.1f}ms (min: {min_vr_gap:.1f}, max: {max_vr_gap:.1f})"
                        f"Avg Receive gap: {avg_receive_gap:.1f}ms (min: {min_receive_gap:.1f}, max: {max_receive_gap:.1f})"
                    )
                    logger.info(f"📊 BURST STATS: {self.burst_count} bursts, {burst_rate:.1f}% of messages")

            # Update timing tracking
            self.last_vr_timestamp = vr_timestamp
            self.last_receive_time = receive_time

            end_time = time.perf_counter()
            logger.debug(f"🕒 VR message processing time: {(end_time - start_time)*1000:.1f}ms")


async def main():
    parser = argparse.ArgumentParser(description="Unified SO100 Robot Teleoperation System")

    # Control flags
    parser.add_argument("--no-robot", action="store_true", help="Disable robot connection (visualization only)")
    parser.add_argument("--vis", action="store_true", help="Enable visualization")
    parser.add_argument(
        "--log-level",
        default="info",
        choices=["debug", "info", "warning", "error", "critical"],
        help="Set logging level",
    )

    args = parser.parse_args()

    # Configure logging
    log_level = getattr(logging, args.log_level.upper())
    logging.basicConfig(level=log_level, format="%(asctime)s - %(message)s", datefmt="%H:%M:%S")

    host_display = get_local_ip() if config.host_ip == "0.0.0.0" else config.host_ip
    logging.info("🤖 telegrip starting...")
    logging.info("📱 Open the UI in your browser on:")
    logging.info(f"   https://{host_display}:{config.https_port}")
    logging.info("📱 Then go to the same address on your VR headset browser")
    logging.info("💡 Use --log-level info to see detailed output")
    logging.info("")

    try:
        https_server = HTTPSServer(config)
        vr_server = VRWebSocketServer(config)

        await https_server.start()
        await vr_server.start()
        await asyncio.sleep(1000000)
    except KeyboardInterrupt:
        logging.info("\n🛑 Keyboard interrupt. Shutting down...")
    except asyncio.CancelledError:
        logging.info("\n🛑 Task cancelled. Shutting down...")
    except Exception as e:
        logging.error(f"🚨 Unexpected error: {e}")
    finally:
        try:
            await vr_server.stop()
            await https_server.stop()
            logging.info("✅ Shutdown complete.")

        except KeyboardInterrupt:
            logger.warning("Cleanup forcibly interrupted")
        except Exception as e:
            logger.error(f"Error during cleanup: {e}")


def main_cli():
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        logging.info("👋 telegrip stopped")


if __name__ == "__main__":
    main_cli()
