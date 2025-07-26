// LiveKit VR Livestream Viewer
// Integrates LiveKit WebRTC streaming with A-Frame VR

class VRLivestreamViewer {
  constructor() {
    this.room = null;
    this.connected = false;
    this.videoTrack = null;
    this.latencyStats = {
      rtt: 0,
      jitter: 0,
      bitrate: 0,
      packetsLost: 0,
      framesDecoded: 0,
      lastStatsTime: 0,
    };

    // Performance monitoring
    this.performanceMonitor = new PerformanceMonitor();

    // Initialize after DOM loads
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => this.init());
    } else {
      this.init();
    }
  }

  init() {
    console.log('🎥 Initializing VR Livestream Viewer');

    // Setup UI event listeners
    this.setupUI();

    // Setup A-Frame components
    this.setupAFrameComponents();

    // Start performance monitoring
    this.startPerformanceMonitoring();

    // Auto-hide UI in VR mode
    this.setupVRModeHandling();
  }

  setupUI() {
    // Update UI elements references
    this.elements = {
      connectBtn: document.getElementById('connectBtn'),
      vrBtn: document.getElementById('vrBtn'),
      connectionStatus: document.getElementById('connectionStatus'),
      connectionText: document.getElementById('connectionText'),
      videoStatus: document.getElementById('videoStatus'),
      videoText: document.getElementById('videoText'),
      latencyDisplay: document.getElementById('latencyDisplay'),
      serverUrl: document.getElementById('serverUrl'),
      roomName: document.getElementById('roomName'),
      participantName: document.getElementById('participantName'),
      livestreamUI: document.getElementById('livestreamUI'),
    };

    // Load saved settings
    this.loadSettings();
  }

  setupAFrameComponents() {
    // Register custom A-Frame components
    this.registerControllerVisualizer();
    this.registerGrabbableComponent();
    this.registerLivestreamScene();
  }

  registerControllerVisualizer() {
    AFRAME.registerComponent('controller-visualizer', {
      schema: {
        hand: { type: 'string', default: 'left' },
      },

      init: function () {
        this.hand = this.data.hand;
        this.createCoordinateSystem();
        this.setupEventListeners();
      },

      createCoordinateSystem: function () {
        // Create XYZ coordinate system for controller
        const axisLength = 0.08;
        const axisRadius = 0.003;
        const arrowSize = 0.015;

        // X-axis (Red)
        const xAxis = document.createElement('a-cylinder');
        xAxis.setAttribute('height', axisLength);
        xAxis.setAttribute('radius', axisRadius);
        xAxis.setAttribute('color', '#ff0000');
        xAxis.setAttribute('position', `${axisLength / 2} 0 0`);
        xAxis.setAttribute('rotation', '0 0 90');
        this.el.appendChild(xAxis);

        const xArrow = document.createElement('a-cone');
        xArrow.setAttribute('height', arrowSize);
        xArrow.setAttribute('radius-bottom', axisRadius * 3);
        xArrow.setAttribute('radius-top', '0');
        xArrow.setAttribute('color', '#ff0000');
        xArrow.setAttribute('position', `${axisLength + arrowSize / 2} 0 0`);
        xArrow.setAttribute('rotation', '0 0 90');
        this.el.appendChild(xArrow);

        // Y-axis (Green)
        const yAxis = document.createElement('a-cylinder');
        yAxis.setAttribute('height', axisLength);
        yAxis.setAttribute('radius', axisRadius);
        yAxis.setAttribute('color', '#00ff00');
        yAxis.setAttribute('position', `0 ${axisLength / 2} 0`);
        this.el.appendChild(yAxis);

        const yArrow = document.createElement('a-cone');
        yArrow.setAttribute('height', arrowSize);
        yArrow.setAttribute('radius-bottom', axisRadius * 3);
        yArrow.setAttribute('radius-top', '0');
        yArrow.setAttribute('color', '#00ff00');
        yArrow.setAttribute('position', `0 ${axisLength + arrowSize / 2} 0`);
        this.el.appendChild(yArrow);

        // Z-axis (Blue)
        const zAxis = document.createElement('a-cylinder');
        zAxis.setAttribute('height', axisLength);
        zAxis.setAttribute('radius', axisRadius);
        zAxis.setAttribute('color', '#0000ff');
        zAxis.setAttribute('position', `0 0 ${axisLength / 2}`);
        zAxis.setAttribute('rotation', '90 0 0');
        this.el.appendChild(zAxis);

        const zArrow = document.createElement('a-cone');
        zArrow.setAttribute('height', arrowSize);
        zArrow.setAttribute('radius-bottom', axisRadius * 3);
        zArrow.setAttribute('radius-top', '0');
        zArrow.setAttribute('color', '#0000ff');
        zArrow.setAttribute('position', `0 0 ${axisLength + arrowSize / 2}`);
        zArrow.setAttribute('rotation', '90 0 0');
        this.el.appendChild(zArrow);

        console.log(`📍 Created coordinate system for ${this.hand} controller`);
      },

      setupEventListeners: function () {
        // Listen for controller events
        this.el.addEventListener('controllerconnected', (evt) => {
          console.log(`🎮 ${this.hand} controller connected`);
        });

        this.el.addEventListener('controllerdisconnected', (evt) => {
          console.log(`🎮 ${this.hand} controller disconnected`);
        });
      },

      tick: function () {
        // Update controller info display
        if (this.el.object3D.visible) {
          const pos = this.el.object3D.position;
          const rot = this.el.object3D.rotation;

          const infoEl = document.getElementById(`${this.hand}ControllerInfo`);
          if (infoEl) {
            const posText = `${pos.x.toFixed(2)}, ${pos.y.toFixed(
              2,
            )}, ${pos.z.toFixed(2)}`;
            const rotText = `${THREE.MathUtils.radToDeg(rot.x).toFixed(
              0,
            )}°, ${THREE.MathUtils.radToDeg(rot.y).toFixed(
              0,
            )}°, ${THREE.MathUtils.radToDeg(rot.z).toFixed(0)}°`;

            infoEl.setAttribute(
              'value',
              `${this.hand} Controller\nPos: ${posText}\nRot: ${rotText}`,
            );
          }
        }
      },
    });
  }

  registerGrabbableComponent() {
    AFRAME.registerComponent('grabbable', {
      init: function () {
        this.grabbed = false;
        this.grabber = null;
        this.originalPosition = this.el.getAttribute('position');

        // Listen for grip events on controllers
        document.addEventListener('gripdown', (evt) => {
          if (!this.grabbed) {
            const controller = evt.target;
            const distance = controller.object3D.position.distanceTo(
              this.el.object3D.position,
            );

            if (distance < 0.5) {
              // Within grabbing range
              this.grabbed = true;
              this.grabber = controller;
              console.log('📹 Video plane grabbed');
            }
          }
        });

        document.addEventListener('gripup', (evt) => {
          if (this.grabbed && evt.target === this.grabber) {
            this.grabbed = false;
            this.grabber = null;
            console.log('📹 Video plane released');
          }
        });
      },

      tick: function () {
        if (this.grabbed && this.grabber) {
          // Move the video plane with the controller
          const grabberPos = this.grabber.object3D.position;
          const grabberRot = this.grabber.object3D.rotation;

          this.el.setAttribute('position', {
            x: grabberPos.x,
            y: grabberPos.y + 0.5,
            z: grabberPos.z - 1,
          });

          this.el.setAttribute('rotation', {
            x: THREE.MathUtils.radToDeg(grabberRot.x),
            y: THREE.MathUtils.radToDeg(grabberRot.y),
            z: 0,
          });
        }
      },
    });
  }

  registerLivestreamScene() {
    AFRAME.registerComponent('livestream-scene', {
      init: function () {
        console.log('🌐 Livestream scene initialized');

        // Listen for VR mode changes
        this.el.addEventListener('enter-vr', () => {
          console.log('🥽 Entered VR mode');
          document.getElementById('livestreamUI').style.display = 'none';
        });

        this.el.addEventListener('exit-vr', () => {
          console.log('🖥️ Exited VR mode');
          document.getElementById('livestreamUI').style.display = 'block';
        });
      },
    });
  }

  async toggleConnection() {
    if (this.connected) {
      await this.disconnect();
    } else {
      await this.connect();
    }
  }

  async connect() {
    try {
      const serverUrl = this.elements.serverUrl.value;
      const roomName = this.elements.roomName.value;
      const participantName = this.elements.participantName.value;

      if (!serverUrl || !roomName || !participantName) {
        alert('Please fill in all connection fields');
        return;
      }

      console.log('🔗 Connecting to LiveKit...', {
        serverUrl,
        roomName,
        participantName,
      });

      // Update UI
      this.elements.connectBtn.disabled = true;
      this.elements.connectBtn.textContent = 'Connecting...';
      this.updateConnectionStatus(false, 'Connecting...');

      // Get token from server (you'll need to implement this endpoint)
      const token = await this.getToken(participantName, roomName);

      // Connect to LiveKit room
      this.room = new LiveKitClient.Room({
        adaptiveStream: true,
        dynacast: true,
        videoCaptureDefaults: {
          resolution: LiveKitClient.VideoPresets.h720.resolution,
          frameRate: 30,
        },
      });

      // Setup room event listeners
      this.setupRoomEventListeners();

      // Connect
      await this.room.connect(serverUrl, token);

      this.connected = true;
      this.updateConnectionStatus(true, 'Connected');
      this.elements.connectBtn.textContent = 'Disconnect';
      this.elements.connectBtn.disabled = false;

      // Save settings
      this.saveSettings();

      console.log('✅ Connected to LiveKit room');
    } catch (error) {
      console.error('❌ Failed to connect:', error);
      this.updateConnectionStatus(false, `Error: ${error.message}`);
      this.elements.connectBtn.textContent = 'Connect to Room';
      this.elements.connectBtn.disabled = false;
    }
  }

  async disconnect() {
    try {
      console.log('🔌 Disconnecting from LiveKit...');

      if (this.room) {
        await this.room.disconnect();
        this.room = null;
      }

      this.connected = false;
      this.videoTrack = null;

      // Update UI
      this.updateConnectionStatus(false, 'Disconnected');
      this.updateVideoStatus(false, 'No Video');
      this.elements.connectBtn.textContent = 'Connect to Room';
      this.elements.connectBtn.disabled = false;

      // Clear video
      const videoEl = document.getElementById('livestreamVideo');
      if (videoEl) {
        videoEl.srcObject = null;
      }

      console.log('✅ Disconnected from LiveKit');
    } catch (error) {
      console.error('❌ Error disconnecting:', error);
    }
  }

  setupRoomEventListeners() {
    this.room.on('trackSubscribed', (track, publication, participant) => {
      console.log(
        '📺 Track subscribed:',
        track.kind,
        'from',
        participant.identity,
      );

      if (track.kind === 'video') {
        this.handleVideoTrack(track);
      }
    });

    this.room.on('trackUnsubscribed', (track, publication, participant) => {
      console.log(
        '📺 Track unsubscribed:',
        track.kind,
        'from',
        participant.identity,
      );

      if (track.kind === 'video') {
        this.updateVideoStatus(false, 'No Video');
        const videoEl = document.getElementById('livestreamVideo');
        if (videoEl) {
          videoEl.srcObject = null;
        }
      }
    });

    this.room.on('participantConnected', (participant) => {
      console.log('👤 Participant connected:', participant.identity);
    });

    this.room.on('participantDisconnected', (participant) => {
      console.log('👤 Participant disconnected:', participant.identity);
    });

    this.room.on('disconnected', (reason) => {
      console.log('🔌 Room disconnected:', reason);
      this.connected = false;
      this.updateConnectionStatus(false, `Disconnected: ${reason}`);
    });
  }

  handleVideoTrack(track) {
    console.log('🎥 Handling video track');

    this.videoTrack = track;
    const videoElement = track.attach();

    // Apply to both video elements
    const livestreamVideo = document.getElementById('livestreamVideo');
    const hiddenVideo = document.getElementById('videoElement');

    if (livestreamVideo) {
      livestreamVideo.srcObject = videoElement.srcObject;
      livestreamVideo.play();
    }

    if (hiddenVideo) {
      hiddenVideo.srcObject = videoElement.srcObject;
      hiddenVideo.play();
    }

    this.updateVideoStatus(
      true,
      `Video: ${track.dimensions?.width}x${track.dimensions?.height}`,
    );

    // Start monitoring video stats
    this.startVideoStatsMonitoring();
  }

  async getToken(identity, room) {
    // This should call your token generation endpoint
    // For now, we'll simulate it - you need to implement the server endpoint
    try {
      const response = await fetch('/api/livekit/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ identity, room }),
      });

      if (!response.ok) {
        throw new Error(`Token request failed: ${response.status}`);
      }

      const data = await response.json();
      return data.token;
    } catch (error) {
      console.error('❌ Token generation failed:', error);
      // Fallback for development - you should remove this in production
      throw new Error(
        'Token generation not implemented. Please implement /api/livekit/token endpoint.',
      );
    }
  }

  startVideoStatsMonitoring() {
    if (this.statsInterval) {
      clearInterval(this.statsInterval);
    }

    this.statsInterval = setInterval(async () => {
      if (this.room && this.videoTrack) {
        try {
          const stats = await this.room.engine.getStats();
          this.updateLatencyStats(stats);
        } catch (error) {
          console.warn('Stats monitoring error:', error);
        }
      }
    }, 1000);
  }

  updateLatencyStats(stats) {
    // Process WebRTC stats for latency metrics
    stats.forEach((report) => {
      if (report.type === 'inbound-rtp' && report.mediaType === 'video') {
        this.latencyStats.packetsLost = report.packetsLost || 0;
        this.latencyStats.framesDecoded = report.framesDecoded || 0;
        this.latencyStats.bitrate =
          Math.round((report.bytesReceived * 8) / 1000) || 0;
      }

      if (report.type === 'candidate-pair' && report.state === 'succeeded') {
        this.latencyStats.rtt = report.currentRoundTripTime * 1000 || 0;
      }
    });

    // Update UI
    this.elements.latencyDisplay.textContent =
      `RTT: ${this.latencyStats.rtt.toFixed(0)} ms | ` +
      `Jitter: ${this.latencyStats.jitter.toFixed(1)} ms | ` +
      `Bitrate: ${this.latencyStats.bitrate} kbps`;

    // Update VR stats display
    const statsText = document.getElementById('statsText');
    if (statsText) {
      statsText.setAttribute(
        'value',
        `RTT: ${this.latencyStats.rtt.toFixed(0)}ms | ` +
          `Bitrate: ${this.latencyStats.bitrate}kbps | ` +
          `Frames: ${this.latencyStats.framesDecoded}`,
      );
    }
  }

  updateConnectionStatus(connected, text) {
    this.elements.connectionStatus.className = `status-indicator ${
      connected ? 'connected' : ''
    }`;
    this.elements.connectionText.textContent = text;
  }

  updateVideoStatus(hasVideo, text) {
    this.elements.videoStatus.className = `status-indicator ${
      hasVideo ? 'connected' : ''
    }`;
    this.elements.videoText.textContent = text;
  }

  startPerformanceMonitoring() {
    this.performanceMonitor.start();
  }

  setupVRModeHandling() {
    // Hide UI when entering VR
    const scene = document.querySelector('a-scene');
    if (scene) {
      scene.addEventListener('enter-vr', () => {
        this.elements.livestreamUI.style.display = 'none';
      });

      scene.addEventListener('exit-vr', () => {
        this.elements.livestreamUI.style.display = 'block';
      });
    }
  }

  saveSettings() {
    const settings = {
      serverUrl: this.elements.serverUrl.value,
      roomName: this.elements.roomName.value,
      participantName: this.elements.participantName.value,
    };
    localStorage.setItem('vrLivestreamSettings', JSON.stringify(settings));
  }

  loadSettings() {
    try {
      const settings = JSON.parse(
        localStorage.getItem('vrLivestreamSettings') || '{}',
      );
      if (settings.serverUrl)
        this.elements.serverUrl.value = settings.serverUrl;
      if (settings.roomName) this.elements.roomName.value = settings.roomName;
      if (settings.participantName)
        this.elements.participantName.value = settings.participantName;
    } catch (error) {
      console.warn('Failed to load settings:', error);
    }
  }
}

// Performance monitoring utility
class PerformanceMonitor {
  constructor() {
    this.metrics = {
      fps: 0,
      frameTime: 0,
      memoryUsage: 0,
    };
    this.lastTime = performance.now();
    this.frameCount = 0;
  }

  start() {
    this.monitor();
  }

  monitor() {
    const now = performance.now();
    this.frameCount++;

    if (now - this.lastTime >= 1000) {
      this.metrics.fps = this.frameCount;
      this.metrics.frameTime = (now - this.lastTime) / this.frameCount;

      if (performance.memory) {
        this.metrics.memoryUsage = Math.round(
          performance.memory.usedJSHeapSize / 1024 / 1024,
        );
      }

      this.frameCount = 0;
      this.lastTime = now;

      // Log performance metrics
      console.log(
        `📊 Performance: ${
          this.metrics.fps
        } FPS, ${this.metrics.frameTime.toFixed(1)}ms frame time, ${
          this.metrics.memoryUsage
        }MB memory`,
      );
    }

    requestAnimationFrame(() => this.monitor());
  }
}

// Global functions for HTML onclick handlers
window.toggleConnection = function () {
  if (window.vrViewer) {
    window.vrViewer.toggleConnection();
  }
};

window.enterVR = function () {
  const scene = document.querySelector('a-scene');
  if (scene) {
    scene.enterVR();
  }
};

// Initialize the VR Livestream Viewer
window.vrViewer = new VRLivestreamViewer();
