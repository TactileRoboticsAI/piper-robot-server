// Arm State Receiver component for receiving robot arm state observations via LiveKit
AFRAME.registerComponent('arm-state-receiver', {
  init: function () {
    console.log('🤖 Arm State Receiver component initialized.');
    
    this.armStateData = {
      left_arm: null,
      right_arm: null,
      last_update: null
    };
    
    // Create visual indicators for arm state (optional)
    this.createArmStateIndicators();
    
    // Load config and initialize asynchronously
    this.initializeAsyncWithConfig();
  },

  initializeAsyncWithConfig: async function () {
    // defaults, if loading from backend fails
    let roomName = 'robot-vr-teleop-room';
    let participantIdentity = 'vr-viewer';
    let config = null;

    try {
      console.log('🔧 Loading LiveKit config for arm state receiver...');
      config = await window.LiveKitUtils.loadLiveKitConfig();
      roomName = config.livekit_room;
      participantIdentity = config.vr_viewer_participant;
      console.log('✅ Loaded LiveKit config for arm state receiver:', config);
      console.log('🏠 (for arm state) Using roomName:', roomName);
      console.log(
        '👤 (for arm state) Using participantIdentity:',
        participantIdentity,
      );
    } catch (error) {
      console.warn('⚠️ Failed to load LiveKit config for arm state, using defaults:', error);
    }
    
    // connect to livekit room
    console.log('🔌 Connecting to LiveKit room for arm state data...');
    window.LiveKitUtils.asyncRoomConnect(this, roomName, participantIdentity);
  },

  createArmStateIndicators: function () {
    // Create visual indicators for arm state in VR (optional)
    // This could include force feedback indicators, gripper state, etc.
    
    // Left arm indicator
    const leftIndicator = document.createElement('a-text');
    leftIndicator.setAttribute('id', 'left-arm-indicator');
    leftIndicator.setAttribute('position', '-2 2 -1');
    leftIndicator.setAttribute('value', 'Left Arm: Disconnected');
    leftIndicator.setAttribute('color', '#ff6b6b');
    leftIndicator.setAttribute('scale', '0.5 0.5 0.5');
    this.el.sceneEl.appendChild(leftIndicator);
    
    // Right arm indicator  
    const rightIndicator = document.createElement('a-text');
    rightIndicator.setAttribute('id', 'right-arm-indicator');
    rightIndicator.setAttribute('position', '2 2 -1');
    rightIndicator.setAttribute('value', 'Right Arm: Disconnected');
    rightIndicator.setAttribute('color', '#ff6b6b');
    rightIndicator.setAttribute('scale', '0.5 0.5 0.5');
    this.el.sceneEl.appendChild(rightIndicator);
    
    this.leftIndicator = leftIndicator;
    this.rightIndicator = rightIndicator;
  },

  updateArmStateIndicators: function (armStateData) {
    if (!this.leftIndicator || !this.rightIndicator) return;
    
    // Update left arm indicator
    const leftArm = armStateData.left_arm;
    if (leftArm) {
      const leftStatus = leftArm.has_target ? 'Active' : 'Idle';
      const leftGripper = leftArm.gripper_closed ? 'Closed' : 'Open';
      const leftForce = leftArm.endeffector_force_magnitude.toFixed(2);
      
      this.leftIndicator.setAttribute('value', 
        `Left: ${leftStatus} | Gripper: ${leftGripper} | Force: ${leftForce}N`
      );
      this.leftIndicator.setAttribute('color', leftArm.has_target ? '#4ecdc4' : '#95e1d3');
    }
    
    // Update right arm indicator
    const rightArm = armStateData.right_arm;
    if (rightArm) {
      const rightStatus = rightArm.has_target ? 'Active' : 'Idle';
      const rightGripper = rightArm.gripper_closed ? 'Closed' : 'Open';
      const rightForce = rightArm.endeffector_force_magnitude.toFixed(2);
      
      this.rightIndicator.setAttribute('value', 
        `Right: ${rightStatus} | GriDataPacketpper: ${rightGripper} | Force: ${rightForce}N`
      );
      this.rightIndicator.setAttribute('color', rightArm.has_target ? '#4ecdc4' : '#95e1d3');
    }
  },

  // --- LiveKit Event Handlers ---
  handleTrackSubscribed: function (track, publication, participant) {
    window.LiveKitUtils.logToVR(
      `Arm state receiver - Track subscribed: ${track.kind} from ${participant.identity}`,
    );
  },

  handleTrackUnsubscribed: function (track, publication, participant) {
    window.LiveKitUtils.logToVR(
      `Arm state receiver - Track unsubscribed: ${track.kind} from ${participant.identity}`,
    );
  },

  handleConnected: function () {
    window.LiveKitUtils.logToVR('Arm state receiver - Connected to LiveKit room');
    
    // Set up data channel listener for arm state observations
    if (window.LiveKitUtils.room) {
      window.LiveKitUtils.room.on('dataReceived', (data, participant, kind, topic) => {
        if (topic === 'arm-state-observations') {
          this.handleArmStateData(data, participant);
        }
      });
      console.log('📡 Set up arm state data channel listener');
    }
  },

  handleDisconnect: function () {
    window.LiveKitUtils.logToVR('Arm state receiver - Disconnected from LiveKit room');
  },

  handleArmStateData: function (data, participant) {
    try {
      // Decode the received data
      const decoder = new TextDecoder();
      const jsonString = decoder.decode(data);
      const armStateData = JSON.parse(jsonString);
      
      // Store the latest arm state data
      this.armStateData = armStateData;
      this.armStateData.last_update = Date.now();
      
      // Update visual indicators
      this.updateArmStateIndicators(armStateData);
      
      // Log debug information (can be removed in production)
      console.log('📥 Received arm state data:', {
        timestamp: armStateData.timestamp,
        left_active: armStateData.left_arm?.has_target,
        right_active: armStateData.right_arm?.has_target,
        left_force: armStateData.left_arm?.endeffector_force_magnitude,
        right_force: armStateData.right_arm?.endeffector_force_magnitude,
        participant: participant.identity
      });
      
      // Emit custom event for other components to listen to
      this.el.emit('armStateUpdated', { armState: armStateData });
      
    } catch (error) {
      console.error('❌ Failed to process arm state data:', error);
      window.LiveKitUtils.logToVR('ERROR: Failed to process arm state data - ' + error.message);
    }
  },
  
  // Public method to get latest arm state data
  getArmState: function () {
    return this.armStateData;
  },
  
  // Public method to check if arm state data is recent
  isArmStateRecent: function (maxAgeMs = 1000) {
    if (!this.armStateData.last_update) return false;
    return (Date.now() - this.armStateData.last_update) < maxAgeMs;
  }
});

// Auto-add the component to the scene when DOM is loaded
document.addEventListener('DOMContentLoaded', (event) => {
  const scene = document.querySelector('a-scene');
  
  if (scene) {
    // Add arm-state-receiver component when scene is loaded
    console.log('🔄 Scene loaded status for arm state receiver:', scene.hasLoaded);
    if (scene.hasLoaded) {
      scene.setAttribute('arm-state-receiver', '');
      console.log('✅ arm-state-receiver component added immediately.');
    } else {
      console.log('⏳ Waiting for scene to load for arm state receiver...');
      scene.addEventListener('loaded', () => {
        scene.setAttribute('arm-state-receiver', '');
        console.log('✅ arm-state-receiver component added after scene loaded.');
      });
    }
  } else {
    console.error('A-Frame scene not found for arm state receiver!');
  }
  
  console.log('🤖 Arm State Receiver initialized and ready.');
}); 