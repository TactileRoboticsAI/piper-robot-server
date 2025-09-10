import asyncio
import logging
import time
import dotenv
import os
import numpy as np

from dataclasses import dataclass

from piper_control.core.robot_interface import RobotInterface
from config import TelegripConfig
from utils.geometry import xyzrpy2transform

from tactile_teleop_sdk import TactileAPI

dotenv.load_dotenv()

logger = logging.getLogger(__name__)


@dataclass
class ArmState:
    arm_name: str
    initial_transform: np.ndarray = xyzrpy2transform(0.19, 0.0, 0.2, 0, 1.57, 0)
    origin_transform: np.ndarray = xyzrpy2transform(0.19, 0.0, 0.2, 0, 1.57, 0)
    target_transform: np.ndarray | None = None
    gripper_closed: bool = True


class ControlLoop:
    """Control loop for the teleoperation system."""

    def __init__(self, config: TelegripConfig, robot_enabled: bool = False, visualize: bool = False):
        self.config = config
        self.robot_interface = RobotInterface(config, robot_enabled)
        self.robot_enabled = robot_enabled
        self.visualize = visualize
        self.is_running = False
        
        # Validate required environment variables
        api_key = os.getenv("TACTILE_API_KEY")
        robot_name = os.getenv("ROBOT_NAME")
        
        if not api_key:
            raise ValueError("TACTILE_API_KEY environment variable is required")
        if not robot_name:
            raise ValueError("ROBOT_NAME environment variable is required")
            
        self.api = TactileAPI(api_key=api_key, robot_name=robot_name)

    def update_arm_state(self, arm_goal, arm_state: ArmState) -> ArmState:
        if arm_goal.reset_to_init:
            arm_state.target_transform = arm_state.initial_transform
            arm_state.origin_transform = arm_state.initial_transform
        elif arm_goal.reset_origin:
            if self.robot_enabled:
                arm_state.origin_transform = self.robot_interface.get_end_effector_transform(arm_state.arm_name)
            else:
                arm_state.origin_transform = arm_state.initial_transform
        elif arm_goal.relative_transform is not None:
            arm_state.target_transform = arm_state.origin_transform @ arm_goal.relative_transform

        if arm_goal.gripper_closed is False:
            arm_state.gripper_closed = False
        else:
            arm_state.gripper_closed = True

        return arm_state

    def update_robot(self, left_arm: ArmState, right_arm: ArmState):
        """Update robot with current control goals."""
        start_time_total = time.perf_counter()
        # Measure all IK time together
        start_time_ik = time.perf_counter()

        # Left arm IK
        if left_arm.target_transform is not None:
            ik_solution, is_collision = self.robot_interface.solve_ik(
                "left", left_arm.target_transform, visualize=self.visualize
            )
            current_gripper = 0.0 if left_arm.gripper_closed else 0.07
            if not is_collision:
                self.robot_interface.update_arm_angles("left", np.concatenate([ik_solution, [current_gripper]]))

        # Right arm IK
        if right_arm.target_transform is not None:
            ik_solution, is_collision = self.robot_interface.solve_ik(
                "right", right_arm.target_transform, visualize=self.visualize
            )
            current_gripper = 0.0 if right_arm.gripper_closed else 0.07
            if not is_collision:
                self.robot_interface.update_arm_angles("right", np.concatenate([ik_solution, [current_gripper]]))

        ik_time = time.perf_counter() - start_time_ik

        # Send commands
        start_time_send = time.perf_counter()
        if self.robot_enabled:
            self.robot_interface.send_command()
        send_time = time.perf_counter() - start_time_send

        total_time = time.perf_counter() - start_time_total
        
        # # # Print all at once to minimize timing impact
        # overhead_time = total_time - ik_time - send_time
        # logger.debug(
        #     f"IK: {ik_time*1000:.1f}ms, CAN: {send_time*1000:.1f}ms, "
        #     f"Overhead: {overhead_time*1000:.1f}ms, Total: {total_time*1000:.1f}ms"
        # )

    async def run(self):
        """Control loop for the teleoperation system."""
        left_arm = ArmState(arm_name="left")
        right_arm = ArmState(arm_name="right")
        self.robot_interface.setup_kinematics()
        await self.api.connect_vr_controller()
        if self.robot_enabled:
            try:
                connection_success = self.robot_interface.connect()
                self.robot_enabled = connection_success and (
                    self.robot_interface.left_arm_connected and self.robot_interface.right_arm_connected
                )
            except Exception as e:
                logger.error(f"Error connecting to robot: {e}")
                self.robot_enabled = False
                return
        if self.robot_enabled:
            self.robot_interface.return_to_initial_position()

        self.is_running = True
        while self.is_running:
            try:
                iteration_start = time.perf_counter()
                commands_start = time.perf_counter()

                # Get controller goals from API
                try:
                    left_arm_goal = await self.api.get_controller_goal("left")
                    right_arm_goal = await self.api.get_controller_goal("right")
                except Exception as e:
                    logger.error(f"Error getting controller goals: {e}")
                    await asyncio.sleep(0.01)
                    continue
                
                commands_time = time.perf_counter() - commands_start
                
                # Validate arm goals before processing
                if left_arm_goal is not None:
                    left_arm = self.update_arm_state(left_arm_goal, left_arm)
                if right_arm_goal is not None:
                    right_arm = self.update_arm_state(right_arm_goal, right_arm)

                # Simulates blocking robot communication
                robot_start = time.perf_counter()
                self.update_robot(left_arm, right_arm)
                robot_time = time.perf_counter() - robot_start

                sleep_start = time.perf_counter()
                await asyncio.sleep(0.001)
                sleep_time = time.perf_counter() - sleep_start

                total_time = time.perf_counter() - iteration_start
                # overhead_time = total_time - commands_time - robot_time - sleep_time

                # # Single consolidated logging statement
                # logger.debug(
                #     f"Loop: {total_time*1000:.1f}ms ({1/total_time:.1f}Hz) | "
                #     f"Cmd: {commands_time*1000:.1f}ms | "
                #     f"Robot: {robot_time*1000:.1f}ms | "
                #     f"Sleep: {sleep_time*1000:.1f}ms | "
                #     f"Overhead: {overhead_time*1000:.1f}ms"
                #     "\n================================================================================="
                # )
                
            except KeyboardInterrupt:
                logger.info("Keyboard interrupt received in control loop")
                break
            except Exception as e:
                logger.error(f"Error in control loop iteration: {e}")
                await asyncio.sleep(0.01)
                continue

    async def stop(self):
        """Stop the control loop."""
        logger.info("Stopping control loop...")
        self.is_running = False
        
        try:
            await self.api.disconnect_vr_controller()
        except Exception as e:
            logger.error(f"Error disconnecting VR controller: {e}")
            
        if self.robot_enabled:
            try:
                self.robot_interface.disconnect()
            except Exception as e:
                logger.error(f"Error disconnecting robot: {e}")
                
        logger.info("Control loop stopped")
