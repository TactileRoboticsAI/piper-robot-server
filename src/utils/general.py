"""
Utility functions for the teleoperation system.
"""

import logging
import socket
from pathlib import Path

logger = logging.getLogger(__name__)


def get_local_ip():
    """Get the local IP address of this machine."""
    try:
        # Connect to a remote address to determine the local IP
        # This doesn't actually send any data
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except Exception:
        try:
            # Fallback: get hostname IP
            return socket.gethostbyname(socket.gethostname())
        except Exception:
            # Final fallback
            return "localhost"


def get_package_dir() -> Path:
    """
    Get the directory where the piper_teleop package is installed.
    This allows us to find package files regardless of current working directory.
    """
    return Path(__file__).parent.parent


def get_project_root() -> Path:
    """
    Get the project root directory (parent of the piper_teleop package).
    This is where config files, SSL certificates, web-ui, URDF, etc. should be located.
    """
    return get_package_dir().parent


def get_absolute_path(relative_path: str) -> Path:
    """
    Convert a relative path to an absolute path relative to the project root.

    Args:
        relative_path: Path relative to project root

    Returns:
        Absolute Path object
    """
    return get_project_root() / relative_path


def get_camera_streaming_path(relative_path: str) -> Path:
    """
    Get the path to the camera streaming directory.
    """
    return get_project_root() / "src" / "camera_streaming" / relative_path


def get_piper_control_path(relative_path: str) -> Path:
    """
    Get the path to the piper control directory.
    """
    return get_project_root() / "src" / "piper_control" / relative_path
