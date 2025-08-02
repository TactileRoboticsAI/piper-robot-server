// This component receives the video stream from the Python camera streamer
AFRAME.registerComponent('teleop-video-streamer', {
  schema: {
    roomName: { type: 'string', default: 'test_room' },
    participantIdentity: { type: 'string', default: 'vr-viewer' },
    authServerPort: { type: 'number', default: 5050 },
    debug: { type: 'boolean', default: false },
  },

  init: function () {
    console.log('Teleop video streamer component initialized.');
    console.log('User agent:', navigator.userAgent);
    console.log('Window location:', window.location.href);

    this.room = null;
    this.videoElement = null;

    // Create debug text display for VR
    if (this.data.debug) {
      this.createVrLogDisplay();
      console.log('VR log display created');
    }

    this.roomName = this.data.roomName;
    this.participantIdentity = this.data.participantIdentity;

    // Create video element for the stream
    this.createVideoElement();

    // Start async initialization
    this.initializeAsync();
  },

  initializeAsync: async function () {
    try {
      console.log('Starting initialization...');

      // Wait for LiveKit to be available
      await this.waitForLiveKit();

      // Get token and connect
      await this.connectToRoom();
    } catch (error) {
      console.log('ERROR: Failed to initialize - ' + error.message);
      console.error('Failed to initialize video streamer:', error);
    }
  },
  waitForLiveKit: function () {
    return new Promise((resolve, reject) => {
      let attempts = 0;
      const maxAttempts = 50; // 5 seconds max

      const checkLiveKit = () => {
        attempts++;

        // Try different ways LiveKit might be available
        const liveKit =
          window.LiveKitClient ||
          window.LivekitClient || // Note: lowercase 'k'
          window.LiveKit ||
          (window.livekit && window.livekit.LiveKitClient);

        if (liveKit) {
          console.log('LiveKit client is available:', liveKit);
          window.LiveKitClient = liveKit; // Ensure it's available as LiveKitClient
          resolve();
        } else if (attempts >= maxAttempts) {
          console.error(
            'LiveKit client failed to load after',
            attempts,
            'attempts',
          );
          console.log(
            'Available window properties:',
            Object.keys(window).filter((k) => k.toLowerCase().includes('live')),
          );
          reject(new Error('LiveKit client not available'));
        } else {
          console.log(
            `Waiting for LiveKit client... (attempt ${attempts}/${maxAttempts})`,
          );
          setTimeout(checkLiveKit, 100);
        }
      };
      checkLiveKit();
    });
  },

  createVideoElement: function () {
    // Create video element to display the stream
    this.videoElement = document.createElement('video');
    this.videoElement.autoplay = true;
    this.videoElement.playsInline = true;
    this.videoElement.muted = true; // Required for autoplay in many browsers
    this.videoElement.style.display = 'none'; // Hide the actual video element
    this.videoElement.id = 'livekit-video-' + Date.now();

    // Add to document body (not A-Frame entity)
    document.body.appendChild(this.videoElement);

    // Create canvas elements for split video
    this.createSplitCanvases();

    // Set up video texture for A-Frame
    this.setupVideoTexture();
  },

  createVrLogDisplay: function () {
    // Create a text element to show debug info in VR
    const vrLogEntity = document.createElement('a-text');
    vrLogEntity.id = 'vr-log';
    vrLogEntity.setAttribute('value', 'Debug Log:\n');
    vrLogEntity.setAttribute('position', '0 2 -2');
    vrLogEntity.setAttribute('align', 'center');
    vrLogEntity.setAttribute('color', '#00ff00');
    vrLogEntity.setAttribute('scale', '0.3 0.3 0.3');
    document.querySelector('a-scene').appendChild(vrLogEntity);
  },

  logToVR: function (message) {
    if (this.data.debug) {
      const vrLogEntity = document.querySelector('#vr-log');
      if (vrLogEntity) {
        const currentValue = vrLogEntity.getAttribute('value');
        const lines = currentValue.split('\n');
        lines.push(`${new Date().toLocaleTimeString()}: ${message}`);
        // Keep only last 10 lines
        if (lines.length > 11) lines.splice(1, 1);
        vrLogEntity.setAttribute('value', lines.join('\n'));
      }
      console.log(message); // Also log normally
    }
  },

  createSplitCanvases: function () {
    // Create canvas elements for left and right video halves
    this.leftCanvas = document.createElement('canvas');
    this.rightCanvas = document.createElement('canvas');
    
    this.leftCanvas.id = 'left-video-canvas-' + Date.now();
    this.rightCanvas.id = 'right-video-canvas-' + Date.now();
    
    this.leftCanvas.style.display = 'none';
    this.rightCanvas.style.display = 'none';
    
    // Add to document body
    document.body.appendChild(this.leftCanvas);
    document.body.appendChild(this.rightCanvas);
    
    // Get canvas contexts
    this.leftCtx = this.leftCanvas.getContext('2d');
    this.rightCtx = this.rightCanvas.getContext('2d');
    
    this.isRendering = false;
  },

  setupVideoTexture: function () {
    // Wait for video to be ready then apply as texture
    this.videoElement.addEventListener('loadeddata', () => {
      console.log('Video data loaded, applying texture');
      this.setupCanvasDimensions();
      this.applyVideoTexture();
    });

    this.videoElement.addEventListener('playing', () => {
      console.log('Video is playing');
      this.setupCanvasDimensions();
      this.applyVideoTexture();
      this.startSplitRendering();
    });
  },

  setupCanvasDimensions: function () {
    if (this.videoElement.videoWidth > 0 && this.videoElement.videoHeight > 0) {
      const halfWidth = this.videoElement.videoWidth / 2;
      const height = this.videoElement.videoHeight;
      
      // Set canvas dimensions for each half
      this.leftCanvas.width = halfWidth;
      this.leftCanvas.height = height;
      this.rightCanvas.width = halfWidth;
      this.rightCanvas.height = height;
      
      console.log(`Canvas dimensions set: ${halfWidth}x${height} each`);
    }
  },

  startSplitRendering: function () {
    if (this.isRendering) return;
    
    this.isRendering = true;
    
    // Get references to the planes for texture updates
    const leftVideoPlane = document.querySelector('#leftVideoPlane');
    const rightVideoPlane = document.querySelector('#rightVideoPlane');
    
    const renderFrame = () => {
      if (!this.isRendering || this.videoElement.paused || this.videoElement.ended) {
        return;
      }
      
      if (this.videoElement.videoWidth > 0 && this.videoElement.videoHeight > 0) {
        const halfWidth = this.videoElement.videoWidth / 2;
        const height = this.videoElement.videoHeight;
        
        // Draw left half of video to left canvas
        this.leftCtx.drawImage(
          this.videoElement,
          0, 0, halfWidth, height,  // source: left half
          0, 0, halfWidth, height   // destination: full left canvas
        );
        
        // Draw right half of video to right canvas
        this.rightCtx.drawImage(
          this.videoElement,
          halfWidth, 0, halfWidth, height,  // source: right half
          0, 0, halfWidth, height           // destination: full right canvas
        );
        
        // Force A-Frame to update the textures
        this.updateAFrameTextures(leftVideoPlane, rightVideoPlane);
      }
      
      requestAnimationFrame(renderFrame);
    };
    
    renderFrame();
  },

  updateAFrameTextures: function (leftPlane, rightPlane) {
    // Tell A-Frame/Three.js that the canvas textures have been updated
    if (leftPlane && leftPlane.getObject3D('mesh')) {
      const leftMaterial = leftPlane.getObject3D('mesh').material;
      if (leftMaterial && leftMaterial.map) {
        leftMaterial.map.needsUpdate = true;
      }
    }
    
    if (rightPlane && rightPlane.getObject3D('mesh')) {
      const rightMaterial = rightPlane.getObject3D('mesh').material;
      if (rightMaterial && rightMaterial.map) {
        rightMaterial.map.needsUpdate = true;
      }
    }
  },

  applyVideoTexture: function () {
    // Get references to the video planes
    const leftVideoPlane = document.querySelector('#leftVideoPlane');
    const rightVideoPlane = document.querySelector('#rightVideoPlane');
    
    if (!leftVideoPlane || !rightVideoPlane) {
      console.error('Could not find video planes');
      return;
    }

    // Apply video as texture to the A-Frame planes
    const dimensions = `${this.videoElement.videoWidth}x${this.videoElement.videoHeight}`;
    console.log(
      `Applying split texture: ${dimensions}, ready: ${this.videoElement.readyState}, paused: ${this.videoElement.paused}`,
    );

    // Add visual feedback for debugging
    if (
      this.videoElement.videoWidth === 0 ||
      this.videoElement.videoHeight === 0
    ) {
      console.log('WARNING: Video has no dimensions!');
      // Set a temporary red color to indicate issues
      leftVideoPlane.setAttribute('material', { color: 'red' });
      rightVideoPlane.setAttribute('material', { color: 'blue' });
    } else {
      // Apply left canvas to left plane
      leftVideoPlane.setAttribute('material', {
        shader: 'flat',
        src: `#${this.leftCanvas.id}`,
        transparent: false,
      });

      // Apply right canvas to right plane  
      rightVideoPlane.setAttribute('material', {
        shader: 'flat',
        src: `#${this.rightCanvas.id}`,
        transparent: false,
      });
      
      console.log('Split video textures applied successfully');
    }
  },

  connectToRoom: async function () {
    try {
      // Get token and LiveKit URL from Python backend
      const response = await this.getToken();
      const { token, livekit_url } = response;

      this.room = new window.LiveKitClient.Room();
      console.log(`Created LiveKit room`);

      // Set up event listeners
      this.room
        .on(
          window.LiveKitClient.RoomEvent.TrackSubscribed,
          this.handleTrackSubscribed.bind(this),
        )
        .on(
          window.LiveKitClient.RoomEvent.TrackUnsubscribed,
          this.handleTrackUnsubscribed.bind(this),
        )
        .on(
          window.LiveKitClient.RoomEvent.Disconnected,
          this.handleDisconnect.bind(this),
        )
        .on(
          window.LiveKitClient.RoomEvent.Connected,
          this.handleConnected.bind(this),
        );

      // Connect to the room using the URL from the API
      console.log(
        `Connecting to room with livekit url: ${livekit_url} and token: ${token} (room name: ${this.roomName})`,
      );
      await this.room.connect(livekit_url, token);
      console.log(`Connected to room: ${this.roomName}`);
    } catch (error) {
      console.log(
        `ERROR: Failed to connect to LiveKit room ${this.roomName} - ${error.message}`,
      );
      console.error('Failed to connect to LiveKit room:', error);
    }
  },

  getToken: async function () {
    try {
      const isVR =
        navigator.xr &&
        (await navigator.xr
          .isSessionSupported('immersive-vr')
          .catch(() => false));
      if (!isVR) {
        throw new Error(
          'VR session not detected. Camera streaming is only supported in the VR experience.',
        );
      }

      const authUrl = `https://${window.location.hostname}:${this.data.authServerPort}/api/subscriber-token`;
      console.log(`Getting token from: ${authUrl} (VR: ${isVR})`);

      const response = await fetch(authUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          room_name: this.roomName,
          participant_identity: this.participantIdentity,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'Unknown error');
        throw new Error(
          `HTTP error! status: ${response.status}, body: ${errorText}`,
        );
      }

      const data = await response.json();
      return data;
    } catch (error) {
      console.log(`ERROR: Token request failed - ${error.message}`);
      console.error('Failed to get token:', error);
      throw error;
    }
  },

  handleTrackSubscribed: function (track, publication, participant) {
    console.log(
      `Track subscribed: ${track.kind} from ${participant.identity}`,
    );

    if (track.kind === 'video') {
      // Attach video track to our video element
      track.attach(this.videoElement);
      console.log('Video track attached');

      // Force video to play and apply texture
      setTimeout(() => {
        this.videoElement
          .play()
          .then(() => {
            console.log('Video playback started');
            this.applyVideoTexture();
          })
          .catch((err) => {
            console.log('ERROR: Video playback failed - ' + err.message);
          });
      }, 100);
    }
  },

  handleTrackUnsubscribed: function (track, publication, participant) {
    console.log(
      'Track unsubscribed:',
      track.kind,
      'from participant:',
      participant.identity,
    );

    if (track.kind === 'video') {
      // Detach video track
      track.detach();
    }
  },

  handleConnected: function () {
    console.log('Connected to LiveKit room');
  },

  handleDisconnect: function () {
    console.log('Disconnected from LiveKit room');
  },

  remove: function () {
    // Stop rendering loop
    this.isRendering = false;

    // Clean up LiveKit room connection
    if (this.room) {
      this.room.disconnect();
      this.room = null;
    }

    // Clean up video element
    if (this.videoElement) {
      // Remove video element from DOM
      if (this.videoElement.parentNode) {
        this.videoElement.parentNode.removeChild(this.videoElement);
      }
      this.videoElement = null;
    }

    // Clean up canvas elements
    if (this.leftCanvas) {
      if (this.leftCanvas.parentNode) {
        this.leftCanvas.parentNode.removeChild(this.leftCanvas);
      }
      this.leftCanvas = null;
      this.leftCtx = null;
    }

    if (this.rightCanvas) {
      if (this.rightCanvas.parentNode) {
        this.rightCanvas.parentNode.removeChild(this.rightCanvas);
      }
      this.rightCanvas = null;
      this.rightCtx = null;
    }
  },
});


AFRAME.registerComponent('stereo', {
      schema: {
        eye: { type: 'string', default: "left"},
      },

       update: function(oldData){
            var object3D = this.el.object3D.children[0];
            var data = this.data;

            if(data.eye === "both"){
              object3D.layers.set(0);
            }
            else{
              object3D.layers.set(data.eye === 'left' ? 1:2);
            }
       },
});