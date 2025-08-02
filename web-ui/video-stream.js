// This component receives the video stream from the Python camera streamer
AFRAME.registerComponent('teleop-video-streamer', {
  schema: {
    roomName: { type: 'string', default: 'test_room' },
    participantIdentity: { type: 'string', default: 'vr-viewer' },
    authServerPort: { type: 'number', default: 5050 },
    debug: { type: 'boolean', default: false },
  },

  init: function () {
    console.log('🚀 [INIT] Teleop video streamer component initialized.');
    console.log('🚀 [INIT] User agent:', navigator.userAgent);
    console.log('🚀 [INIT] Window location:', window.location.href);

    this.room = null;
    this.videoElement = null;
    this.debugCounter = 0;
    this.wasInVR = false;

    // Create debug text display for VR
    if (this.data.debug) {
      this.createVrLogDisplay();
      console.log('🚀 [INIT] VR log display created');
    }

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
      console.log('🥽 [VR] ENTERED VR MODE - this is when freezing might happen');
      console.log('🥽 [VR] Video element state:', {
        paused: this.videoElement?.paused,
        width: this.videoElement?.videoWidth,
        height: this.videoElement?.videoHeight,
        readyState: this.videoElement?.readyState
      });
      console.log('🥽 [VR] Rendering state:', {
        isRendering: this.isRendering,
        hasLeftCanvas: !!this.leftCanvas,
        hasRightCanvas: !!this.rightCanvas
      });
      
      // Set up a watchdog to detect if rendering stops
      this.setupRenderingWatchdog();
    });
    
    scene.addEventListener('exit-vr', () => {
      console.log('🥽 [VR] EXITED VR MODE');
      // Clear watchdog when exiting VR
      if (this.renderWatchdogInterval) {
        clearInterval(this.renderWatchdogInterval);
        this.renderWatchdogInterval = null;
      }
    });
  },

  setupRenderingWatchdog: function () {
    console.log('🥽 [VR] Setting up rendering watchdog to detect freezing');
    
    let lastFrameCount = this.debugCounter || 0;
    let stoppedCount = 0;
    
    this.renderWatchdogInterval = setInterval(() => {
      const currentFrameCount = this.debugCounter || 0;
      const framesDelta = currentFrameCount - lastFrameCount;
      
      if (framesDelta === 0 && this.isRendering) {
        stoppedCount++;
        console.log(`🥽 [VR] WATCHDOG: No frames rendered (${stoppedCount}/3)`);
        
        // Only restart after 3 consecutive seconds of no rendering
        // This gives the setTimeout-based approach time to work
        if (stoppedCount >= 3) {
          console.error('🥽 [VR] WATCHDOG: Rendering has STOPPED for 3+ seconds! Attempting to restart...');
          console.log('🥽 [VR] WATCHDOG: Current state:', {
            isRendering: this.isRendering,
            debugCounter: this.debugCounter,
            videoPaused: this.videoElement?.paused,
            videoWidth: this.videoElement?.videoWidth,
            videoHeight: this.videoElement?.videoHeight
          });
          
          // Try to restart rendering
          this.restartRenderingLoop();
          stoppedCount = 0; // Reset counter after restart attempt
        }
      } else {
        if (framesDelta > 0) {
          console.log(`🥽 [VR] WATCHDOG: Rendering OK - ${framesDelta} frames in last second`);
        }
        stoppedCount = 0; // Reset stopped counter when frames are rendered
      }
      
      lastFrameCount = currentFrameCount;
    }, 1000); // Check every second
  },

  restartRenderingLoop: function () {
    console.log('🥽 [VR] Attempting to restart rendering loop...');
    
    // Clear any existing timeouts before restarting
    if (this.vrRenderTimeout) {
      console.log('🥽 [VR] Clearing existing timeout before restart:', this.vrRenderTimeout);
      clearTimeout(this.vrRenderTimeout);
      this.vrRenderTimeout = null;
    }
    
    // Force stop current rendering
    this.isRendering = false;
    
    // Wait a moment then restart
    setTimeout(() => {
      console.log('🥽 [VR] Restarting rendering loop after VR context issue');
      this.debugCounter = 0; // Reset counter for fresh start
      this.startSplitRendering();
    }, 200); // Increase delay slightly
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
    console.log('📹 [VIDEO] Creating video element');
    
    // Create video element to display the stream
    this.videoElement = document.createElement('video');
    this.videoElement.autoplay = true;
    this.videoElement.playsInline = true;
    this.videoElement.muted = true; // Required for autoplay in many browsers
    this.videoElement.style.display = 'none'; // Hide the actual video element
    this.videoElement.id = 'livekit-video-' + Date.now();

    // Add comprehensive video event listeners for debugging
    this.addVideoEventListeners();

    // Add to document body (not A-Frame entity)
    document.body.appendChild(this.videoElement);
    console.log('📹 [VIDEO] Video element added to DOM with ID:', this.videoElement.id);

    // Create canvas elements for split video
    this.createSplitCanvases();

    // Set up video texture for A-Frame
    this.setupVideoTexture();
  },

  addVideoEventListeners: function () {
    const events = [
      'loadstart', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough',
      'playing', 'pause', 'ended', 'stalled', 'suspend', 'abort', 'error'
    ];

    events.forEach(eventName => {
      this.videoElement.addEventListener(eventName, () => {
        console.log(`📹 [VIDEO_EVENT] ${eventName} - dimensions: ${this.videoElement.videoWidth}x${this.videoElement.videoHeight}, readyState: ${this.videoElement.readyState}, paused: ${this.videoElement.paused}`);
      });
    });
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
    console.log('🎨 [CANVAS] Creating split canvases');
    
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
    
    console.log('🎨 [CANVAS] Canvas elements created and added to DOM:', {
      leftId: this.leftCanvas.id,
      rightId: this.rightCanvas.id
    });
    
    // Get canvas contexts
    this.leftCtx = this.leftCanvas.getContext('2d');
    this.rightCtx = this.rightCanvas.getContext('2d');
    
    console.log('🎨 [CANVAS] Canvas contexts obtained:', {
      leftCtx: !!this.leftCtx,
      rightCtx: !!this.rightCtx
    });
    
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
    if (this.isRendering) {
      console.log('🔄 [RENDER] Already rendering, skipping start');
      return;
    }
    
    console.log('🔄 [RENDER] Starting split rendering loop');
    this.isRendering = true;
    this.debugCounter = 0;
    
    // Get references to the planes for texture updates
    const leftVideoPlane = document.querySelector('#leftVideoPlane');
    const rightVideoPlane = document.querySelector('#rightVideoPlane');
    
    console.log('🔄 [RENDER] Video planes found:', {
      leftPlane: !!leftVideoPlane,
      rightPlane: !!rightVideoPlane
    });
    
    const renderFrame = () => {
      // Add frame entry logging to track if requestAnimationFrame stops working
      if (this.debugCounter % 30 === 0) { // Log every half second
        console.log(`🔄 [RENDER] Frame callback called - counter: ${this.debugCounter}`);
      }
      
      if (!this.isRendering || this.videoElement.paused || this.videoElement.ended) {
        console.log('🔄 [RENDER] Stopping render loop:', {
          isRendering: this.isRendering,
          paused: this.videoElement.paused,
          ended: this.videoElement.ended
        });
        
        // Clear any pending timeouts
        if (this.vrRenderTimeout) {
          clearTimeout(this.vrRenderTimeout);
          this.vrRenderTimeout = null;
        }
        return;
      }
      
      this.debugCounter++;
      
      // Add detailed logging to see what's happening in each frame
      if (this.debugCounter <= 5 || this.debugCounter % 60 === 0) {
        console.log(`🔄 [RENDER] Processing frame ${this.debugCounter}...`);
      }
      
      // Log every 60 frames (about once per second at 60fps)
      if (this.debugCounter % 60 === 0) {
        console.log(`🔄 [RENDER] Frame ${this.debugCounter} - Video: ${this.videoElement.videoWidth}x${this.videoElement.videoHeight}, canvas: ${this.leftCanvas.width}x${this.leftCanvas.height}`);
      }
      
      if (this.debugCounter <= 5) {
        console.log(`🔄 [RENDER] Video check: ${this.videoElement.videoWidth}x${this.videoElement.videoHeight}`);
      }
      
      if (this.videoElement.videoWidth > 0 && this.videoElement.videoHeight > 0) {
        const halfWidth = this.videoElement.videoWidth / 2;
        const height = this.videoElement.videoHeight;
        
        if (this.debugCounter <= 5) {
          console.log(`🔄 [RENDER] About to draw to canvas...`);
        }
        
        try {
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
          
          if (this.debugCounter <= 5) {
            console.log(`🔄 [RENDER] Canvas drawing completed, updating textures...`);
          }
          
          // Force A-Frame to update the textures
          this.updateAFrameTextures(leftVideoPlane, rightVideoPlane);
          
          if (this.debugCounter <= 5) {
            console.log(`🔄 [RENDER] Texture update completed, about to schedule next frame...`);
          }
          
        } catch (error) {
          console.error('🔄 [RENDER] Error during canvas drawing:', error);
          // Log detailed state when error occurs
          console.log('🔄 [RENDER] Error state:', {
            videoWidth: this.videoElement.videoWidth,
            videoHeight: this.videoElement.videoHeight,
            canvasWidth: this.leftCanvas.width,
            canvasHeight: this.leftCanvas.height,
            hasLeftCtx: !!this.leftCtx,
            hasRightCtx: !!this.rightCtx
          });
          // Don't return here - continue trying to render
        }
      } else {
        // Log when video has no dimensions - this might indicate when freezing starts
        if (this.debugCounter % 30 === 0) { // Log every half second
          console.log('🔄 [RENDER] Video has no dimensions - might be frozen:', {
            width: this.videoElement.videoWidth,
            height: this.videoElement.videoHeight,
            readyState: this.videoElement.readyState,
            paused: this.videoElement.paused
          });
        }
      }
      
      // Check if we're in VR mode and use appropriate scheduling
      const scene = document.querySelector('a-scene');
      const isInVR = scene && scene.is('vr-mode');
      
      // Always log the VR status for debugging
      if (this.debugCounter <= 5) {
        console.log(`🔄 [RENDER] VR mode check: ${isInVR}, scene exists: ${!!scene}`);
      }
      
      // Log when we switch scheduling methods
      if (isInVR && !this.wasInVR) {
        console.log('🔄 [RENDER] Switching to setTimeout-based rendering for VR mode');
        this.wasInVR = true;
      } else if (!isInVR && this.wasInVR) {
        console.log('🔄 [RENDER] Switching back to requestAnimationFrame for desktop mode');
        this.wasInVR = false;
      }
      
      // Try a different approach - always use setTimeout in VR environment
      // Let's detect VR by checking user agent since scene.is('vr-mode') might not work reliably
      const isVRBrowser = navigator.userAgent.includes('Quest') || navigator.userAgent.includes('VR');
      const useSetTimeout = isInVR || isVRBrowser;
      
      if (this.debugCounter <= 5) {
        console.log(`🔄 [RENDER] Scheduling method: ${useSetTimeout ? 'setTimeout' : 'requestAnimationFrame'}`, {
          isInVR,
          isVRBrowser,
          userAgent: navigator.userAgent.includes('Quest')
        });
      }
      
      if (useSetTimeout) {
        // In VR mode, requestAnimationFrame might not work properly
        // Use setTimeout as a fallback
        if (this.debugCounter <= 5 || this.debugCounter % 60 === 0) {
          console.log('🔄 [RENDER] Using setTimeout scheduling for VR mode');
        }
        // Clear any existing timeout before setting a new one
        if (this.vrRenderTimeout) {
          clearTimeout(this.vrRenderTimeout);
        }
        
        try {
          this.vrRenderTimeout = setTimeout(renderFrame, 16); // ~60fps
          if (this.debugCounter <= 5) {
            console.log(`🔄 [RENDER] setTimeout scheduled with ID: ${this.vrRenderTimeout}`);
          }
        } catch (error) {
          console.error('🔄 [RENDER] ERROR: setTimeout failed!', error);
        }
      } else {
        // Use requestAnimationFrame for desktop mode
        try {
          const rafId = requestAnimationFrame(renderFrame);
          if (this.debugCounter % 60 === 0) {
            console.log(`🔄 [RENDER] requestAnimationFrame scheduled with ID: ${rafId}`);
          }
        } catch (error) {
          console.error('🔄 [RENDER] ERROR: requestAnimationFrame failed!', error);
          // Try to recover by using setTimeout instead
          console.log('🔄 [RENDER] Attempting to recover with setTimeout...');
          setTimeout(renderFrame, 16); // ~60fps
        }
      }
    };
    
    renderFrame();
  },

  updateAFrameTextures: function (leftPlane, rightPlane) {
    // Tell A-Frame/Three.js that the canvas textures have been updated
    try {
      let leftUpdated = false;
      let rightUpdated = false;
      
      if (leftPlane && leftPlane.getObject3D('mesh')) {
        const leftMaterial = leftPlane.getObject3D('mesh').material;
        if (leftMaterial && leftMaterial.map) {
          leftMaterial.map.needsUpdate = true;
          leftUpdated = true;
        }
      }
      
      if (rightPlane && rightPlane.getObject3D('mesh')) {
        const rightMaterial = rightPlane.getObject3D('mesh').material;
        if (rightMaterial && rightMaterial.map) {
          rightMaterial.map.needsUpdate = true;
          rightUpdated = true;
        }
      }
      
      // Log texture update failures - these might indicate when VR breaks
      if (!leftUpdated || !rightUpdated) {
        if (this.debugCounter % 30 === 0) { // Log every half second when failing
          console.log('🖼️ [TEXTURE] Texture update failed:', {
            leftUpdated,
            rightUpdated,
            leftPlaneExists: !!leftPlane,
            rightPlaneExists: !!rightPlane,
            leftMesh: !!(leftPlane && leftPlane.getObject3D('mesh')),
            rightMesh: !!(rightPlane && rightPlane.getObject3D('mesh'))
          });
        }
      }
      
    } catch (error) {
      console.error('🖼️ [TEXTURE] Error updating textures:', error);
    }
  },

  applyVideoTexture: function () {
    console.log('🖼️ [TEXTURE] Applying video textures to A-Frame planes');
    
    // Get references to the video planes
    const leftVideoPlane = document.querySelector('#leftVideoPlane');
    const rightVideoPlane = document.querySelector('#rightVideoPlane');
    
    if (!leftVideoPlane || !rightVideoPlane) {
      console.error('🖼️ [TEXTURE] Could not find video planes!', {
        leftExists: !!leftVideoPlane,
        rightExists: !!rightVideoPlane
      });
      return;
    }

    // Apply video as texture to the A-Frame planes
    const dimensions = `${this.videoElement.videoWidth}x${this.videoElement.videoHeight}`;
    console.log('🖼️ [TEXTURE] Video dimensions and state:', {
      dimensions,
      readyState: this.videoElement.readyState,
      paused: this.videoElement.paused,
      currentTime: this.videoElement.currentTime
    });

    // Add visual feedback for debugging
    if (
      this.videoElement.videoWidth === 0 ||
      this.videoElement.videoHeight === 0
    ) {
      console.log('🖼️ [TEXTURE] WARNING: Video has no dimensions! Setting fallback colors');
      // Set a temporary red color to indicate issues
      leftVideoPlane.setAttribute('material', { color: 'red' });
      rightVideoPlane.setAttribute('material', { color: 'blue' });
    } else {
      console.log('🖼️ [TEXTURE] Applying canvas textures to planes:', {
        leftCanvasId: this.leftCanvas.id,
        rightCanvasId: this.rightCanvas.id,
        leftCanvasSize: `${this.leftCanvas.width}x${this.leftCanvas.height}`,
        rightCanvasSize: `${this.rightCanvas.width}x${this.rightCanvas.height}`
      });
      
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
      
      console.log('🖼️ [TEXTURE] Split video textures applied successfully');
    }
  },

  connectToRoom: async function () {
    try {
      console.log('🌐 [LIVEKIT] Starting room connection');
      
      // Get token and LiveKit URL from Python backend
      const response = await this.getToken();
      const { token, livekit_url } = response;

      this.room = new window.LiveKitClient.Room();
      console.log('🌐 [LIVEKIT] Created LiveKit room instance');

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

      console.log('🌐 [LIVEKIT] Event listeners attached');

      // Connect to the room using the URL from the API
      console.log(`🌐 [LIVEKIT] Connecting to room: ${this.roomName} with URL: ${livekit_url}`);
      await this.room.connect(livekit_url, token);
      console.log(`🌐 [LIVEKIT] Successfully connected to room: ${this.roomName}`);
    } catch (error) {
      console.error(`🌐 [LIVEKIT] Failed to connect to room ${this.roomName}:`, error);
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
    console.log(`🎬 [TRACK] Track subscribed: ${track.kind} from ${participant.identity}`);
    console.log('🎬 [TRACK] Track details:', {
      kind: track.kind,
      sid: track.sid,
      enabled: track.enabled,
      muted: track.muted
    });

    if (track.kind === 'video') {
      console.log('🎬 [TRACK] Processing video track');
      
      // Attach video track to our video element
      track.attach(this.videoElement);
      console.log('🎬 [TRACK] Video track attached to element');

      // Add track-level event listeners
      track.on('muted', () => {
        console.log('🎬 [TRACK] Video track MUTED - this might cause freezing!');
      });
      
      track.on('unmuted', () => {
        console.log('🎬 [TRACK] Video track UNMUTED');
      });

      track.on('ended', () => {
        console.log('🎬 [TRACK] Video track ENDED');
      });

      // Force video to play and apply texture
      setTimeout(() => {
        console.log('🎬 [TRACK] Attempting to start video playback');
        this.videoElement
          .play()
          .then(() => {
            console.log('🎬 [TRACK] Video playback started successfully');
            console.log('🎬 [TRACK] Video element state after play:', {
              paused: this.videoElement.paused,
              currentTime: this.videoElement.currentTime,
              duration: this.videoElement.duration,
              readyState: this.videoElement.readyState
            });
            this.applyVideoTexture();
            this.startSplitRendering();
          })
          .catch((err) => {
            console.error('🎬 [TRACK] Video playback failed:', err);
          });
      }, 100);
    }
  },

  handleTrackUnsubscribed: function (track, publication, participant) {
    console.log(`🎬 [TRACK] Track unsubscribed: ${track.kind} from ${participant.identity}`);
    console.log('🎬 [TRACK] This might cause video freezing if it happens unexpectedly!');

    if (track.kind === 'video') {
      console.log('🎬 [TRACK] Detaching video track');
      // Detach video track
      track.detach();
      console.log('🎬 [TRACK] Video track detached');
    }
  },

  handleConnected: function () {
    console.log('🌐 [LIVEKIT] Connected to LiveKit room - video should start soon');
  },

  handleDisconnect: function () {
    console.log('🌐 [LIVEKIT] Disconnected from LiveKit room - video will stop!');
    // This is critical - if disconnection happens when VR starts, that's the issue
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