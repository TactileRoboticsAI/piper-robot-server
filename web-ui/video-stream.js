// This component receives the video stream from the Python camera streamer
AFRAME.registerComponent('teleop-video-streamer', {
  schema: {
    roomName: { type: 'string', default: 'test_room' },
    participantIdentity: { type: 'string', default: 'vr-viewer' },
    authServerPort: { type: 'number', default: 5050 },
  },

  init: function () {
    this.room = null;
    this.videoElement = null;

    this.roomName = this.data.roomName;
    this.participantIdentity = this.data.participantIdentity;

    // Set up VR mode listeners early
    this.setupVRListeners();

    // Create video element for the stream
    this.createVideoElement();

    // Start async initialization
    this.initializeAsync();
  },

  setupVRListeners: function () {
    const scene = document.querySelector('a-scene');
    
    scene.addEventListener('enter-vr', () => {
      console.log('Entered VR Mode');
      this.setupRenderingWatchdog();
    });
    
    scene.addEventListener('exit-vr', () => {
      console.log('Exited VR Mode');
      if (this.renderWatchdogInterval) {
        clearInterval(this.renderWatchdogInterval);
        this.renderWatchdogInterval = null;
      }
    });
  },

  setupRenderingWatchdog: function () {
    let lastFrameCount = this.debugCounter || 0;
    let stoppedCount = 0;
    
    this.renderWatchdogInterval = setInterval(() => {
      const currentFrameCount = this.debugCounter || 0;
      const framesDelta = currentFrameCount - lastFrameCount;
      
      if (framesDelta === 0 && this.isRendering) {
        stoppedCount++;
        
        if (stoppedCount >= 3) {
          console.error('Rendering stopped for 3+ seconds, attempting restart...');
          this.restartRenderingLoop();
          stoppedCount = 0;
        }
      } else {
        stoppedCount = 0;
      }
      
      lastFrameCount = currentFrameCount;
    }, 1000);
  },

  restartRenderingLoop: function () {
    // Clear any existing timeouts before restarting
    if (this.vrRenderTimeout) {
      clearTimeout(this.vrRenderTimeout);
      this.vrRenderTimeout = null;
    }
    
    // Force stop current rendering
    this.isRendering = false;
    
    // Wait a moment then restart
    setTimeout(() => {
      this.debugCounter = 0;
      this.startSplitRendering();
    }, 200);
  },

  initializeAsync: async function () {
    try {
      await this.waitForLiveKit();
      await this.connectToRoom();
    } catch (error) {
      console.error('Failed to initialize video streamer:', error);
    }
  },

  waitForLiveKit: function () {
    return new Promise((resolve, reject) => {
      let attempts = 0;
      const maxAttempts = 50;

      const checkLiveKit = () => {
        attempts++;

        const liveKit =
          window.LiveKitClient ||
          window.LivekitClient ||
          window.LiveKit ||
          (window.livekit && window.livekit.LiveKitClient);

        if (liveKit) {
          window.LiveKitClient = liveKit;
          resolve();
        } else if (attempts >= maxAttempts) {
          reject(new Error('LiveKit client not available'));
        } else {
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
    this.videoElement.muted = true;
    this.videoElement.style.display = 'none';
    this.videoElement.id = 'livekit-video-' + Date.now();

    // Add essential video event listeners
    this.videoElement.addEventListener('error', (e) => {
      console.error('Video error:', e);
    });

    this.videoElement.addEventListener('stalled', () => {
      console.warn('Video stalled');
    });

    // Add to document body
    document.body.appendChild(this.videoElement);

    // Create canvas elements for split video
    this.createSplitCanvases();

    // Set up video texture for A-Frame
    this.setupVideoTexture();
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
    this.videoElement.addEventListener('loadeddata', () => {
      this.setupCanvasDimensions();
      this.applyVideoTexture();
    });

    this.videoElement.addEventListener('playing', () => {
      this.setupCanvasDimensions();
      this.applyVideoTexture();
      this.startSplitRendering();
    });
  },

  setupCanvasDimensions: function () {
    if (this.videoElement.videoWidth > 0 && this.videoElement.videoHeight > 0) {
      const halfWidth = this.videoElement.videoWidth / 2;
      const height = this.videoElement.videoHeight;
      
      this.leftCanvas.width = halfWidth;
      this.leftCanvas.height = height;
      this.rightCanvas.width = halfWidth;
      this.rightCanvas.height = height;
    }
  },

  startSplitRendering: function () {
    if (this.isRendering) {
      return;
    }
    
    this.isRendering = true;
    this.debugCounter = 0;
    
    // Get references to the planes for texture updates
    const leftVideoPlane = document.querySelector('#leftVideoPlane');
    const rightVideoPlane = document.querySelector('#rightVideoPlane');
    
    const renderFrame = () => {
      if (!this.isRendering || this.videoElement.paused || this.videoElement.ended) {
        if (this.vrRenderTimeout) {
          clearTimeout(this.vrRenderTimeout);
          this.vrRenderTimeout = null;
        }
        return;
      }
      
      this.debugCounter++;
      
      if (this.videoElement.videoWidth > 0 && this.videoElement.videoHeight > 0) {
        const halfWidth = this.videoElement.videoWidth / 2;
        const height = this.videoElement.videoHeight;
        
        try {
          // Draw left half of video to left canvas
          this.leftCtx.drawImage(
            this.videoElement,
            0, 0, halfWidth, height,
            0, 0, halfWidth, height
          );
          
          // Draw right half of video to right canvas
          this.rightCtx.drawImage(
            this.videoElement,
            halfWidth, 0, halfWidth, height,
            0, 0, halfWidth, height
          );
          
          // Force A-Frame to update the textures
          this.updateAFrameTextures(leftVideoPlane, rightVideoPlane);
          
        } catch (error) {
          console.error('Canvas drawing error:', error);
        }
      }
      
      // Use setTimeout for consistent rendering in both VR and desktop
      if (this.vrRenderTimeout) {
        clearTimeout(this.vrRenderTimeout);
      }
      
      try {
        this.vrRenderTimeout = setTimeout(renderFrame, 16); // ~60fps
      } catch (error) {
        console.error('setTimeout failed:', error);
      }
    };
    
    renderFrame();
  },

  updateAFrameTextures: function (leftPlane, rightPlane) {
    try {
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
    } catch (error) {
      console.error('Texture update error:', error);
    }
  },

  applyVideoTexture: function () {
    const leftVideoPlane = document.querySelector('#leftVideoPlane');
    const rightVideoPlane = document.querySelector('#rightVideoPlane');
    
    if (!leftVideoPlane || !rightVideoPlane) {
      console.error('Could not find video planes');
      return;
    }

    if (this.videoElement.videoWidth === 0 || this.videoElement.videoHeight === 0) {
      // Set fallback colors to indicate issues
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
    }
  },

  connectToRoom: async function () {
    try {
      const response = await this.getToken();
      const { token, livekit_url } = response;

      this.room = new window.LiveKitClient.Room();

      // Set up event listeners
      this.room
        .on(window.LiveKitClient.RoomEvent.TrackSubscribed, this.handleTrackSubscribed.bind(this))
        .on(window.LiveKitClient.RoomEvent.TrackUnsubscribed, this.handleTrackUnsubscribed.bind(this))
        .on(window.LiveKitClient.RoomEvent.Disconnected, this.handleDisconnect.bind(this))
        .on(window.LiveKitClient.RoomEvent.Connected, this.handleConnected.bind(this));

      await this.room.connect(livekit_url, token);
      console.log('Connected to LiveKit room');
    } catch (error) {
      console.error('Failed to connect to room:', error);
    }
  },

  getToken: async function () {
    try {
      const isVR = navigator.xr && (await navigator.xr.isSessionSupported('immersive-vr').catch(() => false));
      if (!isVR) {
        throw new Error('VR session not detected. Camera streaming is only supported in VR.');
      }

      const authUrl = `https://${window.location.hostname}:${this.data.authServerPort}/api/subscriber-token`;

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
        throw new Error(`HTTP error! status: ${response.status}, body: ${errorText}`);
      }

      return await response.json();
    } catch (error) {
      console.error('Token request failed:', error);
      throw error;
    }
  },

  handleTrackSubscribed: function (track, publication, participant) {
    if (track.kind === 'video') {
      track.attach(this.videoElement);

      // Add track-level event listeners
      track.on('muted', () => {
        console.warn('Video track muted');
      });
      
      track.on('unmuted', () => {
        console.log('Video track unmuted');
      });

      track.on('ended', () => {
        console.log('Video track ended');
      });

      // Force video to play and apply texture
      setTimeout(() => {
        this.videoElement
          .play()
          .then(() => {
            this.applyVideoTexture();
            this.startSplitRendering();
          })
          .catch((err) => {
            console.error('Video playback failed:', err);
          });
      }, 100);
    }
  },

  handleTrackUnsubscribed: function (track, publication, participant) {
    if (track.kind === 'video') {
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

    // Clean up VR render timeouts
    if (this.vrRenderTimeout) {
      clearTimeout(this.vrRenderTimeout);
      this.vrRenderTimeout = null;
    }

    // Clean up watchdog
    if (this.renderWatchdogInterval) {
      clearInterval(this.renderWatchdogInterval);
      this.renderWatchdogInterval = null;
    }

    // Clean up LiveKit room connection
    if (this.room) {
      this.room.disconnect();
      this.room = null;
    }

    // Clean up video element
    if (this.videoElement && this.videoElement.parentNode) {
      this.videoElement.parentNode.removeChild(this.videoElement);
      this.videoElement = null;
    }

    // Clean up canvas elements
    if (this.leftCanvas && this.leftCanvas.parentNode) {
      this.leftCanvas.parentNode.removeChild(this.leftCanvas);
      this.leftCanvas = null;
      this.leftCtx = null;
    }

    if (this.rightCanvas && this.rightCanvas.parentNode) {
      this.rightCanvas.parentNode.removeChild(this.rightCanvas);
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